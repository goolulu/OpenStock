import {beforeEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
const m=vi.hoisted(()=>({session:vi.fn(),list:vi.fn(),detail:vi.fn(),add:vi.fn(),enqueue:vi.fn(),read:vi.fn()}));
vi.mock('@/lib/better-auth/auth',()=>({readAuthoritativeSession:m.session}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:async()=>false}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:async()=>({connection:{db:{}}})}));
vi.mock('@/lib/services/investment-monitoring',()=>({createMonitoringService:()=>m,MonitoringError:class extends Error{}}));
vi.mock('@/lib/services/decision-codex',()=>({codexSettings:()=>({owner:'a',activeResearch:true})}));
import {GET,POST} from '@/app/api/monitoring/route';
const req=(body?:unknown,origin='https://example.test',query='')=>new NextRequest('https://example.test/api/monitoring'+query,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin},...(body?{body:JSON.stringify(body)}:{})});
const id='3fd1e075-bad7-468c-a5ae-05acb91db965';
beforeEach(()=>{vi.clearAllMocks();m.session.mockResolvedValue({user:{id:'a'}});m.list.mockResolvedValue({items:[]});m.add.mockResolvedValue({id});m.read.mockResolvedValue({id});m.enqueue.mockResolvedValue({status:'queued'});});
it('authenticated owner-only GET and bounded same-origin mutations; manual scan returns queued, no daily cap',async()=>{
 m.session.mockResolvedValueOnce(null);expect((await GET(req())).status).toBe(401);expect((await GET(req())).status).toBe(200);expect(m.list).toHaveBeenCalledWith('a');
 const add={action:'add',symbol:'V',company:'Visa',cadence:'weekly'};expect((await POST(req(add,'https://evil.test'))).status).toBe(403);expect((await POST(req({...add,owner:'b'}))).status).toBe(400);expect((await POST(req(add))).status).toBe(201);
 expect(m.add).toHaveBeenCalledWith('a','V','Visa','weekly');
 for(let i=0;i<10;i++)expect((await POST(req({action:'scan',id,deep:true}))).status).toBe(202);
 expect(m.enqueue).toHaveBeenLastCalledWith('a',{id},true,'manual');
});
