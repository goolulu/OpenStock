import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
vi.mock("@/lib/services/decision-codex",()=>({runCodexSeat:vi.fn()}));
import {MongoClient,type Db} from 'mongodb';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {createResearchService} from '@/lib/services/investment-research';
import {createResearchJobs,createResearchWorker} from '@/lib/services/research-jobs';
import {createDecisionService} from '@/lib/services/investment-decisions';
import {checkedResearchChapter,researchChapterPrompt,collectDiscovery,researchDiscoveryPrompt,checkedResearchSynthesis,synthesisSchema,shouldSupplementDiscovery,mergeDiscoveries} from '@/lib/research-ai';
import {autonomousResearchSchema,autonomousResearchPrompt,validateAutonomousResearch} from '@/lib/research-agent';
import {requiredCoverage} from '@/lib/research-coverage';
import {RESEARCH_SECTIONS,emptyResearch,researchMutationSchema} from '@/lib/investment-research';
const now=()=>new Date('2026-12-28T06:00:00Z');
const source={id:'W1',title:'Fictional annual filing',url:'https://example.com/annual',publishedOn:'2026-12-01',period:'FY26',finding:'Public fictional evidence'};
const result={summary:'Untrusted summary',claims:[{kind:'evidence',statement:'A supported claim',evidenceIds:['W1']}],sources:[source],gaps:[],checks:['Verify future filing']};
const trace={openedWebUrls:[source.url],webUrls:[source.url],webCalls:1,mcpEvidence:[]};
const discovered={questions:[{question:'Could a payment alternative erode pricing power?',why:'Competitive pressure'}],sources:[{title:source.title,url:source.url,publishedOn:source.publishedOn,period:source.period,finding:source.finding,subject:'V',topics:['business','moat','industry','financials','growth','risks']}],gaps:[]};
const synth={summary:'Model summary',claims:[{kind:'evidence',statement:'A supported claim',evidenceIds:['W1']}],gaps:[],checks:['Verify future filing']};
const config={owner:'alice',url:'ws://100.64.0.1:4500/',token:'a'.repeat(24),cwd:'/tmp',activeResearch:true};
let mongo:MongoMemoryServer,client:MongoClient,db:Db;
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('research-test');},90000);
afterAll(async()=>{await client?.close();await mongo?.stop();});
beforeEach(async()=>{await db.dropDatabase();});
describe('research service and durable queue',()=>{
 it('owner-only, idempotent ticker, optimistic revisions, immutable reviewed versions and stable Decision link',async()=>{
 const svc=createResearchService(db,now),a=await svc.create('alice','V','Visa','Payments');
 expect((await svc.create('alice','V','Different','')).id).toBe(a.id);
 expect((await svc.list('bob'))).toEqual([]);await expect(svc.read('bob',a.id)).rejects.toThrow('not_found');
 const d=emptyResearch('Visa','Payments');d.asOf='2026-12-28';d.summary='Original research thesis';d.chapters.business=checkedResearchChapter(result,trace,'V',d.asOf,now().toISOString());
 const saved=await svc.save('alice',a.id,a.revision,d);
 // Source entered via the user save endpoint is not misrepresented as a verified AI source.
 expect(saved.draft.chapters.business.evidence[0].origin).toBe('manual');
 const v1=await svc.review('alice',a.id,saved.revision);expect(v1.reviewed?.version).toBe(1);
 expect((await svc.list('alice'))[0].status).toBe('reviewed');
 const next={...v1.draft,summary:'Updated hypothesis'};const saved2=await svc.save('alice',a.id,v1.revision,next);
 await expect(svc.save('alice',a.id,v1.revision,next)).rejects.toThrow('revision_conflict');
 const v2=await svc.review('alice',a.id,saved2.revision);expect(v2.versions).toHaveLength(2);
 const pinned=await svc.version('alice',a.id,1);expect(pinned.draft.summary).toBe('Original research thesis');
 const decisionSvc=createDecisionService(db,now),decision=await decisionSvc.create('alice','V');
 const prior=await decisionSvc.save('alice',decision.id,decision.revision,{...decision.draft,thesis:'Existing thesis'});
 const linked=await svc.link('alice',a.id,1,false);expect(linked.draft.thesis).toBe(prior.draft.thesis);
 expect(linked.draft.researchRef).toEqual({id:a.id,version:1,asOf:d.asOf,evidenceIds:['business:W1']});expect(linked.approved).toBeNull();
 await expect(svc.link('bob',a.id,1,true)).rejects.toThrow('not_found');
 const copied=await svc.link('alice',a.id,2,true);expect(copied.draft.thesis).toBe('Updated hypothesis');expect(copied.draft.researchRef?.version).toBe(2);
 });
 it('sequentially checkpoints six themes and retries only unfinished chapters; proposal requires explicit apply',async()=>{
 const svc=createResearchService(db,now),jobs=createResearchJobs(db,now),row=await svc.create('alice','V','Visa private notes','Payments');
 const j=await jobs.start('alice',row);expect(j.status).toBe('queued');
 await jobs.jobs.updateOne({id:j.id,owner:'alice'},{$set:{workflowVersion:2}}); // preserve the historical V2 retry contract
 const seat=vi.fn().mockRejectedValueOnce(Error('codex_timeout'));
 const worker=createResearchWorker(db,config,seat as never,now);await worker.runNext();expect((await jobs.latest('alice',row.id))?.status).toBe('failed');
 await jobs.retry('alice',row,j.id);seat.mockReset();seat.mockResolvedValueOnce({value:discovered,model:'fixture',trace}).mockResolvedValueOnce({value:discovered,model:'fixture',trace}).mockResolvedValueOnce({value:synth,model:'fixture'}).mockRejectedValueOnce(Error('codex_timeout'));
 await worker.runNext();const failed=await jobs.latest('alice',row.id);expect(failed?.chapters.business).toBeDefined();expect(failed?.chapters.moat).toBeUndefined();expect(failed?.discovery?.diagnostics.acceptedWeb).toBe(1);
 expect(seat.mock.calls[0][5]).toBe(true);expect(seat.mock.calls[1][5]).toBe(true);expect(seat.mock.calls[2][5]).toBeUndefined();expect(failed?.discoverySupplemented).toBe(true);
 expect(seat.mock.calls[0][1]).not.toContain('Visa private notes');
 await jobs.retry('alice',row,j.id);seat.mockReset();seat.mockResolvedValue({value:synth,model:'fixture'});await worker.runNext();
 expect(seat).toHaveBeenCalledTimes(5);expect(seat.mock.calls.every((args:unknown[])=>typeof args[1]==='string'&&args[1].includes('V')&&!args[1].includes('Visa private notes')&&!args[1].includes('alice')&&args[5]===undefined)).toBe(true);
 const final=await jobs.latest('alice',row.id);expect(final?.status).toBe('complete');expect(Object.keys(final!.chapters)).toHaveLength(6);
 expect((await svc.read('alice',row.id)).draft.chapters.business.summary).toBe('');
 const applied=await svc.apply('alice',row.id,row.revision,await jobs.proposal('alice',row,j.id));
 expect(applied.draft.chapters.business.evidence[0].origin).toBe('web');expect(applied.reviewed).toBeNull();
 await expect(jobs.proposal('alice',applied,j.id)).rejects.toThrow('proposal_unavailable');
 });
 it('starts v3 with exactly one autonomous agent turn, atomically persists six sections, and preserves original draft',async()=>{
 const svc=createResearchService(db,now),jobs=createResearchJobs(db,now),row=await svc.create('alice','V','Private company label','private industry');
 const j=await jobs.start('alice',row);expect(j.workflowVersion).toBe(4);await jobs.jobs.updateOne({id:j.id,owner:'alice'},{$set:{workflowVersion:3}});
 const finalReport=makeAgentReport();const seat=vi.fn().mockResolvedValue({value:finalReport,model:'fixture-agent',trace});
 await createResearchWorker(db,config,seat as never,now).runNext();
 expect(seat).toHaveBeenCalledTimes(1);expect(seat.mock.calls[0][5]).toBe(true);expect(seat.mock.calls[0][6]).toBe(true);expect(seat.mock.calls[0][3]).toBeGreaterThanOrEqual(45*60000);
 const prompt=seat.mock.calls[0][1];expect(prompt).toContain('自主');expect(prompt).toContain('openPage');expect(prompt).not.toContain('Private company label');expect(prompt).not.toContain('alice');
 const done=await jobs.latest('alice',row.id);expect(done?.status).toBe('complete');expect(done?.phase).toBe('agent');expect(Object.keys(done!.chapters)).toHaveLength(6);expect(done?.agentSummary).toContain('Cross-section conclusion');expect(done?.chapters.business?.evidence[0].id).toBe('W4');
 expect((await svc.read('alice',row.id)).draft.chapters.business.summary).toBe('');
 const proposal=await jobs.proposal('alice',row,j.id);expect(proposal.summary).toContain('Cross-section conclusion');expect(researchMutationSchema.safeParse({action:'save',id:row.id,revision:row.revision,draft:proposal}).success).toBe(true);
 await svc.apply('alice',row.id,row.revision,proposal);expect((await svc.read('alice',row.id)).reviewed).toBeNull();
 });
 it('preserves unverifiable report as failed, retries one whole agent invocation without stale claims',async()=>{
 const svc=createResearchService(db,now),jobs=createResearchJobs(db,now),row=await svc.create('alice','V','','');const j=await jobs.start('alice',row);await jobs.jobs.updateOne({id:j.id,owner:'alice'},{$set:{workflowVersion:3}});
 const seat=vi.fn().mockResolvedValue({value:makeAgentReport(),model:'fixture',trace:{...trace,openedWebUrls:[]}});const worker=createResearchWorker(db,config,seat as never,now);await worker.runNext();
 const failed=await jobs.latest('alice',row.id);expect(failed?.status).toBe('failed');expect(failed?.error).toBe('research_no_valid_evidence');expect(failed?.chapters.business?.claims[0].kind).toBe('unknown');expect(failed?.discovery?.unverifiedSources?.[0].reason).toBe('no_open_receipt');await expect(jobs.proposal('alice',row,j.id)).rejects.toThrow('proposal_unavailable');
 const retried=await jobs.retry('alice',row,j.id);expect(retried.chapters).toEqual({});expect(retried.discovery).toBeUndefined();seat.mockReset();seat.mockResolvedValue({value:makeAgentReport(),model:'fixture',trace});await worker.runNext();expect(seat).toHaveBeenCalledTimes(1);expect((await jobs.latest('alice',row.id))?.status).toBe('complete');
 });
 it('cancels owner job and denies foreign access',async()=>{
 const svc=createResearchService(db,now),jobs=createResearchJobs(db,now),a=await svc.create('alice','V','','');
 const j=await jobs.start('alice',a);await expect(jobs.cancel('bob',a.id,j.id)).rejects.toThrow('job_not_running');
 expect((await jobs.cancel('alice',a.id,j.id)).status).toBe('cancelled');
 expect(await createResearchWorker(db,config,undefined,now).runNext()).toBe(false);
 });
});
it('rejects invented/unopened/future URLs, preserves verified source distinctions and public-only query',()=>{
 for(const bad of [{...trace,openedWebUrls:[]}, {...trace,openedWebUrls:['https://example.com/other']}]){const c=checkedResearchChapter(result,bad,'V','2026-12-28',now().toISOString());expect(c.evidence).toEqual([]);expect(c.claims[0].kind).toBe('unknown');expect(c.summary).toContain('证据不足');}
 const c=checkedResearchChapter({...result,sources:[{...source,publishedOn:'2027-01-01'}]},trace,'V','2026-12-28',now().toISOString());expect(c.evidence).toEqual([]);
 expect(researchChapterPrompt('V','2026-12-28','financials')).toContain('get_company_research_data');
 expect(researchMutationSchema.safeParse({action:'create',symbol:'V',company:'',industry:'',owner:'bob'}).success).toBe(false);
 expect(RESEARCH_SECTIONS).toHaveLength(6);
});

