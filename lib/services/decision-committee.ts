import 'server-only';
import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {connectToDatabase} from '@/database/mongoose';
import {toFmpSymbol} from '@/lib/fmp';
import type {DecisionRecord} from '@/lib/investment-decision';
import {NEWS_COLLECTION,type StockNewsArticle} from '@/lib/stock-news-core';
import {DecisionError} from './investment-decisions';
import {codexSettings,runDecisionCommittee} from './decision-codex';
import {type CommitteeInput,type CommitteeView,type Evidence} from '@/lib/decision-committee';
import {createResearchService} from './investment-research';
import {RESEARCH_SECTIONS} from '@/lib/investment-research';
import {collectDecisionDraftContext} from './decision-draft-context';
import {committeeDTO as DTO,createCommitteeWorker,activeStatuses,committeeConcurrency,type CommitteeRow as Row} from './decision-committee-worker';
const clean=(t:unknown,n:number)=>typeof t==='string'?t.slice(0,n):'';
export function createCommitteeService(db:Db,config:Parameters<typeof runDecisionCommittee>[0]|null=codexSettings(),runner=runDecisionCommittee,now=()=>new Date(),contextReader=collectDecisionDraftContext){
    const jobs=db.collection<Row>('investment_committee_runs');
    const concurrency=committeeConcurrency();
    const worker=createCommitteeWorker(db,config,runner,now,concurrency);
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
        const enabled=config?.owner===owner;
        if(enabled)await worker.ready();
        const [rows,active]=await Promise.all([
            jobs.find({owner,decisionId:id}).sort({createdAt:-1,_id:-1}).limit(10).toArray(),
            jobs.find({owner,status:{$in:[...activeStatuses]}}).sort({enqueuedAt:1,_id:1}).toArray()
        ]);
        let position=0;const positions=new Map<string,number>();
        const queue=active.map(row=>({id:row._id,decisionId:row.decisionId,symbol:row.input.symbol,revision:row.revision,status:row.status,stage:row.stage,enqueuedAt:row.enqueuedAt?.toISOString()??row.createdAt,asOf:row.input.asOf,startedAt:row.startedAt,waitingReason:row.waitingReason,nextAttemptAt:row.notBefore?.toISOString(),...(row.status==='queued'?{position:++position}:{})}));
        for(const item of queue)if(item.position)positions.set(item.id,item.position);
        // Active runs must remain visible even when many older versions exist.
        const combined=[...active.filter(r=>r.decisionId===id),...rows.filter(r=>!active.some(x=>x._id===r._id))];
        return {enabled,runs:combined.map(r=>({...DTO(r),queuePosition:positions.get(r._id)})),queue,concurrency};
    }
    const activeFilter=(owner:string,row:DecisionRecord)=>({owner,decisionId:row.id,revision:row.revision,status:{$in:[...activeStatuses]}});
    async function insert(job:Row,row:DecisionRecord){
        try{await jobs.insertOne(job);return DTO(job);}
        catch(e){
            if(!(e&&typeof e==='object'&&'code'in e&&e.code===11000))throw e;
            const existing=await jobs.findOne(activeFilter(job.owner,row))??(job.rootRunId?await jobs.findOne({owner:job.owner,rootRunId:job.rootRunId,attempt:job.attempt}):null);
            if(!existing)throw e;return {...DTO(existing),deduplicated:true};
        }
    }
    async function start(owner:string,row:DecisionRecord,generateDraft=false){
        if(!config||config.owner!==owner)throw new DecisionError('committee_not_configured',409);
        await worker.ready();
        const existing=await jobs.findOne(activeFilter(owner,row));if(existing)return {...DTO(existing),deduplicated:true};
        const last=await jobs.find({owner,decisionId:row.id,revision:row.revision}).sort({createdAt:-1,attempt:-1,_id:-1}).limit(1).next();
        if(last?.status==='cancelled'&&last.notBefore&&last.notBefore>now())throw new DecisionError('committee_retry_not_before',409,'Provider cooldown until '+last.notBefore.toISOString()+'.');
        if(last?.status==='failed'&&last.retryNotBefore&&now().getTime()<Date.parse(last.retryNotBefore)&&!last.unknownDispatch)throw new DecisionError('committee_retry_not_before',409,'Provider requested a longer cooldown until '+last.retryNotBefore+'.');
        if(last?.status==='failed'&&last.unknownDispatch)throw new DecisionError('committee_unknown_dispatch',409,'Use explicit retry after the previous remote turn’s deadline; its completion is unknown.');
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
        const at=now(),jobId=randomUUID();
        const job:Row={_id:jobId,owner,decisionId:row.id,revision:row.revision,createdAt:at.toISOString(),enqueuedAt:at,status:'queued',stage:'queued',workerVersion:2,rootRunId:jobId,attempt:1,partial:{},input};
        return insert(job,row);
    }
    async function cancel(owner:string,decisionId:string,jobId:string){
        if(!config||config.owner!==owner)throw new DecisionError('committee_not_configured',409);
        await worker.ready();
        const cancelled=await jobs.findOneAndUpdate({_id:jobId,owner,decisionId,status:'queued',workerVersion:2},{$set:{status:'cancelled',stage:'cancelled',error:'user_cancelled',finishedAt:now().toISOString()}},{returnDocument:'after'});
        if(!cancelled)throw new DecisionError('committee_cancel_unavailable',409,'Only queued jobs can be cancelled.');
        return DTO(cancelled);
    }
    async function retry(owner:string,row:DecisionRecord,jobId:string,acknowledgeUnknown=false){
        if(!config||config.owner!==owner)throw new DecisionError('committee_not_configured',409);
        await worker.ready();
        let original=await jobs.findOne({_id:jobId,owner,decisionId:row.id,revision:row.revision,$or:[{status:'failed'},{status:'cancelled',retryOf:{$type:'string'},error:{$in:['user_cancelled','queue_expired']}}]});
        if(!original)throw new DecisionError('committee_retry_unavailable',409,'Retry requires a failed run or a cancelled retry of the current saved revision.');
        if((original.attempt??1)>=3)throw new DecisionError('committee_retry_limit',409);
        if(original.unknownDispatch&&(!acknowledgeUnknown||(original.retryNotBefore&&now().getTime()<Date.parse(original.retryNotBefore))))throw new DecisionError('committee_unknown_dispatch',409,'A previous remote turn may still be running. Wait until the original deadline, then explicitly acknowledge the uncertainty before retrying.');
        if(original.retryNotBefore&&now().getTime()<Date.parse(original.retryNotBefore))throw new DecisionError('committee_retry_not_before',409,'Provider requested a cooldown until '+original.retryNotBefore+'.');
        if(original.notBefore&&original.notBefore>now())throw new DecisionError('committee_retry_not_before',409,'Provider cooldown until '+original.notBefore.toISOString()+'.');
        const rootRunId=original.rootRunId??original._id;
        let attempt=(original.attempt??1)+1;
        // A cancelled retry is immutable history, not a permanent idempotency tombstone.
        // Advance from its checkpoints; a live/failed/completed successor is returned unchanged.
        for(;attempt<=3;attempt++){
            const prior=await jobs.findOne({owner,rootRunId,attempt});
            if(!prior)break;
            if(prior.status!=='cancelled'||prior.error==='superseded')return {...DTO(prior),deduplicated:true};
            if(prior.notBefore&&prior.notBefore>now())throw new DecisionError('committee_retry_not_before',409,'Provider cooldown until '+prior.notBefore.toISOString()+'.');
            original=prior;
        }
        if(attempt>3)throw new DecisionError('committee_retry_limit',409);
        const existing=await jobs.findOne(activeFilter(owner,row));if(existing)return {...DTO(existing),deduplicated:true};
        const at=now();
        const job:Row={_id:randomUUID(),owner,decisionId:row.id,revision:row.revision,createdAt:at.toISOString(),enqueuedAt:at,status:'queued',stage:'queued',workerVersion:2,rootRunId,retryOf:original._id,attempt,partial:original.partial??{},input:original.input};
        return insert(job,row);
    }
    return {view,start,retry,cancel,run:worker.run,runNext:worker.runNext};

}
export async function getCommitteeService(){const db=(await connectToDatabase()).connection.db;if(!db)throw new DecisionError('storage_unavailable',503);return createCommitteeService(db);}
