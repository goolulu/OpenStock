// Presentation only. The frozen report remains the authority for what was
// recognized/confirmed; current bars supply coordinates, never new signals.
import type {ChartBar,ChartTime} from './chart-bars';
import type {PatternReport} from './chart-pattern-v2';
export type PatternDisplayMode='structure-fill'|'structure'|'bounds';
export const DEFAULT_PATTERN_DISPLAY:PatternDisplayMode='structure-fill';
export function patternDisplayMode(value:unknown):PatternDisplayMode {
    return value==='structure'||value==='bounds'?value:DEFAULT_PATTERN_DISPLAY;
}
export type StructurePoint={time:string;price:number;label?:string;knownAt?:string;kind?:'high'|'low'};
export type StructureStroke={points:StructurePoint[];dashed?:boolean;label?:string};
export type StructureEvent={point:StructurePoint;label:string;color:string};
export type PatternStructure={anchors:StructurePoint[];strokes:StructureStroke[];fills:StructurePoint[][];events:StructureEvent[]};
const point=(time:string,price:number):StructurePoint=>({time,price});
const closeEnough=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=Math.max(1e-6,Math.abs(b)*.0001);
const reversal=new Set(['double_top','double_bottom','head_shoulders','inverse_head_shoulders']);
const gaps=new Set(['gap_up','gap_down']);
const volume=new Set(['volume_breakout','breakout_retest','false_breakout']);
const anchorNames=(p:PatternReport)=>p.type==='head_shoulders'||p.type==='inverse_head_shoulders'?['左肩','颈线点','头部','颈线点','右肩']:p.type==='double_top'?['第一顶','颈线点','第二顶']:p.type==='double_bottom'?['第一底','颈线点','第二底']:[];
export function buildPatternStructure(p:PatternReport,bars:readonly ChartBar<ChartTime>[],cutoff:string,floor?:string):PatternStructure|null {
    if(!p.anchors?.length||!p.type||!cutoff)return null;
    const available=bars.filter((b):b is ChartBar<string>=>typeof b.time==='string'&&b.time<=cutoff&&(!floor||b.time>=floor));
    const byTime=new Map(available.map((b,i)=>[b.time,{b,i}]));
    const a=p.anchors;
    if(a.length<2||a.some((v,i)=>!byTime.has(v.time)||v.time>v.knownAt||v.knownAt>cutoff||i>0&&v.time<=a[i-1].time))return null;
    if(a.some((v,i)=>{const b=byTime.get(v.time)!.b;return !closeEnough(v.price,gaps.has(p.type)&&i===1?b.open:b[v.kind]);}))return null;
    const names=anchorNames(p);
    const anchors=a.map((v,i)=>({...v,label:names[i]}));
    const strokes:StructureStroke[]=[],fills:StructurePoint[][]=[],events:StructureEvent[]=[];
    const topology=anchors.map(({time,price})=>point(time,price));
    if(gaps.has(p.type)){
        const [x,y]=topology,low=Math.min(x.price,y.price),high=Math.max(x.price,y.price);
        if(high>low){const zone=[point(x.time,low),point(x.time,high),point(y.time,high),point(y.time,low)];fills.push(zone);strokes.push({points:[...zone,zone[0]],dashed:true,label:'缺口'});}
    }else if(volume.has(p.type)){
        // The initiating range reference, breakout and retest are evidence,
        // not a continuous trend or a forecast. Do not fill an invented shape.
        strokes.push({points:[point(a[0].time,a[0].price),point(a.at(-1)!.time,a[0].price)],dashed:true,label:'突破参考价'});
        if(topology.length>2)strokes.push({points:topology.slice(1),dashed:true});
    }else{
        strokes.push({points:topology});
        if(reversal.has(p.type)){
            const shoulder=a.length===5,expected=shoulder?5:3;
            if(a.length!==expected)return null;
            const neck=shoulder?[a[1],a[3]]:[a[1],a[1]];
            // Keep the observed sloping neckline and frozen confirmation
            // threshold distinct. Use the frozen threshold for the label.
            if(shoulder)strokes.push({points:neck.map(v=>point(v.time,v.price)),dashed:true});
            const level=p.trigger.price;
            if(Number.isFinite(level)&&level>0){
                strokes.push({points:[point(a[0].time,level),point(a.at(-1)!.time,level)],dashed:true,label:'颈线 / 确认价'});
                // Lobes use observed neck pivots, with only the
                // adjoining horizontal baseline segment for shoulders.
                if(shoulder){
                    fills.push([topology[0],topology[1],point(topology[0].time,topology[1].price)],
                        [topology[1],topology[2],topology[3]],
                        [topology[3],topology[4],point(topology[4].time,topology[3].price)]);
                }else{
                    fills.push([point(topology[0].time,topology[1].price),topology[0],topology[1]],
                        [topology[1],topology[2],point(topology[2].time,topology[1].price)]);
                }
                // The outer M/W legs are optional observed close-to-pivot
                // segments, not claimed pivot anchors or projected movement.
                if(!shoulder){
                    const first=byTime.get(a[0].time)!.i,last=byTime.get(a.at(-1)!.time)!.i;
                    const reached=(v:number)=>p.type==='double_top'?v<=level:v>=level;
                    for(let i=first-1;i>=Math.max(0,first-20);i--)if(reached(available[i].close)){
                        strokes.push({points:[point(available[i].time,available[i].close),topology[0]],dashed:true});break;
                    }
                    // Only extend to a stored confirmation, not any later
                    // bar merely visible on the chart.
                    const confirmed=p.events?.find(e=>e.status==='confirmed');
                    const ci=confirmed?byTime.get(confirmed.knownAt)?.i:undefined;
                    if(ci!==undefined&&ci>last&&reached(available[ci].close))strokes.push({points:[topology.at(-1)!,point(available[ci].time,available[ci].close)],dashed:true});
                }
            }
        }else{
            // The two actual high/low swing paths are the boundary. A closed
            // polygon is formed ONLY by actual anchors, not projected lines.
            const highs=a.filter(v=>v.kind==='high').map(v=>point(v.time,v.price));
            const lows=a.filter(v=>v.kind==='low').map(v=>point(v.time,v.price));
            if(highs.length>=2&&lows.length>=2){
                strokes.push({points:highs,dashed:true},{points:lows,dashed:true});
                if(!p.type.endsWith('_structure_shift'))fills.push([...highs,...lows.slice().reverse()]);
            }
            if(p.type==='bull_flag'||p.type==='bear_flag'){
                const first=byTime.get(a[0].time)!.i,prior=available[first-10],last=available[first];
                if(prior)strokes.push({points:[point(prior.time,prior.close),point(last.time,last.close)],label:'旗杆'});
            }
        }
    }
    // Event markers come only from recorded state transitions through the
    // frozen snapshot. If the visible data has changed, omit the marker.
    for(const event of p.events??[]){
        const bar=byTime.get(event.knownAt)?.b;
        if(!bar||event.knownAt<p.knownAt||event.knownAt>cutoff)continue;
        if(event.status==='confirmed'){
            const direction=event.breakoutDirection??p.breakoutDirection??p.direction;
            if(direction==='neutral')continue;
            const threshold=p.direction==='neutral'&&direction==='bearish'?p.invalidation.price:p.trigger.price;
            if(!(direction==='bullish'?bar.close>threshold:bar.close<threshold))continue;
            events.push({point:point(bar.time,bar.close),label:gaps.has(p.type)?'缺口确认':direction==='bullish'?'突破确认':'跌破确认',color:direction==='bullish'?'#54b9a4':'#e97676'});
        }else if(event.status==='invalidated'){
            const c=p.invalidation,direction=event.breakoutDirection??p.breakoutDirection;
            const ok=p.direction==='neutral'?direction==='bullish'?bar.close<p.trigger.price:direction==='bearish'&&bar.close>c.price:c.op==='touch_above'?bar.high>=c.price:c.op==='touch_below'?bar.low<=c.price:c.op==='close_above'?bar.close>c.price:bar.close<c.price;
            if(ok)events.push({point:point(bar.time,c.op.startsWith('touch')?c.price:bar.close),label:'已失效',color:'#e97676'});
        }
    }
    return {anchors,strokes,fills,events};
}