it('prevalidates sources before synthesis and retains independent grounded conclusions alongside unknowns',()=>{
 const bad={...discovered.sources[0],url:'https://example.com/unopened'};
 const future={...discovered.sources[0],publishedOn:'2027-01-01'};
 const undated={...discovered.sources[0],publishedOn:null};
 const company=(symbol:string)=>({id:'',label:'OpenStock MCP · get_company_research_data',date:'',detail:JSON.stringify({symbol,retrievedAt:now().toISOString(),profile:{company:symbol},financials:[],news:[]}),origin:'mcp' as const});
 const pool=collectDiscovery({...discovered,sources:[...discovered.sources,bad,future,undated]},{...trace,mcpEvidence:[company('MA'),company('V')]},'V','2026-12-28',now().toISOString(),'fixture');
 expect(shouldSupplementDiscovery(pool)).toBe(true);expect(mergeDiscoveries(pool,pool).evidence).toHaveLength(3);
 expect(pool.diagnostics).toMatchObject({acceptedWeb:1,rejected:{unopened:1,future:1,undated:1},acceptedMcp:2});
 expect(pool.evidence.map(x=>[x.id,x.subject])).toEqual([['W1','V'],['M1','V'],['M2','MA']]);
 expect(researchDiscoveryPrompt('V','2026-12-28')).toContain('竞争对手');
 const output={...synth,claims:[{kind:'evidence',statement:'Verified standalone fact',evidenceIds:['W1']},{kind:'inference',statement:'Comparative hypothesis',evidenceIds:['M1','M2']},{kind:'evidence',statement:'Unverifiable',evidenceIds:[]}]};
 const final=checkedResearchSynthesis(output,pool.evidence);
 expect(final.claims.map(c=>c.kind)).toEqual(['evidence','inference','unknown']);
 expect(final.summary).toContain('Verified standalone fact');expect(final.summary).toContain('【推断】Comparative hypothesis');
 expect(final.summary).not.toContain('Unverifiable');
 expect(synthesisSchema(pool.evidence).safeParse({...synth,claims:[{kind:'evidence',statement:'Bad reference',evidenceIds:['W99']}]}).success).toBe(false);
});

