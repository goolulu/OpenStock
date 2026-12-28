import 'server-only';
import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {connectToDatabase} from '@/database/mongoose';
import {toFmpSymbol} from '@/lib/fmp';
import type {DecisionRecord} from '@/lib/investment-decision';
import {NEWS_COLLECTION,type StockNewsArticle} from '@/lib/stock-news-core';
import {DecisionError} from './investment-decisions';
import {codexSettings,runDecisionCommittee} from './decision-codex';
import {COMMITTEE_DEADLINE_MS,type CommitteeInput,type CommitteeView,type Evidence} from '@/lib/decision-committee';
import {createResearchService} from './investment-research';
import {RESEARCH_SECTIONS} from '@/lib/investment-research';
import {collectDecisionDraftContext} from './decision-draft-context';
import {committeeDTO as DTO,createCommitteeWorker,type CommitteeRow as Row,type CommitteeLease as Lease} from './decision-committee-worker';
const clean=(t:unknown,n:number)=>typeof t==='string'?t.slice(0,n):'';
export function createCommitteeService(db:Db,config:Parameters<typeof runDecisionCommittee>[0]|null=codexSettings(),runner=runDecisionCommittee,now=()=>new Date(),contextReader=collectDecisionDraftContext){
    const jobs=db.collection<Row>('investment_committee_runs'),leases=db.collection<Lease>('investment_committee_leases');
    async function evidence(row:DecisionRecord,rowOwner:string):Promise<CommitteeInput>{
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
        let researchContext='';
        if(d.researchRef){
            try{const pinned=await createResearchService(db).version(rowOwner,d.researchRef.id,d.researchRef.version);
                if(pinned.symbol===row.symbol&&pinned.draft.asOf===d.researchRef.asOf&&pinned.draft.asOf<=asOf.slice(0,10)){
                    researchContext='\nReviewed research v'+pinned.version+' (user-reviewed hypotheses, not independently verified facts): '+pinned.draft.summary.slice(0,1800);
                    for(const key of RESEARCH_SECTIONS)for(const e of pinned.draft.chapters[key].evidence.slice(0,2)){
                        const sourceDate=e.publishedOn||(e.origin==='mcp'?e.retrievedAt.slice(0,10):'');
                        if(!sourceDate||sourceDate>asOf.slice(0,10)||!d.researchRef.evidenceIds.includes(key+':'+e.id))continue;
                        sources.push({id:'RS'+(sources.length+1),label:'Pinned Research v'+pinned.version+' · '+key+' · '+e.title+(e.origin==='mcp'?' (provider retrieval date)':''),date:sourceDate,detail:e.origin==='manual'?'User-supplied source, not independently verified: '+e.finding:e.origin==='mcp'?(e.raw??e.finding).slice(0,1800):e.finding,url:e.url||undefined});
                    }
                }
            }catch{researchContext='\nPinned research unavailable; do not invent its content.';}
        }
        // User-authored thesis and assumptions are explicitly hypotheses, not verified external facts.
        return {symbol:row.symbol,revision:row.revision,asOf,thesis:d.thesis,invalidation:d.invalidation,assumptions:JSON.stringify(d.assumptions.map(a=>({label:a.label,original:a.original,latest:a.latest,unit:a.unit,source:a.source,observedOn:a.observedOn,operator:a.operator,threshold:a.threshold}))).slice(0,7000)+researchContext,valuation:JSON.stringify(d.valuation).slice(0,4000),evidence:sources};
    }
    async function view(owner:string,id:string):Promise<CommitteeView>{
        const at=now();await jobs.updateMany({owner,decisionId:id,status:'running',deadline:{$lt:at}},[{$set:{status:'failed',failedStage:'$stage',stage:'failed',error:'run_interrupted',finishedAt:at.toISOString()}}]);
        const rows=await jobs.find({owner,decisionId:id}).sort({createdAt:-1}).limit(10).toArray();
        return {enabled:config?.owner===owner,runs:rows.map(DTO)};
    }
    async function start(owner:string,row:DecisionRecord,generateDraft=false){
        if(!config||config.owner!==owner)throw new DecisionError('committee_not_configured',409);
        if(await jobs.countDocuments({owner,decisionId:row.id})>=100)throw new DecisionError('committee_history_limit',409);
        if(generateDraft&&!row.draft.thesis.trim())throw new DecisionError('thesis_required',400,'Enter and save the core investment thesis first.');
        const input=await evidence(row,owner);
        if(config.activeResearch===true)input.researchEnabled=true;
        if(generateDraft){
            const ctx=await contextReader(db,owner,row,now());input.draftContext=ctx;
            if(ctx.market)input.evidence.push({id:'M1',label:ctx.market.source+' daily OHLC',date:ctx.market.date,detail:'Latest observed daily bar (may be unfinished) close '+ctx.market.price+' '+ctx.market.currency+'; '+ctx.market.bars.length+' daily bars in snapshot.'});
            for(const [i,f] of ctx.financials.entries())input.evidence.push({id:'F'+(i+1),label:'FMP fiscal financial statement',date:f.date,detail:JSON.stringify(f)});
            for(const [i,e] of ctx.forecasts.entries())input.evidence.push({id:'EF'+(i+1),label:'FMP annual EPS consensus · '+e.periodEnd,date:input.asOf.slice(0,10),detail:'Analyst consensus '+e.consensus+' per share; not actual earnings.'});
            if(ctx.holding)input.evidence.push({id:'P1',label:'IBKR Flex same-date reported equity holding',date:ctx.holding.date,detail:JSON.stringify(ctx.holding)});
        }
        const at=now(),jobId=randomUUID(),deadline=new Date(at.getTime()+COMMITTEE_DEADLINE_MS);
        await worker.recover();
        try{await leases.updateOne({_id:'codex'},{$setOnInsert:{jobId:null,until:new Date(0)}},{upsert:true});}catch(e){if(!(e&&typeof e==='object'&&'code'in e&&e.code===11000))throw e;}
        const lock=await leases.findOneAndUpdate({_id:'codex',until:{$lte:at}},{$set:{jobId,until:deadline,reservedAt:at}},{returnDocument:'after'});
        if(!lock)throw new DecisionError('committee_busy',409,'A committee is already running. Check its status before starting another.');
        const job:Row={_id:jobId,owner,decisionId:row.id,revision:row.revision,createdAt:at.toISOString(),deadline,status:'running',stage:'queued',workerVersion:1,attempt:1,partial:{},input};
        try{await jobs.insertOne(job);}catch(e){await leases.updateOne({_id:'codex',jobId,until:deadline},{$set:{jobId:null,until:new Date(0)}});throw e;}
        return DTO(job);
    }
    const worker=createCommitteeWorker(db,config,runner,now);
    async function retry(owner:string,row:DecisionRecord,jobId:string){
        if(!config||config.owner!==owner)throw new DecisionError('committee_not_configured',409);
        const original=await jobs.findOne({_id:jobId,owner,decisionId:row.id,status:'failed',revision:row.revision});
        if(!original)throw new DecisionError('committee_retry_unavailable',409,'Retry requires a failed run of the current saved revision.');
        if((original.attempt??1)>=3)throw new DecisionError('committee_retry_limit',409);
        const at=now(),deadline=new Date(at.getTime()+COMMITTEE_DEADLINE_MS);
        await worker.recover();
        try{await leases.updateOne({_id:'codex'},{$setOnInsert:{jobId:null,until:new Date(0)}},{upsert:true});}catch(e){if(!(e&&typeof e==='object'&&'code'in e&&e.code===11000))throw e;}
        const lock=await leases.findOneAndUpdate({_id:'codex',until:{$lte:at}},{$set:{jobId,until:deadline,reservedAt:at}},{returnDocument:'after'});
        if(!lock)throw new DecisionError('committee_busy',409);
        try{
            const retried=await jobs.findOneAndUpdate({_id:jobId,owner,status:'failed',revision:row.revision},{$set:{status:'running',stage:'queued',deadline,workerVersion:1,attempt:(original.attempt??1)+1,partial:original.partial??{}},$unset:{error:'',failedStage:'',finishedAt:'',heartbeatAt:'',workerToken:'',workerLeaseUntil:''}},{returnDocument:'after'});
            if(!retried)throw new DecisionError('committee_retry_unavailable',409);return DTO(retried);
        }catch(e){await leases.updateOne({_id:'codex',jobId,until:deadline},{$set:{jobId:null,until:new Date(0)}});throw e;}
    }
    return {view,start,retry,run:worker.run,runNext:worker.runNext};
}
export async function getCommitteeService(){const db=(await connectToDatabase()).connection.db;if(!db)throw new DecisionError('storage_unavailable',503);return createCommitteeService(db);}
