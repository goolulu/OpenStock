import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {RESEARCH_SECTIONS,type ResearchJobView,type ResearchDraft,type ResearchRecord} from '@/lib/investment-research';
import {checkedResearchChapter,researchChapterPrompt,researchAiSchema,collectDiscovery,discoverySchema,researchDiscoveryPrompt,researchAnalysisEvidence,researchSynthesisPrompt,synthesisSchema,checkedResearchSynthesis,emptyResearchTrace,shouldSupplementDiscovery,researchDiscoveryFollowupPrompt,mergeDiscoveries} from '@/lib/research-ai';
import {autonomousResearchSchema,autonomousResearchPrompt,validateAutonomousResearch} from '@/lib/research-agent';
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
 const expire=async(owner:string)=>{const at=now();await jobs.updateMany({owner,active:true,status:'running',leaseUntil:{$lte:at}},{$set:{status:'failed',active:false,error:'worker_interrupted',updatedAt:at.toISOString()},$unset:{lease:'',leaseUntil:''}});await jobs.updateMany({owner,active:true,status:'queued',updatedAt:{$lte:new Date(at.getTime()-3600000).toISOString()}},{$set:{status:'failed',active:false,error:'queue_expired',updatedAt:at.toISOString()}});};
 async function latest(owner:string,id:string){await ready();await expire(owner);const j=await jobs.findOne({owner,researchId:id},{sort:{createdAt:-1}});return j?view(j):null;}
 async function list(owner:string){await ready();await expire(owner);return (await jobs.find({owner},{projection:{lease:0,'discovery.evidence':0,'discovery.unverifiedSources':0}}).sort({createdAt:-1}).limit(50).toArray()).map(j=>({...view(j),chapters:{},completed:RESEARCH_SECTIONS.filter(k=>!!j.chapters[k]).length}));}
 async function start(owner:string,row:ResearchRecord){await ready();await expire(owner);const prior=await jobs.findOne({owner,active:true});if(prior){if(prior.researchId===row.id&&prior.revision===row.revision)return view(prior);throw new ResearchError('research_busy',409);}
  if(await jobs.countDocuments({owner,researchId:row.id})>=40)throw new ResearchError('job_history_limit',409);
  const at=now().toISOString(),j:Job={owner,id:randomUUID(),researchId:row.id,symbol:row.symbol,revision:row.revision,asOf:at.slice(0,10),status:'queued',active:true,createdAt:at,updatedAt:at,attempt:1,chapters:{},models:{},workflowVersion:3};
  try{await jobs.insertOne(j);return view(j);}catch(e){if((e as {code?:number}).code===11000)throw new ResearchError('research_busy',409);throw e;}
 }
 async function retry(owner:string,row:ResearchRecord,id:string){await ready();await expire(owner);const old=await jobs.findOne({owner,id,researchId:row.id,revision:row.revision,status:'failed'});if(!old||old.attempt>=3)throw new ResearchError('retry_unavailable',409);try{const j=await jobs.findOneAndUpdate({owner,id,status:'failed',attempt:old.attempt},{$set:{active:true,status:'queued',updatedAt:now().toISOString(),attempt:old.attempt+1,...(old.workflowVersion===3?{chapters:{},models:{}}:{})},$unset:{error:'',lease:'',leaseUntil:'',...(old.workflowVersion===3?{discovery:'',agentSummary:'',phase:''}:{}),...(old.error==='research_no_valid_evidence'?{discovery:'',discoveryCandidates:'',discoverySupplemented:''}:{})}},{returnDocument:'after'});if(!j)throw new ResearchError('retry_unavailable',409);return view(j);}catch(e){if((e as {code?:number}).code===11000)throw new ResearchError('research_busy',409);throw e;}}
 async function cancel(owner:string,researchId:string,id:string){const j=await jobs.findOneAndUpdate({owner,researchId,id,active:true},{$set:{status:'cancelled',active:false,updatedAt:now().toISOString()},$unset:{lease:'',leaseUntil:''}},{returnDocument:'after'});if(!j)throw new ResearchError('job_not_running',409);return view(j);}
 async function proposal(owner:string,row:ResearchRecord,id:string):Promise<ResearchDraft>{const j=await jobs.findOne({owner,researchId:row.id,id,status:'complete',revision:row.revision});if(!j||RESEARCH_SECTIONS.some(k=>!j.chapters[k]))throw new ResearchError('proposal_unavailable',409);
   return {...row.draft,asOf:j.asOf,chapters:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,j.chapters[k]!])) as ResearchDraft['chapters'],summary:j.workflowVersion===3&&j.agentSummary?j.agentSummary:RESEARCH_SECTIONS.map(k=>j.chapters[k]!.summary).filter(Boolean).join('；').slice(0,2000)};
 }
 return {jobs,ready,expire,latest,list,start,retry,cancel,proposal};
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
   }catch(e){const code=e instanceof Error?e.message:'';await svc.jobs.updateOne(where,{$set:{status:'failed',active:false,error:/^(codex_[a-z_]+|run_interrupted|symbol_mismatch|research_no_valid_evidence)$/.test(code)?code:'research_failed',updatedAt:now().toISOString()},$unset:{lease:'',leaseUntil:''}});}
   finally{clearInterval(beat);signal?.removeEventListener('abort',stop);}return true;
 }};
}
