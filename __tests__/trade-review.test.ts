import {describe,it,expect} from 'vitest';
import {emptyDecision} from '@/lib/investment-decision';
import {canPlan,validReviewFills,reviewMetrics,reviewPosition,reviewSummary,reviewCandidates,emptyReviewMemo,type ReviewApproval,type ReviewGroup} from '@/lib/trade-review';
import type {FlexTrade} from '@/lib/ibkr-flex-core';
const fill=(key:string,patch:Partial<FlexTrade>={}):FlexTrade=>({key,date:'2026-12-03',time:'2026-12-03T14:00:00Z',conid:'1',symbol:'DEMO',underlying:'DEMO',appSymbol:'DEMO',asset:'STK',currency:'USD',exchange:'NYSE',fx:1,multiplier:1,description:'demo',side:'BUY',quantity:100,price:101.2,commission:-5,commissionCurrency:'USD',realizedBase:0,netCashBase:null,tradeID:key,execID:key,origTradeID:'',source:'activity',openClose:'open',...patch});
const raw=[fill('1'),fill('2',{date:'2026-12-12',time:'2026-12-12T14:00:00Z',side:'SELL',price:94.8,realizedBase:-650,openClose:'close'})],fills=validReviewFills(raw);
const draft={...emptyDecision(),thesis:'Investment thesis',plan:{...emptyDecision().plan,entries:[{label:'Entry',low:98,high:100,limit:null,quantity:100,condition:'Confirmed'}],stop:95}};
const approval:ReviewApproval={decisionId:'2',revision:2,at:'2026-12-01T00:00:00Z',symbol:'DEMO',draft};
const group:ReviewGroup={id:'1',revision:1,title:'demo',createdAt:'2026-12-15',updatedAt:'2026-12-15',fillKeys:fills.map(f=>f.key),fills,approval,mode:'planned',retrospectiveReason:'',memo:emptyReviewMemo(),memoAt:null,closedConfirmed:true,currency:'USD',history:[]};
describe('trade review domain',()=>{
 it('requires actual pre-trade approval and does not infer same-day timezone ordering',()=>{
    expect(canPlan(approval,fills)).toBe(true);
    expect(canPlan({...approval,at:'2026-12-03T16:00:00Z'},fills)).toBe(false);
    const unknown=validReviewFills([fill('3',{time:'2026-12-03;120000'})]);
    expect(canPlan({...approval,at:'2026-12-02T15:00:00Z'},unknown)).toBe(false);
    expect(canPlan({...approval,at:'2026-12-02T09:59:00Z'},unknown)).toBe(true);
 });
 it('uses broker realized net, separately discloses commission, computes R only from approved risk',()=>{
    const result=reviewMetrics(group,fills);
    expect(result).toMatchObject({status:'closed',realizedPnl:-650,commission:-10,plannedRisk:500,r:-1.3,entryWithin:false,entryPriceDeviation:120,discipline:'unknown'});
    expect(reviewMetrics({...group,approval:null,mode:'unplanned'},fills)).toMatchObject({plannedRisk:null,r:null,discipline:'unknown'});
    expect(reviewMetrics({...group,closedConfirmed:false},fills)).toMatchObject({status:'in-progress',r:null});
    expect(reviewMetrics(group,fills.slice(1))).toMatchObject({status:'needs-verification',realizedPnl:null,r:null});
 });
 it('requires each option contract independently flat; a roll leaves an open contract',()=>{
    const roll=validReviewFills([fill('a',{asset:'OPT',conid:'old',quantity:1}),fill('b',{asset:'OPT',conid:'old',quantity:1,side:'SELL',openClose:'close',date:'2026-12-05'}),fill('c',{asset:'OPT',conid:'new',quantity:1,date:'2026-12-05'})]);
    expect(reviewPosition(roll)).toEqual({verified:true,flat:false,remaining:[{conid:'new',quantity:1}]});
    expect(reviewPosition(roll.slice(1)).verified).toBe(false);
    expect(reviewPosition(validReviewFills([fill('mixed',{openClose:'mixed'})])).verified).toBe(false);
 });
 it('excludes non-authoritative and corrected trades, and only marks possible plan candidates',()=>{
    const safe=validReviewFills([...raw,fill('confirm',{source:'confirmation'}),fill('replace',{origTradeID:'1',tradeStatus:'corrected'})]);
    expect(safe.map(f=>f.key)).toEqual(['2']);
    expect(reviewCandidates(fills,[],[approval]).map(x=>x.classification)).toEqual(['approval-possible','approval-possible']);
    expect(reviewCandidates(fills,[group],[approval])).toEqual([]);
 });
 it('only evaluates discipline on confirmed, evidence-bearing preplanned closed groups',()=>{
   const confirmed={...group,memo:{...emptyReviewMemo(),discipline:'deviation' as const,disciplineEvidence:'Approved price and fill',confirmed:true}};
   const good={...group,memo:{...emptyReviewMemo(),discipline:'compliant' as const,disciplineEvidence:'Records match',confirmed:true}};
   const rows=[confirmed,good,{...good,mode:'unplanned' as const,approval:null}].map(g=>({metrics:reviewMetrics(g,fills),memo:g.memo}));
   expect(reviewSummary(rows)).toMatchObject({count:3,pnl:-1950,winRate:0,discipline:50,disciplineCount:2});
 });
});
