import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {connectToDatabase} from '@/database/mongoose';
import {createFlexService} from '@/lib/ibkr-flex-core';
import type {DecisionRecord} from '@/lib/investment-decision';
import {approvalChoice,canPlan,emptyReviewMemo,reviewCandidates,reviewMetrics,reviewPosition,validReviewFills,type ReviewApproval,type ReviewFill,type ReviewGroup,type ReviewMemo,type ReviewOverview} from '@/lib/trade-review';

type GroupRow=Omit<ReviewGroup,'id'>&{_id:string;owner:string;accountId:string};
type DecisionRow=Omit<DecisionRecord,'id'>&{_id:string;owner:string;deletedSymbol?:string};
export class ReviewError extends Error{constructor(public code:string,public status=400){super(code);}}
const dto=(r:GroupRow):ReviewGroup=>({id:r._id,revision:r.revision,title:r.title,createdAt:r.createdAt,updatedAt:r.updatedAt,fillKeys:r.fillKeys,fills:r.fills,approval:r.approval,mode:r.mode,retrospectiveReason:r.retrospectiveReason,memo:r.memo,memoAt:r.memoAt,closedConfirmed:r.closedConfirmed,currency:r.currency,history:r.history});
export function createReviewService(db:Db, getSnapshot=(owner:string)=>createFlexService(db).snapshot(owner), now=()=>new Date()){
 const groups=db.collection<GroupRow>('trade_reviews'),decisions=db.collection<DecisionRow>('investment_decisions');
 async function ready(){await Promise.all([groups.createIndex({owner:1,accountId:1,fillKeys:1},{unique:true}),groups.createIndex({owner:1,accountId:1,updatedAt:-1})]);}
 async function source(owner:string){
   const configs=db.collection<{_id:string;accountId?:string}>('ibkr_flex_configs');
   const account=await configs.findOne({_id:owner},{projection:{accountId:1}});
   const accountId=account?.accountId??null;
   const snapshot=await getSnapshot(owner);
   const latest=await configs.findOne({_id:owner},{projection:{accountId:1}});
   if((latest?.accountId??null)!==accountId)throw new ReviewError('account_changed',409);
   return {accountId,snapshot,fills:validReviewFills(snapshot.trades)};
 }
 async function approvals(owner:string):Promise<ReviewApproval[]>{
   const rows=await decisions.find({owner},{projection:{symbol:1,deletedSymbol:1,history:1}}).limit(250).toArray();
   return rows.flatMap(r=>(r.history??[]).flatMap(e=>e.kind==='approved'&&e.snapshot?[{decisionId:r._id,symbol:r.deletedSymbol??r.symbol,revision:e.revision,at:e.at,draft:e.snapshot}]:[]));
 }
 async function owned(owner:string,id:string,accountId:string|null){
   if(!accountId)throw new ReviewError('not_found',404);
   const row=await groups.findOne({_id:id,owner,accountId});if(!row)throw new ReviewError('not_found',404);return row;
 }
 const desired=(keys:string[],fills:ReviewFill[])=>{
   if(new Set(keys).size!==keys.length)throw new ReviewError('duplicate_execution');
   const map=new Map(fills.map(f=>[f.key,f]));
   const selected=keys.map(k=>map.get(k));
   if(selected.some(f=>!f))throw new ReviewError('execution_unavailable',409);
   const result=selected as ReviewFill[];
   if(new Set(result.map(f=>f.appSymbol||f.underlying||f.symbol)).size!==1)throw new ReviewError('one_underlying_per_review');
   return result.sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||a.key.localeCompare(b.key));
 };
 function verifyClosed(fills:ReviewFill[],close:boolean){if(close&&!reviewPosition(fills).flat)throw new ReviewError('group_not_flat',409);}
 const checkRevision=(r:GroupRow,n:number)=>{if(r.revision!==n)throw new ReviewError('revision_conflict',409);if(r.history.length>=120)throw new ReviewError('history_limit',409);};
 async function persist(match:{_id:string;owner:string;accountId:string;revision:number},patch:Partial<GroupRow>,event:GroupRow['history'][number]){
   try{const out=await groups.findOneAndUpdate(match,{$set:patch,$inc:{revision:1},$push:{history:event}},{returnDocument:'after'});if(!out)throw new ReviewError('revision_conflict',409);return dto(out);}
   catch(e){if((e as {code?:number}).code===11000)throw new ReviewError('execution_already_linked',409);throw e;}
 }
 return {
   async list(owner:string,aiEnabled=false,offset=0):Promise<ReviewOverview>{
     const {accountId,snapshot,fills}=await source(owner);
     const [rows,plans]=await Promise.all([accountId?groups.find({owner,accountId}).sort({updatedAt:-1}).limit(250).toArray():[],approvals(owner)]);
     const all=rows.map(dto),candidates=reviewCandidates(fills,all,plans);
     return {groups:all.map(({history:_h,fills:_f,approval,...r})=>({...r,approval:approval?approvalChoice(approval):null,metrics:reviewMetrics({...r,approval,fills:_f,history:_h},fills)})),candidates:candidates.slice(offset,offset+100),coverage:snapshot.coverage,currency:snapshot.currency,truncated:snapshot.tradesTruncated,count:candidates.length,aiEnabled};
   },
   // Future read-only integration: authorized callers must obtain owner from their
   // own session/scope verification, never from user-supplied tool arguments.
   async listReviewed(owner:string){
     const {accountId,snapshot,fills}=await source(owner);
     const rows=accountId?await groups.find({owner,accountId}).sort({updatedAt:-1}).limit(250).toArray():[];
     return {currency:snapshot.currency,coverage:snapshot.coverage,groups:rows.map(r=>{const g=dto(r);return {id:g.id,title:g.title,mode:g.mode,revision:g.revision,updatedAt:g.updatedAt,confirmed:g.memo.confirmed,metrics:reviewMetrics(g,fills)};})};
   },
   async read(owner:string,id:string){
     const {accountId,snapshot,fills}=await source(owner);const row=dto(await owned(owner,id,accountId));
     return {group:row,metrics:reviewMetrics(row,fills),coverage:snapshot.coverage};
   },
   async create(owner:string,input:{title:string;keys:string[];approval:{decisionId:string;revision:number}|null;retrospectiveReason:string;closedConfirmed:boolean}){
     await ready();const {accountId,snapshot,fills}=await source(owner);if(!accountId)throw new ReviewError('no_flex_account',409);
     if(await groups.countDocuments({owner,accountId})>=250)throw new ReviewError('review_limit',409);
     const selected=desired(input.keys,fills);verifyClosed(selected,input.closedConfirmed);
     const approval=input.approval?(await approvals(owner)).find(a=>a.decisionId===input.approval!.decisionId&&a.revision===input.approval!.revision):null;
     if(input.approval&&(!approval||!canPlan(approval,selected)))throw new ReviewError('pretrade_approval_not_verified',409);
     if(!approval&&!input.retrospectiveReason.trim())throw new ReviewError('retrospective_reason_required');
     const at=now().toISOString(),memo=emptyReviewMemo(),row:GroupRow={_id:randomUUID(),owner,accountId,title:input.title,createdAt:at,updatedAt:at,revision:1,fillKeys:selected.map(f=>f.key),fills:selected,mode:approval?'planned':'unplanned',approval:approval??null,retrospectiveReason:approval?'':input.retrospectiveReason,memo,memoAt:null,closedConfirmed:input.closedConfirmed,currency:snapshot.currency,history:[{at,kind:'created',fillKeys:selected.map(f=>f.key),closedConfirmed:input.closedConfirmed,reason:input.retrospectiveReason}]};
     if(!approval)memo.tags=['No pre-trade plan'];
     try{await groups.insertOne(row);}catch(e){if((e as {code?:number}).code===11000)throw new ReviewError('execution_already_linked',409);throw e;}
     return dto(row);
   },
   async save(owner:string,id:string,revision:number,memo:ReviewMemo,closedConfirmed:boolean){
     const {accountId,fills}=await source(owner),r=await owned(owner,id,accountId);checkRevision(r,revision);
     if(closedConfirmed){verifyClosed(r.fills,true);if(reviewMetrics(dto(r),fills).status==='needs-verification')throw new ReviewError('execution_unavailable',409);}
     if(memo.assessment!=='insufficient'&&!memo.evidence.trim())throw new ReviewError('evidence_required');
     if(r.mode==='unplanned')memo={...memo,discipline:'unknown',disciplineEvidence:''};
     if(memo.discipline!=='unknown'&&!memo.disciplineEvidence.trim())throw new ReviewError('discipline_evidence_required');
     const at=now().toISOString();
     return persist({_id:id,owner,accountId:r.accountId,revision},{memo,memoAt:at,updatedAt:at,closedConfirmed},{at,kind:'memo',memo,closedConfirmed});
   },
   async link(owner:string,id:string,revision:number,keys:string[],closedConfirmed:boolean){
     await ready();const {accountId,fills}=await source(owner),r=await owned(owner,id,accountId);checkRevision(r,revision);
     const selected=desired(keys,fills);verifyClosed(selected,closedConfirmed);
     if(r.approval&&!canPlan(r.approval,selected))throw new ReviewError('pretrade_approval_not_verified',409);
     const at=now().toISOString(),memo={...r.memo,confirmed:false,discipline:'unknown' as const,disciplineEvidence:'',assessment:'insufficient' as const,evidence:''};
     return persist({_id:id,owner,accountId:r.accountId,revision},{fillKeys:selected.map(f=>f.key),fills:selected,updatedAt:at,closedConfirmed,memo},{at,kind:'links',fillKeys:selected.map(f=>f.key),closedConfirmed});
   },
   async remove(owner:string,id:string,revision:number){
     const {accountId}=await source(owner),r=await owned(owner,id,accountId);if(r.revision!==revision)throw new ReviewError('revision_conflict',409);
     const result=await groups.deleteOne({_id:id,owner,accountId:r.accountId,revision});if(!result.deletedCount)throw new ReviewError('revision_conflict',409);
     return {ok:true};
   },
 };
}
export async function getReviewService(){const db=(await connectToDatabase()).connection.db;if(!db)throw new ReviewError('storage_unavailable',503);return createReviewService(db);}
