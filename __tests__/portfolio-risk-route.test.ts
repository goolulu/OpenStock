import { beforeEach,describe,expect,it,vi } from 'vitest';
import {NextRequest} from 'next/server';
import {DEFAULT_RISK_LIMITS} from '@/lib/portfolio-risk';
const mocks=vi.hoisted(()=>({session:vi.fn(),limit:vi.fn(),dashboard:vi.fn(),saveLimits:vi.fn(),acknowledge:vi.fn(),preview:vi.fn(),setClassification:vi.fn(),linkStop:vi.fn(),approveShortStop:vi.fn(),unlinkStop:vi.fn(),db:{mock:true}}));
vi.mock('@/lib/better-auth/auth',()=>({readAuthoritativeSession:mocks.session}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:mocks.limit}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:async()=>({connection:{db:mocks.db}})}));
vi.mock('@/lib/services/portfolio-risk',()=>({createPortfolioRiskService:()=>mocks,RiskServiceError:class extends Error{}}));
import {GET,POST} from '@/app/api/portfolio-risk/route';
const req=(p='',body?:unknown,headers:Record<string,string>={})=>new NextRequest('https://openstock.test/api/portfolio-risk'+p,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json','Origin':'https://openstock.test',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({user:{id:'owner1'}});mocks.limit.mockResolvedValue(false);mocks.dashboard.mockResolvedValue({currency:'USD',positions:[]});mocks.saveLimits.mockResolvedValue({limits:DEFAULT_RISK_LIMITS});mocks.preview.mockResolvedValue({preview:null,reason:'unavailable'});mocks.setClassification.mockResolvedValue({classification:{}});mocks.linkStop.mockResolvedValue({link:{}});mocks.approveShortStop.mockResolvedValue({link:{}});mocks.unlinkStop.mockResolvedValue({unlinked:true});});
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
    it('v0.3 only accepts supported trading interval windows and strict owner-bound settings/link inputs',async()=>{
        expect((await GET(req('?staticWindow=60'))).status).toBe(200);expect(mocks.dashboard).toHaveBeenLastCalledWith('owner1','SPY',90,60);
        expect((await GET(req('?staticWindow=90'))).status).toBe(400);
        const c={action:'set-classification',instrumentKey:'V|USD',industry:'Payments',themes:['金融','软件'],expectedVersion:0};
        expect((await POST(req('',{...c,owner:'victim'}))).status).toBe(400);
        expect((await POST(req('',{...c,themes:['金融','金融']}))).status).toBe(400);
        expect((await POST(req('',c))).status).toBe(200);expect(mocks.setClassification).toHaveBeenLastCalledWith('owner1',{instrumentKey:'V|USD',industry:'Payments',themes:['金融','软件'],expectedVersion:0});
        const link={action:'link-stop',positionKey:'V|V|USD|STK|NYSE',snapshotDate:'2026-12-24',quantity:1,decisionId:'a9424b3d-b5ca-48ae-b924-42b86d4b8759',approvalRevision:2,validThrough:'2027-01-31',expectedVersion:0};
        expect((await POST(req('',{...link,quantity:0}))).status).toBe(400);expect((await POST(req('',{...link,validThrough:'2026-02-31'}))).status).toBe(400);
        expect((await POST(req('',link))).status).toBe(200);expect(mocks.linkStop).toHaveBeenLastCalledWith('owner1',expect.objectContaining({quantity:1,decisionId:link.decisionId}));
        expect((await POST(req('',{action:'unlink-stop',positionKey:link.positionKey,expectedVersion:1}))).status).toBe(200);expect(mocks.unlinkStop).toHaveBeenLastCalledWith('owner1',link.positionKey,1);
    });

    it('requires explicit independent short approval, signed holding, account scope and authenticated owner',async()=>{
        const short={action:'approve-short-stop',positionKey:'V|V|USD|STK|NYSE',scope:'a'.repeat(64),snapshotDate:'2026-12-24',currency:'USD',holdingQuantity:-10,quantity:4,stop:110,validThrough:'2027-01-31',reason:'Independent stop',confirmed:true,expectedVersion:0};
        for(const patch of [{confirmed:false},{holdingQuantity:10},{stop:0},{quantity:0},{scope:'bad'},{reason:''},{owner:'victim'},{validThrough:'2026-02-31'}])expect((await POST(req('',{...short,...patch}))).status).toBe(400);
        expect(mocks.approveShortStop).not.toHaveBeenCalled();
        expect((await POST(req('',short,{'Sec-Fetch-Site':'cross-site',Origin:'https://bad.test'}))).status).toBe(403);
        expect((await POST(req('',short))).status).toBe(200);
        const {action,...args}=short;expect(mocks.approveShortStop).toHaveBeenCalledWith('owner1',args);
        expect((await POST(req('',{action:'unlink-stop',positionKey:short.positionKey,expectedVersion:1,scope:short.scope}))).status).toBe(200);expect(mocks.unlinkStop).toHaveBeenCalledWith('owner1',short.positionKey,1,short.scope);
        mocks.session.mockResolvedValue(null);expect((await POST(req('',short))).status).toBe(401);
    });

});
