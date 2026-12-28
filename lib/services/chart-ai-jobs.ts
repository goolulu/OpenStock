import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {chartAiPrompt,chartAiGeneratedResult,checkedChartAi,type ChartAiSelection,type ChartAiSnapshot,type ChartAiView} from '@/lib/chart-ai';
import {runCodexSeat,type codexSettings} from '@/lib/services/decision-codex';
import type {ChartPattern} from '@/lib/chart-patterns';
import type {TradeSignal} from '@/lib/services/trade-signals';

const LEASE=90_000,TIMEOUT=30*60_000;
type Job=Omit<ChartAiView,'snapshot'>&{owner:string;active:boolean;snapshot:ChartAiSnapshot;lease?:string;leaseUntil?:Date;expiresAt?:Date};
type Config=NonNullable<ReturnType<typeof codexSettings>>;
export class ChartAiError extends Error {constructor(public code:string,public status=400){super(code);}}
export function chartAiView(job:Job):ChartAiView{
    const {id,symbol,timeframe,createdAt,finishedAt,status,result,model,error,savedPattern,savedSignal}=job,s=job.snapshot;
    return {id,symbol,timeframe,createdAt,finishedAt,status,result,model,error,savedPattern,savedSignal,snapshot:{first:s.bars[0].time,last:s.bars.at(-1)!.time,count:s.bars.length,source:s.source,currency:s.currency,capturedAt:s.capturedAt}};
}
export function createChartAiJobs(db:Db){
    const jobs=db.collection<Job>('chart_ai_jobs');
    let indexes:Promise<unknown>|undefined;
    const ready=()=>indexes??=(Promise.all([jobs.createIndex({owner:1,active:1},{unique:true,partialFilterExpression:{active:true}}),jobs.createIndex({owner:1,id:1},{unique:true}),jobs.createIndex({owner:1,symbol:1,timeframe:1,createdAt:-1}),jobs.createIndex({owner:1,symbol:1,timeframe:1,status:1,createdAt:-1,id:-1}),jobs.createIndex({expiresAt:1},{expireAfterSeconds:0})]).catch(e=>{indexes=undefined;throw e;}));
    const expire=async(owner:string)=>{await jobs.updateMany({owner,active:true,status:'running',leaseUntil:{$lte:new Date()}},{$set:{status:'failed',active:false,error:'worker_interrupted'},$unset:{lease:'',leaseUntil:''}});await jobs.updateMany({owner,active:true,status:'queued',createdAt:{$lte:new Date(Date.now()-60*60_000).toISOString()}},{$set:{status:'failed',active:false,error:'queue_expired'}});};
    const preserveSucceeded=async(owner:string)=>{await jobs.updateMany({owner,status:'succeeded',expiresAt:{$exists:true}},{$unset:{expiresAt:''}});};
    return {
        jobs,ready,expire,preserveSucceeded,
        async history(owner:string,s:ChartAiSelection,before?:string){
            await ready();await preserveSucceeded(owner);
            const base={owner,symbol:s.symbol,timeframe:s.timeframe,status:'succeeded' as const};
            const anchor=before?await jobs.findOne({...base,id:before},{projection:{createdAt:1,id:1}}):null;
            if(before&&!anchor)throw new ChartAiError('job_not_found',404);
            const rows=await jobs.find({...base,...(anchor?{$or:[{createdAt:{$lt:anchor.createdAt}},{createdAt:anchor.createdAt,id:{$lt:anchor.id}}]}:{})}).sort({createdAt:-1,id:-1}).limit(51).toArray();
            return {versions:rows.slice(0,50).map(chartAiView),nextCursor:rows.length>50?rows[49].id:null};
        },
        async latest(owner:string,s:ChartAiSelection){await ready();await expire(owner);const job=await jobs.findOne({owner,symbol:s.symbol,timeframe:s.timeframe},{sort:{createdAt:-1}});return job?chartAiView(job):null;},
        async start(owner:string,snapshot:ChartAiSnapshot){
            await ready();await expire(owner);const existing=await jobs.findOne({owner,active:true});if(existing){if(existing.symbol===snapshot.symbol&&existing.timeframe===snapshot.timeframe)return chartAiView(existing);throw new ChartAiError('another_chart_running',409);}
            const job:Job={id:randomUUID(),owner,symbol:snapshot.symbol,timeframe:snapshot.timeframe,active:true,snapshot,status:'queued',createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+30*24*60*60_000)};
            try{await jobs.insertOne(job);}catch(e){if((e as {code?:number})?.code===11000)throw new ChartAiError('another_chart_running',409);throw e;}return chartAiView(job);
        },
        async read(owner:string,id:string,s:ChartAiSelection){await ready();const j=await jobs.findOne({owner,id,symbol:s.symbol,timeframe:s.timeframe,status:'succeeded'});if(!j||!j.result)throw new ChartAiError('job_not_found',404);return j;},
        async saved(owner:string,id:string,value:{savedPattern:ChartPattern}|{savedSignal:TradeSignal}){await jobs.updateOne({owner,id,status:'succeeded'},{$set:value});}
    };
}
export function createChartAiWorker(db:Db,config:Config|null,seat=runCodexSeat){
    const svc=createChartAiJobs(db);let preserved=false;
    return {async runNext(signal?:AbortSignal){
        if(!config||signal?.aborted)return false;await svc.ready();if(!preserved){await svc.preserveSucceeded(config.owner);preserved=true;}await svc.expire(config.owner);
        const lease=randomUUID(),job=await svc.jobs.findOneAndUpdate({owner:config.owner,status:'queued',active:true},{$set:{status:'running',lease,leaseUntil:new Date(Date.now()+LEASE)}},{sort:{createdAt:1},returnDocument:'after'});
        if(!job)return false;
        const where={owner:config.owner,id:job.id,lease,status:'running' as const};
        const controller=new AbortController(),stop=()=>controller.abort();
        signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
        const heartbeat=setInterval(()=>{void svc.jobs.updateOne(where,{$set:{leaseUntil:new Date(Date.now()+LEASE)}}).then(r=>{if(!r.matchedCount)stop();}).catch(stop);},15_000);
        try{
            const {value,model}=await seat(config,chartAiPrompt(job.snapshot),chartAiGeneratedResult,TIMEOUT,controller.signal);
            const result=checkedChartAi(job.snapshot,value);
            await svc.jobs.updateOne(where,{$set:{status:'succeeded',active:false,result,model,finishedAt:new Date().toISOString()},$unset:{lease:'',leaseUntil:'',expiresAt:''}});
        }catch(e){
            const code=e instanceof Error?e.message:'';
            const error=/^(codex_[a-z_]+|run_interrupted|chart_invalid_[a-z_]+)$/.test(code)?code:'chart_analysis_failed';
            await svc.jobs.updateOne(where,{$set:{status:'failed',active:false,error},$unset:{lease:'',leaseUntil:''}});
        }finally{clearInterval(heartbeat);signal?.removeEventListener('abort',stop);}
        return true;
    }};
}
