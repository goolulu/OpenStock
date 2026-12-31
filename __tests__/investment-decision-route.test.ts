import {beforeEach,describe,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {emptyDecision,type DecisionRecord} from '@/lib/investment-decision';
const mocks=vi.hoisted(()=>({session:vi.fn(),limit:vi.fn(),list:vi.fn(),read:vi.fn(),create:vi.fn(),save:vi.fn(),approve:vi.fn(),note:vi.fn(),expected:vi.fn(),setRiskLimit:vi.fn(),published:vi.fn(),alerted:vi.fn(),chart:vi.fn(),signal:vi.fn(),alert:vi.fn(),fundamental:vi.fn(),signals:vi.fn(),snapshot:vi.fn(),stock:vi.fn(),linkExecution:vi.fn(),unlinkExecution:vi.fn(),committeeView:vi.fn(),committeeStart:vi.fn(),committeeRetry:vi.fn(),committeeCancel:vi.fn(),committeeRun:vi.fn(),after:vi.fn(),remove:vi.fn(),restore:vi.fn()}));
vi.mock('next/server',async importOriginal=>({...await importOriginal<typeof import('next/server')>(),after:mocks.after}));
vi.mock('@/lib/services/decision-committee',()=>({getCommitteeService:async()=>({view:mocks.committeeView,start:mocks.committeeStart,retry:mocks.committeeRetry,cancel:mocks.committeeCancel,run:mocks.committeeRun})}));
vi.mock('@/lib/better-auth/auth',()=>({readAuthoritativeSession:mocks.session}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:mocks.limit}));
vi.mock('@/lib/services/investment-decisions',async importOriginal=>({...await importOriginal<typeof import('@/lib/services/investment-decisions')>(),getDecisionService:async()=>mocks}));
vi.mock('@/lib/services/ibkr-flex',()=>({getFlexService:async()=>mocks}));
vi.mock('@/lib/services/fundamental-analyses',()=>({readFundamentalAnalyses:mocks.fundamental}));
vi.mock('@/lib/services/trade-signals',()=>({readTradeSignals:mocks.signals,saveTradeSignal:mocks.signal}));
vi.mock('@/lib/services/chart-history',()=>({getChartHistory:mocks.chart}));
vi.mock('@/lib/services/alerts',()=>({createFixedAlert:mocks.alert}));
import {GET,POST} from '@/app/api/decisions/route';
const id='3fd1e075-bad7-468c-a5ae-05acb91db965';
const req=(query='',body?:unknown,headers:Record<string,string>={})=>new NextRequest('https://openstock.test/api/decisions'+query,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Origin:'https://openstock.test',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
const draft=()=>{const d=emptyDecision();d.thesis='Test evidence';d.invalidation='Test threshold';d.stage='waiting';d.plan.entries=[{label:'Entry',low:270,high:285,limit:280,quantity:5,condition:''}];d.plan.stop=260;return d;};
const record=():DecisionRecord=>({id,symbol:'AMAT',revision:2,createdAt:'2026-12-24T00:00:00Z',updatedAt:'2026-12-24T00:00:00Z',draft:draft(),approved:{revision:2,at:'2026-12-24T00:00:00Z',draft:draft()},history:[]});
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({user:{id:'owner1'}});mocks.limit.mockImplementation(async(_key:string,_limit:number,window:number)=>window>60);mocks.list.mockResolvedValue({decisions:[],riskLimit:null,journal:[],epsObservations:{}});mocks.read.mockResolvedValue(record());mocks.create.mockResolvedValue(record());mocks.expected.mockResolvedValue(record());mocks.save.mockResolvedValue(record());mocks.chart.mockResolvedValue({currency:'USD',bars:[{time:'2026-12-23'}]});mocks.signal.mockResolvedValue({signal:{id:'signal'}});mocks.published.mockResolvedValue(record());mocks.alert.mockResolvedValue({replayed:false});mocks.alerted.mockResolvedValue(record());});
describe('decision HTTP contract',()=>{
 it('blocks unauthorized and cross-origin writes; rejects spoofing and validates the body',async()=>{
    mocks.session.mockResolvedValueOnce(null);expect((await GET(req())).status).toBe(401);expect(mocks.list).not.toHaveBeenCalled();
    expect((await POST(req('',{action:'create',symbol:'AMAT'},{Origin:'https://bad.invalid','Sec-Fetch-Site':'cross-site'}))).status).toBe(403);
    expect((await POST(req('',{action:'create',symbol:'AMAT',userId:'victim'}))).status).toBe(400);expect(mocks.create).not.toHaveBeenCalled();
    expect((await POST(req('',{action:'create',symbol:'amat'}))).status).toBe(200);expect(mocks.create).toHaveBeenCalledWith('owner1','AMAT');
    expect((await POST(req('',{action:'save',id,revision:2,draft:{...draft(),plan:{...draft().plan,stop:300}}}))).status).toBe(400);
 });
 it('keeps list, detail and evidence authoritative and owner-scoped',async()=>{
    const list=await GET(req());expect(list.status).toBe(200);expect(list.headers.get('cache-control')).toBe('private, no-store');expect(mocks.list).toHaveBeenCalledWith('owner1');
    expect((await GET(req('?id='+id))).status).toBe(200);expect(mocks.read).toHaveBeenCalledWith('owner1',id);
    mocks.fundamental.mockResolvedValue([]);mocks.signals.mockResolvedValue([]);expect((await GET(req('?view=evidence&id='+id))).status).toBe(200);expect(mocks.fundamental).toHaveBeenCalledWith('owner1','AMAT');
    expect((await GET(req('?id=not-an-id'))).status).toBe(400);
 });
 it('publishes only an approved saved version against an actual daily candle with matching currency',async()=>{
    const r=await POST(req('',{action:'publish',id,revision:2}));expect(r.status).toBe(200);expect(mocks.signal).toHaveBeenCalledWith('owner1',expect.objectContaining({symbol:'AMAT',barTime:'2026-12-23',currency:'USD',priceZones:[expect.objectContaining({kind:'entry',low:270,high:285}),expect.objectContaining({kind:'stop',low:260})],idempotencyKey:'decision-'+id+'-2'}));
    mocks.expected.mockResolvedValueOnce({...record(),approved:null});expect((await POST(req('',{action:'publish',id,revision:2}))).status).toBe(409);
    mocks.chart.mockResolvedValueOnce({currency:'HKD',bars:[{time:'2026-12-23'}]});expect((await POST(req('',{action:'publish',id,revision:2}))).status).toBe(503);expect(mocks.signal).toHaveBeenCalledTimes(1);
    mocks.expected.mockResolvedValueOnce({...record(),published:{approvalRevision:2,signalId:'signal'}});expect((await POST(req('',{action:'publish',id,revision:2}))).status).toBe(200);expect(mocks.signal).toHaveBeenCalledTimes(1);
 });
 it('keeps execution reads and links owner-scoped, rechecks official fills, and runs committee only after saved revision',async()=>{
    mocks.stock.mockResolvedValue({trades:[]});mocks.linkExecution.mockRejectedValue(new (await import('@/lib/services/investment-decisions')).DecisionError('execution_not_eligible'));mocks.unlinkExecution.mockResolvedValue(record());
    mocks.committeeView.mockResolvedValue({enabled:true,runs:[]});mocks.committeeStart.mockResolvedValue({id:'job',status:'running'});
    expect((await GET(req('?view=executions&id='+id))).status).toBe(200);expect(mocks.stock).toHaveBeenCalledWith('owner1','AMAT');
    expect((await POST(req('',{action:'link-execution',id,revision:2,approvalRevision:2,executionKey:'invalid',leg:'entry0'}))).status).toBe(400);expect(mocks.linkExecution).toHaveBeenCalledWith('owner1',expect.anything(),2,undefined,'entry0',undefined);
    expect((await POST(req('',{action:'unlink-execution',id,revision:2,executionKey:'e1'}))).status).toBe(200);
    expect((await GET(req('?view=committee&id='+id))).status).toBe(200);expect(mocks.committeeView).toHaveBeenCalledWith('owner1',id);
    expect((await POST(req('',{action:'committee',id,revision:2}))).status).toBe(202);expect(mocks.committeeStart).toHaveBeenCalledWith('owner1',expect.objectContaining({id}));expect(mocks.after).not.toHaveBeenCalled();expect(mocks.committeeRun).not.toHaveBeenCalled();
    mocks.committeeRetry.mockResolvedValue({id,status:'running'});expect((await POST(req('',{action:'committee-retry',id,revision:2,jobId:id}))).status).toBe(202);expect(mocks.committeeRetry).toHaveBeenCalledWith('owner1',expect.objectContaining({id}),id,false);
    mocks.committeeCancel.mockResolvedValue({id,status:'cancelled'});expect((await POST(req('',{action:'committee-cancel',id,revision:2,jobId:id}))).status).toBe(200);expect(mocks.committeeCancel).toHaveBeenCalledWith('owner1',id,id);
 });
 it('scopes delete and restore to the authenticated owner and requires id and revision',async()=>{
    const deleted={id,symbol:'AMAT',revision:3,deletedAt:'2026-12-26T00:00:00Z',title:'',approvedRevision:2};mocks.remove.mockResolvedValue(deleted);mocks.restore.mockResolvedValue(record());
    expect((await POST(req('',{action:'delete',id,revision:2},{Origin:'https://bad.invalid','Sec-Fetch-Site':'cross-site'}))).status).toBe(403);expect(mocks.remove).not.toHaveBeenCalled();
    expect((await POST(req('',{action:'delete',id}))).status).toBe(400);
    expect((await POST(req('',{action:'delete',id,revision:2,owner:'victim'}))).status).toBe(400);
    const output=await POST(req('',{action:'delete',id,revision:2}));expect(output.status).toBe(200);expect(await output.json()).toEqual(deleted);expect(mocks.remove).toHaveBeenCalledWith('owner1',id,2);
    expect((await POST(req('',{action:'restore',id,revision:3}))).status).toBe(200);expect(mocks.restore).toHaveBeenCalledWith('owner1',id,3);
 });
 it('creates native alerts only on approved price boundaries',async()=>{expect((await POST(req('',{action:'alert',id,revision:2,level:'entry0'}))).status).toBe(200);expect(mocks.alert).toHaveBeenCalledWith('owner1',expect.objectContaining({symbol:'AMAT',targetPrice:285,condition:'BELOW'}));expect((await POST(req('',{action:'alert',id,revision:2,level:'target2'}))).status).toBe(400);expect(mocks.alert).toHaveBeenCalledTimes(1);});
});
