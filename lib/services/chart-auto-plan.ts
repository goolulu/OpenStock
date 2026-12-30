import {randomUUID} from 'node:crypto';
import type {Db,WithId} from 'mongodb';
import {nyDate} from '@/lib/backtest';
import {autoSymbol,dispatchSession,emptyAutoPlan,previousSession,type AutoPlan,type AutoPlanInput,type AutoBatch,type AutoRun,type AutoList} from '@/lib/chart-auto-plan';
import {createChartAiJobs} from './chart-ai-jobs';
import {fetchConfirmedChart} from './chart-auto-market';
import type {ChartAiSnapshot,ChartAiView} from '@/lib/chart-ai';
export class AutoPlanError extends Error{constructor(readonly code:string,readonly status=400){super(code);}}
type PlanRow=AutoPlan&{_id:string};
type BatchRow=AutoBatch&{owner:string};
type RunRow=AutoRun&{owner:string;lease?:string;leaseUntil?:Date};
type ChartRow={owner:string;id:string;symbol:string;mode?:string;asOf?:string;scheduleId?:string;status:ChartAiView['status'];finishedAt?:string;error?:string;active:boolean};
type FetchMarket=typeof fetchConfirmedChart;
type Start=(owner:string,snapshot:ChartAiSnapshot,companion:ChartAiSnapshot,options:{mode:'scheduled';asOf:string;scheduleId:string})=>Promise<ChartAiView>;
const duplicate=(e:unknown)=>(e as {code?:number})?.code===11000;
const viewPlan=({_id:_o,...p}:PlanRow)=>p;
const viewRun=({_id:_id,owner:_o,lease:_l,leaseUntil:_u,...r}:WithId<RunRow>)=>r;
const viewBatch=({_id:_id,owner:_o,...b}:WithId<BatchRow>)=>b;
const safeCode=(e:unknown)=>e instanceof Error&&/^(another_chart_running|session_closed|awaiting_close_print|awaiting_daily_bar|daily_bar_mismatch|missing_daily_history|chart_data_invalid|market_provider_unavailable|unsupported_or_missing_us_equity|missing_adjusted_prices|invalid_daily_history|incomplete_daily_bar:\d{4}-\d{2}-\d{2})$/.test(e.message)?e.message:'analysis_dispatch_failed';
export function createAutoPlanService(db:Db,now=()=>new Date(),fetchMarket:FetchMarket=fetchConfirmedChart,start:Start=createChartAiJobs(db).start){
    const plans=db.collection<PlanRow>('chart_auto_plans'),batches=db.collection<BatchRow>('chart_auto_batches'),runs=db.collection<RunRow>('chart_auto_runs'),jobs=db.collection<ChartRow>('chart_ai_jobs');
    let indexing:Promise<unknown>|undefined;
    const ready=()=>indexing??=Promise.all([batches.createIndex({owner:1,session:1},{unique:true}),runs.createIndex({owner:1,session:1,symbol:1},{unique:true}),runs.createIndex({owner:1,id:1},{unique:true}),runs.createIndex({owner:1,status:1,nextAttemptAt:1}),runs.createIndex({owner:1,session:-1,createdAt:-1,id:-1})]).catch(e=>{indexing=undefined;throw e;});
    const iso=()=>now().toISOString();
    const plan=async(owner:string):Promise<AutoPlan>=>{const row=await plans.findOne({_id:owner});return row?viewPlan(row):structuredClone(emptyAutoPlan);};
    async function configure(owner:string,input:AutoPlanInput){
        await ready();const previous=await plan(owner);
        if(previous.revision!==input.revision)throw new AutoPlanError('revision_conflict',409);
        const at=iso(),next:AutoPlan={...input,revision:input.revision+1,updatedAt:at,enabledAt:input.enabled?previous.enabled?previous.enabledAt??at:at:null};
        try{
            const result=await plans.updateOne({_id:owner,revision:previous.revision},{$set:next},{upsert:previous.revision===0});
            if(!result.matchedCount&&!result.upsertedCount)throw new AutoPlanError('revision_conflict',409);
        }catch(e){if(duplicate(e))throw new AutoPlanError('revision_conflict',409);throw e;}
        // Reconcile on worker to preserve already accepted chart jobs even if bookkeeping writes were interrupted.
        return next;
    }
    async function universe(owner:string,p:AutoPlan,session:string){
        const symbols=new Set<string>(),warnings:string[]=[];let holdingsDate:string|undefined;
        const put=(raw:unknown)=>{const s=autoSymbol(raw);if(s)symbols.add(s);else if(typeof raw==='string'&&raw.length<=32)warnings.push('unsupported_symbol:'+raw);};
        if(p.sources.includes('explicit'))p.symbols.forEach(put);
        if(p.sources.includes('watchlist')){
            const rows=await db.collection<{userId:string;symbol:string}>('watchlists').find({userId:owner},{projection:{symbol:1}}).toArray();
            rows.forEach(r=>put(r.symbol));
        }
        if(p.sources.includes('holdings')){
            const cfg=await db.collection<{_id:string;accountId?:string}>('ibkr_flex_configs').findOne({_id:owner},{projection:{accountId:1}});
            const row=cfg?.accountId?await db.collection<{owner:string;accountId:string;date:string;positions:{appSymbol?:string|null;quantity?:number;asset?:string;currency?:string}[]}>('ibkr_flex_daily').find({owner,accountId:cfg.accountId,date:{$lte:session},positions:{$exists:true}},{projection:{date:1,positions:1}}).sort({date:-1}).limit(1).next():null;
            holdingsDate=row?.date;
            if(!row)warnings.push('holdings_missing');
            else if(row.date<previousSession(session))warnings.push('holdings_stale:'+row.date);
            else for(const p of row.positions??[])if(Number.isFinite(p.quantity)&&p.quantity!==0&&p.currency==='USD'&&['STK','ETF','OPT'].includes(String(p.asset).toUpperCase())&&p.appSymbol)put(p.appSymbol);
        }
        return {symbols:[...symbols].sort(),warnings:[...new Set(warnings)],...(holdingsDate?{holdingsDate}:{})};
    }
    async function seed(owner:string,p:AutoPlan,session:string){
        let batch:BatchRow|null=await batches.findOne({owner,session});
        if(!batch){
            const data=await universe(owner,p,session);
            if(dispatchSession(now())!==session)return;
            const newest=await plan(owner);if(!newest.enabled||newest.revision!==p.revision)return;
            const row={owner,session,revision:p.revision,createdAt:iso(),...data};
            try{await batches.insertOne(row);batch=row;}catch(e){if(!duplicate(e))throw e;batch=await batches.findOne({owner,session});}
        }
        if(!batch||batch.seededAt)return;
        const at=iso();
        if(batch.symbols.length)await runs.bulkWrite(batch.symbols.map(symbol=>({updateOne:{filter:{owner,session,symbol},update:{$setOnInsert:{id:randomUUID(),owner,session,symbol,status:'waiting' as const,createdAt:at,updatedAt:at,attempts:0,nextAttemptAt:at}},upsert:true}})),{ordered:false}).catch(e=>{if(!duplicate(e))throw e;});
        await batches.updateOne({owner,session},{$set:{seededAt:at}});
    }
    async function reconcile(owner:string){
        const outstanding=await runs.find({owner,status:{$in:['dispatching','submitted','running']}}).toArray();
        for(const r of outstanding){
            // A chart insertion may have succeeded just before a dispatcher interruption.
            const j=await jobs.findOne({owner,mode:'scheduled',scheduleId:r.id,symbol:r.symbol,asOf:r.session},{projection:{id:1,status:1,finishedAt:1,error:1}});
            if(j){
                const status:AutoRun['status']=j.status==='queued'?'submitted':j.status;
                if(r.status===status&&r.jobId===j.id&&r.lastError===j.error&&r.finishedAt===j.finishedAt)continue;
                await runs.updateOne({owner,id:r.id,status:r.status},{$set:{status,jobId:j.id,updatedAt:iso(),...(j.finishedAt?{finishedAt:j.finishedAt}:status==='failed'?{finishedAt:iso()}:{}),...(j.error?{lastError:j.error}:{})},$unset:{lease:'',leaseUntil:'',nextAttemptAt:'',...(!j.error?{lastError:''}:{})}});
            }else if(r.status==='dispatching'&&(!r.leaseUntil||r.leaseUntil<=now())){
                await runs.updateOne({owner,id:r.id,status:'dispatching',lease:r.lease},{$set:{status:'waiting',updatedAt:iso(),nextAttemptAt:iso(),lastError:'dispatcher_interrupted'},$unset:{lease:'',leaseUntil:''}});
            }
        }
    }
    async function skip(owner:string,session:string|null,enabled:boolean){
        const at=iso(),filter=enabled&&session?{session:{$ne:session}}:{};
        await runs.updateMany({owner,status:'waiting',...filter},{$set:{status:'skipped',updatedAt:at,lastError:enabled?'dispatch_window_closed':'plan_paused',finishedAt:at},$unset:{nextAttemptAt:''}});
        await batches.updateMany({owner,closedAt:{$exists:false},...filter},{$set:{closedAt:at}});
    }
    async function list(owner:string,before?:string):Promise<AutoList>{
        await ready();const anchor=before?await runs.findOne({owner,id:before},{projection:{session:1,createdAt:1,id:1}}):null;
        if(before&&!anchor)throw new AutoPlanError('not_found',404);
        const [p,b,r]=await Promise.all([plan(owner),batches.find({owner}).sort({session:-1}).limit(10).toArray(),runs.find({owner,...(anchor?{$or:[{session:{$lt:anchor.session}},{session:anchor.session,createdAt:{$lt:anchor.createdAt}},{session:anchor.session,createdAt:anchor.createdAt,id:{$lt:anchor.id}}]}:{})}).sort({session:-1,createdAt:-1,id:-1}).limit(101).toArray()]);
        return {enabled:true,plan:p,batches:b.map(viewBatch),runs:r.slice(0,100).map(viewRun),nextCursor:r.length>100?r[99].id:null};
    }
    async function runNext(owner:string,signal?:AbortSignal){
        if(signal?.aborted)return false;
        await ready();await reconcile(owner);
        const p=await plan(owner),session=dispatchSession(now());
        await skip(owner,session,p.enabled);
        if(!session||!p.enabled||!p.enabledAt||nyDate(new Date(p.enabledAt))>session)return false;
        await seed(owner,p,session);
        if(signal?.aborted||await jobs.findOne({owner,active:true},{projection:{id:1}}))return false;
        const lease=randomUUID(),row=await runs.findOneAndUpdate({owner,session,status:'waiting',nextAttemptAt:{$lte:iso()}},{$set:{status:'dispatching',lease,leaseUntil:new Date(now().getTime()+90_000),updatedAt:iso()},$inc:{attempts:1}},{sort:{nextAttemptAt:1,symbol:1},returnDocument:'after'});
        if(!row)return false;
        const where={owner,id:row.id,lease,status:'dispatching' as const};
        try{
            const data=await fetchMarket(row.symbol,session,now());
            const refreshed=await plan(owner);
            if(signal?.aborted||!refreshed.enabled||dispatchSession(now())!==session)throw Error('session_closed');
            // start() enforces owner-wide active lock and scheduleId idempotency across workers.
            const j=await start(owner,data.daily,data.weekly,{mode:'scheduled',asOf:session,scheduleId:row.id});
            const status:AutoRun['status']=j.status==='queued'?'submitted':j.status;
            await runs.updateOne(where,{$set:{status,jobId:j.id,updatedAt:iso(),...(j.finishedAt?{finishedAt:j.finishedAt}:status==='failed'?{finishedAt:iso()}:{}),...(j.error?{lastError:j.error}:{})},$unset:{lease:'',leaseUntil:'',nextAttemptAt:'',...(!j.error?{lastError:''}:{})}});
        }catch(e){
            const code=safeCode(e),at=iso(),expired=dispatchSession(now())!==session;
            // If insertion result was ambiguous, let reconciliation discover it before a retry.
            const j=await jobs.findOne({owner,mode:'scheduled',scheduleId:row.id,asOf:session,symbol:row.symbol});
            if(j){await reconcile(owner);}
            else if(code==='unsupported_or_missing_us_equity')await runs.updateOne(where,{$set:{status:'failed',lastError:code,updatedAt:at,finishedAt:at},$unset:{lease:'',leaseUntil:'',nextAttemptAt:''}});
            else if(expired||code==='session_closed'&&!signal?.aborted)await runs.updateOne(where,{$set:{status:'skipped',lastError:code,updatedAt:at,finishedAt:at},$unset:{lease:'',leaseUntil:'',nextAttemptAt:''}});
            else {
                const retry=code==='another_chart_running'?15_000:Math.min(15*60_000,60_000*2**Math.min(4,row.attempts));
                await runs.updateOne(where,{$set:{status:'waiting',lastError:code,updatedAt:at,nextAttemptAt:new Date(now().getTime()+retry).toISOString()},$unset:{lease:'',leaseUntil:''}});
            }
        }
        return true;
    }
    return {configure,list,runNext};
}
export function createAutoPlanWorker(db:Db,config:{owner:string}|null){
    const service=createAutoPlanService(db);
    return {runNext:(signal?:AbortSignal)=>config?service.runNext(config.owner,signal):Promise.resolve(false)};
}
