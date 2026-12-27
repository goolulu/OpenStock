import {describe,expect,it} from 'vitest';
import {draftHolding,validateGeneratedDraft,generatedDraftPatch,type DraftContext,type GeneratedDecisionDraft} from '@/lib/decision-generated-draft';
import {emptyDecision,type DecisionRecord,type DecisionContext,decisionDraftSchema,riskCalculation} from '@/lib/investment-decision';
import type {CommitteeInput} from '@/lib/decision-committee';
import type {PortfolioSnapshot,FlexPosition} from '@/lib/ibkr-flex-core';
const date=new Date().toISOString().slice(0,10),at=date+'T15:00:00Z';
const ctx:DraftContext={market:{price:300,currency:'USD',date,source:'FMP',bars:[{date,close:300,high:304,low:296}]},forecasts:[{periodEnd:'2027-12-31',consensus:13}],financials:[],holding:{date,currency:'USD',quantity:10,costPrice:280,weight:2.5},maxTargetWeight:4,maxRiskPct:.5,instrument:'equity',currency:'USD',horizon:'12–24 months'};
const input:CommitteeInput={symbol:'V',revision:2,asOf:at,thesis:'Original thesis',invalidation:'',assumptions:'[]',valuation:'{}',evidence:[{id:'E1',label:'synthetic EPS',date,detail:'13'}],draftContext:ctx};
const record:DecisionRecord={id:'r',symbol:'V',revision:2,createdAt:at,updatedAt:at,draft:{...emptyDecision(),thesis:'Original thesis'},approved:{revision:1,at,draft:{...emptyDecision(),thesis:'Approved original'}},history:[]};
const account:DecisionContext={nav:120000,cash:50000,currency:'USD',reportDate:date,positionDate:date,positionNav:120000,positionsComplete:true,weights:{V:2.5},assets:[],optionExpiries:[],drawdown:0};
const draft:GeneratedDecisionDraft={invalidation:'Profit growth failed',catalysts:'Next quarter',valuation:{scenarios:[{name:'bear',probability:25,eps:12,pe:20,basis:'Assumption'},{name:'base',probability:50,eps:13,pe:25,basis:'Assumption'},{name:'bull',probability:25,eps:14,pe:28,basis:'Assumption'}],rationale:'Scenario assumptions'},tradePlan:{targetWeight:8,riskPct:3,entries:[{label:'First',low:270,high:280,weightPct:1,condition:'Confirm'},{label:'Second',low:285,high:290,weightPct:2,condition:'Retest'}],stop:250,targets:[{price:325,action:'Review/trim'}],exitRule:'Reassess',rationale:'Synthetic test'},limitations:[]};
describe('Generated decision draft',()=>{
 it('bounds allocation and risk, preserves the original thesis and approved plan, sizes shares locally',()=>{
    const valid=validateGeneratedDraft(draft,input);expect(valid.tradePlan?.targetWeight).toBe(4);expect(valid.tradePlan?.riskPct).toBe(.5);expect(valid.tradePlan?.entries.map(e=>e.weightPct)).toEqual([1,.5]);
    const patch=generatedDraftPatch(record,record.draft,valid,input,account,{thesis:true,valuation:true,plan:true},'fixture');
    const applied=decisionDraftSchema.parse({...record.draft,...patch});expect(applied.thesis).toBe('Original thesis');expect(record.approved?.draft.thesis).toBe('Approved original');expect(applied.invalidation).toBe('Profit growth failed');expect(applied.valuation.referencePrice).toBe(300);
    const risk=riskCalculation(applied,account,'V');expect(risk.postWeight).toBeLessThanOrEqual(4);expect(risk.plannedRiskPct).toBeLessThanOrEqual(.5);expect(applied.plan.entries[0].quantity).toBeGreaterThan(0);
 });
 it('rejects stale revisions and does not size from stale or missing portfolio',()=>{
    const valid=validateGeneratedDraft(draft,input);expect(()=>generatedDraftPatch({...record,revision:3},record.draft,valid,input,account,{thesis:true,valuation:false,plan:false},'fixture')).toThrow('older');
    const patch=generatedDraftPatch(record,record.draft,valid,input,{...account,positionDate:'2000-01-01'},{thesis:false,valuation:false,plan:true},'fixture');expect(patch.plan?.entries.every(e=>e.quantity===null)).toBe(true);expect(patch.invalidation).toBeUndefined();expect(patch.valuation).toBeUndefined();
    const noHold=validateGeneratedDraft(draft,{...input,draftContext:{...ctx,holding:null}});expect(noHold.tradePlan?.targetWeight).toBeNull();expect(noHold.tradePlan?.entries.every(e=>e.weightPct===null)).toBe(true);
 });
 it('never invents an executable plan when prices/data are missing or invalid',()=>{
    const invalid=validateGeneratedDraft({...draft,valuation:{...draft.valuation!,scenarios:draft.valuation!.scenarios.map(s=>({...s,probability:20}))},tradePlan:{...draft.tradePlan!,stop:290}},input);expect(invalid.valuation).toBeNull();expect(invalid.tradePlan).toBeNull();expect(invalid.limitations.length).toBeGreaterThanOrEqual(2);
    const missing=validateGeneratedDraft(draft,{...input,evidence:[],draftContext:{...ctx,market:null,forecasts:[],financials:[],holding:null}});expect(missing.valuation).toBeNull();expect(missing.tradePlan).toBeNull();
 });
 it('projects only the relevant holding without account number, NAV, other securities or trade history',()=>{
    const p:FlexPosition={conid:'private-conid',symbol:'V',underlying:'V',appSymbol:'V',asset:'STK',currency:'USD',exchange:'NYSE',fx:1,multiplier:1,description:'fixture',quantity:10,costPrice:280,markPrice:300,value:3000,valueBase:3000,unrealized:200,unrealizedBase:200};
    const snapshot={connected:true,account:'SECRET_ACCOUNT',currency:'USD',positionDate:date,positions:[p,{...p,symbol:'AMZN',appSymbol:'AMZN',quantity:20,valueBase:10000}],days:[{date,nav:120000,cash:50000,dailyReturn:0}],trades:[{secret:'PRIVATE_TRADE'}]} as unknown as PortfolioSnapshot;
    const holding=draftHolding(snapshot,'V','USD');expect(holding).toEqual({date,currency:'USD',quantity:10,costPrice:280,weight:2.5});expect(JSON.stringify(holding)).not.toMatch(/SECRET|AMZN|PRIVATE|120000|private-conid/);
 });
});
