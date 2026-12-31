import {describe,it,expect,vi} from 'vitest';
import {buildPatternStructure,patternDisplayMode} from '@/lib/chart-pattern-structure';
import {createPatternStructurePrimitive,distanceToSegment} from '@/components/stocks/chart-pattern-structure-primitive';
import {buildAiOverlaySegments} from '@/lib/chart-ai-overlays';
import type {PatternReport,PatternType,Anchor} from '@/lib/chart-pattern-v2';
import type {ChartAiView} from '@/lib/chart-ai';
const dates=Array.from({length:25},(_,i)=>'2026-12-'+String(i+1).padStart(2,'0'));
const bars=dates.map(time=>({time,open:100,high:103,low:97,close:100,volume:1000}));
const a=(i:number,price:number,kind:'high'|'low'):Anchor=>({time:dates[i],knownAt:dates[i+1],price,kind});
const report=(type:PatternType,anchors:Anchor[],trigger=110):PatternReport=>{
 const d=type==='head_shoulders'||type==='double_top'||type==='rising_wedge'?'bearish':'bullish';
 return {id:'p',candidateKey:'key',detectorKey:'key',label:type,note:'test',rank:1,source:'agent_selected',evidenceGrade:'verified',type,subtype:type,category:type==='inverse_head_shoulders'||type==='double_top'?'reversal':'consolidation',direction:d,startTime:anchors[0].time,endTime:anchors.at(-1)!.time,knownAt:anchors.at(-1)!.knownAt,anchors,drawings:[{type:'candle_range',startTime:anchors[0].time,endTime:anchors.at(-1)!.time}],trigger:{op:d==='bullish'?'close_above':'close_below',price:trigger,confirmBars:1,minimumVolumeRatio:null},invalidation:{op:d==='bullish'?'close_below':'close_above',price:90,confirmBars:1,minimumVolumeRatio:null},status:'confirmed',events:[{status:'confirmed',knownAt:dates[16],evaluatorVersion:'v',reason:'frozen'}],evidence:[],counterEvidence:[],volumeAssessment:'confirmed',origin:'detector',aliases:[]};
};
function observed(as:Anchor[]){const out=bars.map(x=>({...x}));for(const p of as)out[dates.indexOf(p.time)][p.kind]=p.price;out[16].close=113;out[16].high=114;return out;}
const hs=[a(2,99,'low'),a(5,110,'high'),a(8,93,'low'),a(11,110,'high'),a(14,100,'low')];
describe('frozen pattern display geometry',()=>{
 it('outlines all five validated pivots and separate neckline and recorded confirmation',()=>{
  const p=report('inverse_head_shoulders',hs);const b=observed(hs);const result=buildPatternStructure(p,b,dates[20])!;
  expect(result.anchors.map(a=>a.label)).toEqual(['左肩','颈线点','头部','颈线点','右肩']);
  expect(result.strokes[0].points.map(p=>p.price)).toEqual([99,110,93,110,100]);
  expect(result.fills).toHaveLength(3);expect(result.strokes.find(s=>s.label==='颈线 / 确认价')?.points[0].price).toBe(110);
  expect(result.events).toMatchObject([{point:{time:dates[16],price:113},label:'突破确认'}]);
  expect(p.drawings).toHaveLength(1);expect(p.events).toHaveLength(1);
 });
 it('does not use future events, missing or revised anchors, or bars outside frozen start',()=>{
  const p=report('inverse_head_shoulders',hs),b=observed(hs);
  expect(buildPatternStructure(p,b,dates[15])?.events).toEqual([]);
  expect(buildPatternStructure(p,b,dates[14])).toBeNull();
  expect(buildPatternStructure(p,b.slice(3),dates[20])).toBeNull();
  expect(buildPatternStructure(p,b,dates[20],dates[3])).toBeNull();
  b[8].low=94;expect(buildPatternStructure(p,b,dates[20])).toBeNull();
 });
 it('retains actual high/low structure for triangles and wedges; no projected endpoint',()=>{
  const anchors=[a(2,120,'high'),a(4,100,'low'),a(8,119,'high'),a(11,108,'low')],p=report('rising_wedge',anchors,108);
  const s=buildPatternStructure(p,observed(anchors),dates[20])!;
  expect(s.strokes[0].points.map(x=>x.price)).toEqual([120,100,119,108]);
  expect(s.strokes).toHaveLength(3);expect(s.fills).toHaveLength(1);
  expect(s.fills[0].every(x=>anchors.some(y=>y.time===x.time&&y.price===x.price))).toBe(true);
 });
 it('fills only between actual gap edges and separately marks full intraday fill',()=>{
  const anchors=[a(3,103,'high'),{...a(4,108,'low'),knownAt:dates[4]}],b=observed(anchors);b[4].open=108;b[4].high=110;b[4].close=109;b[7].low=102;
  const p={...report('gap_up',anchors,103),knownAt:dates[4],invalidation:{op:'touch_below' as const,price:103,confirmBars:1,minimumVolumeRatio:null},events:[{status:'confirmed' as const,knownAt:dates[4],evaluatorVersion:'v',reason:'gap'},{status:'invalidated' as const,knownAt:dates[7],evaluatorVersion:'v',reason:'fill'}]};
  const s=buildPatternStructure(p,b,dates[20])!;
  expect(s.fills[0].map(x=>x.price)).toEqual([103,108,108,103]);expect(s.events[1]).toMatchObject({point:{price:103,time:dates[7]},label:'已失效'});
 });
 it('does not derive structure for legacy/missing evidence or mismatched currency',()=>{
  const p=report('inverse_head_shoulders',hs),b=observed(hs);
  const version={id:'v',symbol:'V',timeframe:'1d',createdAt:'2026-12-21',status:'succeeded',snapshot:{first:dates[0],last:dates[20],source:'fixture',currency:'USD',count:21,capturedAt:'2026-12-21'},result:{schemaVersion:2,summary:'',pattern:null,patterns:[p],signal:null,keyLevels:[]}} as ChartAiView;
  expect(buildAiOverlaySegments([version],'latest','',b,'USD')[0].patternGroups?.[0].structure?.anchors.length).toBe(5);
  expect(buildAiOverlaySegments([version],'latest','',b,'HKD')[0].patternGroups?.[0].structure).toBeNull();
  const v1={...version,result:{...version.result!,schemaVersion:undefined,patterns:undefined,pattern:{label:'old',note:'old',drawings:p.drawings}}};
  expect(buildAiOverlaySegments([v1],'latest','',b,'USD')[0].patternGroups).toBeUndefined();
  expect(buildAiOverlaySegments([v1],'latest','',b,'USD')[0].drawings).toEqual(p.drawings);
 });
 it('supports observed M/W wings only at or before cutoff and with confirmed event',()=>{
  const aa=[a(4,115,'high'),a(8,105,'low'),a(12,115,'high')],p=report('double_top',aa,105);const b=observed(aa);b[16].close=103;
  const s=buildPatternStructure(p,b,dates[20])!;
  expect(s.strokes.some(x=>x.dashed&&x.points.at(-1)?.time===dates[16])).toBe(true);
  expect(buildPatternStructure(p,b,dates[15])?.strokes.some(x=>x.points.at(-1)?.time===dates[16])).toBe(false);
 });
 it('selects only real segments and can turn off nodes and fill, compatible display mode',()=>{
  const s=buildPatternStructure(report('inverse_head_shoulders',hs),observed(hs),dates[20])!;
  const chart={timeScale:()=>({timeToCoordinate:(t:string)=>dates.indexOf(t)*20})};
  const series={priceToCoordinate:(n:number)=>240-n,priceFormatter:()=>({format:(x:number)=>x.toFixed(2)})};
  const groups=[{key:'v:1d:p',label:'hs',color:'#b595f2',structure:s}];
  const prim=createPatternStructurePrimitive(chart as never,series as never,groups,{mode:'structure-fill',nodes:true,opacity:.17,focus:null});
  expect(prim.hitAt({x:40,y:141})?.point?.label).toBe('左肩');
  expect(prim.hitAt({x:40,y:20})).toBeNull();expect(distanceToSegment({x:2,y:2},{x:0,y:0},{x:4,y:0})).toBe(2);
  const fill=vi.fn(),ctx={fill,save:vi.fn(),restore:vi.fn(),beginPath:vi.fn(),rect:vi.fn(),clip:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),closePath:vi.fn()};
  const target={useMediaCoordinateSpace:(f:(v:unknown)=>void)=>f({context:ctx,mediaSize:{width:800,height:300}})};
  prim.paneViews!()[0].renderer()?.draw(target as never);expect(fill).toHaveBeenCalledTimes(3);
  fill.mockClear();createPatternStructurePrimitive(chart as never,series as never,groups,{mode:'structure',nodes:false,opacity:.17,focus:null}).paneViews!()[0].renderer()?.draw(target as never);expect(fill).not.toHaveBeenCalled();
  expect(patternDisplayMode('bounds')).toBe('bounds');expect(patternDisplayMode('bad')).toBe('structure-fill');
 });
});
