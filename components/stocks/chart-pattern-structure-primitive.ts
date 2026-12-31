import type {IChartApi,ISeriesApi,ISeriesPrimitive,IPrimitivePaneRenderer,Time} from 'lightweight-charts';
import type {PatternStructure,StructurePoint,PatternDisplayMode} from '@/lib/chart-pattern-structure';
export type StructureGroup={key:string;label:string;color:string;structure:PatternStructure};
type Pixel={x:number;y:number};
type Hit={key:string;point?:StructurePoint;at:Pixel};
const valid=(n:number|null):n is number=>n!==null&&Number.isFinite(n);
export function distanceToSegment(p:Pixel,a:Pixel,b:Pixel){
    const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy,t=l?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l)):0;
    return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}
export function createPatternStructurePrimitive(chart:Pick<IChartApi,'timeScale'>,series:Pick<ISeriesApi<'Candlestick'>,'priceToCoordinate'|'priceFormatter'>,
    groups:readonly StructureGroup[],settings:{mode:PatternDisplayMode;nodes:boolean;opacity:number;focus:string|null}):ISeriesPrimitive&{hitAt:(p:Pixel)=>Hit|null;hover:(p?:Pixel)=>void}{
    let refresh:(()=>void)|undefined,hovered:Hit|null=null;
    const scale=chart.timeScale();
    const locate=(p:StructurePoint):Pixel|undefined=>{const x=scale.timeToCoordinate(p.time as Time),y=series.priceToCoordinate(p.price);return valid(x)&&valid(y)?{x,y}:undefined;};
    const path=(points:readonly StructurePoint[])=>{const a=points.map(locate);return a.every((p):p is Pixel=>!!p)?a:[];};
    const focus=groups.some(g=>g.key===settings.focus)?settings.focus:null;
    const opacity=(key:string)=>focus&&focus!==key?0.28:1;
    const hitAt=(p:Pixel):Hit|null=>{
        let best:{hit:Hit;d:number}|null=null;
        for(const g of groups){
            if(settings.nodes)for(const anchor of g.structure.anchors){const a=locate(anchor);if(!a)continue;const d=Math.hypot(p.x-a.x,p.y-a.y);if(d<=9&&(!best||d<best.d))best={hit:{key:g.key,point:anchor,at:a},d};}
            for(const stroke of g.structure.strokes){const pixels=path(stroke.points);for(let i=1;i<pixels.length;i++){const d=distanceToSegment(p,pixels[i-1],pixels[i]);if(d<=6&&(!best||d+2<best.d))best={hit:{key:g.key,at:p},d:d+2};}}
        }
        return best?.hit??null;
    };
    const drawPath=(ctx:CanvasRenderingContext2D,p:Pixel[],closed=false)=>{if(p.length<2)return false;ctx.beginPath();ctx.moveTo(p[0].x,p[0].y);p.slice(1).forEach(v=>ctx.lineTo(v.x,v.y));if(closed)ctx.closePath();return true;};
    const inside=(p:Pixel,w:number,h:number)=>p.x>=0&&p.x<=w&&p.y>=0&&p.y<=h;
    const pill=(ctx:CanvasRenderingContext2D,width:number,height:number,at:Pixel,label:string,color:string,dy=-16)=>{
        if(!inside(at,width,height)||width<40||height<24)return;
        ctx.font='12px system-ui,sans-serif';ctx.textBaseline='middle';ctx.textAlign='center';
        const w=Math.min(width-6,ctx.measureText(label).width+14),x=Math.max(3,Math.min(width-w-3,at.x-w/2)),y=Math.max(2,Math.min(height-22,at.y+dy-10));
        ctx.fillStyle='#25241f';ctx.strokeStyle=color;ctx.lineWidth=1;ctx.setLineDash([]);ctx.beginPath();ctx.roundRect(x,y,w,20,4);ctx.fill();ctx.stroke();ctx.fillStyle=color;ctx.fillText(label,x+w/2,y+10,w-7);
    };
    const background:IPrimitivePaneRenderer={draw(target){if(settings.mode!=='structure-fill')return;target.useMediaCoordinateSpace(({context:ctx,mediaSize})=>{
        ctx.save();ctx.beginPath();ctx.rect(0,0,mediaSize.width,mediaSize.height);ctx.clip();
        for(const g of groups){ctx.fillStyle=g.color;ctx.globalAlpha=settings.opacity*opacity(g.key);for(const fill of g.structure.fills)if(drawPath(ctx,path(fill),true))ctx.fill();}
        ctx.restore();
    });}};
    const foreground:IPrimitivePaneRenderer={draw(target){target.useMediaCoordinateSpace(({context:ctx,mediaSize:{width,height}})=>{
        ctx.save();ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
        let labelRow=0;
        for(const g of groups){
            const alpha=opacity(g.key);ctx.globalAlpha=alpha;
            ctx.strokeStyle=g.color;ctx.lineJoin='round';ctx.lineCap='round';
            for(const stroke of g.structure.strokes){
                const pixels=path(stroke.points);ctx.strokeStyle=g.color;ctx.lineWidth=stroke.dashed?1.4:2.7;ctx.setLineDash(stroke.dashed?[5,4]:[]);
                if(drawPath(ctx,pixels))ctx.stroke();
                if(stroke.label&&alpha===1&&pixels.length>1){const at=pixels[0];pill(ctx,width,height,at,stroke.label,g.color,-17);}
            }
            ctx.setLineDash([]);
            const visible=g.structure.anchors.map(locate).filter((p):p is Pixel=>!!p&&inside(p,width,height));
            if(alpha===1&&visible.length&&labelRow<3)pill(ctx,width,height,{x:visible[0].x,y:8+labelRow++*23},g.label,g.color,16);
            if(settings.nodes)for(const a of g.structure.anchors){
                const p=locate(a);if(!p||!inside(p,width,height))continue;
                ctx.beginPath();ctx.arc(p.x,p.y,4,0,2*Math.PI);ctx.fillStyle='#25241f';ctx.fill();ctx.strokeStyle=g.color;ctx.lineWidth=1.8;ctx.stroke();
                if(a.label&&a.label!=='颈线点'&&alpha===1)pill(ctx,width,height,p,a.label,g.color,a.kind==='low'?18:-18);
            }
            for(const e of g.structure.events){
                const at=locate(e.point);if(!at||!inside(at,width,height))continue;
                ctx.strokeStyle=e.color;ctx.lineWidth=1;ctx.setLineDash([3,5]);ctx.beginPath();ctx.moveTo(at.x,0);ctx.lineTo(at.x,height);ctx.stroke();ctx.setLineDash([]);ctx.beginPath();ctx.arc(at.x,at.y,4.5,0,2*Math.PI);ctx.fillStyle=e.color;ctx.fill();
                if(alpha===1)pill(ctx,width,height,at,e.label,e.color,-17);
            }
        }
        if(hovered?.point){ctx.globalAlpha=1;const g=groups.find(q=>q.key===hovered!.key),a=hovered.point,p=locate(a);if(g&&p)pill(ctx,width,height,p,a.time+' · '+series.priceFormatter().format(a.price)+(a.knownAt?' · 确认于 '+a.knownAt:''),g.color,-37);}
        ctx.restore();
    });}};
    return {attached:p=>{refresh=p.requestUpdate;},detached:()=>{refresh=undefined;},paneViews:()=>[{zOrder:()=> 'bottom' as const,renderer:()=>background},{zOrder:()=> 'top' as const,renderer:()=>foreground}],hitAt,hover:p=>{const next=p?hitAt(p):null;if(hovered?.key===next?.key&&hovered?.point===next?.point)return;hovered=next;refresh?.();}};
}
