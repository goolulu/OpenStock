import {afterAll,beforeAll,beforeEach,it,expect,vi} from 'vitest';
import {MongoClient,type Db} from 'mongodb';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
vi.mock('@/lib/services/decision-codex',()=>({codexSettings:()=>null,runCodexSeat:vi.fn()}));
import {explanationService} from '@/lib/services/backtest-explanation';
import {createBacktestService} from '@/lib/services/backtest-service';
import {parseYahoo} from '@/lib/services/backtest-market';
import {emptyDecision} from '@/lib/investment-decision';
import {expectedSessions} from '@/lib/backtest-calendar';
import type {Config,History} from '@/lib/backtest';
let mongo:MongoMemoryServer,client:MongoClient,db:Db;
const clock={now:new Date('2026-06-10T15:00Z')};
const market=async(symbol:string,from:string,to:string,now:Date):Promise<History>=>({symbol,source:'Yahoo Finance',currency:'USD',retrievedAt:now.toISOString(),splits:[],bars:expectedSessions(from,to).map((date,i)=>({date,open:100+i/20,high:101+i/20,low:99+i/20,close:100+i/20,adjustedClose:100+i/20,dividend:0}))});
const c:Config={symbol:'V',source:'ema',start:'2026-01-05',end:'2026-01-30',capital:10000,maxWeight:20,commission:1,slippageBps:5,benchmark:'SPY',fast:2,slow:3};
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('backtest-tests');},90000);
beforeEach(async()=>{await db.dropDatabase();clock.now=new Date('2026-06-10T15:00Z');});
afterAll(async()=>{await client?.close();await mongo?.stop();});
it('durable queue, one active job, owner isolation, repeat request idempotent; source data frozen',async()=>{const svc=createBacktestService(db,market,()=>clock.now);const r=await svc.start('alice',c);expect((await svc.start('alice',c)).id).toBe(r.id);await expect(svc.start('alice',{...c,capital:11000})).rejects.toThrow('backtest_busy');await expect(svc.readRun('bob',r.id)).rejects.toThrow('not_found');expect(await svc.executeOne()).toBe(true);const saved=await svc.readRun('alice',r.id);expect(saved.status).toBe('complete');expect(saved.result?.dataHash).toHaveLength(64);expect((await svc.list('alice')).runs[0].metrics).toEqual(saved.result?.metrics);expect((await svc.list('bob')).runs).toEqual([]);});
it('registers original approved snapshot independently and only once; later changes cannot rewrite it or scores',async()=>{const d=emptyDecision();d.thesis='Frozen first thesis';d.invalidation='Revenue below threshold';d.plan={entries:[{label:'entry',low:95,high:105,limit:100,quantity:10,condition:'price'}],riskPct:1,stop:90,targets:[{price:120,action:'exit'}],exitRule:'stop',status:'planned'};d.targetWeight=20;const a={revision:2,at:'2026-01-02T22:00:00Z',draft:d};
await db.collection('investment_decisions').insertOne({_id:'d',owner:'alice',symbol:'V',approved:a,history:[{kind:'approved',revision:2,at:a.at,snapshot:d}],draft:{...d,thesis:'edited later'}} as never);
const svc=createBacktestService(db,market,()=>clock.now);await svc.register('alice');await svc.register('alice');const l=await svc.list('alice');expect(l.validations).toHaveLength(1);expect(l.validations[0].cohort).toBe('archive');const id=l.validations[0].id;expect((await svc.readValidation('alice',id)).source.thesis).toBe('Frozen first thesis');await expect(svc.readValidation('bob',id)).rejects.toThrow('not_found');await svc.evaluateOne();const before=await svc.readValidation('alice',id);expect(before.checkpoints[0].status).toBe('scored');expect(before.checkpoints[0].dataHash).toHaveLength(64);await db.collection('investment_decisions').updateOne({_id:'d'} as never,{$set:{'approved.draft.thesis':'wrong later','history.0.snapshot.thesis':'wrong later'}});await svc.register('alice');clock.now=new Date('2026-07-30T15:00Z');await svc.evaluateOne();const after=await svc.readValidation('alice',id);expect(after.source.thesis).toBe('Frozen first thesis');expect(after.checkpoints[0]).toEqual(before.checkpoints[0]);expect(after.checkpoints[2].status).toBe('scored');});
it('records dated thesis evidence only within matured window, keeps original score',async()=>{const d=emptyDecision();d.thesis='Frozen';d.invalidation='Threshold';const a={revision:2,at:'2026-01-02T22:00:00Z',draft:d};await db.collection('investment_decisions').insertOne({_id:'d',owner:'alice',symbol:'V',approved:a,history:[],draft:d} as never);const svc=createBacktestService(db,market,()=>clock.now);await svc.register('alice');await svc.evaluateOne();const id=(await svc.list('alice')).validations[0].id,before=await svc.readValidation('alice',id);const x={id,window:30 as const,observedOn:'2026-01-30',url:'https://example.org/filing',finding:'Example evidence',verdict:'confirmed' as const};await expect(svc.recordEvidence('bob',x)).rejects.toThrow('not_found');await expect(svc.recordEvidence('alice',{...x,observedOn:'2026-06-01'})).rejects.toThrow('evidence_outside_checkpoint');await svc.recordEvidence('alice',x);const after=await svc.readValidation('alice',id);expect(after.thesisEvidence?.[0].finding).toBe('Example evidence');expect(after.checkpoints).toEqual(before.checkpoints);});

