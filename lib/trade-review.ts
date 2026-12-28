import {z} from 'zod';
import type {FlexTrade,PortfolioSnapshot} from './ibkr-flex-core';
import type {ReviewOptionAnalysis} from './review-option-analysis';
import type {ReviewMarketContext,ReviewResearch,ReviewCutoff} from './review-research';
import type {DecisionApproval,DecisionDraft} from './investment-decision';

export const reviewTags=['No pre-trade plan','Chased price','Position size','Exit rule deviation','Thesis evidence gap','Timing','Overtrading','Risk not defined','Good discipline','Other'] as const;
const note=z.string().trim().max(3000),tag=z.enum(reviewTags);
export const reviewMemoSchema=z.strictObject({reason:note,assessment:z.enum(['insufficient','supported','unsupported']),evidence:note,discipline:z.enum(['unknown','compliant','deviation']),disciplineEvidence:note,lessons:note,nextRule:note,tags:z.array(tag).max(reviewTags.length),confirmed:z.boolean()});
export type ReviewMemo=z.infer<typeof reviewMemoSchema>;
export const emptyReviewMemo=():ReviewMemo=>({reason:'',assessment:'insufficient',evidence:'',discipline:'unknown',disciplineEvidence:'',lessons:'',nextRule:'',tags:[],confirmed:false});
export type ReviewFill=Pick<FlexTrade,'key'|'date'|'time'|'conid'|'symbol'|'underlying'|'appSymbol'|'asset'|'currency'|'fx'|'multiplier'|'side'|'quantity'|'price'|'openClose'|'realizedBase'|'commission'|'commissionCurrency'>;
export type ReviewApproval=DecisionApproval&{decisionId:string;symbol:string};
export type ApprovalChoice=Pick<ReviewApproval,'decisionId'|'revision'|'at'|'symbol'>&{title:string};
export type ReviewGroup={id:string;revision:number;title:string;createdAt:string;updatedAt:string;fillKeys:string[];fills:ReviewFill[];approval:ReviewApproval|null;mode:'planned'|'unplanned';retrospectiveReason:string;memo:ReviewMemo;memoAt:string|null;closedConfirmed:boolean;currency:string|null;history:{at:string;kind:string;memo?:ReviewMemo;closedConfirmed?:boolean;fillKeys?:string[];reason?:string}[]};
export type ReviewCandidate={fill:ReviewFill;potentialApprovals:ApprovalChoice[];classification:'candidate'|'approval-possible'};
export const reviewMutationSchema=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('create'),title:z.string().trim().min(1).max(160),keys:z.array(z.string().min(1).max(300)).min(1).max(100),approval:z.strictObject({decisionId:z.uuid(),revision:z.number().int().positive()}).nullable(),retrospectiveReason:note,closedConfirmed:z.boolean()}),
 z.strictObject({action:z.literal('save'),id:z.uuid(),revision:z.number().int().positive(),memo:reviewMemoSchema,closedConfirmed:z.boolean()}),
 z.strictObject({action:z.literal('link'),id:z.uuid(),revision:z.number().int().positive(),keys:z.array(z.string().min(1).max(300)).min(1).max(100),closedConfirmed:z.boolean()}),
 z.strictObject({action:z.literal('remove'),id:z.uuid(),revision:z.number().int().positive()}),
 z.strictObject({action:z.literal('ai'),id:z.uuid(),revision:z.number().int().positive()}),
]);
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
const money=(x:number)=>Math.round((x+Number.EPSILON)*100)/100;
const symbol=(f:ReviewFill)=>f.appSymbol||f.underlying||f.symbol;
export function validReviewFills(trades:FlexTrade[]):ReviewFill[]{
 const actual=trades.filter(t=>t.source==='activity'&&t.key&&!!(t.execID||t.tradeID));
 const duplicates=new Set<string>(),seen=new Set<string>();
 for(const t of actual){if(seen.has(t.key))duplicates.add(t.key);seen.add(t.key);}
 const corrected=new Set(actual.flatMap(t=>t.origTradeID&&t.origTradeID!=='0'?[t.origTradeID]:[]));
 // Exclude replaced/cancelled/correction entries conservatively, including unresolved corrections.
 return actual.filter(t=>!duplicates.has(t.key)&&!t.tradeStatus&&(!t.origTradeID||t.origTradeID==='0')&&!corrected.has(t.tradeID)&&t.conid&&finite(t.quantity)&&t.quantity>0&&finite(t.price)&&t.price>=0).map(t=>({key:t.key,date:t.date,time:t.time,conid:t.conid,symbol:t.symbol,underlying:t.underlying,appSymbol:t.appSymbol,asset:t.asset,currency:t.currency,fx:t.fx,multiplier:t.multiplier,side:t.side,quantity:t.quantity,price:t.price,openClose:t.openClose,realizedBase:t.realizedBase,commission:t.commission,commissionCurrency:t.commissionCurrency}));
}
// Flex often omits timezone. Use an explicit UTC offset only when supplied; otherwise
// establish the earliest possible UTC timestamp for the local date (UTC+14). Do NOT guess same-day sequencing.
export function earliestExecutionTime(f:ReviewFill){
 const iso=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
 if(iso.test(f.time)&&Number.isFinite(Date.parse(f.time)))return Date.parse(f.time);
 return Date.parse(f.date+'T00:00:00Z')-14*3600000;
}
export function canPlan(a:ReviewApproval,fills:ReviewFill[]){
 return fills.length>0&&fills.every(f=>symbol(f)===a.symbol&&f.currency===a.draft.currency&&Date.parse(a.at)<earliestExecutionTime(f))&&fills.some(f=>f.openClose==='open')&&a.draft.plan.status!=='cancelled'&&!['abandoned','exited'].includes(a.draft.stage);
}
export function approvalChoice(a:ReviewApproval):ApprovalChoice{return {decisionId:a.decisionId,revision:a.revision,at:a.at,symbol:a.symbol,title:a.draft.title||a.symbol};}
export function possibleApprovals(f:ReviewFill,approvals:ReviewApproval[]){return approvals.filter(a=>symbol(f)===a.symbol&&a.draft.currency===f.currency&&Date.parse(a.at)<earliestExecutionTime(f)&&a.draft.plan.status!=='cancelled'&&!['abandoned','exited'].includes(a.draft.stage)).map(approvalChoice);}
export function reviewCandidates(fills:ReviewFill[],groups:ReviewGroup[],approvals:ReviewApproval[]):ReviewCandidate[]{
 const linked=new Set(groups.flatMap(g=>g.fillKeys));
 return fills.filter(f=>!linked.has(f.key)).sort((a,b)=>b.date.localeCompare(a.date)||b.time.localeCompare(a.time)).map(fill=>{const potentialApprovals=possibleApprovals(fill,approvals);return {fill,potentialApprovals,classification:potentialApprovals.length?'approval-possible':'candidate'};});
}
export function reviewPosition(fills:ReviewFill[]){
 const balances=new Map<string,number>();let valid=true;
 const sorted=[...fills].sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time));
 for(const f of sorted){const before=balances.get(f.conid)??0,delta=f.quantity*(f.side==='BUY'?1:-1),after=before+delta;
   if(f.openClose==='open'&&before!==0&&Math.sign(before)!==Math.sign(delta))valid=false;
   else if(f.openClose==='close'&&(before===0||Math.sign(before)===Math.sign(delta)||Math.abs(delta)>Math.abs(before)+1e-8))valid=false;
   else if(f.openClose!=='open'&&f.openClose!=='close')valid=false;
   balances.set(f.conid,Math.abs(after)<1e-8?0:after);
 }
 return {verified:valid&&fills.length>0,flat:valid&&fills.length>0&&[...balances.values()].every(n=>n===0),remaining:[...balances.entries()].filter(([,n])=>n!==0).map(([conid,quantity])=>({conid,quantity}))};
}
export function reviewMetrics(g:ReviewGroup,current:ReviewFill[]){
 const byKey=new Map(current.map(f=>[f.key,f])),matches=g.fills.every(f=>JSON.stringify(byKey.get(f.key))===JSON.stringify(f));
 const position=reviewPosition(g.fills),closed=g.closedConfirmed&&position.flat&&matches;
 const closing=g.fills.filter(f=>f.openClose==='close'),basePnl=matches&&position.verified&&closing.every(f=>finite(f.realizedBase))?money(closing.reduce((n,f)=>n+f.realizedBase!,0)):null;
 const fee=g.fills.every(f=>finite(f.commission)&&(f.commissionCurrency===g.currency||f.commissionCurrency===f.currency&&finite(f.fx)))?money(g.fills.reduce((n,f)=>n+f.commission!*(f.commissionCurrency===g.currency?1:f.fx!),0)):null;
 const draft=g.approval?.draft,entry=g.fills.filter(f=>f.openClose==='open'),oneEntry=draft?.plan.entries.length===1?draft.plan.entries[0]:null;
 // Only single-instrument long equity plans with an explicit quantity and stop are mechanically comparable.
 const comparable=!!(g.approval&&matches&&draft?.instrument==='equity'&&oneEntry&&draft.currency===g.currency&&draft.plan.stop!==null&&oneEntry.high!==null&&oneEntry.quantity&&g.fills.every(f=>['STK','ETF'].includes(f.asset)&&f.conid===g.fills[0].conid&&f.currency===draft.currency)&&entry.length&&entry.every(f=>f.side==='BUY'));
 const plannedRisk=comparable?money((oneEntry!.high!-draft!.plan.stop!)*oneEntry!.quantity!):null;
 const actualQty=entry.reduce((n,f)=>n+f.quantity,0),avg=actualQty?entry.reduce((n,f)=>n+f.price*f.quantity,0)/actualQty:null;
 const entryPriceDeviation=comparable&&avg!==null?money((avg-oneEntry!.high!)*actualQty):null;
 const entryWithin=comparable?entry.every(f=>f.price>=oneEntry!.low!&&f.price<=oneEntry!.high!):null;
 const qtyWithin=comparable?actualQty<=oneEntry!.quantity!:null;
 const r=closed&&basePnl!==null&&plannedRisk!==null&&plannedRisk>0?basePnl/plannedRisk:null;
 // No automatic discipline verdict from slippage or profits; confirmed assessments need evidence.
 const exitQuantity=closing.reduce((n,f)=>n+f.quantity,0),exitAvg=exitQuantity?closing.reduce((n,f)=>n+f.price*f.quantity,0)/exitQuantity:null;
 // A transparent stop-reference scenario, not causal attribution. Only compare an exact
 // complete single-lot group; broker FIFO may differ, so disclose the net-vs-price residual.
 const attribution=closed&&comparable&&plannedRisk!==null&&avg!==null&&exitAvg!==null&&basePnl!==null&&actualQty===oneEntry!.quantity&&exitQuantity===actualQty?{
   referenceStop:-plannedRisk,entryDifference:money((oneEntry!.high!-avg)*actualQty),exitDifference:money((exitAvg-draft!.plan.stop!)*actualQty),
   residual:money(basePnl-(exitAvg-avg)*actualQty),reportedCommission:fee,
 }:null;
 const discipline=g.mode==='planned'&&matches&&g.memo.confirmed&&g.memo.disciplineEvidence&&g.memo.discipline!=='unknown'?g.memo.discipline:'unknown';
 return {status:!matches?'needs-verification':closed?'closed':position.verified?'in-progress':'needs-verification',position,realizedPnl:basePnl,commission:matches?fee:null,r,plannedRisk,entryPriceDeviation,entryWithin,qtyWithin,entryAverage:avg,entryQuantity:actualQty,attribution,discipline,closedAt:closed?g.fills.map(f=>f.date).sort().at(-1)??null:null} as const;
}
export type ReviewMetrics=ReturnType<typeof reviewMetrics>;
export type ReviewOverview={groups:(Omit<ReviewGroup,'history'|'fills'|'approval'>&{approval:ApprovalChoice|null;metrics:ReviewMetrics})[];candidates:ReviewCandidate[];coverage:PortfolioSnapshot['coverage'];currency:string|null;truncated:boolean;count:number;aiEnabled:boolean};
export function reviewSummary(groups:{metrics:ReviewMetrics;memo:ReviewMemo}[]){
 const rows=groups.filter(g=>g.metrics.status==='closed'&&g.metrics.realizedPnl!==null);
 const pnl=rows.map(g=>g.metrics.realizedPnl!),wins=pnl.filter(x=>x>0),losses=pnl.filter(x=>x<0),gp=wins.reduce((n,x)=>n+x,0),gl=-losses.reduce((n,x)=>n+x,0);
 const discipline=groups.filter(g=>g.metrics.status==='closed'&&g.metrics.discipline!=='unknown');
 return {count:rows.length,pnl:rows.length?money(gp-gl):null,wins:wins.length,losses:losses.length,flat:rows.length-wins.length-losses.length,winRate:rows.length?wins.length/rows.length*100:null,payoff:wins.length&&losses.length?(gp/wins.length)/(gl/losses.length):null,profitFactor:gl>0?gp/gl:null,discipline:discipline.length?discipline.filter(g=>g.metrics.discipline==='compliant').length/discipline.length*100:null,disciplineCount:discipline.length,tags:reviewTags.map(tag=>({tag,count:groups.filter(g=>g.memo.confirmed&&g.memo.tags.includes(tag)).length})).filter(x=>x.count).sort((a,b)=>b.count-a.count)};
}
const quality=z.enum(['supported','unsupported','insufficient']);
const stageAssessment=z.strictObject({symbol:z.string().max(24),date:z.iso.date(),type:z.enum(['entry','adjustment','roll','exit','other']),assessment:quality,evidenceIds:z.array(z.string().max(16)).max(8),reasoning:z.string().min(1).max(1000),risk:z.string().min(1).max(600),alternative:z.string().min(1).max(600)});
const reviewAiFields={decisionQuality:quality,decisionBasis:z.string().max(2000),executionReview:z.string().max(2000),outcomeReview:z.string().max(2000),unknowns:z.array(z.string().max(300)).max(10),lessons:z.array(z.string().max(300)).max(6),nextRules:z.array(z.string().max(300)).max(6),suggestedTags:z.array(tag).max(reviewTags.length)};
export const reviewAiSchema=z.strictObject({...reviewAiFields,stages:z.array(stageAssessment).max(12).optional()});
export const reviewAiGeneratedSchema=z.strictObject({...reviewAiFields,stages:z.array(stageAssessment).max(12)});
export type ReviewAiResult=z.infer<typeof reviewAiSchema>;
export type ReviewAiSnapshot={mode:ReviewGroup['mode'];asOf:string;fills:ReviewFill[];approval:Pick<DecisionDraft,'thesis'|'invalidation'|'assumptions'|'valuation'|'plan'|'currency'>|null;retrospectiveReason:string;metrics:ReviewMetrics;evidenceVersion?:2;cutoffs?:ReviewCutoff[];marketContexts?:ReviewMarketContext[];optionAnalysis?:ReviewOptionAnalysis|null;research?:ReviewResearch;market:{symbol:string;currency:string;source:string;bars:{time:string;open:number;high:number;low:number;close:number;volume?:number}[]} |null};
export type ReviewAiView={id:string;groupId:string;revision:number;status:'queued'|'running'|'succeeded'|'failed';createdAt:string;result?:ReviewAiResult;error?:string;model?:string;phase?:'research'|'analysis';processRecord?:'planned'|'unplanned';marketContexts?:ReviewMarketContext[];optionAnalysis?:ReviewOptionAnalysis|null;research?:ReviewResearch};
