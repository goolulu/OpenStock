import {describe,it,expect,vi,beforeAll,afterAll,beforeEach} from 'vitest';
import {z} from 'zod';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {MongoClient,type Db} from 'mongodb';
vi.mock('server-only',()=>({}));
import {addDays} from '@/lib/backtest';
import {expectedSessions} from '@/lib/backtest-calendar';
import {weeklyChartBars} from '@/lib/chart-bars';
import {checkedSnapshot,type ChartAiSnapshot} from '@/lib/chart-ai';
import {causalPivots,scanSnapshot,validateDiscovery,indicators,evaluateCandidate,type PatternType,type PatternCandidate} from '@/lib/chart-pattern-v2';
import {chartAiV2Response,chartV2Analysis,freezeScan} from '@/lib/chart-ai-v2-analysis';
import {jointV2Snapshots} from '@/lib/chart-ai-v2-snapshot';
import {createChartAiJobs,createChartAiWorker} from '@/lib/services/chart-ai-jobs';
import type {runCodexSeat} from '@/lib/services/decision-codex';
type Bar={time:string;open:number;high:number;low:number;close:number;volume?:number};
const dates=expectedSessions('2024-01-02','2026-12-30');
const bar=(v:number,i:number,vol=1000):Bar=>({time:dates[i],open:v,high:v+.15,low:v-.15,close:v,volume:vol});
function waves(values:number[],base=100,start=30){
 const prices=Array.from({length:start},(_,i)=>base+i*.005);const indices:number[]=[];
 for(const value of values){const prev=prices.at(-1)!;for(let k=1;k<=5;k++)prices.push(prev+(value-prev)*k/5);indices.push(prices.length-1);}
 const end=prices.at(-1)!,dir=values.at(-1)!>values.at(-2)!?-1:1;
 for(let k=1;k<=4;k++)prices.push(end+dir*k*.2);
 return {bars:prices.map((v,i)=>bar(v,i)),indices};
}
function snap(bars:Bar[],closedThrough=bars.at(-1)!.time,timeframe:'1d'|'1w'='1d'):ChartAiSnapshot{return checkedSnapshot({symbol:'SECRETCO',timeframe},'fixture','USD',bars,new Date('2026-12-31T12:00Z'),{schemaVersion:2,closedThrough,asOf:closedThrough,calendarId:'US_REGULAR',priceBasis:'fixture',corporateActionsAvailable:true,corporateActions:[]});}
function claimed(type:PatternType,values:number[],base=100){const f=waves(values,base);return validateDiscovery(snap(f.bars),{type,label:type,note:'fixture',anchorTimes:f.indices.map(i=>f.bars[i].time)});}
describe('causal deterministic geometry',()=>{
 it('requires two right-hand bars before revealing a pivot, never uses a partial candle',()=>{
  const f=waves([110,95,110,96]);const target=f.indices[0];
  expect(causalPivots(f.bars.slice(0,target+2)).some(p=>p.index===target)).toBe(false);
  expect(causalPivots(f.bars.slice(0,target+3)).find(p=>p.index===target)?.knownAt).toBe(f.bars[target+2].time);
  const t=f.indices[2];const partial=snap(f.bars,f.bars[t+1].time);expect(scanSnapshot(partial,'p').candidates.some(c=>!['gap_up','gap_down'].includes(c.type)&&c.anchors.some(x=>x.time===f.bars[t].time))).toBe(false);
 });
 it.each([
 ['double_top',[110,96,110],100],['double_bottom',[90,104,90],100],
 ['head_shoulders',[110,97,116,97,110],100],['inverse_head_shoulders',[90,103,84,103,90],100],
 ['range',[110,95,110,95],100],['uptrend',[110,96,115,102],100],['downtrend',[90,104,85,99],100],
 ['ascending_channel',[110,96,115,101],100],['descending_channel',[90,104,85,99],100],
 ['ascending_triangle',[110,95,110,102],100],['descending_triangle',[90,105,90,98],100],
 ['symmetric_triangle',[110,90,106,96],100],
 ['bullish_structure_shift',[110,96,105,91,116,99],100],['bearish_structure_shift',[90,104,95,109,84,101],100],
 ] as [PatternType,number[],number][])('detects validated %s from confirmed alternating anchors',(type,values,base)=>{
  const c=claimed(type,values,base);expect(c?.type).toBe(type);expect(c?.anchors.length).toBe(values.length);expect(c!.anchors.every(a=>a.knownAt>a.time)).toBe(true);
 });
 it('rejects geometry outside tolerance, made-up dates and reordered or unconfirmed anchors',()=>{
  expect(claimed('double_top',[110,96,118])).toBeNull();expect(claimed('head_shoulders',[110,97,110,97,110])).toBeNull();
  const f=waves([110,96,110]),s=snap(f.bars),t=f.indices.map(i=>f.bars[i].time);
  expect(validateDiscovery(s,{type:'double_top',label:'x',note:'x',anchorTimes:[t[2],t[1],t[0]]})).toBeNull();
  expect(validateDiscovery(s,{type:'double_top',label:'x',note:'x',anchorTimes:[t[0],t[1],'1990-01-01']})).toBeNull();
  expect(validateDiscovery(snap(f.bars,f.bars[f.indices[2]+1].time),{type:'double_top',label:'x',note:'x',anchorTimes:t})).toBeNull();
 });
 it('flags require actual impulse, not an arbitrary channel',()=>{
  function fixture(type:'bull_flag'|'bear_flag',sign:number){const p=Array.from({length:25},(_,i)=>100+i*.004);for(let k=1;k<=10;k++)p.push(100+sign*3*k);const peaks=[130,126,129,125].map(v=>100+sign*(v-100));const piv:number[]=[];p.pop();for(const x of peaks){const prev=p.at(-1)!;for(let k=1;k<=3;k++)p.push(prev+(x-prev)*k/3);piv.push(p.length-1);}for(let k=1;k<=3;k++)p.push(peaks.at(-1)!+sign*.2*k);const bars=p.map((v,i)=>bar(v,i));return validateDiscovery(snap(bars),{type,label:type,note:'x',anchorTimes:piv.map(i=>bars[i].time)});}
  expect(fixture('bull_flag',1)?.type).toBe('bull_flag');expect(fixture('bear_flag',-1)?.type).toBe('bear_flag');
  expect(claimed('bull_flag',[110,96,105,91])).toBeNull();
 });
 it('requires volume for breakout, distinguishes retest and false breakout',()=>{
  const b=Array.from({length:40},(_,i)=>bar(100+i%2*.1,i));
  b.push(bar(103,40,3000),bar(101,41),bar(100.24,42),bar(100.1,43),bar(99,44));
  // explicit low touch while closing back outside the old range
  b[41].low=100;
  const retest=scanSnapshot(snap(b),'r').candidates;expect(retest.map(c=>c.type)).toContain('volume_breakout');expect(retest.map(c=>c.type)).toContain('breakout_retest');
  const fail=b.slice(0,41).concat(bar(99,41));expect(scanSnapshot(snap(fail),'f').candidates.map(c=>c.type)).toContain('false_breakout');
  b[40].volume=undefined;expect(scanSnapshot(snap(b),'n').candidates.some(c=>c.type==='volume_breakout')).toBe(false);
 });
 it('computes warmup indicators, missing volume stays null, and closes both predicates as ambiguous',()=>{
  const b=Array.from({length:250},(_,i)=>bar(100+i*.1,i));b[249].volume=undefined;
  expect(indicators(b)).toMatchObject({EMA200:expect.any(Number),RSI14:100,ATR14:expect.any(Number),MACD:expect.any(Object),volumeRatio:null});
  expect(indicators(b.slice(0,15)).EMA200).toBeNull();
  const c={knownAt:b.at(-1)!.time,events:[],category:'trend' as const,trigger:{op:'close_above' as const,price:100,confirmBars:1,minimumVolumeRatio:null},invalidation:{op:'close_below' as const,price:200,confirmBars:1,minimumVolumeRatio:null}};
  expect(evaluateCandidate(c,b).status).toBe('ambiguous');
 });
});
describe('V2 immutable scan and model boundary',()=>{
 const f=waves([110,96,110,95,112,97,115,99,116,100,115,98]);const s=snap(f.bars);
 it('per-period target and warmup, partial week ends after the prior complete week',()=>{
  const bars=dates.slice(0,620).map((_,i)=>bar(100+i*.1,i)),day=bars.at(-1)!.time,week=weeklyChartBars(bars);
  const snap=jointV2Snapshots('V',{source:'Yahoo Finance',currency:'USD',bars,calendarId:'US_REGULAR',corporateActions:[]},{source:'Yahoo Finance',currency:'USD',bars:week},new Date('2026-12-31T15:00Z'),day);
  expect(snap.daily.bars).toHaveLength(250);expect(snap.daily.v2!.warmupBars.length).toBe(370);expect(snap.weekly.v2!.knownSessions![snap.weekly.v2!.closedThrough!]<=day).toBe(true);
 });
 it('scan counts and stable IDs are independent of ranking/owner/cohort; full ledger persists if model omits shapes',()=>{
  const x=freezeScan('a','manual','one',s),y=freezeScan('a','manual','two',s),other=freezeScan('b','manual','x',s);
  expect(x.rawCount).toBe(x.uniqueCount+x.deduplicatedCount);expect(x.uniqueCount).toBeGreaterThan(3);expect(x.candidates.map(c=>c.candidateKey)).toEqual(y.candidates.map(c=>c.candidateKey));expect(other.candidates[0].candidateKey).not.toBe(x.candidates[0].candidateKey);
  const b=snap(f.bars.map((v,i)=>({...v,time:addDays('2020-01-06',i*7)})),addDays('2020-01-06',(f.bars.length-1)*7),'1w');b.v2!.asOf=s.v2!.asOf;
  const wb=freezeScan('a','manual','one',b),ana=chartV2Analysis('a','manual',s,b,x,wb);
  const none={summary:'no',keyLevels:[],signal:{direction:'BUY',rationale:'unverified',entryPrice:100,stopLoss:90,takeProfit:110},selections:[{candidateKey:'bad',note:'unknown'}],discoveries:[{label:'Fake',type:'custom',anchorTimes:[s.bars[0].time,s.bars[1].time],note:'unknown'}],supportingPatternIds:['bad'],opposingPatternIds:[]};
  const decoded=ana.decode({combinedSummary:'None',daily:none,weekly:{...none,discoveries:[]}});
  expect(decoded.result).toMatchObject({schemaVersion:2,patterns:[],pattern:null,hypotheses:[{label:'Fake'}],signal:{direction:'HOLD'}});
  expect(x.unselectedIds).toHaveLength(x.uniqueCount);expect(JSON.stringify(z.toJSONSchema(chartAiV2Response,{target:'draft-7'}))).not.toContain('oneOf');
 });
 it('blind prompt hides symbol, real dates, identifiers and absolute price; selected shapes are rebuilt locally',()=>{
  const b=snap(f.bars.map((v,i)=>({...v,time:addDays('2020-01-06',i*7)})),addDays('2020-01-06',(f.bars.length-1)*7),'1w');b.v2!.asOf=s.v2!.asOf;
  const x=freezeScan('a','historical','one',s),y=freezeScan('a','historical','one',b);
  const ana=chartV2Analysis('a','historical',s,b,x,y,true);
  expect(ana.prompt).not.toContain('SECRETCO');expect(ana.prompt).not.toContain(s.v2!.asOf);expect(ana.prompt).not.toContain(x.candidates[0].candidateKey);
  const out={summary:'ok',keyLevels:[],signal:null,selections:[{candidateKey:'c1',note:'evidence'}],discoveries:[],supportingPatternIds:[],opposingPatternIds:[]};
  const d=ana.decode({combinedSummary:'ok',daily:out,weekly:out});expect(d.result.patterns?.length).toBe(1);expect(d.result.pattern?.label).toBe(d.result.patterns?.[0].label);expect(d.result.patterns?.[0].anchors[0].time).toMatch(/^2024-/);
 });
});
let mongo:MongoMemoryServer,client:MongoClient,db:Db;
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('v2');},30000);
afterAll(async()=>{await client?.close();await mongo?.stop();});
beforeEach(async()=>{await db.dropDatabase();});
it('worker persists full scan even on remote failure, never publishes, retains selected V2 output & scoped saves',async()=>{
 const b=dates.slice(0,600).map((_,i)=>bar(100+Math.sin(i/4)*5+i*.01,i)),w=weeklyChartBars(b),now=new Date('2026-12-31T12:00Z'),d=jointV2Snapshots('V',{source:'Yahoo Finance',currency:'USD',bars:b,calendarId:'US_REGULAR',corporateActions:[]},{source:'Yahoo Finance',currency:'USD',bars:w},now,b.at(-1)!.time);
 const svc=createChartAiJobs(db),job=await svc.start('a',d.daily,d.weekly),cfg={owner:'a',url:'ws://localhost:1234',token:'x'.repeat(40),cwd:'/tmp'};
 const fail=vi.fn(async()=>{throw Error('codex_timeout');}) as unknown as typeof runCodexSeat;
 await createChartAiWorker(db,cfg,fail,async()=>{throw Error('context fixture unavailable');}).runNext();const failed=await svc.jobs.findOne({id:job.id});expect(failed?.status).toBe('failed');expect(failed?.scanLedgers?.['1d']?.uniqueCount).toBeGreaterThan(3);expect(failed).not.toHaveProperty('expiresAt');
 const next=await svc.start('a',d.daily,d.weekly);const out={summary:'OK',keyLevels:[],signal:null,selections:[{candidateKey:'c1',note:'evidence'},{candidateKey:'c2',note:'second'}],discoveries:[],supportingPatternIds:[],opposingPatternIds:[]};
 const seat=vi.fn(async(_cfg,_prompt,schema)=>({value:schema.parse({combinedSummary:'OK',daily:out,weekly:out}),model:'fixture'})) as unknown as typeof runCodexSeat;
 await createChartAiWorker(db,cfg,seat,async()=>{throw Error('context fixture unavailable');}).runNext();const view=await svc.latest('a',d.daily);expect(view?.status).toBe('succeeded');expect(view?.result?.patterns?.length).toBe(2);expect(view).not.toHaveProperty('scanLedgers');expect(await svc.latest('b',d.daily)).toBeNull();
 const selected=view!.result!.patterns![1];await svc.saved('a',next.id,{savedPattern:{id:'saved'} as never},false,selected.id);expect((await svc.latest('a',d.daily))?.savedPatterns?.[selected.id]).toMatchObject({id:'saved'});expect((await svc.latest('a',d.weekly))?.savedPatterns).toBeUndefined();
 expect((await svc.jobs.findOne({id:next.id}))?.scanLedgers?.['1d']?.selectedIds).toHaveLength(2);
});

