import type { FlexTrade, PortfolioSnapshot } from './ibkr-flex-core';
import { addDays, periods, type PortfolioPeriod } from './portfolio-math';

export type TradeStatsMode='auto'|'orders'|'executions';
export type TradeStatsAsset='all'|'stocks'|'options'|'other';
export type TradeStatsGroup='asset'|'symbol'|'month';
export type TradeStatsQuery={view:'trade-stats';period:PortfolioPeriod;asset:TradeStatsAsset;symbol:string;group:TradeStatsGroup;mode:TradeStatsMode;detail:string;page:number};
export type ClosedRecord={date:string;symbol:string;underlying:string;asset:Exclude<TradeStatsAsset,'all'>;side:FlexTrade['side'];pnl:number;fills:number};
export type TradeStatsMetrics={count:number;wins:number;losses:number;breakEven:number;winRate:number|null;payoff:number|null;profitFactor:number|null;expectancy:number|null;avgWin:number|null;avgLoss:number|null;grossProfit:number;grossLoss:number;netPnl:number|null};
export type TradeStatsRow={key:string;label:string;metrics:TradeStatsMetrics};
export type TradeStatsResult={
    mode:Exclude<TradeStatsMode,'auto'>;
    summary:TradeStatsMetrics;
    breakdown:TradeStatsRow[];
    symbols:string[];
    from:string|null;to:string|null;
    quality:{activityExecutions:number;orderRecords:number;executionRecords:number;missingOrder:number;unknownClose:number;missingPnl:number;unresolvedCorrections:number;skippedOrders:number;truncated:boolean;partial:boolean};
    detail:{key:string;label:string;rows:ClosedRecord[];total:number;page:number}|null;
};
const PAGE_SIZE=50;
const assetClass=(t:FlexTrade):ClosedRecord['asset']=>t.asset==='STK'||t.asset==='ETF'?'stocks':t.asset==='OPT'||t.asset==='FOP'?'options':'other';
const underlying=(t:FlexTrade)=>t.underlying||t.symbol;
const assetNames:Record<ClosedRecord['asset'],string>={stocks:'Stocks / ETFs',options:'Options',other:'Other'};
const hasPnl=(t:FlexTrade)=>typeof t.realizedBase==='number'&&Number.isFinite(t.realizedBase);
const exactClose=(t:FlexTrade)=>t.openClose==='close'||t.openClose==='mixed';
const isClosing=(t:FlexTrade)=>exactClose(t)||(!t.openClose&&hasPnl(t)&&t.realizedBase!==0);
const knownOpen=(t:FlexTrade)=>t.openClose==='open'&&(!hasPnl(t)||t.realizedBase===0);
// IDs are only used on the server. Do not include them in returned records.
const orderKey=(t:FlexTrade)=>t.orderId?JSON.stringify([t.orderId,t.conid,t.side]):null;
const currencyRounder=(currency:string|null)=>{
    let decimals=2;try{decimals=new Intl.NumberFormat('en',{style:'currency',currency:currency??'USD'}).resolvedOptions().maximumFractionDigits??2;}catch{}
    const factor=10**decimals;return (value:number)=>Math.sign(value)*Math.round((Math.abs(value)+Number.EPSILON)*factor)/factor||0;
};
export function parseTradeStatsQuery(params:URLSearchParams):TradeStatsQuery|null{
    const period=params.get('period')??'ALL',asset=params.get('asset')??'all',group=params.get('group')??'asset',mode=params.get('mode')??'auto';
    const symbol=(params.get('symbol')??'').trim().toUpperCase(),detail=(params.get('detail')??'').trim(),page=params.get('page')??'0';
    if(!periods.includes(period as PortfolioPeriod)||!['all','stocks','options','other'].includes(asset)||!['asset','symbol','month'].includes(group)||!['auto','orders','executions'].includes(mode))return null;
    if(symbol.length>150||detail.length>150||/[\u0000-\u001f\u007f]/.test(symbol+detail)||!/^\d{1,3}$/.test(page)||Number(page)>199)return null;
    return {view:'trade-stats',period:period as PortfolioPeriod,asset:asset as TradeStatsAsset,symbol,group:group as TradeStatsGroup,mode:mode as TradeStatsMode,detail,page:Number(page)};
}
export function tradeStatsMetrics(rows:ClosedRecord[]):TradeStatsMetrics{
    let wins=0,losses=0,breakEven=0,grossProfit=0,grossLoss=0;
    for(const row of rows){if(row.pnl>0){wins++;grossProfit+=row.pnl;}else if(row.pnl<0){losses++;grossLoss-=row.pnl;}else breakEven++;}
    const count=rows.length,avgWin=wins?grossProfit/wins:null,avgLoss=losses?grossLoss/losses:null,netPnl=count?grossProfit-grossLoss:null;
    return {count,wins,losses,breakEven,winRate:count?wins/count*100:null,payoff:avgWin!==null&&avgLoss!==null&&avgLoss>0?avgWin/avgLoss:null,profitFactor:grossLoss>0?grossProfit/grossLoss:null,expectancy:netPnl!==null?netPnl/count:null,avgWin,avgLoss,grossProfit,grossLoss,netPnl};
}
function collectRecords(raw:FlexTrade[],currency:string|null){
    // Prefer authoritative Activity rows and deduplicate by stable execution/trade ID.
    // A cancelled/corrected report can contain both the original and the reversal.
    const trades=[...new Map(raw.filter(t=>t.source==='activity').map(t=>[t.execID||t.tradeID||t.date+':'+t.key,t])).values()];
    const replaced=new Set(trades.filter(t=>t.origTradeID&&t.origTradeID!==t.tradeID&&(t.tradeStatus||t.origTradeID!=='0')).map(t=>t.origTradeID));
    const unresolved=new Set<FlexTrade>();
    for(const t of trades)if((t.tradeStatus||t.origTradeID&&t.origTradeID!=='0'&&t.origTradeID!==t.tradeID)&&(!t.origTradeID||t.origTradeID==='0'||t.origTradeID===t.tradeID||!t.tradeStatus))unresolved.add(t);
    // If the broker identifies a correction or cancellation without the original,
    // conservatively exclude its whole order and flag the omission.
    const unresolvedIds=new Set([...unresolved].map(t=>t.origTradeID).filter(id=>id&&id!=='0'));
    const uncertainKeys=new Set([...unresolved,...trades.filter(t=>unresolvedIds.has(t.tradeID))].flatMap(t=>{const k=orderKey(t);return k?[k]:[];}));
    const active=trades.filter(t=>!replaced.has(t.tradeID)&&t.tradeStatus!=='cancelled'&&!unresolved.has(t));
    const grouped=new Map<string,FlexTrade[]>();
    for(const t of active){const k=orderKey(t);if(k){const list=grouped.get(k)??[];list.push(t);grouped.set(k,list);}}
    const round=currencyRounder(currency);
    const make=(fills:FlexTrade[]):ClosedRecord=>{
        const last=[...fills].sort((a,b)=>b.date.localeCompare(a.date)||b.time.localeCompare(a.time))[0];
        return {date:last.date,symbol:last.symbol,underlying:underlying(last),asset:assetClass(last),side:last.side,pnl:round(fills.reduce((n,t)=>n+t.realizedBase!,0)),fills:fills.length};
    };
    const orders:ClosedRecord[]=[],skipped:Pick<ClosedRecord,'date'|'asset'|'underlying'>[]=[];
    for(const [key,fills] of grouped){
        const closing=fills.filter(isClosing);
        if(!closing.length)continue;
        // Do not report a partially verified order. Keep the omission count by its closing date.
        if(uncertainKeys.has(key)||fills.some(t=>!knownOpen(t)&&!hasPnl(t))||fills.some(t=>t.openClose==='open'&&hasPnl(t)&&t.realizedBase!==0)){
            const last=[...closing].sort((a,b)=>b.date.localeCompare(a.date))[0];
            skipped.push({date:last.date,asset:assetClass(last),underlying:underlying(last)});continue;
        }
        orders.push(make(closing));
    }
    const executions=active.filter(t=>isClosing(t)&&hasPnl(t)&&!uncertainKeys.has(orderKey(t)??'')).map(t=>make([t]));
    return {trades,active,orders,executions,skipped,unresolved:[...unresolved]};
}
export function buildTradeStats(s:Pick<PortfolioSnapshot,'trades'|'tradesTruncated'|'coverage'|'currency'>,q:TradeStatsQuery):TradeStatsResult{
    const {trades,active,orders,executions,skipped,unresolved}=collectRecords(s.trades,s.currency);
    const allDates=trades.map(t=>t.date).sort();
    const to=[s.coverage.to,allDates.at(-1)].filter((x):x is string=>!!x).sort().at(-1)??null;
    const first=[s.coverage.from,allDates[0]].filter((x):x is string=>!!x).sort()[0]??null;
    const from=to&&q.period!=='ALL'?(q.period==='YTD'?to.slice(0,4)+'-01-01':addDays(to,-(q.period==='1M'?30:q.period==='3M'?90:365))):first;
    const mode=q.mode==='auto'?(orders.length?'orders':'executions'):q.mode;
    const dateMatch=(date:string)=>(!from||date>=from)&&(!to||date<=to);
    const match=(a:ClosedRecord['asset'],symbol:string,date:string)=>(q.asset==='all'||a===q.asset)&&(!q.symbol||symbol===q.symbol)&&dateMatch(date);
    const tradeMatch=(t:FlexTrade)=>match(assetClass(t),underlying(t),t.date);
    const orderRecords=orders.filter(t=>match(t.asset,t.underlying,t.date)),executionRecords=executions.filter(t=>match(t.asset,t.underlying,t.date));
    const selected=(mode==='orders'?orderRecords:executionRecords).sort((a,b)=>b.date.localeCompare(a.date)||a.symbol.localeCompare(b.symbol)||b.pnl-a.pnl);
    const grouped=new Map<string,ClosedRecord[]>();
    for(const t of selected){const key=q.group==='asset'?t.asset:q.group==='symbol'?t.underlying:t.date.slice(0,7);const list=grouped.get(key)??[];list.push(t);grouped.set(key,list);}
    const label=(key:string)=>q.group==='asset'?assetNames[key as ClosedRecord['asset']]??key:key;
    const breakdown=[...grouped].map(([key,rows])=>({key,label:label(key),metrics:tradeStatsMetrics(rows)})).sort((a,b)=>q.group==='month'?b.key.localeCompare(a.key):b.metrics.count-a.metrics.count||a.label.localeCompare(b.label));
    const matching=active.filter(tradeMatch),missingOrder=matching.filter(t=>isClosing(t)&&!t.orderId).length;
    const unknownClose=matching.filter(t=>!t.openClose&&(!hasPnl(t)||t.realizedBase===0)).length;
    const missingPnl=matching.filter(t=>!knownOpen(t)&&(!hasPnl(t)||t.openClose==='open'&&t.realizedBase!==0)).length;
    const unresolvedCorrections=unresolved.filter(tradeMatch).length;
    const skippedOrders=skipped.filter(t=>match(t.asset,t.underlying,t.date)).length;
    const partial=!!(unknownClose||missingPnl||unresolvedCorrections||s.tradesTruncated||mode==='orders'&&(missingOrder||skippedOrders));
    const detailRows=q.detail?grouped.get(q.detail)??[]:null;
    const page=detailRows?Math.min(q.page,Math.max(0,Math.ceil(detailRows.length/PAGE_SIZE)-1)):0;
    return {mode,summary:tradeStatsMetrics(selected),breakdown,symbols:[...new Set(trades.map(underlying))].sort(),from,to,quality:{activityExecutions:matching.length,orderRecords:orderRecords.length,executionRecords:executionRecords.length,missingOrder,unknownClose,missingPnl,unresolvedCorrections,skippedOrders,truncated:s.tradesTruncated,partial},detail:detailRows?{key:q.detail,label:label(q.detail),rows:detailRows.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE),total:detailRows.length,page}:null};
}
