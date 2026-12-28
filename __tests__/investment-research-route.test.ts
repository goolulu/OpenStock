import {beforeEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
const m=vi.hoisted(()=>({session:vi.fn(),list:vi.fn(),read:vi.fn(),create:vi.fn(),latest:vi.fn(),start:vi.fn(),expected:vi.fn(),version:vi.fn()}));
vi.mock('@/lib/better-auth/auth',()=>({readAuthoritativeSession:m.session}));
const rate=vi.hoisted(()=>vi.fn(async(_key:string,_limit:number,_window:number)=>false));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:rate}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:async()=>({connection:{db:{}}})}));
vi.mock('@/lib/services/investment-research',()=>({createResearchService:()=>m,ResearchError:class extends Error{}}));
vi.mock('@/lib/services/research-jobs',()=>({createResearchJobs:()=>m}));
vi.mock('@/lib/services/decision-codex',()=>({codexSettings:()=>({owner:'a',activeResearch:true})}));
import {GET,POST} from '@/app/api/research/route';
const req=(body?:unknown,origin='https://example.test',query='')=>new NextRequest('https://example.test/api/research'+query,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin},...(body?{body:JSON.stringify(body)}:{})});
beforeEach(()=>{vi.clearAllMocks();m.session.mockResolvedValue({user:{id:'a'}});m.list.mockResolvedValue([]);m.create.mockResolvedValue({id:'r'});});
it('authoritative session, same origin, strict body, version read and async job submit',async()=>{
 m.session.mockResolvedValueOnce(null);expect((await GET(req())).status).toBe(401);
 expect((await GET(req())).status).toBe(200);expect(m.list).toHaveBeenCalledWith('a');
 const create={action:'create',symbol:'V',company:'Visa',industry:'Payments'};
 expect((await POST(req(create,'https://evil.test'))).status).toBe(403);
 expect((await POST(req({...create,owner:'b'}))).status).toBe(400);
 expect((await POST(req(create))).status).toBe(201);
 expect(m.create).toHaveBeenCalledWith('a','V','Visa','Payments');
 const id='3fd1e075-bad7-468c-a5ae-05acb91db965';
 m.version.mockResolvedValue({version:1});expect((await GET(req(undefined,undefined,'?id='+id+'&version=1'))).status).toBe(200);
 expect(m.version).toHaveBeenCalledWith('a',id,1);
 m.expected.mockResolvedValue({id,revision:2});m.start.mockResolvedValue({status:'queued'});
 expect((await POST(req({action:'generate',id,revision:2}))).status).toBe(202);
 expect(m.start).toHaveBeenCalledWith('a',{id,revision:2});
});

it('does not impose a Research daily quota; keeps short-period request throttling',async()=>{
 const id='3fd1e075-bad7-468c-a5ae-05acb91db965';m.expected.mockResolvedValue({id,revision:2});m.start.mockResolvedValue({status:'queued'});
 for(let i=0;i<6;i++)expect((await POST(req({action:'generate',id,revision:2}))).status).toBe(202);
 expect(rate.mock.calls.every(([key,,window])=>key!=='research-ai:a'&&window===60)).toBe(true);
});
