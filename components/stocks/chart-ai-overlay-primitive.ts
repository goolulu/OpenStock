import type {IChartApi,ISeriesApi,ISeriesPrimitive,IPrimitivePaneRenderer,Logical} from 'lightweight-charts';
import type {AiOverlaySegment} from '@/lib/chart-ai-overlays';
import type {ChartAiKeyLevel} from '@/lib/chart-ai';
import {layoutPlanLabels} from './trade-plan-primitive';
const styles:Record<ChartAiKeyLevel['kind'],string>={support:'#36b8ad',core_support:'#579ee7',resistance:'#edb34e',upper_resistance:'#e97676'};
const finite=(v:number|null):v is number=>v!==null&&Number.isFinite(v);
type OverlayLevel={label:string;low:number;high:number;color:string;fill:boolean};
export type PatternFill={start:number;end:number;low:number;high:number};
type Rect={left:number;right:number;top:number;bottom:number};
function subtract(base:Rect,cover:Rect):Rect[]{
    const l=Math.max(base.left,cover.left),r=Math.min(base.right,cover.right),t=Math.max(base.top,cover.top),b=Math.min(base.bottom,cover.bottom);
    if(l>=r||t>=b)return [base];
    return [{...base,right:l},{...base,left:r},{left:l,right:r,top:base.top,bottom:t},{left:l,right:r,top:b,bottom:base.bottom}].filter(q=>q.right>q.left&&q.bottom>q.top);
}
export function createAiOverlayPrimitive(chart:Pick<IChartApi,'timeScale'>,series:Pick<ISeriesApi<'Candlestick'>,'priceToCoordinate'|'priceFormatter'>,segments:readonly AiOverlaySegment[],showLevels:boolean,showSignals:boolean,opacity:number,excluded:readonly {low:number;high?:number}[]=[],patternFills:readonly PatternFill[]=[]):ISeriesPrimitive{
    const scale=chart.timeScale();
    const levels=(s:AiOverlaySegment):OverlayLevel[]=>{
        const items:OverlayLevel[]=showLevels?s.levels.map(v=>({label:v.label,low:v.low,high:v.high,color:styles[v.kind],fill:!excluded.some(e=>v.low<=(e.high??e.low)&&v.high>=e.low)})):[];
        if(showSignals&&s.signal){
            for(const [label,n,color] of [['AI 入场',s.signal.entryPrice,'#8bb4fa'],['AI 止损',s.signal.stopLoss,'#ff98a0'],['AI 目标',s.signal.takeProfit,'#64dfbe']] as const){
                if(n!=null&&!excluded.some(e=>n>=e.low&&n<=(e.high??e.low))&&!items.some(e=>e.low===n&&e.high===n))items.push({label,low:n,high:n,color,fill:false});
            }
        }
        return items;
    };
    const geometry=(width:number,height:number)=>segments.flatMap(s=>{
        const origin=scale.logicalToCoordinate(s.start as Logical),end=s.end===null?width:scale.logicalToCoordinate(s.end as Logical);
        if(!finite(origin)||!finite(end)||origin>=width||end<0)return [];
        const left=Math.max(0,origin),right=Math.min(width,Math.max(origin,end));
        const items=levels(s).flatMap(level=>{const a=series.priceToCoordinate(level.high),b=series.priceToCoordinate(level.low);if(!finite(a)||!finite(b))return [];
            const top=Math.min(a,b),bottom=Math.max(a,b);return bottom<0||top>height?[]:[{level,top:Math.max(0,top),bottom:Math.min(height,bottom),anchor:Math.max(0,Math.min(height,(top+bottom)/2)),a,b}];});
        return [{s,origin,left,right,items}];
    });
    const background:IPrimitivePaneRenderer={draw(target){target.useMediaCoordinateSpace(({context:ctx,mediaSize})=>{ctx.save();for(const g of geometry(mediaSize.width,mediaSize.height))for(const i of g.items){
        if(i.level.fill&&i.bottom>i.top&&g.right>g.left){ctx.globalAlpha=opacity;ctx.fillStyle=i.level.color;let parts:Rect[]=[{left:g.left,right:g.right,top:i.top,bottom:i.bottom}];
            for(const p of patternFills){const left=scale.logicalToCoordinate(p.start as Logical),right=scale.logicalToCoordinate(p.end as Logical),top=series.priceToCoordinate(p.high),bottom=series.priceToCoordinate(p.low);if(!finite(left)||!finite(right)||!finite(top)||!finite(bottom))continue;parts=parts.flatMap(q=>subtract(q,{left,right,top:Math.min(top,bottom),bottom:Math.max(top,bottom)}));}
            for(const q of parts)ctx.fillRect(q.left,q.top,q.right-q.left,q.bottom-q.top);}
    }ctx.restore();});}};
    const foreground:IPrimitivePaneRenderer={draw(target){target.useMediaCoordinateSpace(({context:ctx,mediaSize:{width,height}})=>{
        ctx.save();ctx.font='600 12px system-ui,sans-serif';ctx.textBaseline='middle';
        for(const g of geometry(width,height)){
            const historical=g.s.version.mode==='historical',date=historical?g.s.version.asOf:(g.s.version.finishedAt??g.s.version.createdAt).slice(0,10);
            if(g.origin>=0&&g.origin<width&&(showLevels&&g.items.length||showSignals&&g.s.signal)){ctx.strokeStyle='#62a49688';ctx.setLineDash([3,5]);ctx.beginPath();ctx.moveTo(g.origin,0);ctx.lineTo(g.origin,height);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#89cbbd';ctx.fillText((historical?'历史模拟 ':g.s.referenceOnly?'参考快照 ':'AI ')+date,g.origin+4,12,Math.max(0,width-g.origin-5));}
            for(const i of g.items){ctx.strokeStyle=i.level.color;ctx.lineWidth=1;ctx.setLineDash(i.level.low===i.level.high?[5,4]:[3,3]);for(const y of new Set([i.a,i.b]))if(y>=0&&y<=height){ctx.beginPath();ctx.moveTo(g.left,y);ctx.lineTo(g.right,y);ctx.stroke();}}
            ctx.setLineDash([]);
            const gutter=excluded.length?Math.min(width*.56,310):Math.min(105,Math.max(35,width*.12)),available=g.right-g.left-gutter;
            if(available>90){
                const labels=layoutPlanLabels(g.items,height,22,3);
                for(const i of labels){const price=series.priceFormatter().format(i.level.low)+(i.level.low===i.level.high?'':'–'+series.priceFormatter().format(i.level.high));const label=i.level.label+' '+price;
                    const w=Math.min(available-6,Math.ceil(ctx.measureText(label).width)+14),x=g.right-gutter-w;
                    if(w<70||x<g.left)continue;
                    ctx.strokeStyle=i.level.color;ctx.fillStyle='#25241f';ctx.beginPath();ctx.roundRect(x,i.center-11,w,22,4);ctx.fill();ctx.stroke();
                    ctx.fillStyle=i.level.color;ctx.fillText(label,x+7,i.center,w-14);
                }
            }
            if(showSignals&&g.s.signal&&g.origin>=0&&g.origin<width){
                const text=(historical?'历史模拟 ':'AI ')+g.s.signal.direction+(g.s.version.savedSignal?' · 已保存':' · 预览');ctx.fillStyle='#2b3544';const w=ctx.measureText(text).width+14;const x=Math.min(g.origin+5,width-w);ctx.fillRect(x,25,w,20);ctx.fillStyle='#cbd5e8';ctx.fillText(text,x+7,35);
            }
        }ctx.restore();
    });}};
    // Native chart coordinates follow pan/zoom and log price scaling. No autoscale mutation.
    return {paneViews:()=>[{zOrder:()=> 'bottom' as const,renderer:()=>background},{zOrder:()=> 'top' as const,renderer:()=>foreground}]};
}
