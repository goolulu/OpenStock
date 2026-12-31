import {beforeEach,describe,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
const mocks=vi.hoisted(()=>({session:vi.fn(),rate:vi.fn(),getCandles:vi.fn(),getJoint:vi.fn(),getAsOf:vi.fn(),validateAnchors:vi.fn(),latest:vi.fn(),history:vi.fn(),start:vi.fn(),read:vi.fn(),saved:vi.fn(),pattern:vi.fn(),signal:vi.fn()}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/better-auth/auth',()=>({readAuthoritativeSession:mocks.session}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:mocks.rate}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:async()=>({connection:{db:{}}})}));
vi.mock('@/lib/services/decision-codex',()=>({codexSettings:()=>({owner:'owner'})}));
vi.mock('@/lib/services/chart-ai-jobs',async original=>({...await original<typeof import('@/lib/services/chart-ai-jobs')>(),createChartAiJobs:()=>mocks}));
vi.mock('@/lib/services/mcp-chart-history',()=>({getCandles:mocks.getCandles,getJointChartCandles:mocks.getJoint,getJointChartCandlesAsOf:mocks.getAsOf,validateChartAnchors:mocks.validateAnchors}));
vi.mock('@/lib/services/chart-patterns',()=>({saveChartPattern:mocks.pattern}));
vi.mock('@/lib/services/trade-signals',()=>({saveTradeSignal:mocks.signal}));
import {GET,POST} from '@/app/api/chart-ai/route';
const bars=Array.from({length:24},(_,i)=>({time:`2026-01-${String(i+1).padStart(2,'0')}`,open:100+i,low:98+i,high:104+i,close:102+i,volume:1000}));
const data={source:'FMP',currency:'USD',bars},selection={symbol:'V',timeframe:'1d'},id='3fd1e075-bad7-468c-a5ae-05acb91db965';
const result={summary:'Summary',pattern:{label:'Trend',note:'Note',drawings:[{type:'candle_range',startTime:bars[0].time,endTime:bars[23].time}]},signal:{direction:'BUY',rationale:'Only if breakout',entryPrice:130,stopLoss:120,takeProfit:145}};
const request=(body?:unknown,headers:Record<string,string>={})=>new NextRequest('https://openstock.test/api/chart-ai?symbol=V&timeframe=1d',{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Origin:'https://openstock.test',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
beforeEach(()=>{vi.clearAllMocks();mocks.rate.mockResolvedValue(false);mocks.session.mockResolvedValue({user:{id:'owner'}});mocks.getCandles.mockResolvedValue(data);mocks.getJoint.mockResolvedValue({daily:data,weekly:data});mocks.getAsOf.mockResolvedValue({daily:data,weekly:data});mocks.latest.mockResolvedValue(null);mocks.history.mockResolvedValue({versions:[],nextCursor:null});mocks.start.mockResolvedValue({id,status:'queued'});mocks.read.mockResolvedValue({snapshot:{...selection,...data,capturedAt:'2026-02-01T00:00:00.000Z'},result});mocks.pattern.mockResolvedValue({pattern:{id:'pattern'}});mocks.signal.mockResolvedValue({signal:{id:'signal'}});});
describe('chart AI web entry',()=>{
 it('authenticated owner only, rejects external origins and supplied candles',async()=>{
    mocks.session.mockResolvedValueOnce(null);expect((await GET(request())).status).toBe(401);
    mocks.session.mockResolvedValueOnce({user:{id:'other'}});expect(await (await GET(request())).json()).toEqual({enabled:false,job:null});
    expect((await POST(request({...selection,action:'generate'},{Origin:'https://bad.test'}))).status).toBe(403);
    expect((await POST(request({...selection,action:'generate',bars}))).status).toBe(400);
    expect(mocks.start).not.toHaveBeenCalled();
 });
 it('lists scoped historical versions and rejects malformed cursors',async()=>{
    const url='https://openstock.test/api/chart-ai?symbol=V&timeframe=1d&history=1';
    expect(await (await GET(new NextRequest(url))).json()).toEqual({enabled:true,job:null,versions:[],nextCursor:null});
    expect(mocks.history).toHaveBeenCalledWith('owner',selection,undefined);
    expect((await GET(new NextRequest(url+'&before=bad'))).status).toBe(400);
    expect((await GET(new NextRequest(url+'&before='+id))).status).toBe(200);
    expect(mocks.history).toHaveBeenCalledWith('owner',selection,id);
 });
 it('generate persists real snapshot; each save is explicit and uses stored result',async()=>{
    expect((await POST(request({...selection,action:'generate'}))).status).toBe(202);
    expect(mocks.getJoint).toHaveBeenCalledWith('V',1830);expect(mocks.start).toHaveBeenCalledWith('owner',expect.objectContaining({bars,source:'FMP',timeframe:'1d'}),expect.objectContaining({bars,source:'FMP',timeframe:'1w'}));
    expect(mocks.signal).not.toHaveBeenCalled();expect(mocks.pattern).not.toHaveBeenCalled();
    expect((await POST(request({...selection,jobId:id,action:'save-pattern'}))).status).toBe(200);
    expect(mocks.pattern).toHaveBeenCalledWith('owner',expect.objectContaining({idempotencyKey:'chart-ai-pattern-'+id,drawings:result.pattern.drawings}),expect.any(Function));
    expect(mocks.signal).not.toHaveBeenCalled();
    expect((await POST(request({...selection,jobId:id,action:'save-signal'}))).status).toBe(200);
    expect(mocks.signal).toHaveBeenCalledWith('owner',expect.objectContaining({barTime:bars[23].time,entryPrice:130,idempotencyKey:'chart-ai-signal-'+id}));
 });
 it('does not enforce an application daily quota, while retaining request throttling and queued job reuse',async()=>{
    // Simulate the old daily counter already exhausted, and verify it is never consulted.
    mocks.rate.mockImplementation(async(key:string)=>key.startsWith('chart-ai-generate:'));
    for(let n=0;n<12;n++)expect((await POST(request({...selection,action:'generate'}))).status).toBe(202);
    expect(mocks.start).toHaveBeenCalledTimes(12);
    expect(mocks.rate.mock.calls.every(([key,max,seconds])=>key==='chart-ai-write:owner'&&max===20&&seconds===60)).toBe(true);
    mocks.latest.mockResolvedValueOnce({id,status:'running'});
    expect((await POST(request({...selection,action:'generate'}))).status).toBe(202);
    expect(mocks.start).toHaveBeenCalledTimes(12);
    mocks.rate.mockResolvedValueOnce(true);
    const throttled=await POST(request({...selection,action:'generate'}));
    expect(throttled.status).toBe(429);expect(await throttled.json()).toEqual({error:'rate_limited'});
 });
 it('rejects missing weekly data and saves companion on its own period with a separate key',async()=>{
    mocks.getJoint.mockResolvedValueOnce({daily:data,weekly:{...data,bars:bars.slice(0,5)}});
    expect((await POST(request({...selection,action:'generate'}))).status).toBe(400);
    expect(mocks.start).not.toHaveBeenCalled();
    expect((await POST(request({...selection,timeframe:'1w',action:'generate'}))).status).toBe(202);
    expect(mocks.start).toHaveBeenCalledWith('owner',expect.objectContaining({timeframe:'1w'}),expect.objectContaining({timeframe:'1d'}));
    mocks.read.mockResolvedValueOnce({snapshot:{...selection,timeframe:'1w',...data,capturedAt:'2026-02-01T00:00:00.000Z'},result,isCompanion:true});
    expect((await POST(request({...selection,timeframe:'1w',jobId:id,action:'save-signal'}))).status).toBe(200);
    expect(mocks.signal).toHaveBeenCalledWith('owner',expect.objectContaining({timeframe:'1w',idempotencyKey:'chart-ai-signal-'+id+'-1w'}));
    expect(mocks.saved).toHaveBeenCalledWith('owner',id,{savedSignal:{id:'signal'}},true);
 });
 it('rejects a stale daily companion even if the weekly candle date is unchanged',async()=>{
    const snapshot={...selection,timeframe:'1w',...data,capturedAt:'2026-02-01T00:00:00.000Z'};
    mocks.read.mockResolvedValueOnce({snapshot,result,isCompanion:true,comparison:{timeframe:'1d',snapshot:{last:bars[23].time,currency:'USD'}}});
    mocks.getJoint.mockResolvedValueOnce({daily:{...data,bars:[{...bars[23],time:'2026-01-26'}]},weekly:data});
    expect((await POST(request({...selection,timeframe:'1w',jobId:id,action:'save-signal'}))).status).toBe(409);
    expect(mocks.signal).not.toHaveBeenCalled();
 });
 it('rejects stale new candle and unsupported frame',async()=>{
    mocks.getCandles.mockResolvedValueOnce({...data,bars:[{...bars[23],time:'2026-01-25'}]});expect((await POST(request({...selection,jobId:id,action:'save-signal'}))).status).toBe(409);
    expect(mocks.signal).not.toHaveBeenCalled();
    expect((await POST(request({...selection,timeframe:'1h',action:'generate'}))).status).toBe(400);
 });
 it('creates a distinct date simulation with server-sourced data and refuses to publish',async()=>{
    const asOf='2026-01-23';
    const cut={...data,bars:bars.filter(b=>b.time<=asOf)};
    mocks.getAsOf.mockResolvedValueOnce({daily:cut,weekly:cut});
    expect((await POST(request({...selection,action:'generate-historical',asOf}))).status).toBe(202);
    expect(mocks.getAsOf).toHaveBeenCalledWith('V',1830,asOf);
    expect(mocks.getJoint).not.toHaveBeenCalled();
    expect(mocks.start).toHaveBeenCalledWith('owner',expect.objectContaining({bars:cut.bars}),expect.objectContaining({timeframe:'1w'}),{mode:'historical',asOf});
    expect((await POST(request({...selection,action:'generate-historical',asOf:'2099-01-01'}))).status).toBe(400);
    expect((await POST(request({...selection,action:'generate-historical',asOf:'2026-01-24'}))).status).toBe(400);
    expect((await POST(request({...selection,action:'generate-historical',asOf,bars}))).status).toBe(400);
    expect((await GET(new NextRequest('https://openstock.test/api/chart-ai?symbol=V&timeframe=1d&history=1&mode=historical'))).status).toBe(200);
    expect(mocks.latest).toHaveBeenCalledWith('owner',selection,'historical');
    expect(mocks.history).toHaveBeenCalledWith('owner',selection,undefined,'historical');
    expect((await GET(new NextRequest('https://openstock.test/api/chart-ai?symbol=V&timeframe=1d&mode=all'))).status).toBe(400);
    for(const action of ['save-pattern','save-signal']){
        mocks.read.mockResolvedValueOnce({mode:'historical',snapshot:{...selection,...cut},result});
        expect((await POST(request({...selection,action,jobId:id}))).status).toBe(409);
    }
    expect(mocks.signal).not.toHaveBeenCalled();expect(mocks.pattern).not.toHaveBeenCalled();
 });
});

it('V2 save targets one verified shape, defaults to primary, rejects foreign/unknown ids and historical publishing',async()=>{
 const first='a'.repeat(40),second='b'.repeat(40),fake='c'.repeat(40);
 const pattern=(pid:string)=>({id:pid,label:'Verified',note:'test',drawings:result.pattern.drawings});
 const v2={...result,schemaVersion:2,patterns:[pattern(first),pattern(second)]};
 const row={snapshot:{...selection,...data,capturedAt:'2026-02-01T00:00:00.000Z'},result:v2};
 mocks.read.mockResolvedValue(row);
 expect((await POST(request({...selection,jobId:id,action:'save-pattern',patternId:second}))).status).toBe(200);
 expect(mocks.pattern).toHaveBeenLastCalledWith('owner',expect.objectContaining({idempotencyKey:'chart-ai-pattern-'+id+'-'+second}),expect.any(Function));
 expect(mocks.saved).toHaveBeenLastCalledWith('owner',id,{savedPattern:{id:'pattern'}},undefined,second);
 expect((await POST(request({...selection,jobId:id,action:'save-pattern'}))).status).toBe(200);
 expect(mocks.pattern).toHaveBeenLastCalledWith('owner',expect.objectContaining({idempotencyKey:'chart-ai-pattern-'+id+'-'+first}),expect.any(Function));
 const before=mocks.pattern.mock.calls.length;
 expect((await POST(request({...selection,jobId:id,action:'save-pattern',patternId:fake}))).status).toBe(400);
 expect(mocks.pattern.mock.calls.length).toBe(before);
 mocks.read.mockResolvedValueOnce({...row,mode:'historical'});
 expect((await POST(request({...selection,jobId:id,action:'save-pattern',patternId:second}))).status).toBe(409);
});
