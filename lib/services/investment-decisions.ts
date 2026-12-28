import { randomUUID } from 'node:crypto';
import type { Db } from 'mongodb';
import { toFmpSymbol } from '@/lib/fmp';
import { connectToDatabase } from '@/database/mongoose';
import { MAX_DECISIONS,MAX_DECISION_VERSIONS,emptyDecision,approvalIssues,revisionPending,activeApproval,decisionZones,type DecisionDraft,type DecisionRecord,type DecisionSummary,type DecisionEvent,type DecisionJournalEvent,type DecisionList,type DecisionEpsObservation,type DeletedDecision } from '@/lib/investment-decision';

import {decisionApprovals,eligibleExecution,type DecisionExecution,type ExecutionLeg} from '@/lib/decision-executions';

type Row=Omit<DecisionRecord,'id'>&{_id:string;owner:string;deletedAt?:string;deletedSymbol?:string};
const MAX_STORED_DECISIONS=250;
const live={deletedAt:{$exists:false}} as const;
const trashDto=(r:Row):DeletedDecision=>({id:r._id,symbol:r.deletedSymbol!,revision:r.revision,deletedAt:r.deletedAt!,title:r.draft.title,approvedRevision:r.approved?.revision??null});
type Settings={_id:string;riskLimit:number|null};
export class DecisionError extends Error {constructor(readonly code:string,readonly status:number=400,message=code){super(message);}}
const dto=({owner:_owner,_id,deletedAt:_deletedAt,deletedSymbol:_deletedSymbol,...rest}:Row):DecisionRecord=>({id:_id,...rest});
// Overview does not transfer full research prose or history snapshots.
const compact=(d:DecisionDraft):DecisionDraft=>({...d,thesis:'',invalidation:'',catalysts:'',notes:'',sources:[],evidenceRef:'',valuation:{...d.valuation,rationale:'',scenarios:d.valuation.scenarios.map(v=>({...v,basis:''}))},plan:{...d.plan,exitRule:'',entries:d.plan.entries.map(e=>({...e,condition:''}))}});
const summary=({owner:_owner,_id,history:_history,executionLinks:_links,deletedAt:_deletedAt,deletedSymbol:_deletedSymbol,...rest}:Row):DecisionSummary=>({...rest,id:_id,pendingRevision:revisionPending({id:_id,...rest}),draft:compact(rest.draft),approved:rest.approved?{...rest.approved,draft:compact(rest.approved.draft)}:null});
export function createDecisionService(db:Db,now=()=>new Date()){
    const collection=db.collection<Row>('investment_decisions'),settings=db.collection<Settings>('investment_decision_settings');
    async function indexes(){await Promise.all([collection.createIndex({owner:1,symbol:1},{unique:true}),collection.createIndex({owner:1,updatedAt:-1})]);}
    async function read(owner:string,id:string){const row=await collection.findOne({_id:id,owner,...live});if(!row)throw new DecisionError('not_found',404);return dto(row);}
    async function list(owner:string):Promise<DecisionList>{
        const [rows,limit,journal,trashed]=await Promise.all([
            collection.find({owner,...live},{projection:{history:0,executionLinks:0}}).sort({updatedAt:-1}).limit(MAX_DECISIONS).toArray(),
            settings.findOne({_id:owner}),
            collection.aggregate<DecisionJournalEvent>([{$match:{owner,...live}},{$unwind:'$history'},{$sort:{'history.at':-1,'history.revision':-1}},{$limit:60},{$project:{_id:0,id:'$_id',symbol:1,revision:'$history.revision',kind:'$history.kind',at:'$history.at',text:'$history.text'}}]).toArray(),
            collection.find({owner,deletedAt:{$exists:true}},{projection:{_id:1,deletedSymbol:1,deletedAt:1,revision:1,'draft.title':1,'approved.revision':1}}).sort({deletedAt:-1}).limit(MAX_STORED_DECISIONS).toArray(),
        ]);
        const decisions=rows.map(summary);
        const needed=decisions.flatMap(r=>(r.approved?.draft??r.draft).assumptions.flatMap(a=>{const ticker=toFmpSymbol(r.symbol);return ticker&&a.epsPeriodEnd?[{symbol:r.symbol,ticker,periodEnd:a.epsPeriodEnd}]:[];}));
        const epsObservations:Record<string,DecisionEpsObservation>={};
        if(needed.length){try{
            const samples=await db.collection('analyst_eps_observations').aggregate<{_id:{ticker:string;periodEnd:string};consensus:number;observedOn:string}>([
                {$match:{period:'annual',ticker:{$in:[...new Set(needed.map(n=>n.ticker))]},periodEnd:{$in:[...new Set(needed.map(n=>n.periodEnd))]}}},
                {$sort:{observedOn:-1}},{$group:{_id:{ticker:'$ticker',periodEnd:'$periodEnd'},consensus:{$first:'$consensus'},observedOn:{$first:'$observedOn'}}}
            ]).toArray();
            for(const n of needed){const found=samples.find(s=>s._id.ticker===n.ticker&&s._id.periodEnd===n.periodEnd);if(found&&Number.isFinite(found.consensus))epsObservations[n.symbol+'|'+n.periodEnd]={consensus:found.consensus,observedOn:found.observedOn};}
        }catch{/* Optional shared EPS cache must not prevent access to private decisions. */}}
        return {decisions,riskLimit:limit?.riskLimit??null,journal,epsObservations,trash:trashed.map(trashDto)};
    }
    async function create(owner:string,symbol:string){
        await indexes();
        const existing=await collection.findOne({owner,symbol});if(existing)return dto(existing);
        if(await collection.countDocuments({owner,...live})>=MAX_DECISIONS)throw new DecisionError('limit_exceeded',409);
        if(await collection.countDocuments({owner})>=MAX_STORED_DECISIONS)throw new DecisionError('storage_limit',409,'Decision storage limit reached. Restore a trashed decision instead.');
        const at=now().toISOString(),draft=emptyDecision();
        const row:Row={_id:randomUUID(),owner,symbol,revision:1,createdAt:at,updatedAt:at,draft,approved:null,history:[{revision:1,at,kind:'created',text:'Decision created',snapshot:draft}]};
        try{await collection.insertOne(row);return dto(row);}catch(error){const duplicate=await collection.findOne({owner,symbol});if(duplicate)return dto(duplicate);throw error;}
    }
    async function expected(owner:string,id:string,revision:number){
        const row=await read(owner,id);if(row.revision!==revision)throw new DecisionError('revision_conflict',409);return row;
    }
    async function append(owner:string,row:DecisionRecord,kind:DecisionEvent['kind'],text:string,patch:Partial<Pick<Row,'draft'|'approved'|'published'|'executionLinks'>>={},snapshot?:DecisionDraft){
        if(row.history.length>=MAX_DECISION_VERSIONS)throw new DecisionError('history_limit',409);
        const at=now().toISOString(),revision=row.revision+1;
        const event:DecisionEvent={revision,at,kind,text,...(snapshot?{snapshot}:{})};
        const saved=await collection.findOneAndUpdate({_id:row.id,owner,revision:row.revision,...live},{$set:{...patch,updatedAt:at,revision},$push:{history:event}},{returnDocument:'after'});
        if(!saved)throw new DecisionError('revision_conflict',409);return dto(saved);
    }
    async function save(owner:string,id:string,revision:number,draft:DecisionDraft){
        const row=await expected(owner,id,revision);
        if(draft.researchRef){
            const ref=draft.researchRef;
            const linked=await db.collection<{_id:string;owner:string;symbol:string;versions:{version:number;draft:{asOf:string;chapters:Record<string,{evidence:{id:string}[]}>}}[]}>('investment_research').findOne({_id:ref.id,owner,symbol:row.symbol,'versions.version':ref.version},{projection:{versions:{$elemMatch:{version:ref.version}}}});
            const v=linked?.versions[0];
            const ids=v?Object.entries(v.draft.chapters).flatMap(([key,chapter])=>chapter.evidence.map(e=>key+':'+e.id)):[];
            if(!v||v.draft.asOf!==ref.asOf||JSON.stringify([...ids].sort())!==JSON.stringify([...ref.evidenceIds].sort()))throw new DecisionError('research_reference_invalid',409);
        }
        if(JSON.stringify(draft)===JSON.stringify(row.draft))return row;
        return append(owner,row,'saved','Draft revised',{draft},draft);
    }
    async function approve(owner:string,id:string,revision:number){
        const row=await expected(owner,id,revision);
        if(!revisionPending(row))return row;
        const missing=approvalIssues(row.draft);
        if(missing.length)throw new DecisionError('approval_incomplete',400,'Required: '+missing.join(', '));
        return append(owner,row,'approved','Decision version approved',{approved:{revision:row.revision+1,at:now().toISOString(),draft:row.draft}},row.draft);
    }
    async function note(owner:string,id:string,revision:number,text:string){return append(owner,await expected(owner,id,revision),'note',text);}
    async function setRiskLimit(owner:string,riskLimit:number|null){await settings.updateOne({_id:owner},{$set:{riskLimit}},{upsert:true});return {riskLimit};}
    async function published(owner:string,row:DecisionRecord,signalId:string){if(!row.approved)throw new DecisionError('approval_required',409);return append(owner,row,'chart_published','Published approved plan v'+row.approved.revision+' to stock chart',{published:{approvalRevision:row.approved.revision,signalId}});}
    async function alerted(owner:string,row:DecisionRecord,level:string){return append(owner,row,'alert_created','Created price alert for approved plan: '+level);}
    async function linkExecution(owner:string,row:DecisionRecord,approvalRevision:number,execution:DecisionExecution|undefined,leg:ExecutionLeg,acknowledgeTiming=false){
        const approval=decisionApprovals(row).find(a=>a.revision===approvalRevision);
        if(!execution||execution.symbol!==row.symbol||!eligibleExecution(approval,execution,leg))throw new DecisionError('execution_not_eligible',400);
        const timing=execution.date===approval!.at.slice(0,10)?'same-day-unverified':'after-approval-date';
        if(timing==='same-day-unverified'&&!acknowledgeTiming)throw new DecisionError('execution_timing_unverified',400,'Confirm this is the intended same-day fill; broker timezone cannot establish order.');
        const links=row.executionLinks??[];
        if(links.some(l=>l.execution.key===execution.key))throw new DecisionError('execution_already_linked',409);
        if(links.length>=100)throw new DecisionError('execution_link_limit',409);
        return append(owner,row,'execution_linked','Linked '+execution.side+' '+execution.quantity+' @ '+execution.price+' to v'+approvalRevision+' '+leg,{executionLinks:[...links,{execution,approvalRevision,leg,timing,linkedAt:now().toISOString()}]});
    }
    async function unlinkExecution(owner:string,row:DecisionRecord,key:string){
        const links=row.executionLinks??[],link=links.find(l=>l.execution.key===key);if(!link)return row;
        return append(owner,row,'execution_unlinked','Unlinked '+link.execution.side+' '+link.execution.quantity+' from v'+link.approvalRevision,{executionLinks:links.filter(l=>l.execution.key!==key)});
    }
    async function remove(owner:string,id:string,revision:number){
        const row=await expected(owner,id,revision),at=now().toISOString(),nextRevision=row.revision+1;
        // Use an impossible normalized ticker for the archived storage row. This frees the existing
        // unique owner+symbol slot without dropping an index or deleting historical data.
        const event:DecisionEvent={revision:nextRevision,at,kind:'deleted',text:'Moved decision to Trash'};
        const update={$set:{symbol:'__trash__:'+row.id,deletedSymbol:row.symbol,deletedAt:at,updatedAt:at,revision:nextRevision},...(row.history.length<MAX_DECISION_VERSIONS?{$push:{history:event}}:{})};
        const saved=await collection.findOneAndUpdate({_id:id,owner,revision,...live},update,{returnDocument:'after'});
        if(!saved)throw new DecisionError('revision_conflict',409);return trashDto(saved);
    }
    async function restore(owner:string,id:string,revision:number){
        const row=await collection.findOne({_id:id,owner,deletedAt:{$exists:true}});
        if(!row||!row.deletedSymbol)throw new DecisionError('not_found',404);
        if(row.revision!==revision)throw new DecisionError('revision_conflict',409);
        if(await collection.findOne({owner,symbol:row.deletedSymbol,...live},{projection:{_id:1}}))throw new DecisionError('restore_symbol_conflict',409,'An active decision already exists for this symbol. Delete it before restoring this version.');
        if(await collection.countDocuments({owner,...live})>=MAX_DECISIONS)throw new DecisionError('limit_exceeded',409);
        const at=now().toISOString(),nextRevision=row.revision+1;
        const event:DecisionEvent={revision:nextRevision,at,kind:'restored',text:'Restored decision from Trash'};
        const update={$set:{symbol:row.deletedSymbol,updatedAt:at,revision:nextRevision},$unset:{deletedSymbol:'' as const,deletedAt:'' as const},...(row.history.length<MAX_DECISION_VERSIONS?{$push:{history:event}}:{})};
        try{
            const saved=await collection.findOneAndUpdate({_id:id,owner,revision,deletedAt:{$exists:true}},update,{returnDocument:'after'});
            if(!saved)throw new DecisionError('revision_conflict',409);return dto(saved);
        }catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code===11000)throw new DecisionError('restore_symbol_conflict',409,'An active decision already exists for this symbol. Delete it before restoring this version.');throw error;}
    }
    return {create,list,read,expected,save,approve,note,setRiskLimit,published,alerted,linkExecution,unlinkExecution,remove,restore};
}
export async function getDecisionService(){const db=(await connectToDatabase()).connection.db;if(!db)throw new DecisionError('storage_unavailable',503);return createDecisionService(db);}
export function getApprovedPlan(row:DecisionRecord){
    if(revisionPending(row)||!activeApproval(row))throw new DecisionError('approval_required',409);
    const plan=row.approved!.draft,zones=decisionZones(plan);
    if(plan.instrument!=='equity'||plan.currency!=='USD'||!zones.length)throw new DecisionError('plan_unavailable',400);
    if(row.history.length>=MAX_DECISION_VERSIONS)throw new DecisionError('history_limit',409);
    return {plan,zones,approval:row.approved!};
}