it('retains cross-session identity and append-only state events with frozen trigger; no cohort or adjusted-price collision',()=>{
 const f=waves([110,96,110]),before=snap(f.bars),first=freezeScan('a','scheduled','day1',before);
 const old=first.candidates.find(c=>c.type==='double_top')!;expect(old.status).toBe('forming');
 const more=f.bars.concat(bar(112,f.bars.length)),after=snap(more),next=freezeScan('a','scheduled','day2',after,first);
 const current=next.candidates.find(c=>c.candidateKey===old.candidateKey)??next.carried?.find(c=>c.candidateKey===old.candidateKey);
 expect(current).toMatchObject({candidateKey:old.candidateKey,trigger:old.trigger,status:'invalidated'});
 expect(current!.events.slice(0,old.events.length)).toEqual(old.events);
 expect(current!.events.at(-1)?.knownAt).toBe(more.at(-1)?.time);
 expect(old.status).toBe('forming');expect(first.candidates.find(c=>c.type==='double_top')?.events).toHaveLength(1);
 const revised=snap(more.map(x=>({...x,open:x.open/2,high:x.high/2,low:x.low/2,close:x.close/2})));
 const changed=freezeScan('a','scheduled','revised',revised,first);
 expect(changed.candidates.find(c=>c.type==='double_top')?.candidateKey).not.toBe(old.candidateKey);
 const separate=freezeScan('a','historical','historical',after,first);
 // Worker only supplies previous ledger of the same mode, but the pure function
 // also refuses cross-cohort input supplied by an accidental future caller.
 expect(separate.candidates.find(c=>c.type==='double_top')?.candidateKey).not.toBe(old.candidateKey);
});
it('weekly knownAt is completed session, not the week-start label; no confirmation from a partial last week',()=>{
 const f=waves([110,96,110]),weeklyBars=f.bars.map((v,i)=>({...v,time:addDays('2023-01-02',7*i)}));
 const known=Object.fromEntries(weeklyBars.map(b=>[b.time,addDays(b.time,4)]));
 const q=snap(weeklyBars,weeklyBars.at(-2)!.time,'1w');q.v2!.knownSessions=known;
 const run=freezeScan('a','manual','one',q);const c=run.candidates.find(c=>c.type==='double_top')!;
 expect(c.anchors[0].knownAt).toBe(addDays(weeklyBars[f.indices[0]+2].time,4));
 expect(c.events[0].knownAt).toBe(c.knownAt);expect(c.knownAt<=known[q.v2!.closedThrough!]).toBe(true);
});