function makeAgentReport(){const claim={kind:'evidence',statement:'Verified direct fact',evidenceIds:['W4']};return {overview:[{...claim,kind:'inference',statement:'Cross-section conclusion'}],questions:discovered.questions,sources:[{...discovered.sources[0],id:'W4'}],gaps:[],chapters:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,{claims:[claim],gaps:[],checks:['Watch next report']}]))};}
it('v3 validates stable citation IDs, independent claims, MCP subject and rejected candidate detail',()=>{
 const report=makeAgentReport();report.sources.push({...report.sources[0],id:'W8',url:'https://example.com/unopened',finding:'Unopened claim'});
 report.chapters.business.claims=[{kind:'evidence',statement:'Verified direct fact',evidenceIds:['W4']},{kind:'inference',statement:'Unverified, kept for review',evidenceIds:['W8']},{kind:'inference',statement:'Peer and target data',evidenceIds:['M_V','M_MA']}];
 const company=(symbol:string)=>({id:'',label:'OpenStock MCP · get_company_research_data',date:'',detail:JSON.stringify({symbol,retrievedAt:now().toISOString(),profile:{company:symbol},financials:[],news:[]}),origin:'mcp' as const});
 const final=validateAutonomousResearch(report,{...trace,mcpEvidence:[company('MA'),company('V')]},'V','2026-12-28',now().toISOString(),'fixture');
 expect(final.chapters.business.claims.map(c=>c.kind)).toEqual(['evidence','unknown','inference']);expect(final.chapters.business.claims[1].statement).toBe('Unverified, kept for review');expect(final.chapters.business.summary).not.toContain('Unverified, kept for review');
 expect(final.discovery.unverifiedSources?.[0]).toMatchObject({id:'W8',reason:'no_open_receipt'});expect(final.discovery.evidence.map(e=>e.id)).toEqual(['W4','M_V','M_MA']);expect(final.chapters.financials.evidence.some(e=>e.id==='M_V')).toBe(true);
 expect(autonomousResearchSchema.safeParse(report).success).toBe(true);expect(autonomousResearchPrompt('V','2026-12-28')).toContain('不是执行顺序');
});

