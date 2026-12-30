import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {RESEARCH_SECTIONS,type ResearchJobView,type ResearchDraft,type ResearchRecord} from '@/lib/investment-research';
import {checkedResearchChapter,researchChapterPrompt,researchAiSchema,collectDiscovery,discoverySchema,researchDiscoveryPrompt,researchAnalysisEvidence,researchSynthesisPrompt,synthesisSchema,checkedResearchSynthesis,emptyResearchTrace,shouldSupplementDiscovery,researchDiscoveryFollowupPrompt,mergeDiscoveries} from '@/lib/research-ai';
import {autonomousResearchSchema,autonomousResearchPrompt,validateAutonomousResearch,autonomousResearchV4Schema,autonomousResearchV4Prompt,validateAutonomousResearchV4} from '@/lib/research-agent';
import {recallPrompt,recallCoverageSchema,validateCoverage,mergeCoverage,reconciliationPrompt,coverageReconciliationSchema,finalizeCoverage,markCoveragePartial,type ResearchRiskCoverage} from '@/lib/research-coverage';
import {runCodexSeat,type codexSettings} from '@/lib/services/decision-codex';
import {publicUrl} from '@/lib/decision-public-research';
import {ResearchError,createResearchService} from './investment-research';
type Config=NonNullable<ReturnType<typeof codexSettings>>;
type Job=ResearchJobView&{owner:string;active:boolean;lease?:string;leaseUntil?:Date};
const LEASE=90000;
const view=({owner:_owner,active:_active,lease:_lease,leaseUntil:_leaseUntil,...r}:Job):ResearchJobView=>r;
export function createResearchJobs(db:Db,now=()=>new Date()){
 const jobs=db.collection<Job>('investment_research_jobs');let indexed:Promise<unknown>|undefined;
 const ready=()=>indexed??=(Promise.all([jobs.createIndex({owner:1,active:1},{unique:true,partialFilterExpression:{active:true}}),jobs.createIndex({owner:1,researchId:1,createdAt:-1}),jobs.createIndex({owner:1,id:1},{unique:true})]).catch(e=>{indexed=undefined;throw e;}));
 const expire=async(owner:string)=>{const at=now();await jobs.updateMany({owner,active:true,status:'running',leaseUntil:{$lte:at},workflowVersion:4,coverage:{$exists:true}},{$set:{status:'partial',active:false,error:'worker_interrupted',updatedAt:at.toISOString(),'coverage.status':'partial','coverage.recall.status':'partial','coverage.recall.reason':'后台任务中断；保留已完成报告，复查/补充尚未完成。'},$unset:{lease:'',leaseUntil:''}});await jobs.updateMany({owner,active:true,status:'running',leaseUntil:{$lte:at}},{$set:{status:'failed',active:false,error:'worker_interrupted',updatedAt:at.toISOString()},$unset:{lease:'',leaseUntil:''}});await jobs.updateMany({owner,active:true,status:'queued',updatedAt:{$lte:new Date(at.getTime()-3600000).toISOString()}},{$set:{status:'failed',active:false,error:'queue_expired',updatedAt:at.toISOString()}});};
 async function latest(owner:string,id:string){await ready();await expire(owner);const j=await jobs.findOne({owner,researchId:id},{sort:{createdAt:-1}});return j?view(j):null;}
 async function list(owner:string){await ready();await expire(owner);return (await jobs.find({owner},{projection:{lease:0,'discovery.evidence':0,'discovery.unverifiedSources':0,coverage:0}}).sort({createdAt:-1}).limit(50).toArray()).map(j=>({...view(j),chapters:{},completed:RESEARCH_SECTIONS.filter(k=>!!j.chapters[k]).length}));}
 async function start(owner:string,row:ResearchRecord){await ready();await expire(owner);const prior=await jobs.findOne({owner,active:true});if(prior){if(prior.researchId===row.id&&prior.revision===row.revision)return view(prior);throw new ResearchError('research_busy',409);}
  const at=now().toISOString(),j:Job={owner,id:randomUUID(),researchId:row.id,symbol:row.symbol,revision:row.revision,asOf:at.slice(0,10),status:'queued',active:true,createdAt:at,updatedAt:at,attempt:1,chapters:{},models:{},workflowVersion:4};
  try{await jobs.insertOne(j);return view(j);}catch(e){if((e as {code?:number}).code===11000)throw new ResearchError('research_busy',409);throw e;}
 }
 async function retry(owner:string,row:ResearchRecord,id:string){await ready();await expire(owner);const old=await jobs.findOne({owner,id,researchId:row.id,revision:row.revision,status:{$in:['failed','partial']}});if(!old||old.attempt>=3||old.status==='partial'&&old.phase==='reconcile'&&(!old.coverage?.recall.candidateIds.length||!!old.coverage.reconciliation))throw new ResearchError('retry_unavailable',409);try{const j=await jobs.findOneAndUpdate({owner,id,status:old.status,attempt:old.attempt},{$set:{active:true,status:'queued',updatedAt:now().toISOString(),attempt:old.attempt+1,...(old.workflowVersion===3||old.workflowVersion===4&&(!old.coverage||old.error==='research_no_valid_evidence')?{chapters:{},models:{}}:{})},$unset:{error:'',lease:'',leaseUntil:'',...(old.workflowVersion===3||old.workflowVersion===4&&(!old.coverage||old.error==='research_no_valid_evidence')?{discovery:'',agentSummary:'',phase:'',coverage:''}:{}),...(old.error==='research_no_valid_evidence'?{discovery:'',discoveryCandidates:'',discoverySupplemented:''}:{})}},{returnDocument:'after'});if(!j)throw new ResearchError('retry_unavailable',409);return view(j);}catch(e){if((e as {code?:number}).code===11000)throw new ResearchError('research_busy',409);throw e;}}
 async function cancel(owner:string,researchId:string,id:string){const j=await jobs.findOneAndUpdate({owner,researchId,id,active:true},{$set:{status:'cancelled',active:false,updatedAt:now().toISOString()},$unset:{lease:'',leaseUntil:''}},{returnDocument:'after'});if(!j)throw new ResearchError('job_not_running',409);return view(j);}
 async function proposal(owner:string,row:ResearchRecord,id:string):Promise<ResearchDraft>{const j=await jobs.findOne({owner,researchId:row.id,id,status:{$in:['complete','partial']},revision:row.revision});if(!j||RESEARCH_SECTIONS.some(k=>!j.chapters[k]))throw new ResearchError('proposal_unavailable',409);
   const {riskCoverage:_oldCoverage,...draft}=row.draft;return {...draft,...(j.coverage?{riskCoverage:j.coverage}:{}),asOf:j.asOf,chapters:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,j.chapters[k]!])) as ResearchDraft['chapters'],summary:(j.workflowVersion===3||j.workflowVersion===4)&&j.agentSummary?j.agentSummary:RESEARCH_SECTIONS.map(k=>j.chapters[k]!.summary).filter(Boolean).join('；').slice(0,2000)};
 }
 return {jobs,ready,expire,latest,list,start,retry,cancel,proposal};
}
function appendCoverageAddendum(chapters:ResearchJobView['chapters'],summary:string,coverage:ResearchRiskCoverage){
 const add=coverage.reconciliation,risk=chapters.risks;if(!add||!risk)return {chapters,summary};
 const claims=[...risk.claims],evidence=[...risk.evidence],checks=[...risk.checks];
 for(const c of add.riskClaims){
   if(claims.length>=10||claims.some(x=>x.statement===c.statement&&JSON.stringify(x.evidenceIds)===JSON.stringify(c.evidenceIds)))continue;
   const sources=c.evidenceIds.map(id=>coverage.sources.find(s=>s.id===id));if(sources.some(s=>!s)||new Set([...evidence.map(s=>s.id),...c.evidenceIds]).size>10)continue;
   for(const source of sources)if(source&&!evidence.some(s=>s.id===source.id))evidence.push({id:source.id,title:source.title,url:source.url,publishedOn:source.publishedOn,period:'Risk/catalyst coverage',retrievedAt:source.retrievedAt,finding:source.finding,origin:'web'});
   claims.push({kind:c.kind,statement:('【漏项补充】'+c.statement).slice(0,650),evidenceIds:c.evidenceIds.slice(0,6)});
 }
 for(const check of add.checks)if(checks.length<8&&!checks.includes(check))checks.push(check);
 const append=(text:string,extra:string)=>text.includes(extra)?text:text.length+extra.length+9<=2000?text+'；【补充】'+extra:text;
 return {chapters:{...chapters,risks:{...risk,claims,evidence,checks,summary:append(risk.summary,add.overviewAddendum)}},summary:append(summary,add.overviewAddendum)};
}
export function createResearchWorker(db:Db,config:Config|null,seat=runCodexSeat,now=()=>new Date()){
 const svc=createResearchJobs(db,now),records=createResearchService(db,now);
 return {async runNext(signal?:AbortSignal){
   if(!config?.activeResearch||signal?.aborted)return false;await svc.ready();await svc.expire(config.owner);
   const lease=randomUUID(),job=await svc.jobs.findOneAndUpdate({owner:config.owner,active:true,status:'queued'},{$set:{status:'running',lease,leaseUntil:new Date(now().getTime()+LEASE),updatedAt:now().toISOString()}},{sort:{createdAt:1},returnDocument:'after'});
   if(!job)return false;
   const where={owner:config.owner,id:job.id,lease,status:'running' as const};
   const ctrl=new AbortController(),stop=()=>ctrl.abort();signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
   const beat=setInterval(()=>{void svc.jobs.updateOne(where,{$set:{leaseUntil:new Date(now().getTime()+LEASE)}}).then(r=>{if(!r.matchedCount)stop();}).catch(stop);},15000);
   try{
     const record=await records.read(config.owner,job.researchId);if(record.symbol!==job.symbol)throw Error('symbol_mismatch');
     if(job.workflowVersion===4){
       let coverage=job.coverage,chapters=job.chapters,summary=job.agentSummary??'',mainDiscovery=job.discovery;
       async function checkpoint(set:Partial<Job>){const saved=await svc.jobs.updateOne(where,{$set:{...set,updatedAt:now().toISOString()}});if(!saved.matchedCount||ctrl.signal.aborted)throw Error('run_interrupted');}
       if(!coverage){
         await checkpoint({phase:'agent'});
         const generated=await seat(config,autonomousResearchV4Prompt(job.symbol,job.asOf),autonomousResearchV4Schema,60*60000,ctrl.signal,true,true);
         const final=validateAutonomousResearchV4(generated.value,generated.trace??emptyResearchTrace(),job.symbol,job.asOf,now().toISOString(),generated.model);
         if(ctrl.signal.aborted)throw Error('run_interrupted');
         chapters=final.chapters;summary=final.summary;coverage=final.coverage;mainDiscovery=final.discovery;
         if(!final.groundedClaims){
           await svc.jobs.updateOne(where,{$set:{chapters,agentSummary:summary,coverage:markCoveragePartial(coverage,'主报告缺少经过核验的事实，请重新研究。'),discovery:final.discovery,models:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,generated.model])),status:'failed',active:false,error:'research_no_valid_evidence',updatedAt:now().toISOString()},$unset:{lease:'',leaseUntil:'',current:''}});
           return true;
         }
         await checkpoint({phase:'recall',chapters,agentSummary:summary,discovery:final.discovery,coverage,models:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,generated.model]))});
       }
       // The first six-chapter report is durable before any independent public recall.
       // A retry after reconciliation failure resumes the saved candidate pool.
       try{
         if(job.phase!=='reconcile'||!coverage.recall.candidateIds.length){
           await checkpoint({phase:'recall'});
           const started=Date.now();
           const found=await seat(config,recallPrompt(job.symbol,job.asOf,coverage),recallCoverageSchema,10*60000,ctrl.signal,true,false);
           const {reason,...raw}=found.value;
           const priorPublic=[...coverage.sources,...(mainDiscovery?.evidence.filter(e=>e.origin==='web')??[])];
           const extra=validateCoverage(raw,found.trace??emptyResearchTrace(),job.asOf,now().toISOString(),'recall',priorPublic);
           coverage=mergeCoverage(coverage,extra,reason,found.model,Date.now()-started);
           await checkpoint({phase:'reconcile',coverage});
         }
         if(coverage.recall.candidateIds.length){
           const supplemental=await seat(config,reconciliationPrompt(job.symbol,job.asOf,coverage),coverageReconciliationSchema,5*60000,ctrl.signal);
           coverage=finalizeCoverage(coverage,supplemental.value);
           if(coverage.reconciliation){const merged=appendCoverageAddendum(chapters,summary,coverage);chapters=merged.chapters;summary=merged.summary;}
         }else coverage=finalizeCoverage(coverage);
       }catch(e){
         if(ctrl.signal.aborted)throw e;
         coverage=markCoveragePartial(coverage,'独立漏项复查或补充分析没有完成（'+(e instanceof Error&&/^codex_[a-z_]+$/.test(e.message)?e.message:'validation_failed')+'）；初始研究和已验证候选保留。');
       }
       const saved=await svc.jobs.updateOne(where,{$set:{chapters,agentSummary:summary,coverage,status:coverage.status==='checked'?'complete':'partial',active:false,updatedAt:now().toISOString()},$unset:{lease:'',leaseUntil:'',current:'',error:''}});
       if(!saved.matchedCount)throw Error('run_interrupted');return true;
     }
     if(job.workflowVersion===3){
       // One long-lived Codex turn performs all analysis, self-directed tool
       // calls and synthesis. OpenStock only persists state and validates the
       // single final structured report. Older jobs retain their prior flow.
       const held=await svc.jobs.updateOne(where,{$set:{phase:'agent',updatedAt:now().toISOString()},$unset:{current:''}});
       if(!held.matchedCount||ctrl.signal.aborted)throw Error('run_interrupted');
       const generated=await seat(config,autonomousResearchPrompt(job.symbol,job.asOf),autonomousResearchSchema,60*60000,ctrl.signal,true,true);
       const final=validateAutonomousResearch(generated.value,generated.trace??emptyResearchTrace(),job.symbol,job.asOf,now().toISOString(),generated.model);
       if(ctrl.signal.aborted)throw Error('run_interrupted');
       const valid=final.groundedClaims>0;
       const saved=await svc.jobs.updateOne(where,{$set:{chapters:final.chapters,agentSummary:final.summary,discovery:final.discovery,models:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,generated.model])),status:valid?'complete':'failed',active:false,updatedAt:now().toISOString(),...(!valid?{error:'research_no_valid_evidence'}:{})},$unset:{lease:'',leaseUntil:'',current:'',...(valid?{error:''}:{})}});
       if(!saved.matchedCount)throw Error('run_interrupted');
       return true;
     }
     let discovery=job.discovery;
     if(job.workflowVersion===2&&!discovery){
       const held=await svc.jobs.updateOne(where,{$set:{phase:'discovery',updatedAt:now().toISOString()},$unset:{current:''}});
       if(!held.matchedCount||ctrl.signal.aborted)throw Error('run_interrupted');
       // Autonomous exploratory agent is network/tool enabled but receives only public ticker/cutoff.
       const found=await seat(config,researchDiscoveryPrompt(job.symbol,job.asOf),discoverySchema,35*60000,ctrl.signal,true,true);
       discovery=collectDiscovery(found.value,found.trace??emptyResearchTrace(),job.symbol,job.asOf,now().toISOString(),found.model);
       job.discoveryCandidates=found.value.sources.flatMap(s=>{const url=publicUrl(s.url);return url?[{title:s.title,url}]:[];}).slice(0,8);
       const saved=await svc.jobs.updateOne(where,{$set:{phase:'discovery',discovery,discoveryCandidates:job.discoveryCandidates,updatedAt:now().toISOString()}});
       if(!saved.matchedCount||ctrl.signal.aborted)throw Error('run_interrupted');
     }
     if(job.workflowVersion===2&&discovery&&!job.discoverySupplemented&&shouldSupplementDiscovery(discovery)){
       const held=await svc.jobs.updateOne(where,{$set:{phase:'discovery',updatedAt:now().toISOString()}});
       if(!held.matchedCount||ctrl.signal.aborted)throw Error('run_interrupted');
       const found=await seat(config,researchDiscoveryFollowupPrompt(job.symbol,job.asOf,discovery,job.discoveryCandidates??[]),discoverySchema,20*60000,ctrl.signal,true,true);
       const extra=collectDiscovery(found.value,found.trace??emptyResearchTrace(),job.symbol,job.asOf,now().toISOString(),found.model);
       discovery=mergeDiscoveries(discovery,extra);
       const saved=await svc.jobs.updateOne(where,{$set:{phase:'analysis',discovery,discoverySupplemented:true,updatedAt:now().toISOString()},$unset:{discoveryCandidates:''}});
       if(!saved.matchedCount||ctrl.signal.aborted)throw Error('run_interrupted');
     }
     if(job.workflowVersion===2&&discovery&&!discovery.evidence.length)throw Error('research_no_valid_evidence');
     for(const key of RESEARCH_SECTIONS){if(job.chapters[key])continue;if(ctrl.signal.aborted)throw Error('run_interrupted');
       const held=await svc.jobs.updateOne(where,{$set:{current:key,...(job.workflowVersion===2?{phase:'analysis'}:{}),updatedAt:now().toISOString()}});if(!held.matchedCount)throw Error('run_interrupted');
       let chapter,model;
       if(discovery&&job.workflowVersion===2){
         const pool=researchAnalysisEvidence(discovery,key);
         if(pool.length){
           // Synthesis uses only verified IDs (schema-enforced). No tools, raw user notes, or private account context.
           const output=await seat(config,researchSynthesisPrompt(job.symbol,job.asOf,key,discovery,pool),synthesisSchema(pool),20*60000,ctrl.signal);
           chapter=checkedResearchSynthesis(output.value,pool,key,job.symbol);model=output.model;
         }else{
           chapter={summary:'证据不足：本次主动研究没有取得可核验的公开证据。',claims:[],evidence:[],gaps:[...discovery.gaps].slice(0,10),checks:discovery.questions.map(q=>q.question).slice(0,8)};model=discovery.model;
         }
       }else{
         // Previously queued/failed v1 jobs retain their original workflow and checkpoints.
         const output=await seat(config,researchChapterPrompt(job.symbol,job.asOf,key),researchAiSchema,30*60000,ctrl.signal,true,true);
         chapter=checkedResearchChapter(output.value,output.trace??emptyResearchTrace(),job.symbol,job.asOf,now().toISOString());model=output.model;
       }
       if(ctrl.signal.aborted)throw Error('run_interrupted');
       const saved=await svc.jobs.updateOne(where,{$set:{['chapters.'+key]:chapter,['models.'+key]:model,updatedAt:now().toISOString()}});if(!saved.matchedCount)throw Error('run_interrupted');
     }
     await svc.jobs.updateOne(where,{$set:{status:'complete',active:false,updatedAt:now().toISOString()},$unset:{lease:'',leaseUntil:'',current:''}});
   }catch(e){const code=e instanceof Error?e.message:'';const checkpointed=job.workflowVersion===4?await svc.jobs.findOne({...where,coverage:{$exists:true}},{projection:{coverage:1}}):null;if(checkpointed?.coverage){await svc.jobs.updateOne(where,{$set:{status:'partial',active:false,error:'run_interrupted',coverage:markCoveragePartial(checkpointed.coverage,'任务中断；初始研究保留，复查尚未完成。'),updatedAt:now().toISOString()},$unset:{lease:'',leaseUntil:''}});}else await svc.jobs.updateOne(where,{$set:{status:'failed',active:false,error:/^(codex_[a-z_]+|run_interrupted|symbol_mismatch|research_no_valid_evidence)$/.test(code)?code:'research_failed',updatedAt:now().toISOString()},$unset:{lease:'',leaseUntil:''}});}
   finally{clearInterval(beat);signal?.removeEventListener('abort',stop);}return true;
 }};
}
