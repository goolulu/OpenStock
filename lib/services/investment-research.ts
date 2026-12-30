import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {emptyResearch,brief,RESEARCH_SECTIONS,chapterComplete,researchDraftSchema,type ResearchDraft,type ResearchRecord,type ResearchVersion} from '@/lib/investment-research';
import {NEWS_COLLECTION,type StockNewsArticle} from '@/lib/stock-news-core';
import {createDecisionService} from '@/lib/services/investment-decisions';
export class ResearchError extends Error{constructor(readonly code:string,readonly status=400){super(code);}}
type Row=Omit<ResearchRecord,'id'>&{_id:string;owner:string};
const dto=({_id,owner:_owner,...r}:Row):ResearchRecord=>({id:_id,...r});
export function createResearchService(db:Db,now=()=>new Date()){
 const records=db.collection<Row>('investment_research');let ready:Promise<unknown>|undefined;
 const indexes=()=>ready??=(Promise.all([records.createIndex({owner:1,symbol:1},{unique:true}),records.createIndex({owner:1,updatedAt:-1})]).catch(e=>{ready=undefined;throw e;}));
 async function read(owner:string,id:string){const r=await records.findOne({_id:id,owner});if(!r)throw new ResearchError('not_found',404);return dto(r);}
 async function version(owner:string,id:string,n:number){const row=await read(owner,id);const v=row.versions.find(x=>x.version===n);if(!v)throw new ResearchError('version_not_found',404);return {symbol:row.symbol,id:row.id,...v};}
 async function list(owner:string){
   const rows=await records.find({owner},{projection:{versions:0}}).sort({updatedAt:-1}).limit(100).toArray();
   const today=now().toISOString().slice(0,10),items=rows.map(r=>brief(dto({...r,versions:[]}),today));
   try{const docs=await db.collection<{_id:string;articles?:StockNewsArticle[]}>(NEWS_COLLECTION).find({_id:{$in:items.filter(r=>r.status==='reviewed').map(r=>r.symbol)}},{projection:{articles:1}}).toArray();
       for(const r of items){if(r.status!=='reviewed')continue;const candidate=docs.find(x=>x._id===r.symbol)?.articles?.find(a=>a.category==='earnings'&&a.publishedAt.slice(0,10)>r.asOf&&a.publishedAt.slice(0,10)<=today);if(candidate){r.status='stale';r.updateReason='新财报相关新闻 · '+candidate.publishedAt.slice(0,10);}}
   }catch{/* Cached news is optional. Review date still applies. */}
   return items;
 }
 async function create(owner:string,symbol:string,company:string,industry:string){await indexes();const found=await records.findOne({owner,symbol});if(found)return dto(found);
   if(await records.countDocuments({owner})>=100)throw new ResearchError('research_limit',409);
   const at=now().toISOString(),r:Row={_id:randomUUID(),owner,symbol,revision:1,createdAt:at,updatedAt:at,draft:emptyResearch(company,industry),reviewed:null,versions:[]};
   try{await records.insertOne(r);return dto(r);}catch(e){const existing=await records.findOne({owner,symbol});if(existing)return dto(existing);throw e;}
 }
 async function expected(owner:string,id:string,revision:number){const row=await read(owner,id);if(row.revision!==revision)throw new ResearchError('revision_conflict',409);return row;}
 async function update(owner:string,row:ResearchRecord,draft:ResearchDraft,review?:ResearchVersion){
   if(draft.asOf&&draft.asOf>now().toISOString().slice(0,10))throw new ResearchError('future_cutoff');
   const updated=await records.findOneAndUpdate({_id:row.id,owner,revision:row.revision},{$set:{draft,updatedAt:now().toISOString(),revision:row.revision+1,...(review?{reviewed:review}:{})},...(review?{$push:{versions:review}}:{})},{returnDocument:'after'});
   if(!updated)throw new ResearchError('revision_conflict',409);return dto(updated);
 }
 async function save(owner:string,id:string,revision:number,draft:ResearchDraft){
   const row=await expected(owner,id,revision),next=researchDraftSchema.parse(draft);
   const at=now().toISOString();
   // User-entered or edited sources cannot masquerade as traced AI evidence.
   for(const key of RESEARCH_SECTIONS)next.chapters[key].evidence=next.chapters[key].evidence.map(e=>{if(row.draft.chapters[key].evidence.some(old=>JSON.stringify(old)===JSON.stringify(e)))return e;const {raw:_raw,...manual}=e;return {...manual,origin:'manual',retrievedAt:at};});
   // Coverage receipts are server-owned; a manual request cannot fabricate them.
   delete next.riskCoverage;
   if(row.draft.riskCoverage&&next.asOf===row.draft.asOf){
       next.riskCoverage=row.draft.riskCoverage;
       if(JSON.stringify(next.chapters)!==JSON.stringify(row.draft.chapters)||next.summary!==row.draft.summary)next.riskCoverage={...row.draft.riskCoverage,status:'partial',recall:{...row.draft.riskCoverage.recall,status:'partial',reason:'手工修改后的研究草稿；覆盖与原文访问回执仅属于先前AI报告，不能证明编辑后的结论。'}};
   }
   return JSON.stringify(row.draft)===JSON.stringify(next)?row:update(owner,row,next);
 }
 async function apply(owner:string,id:string,revision:number,draft:ResearchDraft){const row=await expected(owner,id,revision);return update(owner,row,researchDraftSchema.parse(draft));}
 async function review(owner:string,id:string,revision:number){
   const row=await expected(owner,id,revision);if(row.versions.length>=40)throw new ResearchError('version_limit',409);
   if(!row.draft.asOf||!RESEARCH_SECTIONS.some(k=>chapterComplete(row.draft.chapters[k])))throw new ResearchError('research_incomplete',409);
   if(row.reviewed&&JSON.stringify(row.reviewed.draft)===JSON.stringify(row.draft))return row;
   const v:ResearchVersion={version:(row.reviewed?.version??0)+1,at:now().toISOString(),draft:row.draft};return update(owner,row,row.draft,v);
 }
 async function link(owner:string,id:string,n:number,copyThesis:boolean){
   const v=await version(owner,id,n),svc=createDecisionService(db),decision=await svc.create(owner,v.symbol);
   const sourceIds=RESEARCH_SECTIONS.flatMap(k=>v.draft.chapters[k].evidence.map(e=>k+':'+e.id));
   const candidate=(v.draft.summary||RESEARCH_SECTIONS.map(k=>v.draft.chapters[k].summary).filter(Boolean).join('；')).slice(0,2000);
   const researchRef={id,version:n,asOf:v.draft.asOf,evidenceIds:sourceIds};
   const draft={...decision.draft,researchRef,...(copyThesis?{thesis:candidate}:{}),...(!decision.draft.title&&v.draft.company?{title:v.draft.company}:{}),...(!decision.draft.industry&&v.draft.industry?{industry:v.draft.industry}:{})};
   return svc.save(owner,decision.id,decision.revision,draft);
 }
 return {read,version,list,create,expected,save,apply,review,link};
}
