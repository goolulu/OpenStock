import type { FlexTrade } from './ibkr-flex-core';
import type { DecisionRecord, DecisionApproval } from './investment-decision';
export type ExecutionLeg='entry0'|'entry1'|'entry2'|'entry3'|'exit';
export type DecisionExecution={key:string;date:string;time:string;symbol:string;currency:string;side:'BUY'|'SELL';quantity:number;price:number;openClose:'open'|'close'};
export type ExecutionLink={execution:DecisionExecution;approvalRevision:number;leg:ExecutionLeg;linkedAt:string;timing?:'after-approval-date'|'same-day-unverified'};
export function decisionApprovals(row:DecisionRecord):DecisionApproval[]{
    return row.history.filter(e=>e.kind==='approved'&&e.snapshot).map(e=>({revision:e.revision,at:e.at,draft:e.snapshot!})).reverse();
}
export function confirmedExecutions(trades:FlexTrade[],symbol:string):DecisionExecution[]{
    const corrected=new Set(trades.flatMap(t=>t.origTradeID&&t.origTradeID!=='0'?[t.origTradeID]:[]));
    return trades.filter(t=>t.appSymbol===symbol&&['STK','ETF'].includes(t.asset)&&t.currency==='USD'&&t.source==='activity'&&((t.side==='BUY'&&t.openClose==='open')||(t.side==='SELL'&&t.openClose==='close'))&&!!(t.execID||t.tradeID)&&!t.tradeStatus&&!corrected.has(t.tradeID)&&Number.isFinite(t.quantity)&&Math.abs(t.quantity)>0&&Number.isFinite(t.price)&&t.price>0).map(t=>({key:t.key,date:t.date,time:t.time,symbol,currency:t.currency,side:t.side,quantity:Math.abs(t.quantity),price:t.price,openClose:t.openClose as 'open'|'close'}));
}
export function eligibleExecution(approval:DecisionApproval|undefined,execution:DecisionExecution|undefined,leg:ExecutionLeg){
    if(!approval||!execution||approval.draft.instrument!=='equity'||approval.draft.currency!==execution.currency||execution.date<approval.at.slice(0,10)||approval.draft.plan.status==='cancelled'||['exited','abandoned'].includes(approval.draft.stage))return false;
    return leg==='exit'?execution.side==='SELL':execution.side==='BUY'&&!!approval.draft.plan.entries[Number(leg.slice(-1))];
}
export function executionReview(row:DecisionRecord,executions:DecisionExecution[]){
    const approvals=decisionApprovals(row),links=(row.executionLinks??[]).map(link=>{
        const current=executions.find(e=>e.key===link.execution.key);
        const valid=!!current&&JSON.stringify(current)===JSON.stringify(link.execution);
        return {...link,valid};
    });
    const reports=approvals.map(a=>{
        const matched=links.filter(l=>l.approvalRevision===a.revision&&l.valid);
        return {revision:a.revision,at:a.at,tranches:a.draft.plan.entries.map((entry,i)=>{
            const fills=matched.filter(l=>l.leg==='entry'+i).map(l=>l.execution),filled=fills.reduce((n,x)=>n+x.quantity,0);
            const average=filled?fills.reduce((n,x)=>n+x.quantity*x.price,0)/filled:null;
            const reference=entry.limit??entry.high;
            return {leg:'entry'+i,label:entry.label,planned:entry.quantity,filled,average,reference,slippage:average!==null&&reference!==null?(average/reference-1)*100:null,outsideRange:fills.some(f=>f.price<entry.low!||f.price>entry.high!)};
        }),exitQuantity:matched.filter(l=>l.leg==='exit').reduce((n,l)=>n+l.execution.quantity,0)};
    });
    return {approvals:approvals.map(a=>({revision:a.revision,at:a.at,entries:a.draft.plan.entries.map(e=>e.label)})),executions:executions.filter(e=>approvals.some(a=>eligibleExecution(a,e,e.side==='SELL'?'exit':'entry0'))||links.some(l=>l.execution.key===e.key)).slice(0,300),links,reports};
}
export type ExecutionReview=ReturnType<typeof executionReview>;