it('AI interpretation runs separately, returns read-only result, no model calls during calculation',async()=>{const svc=createBacktestService(db,market,()=>clock.now),r=await svc.start('alice',c);await svc.executeOne();const before=await svc.readRun('alice',r.id);const seat=vi.fn().mockResolvedValue({value:{summary:'Example',drivers:['Example'],limitations:['No evidence'],improvements:['Check more data']},model:'fixture'});const cfg={owner:'alice',url:'ws://localhost:1234',token:'x'.repeat(24),cwd:'/tmp',activeResearch:true};const ai=explanationService(db,cfg,seat as never);expect(seat).not.toHaveBeenCalled();await expect(ai.start('bob','run',r.id)).rejects.toThrow('codex_not_configured');const j=await ai.start('alice','run',r.id);expect((await ai.start('alice','run',r.id)).id).toBe(j.id);expect(await ai.runNext()).toBe(true);expect(seat).toHaveBeenCalledTimes(1);expect(seat.mock.calls[0][5]).toBeUndefined();const decorated=await ai.decorateRun('alice',await svc.readRun('alice',r.id));expect(decorated.explanation?.report?.summary).toBe('Example');expect(decorated.result).toEqual(before.result);});


it('isolates the December 28 Yahoo null close from earlier replay and validation windows, then retries only the failed checkpoint',async()=>{
 clock.now=new Date('2026-12-29T15:00:00Z');let missing=true;
 const reader=async(symbol:string,from:string,to:string,now:Date,requiredThrough=to)=>{
  const dates=expectedSessions(from,to),p=dates.map((_,i)=>100+i/20);
  return parseYahoo(symbol,{chart:{result:[{meta:{currency:'USD',instrumentType:'EQUITY',exchangeTimezoneName:'America/New_York',dataGranularity:'1d',symbol},timestamp:dates.map(d=>Date.parse(d+'T14:30:00Z')/1000),indicators:{quote:[{open:p,high:p.map(x=>x+1),low:p.map(x=>x-1),close:p.map((x,i)=>missing&&dates[i]==='2026-12-28'?null:x)}],adjclose:[{adjclose:p}]}}]}},from,to,now.toISOString(),requiredThrough);
 };
 const svc=createBacktestService(db,reader,()=>clock.now);
 const run=await svc.start('alice',{...c,symbol:'AMZN',start:'2026-11-25',end:'2026-12-24'});
 await svc.executeOne();expect((await svc.readRun('alice',run.id)).status).toBe('complete');
 const bad=await svc.start('alice',{...c,symbol:'AMZN',start:'2026-11-25',end:'2026-12-28'});
 await svc.executeOne();expect((await svc.readRun('alice',bad.id)).error).toBe('incomplete_daily_bar:2026-12-28');
 const d=emptyDecision();d.thesis='Frozen';d.invalidation='Threshold';
 const a={revision:2,at:'2026-09-28T22:00:00Z',draft:d};
 await db.collection('investment_decisions').insertOne({_id:'d',owner:'alice',symbol:'AMZN',approved:a,history:[],draft:d} as never);
 await svc.register('alice');await svc.evaluateOne();const id=(await svc.list('alice')).validations[0].id;
 const prior=await svc.readValidation('alice',id);
 expect(prior.checkpoints.map(x=>x.status)).toEqual(['scored','unscorable','pending']);
 expect(prior.checkpoints[1].reason).toBe('incomplete_daily_bar:2026-12-28');
 missing=false;clock.now=new Date('2026-12-29T22:00:00Z');await svc.evaluateOne();
 const after=await svc.readValidation('alice',id);expect(after.checkpoints[0]).toEqual(prior.checkpoints[0]);expect(after.checkpoints[1].status).toBe('scored');
 await svc.retry('alice',bad.id);await svc.executeOne();expect((await svc.readRun('alice',bad.id)).status).toBe('complete');
});