const covRows=requiredCoverage.map(r=>({...r,status:'none-found',exposureIds:['E1'],sourceIds:['R1'],eventIds:[],queries:['actual '+r.category+' '+r.window],reason:'Fixture searched published material'}));
const cov={exposures:[{id:'E1',kind:'company',name:'V',basis:'Fictional verified basis',sourceIds:['R1']}],sources:[{id:'R1',title:source.title,url:source.url,publisher:'Issuer',publishedOn:source.publishedOn,documentId:'FY26',finding:source.finding}],events:[],rows:covRows};
const covTrace={...trace,webReceipts:[...covRows.map((r,i)=>({id:'q'+i,kind:'search' as const,queries:r.queries,url:null,at:now().toISOString()})),{id:'o',kind:'openPage' as const,queries:[],url:source.url,at:now().toISOString()}]};
describe('research V4 durable independent coverage',()=>{
 it('uses one main turn, one independent negative recall, no reconciliation, preserves prior immutable report',async()=>{
    const svc=createResearchService(db,now),jobs=createResearchJobs(db,now),row=await svc.create('alice','V','Private name','private notes');const j=await jobs.start('alice',row);expect(j.workflowVersion).toBe(4);
    const seat=vi.fn().mockResolvedValueOnce({value:{...makeAgentReport(),riskCoverage:cov},model:'main',trace:covTrace}).mockResolvedValueOnce({value:{...cov,reason:'No new candidates'},model:'recall',trace:covTrace});
    await createResearchWorker(db,config,seat as never,now).runNext();const done=await jobs.latest('alice',row.id);expect(done).toMatchObject({status:'complete',coverage:{status:'checked',recall:{status:'no-new-candidate',candidateIds:[]}}});expect(seat).toHaveBeenCalledTimes(2);expect(seat.mock.calls[0][3]).toBe(60*60000);expect(seat.mock.calls[1][3]).toBe(10*60000);expect(seat.mock.calls.every(c=>!c[1].includes('Private name')&&!c[1].includes('private notes'))).toBe(true);
    const proposal=await jobs.proposal('alice',row,j.id);expect(proposal.riskCoverage?.status).toBe('checked');await expect(jobs.proposal('bob',row,j.id)).rejects.toThrow('proposal_unavailable');const applied=await svc.apply('alice',row.id,row.revision,proposal);expect(applied.reviewed).toBeNull();expect(applied.draft.riskCoverage?.status).toBe('checked');
    const reviewed=await svc.review('alice',row.id,applied.revision);const manual=await svc.save('alice',row.id,reviewed.revision,{...reviewed.draft,summary:'Manual edit',riskCoverage:{...proposal.riskCoverage!,checkedAt:'forged time'}});expect(manual.draft.riskCoverage?.status).toBe('partial');expect(manual.draft.riskCoverage?.checkedAt).not.toBe('forged time');expect(manual.reviewed?.draft.riskCoverage?.status).toBe('checked');
 });
 it('recall timeout keeps main six chapters accessible as partial; explicit retry resumes recall only',async()=>{
    const svc=createResearchService(db,now),jobs=createResearchJobs(db,now),row=await svc.create('alice','V','',''),j=await jobs.start('alice',row);
    const seat=vi.fn().mockResolvedValueOnce({value:{...makeAgentReport(),riskCoverage:cov},model:'main',trace:covTrace}).mockRejectedValueOnce(Error('codex_timeout'));const worker=createResearchWorker(db,config,seat as never,now);await worker.runNext();
    const partial=await jobs.latest('alice',row.id);expect(partial).toMatchObject({status:'partial',coverage:{status:'partial',recall:{status:'partial'}}});expect(Object.keys(partial!.chapters)).toHaveLength(6);expect((await jobs.proposal('alice',row,j.id)).riskCoverage?.status).toBe('partial');expect((await svc.read('alice',row.id)).draft.summary).toBe('');
    await jobs.retry('alice',row,j.id);seat.mockReset().mockResolvedValue({value:{...cov,reason:'Checked again'},model:'recall',trace:covTrace});await worker.runNext();expect(seat).toHaveBeenCalledTimes(1);expect(seat.mock.calls[0][3]).toBe(10*60000);expect((await jobs.latest('alice',row.id))?.status).toBe('complete');
 });
 it('recall new validated event only reconciles once and retains all initial chapter facts; reconcile timeout checkpoints candidates',async()=>{
    const svc=createResearchService(db,now),jobs=createResearchJobs(db,now),row=await svc.create('alice','V','',''),j=await jobs.start('alice',row);
    const newEvent={id:'T1',identity:'New public disclosure',category:'company_disclosures',direction:'positive',status:'occurred',disclosedOn:'2026-12-01',occurrenceOn:'2026-12-01',effectiveOn:null,relativeDeadline:null,sourceIds:['R1'],materiality:'Public earnings driver',trigger:'Follow next filing'};
    const recall={...cov,reason:'New candidate',events:[newEvent],rows:covRows.map(r=>r.category==='company_disclosures'?{...r,status:'found',eventIds:['T1']}:r)};
    const seat=vi.fn().mockResolvedValueOnce({value:{...makeAgentReport(),riskCoverage:cov},model:'main',trace:covTrace}).mockResolvedValueOnce({value:recall,model:'recall',trace:covTrace}).mockRejectedValueOnce(Error('codex_timeout'));const worker=createResearchWorker(db,config,seat as never,now);await worker.runNext();const partial=await jobs.latest('alice',row.id);expect(partial).toMatchObject({status:'partial',phase:'reconcile'});expect(partial?.coverage?.recall.candidateIds).toHaveLength(1);expect(seat).toHaveBeenCalledTimes(3);
    const previous=partial!.chapters.business;
    await jobs.retry('alice',row,j.id);seat.mockReset().mockResolvedValue({value:{overviewAddendum:'Public evidence',riskClaims:[{kind:'evidence',statement:'New material disclosure',evidenceIds:['R1'],eventIds:partial!.coverage!.recall.candidateIds}],checks:['Follow next filing']},model:'reconcile'});await worker.runNext();const done=await jobs.latest('alice',row.id);expect(seat).toHaveBeenCalledTimes(1);expect(seat.mock.calls[0][3]).toBe(5*60000);expect(done?.coverage?.reconciliation?.riskClaims[0].evidenceIds).toEqual(['R1']);expect(done?.chapters.business).toEqual(previous);expect(done?.chapters.risks?.claims.some(c=>c.evidenceIds.includes('R1'))).toBe(true);
 });
});
