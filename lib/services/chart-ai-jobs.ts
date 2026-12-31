import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {chartAiPrompt,chartAiGeneratedResult,checkedChartAi,chartAiJointPrompt,chartAiMultiGeneratedResult,checkedChartAiJoint,type ChartAiSelection,type ChartAiSnapshot,type ChartAiView,type ChartAiRunOptions} from '@/lib/chart-ai';
import {runCodexSeat,type codexSettings} from '@/lib/services/decision-codex';
import type {ChartPattern} from '@/lib/chart-patterns';
import {blindChartAnalysis} from '@/lib/chart-ai-blind';
import {nyDate,symbolSchema} from '@/lib/backtest';
import {expectedSession} from '@/lib/backtest-calendar';
import {z} from 'zod';
import {chartAiV2Response,chartV2Analysis,freezeScan} from '@/lib/chart-ai-v2-analysis';
import {fetchHistory} from './backtest-market';
import {addDays} from '@/lib/backtest';
import {marketContext} from '@/lib/chart-pattern-context';
import type {ScanLedger} from '@/lib/chart-pattern-v2';
import type {TradeSignal} from '@/lib/services/trade-signals';

const LEASE=90_000,TIMEOUT=30*60_000;
type Job=Omit<ChartAiView,'snapshot'|'comparison'>&{owner:string;active:boolean;snapshot:ChartAiSnapshot;companionSnapshot?:ChartAiSnapshot;companionResult?:ChartAiView['result'];companionValidationWarnings?:string[];companionSavedPattern?:ChartPattern;companionSavedPatterns?:Record<string,ChartPattern>;scanLedgers?:{ '1d'?:ScanLedger;'1w'?:ScanLedger };periodResults?:Partial<Record<ChartAiSelection['timeframe'],ChartAiView['result']>>;companionSavedSignal?:TradeSignal;lease?:string;leaseUntil?:Date;expiresAt?:Date};
type Config=NonNullable<ReturnType<typeof codexSettings>>;
export class ChartAiError extends Error {constructor(public code:string,public status=400){super(code);}}
const snapshotInfo=(s:ChartAiSnapshot)=>({first:s.bars[0].time,last:s.bars.at(-1)!.time,count:s.bars.length,source:s.source,currency:s.currency,capturedAt:s.capturedAt});
const periodScope=(s:ChartAiSelection)=>({symbol:s.symbol,$or:[{timeframe:s.timeframe},{'companionSnapshot.timeframe':s.timeframe}]});
const viewProjection={scanLedgers:0,periodResults:0,'snapshot.v2.warmupBars':0,'snapshot.v2.knownSessions':0,'companionSnapshot.v2.warmupBars':0,'companionSnapshot.v2.knownSessions':0} as const;
const modeScope=(mode?:'historical')=>mode==='historical'?{mode:'historical' as const}:{mode:{$ne:'historical' as const}};
function projectJob(job:Job,timeframe:ChartAiSelection['timeframe']){
    const isCompanion=job.timeframe!==timeframe;
    const snapshot=isCompanion?job.companionSnapshot!:job.snapshot;
    const other=isCompanion?job.snapshot:job.companionSnapshot;
    const result=job.periodResults?.[timeframe]??(isCompanion?job.companionResult:job.result);
    const otherResult=other?job.periodResults?.[other.timeframe]??(isCompanion?job.result:job.companionResult):undefined;
    const validationWarnings=isCompanion?job.companionValidationWarnings:job.validationWarnings;
    const otherWarnings=isCompanion?job.validationWarnings:job.companionValidationWarnings;
    return {...job,timeframe,snapshot,result,isCompanion,validationWarnings,savedPattern:(isCompanion?job.companionSavedPattern:job.savedPattern)??(result?.patterns?.[0]?(isCompanion?job.companionSavedPatterns:job.savedPatterns)?.[result.patterns[0].id]:undefined),savedPatterns:isCompanion?job.companionSavedPatterns:job.savedPatterns,savedSignal:isCompanion?job.companionSavedSignal:job.savedSignal,
        comparison:other?{timeframe:other.timeframe,snapshot:snapshotInfo(other),summary:otherResult?.summary,validationWarnings:otherWarnings}:undefined};
}
export function chartAiView(job:Job,timeframe=job.timeframe):ChartAiView{
    const p=projectJob(job,timeframe);
    const {id,symbol,createdAt,finishedAt,status,result,model,error,savedPattern,savedPatterns,savedSignal,comparison,combinedSummary,validationWarnings,mode,asOf,scheduleId}=p;
    return {id,symbol,timeframe,createdAt,finishedAt,status,result,model,error,savedPattern,savedPatterns,savedSignal,comparison,combinedSummary,validationWarnings,...(mode?{mode,asOf,scheduleId}:{}),snapshot:snapshotInfo(p.snapshot)};
}
export function createChartAiJobs(db:Db){
    const jobs=db.collection<Job>('chart_ai_jobs');
    let indexes:Promise<unknown>|undefined;
    const ready=()=>indexes??=(Promise.all([jobs.createIndex({owner:1,active:1},{unique:true,partialFilterExpression:{active:true}}),jobs.createIndex({owner:1,id:1},{unique:true}),jobs.createIndex({owner:1,mode:1,status:1,finishedAt:1,id:1}),jobs.createIndex({owner:1,mode:1,scheduleId:1},{unique:true,partialFilterExpression:{mode:'scheduled',scheduleId:{$type:'string'}}}),jobs.createIndex({owner:1,mode:1,symbol:1,asOf:1},{unique:true,partialFilterExpression:{mode:'scheduled',asOf:{$type:'string'}}}),jobs.createIndex({owner:1,symbol:1,timeframe:1,createdAt:-1}),jobs.createIndex({owner:1,symbol:1,timeframe:1,status:1,createdAt:-1,id:-1}),jobs.createIndex({owner:1,symbol:1,'companionSnapshot.timeframe':1,status:1,createdAt:-1,id:-1}),jobs.createIndex({owner:1,symbol:1,mode:1,'snapshot.v2.asOf':-1}),jobs.createIndex({expiresAt:1},{expireAfterSeconds:0})]).catch(e=>{indexes=undefined;throw e;}));
    const expire=async(owner:string)=>{await jobs.updateMany({owner,active:true,status:'running',leaseUntil:{$lte:new Date()}},{$set:{status:'failed',active:false,error:'worker_interrupted'},$unset:{lease:'',leaseUntil:''}});await jobs.updateMany({owner,active:true,status:'queued',createdAt:{$lte:new Date(Date.now()-60*60_000).toISOString()}},{$set:{status:'failed',active:false,error:'queue_expired'}});};
    const preserveSucceeded=async(owner:string)=>{await jobs.updateMany({owner,status:'succeeded',expiresAt:{$exists:true}},{$unset:{expiresAt:''}});};
    return {
        jobs,ready,expire,preserveSucceeded,
        async history(owner:string,s:ChartAiSelection,before?:string,mode?:'historical'){
            await ready();await preserveSucceeded(owner);
            const base={owner,...periodScope(s),...modeScope(mode),status:'succeeded' as const};
            const anchor=before?await jobs.findOne({...base,id:before},{projection:{createdAt:1,id:1}}):null;
            if(before&&!anchor)throw new ChartAiError('job_not_found',404);
            const rows=await jobs.find({...base,...(anchor?{$and:[{$or:[{createdAt:{$lt:anchor.createdAt}},{createdAt:anchor.createdAt,id:{$lt:anchor.id}}]}]}:{})},{projection:viewProjection}).sort({createdAt:-1,id:-1}).limit(51).toArray();
            return {versions:rows.slice(0,50).map(j=>chartAiView(j,s.timeframe)),nextCursor:rows.length>50?rows[49].id:null};
        },
        async latest(owner:string,s:ChartAiSelection,mode?:'historical'){await ready();await expire(owner);const job=await jobs.findOne({owner,...periodScope(s),...modeScope(mode)},{sort:{createdAt:-1,id:-1},projection:viewProjection});return job?chartAiView(job,s.timeframe):null;},
        async start(owner:string,snapshot:ChartAiSnapshot,companionSnapshot?:ChartAiSnapshot,metadata?:ChartAiRunOptions){
            if(metadata){
                const today=nyDate(new Date()),date=metadata.asOf;
                const daily=snapshot.timeframe==='1d'?snapshot:companionSnapshot;
                if(!daily||!companionSnapshot||!z.iso.date().safeParse(date).success||!expectedSession(date)||date>today||metadata.mode==='historical'&&date===today||!symbolSchema.safeParse(snapshot.symbol).success||snapshot.currency!=='USD'||companionSnapshot.currency!=='USD'||daily.bars.at(-1)?.time!==date||[snapshot,companionSnapshot].some(s=>s.bars.some(b=>b.time>date))||metadata.mode==='scheduled'&&!z.uuid().safeParse(metadata.scheduleId).success)throw new ChartAiError('chart_invalid_date');
            }
            await ready();await expire(owner);
            const scheduled=async()=>{
                if(metadata?.mode!=='scheduled')return null;
                const sameId=await jobs.findOne({owner,mode:'scheduled',scheduleId:metadata.scheduleId});
                if(sameId&&(sameId.asOf!==metadata.asOf||sameId.symbol!==snapshot.symbol))throw new ChartAiError('schedule_mismatch',409);
                return sameId??await jobs.findOne({owner,mode:'scheduled',symbol:snapshot.symbol,asOf:metadata.asOf});
            };
            const matches=(j:Job)=>j.symbol===snapshot.symbol&&(j.timeframe===snapshot.timeframe||j.companionSnapshot?.timeframe===snapshot.timeframe)&&j.mode===metadata?.mode&&j.asOf===metadata?.asOf&&(metadata?.mode!=='scheduled'||j.scheduleId===metadata.scheduleId);
            const already=await scheduled();if(already)return chartAiView(already,snapshot.timeframe);
            const existing=await jobs.findOne({owner,active:true});if(existing){if(matches(existing))return chartAiView(existing,snapshot.timeframe);throw new ChartAiError('another_chart_running',409);}
            const job:Job={id:randomUUID(),owner,symbol:snapshot.symbol,timeframe:snapshot.timeframe,active:true,snapshot,...(companionSnapshot?{companionSnapshot}:{}),...metadata,status:'queued',createdAt:new Date().toISOString(),...(!metadata?{expiresAt:new Date(Date.now()+30*24*60*60_000)}:{})};
            try{await jobs.insertOne(job);}catch(e){
                if((e as {code?:number})?.code!==11000)throw e;
                const prior=await scheduled();if(prior)return chartAiView(prior,snapshot.timeframe);
                const concurrent=await jobs.findOne({owner,active:true,...periodScope(snapshot)});
                if(concurrent&&matches(concurrent))return chartAiView(concurrent,snapshot.timeframe);
                throw new ChartAiError('another_chart_running',409);
            }return chartAiView(job);
        },
        async read(owner:string,id:string,s:ChartAiSelection){await ready();const j=await jobs.findOne({owner,id,...periodScope(s),status:'succeeded'},{projection:{scanLedgers:0,periodResults:0}});if(!j)throw new ChartAiError('job_not_found',404);const p=projectJob(j,s.timeframe);if(!p.result)throw new ChartAiError('job_not_found',404);return p;},
        async saved(owner:string,id:string,value:{savedPattern:ChartPattern}|{savedSignal:TradeSignal},isCompanion=false,patternId?:string){
            if(patternId&&'savedPattern' in value){
                if(!/^[a-f0-9]{40}$/.test(patternId))throw new ChartAiError('no_pattern');
                const field=isCompanion?'companionSavedPatterns':'savedPatterns';
                const r=await jobs.updateOne({owner,id,status:'succeeded',mode:{$ne:'historical'},[isCompanion?'companionResult.patterns.id':'result.patterns.id']:patternId},{$set:{[field+'.'+patternId]:value.savedPattern}});if(!r.matchedCount)throw new ChartAiError('no_pattern');return;
            }
            const update=isCompanion?('savedPattern' in value?{companionSavedPattern:value.savedPattern}:{companionSavedSignal:value.savedSignal}):value;
            await jobs.updateOne({owner,id,status:'succeeded',mode:{$ne:'historical'}},{$set:update});
        }
    };
}
export function createChartAiWorker(db:Db,config:Config|null,seat=runCodexSeat,contextMarket=fetchHistory){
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
            const output=job.snapshot.v2
                ?await (async()=>{
                    if(!job.companionSnapshot?.v2)throw Error('chart_data_invalid');
                    const cohort=job.mode??'manual';
                    // Only strictly earlier as-of records from the same owner/symbol/cohort.
                    const prev=await svc.jobs.findOne({owner:job.owner,symbol:job.symbol,...(job.mode?{mode:job.mode}:{mode:{$exists:false}}),'snapshot.v2.asOf':{$lt:job.snapshot.v2!.asOf},scanLedgers:{$exists:true}},{sort:{'snapshot.v2.asOf':-1,createdAt:-1},projection:{scanLedgers:1}});
                    const a=freezeScan(job.owner,cohort,job.id,job.snapshot,prev?.scanLedgers?.[job.snapshot.timeframe]),b=freezeScan(job.owner,cohort,job.id,job.companionSnapshot,prev?.scanLedgers?.[job.companionSnapshot.timeframe]);
                    const observedAt=new Date().toISOString();a.observedAt=b.observedAt=observedAt;
                    const daily=job.snapshot.timeframe==='1d'?job.snapshot:job.companionSnapshot,weekly=job.snapshot.timeframe==='1w'?job.snapshot:job.companionSnapshot;
                    const asOf=daily.v2!.asOf,from=addDays(asOf,-600);
                    const [spy,qqq]=daily.v2!.calendarId==='US_REGULAR'?await Promise.all(['SPY','QQQ'].map(symbol=>contextMarket(symbol,from,asOf).catch(()=>undefined))):[undefined,undefined];
                    a.marketContext=b.marketContext=marketContext(daily,weekly,spy,qqq);
                    const evidence=(h:typeof spy)=>h?{retrievedAt:h.retrievedAt,closes:h.bars.filter(x=>x.date<=asOf).map(({date,close})=>({date,close}))}:undefined;
                    a.contextEvidence=b.contextEvidence={SPY:evidence(spy),QQQ:evidence(qqq)};
                    const scanLedgers={[job.snapshot.timeframe]:a,[job.companionSnapshot.timeframe]:b};
                    // The scanner denominator is durable even if Codex times out.
                    const analysis=chartV2Analysis(job.owner,cohort,job.snapshot,job.companionSnapshot,a,b,job.mode==='historical');
                    if(Buffer.byteLength(JSON.stringify(scanLedgers),'utf8')>10*1024*1024)throw Error('chart_scan_ledger_too_large');
                    const persisted=await svc.jobs.updateOne(where,{$set:{scanLedgers},$unset:{expiresAt:''}});if(!persisted.matchedCount||controller.signal.aborted)throw Error('run_interrupted');
                    const {value,model}=await seat(config,analysis.prompt,chartAiV2Response,TIMEOUT,controller.signal);
                    const decoded=analysis.decode(value);a.modelVersion=model;b.modelVersion=model;
                    return {...decoded,scanLedgers,periodResults:{[job.snapshot.timeframe]:decoded.result,[job.companionSnapshot.timeframe]:decoded.companionResult},model};
                })()
                :job.mode==='historical'
                ?await (async()=>{if(!job.companionSnapshot||!job.asOf)throw Error('chart_data_invalid');const blind=blindChartAnalysis(job.snapshot,job.companionSnapshot,job.asOf);const {value,model}=await seat(config,blind.prompt,chartAiMultiGeneratedResult,TIMEOUT,controller.signal);return {...blind.decode(value),model};})()
                :job.companionSnapshot
                ?await (async()=>{const {value,model}=await seat(config,chartAiJointPrompt(job.snapshot,job.companionSnapshot!),chartAiMultiGeneratedResult,TIMEOUT,controller.signal);return {...checkedChartAiJoint(job.snapshot,job.companionSnapshot!,value),model};})()
                :await (async()=>{const {value,model}=await seat(config,chartAiPrompt(job.snapshot),chartAiGeneratedResult,TIMEOUT,controller.signal);return {result:checkedChartAi(job.snapshot,value),model};})();
            await svc.jobs.updateOne(where,{$set:{status:'succeeded',active:false,...output,finishedAt:new Date().toISOString()},$unset:{lease:'',leaseUntil:'',expiresAt:''}});
        }catch(e){
            const code=e instanceof Error?e.message:'';
            const error=/^(codex_[a-z_]+|run_interrupted|chart_invalid_[a-z_]+|chart_scan_ledger_too_large)$/.test(code)?code:'chart_analysis_failed';
            await svc.jobs.updateOne(where,{$set:{status:'failed',active:false,error},$unset:{lease:'',leaseUntil:''}});
        }finally{clearInterval(heartbeat);signal?.removeEventListener('abort',stop);}
        return true;
    }};
}