it('records exclusion for known split inside geometry without claiming a confirmed signal',()=>{
 const f=waves([110,96,110]);const s=snap(f.bars);s.v2!.corporateActions=[{date:f.bars[f.indices[1]].time,kind:'split',numerator:2,denominator:1}];s.v2!.corporateActionsAvailable=true;
 const scan=scanSnapshot(s,'split');expect(scan.excludedCandidates?.some(c=>c.type==='double_top')).toBe(true);expect(scan.candidates.some(c=>c.type==='double_top')).toBe(false);
 expect(scan.rawCount).toBe(scan.uniqueCount+scan.deduplicatedCount+(scan.excludedCandidates?.length??0));
 expect(validateDiscovery(s,{type:'double_top',label:'x',note:'x',anchorTimes:f.indices.map(i=>f.bars[i].time)})).toBeNull();
});

it('neutral range confirms either direction, records breakout direction and rejects a return inside; continuous trend expires',()=>{
 const b=dates.slice(0,70).map((_,i)=>bar(100,i)),condition=(op:'close_above'|'close_below',price:number)=>({op,price,confirmBars:1,minimumVolumeRatio:null});
 const base={direction:'neutral' as const,category:'consolidation' as const,knownAt:b[0].time,events:[],trigger:condition('close_above',105),invalidation:condition('close_below',95)};
 const down=evaluateCandidate(base,[bar(100,0),bar(94,1)]);
 expect(down).toMatchObject({status:'confirmed',breakoutDirection:'bearish'});expect(down.events.at(-1)?.breakoutDirection).toBe('bearish');
 expect(evaluateCandidate({...base,events:down.events,breakoutDirection:'bearish'},[bar(100,0),bar(94,1),bar(96,2)]).status).toBe('invalidated');
 expect(evaluateCandidate(base,[bar(100,0),bar(106,1)]).breakoutDirection).toBe('bullish');
 expect(evaluateCandidate({...base,direction:'bullish',invalidation:condition('close_below',90)},b.map((x,i)=>bar(110,i))).status).toBe('expired');
 expect(evaluateCandidate(base,b.slice(20)).status).toBe('ambiguous');
});
it('detects a breakout more than sixty bars ago and refuses unknown company-action data',()=>{
 const b=dates.slice(0,130).map((_,i)=>bar(i===30?110:100,i,i===30?4000:1000));
 const s=snap(b),scan=scanSnapshot(s,'long');expect(scan.candidates.some(x=>x.type==='volume_breakout'&&x.endTime===b[30].time)).toBe(true);
 s.v2!.corporateActionsAvailable=false;expect(scanSnapshot(s,'unknown').candidates).toHaveLength(0);
});
it('requires calendar evidence even with asOf; truncates an ancient gap rather than discarding a contiguous suffix',()=>{
 const b=dates.slice(0,620).map((_,i)=>bar(100+i*.1,i)).filter((_,i)=>i!==4),w=weeklyChartBars(b),day=b.at(-1)!.time,now=new Date('2026-12-31T15:00Z');
 const src={source:'Yahoo Finance',currency:'USD',bars:b,corporateActions:[]},week={source:src.source,currency:src.currency,bars:w};
 expect(jointV2Snapshots('V',src,week,now,day).daily.v2?.closedThrough).toBeNull();
 const confirmed=jointV2Snapshots('V',{...src,calendarId:'US_REGULAR'},week,now,day);
 expect(confirmed.daily.v2?.closedThrough).toBe(day);expect(confirmed.daily.bars.length).toBe(250);
});

