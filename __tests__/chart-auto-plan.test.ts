import {afterAll,beforeAll,beforeEach,describe,it,expect,vi} from 'vitest';
import {MongoClient,type Db} from 'mongodb';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
vi.mock('server-only',()=>({}));
vi.mock('@/lib/services/decision-codex',()=>({codexSettings:()=>null,runCodexSeat:vi.fn()}));
import {autoPlanInput,dispatchSession,closingPrint} from '@/lib/chart-auto-plan';
import {confirmedChartSnapshot} from '@/lib/services/chart-auto-market';
import {createAutoPlanService} from '@/lib/services/chart-auto-plan';
import {createChartAiWorker,createChartAiJobs} from '@/lib/services/chart-ai-jobs';
import {createBacktestService} from '@/lib/services/backtest-service';
import type {runCodexSeat} from '@/lib/services/decision-codex';
import {expectedSessions} from '@/lib/backtest-calendar';
import {randomUUID} from 'node:crypto';
import type {ChartAiSnapshot,ChartAiView} from '@/lib/chart-ai';
const session='2026-06-09';
const afterClose=new Date('2026-06-09T22:30:00Z');
const yahoo=(ticker='V',date=session,regular='2026-06-09T20:00:00Z')=>{
 const dates=expectedSessions('2026-01-05',date);
 const prices=dates.map((_,i)=>100+i/50);
 return {chart:{result:[{meta:{currency:'USD',instrumentType:'EQUITY',exchangeTimezoneName:'America/New_York',dataGranularity:'1d',symbol:ticker,regularMarketTime:Date.parse(regular)/1000},timestamp:dates.map(d=>Date.parse(d+'T15:00:00Z')/1000),indicators:{quote:[{open:prices,low:prices.map(v=>v-1),high:prices.map(v=>v+1),close:prices.map(v=>v+0.4),volume:dates.map(()=>1e6)}],adjclose:[{adjclose:prices}]}}]}};
};
describe('regular session gate',()=>{
 it('handles DST and excludes in-session, weekends, holidays and expired windows',()=>{
    expect(dispatchSession(new Date('2026-06-09T21:59:00Z'))).toBeNull();
    expect(dispatchSession(afterClose)).toBe(session);
    expect(dispatchSession(new Date('2026-06-10T13:24:00Z'))).toBe(session);
    expect(dispatchSession(new Date('2026-06-10T13:25:00Z'))).toBeNull();
    expect(dispatchSession(new Date('2026-06-13T10:00:00Z'))).toBe('2026-06-12');
    expect(dispatchSession(new Date('2026-06-14T10:00:00Z'))).toBeNull();
    expect(dispatchSession(new Date('2026-12-25T23:30:00Z'))).toBeNull();
    expect(dispatchSession(new Date('2026-12-28T23:01:00Z'))).toBe('2026-12-28');
    expect(closingPrint(new Date('2026-11-27T18:00:00Z'),'2026-11-27')).toBe(true);
    expect(closingPrint(new Date('2026-06-09T19:30:00Z'),session)).toBe(false);
 });
 it('only accepts exact completed USD regular session, rejects zero volume, stale close and future bars',()=>{
    const valid=confirmedChartSnapshot('V',session,yahoo(),afterClose);
    expect(valid.daily.bars.at(-1)?.time).toBe(session);
    expect(valid.weekly.bars.at(-1)?.time).toBe('2026-06-08');
    expect(valid.weekly.bars.at(-1)?.close).toBe(valid.daily.bars.at(-1)?.close);
    expect(valid.weekly.bars.at(-1)?.volume).toBe(2e6);
    expect(()=>confirmedChartSnapshot('V',session,yahoo('V',session,'2026-06-09T19:30:00Z'),afterClose)).toThrow('awaiting_close_print');
    expect(()=>confirmedChartSnapshot('V',session,yahoo('V','2026-06-08'),afterClose)).toThrow();
    expect(()=>confirmedChartSnapshot('V',session,yahoo('V','2026-06-10'),afterClose)).toThrow('awaiting_daily_bar');
    const partial=yahoo();partial.chart.result[0].indicators.quote[0].volume.at(-1);
    partial.chart.result[0].indicators.quote[0].volume[partial.chart.result[0].timestamp.length-1]=0;
    expect(()=>confirmedChartSnapshot('V',session,partial,afterClose)).toThrow('awaiting_daily_bar');
    const bad=yahoo();bad.chart.result[0].meta.currency='HKD';
    expect(()=>confirmedChartSnapshot('V',session,bad,afterClose)).toThrow('unsupported_or_missing_us_equity');
    expect(()=>confirmedChartSnapshot('V',session,yahoo(),new Date('2026-06-10T14:00Z'))).toThrow('session_closed');
 });
});
let mongo:MongoMemoryServer,client:MongoClient,db:Db;
const clock={now:new Date('2026-06-09T15:00Z')};
const fetchMarket=vi.fn(async(s:string,d:string,now:Date)=>confirmedChartSnapshot(s,d,yahoo(s),now));
const start=vi.fn(async(owner:string,daily:ChartAiSnapshot,weekly:ChartAiSnapshot,opts:{mode:'scheduled';asOf:string;scheduleId:string})=>{
    const prior=await db.collection('chart_ai_jobs').findOne({owner,mode:'scheduled',scheduleId:opts.scheduleId});
    const job=prior??{id:randomUUID(),owner,symbol:daily.symbol,timeframe:'1d',status:'queued',createdAt:clock.now.toISOString(),active:true,snapshot:daily,companionSnapshot:weekly,...opts};
    if(!prior)await db.collection('chart_ai_jobs').insertOne(job);
    return job as unknown as ChartAiView;
});
const config=(sources:('holdings'|'watchlist'|'explicit')[]=['explicit'],symbols=['V','AMZN'],enabled=true,revision=0)=>autoPlanInput.parse({enabled,sources,symbols,revision});
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('auto-plan-tests');},90000);
beforeEach(async()=>{await db.dropDatabase();vi.clearAllMocks();clock.now=new Date('2026-06-09T15:00Z');});
afterAll(async()=>{await client?.close();await mongo?.stop();});
describe('durable automatic plans',()=>{
 const svc=()=>createAutoPlanService(db,()=>clock.now,fetchMarket,start);
 it('opt-in, owner scoped and optimistic revision; no daylight or catchup; merged sources dedup',async()=>{
    const s=svc();expect((await s.list('a')).plan.enabled).toBe(false);
    expect(await s.runNext('a')).toBe(false);
    await s.configure('a',config(['watchlist','holdings','explicit'],['V','AMZN','BRK.B']));
    await expect(s.configure('a',config())).rejects.toThrow('revision_conflict');
    expect((await s.list('b')).plan.enabled).toBe(false);
    await db.collection('watchlists').insertMany([{userId:'a',symbol:'AMZN'},{userId:'a',symbol:'QQQ'},{userId:'b',symbol:'SPY'}]);
    await db.collection('ibkr_flex_configs').insertOne({_id:'a',accountId:'U1'} as never);
    await db.collection('ibkr_flex_daily').insertMany([{owner:'a',accountId:'U1',date:'2026-06-08',positions:[{appSymbol:'QQQ',currency:'USD',asset:'STK',quantity:2},{appSymbol:'MP',currency:'USD',asset:'OPT',quantity:1},{appSymbol:'META',currency:'USD',asset:'STK',quantity:0}]},{owner:'a',accountId:'U2',date:'2026-06-08',positions:[{appSymbol:'BAD',currency:'USD',asset:'ETF',quantity:1}]}]);
    expect(await s.runNext('a')).toBe(false);expect(start).not.toHaveBeenCalled();
    clock.now=afterClose;
    expect(await s.runNext('a')).toBe(true);
    const l=await s.list('a');expect(l.batches[0].symbols).toEqual(['AMZN','BRK-B','MP','QQQ','V']);expect(l.batches[0].holdingsDate).toBe('2026-06-08');
    expect(l.runs).toHaveLength(5);expect(l.runs.filter(x=>x.status==='submitted')).toHaveLength(1);
    expect(await s.runNext('a')).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);expect(start.mock.calls[0][3]).toEqual({mode:'scheduled',asOf:session,scheduleId:l.runs.find(x=>x.status==='submitted')!.id});
    expect((await s.list('b')).runs).toEqual([]);
    // Closed-session data cannot be backfilled as though its old forecast existed.
    clock.now=new Date('2026-06-10T14:00Z');await s.runNext('a');expect((await s.list('a')).runs.filter(x=>x.status==='skipped')).toHaveLength(4);
    expect((await s.list('a')).batches).toHaveLength(1);
 });
 it('records real completion time even if the model finishes after next market open, never rescans succeeded same-session jobs',async()=>{
    const s=svc();await s.configure('a',config(['explicit'],['V']));clock.now=afterClose;
    await s.runNext('a');
    const job=(await db.collection('chart_ai_jobs').findOne({owner:'a'}))!;
    clock.now=new Date('2026-06-10T14:30Z');
    await db.collection('chart_ai_jobs').updateOne({owner:'a',id:job.id},{$set:{status:'succeeded',active:false,finishedAt:clock.now.toISOString()}});
    await s.runNext('a');const l=await s.list('a');
    expect(l.runs[0]).toMatchObject({status:'succeeded',finishedAt:'2026-06-10T14:30:00.000Z',session:'2026-06-09'});
    expect(start).toHaveBeenCalledTimes(1);
    expect(l.batches).toHaveLength(1);
 });
 it('retries incomplete data and recovers an accepted job after a bookkeeping crash without new inference',async()=>{
    const s=svc();await s.configure('a',config(['explicit'],['V']));clock.now=afterClose;
    fetchMarket.mockRejectedValueOnce(new Error('awaiting_daily_bar'));
    await s.runNext('a');expect((await s.list('a')).runs[0]).toMatchObject({status:'waiting',attempts:1,lastError:'awaiting_daily_bar'});
    expect(start).not.toHaveBeenCalled();
    clock.now=new Date('2026-06-09T22:33:00Z');await s.runNext('a');
    const r=(await s.list('a')).runs[0];expect(r.status).toBe('submitted');
    await db.collection('chart_auto_runs').updateOne({owner:'a',id:r.id},{$set:{status:'dispatching',lease:'crash',leaseUntil:new Date(0)},$unset:{jobId:''}});
    await svc().runNext('a');expect((await s.list('a')).runs[0].jobId).toBe(r.jobId);
    expect(start).toHaveBeenCalledTimes(1);
    await db.collection('chart_ai_jobs').updateOne({owner:'a',id:r.jobId},{$set:{status:'failed',active:false,error:'codex_timed_out'}});
    await svc().runNext('a');expect((await s.list('a')).runs[0]).toMatchObject({status:'failed',lastError:'codex_timed_out'});
    expect(start).toHaveBeenCalledTimes(1);
 });
 it('does not create a catch-up batch when enabled next morning and does not enqueue paused rows',async()=>{
    const s=svc();clock.now=new Date('2026-06-10T08:30Z');await s.configure('b',config());
    await s.runNext('b');expect((await s.list('b')).batches).toEqual([]);
    clock.now=new Date('2026-06-09T15:00Z');await s.configure('a',config());clock.now=afterClose;await s.runNext('a');
    await s.configure('a',config(['explicit'],['V','AMZN'],false,1));await s.runNext('a');
    expect((await s.list('a')).runs.map(r=>r.status).sort()).toEqual(['skipped','submitted']);
    expect(start).toHaveBeenCalledTimes(1);
 });
});

