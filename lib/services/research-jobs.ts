import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {RESEARCH_SECTIONS,type ResearchJobView,type ResearchDraft,type ResearchRecord} from '@/lib/investment-research';
import {checkedResearchChapter,researchChapterPrompt,researchAiSchema} from '@/lib/research-ai';
import {runCodexSeat,type codexSettings} from '@/lib/services/decision-codex';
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
 async function list(owner:string){await ready();await expire(owner);return (await jobs.find({owner},{projection:{lease:0}}).sort({createdAt:-1}).limit(50).toArray()).map(j=>({...view(j),chapters:{},completed:RESEARCH_SECTIONS.filter(k=>!!j.chapters[k]).length}));}
 async function start(owner:string,row:ResearchRecord){await ready();await expire(owner);const prior=await jobs.findOne({owner,active:true});if(prior){if(prior.researchId===row.id&&prior.revision===row.revision)return view(prior);throw new ResearchError('research_busy',409);}
  if(await jobs.countDocuments({owner,researchId:row.id})>=40)throw new ResearchError('job_history_limit',409);
  const at=now().toISOString(),j:Job={owner,id:randomUUID(),researchId:row.id,symbol:row.symbol,revision:row.revision,asOf:at.slice(0,10),status:'queued',active:true,createdAt:at,updatedAt:at,attempt:1,chapters:{},models:{}};
  try{await jobs.insertOne(j);return view(j);}catch(e){if((e as {code?:number}).code===11000)throw new ResearchError('research_busy',409);throw e;}
 }
 async function retry(owner:string,row:ResearchRecord,id:string){await ready();await expire(owner);const old=await jobs.findOne({owner,id,researchId:row.id,revision:row.revision,status:'failed'});if(!old||old.attempt>=3)throw new ResearchError('retry_unavailable',409);try{const j=await jobs.findOneAndUpdate({owner,id,status:'failed',attempt:old.attempt},{$set:{active:true,status:'queued',updatedAt:now().toISOString(),attempt:old.attempt+1},$unset:{error:'',lease:'',leaseUntil:''}},{returnDocument:'after'});if(!j)throw new ResearchError('retry_unavailable',409);return view(j);}catch(e){if((e as {code?:number}).code===11000)throw new ResearchError('research_busy',409);throw e;}}
 async function cancel(owner:string,researchId:string,id:string){const j=await jobs.findOneAndUpdate({owner,researchId,id,active:true},{$set:{status:'cancelled',active:false,updatedAt:now().toISOString()},$unset:{lease:'',leaseUntil:''}},{returnDocument:'after'});if(!j)throw new ResearchError('job_not_running',409);return view(j);}
 async function proposal(owner:string,row:ResearchRecord,id:string):Promise<ResearchDraft>{const j=await jobs.findOne({owner,researchId:row.id,id,status:'complete',revision:row.revision});if(!j||RESEARCH_SECTIONS.some(k=>!j.chapters[k]))throw new ResearchError('proposal_unavailable',409);
   return {...row.draft,asOf:j.asOf,chapters:Object.fromEntries(RESEARCH_SECTIONS.map(k=>[k,j.chapters[k]!])) as ResearchDraft['chapters'],summary:RESEARCH_SECTIONS.map(k=>j.chapters[k]!.summary).filter(Boolean).join('；').slice(0,2000)};
 }
 return {jobs,ready,expire,latest,list,start,retry,cancel,proposal};
}
export function createResearchWorker(db:Db,config:Config|null,seat=runCodexSeat){
 const svc=createResearchJobs(db),records=createResearchService(db);
 return {async runNext(signal?:AbortSignal){
   if(!config?.activeResearch||signal?.aborted)return false;await svc.ready();await svc.expire(config.owner);
   const lease=randomUUID(),job=await svc.jobs.findOneAndUpdate({owner:config.owner,active:true,status:'queued'},{$set:{status:'running',lease,leaseUntil:new Date(Date.now()+LEASE),updatedAt:new Date().toISOString()}},{sort:{createdAt:1},returnDocument:'after'});
   if(!job)return false;
   const where={owner:config.owner,id:job.id,lease,status:'running' as const};
   const ctrl=new AbortController(),stop=()=>ctrl.abort();signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
   const beat=setInterval(()=>{void svc.jobs.updateOne(where,{$set:{leaseUntil:new Date(Date.now()+LEASE)}}).then(r=>{if(!r.matchedCount)stop();}).catch(stop);},15000);
   try{
     const record=await records.read(config.owner,job.researchId);if(record.symbol!==job.symbol)throw Error('symbol_mismatch');
     for(const key of RESEARCH_SECTIONS){if(job.chapters[key])continue;if(ctrl.signal.aborted)throw Error('run_interrupted');
       const held=await svc.jobs.updateOne(where,{$set:{current:key,updatedAt:new Date().toISOString()}});if(!held.matchedCount)throw Error('run_interrupted');
       const output=await seat(config,researchChapterPrompt(job.symbol,job.asOf,key),researchAiSchema,30*60000,ctrl.signal,true,true);
       const chapter=checkedResearchChapter(output.value,output.trace??{webCalls:0,webUrls:[],mcpEvidence:[]},job.symbol,job.asOf,new Date().toISOString());
       if(ctrl.signal.aborted)throw Error('run_interrupted');
       const saved=await svc.jobs.updateOne(where,{$set:{['chapters.'+key]:chapter,['models.'+key]:output.model,updatedAt:new Date().toISOString()}});if(!saved.matchedCount)throw Error('run_interrupted');
     }
     await svc.jobs.updateOne(where,{$set:{status:'complete',active:false,updatedAt:new Date().toISOString()},$unset:{lease:'',leaseUntil:'',current:''}});
   }catch(e){const code=e instanceof Error?e.message:'';await svc.jobs.updateOne(where,{$set:{status:'failed',active:false,error:/^(codex_[a-z_]+|run_interrupted|symbol_mismatch)$/.test(code)?code:'research_failed',updatedAt:new Date().toISOString()},$unset:{lease:'',leaseUntil:''}});}
   finally{clearInterval(beat);signal?.removeEventListener('abort',stop);}return true;
 }};
}
