import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {codexSettings,runDecisionCommittee} from './decision-codex';
import {COMMITTEE_HEARTBEAT_MS,COMMITTEE_WORKER_LEASE_MS,type CommitteeRun,type CommitteeRole,type CommitteePartial,type CommitteeInput} from '@/lib/decision-committee';

export type CommitteeRow=Omit<CommitteeRun,'id'>&{_id:string;owner:string;deadline:Date;workerVersion?:1;workerToken?:string;workerLeaseUntil?:Date};
export type CommitteeLease={_id:string;jobId:string|null;until:Date;reservedAt?:Date};
export const committeeDTO=({_id,owner:_owner,deadline:_deadline,workerVersion:_version,workerToken:_token,workerLeaseUntil:_until,...r}:CommitteeRow):CommitteeRun=>({id:_id,...r});
const errorCode=(e:unknown)=>e instanceof Error&&/^(codex_[a-z_]+|invalid_citations|run_interrupted)$/.test(e.message)?e.message:'research_failed';
export function createCommitteeWorker(db:Db,config:Parameters<typeof runDecisionCommittee>[0]|null=codexSettings(),runner=runDecisionCommittee,now=()=>new Date()){
    const jobs=db.collection<CommitteeRow>('investment_committee_runs'),leases=db.collection<CommitteeLease>('investment_committee_leases');
    const release=(jobId:string,until:Date)=>leases.updateOne({_id:'codex',jobId,until},{$set:{jobId:null,until:new Date(0)}});
    async function recover(){
        if(!config)return;
        const lock=await leases.findOne({_id:'codex'});if(!lock?.jobId)return;
        const at=now();
        // Reservation + insert is two writes. Recover an orphan reservation, but
        // allow the submitting request a short grace period to finish its insert.
        if(lock.reservedAt&&at.getTime()-lock.reservedAt.getTime()>30_000){
            const existing=await jobs.findOne({_id:lock.jobId,owner:config.owner},{projection:{status:1}});
            if(!existing||existing.status!=='running'){await release(lock.jobId,lock.until);return;}
        }
        // An interrupted remote turn may still be running. Never silently re-submit it.
        const stale=await jobs.updateOne({_id:lock.jobId,owner:config.owner,workerVersion:1,status:'running',$or:[{deadline:{$lte:at}},{stage:{$ne:'queued'},workerLeaseUntil:{$lte:at}}]},[{$set:{status:'failed',failedStage:'$stage',stage:'failed',error:'run_interrupted',finishedAt:at.toISOString()}},{$unset:['workerToken','workerLeaseUntil']}]);
        if(stale.modifiedCount)await release(lock.jobId,lock.until);
    }
    async function run(owner:string,job:CommitteeRun,shutdown?:AbortSignal){
        if(!config||config.owner!==owner||shutdown?.aborted)return;
        const filter={_id:job.id,owner,status:'running' as const};
        const token=randomUUID(),at=now();
        const lock=await leases.findOne({_id:'codex',jobId:job.id,until:{$gt:at}});
        if(!lock)return;
        const claimed=await jobs.findOneAndUpdate({...filter,workerVersion:1,stage:'queued',deadline:{$gt:at}},{$set:{stage:'preparing',workerToken:token,workerLeaseUntil:new Date(at.getTime()+COMMITTEE_WORKER_LEASE_MS),heartbeatAt:at.toISOString()}},{returnDocument:'after'});
        if(!claimed)return;
        const owned={...filter,workerToken:token};
        const controller=new AbortController();let currentStage='preparing',beating=false,terminal=false;
        const stop=()=>controller.abort();shutdown?.addEventListener('abort',stop,{once:true});if(shutdown?.aborted)stop();
        const heartbeat=setInterval(async()=>{
            if(beating||controller.signal.aborted)return;beating=true;
            try{const time=now();const r=await jobs.updateOne({...owned,deadline:{$gt:time},workerLeaseUntil:{$gt:time}},{$set:{heartbeatAt:time.toISOString(),workerLeaseUntil:new Date(time.getTime()+COMMITTEE_WORKER_LEASE_MS)}});if(!r.matchedCount)stop();}catch{stop();}finally{beating=false;}
        },COMMITTEE_HEARTBEAT_MS);
        const stage=async(step:string)=>{if(controller.signal.aborted)throw Error('run_interrupted');const r=await jobs.updateOne({...owned,deadline:{$gt:now()},workerLeaseUntil:{$gt:now()}},{$set:{stage:step}});if(!r.matchedCount)throw Error('run_interrupted');currentStage=step;};
        const save=async(role:CommitteeRole,opinion:NonNullable<CommitteePartial[CommitteeRole]>)=>{
            if(controller.signal.aborted)throw Error('run_interrupted');const r=await jobs.updateOne({...owned,deadline:{$gt:now()},workerLeaseUntil:{$gt:now()}},{$set:{['partial.'+role]:opinion}});if(!r.matchedCount)throw Error('run_interrupted');
        };
        const saveResearch=async(input:CommitteeInput)=>{
            if(controller.signal.aborted)throw Error('run_interrupted');const r=await jobs.updateOne({...owned,deadline:{$gt:now()},workerLeaseUntil:{$gt:now()}},{$set:{input}});if(!r.matchedCount)throw Error('run_interrupted');
        };
        try{
            const result=await runner(config,claimed.input,stage,undefined,{saved:claimed.partial,save,saveResearch,signal:controller.signal});
            if(controller.signal.aborted)throw Error('run_interrupted');
            const done=await jobs.updateOne({...owned,deadline:{$gt:now()},workerLeaseUntil:{$gt:now()}},{$set:{status:'complete',stage:'complete',result,finishedAt:now().toISOString()},$unset:{workerToken:'',workerLeaseUntil:''}});terminal=done.matchedCount===1;
        }catch(e){
            const failed=await jobs.updateOne(owned,{$set:{status:'failed',stage:'failed',failedStage:currentStage,error:errorCode(e),finishedAt:now().toISOString()},$unset:{workerToken:'',workerLeaseUntil:''}});terminal=failed.matchedCount===1;
        }finally{clearInterval(heartbeat);shutdown?.removeEventListener('abort',stop);if(terminal)await release(job.id,lock.until);}
    }
    async function runNext(shutdown?:AbortSignal){
        if(!config||shutdown?.aborted)return false;
        await recover();
        const lock=await leases.findOne({_id:'codex',until:{$gt:now()}});if(!lock?.jobId)return false;
        const job=await jobs.findOne({_id:lock.jobId,owner:config.owner,workerVersion:1,status:'running',stage:'queued',deadline:{$gt:now()}});
        if(!job)return false;await run(job.owner,committeeDTO(job),shutdown);return true;
    }
    return {run,runNext,recover};
}
