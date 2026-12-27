import 'server-only';
import type {Db} from 'mongodb';
import {draftHolding,type DraftContext,type HoldingSnapshot} from '@/lib/decision-generated-draft';
import type {DecisionRecord} from '@/lib/investment-decision';
import {normalizeAnalystEps} from '@/lib/analyst-eps';
import {getChartHistory} from './chart-history';
import {fetchFmp,hasFmpKey} from '@/lib/fmp-client';
import {toFmpSymbol} from '@/lib/fmp';
import {hasFmpCompanyData} from '@/lib/markets';

async function readHolding(db:Db,owner:string,row:DecisionRecord,now:Date):Promise<DraftContext['holding']>{
    const config=await db.collection<{_id:string;accountId?:string;currency?:string;sealedToken?:string}>('ibkr_flex_configs').findOne({_id:owner,sealedToken:{$exists:true}},{projection:{accountId:1,currency:1}});
    if(!config?.accountId||!config.currency)return null;
    const daily=db.collection<{owner:string;accountId:string;date:string;nav?:number|null;positions?:NonNullable<HoldingSnapshot['positions']>}>('ibkr_flex_daily'),filter={owner,accountId:config.accountId};
    const [position,latest]=await Promise.all([
        daily.find({...filter,positions:{$exists:true}},{projection:{_id:0,date:1,'positions.appSymbol':1,'positions.asset':1,'positions.currency':1,'positions.quantity':1,'positions.costPrice':1,'positions.valueBase':1}}).sort({date:-1}).limit(1).next(),
        daily.find({...filter,nav:{$exists:true,$ne:null}},{projection:{_id:0,date:1,nav:1}}).sort({date:-1}).limit(1).next()
    ]);
    return draftHolding({connected:true,currency:config.currency,positionDate:position?.date??null,positions:position?.positions??null,days:latest?[{date:latest.date,nav:latest.nav??null}]:[]},row.symbol,row.draft.currency,now.getTime());
}
type FinancialRow={date?:string;revenue?:number;netIncome?:number;eps?:number;epsdiluted?:number;freeCashFlow?:number};
const n=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null;
const bounded=async<T>(work:Promise<T>,fallback:T,ms=6500):Promise<T>=>{let timer:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([work.catch(()=>fallback),new Promise<T>(resolve=>{timer=setTimeout(()=>resolve(fallback),ms);})]);}finally{if(timer)clearTimeout(timer);}};
export async function collectDecisionDraftContext(db:Db,owner:string,row:DecisionRecord,now:Date):Promise<DraftContext>{
    const ticker=toFmpSymbol(row.symbol),company=!!ticker&&hasFmpCompanyData(row.symbol)&&hasFmpKey();
    const [chart,holding,financials,cashFlows,settings,estimates]=await Promise.all([
        bounded(getChartHistory(row.symbol),null),
        bounded(readHolding(db,owner,row,now),null),
        company?bounded(fetchFmp<FinancialRow>('income-statement',{symbol:ticker!,period:'annual',limit:'4'},3600),[]):[],
        company?bounded(fetchFmp<FinancialRow>('cash-flow-statement',{symbol:ticker!,period:'annual',limit:'4'},3600),[]):[],
        bounded(db.collection<{_id:string;riskLimit:number|null}>('investment_decision_settings').findOne({_id:owner},{projection:{riskLimit:1}}),null),
        company?bounded(fetchFmp('analyst-estimates',{symbol:ticker!,period:'annual',page:'0',limit:'10'},3600),[]):[]
    ]);
    const bars=(chart?.bars??[]).filter(b=>Date.parse(b.time)<=now.getTime()&&[b.close,b.high,b.low].every(x=>Number.isFinite(x)&&x>0)).slice(-40).map(b=>({date:b.time,close:b.close,high:b.high,low:b.low}));
    const last=bars.at(-1);
    const market=last&&chart?.currency===row.draft.currency&&now.getTime()-Date.parse(last.date)<=8*86400000?{price:last.close,currency:chart.currency,date:last.date,source:chart.source,bars}:null;
    const financial=financials.filter(x=>typeof x.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&Date.parse(x.date)<=now.getTime()).map(x=>({date:x.date!,revenue:n(x.revenue),netIncome:n(x.netIncome),eps:n(x.epsdiluted??x.eps),freeCashFlow:n(cashFlows.find(y=>y.date===x.date)?.freeCashFlow)})).slice(0,4);
    return {market,forecasts:ticker?normalizeAnalystEps(estimates,ticker).filter(x=>x.periodEnd>=now.toISOString().slice(0,10)).slice(0,6).map(({periodEnd,consensus})=>({periodEnd,consensus})):[],financials:financial,holding,maxTargetWeight:row.draft.targetWeight??5,maxRiskPct:Math.min(row.draft.plan.riskPct??.5,settings?.riskLimit??.5,10),instrument:row.draft.instrument,currency:row.draft.currency,horizon:row.draft.horizon||'12–24 months (default assumption, editable)'};
}
