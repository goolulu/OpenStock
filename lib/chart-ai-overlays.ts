import type {ChartAiView,ChartAiVersionMode,ChartAiKeyLevel} from './chart-ai';
import {PATTERN_COLORS} from './chart-pattern-v2';
import {buildPatternStructure,type PatternStructure} from './chart-pattern-structure';
import type {ChartDrawing} from './chart-patterns';
import type {ChartBar,ChartTime} from './chart-bars';
/** Completion time controls prospective overlays, never the historical candle used as model input. */
export function activationDay(v:ChartAiView){
    if(v.mode==='historical'&&v.asOf)return v.asOf;
    const completion=(v.finishedAt??v.createdAt).slice(0,10);
    return completion>v.snapshot.last?completion:v.snapshot.last;
}
export function activationIndex(v:ChartAiView,bars:readonly ChartBar<ChartTime>[]){
    const at=activationDay(v);
    const idx=bars.findIndex(b=>typeof b.time==='string'&&b.time>=at&&b.time>v.snapshot.last);
    return idx<0?bars.length:idx;
}
export type AiOverlaySegment={version:ChartAiView;start:number;end:number|null;referenceOnly?:boolean;levels:ChartAiKeyLevel[];signal:NonNullable<ChartAiView['result']>['signal'];drawings:ChartDrawing[];patternGroups?:{id:string;label:string;color:string;drawings:ChartDrawing[];structure?:PatternStructure|null}[]};
export function buildAiOverlaySegments(versions:readonly ChartAiView[],mode:ChartAiVersionMode,selectedId:string,bars:readonly ChartBar<ChartTime>[],currency:string|undefined,historical=false,patternVisibility:Readonly<Record<string,boolean>>={},patternFilter:{category:string;status:string}={category:'all',status:'all'}):AiOverlaySegment[]{
    if(!bars.length)return [];
    const ordered=versions.filter(v=>v.status==='succeeded'&&v.result&&(v.mode==='historical')===historical).slice().sort((a,b)=> (a.finishedAt??a.createdAt).localeCompare(b.finishedAt??b.createdAt)||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
    const selected=historical?(selectedId||ordered.at(-1)?.id):mode==='latest'?ordered.at(-1)?.id:mode==='specified'?selectedId:null;
    const times=new Set(bars.map(b=>b.time));
    return ordered.flatMap((v,i)=>{
        if((historical||mode!=='history')&&v.id!==selected)return [];
        if(historical&&!times.has(v.snapshot.last))return [];
        const start=activationIndex(v,bars),end=i+1<ordered.length?activationIndex(ordered[i+1],bars):null;
        // Within a daily/weekly candle multiple snapshots may have identical activation indices;
        // only the final one occupies the historical interval. Earlier versions remain selectable.
        if(!historical&&mode==='history'&&end!==null&&end<=start)return [];
        const matching=!!currency&&v.snapshot.currency===currency;
        const visibleDrawing=(d:ChartDrawing)=>d.type==='trend_line'?matching&&times.has(d.start.time)&&times.has(d.end.time):times.has(d.startTime)&&times.has(d.endTime)&&(d.type==='candle_range'||matching);
        const groups=v.result?.schemaVersion===2?(v.result.patterns??[]).filter(p=>(patternFilter.category==='all'||p.category===patternFilter.category)&&(patternFilter.status==='all'||p.status===patternFilter.status)).filter((p,i)=>patternVisibility[v.id+':'+v.timeframe+':'+p.id]??i<3).map(p=>({id:p.id,label:p.label+' · '+({forming:'形成中',confirmed:'已确认',invalidated:'已失效',ambiguous:'歧义',expired:'过期'}[p.status]??p.status),color:PATTERN_COLORS[p.category]??'#baa0ff',drawings:p.drawings.filter(visibleDrawing),structure:matching?buildPatternStructure(p,bars,v.snapshot.last,v.snapshot.first):null})).filter(g=>g.drawings.length):undefined;
        const drawings=groups?groups.flatMap(g=>g.drawings):(v.result?.pattern?.drawings??[]).filter(visibleDrawing);
        // Specified version is an explicitly labelled reference overlay, not its actual historical validity interval.
        return [{version:v,start,end:historical||mode==='specified'?null:end,referenceOnly:historical||mode==='specified',levels:matching?v.result?.keyLevels??[]:[],signal:matching?v.result?.signal??null:null,drawings,patternGroups:groups}];
    });
}

/** Legacy shapes may have several horizontal boundaries with identical date anchors.
 * Shade only the space between actual observed boundaries; don't manufacture a thickness for one line.
 * Keep every original drawing and avoid adding a band already represented by an explicit price zone. */
export function patternWithBands(drawings:readonly ChartDrawing[]):ChartDrawing[]{
    const groups=new Map<string,{startTime:string;endTime:string;prices:Set<number>}>();
    for(const d of drawings)if(d.type==='trend_line'&&d.start.price===d.end.price){
        const key=d.start.time+':'+d.end.time;
        const group=groups.get(key)??{startTime:d.start.time,endTime:d.end.time,prices:new Set<number>()};
        group.prices.add(d.start.price);groups.set(key,group);
    }
    const bands:ChartDrawing[]=[];
    for(const g of groups.values()){
        const sorted=[...g.prices].sort((a,b)=>a-b);
        // Pair adjacent boundaries; use alternate bands rather than a solid blanket.
        for(let idx=0;idx+1<sorted.length;idx+=2){
            const low=sorted[idx],high=sorted[idx+1];
            if(!drawings.some(d=>d.type==='price_zone'&&d.startTime<=g.endTime&&d.endTime>=g.startTime&&d.low<=high&&d.high>=low))bands.push({type:'price_zone',startTime:g.startTime,endTime:g.endTime,low,high});
        }
    }
    return [...bands,...drawings];
}