it('small revisions do not fork confirmed candidate identity; frozen initial anchors and aliases survive',()=>{
 const f=waves([110,96,110]),b=f.bars.concat(bar(94,f.bars.length)),first=freezeScan('a','scheduled','one',snap(b));
 const old=first.candidates.find(x=>x.type==='double_top')!;expect(old.status).toBe('confirmed');
 const revision=b.map(x=>({...x,open:x.open+.05,high:x.high+.05,low:x.low+.05,close:x.close+.05})).concat(bar(94,b.length));
 const next=freezeScan('a','scheduled','two',snap(revision),first),current=next.candidates.find(x=>x.type==='double_top')!;
 expect(current.candidateKey).toBe(old.candidateKey);expect(current.anchors).toEqual(old.anchors);expect(current.aliases.length).toBeGreaterThan(0);expect(next.carried?.some(c=>c.candidateKey===old.candidateKey)).toBe(false);
});
it('server refuses BUY even when the model hides a confirmed opposing scanner candidate; unknown anchors remain auditable',()=>{
 const f=waves([110,96,110,95,112,97,115,99,116,100,115,98]),s=snap(f.bars),w=snap(f.bars.map((v,i)=>({...v,time:addDays('2020-01-06',i*7)})),addDays('2020-01-06',(f.bars.length-1)*7),'1w');w.v2!.asOf=s.v2!.asOf;
 const a=freezeScan('a','manual','a',s),b=freezeScan('a','manual','a',w),bull=a.candidates.find(c=>c.direction==='bullish')!,bear=a.candidates.find(c=>c.direction==='bearish')!;expect(bull&&bear).toBeTruthy();bull.status=bear.status='confirmed';
 const ana=chartV2Analysis('a','manual',s,w,a,b),id='c'+(a.offeredIds!.indexOf(bull.candidateKey)+1),out={summary:'support',keyLevels:[],signal:{direction:'BUY',rationale:'buy',entryPrice:100,stopLoss:90,takeProfit:110},selections:[{candidateKey:id,note:'ok'}],discoveries:[{label:'unknown',type:'custom',anchorTimes:[s.bars[0].time,s.bars[1].time],note:'unknown'}],supportingPatternIds:[id],opposingPatternIds:[]};
 const d=ana.decode({combinedSummary:'ok',daily:out,weekly:{...out,signal:null,selections:[],discoveries:[],supportingPatternIds:[]}});
 expect(d.result.signal?.direction).toBe('HOLD');expect(a.hypotheses[0].anchorTimes).toEqual(out.discoveries[0].anchorTimes);
});
it('a rediscovered candidate outside the offered prompt belongs only to discovery, not agent selection',()=>{
 const f=waves([110,96,110]),s=snap(f.bars),w=snap(f.bars.map((v,i)=>({...v,time:addDays('2020-01-06',i*7)})),addDays('2020-01-06',(f.bars.length-1)*7),'1w');w.v2!.asOf=s.v2!.asOf;
 const a=freezeScan('a','manual','one',s),b=freezeScan('a','manual','one',w),real=a.candidates.find(c=>c.type==='double_top')!;
 a.candidates=[real,...Array.from({length:85},(_,i)=>({...real,candidateKey:'fixture'+i,knownAt:addDays(real.knownAt,1),anchors:real.anchors.map(x=>({...x,time:'2026-01-01'}))}))];a.uniqueCount=a.candidates.length;
 const ana=chartV2Analysis('a','manual',s,w,a,b);expect(a.offeredIds).not.toContain(real.candidateKey);
 const out={summary:'ok',keyLevels:[],signal:null,selections:[],discoveries:[{type:'double_top',label:'DT',anchorTimes:real.anchors.map(a=>a.time),note:'observed'}],supportingPatternIds:[],opposingPatternIds:[]};
 const d=ana.decode({combinedSummary:'ok',daily:out,weekly:{...out,discoveries:[]}});
 expect(d.result.patterns?.[0].source).toBe('agent_discovery');expect(a.selectedIds).not.toContain(real.candidateKey);expect(a.agentDiscoveries.some(c=>c.candidateKey===real.candidateKey)).toBe(true);
});

it('does not retroactively confirm a prior observed forming state after a historical quote revision',()=>{
 const b=dates.slice(0,8).map((_,i)=>bar(i===6?110:100,i)),cond=(op:'close_above'|'close_below',price:number)=>({op,price,confirmBars:1,minimumVolumeRatio:null});
 const c={knownAt:b[0].time,category:'trend' as const,direction:'bullish' as const,trigger:cond('close_above',105),invalidation:cond('close_below',95),events:[{status:'detected' as const,knownAt:b[0].time,evaluatorVersion:'close-v2',reason:'previously persisted'}]};
 expect(evaluateCandidate(c,b).status).toBe('confirmed');
 expect(evaluateCandidate(c,b,b[6].time).status).toBe('forming');
});
