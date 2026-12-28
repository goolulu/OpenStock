import {beforeEach,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
const mocks=vi.hoisted(()=>({session:vi.fn(),list:vi.fn(),read:vi.fn(),create:vi.fn(),latest:vi.fn(),start:vi.fn(),history:vi.fn()}));
vi.mock('@/lib/better-auth/auth',()=>({readAuthoritativeSession:mocks.session}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:async(_key:string,_limit:number,window:number)=>window>60}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:async()=>({connection:{db:{}}})}));
vi.mock('@/lib/services/trade-reviews',()=>({getReviewService:async()=>mocks,ReviewError:class extends Error{}}));
vi.mock('@/lib/services/trade-review-jobs',()=>({createReviewJobs:()=>mocks}));
vi.mock('@/lib/services/decision-codex',()=>({codexSettings:()=>({owner:'a'})}));
vi.mock('@/lib/services/chart-history',()=>({getChartHistory:mocks.history}));
import {GET,POST} from '@/app/api/reviews/route';
const request=(body?:unknown,origin='https://example.test')=>new NextRequest('https://example.test/api/reviews',{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin},...(body?{body:JSON.stringify(body)}:{})});
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({user:{id:'a'}});mocks.list.mockResolvedValue({groups:[]});mocks.create.mockResolvedValue({id:'g'});});
it('authoritative session owner only, cross-origin denied, cannot supply fabricated fills or snapshots',async()=>{
 mocks.session.mockResolvedValueOnce(null);expect((await GET(request())).status).toBe(401);
 expect((await GET(request())).status).toBe(200);expect(mocks.list).toHaveBeenCalledWith('a',true,0);
 const action={action:'create',title:'demo',keys:['e1'],approval:null,retrospectiveReason:'recall',closedConfirmed:false};
 expect((await POST(request(action,'https://evil.test'))).status).toBe(403);
 expect((await POST(request({...action,owner:'b'}))).status).toBe(400);
 expect((await POST(request({...action,fills:[]}))).status).toBe(400);
 expect((await POST(request(action))).status).toBe(201);
 expect(mocks.create).toHaveBeenCalledWith('a',action);
});

it('enqueues a v2 option review with underlying history at both entry and roll cutoffs',async()=>{
 const first={key:'private1',conid:'option1',date:'2026-10-15',time:'2026-10-15T14:00:00Z',symbol:'AMAT 270917P00340000',underlying:'AMAT',appSymbol:'AMAT',asset:'OPT',currency:'USD',fx:1,multiplier:100,side:'SELL',quantity:1,price:36,openClose:'open',realizedBase:0,commission:-1,commissionCurrency:'USD'};
 const second={...first,key:'private2',date:'2026-11-25',side:'BUY',openClose:'close',price:85,realizedBase:-4901.66};
 const third={...first,key:'private3',conid:'option2',date:'2026-11-25',symbol:'AMAT 280121P00340000',price:93};
 const id='3fd1e075-bad7-468c-a5ae-05acb91db965';
 mocks.read.mockResolvedValue({group:{revision:1,currency:'USD',mode:'unplanned',fills:[first,second,third],retrospectiveReason:'Private reason',approval:null},metrics:{status:'in-progress'}});
 mocks.history.mockResolvedValue({source:'FMP',currency:'USD',bars:['2026-10-14','2026-10-15','2026-11-24','2026-11-25'].map((time,i)=>({time,open:300+i,close:301+i,high:303+i,low:299+i}))});
 mocks.start.mockResolvedValue({id:'job',status:'queued'});
 expect((await POST(request({action:'ai',id,revision:1}))).status).toBe(202);
 expect(mocks.history).toHaveBeenCalledExactlyOnceWith('AMAT');
 const payload=mocks.start.mock.calls[0][3];
 expect(payload).toMatchObject({evidenceVersion:2,market:null,marketContexts:[{symbol:'AMAT',date:'2026-10-15',barDate:'2026-10-14',priorClose:301},{symbol:'AMAT',date:'2026-11-25',barDate:'2026-11-24',priorClose:303}],optionAnalysis:{chain:{effectiveBreakEven:296}}});
});
