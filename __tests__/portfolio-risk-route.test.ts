import { beforeEach,describe,expect,it,vi } from 'vitest';
import {NextRequest} from 'next/server';
import {DEFAULT_RISK_LIMITS} from '@/lib/portfolio-risk';
const mocks=vi.hoisted(()=>({session:vi.fn(),limit:vi.fn(),dashboard:vi.fn(),saveLimits:vi.fn(),acknowledge:vi.fn(),preview:vi.fn(),db:{mock:true}}));
vi.mock('@/lib/better-auth/auth',()=>({readAuthoritativeSession:mocks.session}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:mocks.limit}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:async()=>({connection:{db:mocks.db}})}));
vi.mock('@/lib/services/portfolio-risk',()=>({createPortfolioRiskService:()=>mocks,RiskServiceError:class extends Error{}}));
import {GET,POST} from '@/app/api/portfolio-risk/route';
const req=(p='',body?:unknown,headers:Record<string,string>={})=>new NextRequest('https://openstock.test/api/portfolio-risk'+p,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json','Origin':'https://openstock.test',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({user:{id:'owner1'}});mocks.limit.mockResolvedValue(false);mocks.dashboard.mockResolvedValue({currency:'USD',positions:[]});mocks.saveLimits.mockResolvedValue({limits:DEFAULT_RISK_LIMITS});mocks.preview.mockResolvedValue({preview:null,reason:'unavailable'});});
describe('portfolio risk API authorization',()=>{
    it('requires authoritative owner and does not cache private results',async()=>{
        const denied=await GET(req('?userId=victim'));expect(denied.status).toBe(200);expect(denied.headers.get('cache-control')).toBe('private, no-store');expect(mocks.dashboard).toHaveBeenCalledWith('owner1','SPY',90);
        mocks.session.mockResolvedValue(null);expect((await GET(req())).status).toBe(401);expect((await POST(req('',{action:'save-limits',limits:DEFAULT_RISK_LIMITS}))).status).toBe(401);expect(mocks.saveLimits).not.toHaveBeenCalled();
    });
    it('accepts only allowlisted time windows and benchmarks',async()=>{
        expect((await GET(req('?benchmark=QQQ&window=180'))).status).toBe(200);expect(mocks.dashboard).toHaveBeenLastCalledWith('owner1','QQQ',180);
        expect((await GET(req('?benchmark=BTC&window=180'))).status).toBe(400);expect((await GET(req('?window=1000'))).status).toBe(400);
    });
    it('rejects cross-origin and malformed edits; ignores attempted owner overrides',async()=>{
        const action={action:'save-limits',limits:DEFAULT_RISK_LIMITS,owner:'victim'};
        expect((await POST(req('',action,{'Sec-Fetch-Site':'cross-site',Origin:'https://bad.test'}))).status).toBe(403);
        expect((await POST(req('',{action:'save-limits',limits:{singleStock:20}}))).status).toBe(400);
        expect((await POST(req('',action))).status).toBe(200);expect(mocks.saveLimits).toHaveBeenCalledWith('owner1',DEFAULT_RISK_LIMITS);
        expect((await POST(req('',{action:'acknowledge',id:'other-owner'}))).status).toBe(400);
    });
    it('validates preview and does not send any order',async()=>{
        expect((await POST(req('',{action:'preview',symbol:'V',currency:'USD',amount:5000,owner:'victim'}))).status).toBe(200);
        expect(mocks.preview).toHaveBeenCalledWith('owner1',{symbol:'V',currency:'USD',amount:5000});
        expect((await POST(req('',{action:'preview',symbol:'V',currency:'USD',amount:-5000}))).status).toBe(400);
        expect((await POST(req('',{action:'trade'}))).status).toBe(400);
    });
});