it('integrates automatic plan → actual chart worker → permanent validation ledger, and isolates historical run',async()=>{
 const owner='integration',clockNow=new Date('2026-06-09T22:30:00Z');clock.now=clockNow;
 // Both services use the same actual simulated wall clock; record completion
 // after the next opening to ensure the validation cannot backdate it.
 vi.setSystemTime(clockNow);
 try{
  const service=createAutoPlanService(db,()=>clock.now,fetchMarket),settings={owner,url:'ws://localhost:1234',token:'x'.repeat(24),cwd:'/tmp'};
  await service.configure(owner,config(['explicit'],['V']));clock.now=new Date('2026-06-10T13:20Z');vi.setSystemTime(clock.now);expect(await service.runNext(owner)).toBe(true);
  const before=(await service.list(owner)).runs[0];expect(before.status).toBe('submitted');
  const chart=createChartAiJobs(db),snapshot=confirmedChartSnapshot('V',session,yahoo(),clock.now);
  const seat=vi.fn(async(_cfg,prompt,schema)=>{const blind=prompt.includes('匿名指数');const generic={summary:'Observed structure',selections:[],discoveries:[],supportingPatternIds:[],opposingPatternIds:[],keyLevels:[],signal:{direction:'HOLD',rationale:'No confirmed structure',entryPrice:null,stopLoss:null,takeProfit:null}};return {value:schema.parse({daily:generic,weekly:generic,combinedSummary:'Both frames'}),model:'fixture'};}) as unknown as typeof runCodexSeat;
  clock.now=new Date('2026-06-10T13:35Z');vi.setSystemTime(clock.now);
  expect(await createChartAiWorker(db,settings,seat,async()=>{throw Error('context fixture unavailable');}).runNext()).toBe(true);
  await service.runNext(owner);
  const completed=(await service.list(owner)).runs[0];expect(completed.status).toBe('succeeded');expect(completed.jobId).toBe(before.jobId);expect(completed.finishedAt).toBe(clock.now.toISOString());
  const bt=createBacktestService(db,undefined,()=>clock.now);await bt.register(owner);
  const v=await bt.chartValidation(owner,completed.jobId!,'1d');expect(v).toMatchObject({cohort:'prospective',source:{asOf:session,chartMode:'scheduled',issuedAt:clock.now.toISOString()}});
  expect(v.checkpoints[0].dueDate).toBe('2026-06-17');
  const h=await chart.start(owner,snapshot.daily,snapshot.weekly,{mode:'historical',asOf:session});
  expect(await createChartAiWorker(db,settings,seat,async()=>{throw Error('context fixture unavailable');}).runNext()).toBe(true);
  await bt.register(owner);const sim=await bt.chartValidation(owner,h.id,'1d');
  expect(sim.cohort).toBe('simulation');expect(sim.checkpoints[0].dueDate).toBe('2026-06-16');
  expect((await chart.latest(owner,snapshot.daily))?.id).toBe(before.jobId);expect((await chart.latest(owner,snapshot.daily,'historical'))?.id).toBe(h.id);
  expect((await bt.chartValidationList(owner,{mode:'scheduled',cohort:'prospective',timeframe:'1d',window:5,groupBy:'symbol'})).total).toBe(1);
  expect((await bt.chartValidationList(owner,{mode:'historical',cohort:'simulation',timeframe:'1d',window:5,groupBy:'symbol'})).total).toBe(1);
 }finally{vi.useRealTimers();}
});
