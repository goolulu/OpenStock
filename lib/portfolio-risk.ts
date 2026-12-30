import type {FlexPosition,FlexDailyResult} from '@/lib/ibkr-flex-core';
export const MIN_RISK_SAMPLES=30;
export const RISK_WINDOWS=[90,180,365] as const;
export type RiskWindow=typeof RISK_WINDOWS[number];
export type RiskBenchmark='SPY'|'QQQ';
export type RiskAssetKind='Stock'|'ETF / fund'|'Bond'|'Derivative'|'Unclassified';
export type RiskProfile={kind:RiskAssetKind;sector:string|null;industry:string|null;};
export type RiskPosition={
    id:string;symbol:string;appSymbol:string|null;currency:string;asset:string;kind:RiskAssetKind;quantity:number;sector:string|null;industry:string|null;value:number|null;weight:number|null;
};
export type RiskLimitKey='singleStock'|'topThree'|'industry'|'cash'|'gross'|'drawdown';
export type RiskLimits=Record<RiskLimitKey,number>;
export const DEFAULT_RISK_LIMITS:RiskLimits={singleStock:20,topThree:60,industry:30,cash:10,gross:120,drawdown:15};
export const RISK_RULES: {key:RiskLimitKey; label:string; mode:'min'|'max';max:number}[]=[
    {key:'singleStock',label:'Largest individual stock',mode:'max',max:1000},
    {key:'topThree',label:'Top three individual stocks',mode:'max',max:1000},
    {key:'industry',label:'Largest direct-stock sector',mode:'max',max:1000},
    {key:'cash',label:'Minimum net cash',mode:'min',max:100},
    {key:'gross',label:'Gross securities market value',mode:'max',max:1000},
    {key:'drawdown',label:'Maximum drawdown (90D)',mode:'max',max:100},
];
export const validateRiskLimits=(value:unknown):RiskLimits|null=>{
    if(!value||typeof value!=='object'||Array.isArray(value))return null;
    const obj=value as Record<string,unknown>;
    if(Object.keys(obj).length!==RISK_RULES.length)return null;
    if(!RISK_RULES.every(rule=>typeof obj[rule.key]==='number'&&Number.isFinite(obj[rule.key])&&(obj[rule.key] as number)>=0&&(obj[rule.key] as number)<=rule.max))return null;
    return Object.fromEntries(RISK_RULES.map(rule=>[rule.key,obj[rule.key]])) as RiskLimits;
};
export type RiskStatus='normal'|'warning'|'breach'|'unknown';
export type RiskLimitRow={key:RiskLimitKey;label:string;mode:'min'|'max';value:number|null;threshold:number;status:RiskStatus};
export type RiskAlert={id:string;key:RiskLimitKey;status:'warning'|'breach';value:number;threshold:number;firstSeen:string;lastSeen:string;acknowledgedAt:string|null;resolvedAt:string|null;};
export type RiskObservation={date:string;adjustedClose:number};
export type RiskPriceSeries={symbol:string;currency:string;source:'Yahoo Finance';date:string;observations:RiskObservation[];profile?:RiskProfile;exchangeTimezone?:string;observedAt?:string};
export type RiskHistory={days:FlexDailyResult[];prices:Record<string,RiskPriceSeries>;window:RiskWindow;benchmark:RiskBenchmark;end:string|null};
const DAY=86_400_000;
const n=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const pos=(v:unknown):v is number=>n(v)&&v>0;
const safeSector=(v:string|null|undefined)=>typeof v==='string'&&v.trim()?v.trim().slice(0,100):null;
const validDate=(v:string)=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v));
const pct=(amount:number|null,nav:number|null)=>amount!==null&&pos(nav)?100*amount/nav:null;
const sum=(rows:number[])=>rows.reduce((a,b)=>a+b,0);
const completeSum=(rows:(number|null)[])=>rows.some(x=>x===null)?null:sum(rows as number[]);
const round=(v:number)=>Math.round(v*100)/100;
const gap=(a:string,b:string)=>(Date.parse(b)-Date.parse(a))/DAY;
const weekday=(date:string)=>new Date(date+'T00:00:00Z').getUTCDay();
const consecutive=(a:string,b:string)=>gap(a,b)===1||(weekday(a)===5&&weekday(b)===1&&gap(a,b)===3);
const isWeekday=(d:string)=>weekday(d)>0&&weekday(d)<6;
export function deriveRiskPositions(positions:FlexPosition[]|null,nav:number|null,profiles:Record<string,RiskProfile>={}):RiskPosition[]|null {
    if(positions===null)return null;
    return positions.filter(p=>p.quantity!==0).map((p,i)=>{
        const inferred:RiskAssetKind=p.asset==='ETF'||p.asset==='FUND'||p.asset==='MF'?'ETF / fund':['BOND','BILL','TBILL'].includes(p.asset)?'Bond':['OPT','FOP','FUT','CFD','WAR','SSOPT','SWAP'].includes(p.asset)?'Derivative':'Unclassified';
        const profile=p.appSymbol?profiles[p.appSymbol.toUpperCase().replace(/\.([A-Z])$/,'-$1')+'|'+p.currency]??profiles[p.appSymbol]:undefined;
        // IBKR STK can represent ETFs. Direct equity only when provider confirms instrument type.
        const kind=p.asset==='STK'?(profile?.kind==='Stock'||profile?.kind==='ETF / fund'?profile.kind:'Unclassified'):inferred;
        const value=n(p.valueBase)&&n(p.quantity)&&(p.valueBase===0||Math.sign(p.quantity)===Math.sign(p.valueBase))?p.valueBase:null;
        return {id:(p.conid||p.symbol)+':'+i,symbol:p.symbol,appSymbol:p.appSymbol,currency:p.currency,asset:p.asset,kind,quantity:p.quantity,sector:kind==='Stock'?safeSector(profile?.sector):null,industry:kind==='Stock'?safeSector(profile?.industry):null,value,weight:pct(value,nav)};
    });
}
type ExposureGroup={label:string;long:number;short:number;gross:number;net:number;count:number};
function groups(rows:RiskPosition[],key:(p:RiskPosition)=>string){
    const g=new Map<string,ExposureGroup>();for(const p of rows){if(p.value===null)continue;const label=key(p);const r=g.get(label)??{label,long:0,short:0,gross:0,net:0,count:0};r.long+=Math.max(0,p.value);r.short+=Math.max(0,-p.value);r.gross+=Math.abs(p.value);r.net+=p.value;r.count++;g.set(label,r);}
    return [...g.values()].sort((a,b)=>b.gross-a.gross||a.label.localeCompare(b.label));
}
export function calculateExposure(rows:RiskPosition[]|null,nav:number|null,cash:number|null) {
    const known=rows?.filter(p=>p.value!==null)??[];
    const stocks=rows?.filter(p=>p.kind==='Stock')??[];
    const unclassified=rows?.filter(p=>p.kind==='Unclassified')??[];
    const hasUnknownStock=unclassified.some(p=>p.asset==='STK');
    const allValuesKnown=rows!==null&&known.length===rows.length;
    const stockValuesKnown=rows!==null&&!hasUnknownStock&&stocks.every(p=>p.value!==null);
    const knownGross=sum(known.map(p=>Math.abs(p.value!)));
    const stockGross=completeSum(stocks.map(p=>p.value===null?null:Math.abs(p.value)));
    const equities=groups(stocks,p=>p.appSymbol??p.symbol);
    const sectorGroups=groups(stocks,p=>p.sector??'Unknown direct-stock sector');
    const sectorsKnown=stockValuesKnown&&stocks.every(p=>p.sector!==null);
    const gross=allValuesKnown?knownGross:null;
    const long=allValuesKnown?sum(known.map(p=>Math.max(p.value!,0))):null;
    const short=allValuesKnown?sum(known.map(p=>Math.max(-p.value!,0))):null;
    return {
        nav,cash,cashPct:pct(cash,nav),borrowed:cash===null?null:Math.max(-cash,0),
        gross,net:completeSum(rows===null?[null]:rows.map(p=>p.value)),long,short,grossPct:pct(gross,nav),netPct:pct(completeSum(rows===null?[null]:rows.map(p=>p.value)),nav),longPct:pct(long,nav),shortPct:pct(short,nav),
        stockNetPct:stockValuesKnown?pct(completeSum(stocks.map(p=>p.value)),nav):null,
        stockGrossPct:stockValuesKnown?pct(stockGross,nav):null,
        largestStock:stockValuesKnown?pct(equities[0]?.gross??0,nav):null,
        topThree:stockValuesKnown?pct(sum(equities.slice(0,3).map(p=>p.gross)),nav):null,
        largestSector:sectorsKnown?pct(sectorGroups[0]?.gross??0,nav):null,
        byAsset:groups(known,p=>p.kind),byCurrency:groups(known,p=>p.currency||'Unknown'),bySector:sectorGroups,byStock:equities,
        positionCount:rows?.length??null,knownCount:known.length,knownGross,unknownBaseCount:rows===null?null:rows.length-known.length,
        unclassifiedCount:rows===null?null:unclassified.length,missingSectorCount:rows===null?null:stocks.filter(p=>p.sector===null).length,
        residual:allValuesKnown&&n(nav)&&n(cash)?nav-cash-sum(known.map(p=>p.value!)):null,
    };
}
export function adjustedReturns(observations:RiskObservation[]) {
    // Exact interval keys prevent mismatching same-date returns calculated over different sessions.
    const rows=[...new Map(observations.filter(r=>validDate(r.date)&&pos(r.adjustedClose)).map(r=>[r.date,r])).values()].sort((a,b)=>a.date.localeCompare(b.date));
    const values=new Map<string,number>();
    for(let i=1;i<rows.length;i++){const a=rows[i-1],b=rows[i];if(gap(a.date,b.date)>4)continue;const r=b.adjustedClose/a.adjustedClose-1;if(n(r))values.set(a.date+'|'+b.date,r);}
    return values;
}
function covariance(a:number[],b:number[]) {
    const ma=sum(a)/a.length,mb=sum(b)/b.length;
    return sum(a.map((x,i)=>(x-ma)*(b[i]-mb)))/(a.length-1);
}
export function matchedStats(a:Map<string,number>,b:Map<string,number>){
    const common=[...a.keys()].filter(k=>b.has(k)&&n(a.get(k))&&n(b.get(k)));
    const x=common.map(k=>a.get(k)!),y=common.map(k=>b.get(k)!);
    if(common.length<MIN_RISK_SAMPLES)return {samples:common.length,correlation:null,beta:null};
    const cov=covariance(x,y),vx=covariance(x,x),vy=covariance(y,y);
    return {samples:common.length,correlation:vx>0&&vy>0?Math.min(1,Math.max(-1,cov/Math.sqrt(vx*vy))):null,beta:vy>0?cov/vy:null};
}
export type RiskDrawdownPoint={date:string;value:number|null};
export function calculateReturnRisk(history:RiskHistory,currency:string|null){
    const end=history.end, start=end?new Date(Date.parse(end)-history.window*DAY).toISOString().slice(0,10):null;
    const sorted=[...new Map(history.days.filter(d=>validDate(d.date)&&(!end||d.date<=end)).map(d=>[d.date,d])).values()].sort((a,b)=>a.date.localeCompare(b.date));
    const days=sorted.filter(d=>start!==null&&d.date>=start);
    const returns=new Map<string,number>(),chart:RiskDrawdownPoint[]=[];let previous=sorted.filter(d=>start!==null&&d.date<start).at(-1),chain=true,peak=1,factor=1,minimum=0,last=0,validCount=0;
    // Every valuation within the window must reconcile and provide a valid return to report a complete drawdown.
    const benchmarkSeries=history.prices[history.benchmark];
    const benchmarkReturns=benchmarkSeries&&currency===benchmarkSeries.currency?adjustedReturns(benchmarkSeries.observations):new Map<string,number>();
    for(const d of days){const r=d.dailyReturn;const valid=n(r)&&r>-1&&n(d.startingNav)&&d.startingNav>0&&n(d.nav)&&d.nav>0;
        const intervalKnown=!previous||consecutive(previous.date,d.date)||benchmarkReturns.has(previous.date+'|'+d.date);
        const reconciled=!previous||n(previous.nav)&&n(d.startingNav)&&Math.abs(previous.nav-d.startingNav)<=.02&&intervalKnown;
        // A gap spanning market sessions is not a daily return. Exclude from volatility and beta.
        if(valid&&previous&&reconciled&&isWeekday(d.date)&&(consecutive(previous.date,d.date)||benchmarkReturns.has(previous.date+'|'+d.date))){
            returns.set(previous.date+'|'+d.date,r);
        }
        if(!valid||!reconciled||(!previous&&days[0]!==d))chain=false;
        if(chain){factor*=1+r!;peak=Math.max(peak,factor);last=100*(factor/peak-1);minimum=Math.min(minimum,last);validCount++;}
        chart.push({date:d.date,value:chain?last:null});
        previous=d;
    }
    const values=[...returns.values()],matched=matchedStats(returns,benchmarkReturns);
    const vol=values.length>=MIN_RISK_SAMPLES?100*Math.sqrt(Math.max(0,covariance(values,values))*252):null;
    const full=days.length>=2&&chain&&validCount===days.length;
    const benchChart:RiskDrawdownPoint[]=[];const benchRows=(benchmarkSeries?.currency===currency?benchmarkSeries?.observations??[]:[]).filter(o=>pos(o.adjustedClose)&&start!==null&&o.date>=start&&o.date<=end!).sort((a,b)=>a.date.localeCompare(b.date));
    const benchBase=(benchmarkSeries?.observations??[]).filter(o=>start!==null&&o.date<start).sort((a,b)=>a.date.localeCompare(b.date)).at(-1)?.adjustedClose;
    let benchPeak=benchBase??benchRows[0]?.adjustedClose??0;
    if(benchPeak>0)for(const b of benchRows){benchPeak=Math.max(benchPeak,b.adjustedClose);benchChart.push({date:b.date,value:100*(b.adjustedClose/benchPeak-1)});}
    return {window:history.window,start,end,observationStart:days[0]?.date??null,volatility:vol,beta:matched.beta,betaSamples:matched.samples,returnSamples:values.length,
        maxDrawdown:full?minimum:null,currentDrawdown:full?last:null,recovery:full?last-minimum:null,drawdownCoverage:{valid:validCount,total:days.length},chart,benchmarkChart:benchChart,benchmark:history.benchmark,benchmarkPriceDate:benchmarkSeries?.date??null};
}
export function correlationMatrix(series:RiskPriceSeries[],currency:string|null,window:RiskWindow,end:string|null){
    // Restrict to same-currency returns. Non-base holdings get no FX-adjusted price estimate.
    const start=end?new Date(Date.parse(end)-window*DAY).toISOString().slice(0,10):null;
    const maps=series.map(s=>s.currency===currency?new Map([...adjustedReturns(s.observations).entries()].filter(([k])=>start!==null&&k.split('|')[1]>=start&&k.split('|')[1]<=end!)):new Map<string,number>());
    return series.map((s,i)=>({symbol:s.symbol,date:s.date,currency:s.currency,cells:series.map((other,j)=>({symbol:other.symbol,...matchedStats(maps[i],maps[j])}))}));
}
export type StressInput={stockShock:number;sector:string;sectorShock:number};
export function validateStressInput(value:unknown):StressInput|null{
    if(!value||typeof value!=='object')return null;const o=value as Record<string,unknown>;
    return n(o.stockShock)&&n(o.sectorShock)&&o.stockShock>=-100&&o.stockShock<=100&&o.sectorShock>=-100&&o.sectorShock<=100&&typeof o.sector==='string'&&o.sector.length<=100?{stockShock:o.stockShock,sector:o.sector,sectorShock:o.sectorShock}:null;
}
export function stressTest(positions:RiskPosition[]|null,nav:number|null,input:StressInput) {
    const rows=(positions??[]).map(p=>{
        const eligible=p.kind==='Stock'&&p.value!==null&&(input.sectorShock===0||p.sector!==null);
        const shock=eligible?100*((1+input.stockShock/100)*(1+(p.sector===input.sector?input.sectorShock:0)/100)-1):null;
        const pnl=shock!==null&&p.value!==null?p.value*shock/100:null;
        return {id:p.id,symbol:p.symbol,kind:p.kind,value:p.value,shock,pnl,covered:eligible,reason:eligible?null:p.value===null?'Missing base market value':p.kind!=='Stock'?'Not modelled (ETF / fund / bond / derivative / unknown instrument)':'Sector unavailable'};
    });
    const covered=rows.filter(r=>r.covered),coveredGross=sum(covered.map(r=>Math.abs(r.value!)));
    const pnl=positions===null||!covered.length?null:sum(covered.map(r=>r.pnl!));
    return {rows,coveredCount:covered.length,totalCount:positions?.length??null,coveragePct:pct(coveredGross,nav),coveredGross,pnl:pnl===null?null:round(pnl),pnlPct:pnl===null?null:pct(pnl,nav),partialNav:pnl!==null&&n(nav)?round(nav+pnl):null};
}
export function limitStatuses(exposure:ReturnType<typeof calculateExposure>,risk:ReturnType<typeof calculateReturnRisk>,limits:RiskLimits,fresh:boolean):RiskLimitRow[]{
    const values:Record<RiskLimitKey,number|null>={singleStock:exposure.largestStock,topThree:exposure.topThree,industry:exposure.largestSector,cash:exposure.cashPct,gross:exposure.grossPct,drawdown:risk.maxDrawdown===null?null:Math.abs(risk.maxDrawdown)};
    return RISK_RULES.map(r=>{const value=fresh?values[r.key]:null,threshold=limits[r.key];const status:RiskStatus=value===null?'unknown':r.mode==='max'?(value>threshold?'breach':value>=threshold*.85?'warning':'normal'):(value<threshold?'breach':value<=threshold*1.15?'warning':'normal');return {...r,value,threshold,status};});
}
/** Persist a single alert per rule/episode. Unknown is not recovery. Escalation resets acknowledgement. */
export function reconcileRiskAlerts(old:RiskAlert[],rules:RiskLimitRow[],now:string,idForKey:(key:RiskLimitKey)=>string):RiskAlert[]{
    const out=old.map(a=>({...a}));for(const rule of rules){const alert=[...out].reverse().find(a=>a.key===rule.key&&!a.resolvedAt);
        if(rule.status==='unknown')continue;
        if(rule.status==='normal'){if(alert){alert.resolvedAt=now;alert.lastSeen=now;}continue;}
        if(rule.value===null)continue;
        if(alert){if(alert.status!==rule.status){alert.status=rule.status;alert.acknowledgedAt=null;}alert.value=rule.value;alert.threshold=rule.threshold;alert.lastSeen=now;}
        else out.push({id:idForKey(rule.key),key:rule.key,status:rule.status,value:rule.value,threshold:rule.threshold,firstSeen:now,lastSeen:now,acknowledgedAt:null,resolvedAt:null});
    }
    const active=out.filter(a=>!a.resolvedAt);const history=out.filter(a=>a.resolvedAt).sort((a,b)=>b.lastSeen.localeCompare(a.lastSeen)).slice(0,100);
    return [...active,...history];
}
export function previewRiskBuy(positions:RiskPosition[]|null,exposure:ReturnType<typeof calculateExposure>,risk:ReturnType<typeof calculateReturnRisk>,limits:RiskLimits,input:{symbol:string;currency:string;amount:number;sector:string|null},fresh:boolean,accountCurrency:string|null){
    if(!fresh||positions===null||!pos(exposure.nav)||exposure.cash===null||!pos(input.amount)||input.currency!==accountCurrency||input.amount>exposure.cash||!input.symbol.match(/^[A-Z0-9.\-&]{1,25}$/))return null;
    const rows=positions.map(p=>({...p}));
    const matches=rows.filter(p=>p.appSymbol===input.symbol&&p.kind==='Stock'&&p.currency===accountCurrency);
    if(rows.some(p=>p.appSymbol===input.symbol&&p.kind!=='Stock'&&['STK','ETF','FUND','MF'].includes(p.asset)))return null;
    const row=matches[0];if(matches.some(p=>!n(p.value)||p.value<0))return null;
    const existing=sum(matches.map(p=>p.value!));
    if(row){row.value=row.value!+input.amount;row.weight=pct(row.value,exposure.nav);}
    else rows.push({id:'hypothetical',symbol:input.symbol,appSymbol:input.symbol,currency:input.currency,asset:'STK',kind:'Stock',quantity:0,sector:input.sector,industry:null,value:input.amount,weight:pct(input.amount,exposure.nav)});
    const after=calculateExposure(rows,exposure.nav,exposure.cash-input.amount);
    return {before:limitStatuses(exposure,risk,limits,fresh),after:limitStatuses(after,risk,limits,fresh),symbol:input.symbol,amount:input.amount,stockWeightBefore:pct(existing,exposure.nav),stockWeightAfter:pct(existing+input.amount,exposure.nav),cashBefore:exposure.cashPct,cashAfter:after.cashPct};
}
