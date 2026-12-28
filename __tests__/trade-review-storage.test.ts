import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {MongoClient,type Db} from 'mongodb';
import {createReviewService} from '@/lib/services/trade-reviews';
import {emptyReviewMemo,reviewMetrics,validReviewFills,type ReviewAiSnapshot} from '@/lib/trade-review';
import type {PortfolioSnapshot,FlexTrade} from '@/lib/ibkr-flex-core';
vi.mock('server-only',()=>({}));
vi.mock('@/lib/services/decision-codex',()=>({runCodexSeat:vi.fn()}));
import {createReviewJobs,createReviewWorker,reviewAiPrompt} from '@/lib/services/trade-review-jobs';
let mongo:MongoMemoryServer,client:MongoClient,db:Db;
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('trade_review_test');},30000);
afterAll(async()=>{await client?.close();await mongo?.stop();});
beforeEach(async()=>{await db.dropDatabase();await db.collection('ibkr_flex_configs').insertMany([{_id:'a',accountId:'demo-a'},{_id:'b',accountId:'demo-b'}] as never);});
const fill:FlexTrade={key:'e1',date:'2026-12-03',time:'2026-12-03T12:00:00Z',conid:'1',symbol:'DEMO',underlying:'DEMO',appSymbol:'DEMO',asset:'STK',currency:'USD',exchange:'NYSE',fx:1,multiplier:1,description:'demo',side:'BUY',quantity:100,price:101.2,commission:-5,commissionCurrency:'USD',realizedBase:0,netCashBase:null,tradeID:'e1',execID:'e1',origTradeID:'',source:'activity',openClose:'open'};
const final={...fill,key:'e2',tradeID:'e2',execID:'e2',date:'2026-12-12',side:'SELL' as const,openClose:'close' as const,price:94.8,realizedBase:-650};
const snap={trades:[fill,final],currency:'USD',coverage:{from:'2026-12-01',to:'2026-12-12'},tradesTruncated:false} as PortfolioSnapshot;
describe('review storage',()=>{
 it('requires explicit unplanned confirmation and isolates owners, avoids double-counting, records a review timestamp and unlinks safely',async()=>{
   const svc=createReviewService(db,async()=>snap,()=>new Date('2026-12-15T00:00:00Z'));
   expect((await svc.list('a')).candidates.length).toBe(2);
   const input={title:'Demo',keys:['e1','e2'],approval:null,retrospectiveReason:'',closedConfirmed:true};
   await expect(svc.create('a',input)).rejects.toMatchObject({code:'retrospective_reason_required'});
   const g=await svc.create('a',{...input,retrospectiveReason:'Remembered reason'});
   expect(g).toMatchObject({mode:'unplanned',retrospectiveReason:'Remembered reason',createdAt:'2026-12-15T00:00:00.000Z'});
   await expect(svc.create('a',{...input,retrospectiveReason:'again'})).rejects.toMatchObject({code:'execution_already_linked'});
   await expect(svc.read('b',g.id)).rejects.toMatchObject({code:'not_found'});
   expect((await svc.list('a')).candidates.length).toBe(0);
   expect((await svc.list('b')).candidates.length).toBe(2);
   const m={...emptyReviewMemo(),confirmed:true,discipline:'compliant' as const,disciplineEvidence:'no plan',nextRule:'Review evidence first'};
   const saved=await svc.save('a',g.id,g.revision,m,true);expect(saved.memo.discipline).toBe('unknown');expect(saved.memoAt).toBe('2026-12-15T00:00:00.000Z');expect(saved.history.length).toBe(2);
   await expect(svc.save('a',g.id,g.revision,m,true)).rejects.toMatchObject({code:'revision_conflict'});
   await svc.remove('a',saved.id,saved.revision);expect((await svc.list('a')).candidates.length).toBe(2);
 });
 it('queues once, only configured owner worker claims, validates result without real inference',async()=>{
   const svc=createReviewService(db,async()=>snap),g=await svc.create('a',{title:'Demo',keys:['e1','e2'],approval:null,retrospectiveReason:'Remembered reason',closedConfirmed:true});
   const snapshot:ReviewAiSnapshot={mode:'unplanned',asOf:fill.date,fills:validReviewFills(snap.trades),approval:null,retrospectiveReason:g.retrospectiveReason,metrics:reviewMetrics(g,validReviewFills(snap.trades)),market:null};
   const jobs=createReviewJobs(db),job=await jobs.start('a',g.id,g.revision,snapshot);
   expect(job.status).toBe('queued');expect(await jobs.latest('b',g.id)).toBeNull();
   expect(await jobs.start('a',g.id,g.revision,snapshot)).toEqual(job);
   const fake=vi.fn(async()=>({model:'fixture',value:{decisionQuality:'supported',decisionBasis:'No verified source',executionReview:'Review',outcomeReview:'Outcome',unknowns:[],lessons:[],nextRules:[],suggestedTags:[]}}));
   expect(reviewAiPrompt(snapshot)).not.toContain('e1');
   const worker=createReviewWorker(db,{owner:'a',url:'ws://100.64.0.1:4500/',token:'demo',cwd:'/tmp'} as never,fake as never);
   expect(await worker.runNext()).toBe(true);expect(fake).toHaveBeenCalledOnce();
   const result=await jobs.latest('a',g.id);expect(result).toMatchObject({status:'succeeded',result:{decisionQuality:'insufficient'}});
 });
 it('v2 worker persists researched point-in-time evidence and accepts supported unplanned stages without private tool input',async()=>{
   const svc=createReviewService(db,async()=>snap),g=await svc.create('a',{title:'Demo',keys:['e1','e2'],approval:null,retrospectiveReason:'PRIVATE THESIS DO NOT SEARCH',closedConfirmed:true});
   const snapshot:ReviewAiSnapshot={evidenceVersion:2,mode:'unplanned',asOf:fill.date,fills:validReviewFills(snap.trades),approval:null,retrospectiveReason:g.retrospectiveReason,metrics:reviewMetrics(g,validReviewFills(snap.trades)),market:null,cutoffs:[{symbol:'DEMO',currency:'USD',date:fill.date},{symbol:'DEMO',currency:'USD',date:final.date}],marketContexts:[],optionAnalysis:null};
   const jobs=createReviewJobs(db),job=await jobs.start('a',g.id,g.revision,snapshot);
   const url='https://ir.example.com/fixture';
   const fake=vi.fn(async(_c,prompt,_schema,_timeout,_signal,toolEnabled)=>{
      if(toolEnabled){expect(prompt).toContain('DEMO');expect(prompt).not.toContain('PRIVATE THESIS');expect(prompt).not.toContain('101.2');expect(prompt).not.toContain('e1');return {model:'fixture',trace:{webUrls:[url],openedWebUrls:[url],webCalls:1,mcpEvidence:[]},value:{sources:[{symbol:'DEMO',cutoff:fill.date,kind:'earnings',title:'Prior release',url,publishedOn:'2026-12-01',dataAsOf:'2026-11-30',finding:'Earlier earnings'}],gaps:[]}};}
      expect(prompt).toContain('PRIVATE THESIS');expect(prompt).toContain('Earlier earnings');
      return {model:'fixture',value:{decisionQuality:'supported',decisionBasis:'Supported based on W1',executionReview:'Review',outcomeReview:'Outcome',unknowns:[],lessons:['Lesson'],nextRules:['Rule'],suggestedTags:[],stages:[{symbol:'DEMO',date:fill.date,type:'entry',assessment:'supported',evidenceIds:['W1'],reasoning:'W1 pre-dates trade',risk:'Known risk',alternative:'Evaluate alternative'},{symbol:'DEMO',date:final.date,type:'exit',assessment:'insufficient',evidenceIds:[],reasoning:'Exit not verified',risk:'Unknown',alternative:'Review exit context'}]}};
   });
   const worker=createReviewWorker(db,{owner:'a',activeResearch:true,url:'ws://100.64.0.1:4500/',token:'demo',cwd:'/tmp'} as never,fake as never);
   await worker.runNext();expect(fake).toHaveBeenCalledTimes(2);
   expect(await jobs.latest('a',g.id)).toMatchObject({status:'succeeded',processRecord:'unplanned',research:{status:'partial',sources:[{id:'W1'}]},result:{decisionQuality:'supported'}});
   expect((await jobs.jobs.findOne({id:job.id}))?.snapshot.research?.sources).toHaveLength(1);
   expect(await jobs.latest('b',g.id)).toBeNull();
 });
 it('v2 research failure still produces conservative result from available evidence',async()=>{
   const svc=createReviewService(db,async()=>snap),g=await svc.create('a',{title:'Demo',keys:['e1','e2'],approval:null,retrospectiveReason:'Remembered',closedConfirmed:true});
   const snapshot:ReviewAiSnapshot={evidenceVersion:2,mode:'unplanned',asOf:fill.date,fills:validReviewFills(snap.trades),approval:null,retrospectiveReason:g.retrospectiveReason,metrics:reviewMetrics(g,validReviewFills(snap.trades)),market:null,cutoffs:[{symbol:'DEMO',currency:'USD',date:fill.date}],marketContexts:[]};
   const jobs=createReviewJobs(db);await jobs.start('a',g.id,g.revision,snapshot);
   const fake=vi.fn(async(_c,_prompt,_schema,_timeout,_signal,toolEnabled)=>{if(toolEnabled)throw Error('codex_timeout');return {model:'fixture',value:{decisionQuality:'supported',decisionBasis:'No source',executionReview:'Review',outcomeReview:'Outcome',unknowns:[],lessons:[],nextRules:[],suggestedTags:[],stages:[]}};});
   await createReviewWorker(db,{owner:'a',activeResearch:true,url:'ws://100.64.0.1:4500/',token:'demo',cwd:'/tmp'} as never,fake as never).runNext();
   expect(await jobs.latest('a',g.id)).toMatchObject({status:'succeeded',research:{status:'unavailable'},result:{decisionQuality:'insufficient'}});
 });

});
