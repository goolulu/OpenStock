import {describe,it,expect} from 'vitest';
import type {ChartAiView} from '@/lib/chart-ai';
import {buildAiOverlaySegments,patternWithBands,activationIndex} from '@/lib/chart-ai-overlays';
const bars=['2026-11-09','2026-11-10','2026-11-11','2026-12-29','2026-12-30','2026-12-31'].map(time=>({time,open:40,close:41,high:43,low:38}));
const version=(id:string,day:string,last:string):ChartAiView=>({id,symbol:'MP',timeframe:'1d',status:'succeeded',createdAt:day+'T10:00:00Z',finishedAt:day+'T10:01:00Z',snapshot:{first:bars[0].time,last,count:3,source:'fixture',currency:'USD',capturedAt:day+'T10:00:00Z'},result:{summary:'Example',pattern:null,signal:{direction:'HOLD',rationale:'Wait',entryPrice:null,stopLoss:null,takeProfit:null},keyLevels:[{kind:'support',label:'Support',low:38,high:39,reason:'Observed'}]}});
describe('AI versions and real chart intervals',()=>{
 it('does not backfill newer analysis and keeps separate historically active intervals',()=>{
    const a=version('a','2026-11-10','2026-11-09'),b=version('b','2026-12-30','2026-12-29');
    expect(buildAiOverlaySegments([b,a],'history','',bars,'USD').map(s=>[s.version.id,s.start,s.end])).toEqual([['a',1,4],['b',4,null]]);
    expect(buildAiOverlaySegments([b,a],'latest','',bars,'USD').map(s=>s.version.id)).toEqual(['b']);
    expect(buildAiOverlaySegments([b,a],'specified','a',bars,'USD').map(s=>s.version.id)).toEqual(['a']);
    expect(activationIndex(version('c','2026-12-30','2026-12-30'),bars)).toBe(5);
    expect(buildAiOverlaySegments([b,a],'latest','',bars,'HKD')[0].levels).toEqual([]);
 });
 it('keeps same-day snapshots selectable without overlapping historical segments',()=>{
    const a=version('a','2026-11-10','2026-11-09'),b={...a,id:'b',finishedAt:'2026-11-10T12:00:00Z'};
    expect(buildAiOverlaySegments([b,a],'history','',bars,'USD').map(s=>s.version.id)).toEqual(['b']);
    expect(buildAiOverlaySegments([b,a],'specified','a',bars,'USD')[0]).toMatchObject({start:1,end:null,referenceOnly:true});
 });
 it('uses actual paired horizontal boundaries only and preserves lone trendlines',()=>{
    const line=(p:number)=>({type:'trend_line' as const,start:{time:'2026-11-09',price:p},end:{time:'2026-11-11',price:p}});
    const input=[line(38),line(39),line(43)];
    expect(patternWithBands([line(38)])).toHaveLength(1);
    expect(patternWithBands(input)).toEqual([{type:'price_zone',startTime:'2026-11-09',endTime:'2026-11-11',low:38,high:39},...input]);
 });
});

import {createAiOverlayPrimitive} from '@/components/stocks/chart-ai-overlay-primitive';
import {vi} from 'vitest';
it('draws filled levels only inside each actual version interval and suppresses overlapping plan fills',()=>{
    const a=version('a','2026-11-10','2026-11-09'),b=version('b','2026-12-30','2026-12-29');
    const segs=buildAiOverlaySegments([b,a],'history','',bars,'USD');
    const fillRect=vi.fn(),ctx={save:vi.fn(),restore:vi.fn(),fillRect};
    const target={useMediaCoordinateSpace:(f:(v:unknown)=>void)=>f({context:ctx,mediaSize:{width:900,height:500}})};
    const chart={timeScale:()=>({logicalToCoordinate:(i:number)=>i*100})};
    const series={priceToCoordinate:(p:number)=>500-p*10,priceFormatter:()=>({format:(p:number)=>String(p)})};
    const primitive=createAiOverlayPrimitive(chart as never,series as never,segs,true,false,.17);
    primitive.paneViews!()[0].renderer()?.draw(target as never);
    expect(fillRect.mock.calls).toEqual([[100,110,300,10],[400,110,500,10]]);
    fillRect.mockClear();createAiOverlayPrimitive(chart as never,series as never,segs,true,false,.17,[{low:38,high:39}]).paneViews!()[0].renderer()?.draw(target as never);
    expect(fillRect).not.toHaveBeenCalled();
    createAiOverlayPrimitive(chart as never,series as never,segs,true,false,.17,[],[{start:2,end:3,low:38,high:39}]).paneViews!()[0].renderer()?.draw(target as never);
    expect(fillRect.mock.calls).toEqual([[100,110,100,10],[300,110,100,10],[400,110,500,10]]);
});

it('never displays a simulation in the real-time version timeline and labels explicit as-of reference',()=>{
 const real=version('r','2026-12-30','2026-12-29'),sim={...version('s','2026-12-30','2026-11-10'),mode:'historical' as const,asOf:'2026-11-10'};
 expect(buildAiOverlaySegments([real,sim],'latest','',bars,'USD').map(s=>s.version.id)).toEqual(['r']);
 expect(buildAiOverlaySegments([real,sim],'latest','s',bars,'USD',true)).toMatchObject([{start:2,referenceOnly:true,end:null,version:{id:'s'}}]);
 expect(buildAiOverlaySegments([real,sim],'latest','s',bars.slice(3),'USD',true)).toEqual([]);
});

it('V2 groups default top three, independent category filters and visibility, legacy drawings remain unchanged',()=>{
 const v=version('v','2026-01-02','2026-01-02');
 const drawing={type:'candle_range' as const,startTime:bars[0].time,endTime:bars[1].time};
 const patterns=Array.from({length:5},(_,i)=>({id:'p'+i,label:'Pattern '+i,category:i===0?'trend':'reversal',status:i===1?'forming':'confirmed',drawings:[drawing]}));
 v.result={...v.result!,schemaVersion:2,patterns:patterns as never};
 const initial=buildAiOverlaySegments([v],'latest','',bars,'USD')[0];
 expect(initial.patternGroups?.map(p=>p.id)).toEqual(['p0','p1','p2']);
 const filtered=buildAiOverlaySegments([v],'latest','',bars,'USD',false,{}, {category:'reversal',status:'confirmed'})[0];
 expect(filtered.patternGroups?.map(p=>p.id)).toEqual(['p2','p3','p4']);
 const hidden=buildAiOverlaySegments([v],'latest','',bars,'USD',false,{'v:1d:p0':false,'v:1d:p4':true})[0];
 expect(hidden.patternGroups?.map(p=>p.id)).toEqual(['p1','p2','p4']);
});
