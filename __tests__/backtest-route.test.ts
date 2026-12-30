import {beforeEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
const m=vi.hoisted(()=>({session:vi.fn(),list:vi.fn(),start:vi.fn(),readRun:vi.fn(),readValidation:vi.fn(),requestScan:vi.fn(),retry:vi.fn(),chartValidation:vi.fn(),chartValidationList:vi.fn()}));
vi.mock('@/lib/better-auth/auth',()=>({readAuthoritativeSession:m.session}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:async()=>false}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:async()=>({connection:{db:{}}})}));
vi.mock('@/lib/services/backtest-service',()=>({createBacktestService:()=>m,BacktestError:class extends Error{}}));
vi.mock('@/lib/services/backtest-explanation',()=>({explanationService:()=>({decorateRun:(_owner:string,r:unknown)=>r,decorateValidation:(_owner:string,r:unknown)=>r})}));
vi.mock('@/lib/services/decision-codex',()=>({codexSettings:()=>null}));
import {GET,POST} from '@/app/api/backtest/route';
const req=(body?:unknown,origin='https://example.test',query='')=>new NextRequest('https://example.test/api/backtest'+query,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin},...(body?{body:JSON.stringify(body)}:{})});
const id='3fd1e075-bad7-468c-a5ae-05acb91db965',config={symbol:'V',source:'ema',start:'2026-01-01',end:'2026-01-09',capital:10000,maxWeight:20,commission:1,slippageBps:5,benchmark:'SPY',fast:20,slow:50};
beforeEach(()=>{vi.clearAllMocks();m.session.mockResolvedValue({user:{id:'alice'}});m.list.mockResolvedValue({runs:[]});m.start.mockResolvedValue({id,status:'queued'});m.readRun.mockResolvedValue({id});m.requestScan.mockResolvedValue({queued:true});});
it('requires session, rejects CSRF and caller-provided owner, routes using session owner',async()=>{m.session.mockResolvedValueOnce(null);expect((await GET(req())).status).toBe(401);expect((await GET(req())).status).toBe(200);expect(m.list).toHaveBeenCalledWith('alice');expect((await GET(req(undefined,undefined,'?runId='+id))).status).toBe(200);expect(m.readRun).toHaveBeenCalledWith('alice',id);expect((await GET(req(undefined,undefined,'?runId=x'))).status).toBe(400);expect((await POST(req({action:'run',config},'https://evil.test'))).status).toBe(403);expect((await POST(req({action:'run',config,owner:'bob'}))).status).toBe(400);expect((await POST(req({action:'run',config}))).status).toBe(202);expect(m.start).toHaveBeenCalledWith('alice',config);expect((await POST(req({action:'check'}))).status).toBe(202);});

it('keeps simulated and prospective cohorts separate, validates selected chart job and session owner',async()=>{
 m.chartValidation.mockResolvedValue({id});m.chartValidationList.mockResolvedValue({rows:[],total:0,stats:null,groups:[]});
 const q='?chartMode=historical&cohort=simulation&timeframe=1d&window=5&groupBy=symbol';
 expect((await GET(req(undefined,undefined,q))).status).toBe(200);
 expect(m.chartValidationList).toHaveBeenCalledWith('alice',{mode:'historical',cohort:'simulation',timeframe:'1d',window:5,groupBy:'symbol',symbol:undefined});
 expect((await GET(req(undefined,undefined,q.replace('simulation','prospective')))).status).toBe(400);
 expect((await GET(req(undefined,undefined,q.replace('window=5','window=30')))).status).toBe(400);
 expect((await GET(req(undefined,undefined,'?chartJob='+id+'&timeframe=1w'))).status).toBe(200);
 expect(m.chartValidation).toHaveBeenCalledWith('alice',id,'1w');
 expect((await GET(req(undefined,undefined,'?chartJob='+id+'&timeframe=other'))).status).toBe(400);
});
