import 'server-only';
import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {connectToDatabase} from '@/database/mongoose';
import {toFmpSymbol} from '@/lib/fmp';
import type {DecisionRecord} from '@/lib/investment-decision';
import {NEWS_COLLECTION,type StockNewsArticle} from '@/lib/stock-news-core';
import {DecisionError} from './investment-decisions';
import {codexSettings,runDecisionCommittee} from './decision-codex';
import {COMMITTEE_DEADLINE_MS,type CommitteeInput,type CommitteeRun,type CommitteeView,type Evidence} from '@/lib/decision-committee';
type Row=Omit<CommitteeRun,'id'>&{_id:string;owner:string;deadline:Date};
type Lease={_id:string;jobId:string|null;until:Date};
const DTO=({_id,owner:_owner,deadline:_deadline,...r}:Row):CommitteeRun=>({id:_id,...r});
const clean=(t:unknown,n:number)=>typeof t==='string'?t.slice(0,n):'';
export function createCommitteeService(db:Db,config=codexSettings(),runner=runDecisionCommittee,now=()=>new Date()){
    const jobs=db.collection<Row>('investment_committee_runs'),leases=db.collection<Lease>('investment_committee_leases');
    async function evidence(row:DecisionRecord):Promise<CommitteeInput>{
        const d=row.draft,ticker=toFmpSymbol(row.symbol),sources:Evidence[]=[];
        const [news,eps]=ticker?await Promise.all([
            db.collection<{_id:string;articles?:StockNewsArticle[]}> (NEWS_COLLECTION).findOne({_id:row.symbol},{projection:{articles:1}}),
            db.collection('analyst_eps_observations').aggregate<{_id:string;consensus:number;observedOn:string}>([{$match:{ticker,period:'annual'}},{$sort:{observedOn:-1}},{$group:{_id:'$periodEnd',consensus:{$first:'$consensus'},observedOn:{$first:'$observedOn'}}},{$sort:{_id:1}},{$limit:12}]).toArray()
        ]):[null,[]];
        const asOf=now().toISOString();
        for(const a of (news?.articles??[]).filter(a=>Date.parse(a.publishedAt)<=Date.parse(asOf)&&Date.parse(a.publishedAt)>=Date.parse(asOf)-90*86400000).slice(0,12)){
            sources.push({id:'N'+(sources.length+1),label:clean(a.publisher,100)+' · '+clean(a.title,300),date:a.publishedAt,detail:clean(a.summary,400)||'Headline only; original article not verified.',url:clean(a.url,800)});
        }
        for(const e of eps.filter(x=>Number.isFinite(x.consensus)&&x.observedOn<=asOf.slice(0,10)))sources.push({id:'E'+(sources.length+1),label:'FMP annual EPS consensus · '+e._id,date:e.observedOn,detail:'Analyst consensus '+e.consensus+' per share; not company guidance or actual earnings.'});
        // User-authored thesis and assumptions are explicitly hypotheses, not verified external facts.
        return {symbol:row.symbol,revision:row.revision,asOf,thesis:d.thesis,invalidation:d.invalidation,assumptions:JSON.stringify(d.assumptions.map(a=>({label:a.label,original:a.original,latest:a.latest,unit:a.unit,source:a.source,observedOn:a.observedOn,operator:a.operator,threshold:a.threshold}))).slice(0,7000),valuation:JSON.stringify(d.valuation).slice(0,4000),evidence:sources};
    }
    async function view(owner:string,id:string):Promise<CommitteeView>{
        const at=now();await jobs.updateMany({owner,decisionId:id,status:'running',deadline:{$lt:at}},[{$set:{status:'failed',failedStage:'$stage',stage:'failed',error:'run_interrupted',finishedAt:at.toISOString()}}]);
        const rows=await jobs.find({owner,decisionId:id}).sort({createdAt:-1}).limit(10).toArray();
        return {enabled:config?.owner===owner,runs:rows.map(DTO)};
    }
    async function start(owner:string,row:DecisionRecord){
        if(!config||config.owner!==owner)throw new DecisionError('committee_not_configured',409);
        if(await jobs.countDocuments({owner,decisionId:row.id})>=100)throw new DecisionError('committee_history_limit',409);
        const input=await evidence(row);const at=now(),jobId=randomUUID(),deadline=new Date(at.getTime()+COMMITTEE_DEADLINE_MS);
        try{await leases.updateOne({_id:'codex'},{$setOnInsert:{jobId:null,until:new Date(0)}},{upsert:true});}catch(e){if(!(e&&typeof e==='object'&&'code'in e&&e.code===11000))throw e;}
        const lock=await leases.findOneAndUpdate({_id:'codex',until:{$lte:at}},{$set:{jobId,until:deadline}},{returnDocument:'after'});
        if(!lock)throw new DecisionError('committee_busy',409,'A committee is already running. Check its status before starting another.');
        const job:Row={_id:jobId,owner,decisionId:row.id,revision:row.revision,createdAt:at.toISOString(),deadline,status:'running',stage:'queued',input};
        try{await jobs.insertOne(job);}catch(e){await leases.updateOne({_id:'codex',jobId},{$set:{jobId:null,until:new Date(0)}});throw e;}
        return DTO(job);
    }
    async function run(owner:string,job:CommitteeRun){
        if(!config||config.owner!==owner)return;
        const filter={_id:job.id,owner,status:'running' as const};
        const lock=await leases.findOne({_id:'codex',jobId:job.id,until:{$gt:now()}});
        if(!lock)return;
        const claimed=await jobs.updateOne({...filter,stage:'queued',deadline:{$gt:now()}},{$set:{stage:'preparing'}});
        if(!claimed.matchedCount)return;
        let currentStage='preparing';
        const stage=async(step:string)=>{const r=await jobs.updateOne({...filter,deadline:{$gt:now()}},{$set:{stage:step}});if(!r.matchedCount)throw Error('run_interrupted');currentStage=step;};
        try{
            const result=await runner(config,job.input,stage);
            await jobs.updateOne(filter,{$set:{status:'complete',stage:'complete',result,finishedAt:now().toISOString()}});
        }catch(e){
            const error=e instanceof Error&&/^(codex_[a-z_]+|invalid_citations|run_interrupted)$/.test(e.message)?e.message:'research_failed';
            await jobs.updateOne(filter,{$set:{status:'failed',stage:'failed',failedStage:currentStage,error,finishedAt:now().toISOString()}});
        }finally{await leases.updateOne({_id:'codex',jobId:job.id},{$set:{jobId:null,until:new Date(0)}});}
    }
    return {view,start,run};
}
export async function getCommitteeService(){const db=(await connectToDatabase()).connection.db;if(!db)throw new DecisionError('storage_unavailable',503);return createCommitteeService(db);}
