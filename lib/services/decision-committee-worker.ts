import {randomUUID} from 'node:crypto';
import type {Db,Filter} from 'mongodb';
import {codexSettings,runDecisionCommittee} from './decision-codex';
import {COMMITTEE_DEADLINE_MS,COMMITTEE_HEARTBEAT_MS,COMMITTEE_WORKER_LEASE_MS,type CommitteeRun,type CommitteeRole,type CommitteePartial,type CommitteeInput} from '@/lib/decision-committee';

export type RemoteStage='research'|CommitteeRole|'chair';
type DispatchState={state:'dispatched'|'settled';at:string};
export type CommitteeRow=Omit<CommitteeRun,'id'|'enqueuedAt'>&{_id:string;owner:string;enqueuedAt?:Date;deadline?:Date;workerVersion?:1|2;workerToken?:string;workerLeaseUntil?:Date;slotId?:string;slotEpoch?:number;dispatch?:Partial<Record<RemoteStage,DispatchState>>;notBefore?:Date;deferrals?:number;remainingExecutionMs?:number};
export type CommitteeLease={_id:string;jobId:string|null;until:Date;reservedAt?:Date;reservationId?:string|null;epoch?:number};
export function committeeDTO({_id,owner:_owner,deadline:_deadline,workerVersion:_version,workerToken:_token,workerLeaseUntil:_until,slotId:_slot,slotEpoch:_epoch,dispatch:_dispatch,notBefore:_defer,deferrals:_deferrals,remainingExecutionMs:_remaining,enqueuedAt,...r}:CommitteeRow):CommitteeRun{return {id:_id,...r,enqueuedAt:enqueuedAt?.toISOString()??r.createdAt};}
export const activeStatuses=['queued','running'] as const;
export const committeeQueueTtl=(value=process.env.DECISION_COMMITTEE_QUEUE_TTL_MINUTES)=>{const n=Number(value);return Number.isInteger(n)&&n>0&&n<=10080?n:0;};
export const committeeConcurrency=(value=process.env.DECISION_COMMITTEE_CONCURRENCY)=>value==='2'?2:1;
const duplicate=(e:unknown)=>!!(e&&typeof e==='object'&&'code'in e&&e.code===11000);
export async function ensureCommitteeIndexes(db:Db){
    const jobs=db.collection<CommitteeRow>('investment_committee_runs');
    // Preflight legacy duplicates, fail closed rather than deleting history.
    const duplicates=await jobs.aggregate([{$match:{status:{$in:[...activeStatuses]}}},{$group:{_id:{owner:'$owner',decisionId:'$decisionId',revision:'$revision'},n:{$sum:1}}},{$match:{n:{$gt:1}}},{$limit:1}]).toArray();
    if(duplicates.length)throw Error('committee_duplicate_active');
    await Promise.all([
        jobs.createIndex({owner:1,decisionId:1,revision:1},{name:'committee_active_revision_v2',unique:true,partialFilterExpression:{status:{$in:[...activeStatuses]}}}),
        jobs.createIndex({owner:1,status:1,enqueuedAt:1,_id:1},{name:'committee_fifo_v2'}),
        jobs.createIndex({owner:1,decisionId:1,createdAt:-1,_id:-1},{name:'committee_history_v2'}),
        jobs.createIndex({rootRunId:1,attempt:1},{name:'committee_attempt_v2',unique:true,partialFilterExpression:{rootRunId:{$type:'string'}}})
    ]);
}
const errorCode=(e:unknown)=>e instanceof Error&&/^(codex_[a-z_]+|invalid_citations|run_interrupted)$/.test(e.message)?e.message:'research_failed';
const uncertain=(row:CommitteeRow)=>Object.values(row.dispatch??{}).some(s=>s.state==='dispatched');
export function createCommitteeWorker(db:Db,config:Parameters<typeof runDecisionCommittee>[0]|null=codexSettings(),runner=runDecisionCommittee,now=()=>new Date(),concurrency=committeeConcurrency()){
    const jobs=db.collection<CommitteeRow>('investment_committee_runs'),leases=db.collection<CommitteeLease>('investment_committee_leases');
    const decisions=db.collection<{_id:string;owner:string;revision:number;deletedAt?:string}>('investment_decisions');
    const ids=Array.from({length:Math.max(1,Math.min(2,concurrency))},(_,i)=>'committee-slot:'+i);
    let readyPromise:Promise<void>|undefined;
    function ready(){return readyPromise??=(async()=>{await ensureCommitteeIndexes(db);for(const id of ids){try{await leases.updateOne({_id:id},{$setOnInsert:{jobId:null,reservationId:null,epoch:0,until:new Date(0)}},{upsert:true});}catch(e){if(!duplicate(e))throw e;}}})().catch(e=>{readyPromise=undefined;throw e;});}
    async function release(slot:CommitteeLease){await leases.updateOne({_id:slot._id,reservationId:slot.reservationId,epoch:slot.epoch},{$set:{jobId:null,reservationId:null,until:new Date(0)}});}
    async function recover(){
        if(!config)return;await ready();const at=now();
        const ttl=committeeQueueTtl();if(ttl)await jobs.updateMany({owner:config.owner,workerVersion:2,status:'queued',enqueuedAt:{$lte:new Date(at.getTime()-ttl*60_000)}},{$set:{status:'cancelled',stage:'cancelled',error:'queue_expired',finishedAt:at.toISOString()}});
        // Cancel superseded work without waiting for a free execution slot.
        const pending=await jobs.find({owner:config.owner,workerVersion:2,status:'queued'},{projection:{_id:1,decisionId:1,revision:1}}).toArray();
        if(pending.length){const current=await decisions.find({owner:config.owner,_id:{$in:pending.map(r=>r.decisionId)},deletedAt:{$exists:false}},{projection:{_id:1,revision:1}}).toArray();const revisions=new Map(current.map(r=>[r._id,r.revision]));
            const staleIds=pending.filter(r=>revisions.get(r.decisionId)!==r.revision).map(r=>r._id);if(staleIds.length)await jobs.updateMany({_id:{$in:staleIds},owner:config.owner,status:'queued',workerVersion:2},{$set:{status:'cancelled',stage:'cancelled',error:'superseded',finishedAt:at.toISOString()}});}
        // Never take over a live legacy lease. Production deploy must drain old tasks.
        await jobs.updateMany({owner:config.owner,workerVersion:{$ne:2},status:'running',deadline:{$lte:at}},[{$set:{status:'failed',failedStage:'$stage',stage:'failed',error:'run_interrupted',unknownDispatch:true,retryNotBefore:at.toISOString(),finishedAt:at.toISOString()}},{$unset:['workerToken','workerLeaseUntil']}]);
        const stale=await jobs.find({owner:config.owner,workerVersion:2,status:'running',$or:[{deadline:{$lte:at}},{workerLeaseUntil:{$lte:at}}]}).toArray();
        for(const row of stale){
            const filter:Filter<CommitteeRow>={_id:row._id,owner:row.owner,status:'running',workerToken:row.workerToken,slotEpoch:row.slotEpoch,$or:[{deadline:{$lte:at}},{workerLeaseUntil:{$lte:at}}]};
            const remaining=(row.deadline??at).getTime()-at.getTime();
            if(!uncertain(row)&&remaining>0)await jobs.updateOne(filter,{$set:{status:'queued',stage:'queued',waitingReason:'worker_recovered',remainingExecutionMs:remaining},$unset:{deadline:'',workerToken:'',workerLeaseUntil:'',slotId:'',slotEpoch:'',heartbeatAt:''}});
            else await jobs.updateOne(filter,{$set:{status:'failed',stage:'failed',failedStage:row.stage,error:'run_interrupted',finishedAt:at.toISOString(),unknownDispatch:uncertain(row),...(uncertain(row)?{retryNotBefore:(row.deadline??at).toISOString()}: {})},$unset:{workerToken:'',workerLeaseUntil:'',slotId:'',slotEpoch:''}});
        }
        // Recover reservations interrupted between slot reserve, job claim and bind.
        for(const slot of await leases.find({_id:{$regex:'^committee-slot:'},reservationId:{$type:'string'},until:{$lte:at}}).toArray()){
            const live=await jobs.findOne({owner:config.owner,status:'running',slotId:slot._id,workerToken:slot.reservationId!,slotEpoch:slot.epoch});
            if(!live)await leases.updateOne({_id:slot._id,reservationId:slot.reservationId,epoch:slot.epoch,until:slot.until},{$set:{jobId:null,reservationId:null,until:new Date(0)}});
        }
    }
    async function runClaimed(row:CommitteeRow,slot:CommitteeLease,shutdown?:AbortSignal){
        if(!config)return;
        const token=slot.reservationId!,filter={_id:row._id,owner:row.owner,status:'running' as const,workerVersion:2 as const,workerToken:token,slotId:slot._id,slotEpoch:slot.epoch};
        const owned=()=>({...filter,deadline:{$gt:now()},workerLeaseUntil:{$gt:now()}});
        const slotOwned=()=>({_id:slot._id,reservationId:token,epoch:slot.epoch,jobId:row._id,until:{$gt:now()}});
        const controller=new AbortController();let currentStage='preparing',beating=false,terminal=false;
        const stop=()=>controller.abort();shutdown?.addEventListener('abort',stop,{once:true});if(shutdown?.aborted)stop();
        async function write(set:Record<string,unknown>){if(controller.signal.aborted)throw Error('run_interrupted');if(!await leases.findOne(slotOwned(),{projection:{_id:1}}))throw Error('run_interrupted');const r=await jobs.updateOne(owned(),{$set:set});if(!r.matchedCount)throw Error('run_interrupted');}
        const heartbeat=setInterval(async()=>{if(beating||controller.signal.aborted)return;beating=true;
            try{const time=now(),until=new Date(time.getTime()+COMMITTEE_WORKER_LEASE_MS);
                const l=await leases.updateOne(slotOwned(),{$set:{until}});if(!l.matchedCount){stop();return;}
                const r=await jobs.updateOne(owned(),{$set:{heartbeatAt:time.toISOString(),workerLeaseUntil:until}});if(!r.matchedCount)stop();
            }catch{stop();}finally{beating=false;}
        },COMMITTEE_HEARTBEAT_MS);
        const stage=async(step:string)=>{await write({stage:step});currentStage=step;};
        const dispatch=async(role:RemoteStage)=>write({['dispatch.'+role]:{state:'dispatched',at:now().toISOString()}});
        const settled=async(role:RemoteStage)=>write({['dispatch.'+role]:{state:'settled',at:now().toISOString()}});
        const save=async(role:CommitteeRole,opinion:NonNullable<CommitteePartial[CommitteeRole]>)=>write({['partial.'+role]:opinion});
        const saveResearch=async(input:CommitteeInput)=>write({input});
        try{
            const result=await runner(config,row.input,stage,undefined,{saved:row.partial,save,saveResearch,signal:controller.signal,dispatch,settled});
            if(controller.signal.aborted||!await leases.findOne(slotOwned(),{projection:{_id:1}}))throw Error('run_interrupted');
            const done=await jobs.updateOne(owned(),{$set:{status:'complete',stage:'complete',result,finishedAt:now().toISOString()},$unset:{workerToken:'',workerLeaseUntil:'',slotId:'',slotEpoch:'',waitingReason:''}});terminal=done.matchedCount===1;
        }catch(e){
            const current=await jobs.findOne(owned());
            if(current&&await leases.findOne(slotOwned(),{projection:{_id:1}})){
                const unknown=uncertain(current);
                // Only a confirmed pre-accept rejection can be deferred automatically.
                const code=errorCode(e),deferrals=current.deferrals??0;
                const beforeDispatch=code==='run_interrupted'&&!unknown;
                const throttled=!unknown&&(code==='codex_rate_limited'||code==='codex_overloaded');
                const maxDelay=15*60_000;
                const hint=e instanceof Error&&'retryAfterMs'in e&&typeof e.retryAfterMs==='number'&&Number.isFinite(e.retryAfterMs)&&e.retryAfterMs>=0?e.retryAfterMs:0;
                // Do not retry earlier than the provider's explicit reset time.
                // Long reset hints stop this run rather than leave an active queue item indefinitely.
                const retryable=throttled&&deferrals<5&&hint<=maxDelay;
                const at=now(),remaining=Math.max(1,(current.deadline??at).getTime()-at.getTime());
                const delay=Math.min(maxDelay,Math.max(60_000*2**deferrals,hint)+Math.floor(Math.random()*1000));
                // A nonsensically large hint is not a credible reset timestamp. Fail closed
                // for automatic dispatch and allow an explicit manual reassessment after 15m.
                const invalidHint=hint>30*86400_000;
                const retryAt=throttled&&hint>0?new Date(at.getTime()+(invalidHint?maxDelay:hint)).toISOString():undefined;
                const update:import('mongodb').UpdateFilter<CommitteeRow>=beforeDispatch?{$set:{status:'queued',stage:'queued',waitingReason:'worker_recovered',remainingExecutionMs:remaining},$unset:{deadline:'',workerToken:'',workerLeaseUntil:'',slotId:'',slotEpoch:'',heartbeatAt:''}}:retryable?{$set:{status:'queued' as const,stage:'queued',waitingReason:code,notBefore:new Date(at.getTime()+delay),deferrals:deferrals+1,remainingExecutionMs:Math.max(1,(current.deadline??at).getTime()-at.getTime())},$unset:{deadline:'',workerToken:'',workerLeaseUntil:'',slotId:'',slotEpoch:'',heartbeatAt:''}}:{$set:{status:'failed' as const,stage:'failed',failedStage:currentStage,error:throttled&&invalidHint?'codex_retry_hint_invalid':code,finishedAt:at.toISOString(),unknownDispatch:unknown,...(unknown?{retryNotBefore:(current.deadline??at).toISOString()}:retryAt?{retryNotBefore:retryAt}:{})},$unset:{workerToken:'',workerLeaseUntil:'',slotId:'',slotEpoch:'',waitingReason:''}};
                const failed=await jobs.updateOne(owned(),update);terminal=failed.matchedCount===1;
            }
        }finally{clearInterval(heartbeat);shutdown?.removeEventListener('abort',stop);if(terminal)await release(slot);}
    }
    async function runNext(shutdown?:AbortSignal){
        if(!config||shutdown?.aborted)return false;await recover();
        const at=now();if(await jobs.findOne({owner:config.owner,status:'running',workerVersion:{$ne:2},deadline:{$gt:at}},{projection:{_id:1}}))return false;
        const reservationId=randomUUID();let slot:CommitteeLease|null=null;
        for(const id of ids){slot=await leases.findOneAndUpdate({_id:id,reservationId:null,jobId:null},{$set:{reservationId,until:new Date(at.getTime()+COMMITTEE_WORKER_LEASE_MS),reservedAt:at},$inc:{epoch:1}},{returnDocument:'after'});if(slot)break;}
        if(!slot)return false;
        let claimed:CommitteeRow|null=null;
        try{
            const time=now();
            claimed=await jobs.findOneAndUpdate({owner:config.owner,workerVersion:2,status:'queued',$or:[{notBefore:{$exists:false}},{notBefore:{$lte:time}}]},[{$set:{status:'running',stage:'preparing',startedAt:{$ifNull:['$startedAt',time.toISOString()]},deadline:{$add:[time,{$ifNull:['$remainingExecutionMs',COMMITTEE_DEADLINE_MS]}]},heartbeatAt:time.toISOString(),workerLeaseUntil:new Date(time.getTime()+COMMITTEE_WORKER_LEASE_MS),workerToken:reservationId,slotId:slot._id,slotEpoch:slot.epoch}},{$unset:['notBefore','waitingReason']}],{sort:{enqueuedAt:1,_id:1},returnDocument:'after'});
            if(!claimed)return false;
            const owned={_id:claimed._id,owner:config.owner,status:'running' as const,workerToken:reservationId,slotEpoch:slot.epoch,workerLeaseUntil:{$gt:now()}};
            const bound=await leases.updateOne({_id:slot._id,reservationId,epoch:slot.epoch,until:{$gt:now()}},{$set:{jobId:claimed._id,until:new Date(now().getTime()+COMMITTEE_WORKER_LEASE_MS)}});
            if(!bound.matchedCount){await jobs.updateOne(owned,{$set:{status:'queued',stage:'queued'},$unset:{deadline:'',startedAt:'',workerToken:'',workerLeaseUntil:'',slotId:'',slotEpoch:'',heartbeatAt:''}});return false;}
            // A queued revision that is no longer current may never dispatch. A revision
            // changed after this check is already running, and cannot apply to the new one.
            if(!await decisions.findOne({_id:claimed.decisionId,owner:claimed.owner,revision:claimed.revision,deletedAt:{$exists:false}},{projection:{_id:1}})){
                await jobs.updateOne(owned,{$set:{status:'cancelled',stage:'cancelled',error:'superseded',finishedAt:now().toISOString()},$unset:{workerToken:'',workerLeaseUntil:'',slotId:'',slotEpoch:''}});await release(slot);return true;
            }
        }finally{if(!claimed)await release(slot);}
        await runClaimed(claimed,slot,shutdown);return true;
    }
    // Compatibility helper for injected service tests; execution always uses FIFO.
    async function run(owner:string,_job:CommitteeRun,shutdown?:AbortSignal){if(config?.owner===owner)await runNext(shutdown);}
    return {run,runNext,recover,ready};
}
