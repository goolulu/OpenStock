import {z} from 'zod';
import {decisionDraftSchema,type DecisionDraft,type DecisionContext,type DecisionRecord} from './investment-decision';
import type {FlexPosition,PortfolioSnapshot} from './ibkr-flex-core';
import type {CommitteeInput} from './decision-committee';

const num=z.number().finite();
const price=num.positive().max(1e9);
const pct=num.min(0).max(100);
const short=z.string().min(1).max(160);
const long=z.string().min(1).max(1000);
const scenario=z.strictObject({name:z.enum(['bear','base','bull']),probability:pct,eps:num.positive().max(1e6),pe:num.positive().max(1000),basis:short});
const entry=z.strictObject({label:short,low:price,high:price,weightPct:pct.nullable(),condition:long});
export const generatedDraftSchema=z.strictObject({
    invalidation:long,catalysts:long,
    valuation:z.strictObject({scenarios:z.array(scenario).length(3),rationale:long}).nullable(),
    tradePlan:z.strictObject({targetWeight:pct.nullable(),riskPct:pct.nullable(),entries:z.array(entry).max(4),stop:price.nullable(),targets:z.array(z.strictObject({price,action:short})).max(3),exitRule:long,rationale:long}).nullable(),
    limitations:z.array(long).max(6)
});
export type GeneratedDecisionDraft=z.infer<typeof generatedDraftSchema>;
export type DraftSelection={thesis:boolean;valuation:boolean;plan:boolean};
export type DraftContext={
    market:{price:number;currency:string;date:string;source:string;bars:{date:string;close:number;high:number;low:number}[]}|null;
    forecasts:{periodEnd:string;consensus:number}[];
    financials:{date:string;revenue:number|null;netIncome:number|null;eps:number|null;freeCashFlow:number|null}[];
    holding:{date:string;currency:string;quantity:number|null;costPrice:number|null;weight:number|null}|null;
    maxTargetWeight:number;maxRiskPct:number;instrument:DecisionDraft['instrument'];currency:string;horizon:string;
};
const finite=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)?n:null;
export type HoldingSnapshot=Pick<PortfolioSnapshot,'connected'|'currency'|'positionDate'>&{positions:Pick<FlexPosition,'appSymbol'|'asset'|'currency'|'quantity'|'costPrice'|'valueBase'>[]|null;days:{date:string;nav:number|null}[]};
export function draftHolding(snapshot:HoldingSnapshot,symbol:string,currency:string,now=Date.now()):DraftContext['holding']{
    const date=snapshot.positionDate,latest=snapshot.days.at(-1),nav=latest?.nav;
    if(!snapshot.connected||!date||!snapshot.positions||!snapshot.positions.every(p=>p.valueBase!==null&&Number.isFinite(p.valueBase))||snapshot.currency!==currency||currency!=='USD'||latest?.date!==date||nav===null||nav===undefined||nav<=0||now-Date.parse(date)>8*86400000||Date.parse(date)>now+86400000)return null;
    const matches=snapshot.positions.filter(p=>p.appSymbol===symbol&&(p.asset==='STK'||p.asset==='ETF'));
    if(matches.some(p=>p.currency!==currency||p.quantity<0))return null;
    const quantity=matches.reduce((sum,p)=>sum+p.quantity,0);
    const costPrice=quantity>0&&matches.every(p=>p.costPrice!==null)?matches.reduce((sum,p)=>sum+p.quantity*p.costPrice!,0)/quantity:null;
    return {date,currency,quantity:finite(quantity),costPrice:finite(costPrice),weight:finite(matches.reduce((sum,p)=>sum+p.valueBase!,0)/nav*100)};
}
export function validateGeneratedDraft(raw:unknown,input:CommitteeInput):GeneratedDecisionDraft{
    const result=generatedDraftSchema.parse(raw),ctx=input.draftContext;
    if(!ctx)throw Error('codex_invalid_response');
    const notes=[...result.limitations];
    let valuation=result.valuation,tradePlan=result.tradePlan;
    if(valuation){
        const ordered=['bear','base','bull'].map(n=>valuation!.scenarios.find(s=>s.name===n));const valid=ordered.every(s=>s)&&Math.abs(valuation.scenarios.reduce((t,s)=>t+s.probability,0)-100)<1e-6&&ordered[0]!.eps*ordered[0]!.pe<=ordered[1]!.eps*ordered[1]!.pe&&ordered[1]!.eps*ordered[1]!.pe<=ordered[2]!.eps*ordered[2]!.pe&&valuation.scenarios.every(s=>s.eps*s.pe<=1e9);
        if(!valid||!ctx.financials.some(f=>f.eps!==null)&&!ctx.forecasts.length&&!input.evidence.some(e=>e.id.startsWith('E'))||ctx.instrument!=='equity'){
            valuation=null;notes.push('估值场景缺少有效盈利依据或概率/顺序校验失败，已保留为空。');
        }
    }
    if(tradePlan){
        const p=tradePlan,market=ctx.market,holding=ctx.holding;
        const priceValid=market&&market.currency===ctx.currency&&ctx.instrument==='equity';
        const targetsValid=new Set(p.targets.map(t=>t.price)).size===p.targets.length;
        const entriesValid=p.entries.every(e=>e.low<=e.high&&p.stop!==null&&p.stop<e.low);
        if(!priceValid||!targetsValid||!entriesValid){tradePlan=null;notes.push('缺少同币种行情或交易区间校验失败；交易计划保留为空。');}
        else{
            const cap=holding&&holding.weight!==null&&holding.weight>=0&&p.targetWeight!==null?Math.min(p.targetWeight,ctx.maxTargetWeight):null;
            const risk=p.riskPct!==null?Math.min(p.riskPct,ctx.maxRiskPct):null;
            let available=cap!==null&&holding?.weight!=null?Math.max(0,cap-holding.weight):0;
            const entries=p.entries.map(e=>{const weightPct=cap!==null&&risk!==null&&e.weightPct!==null?Math.min(e.weightPct,risk>0?available:0):null;available-=weightPct??0;return {...e,weightPct};}).filter(e=>e.weightPct!==0);
            if(entries.length<p.entries.length)notes.push('已达到所选仓位或风险上限，移除无可用新增仓位的入场计划。');
            tradePlan={...p,entries,targetWeight:cap,riskPct:risk};
            if(cap===null)notes.push('IBKR 仓位或风险数据不可用，暂不建议具体仓位或股数。');
        }
    }
    return {...result,valuation,tradePlan,limitations:notes.slice(0,12)};
}
export function generatedDraftPatch(record:DecisionRecord,current:DecisionDraft,suggestion:GeneratedDecisionDraft,input:CommitteeInput,account:DecisionContext|null,selected:DraftSelection,runId:string):Partial<DecisionDraft>{
    if(record.revision!==input.revision||record.symbol!==input.symbol)throw Error('AI snapshot is older than the current saved revision. Generate again.');
    if(!selected.thesis&&!selected.valuation&&!selected.plan)throw Error('Select at least one section');
    const ctx=input.draftContext;if(!ctx)throw Error('Missing context');
    const patch:Partial<DecisionDraft>={evidenceRef:'committee:'+runId};
    if(selected.thesis){patch.invalidation=suggestion.invalidation;patch.catalysts=suggestion.catalysts;}
    if(selected.valuation&&suggestion.valuation){
        patch.valuation={referencePrice:ctx.market?.currency===current.currency?ctx.market.price:null,asOf:ctx.market?.currency===current.currency?ctx.market.date:'',scenarios:suggestion.valuation.scenarios.map(s=>({...s,directTarget:null})),rationale:suggestion.valuation.rationale};
    }
    if(selected.plan&&suggestion.tradePlan){
        const p=suggestion.tradePlan,holding=ctx.holding,nav=account?.nav;
        const sameSnapshot=holding&&account&&nav!==null&&nav!==undefined&&nav>0&&account.currency===current.currency&&account.positionDate===holding.date&&account.reportDate===holding.date&&account.positionsComplete&&Math.abs((account.weights[record.symbol]??0)-(holding.weight??Infinity))<0.01&&Date.now()-Date.parse(holding.date)<=8*86400000;
        let positionBudget=sameSnapshot&&p.targetWeight!==null?Math.max(0,nav!*(p.targetWeight-(holding!.weight??0))/100):0;
        let riskBudget=sameSnapshot&&p.riskPct!==null?nav!*p.riskPct/100:0;
        const entries=p.entries.map(e=>{
            let quantity:number|null=null;
            if(sameSnapshot&&e.weightPct!==null&&p.stop!==null&&e.low>p.stop){
                const n=Math.min(1e7,Math.floor(Math.min(nav!*e.weightPct/100/e.high,positionBudget/e.high,riskBudget/(e.high-p.stop))));
                if(n>0){quantity=n;positionBudget-=n*e.high;riskBudget-=n*(e.high-p.stop);}
            }
            const allocation=e.weightPct===null?'': ' · Suggested allocation +'+e.weightPct.toFixed(2)+'% NAV';
            return {label:e.label,low:e.low,high:e.high,limit:null,quantity,condition:(e.condition+allocation).slice(0,2000)};
        });
        patch.targetWeight=p.targetWeight??current.targetWeight;
        patch.plan={entries,stop:p.stop,targets:p.targets,riskPct:p.riskPct,exitRule:(p.exitRule+'\nAI basis: '+p.rationale).slice(0,2000),status:'planned'};
    }
    decisionDraftSchema.parse({...current,...patch});
    return patch;
}
