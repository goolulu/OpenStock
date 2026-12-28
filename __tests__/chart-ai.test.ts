import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {z} from 'zod';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {MongoClient,type Db} from 'mongodb';
vi.mock('server-only',()=>({}));
import {chartAiResult,chartAiSignalInput,checkedChartAi,checkedSnapshot} from '@/lib/chart-ai';
import {createChartAiJobs,createChartAiWorker} from '@/lib/services/chart-ai-jobs';
import {runCodexSeat} from '@/lib/services/decision-codex';
let mongo:MongoMemoryServer,client:MongoClient,db:Db;
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('chart_ai');},30000);
afterAll(async()=>{await client?.close();await mongo?.stop();});
beforeEach(async()=>{await db.dropDatabase();});
const config={url:'ws://100.64.0.1:4500',token:'x'.repeat(40),cwd:'/private/work',owner:'a'};
const selection={symbol:'V',timeframe:'1d' as const};
const bars=Array.from({length:25},(_,i)=>({time:`2026-01-${String(i+1).padStart(2,'0')}`,open:100+i,low:98+i,high:104+i,close:102+i,volume:1000}));
const snapshot=checkedSnapshot(selection,'fixture','USD',bars,new Date('2026-02-01'));
const valid=chartAiResult.parse({summary:'Conditional breakout',keyLevels:[{kind:'support',label:'支撑',low:99,high:101,reason:'Observed lows'}],pattern:{label:'Rising',note:'Historical range',drawings:[{type:'trend_line',start:{time:bars[0].time,price:100},end:{time:bars[24].time,price:124}}]},signal:{direction:'BUY',rationale:'Breakout if confirmed',entryPrice:130,stopLoss:120,takeProfit:150}});
describe('chart analysis isolated job',()=>{
 it('validates anchors, currency, price directions and actual bar time',()=>{
    expect(checkedChartAi(snapshot,valid)).toEqual(valid);expect(z.toJSONSchema(chartAiResult,{target:'draft-7'})).toHaveProperty('properties');expect(JSON.stringify(z.toJSONSchema(chartAiResult,{target:'draft-7'}))).not.toContain('oneOf');
    expect(chartAiSignalInput(snapshot,valid,'id')).toMatchObject({barTime:'2026-01-25',symbol:'V',timeframe:'1d'});
    expect(()=>checkedChartAi(snapshot,{...valid,pattern:{...valid.pattern,drawings:[{type:'candle_range',startTime:'2025-01-01',endTime:'2026-01-25'}]}})).toThrow('chart_invalid_anchors');
    expect(()=>checkedChartAi(snapshot,{...valid,signal:{...valid.signal,stopLoss:150}})).toThrow('chart_invalid_signal');
    expect(()=>checkedChartAi({...snapshot,currency:null},valid)).toThrow();
    expect(()=>checkedSnapshot(selection,'fixture','USD',bars.slice(0,5))).toThrow();
 });
 it('returns immediately, persists owner scoped job, claims once, does not publish on completion',async()=>{
    const svc=createChartAiJobs(db),job=await svc.start('a',snapshot);
    expect(job.status).toBe('queued');expect((await svc.start('a',snapshot)).id).toBe(job.id);
    expect(await svc.latest('b',selection)).toBeNull();await expect(svc.start('a',{...snapshot,symbol:'MA'})).rejects.toMatchObject({code:'another_chart_running'});
    const seat=vi.fn(async(_cfg,prompt,schema,timeout)=>{expect(timeout).toBe(30*60_000);expect(prompt).toContain('SMA20');expect(prompt).toContain('2026-01-25');expect(prompt).not.toContain('x'.repeat(40));return {value:schema.parse(valid),model:'fixture'};}) as unknown as typeof runCodexSeat;
    const worker=createChartAiWorker(db,config,seat);
    await Promise.all([worker.runNext(),worker.runNext()]);
    expect(seat).toHaveBeenCalledTimes(1);
    expect(await svc.latest('a',selection)).toMatchObject({status:'succeeded',result:valid});
    await expect(svc.read('b',job.id,selection)).rejects.toMatchObject({code:'job_not_found'});
    expect(await svc.jobs.findOne({id:job.id})).not.toHaveProperty('savedSignal');expect(await svc.jobs.findOne({id:job.id})).not.toHaveProperty('expiresAt');
    expect(await db.listCollections().toArray()).toHaveLength(1);
 });
 it('retains successful versions, scopes history, and preserves older legacy records',async()=>{
    const svc=createChartAiJobs(db),first=await svc.start('a',snapshot);
    const doc=await svc.jobs.findOne({id:first.id});expect(doc).toBeTruthy();
    const {_id,...row}=doc!;
    await svc.jobs.updateOne({id:first.id},{$set:{status:'succeeded',active:false,result:valid}});
    for(let i=0;i<52;i++)await svc.jobs.insertOne({...row,id:'version-'+i,status:'succeeded',active:false,result:valid,createdAt:new Date(Date.UTC(2026,1,i+1)).toISOString()});
    const page=await svc.history('a',selection);expect(page.versions).toHaveLength(50);expect(page.nextCursor).toBeTruthy();
    const older=await svc.history('a',selection,page.nextCursor!);expect(older.versions).toHaveLength(3);
    expect(new Set([...page.versions,...older.versions].map(v=>v.id)).size).toBe(53);
    expect(await svc.jobs.countDocuments({owner:'a',expiresAt:{$exists:true}})).toBe(0);
    expect((await svc.history('b',selection)).versions).toEqual([]);
    await expect(svc.history('b',selection,page.nextCursor!)).rejects.toMatchObject({code:'job_not_found'});
    expect((await svc.history('a',{symbol:'V',timeframe:'1w'})).versions).toEqual([]);
 });
 it('validates key-level geometry separately from signals and legacy results',()=>{
    const hold={...valid,signal:{direction:'HOLD',rationale:'Await',entryPrice:null,stopLoss:null,takeProfit:null},pattern:null};
    expect(checkedChartAi(snapshot,hold).keyLevels).toHaveLength(1);
    expect(()=>checkedChartAi(snapshot,{...hold,keyLevels:[{...valid.keyLevels![0],low:103,high:100}]})).toThrow('chart_invalid_levels');
    expect(()=>checkedChartAi(snapshot,{...hold,keyLevels:[{...valid.keyLevels![0],low:1}]})).toThrow('chart_invalid_levels');
    const {keyLevels,...old}=hold;expect(checkedChartAi(snapshot,old).keyLevels).toBeUndefined();
 });
 it('recovers stale leases and rejects hallucinated anchors without saving',async()=>{
    const svc=createChartAiJobs(db),job=await svc.start('a',snapshot);
    await svc.jobs.updateOne({id:job.id},{$set:{status:'running',lease:'dead',leaseUntil:new Date(Date.now()-100)}});expect(await svc.latest('a',selection)).toMatchObject({status:'failed',error:'worker_interrupted'});
    await svc.start('a',snapshot);
    const seat=vi.fn(async()=>({value:{...valid,pattern:{...valid.pattern,drawings:[{type:'candle_range',startTime:'2025-01-01',endTime:'2026-01-25'}]}},model:'fixture'})) as unknown as typeof runCodexSeat;
    await createChartAiWorker(db,config,seat).runNext();
    expect(await svc.latest('a',selection)).toMatchObject({status:'failed',error:'chart_invalid_anchors'});
 });
});
