import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { SaxesParser, type SaxesTagPlain } from 'saxes';
import type { Db } from 'mongodb';
import { ProxyAgent } from 'undici';

export const FLEX_MAX_BYTES = 8 * 1024 * 1024;
const FLEX_HOST = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/';
export type FlexKind = 'activity' | 'confirmation';
export type FlexIssue = 'invalid_xml' | 'missing_fields' | 'unsupported_account' | 'account_mismatch' | 'invalid_range' | 'invalid_config' | 'not_connected' | 'busy' | 'report_not_ready' | 'upstream_error' | 'auth_failed' | 'storage_unavailable';
export class FlexError extends Error {
    readonly code: FlexIssue;
    constructor(code: FlexIssue) { super(code); this.code=code; }
}
type Attr = Record<string, string>;
type XmlNode = { name: string; attrs: Attr; children: XmlNode[]; text: string };
type Money = number | null;
export type FlexInstrument = { conid: string; symbol: string; underlying: string; appSymbol: string | null; asset: string; currency: string; exchange: string; fx: Money; multiplier: Money; description: string };
export type FlexPosition = FlexInstrument & { quantity: number; costPrice: Money; markPrice: Money; value: Money; valueBase: Money; unrealized: Money; unrealizedBase: Money };
export type FlexTrade = FlexInstrument & { key: string; date: string; reportDate?:string; time: string; side: 'BUY' | 'SELL'; quantity: number; price: number; commission: Money; commissionCurrency: string; realizedBase: Money; netCashBase: Money; tradeID: string; execID: string; origTradeID: string; source: FlexKind; orderId?: string; openClose?: 'open' | 'close' | 'mixed'; tradeStatus?: 'cancelled' | 'corrected' };
export type FlexCash = { date: string; type: string; symbol: string; currency: string; amount: number; baseAmount: Money; transactionId: string };
export type FlexAttribution = { symbol: string; amount: number; kind: 'market' | 'income' | 'fees' | 'other'; realized?: Money; unrealized?: Money };
export type FlexDay = { date: string; nav?: Money; startingNav?: Money; cash?: Money; externalFlow?: Money; dailyReturn?: Money; positions?: FlexPosition[]; trades?: FlexTrade[]; cashTransactions?: FlexCash[]; actions?: { type: string; symbol: string; quantity: Money; amount: Money; date: string }[]; attribution?: FlexAttribution[]; performance?: FlexAttribution[]; cashBreakdown?:{label:string;amount:number}[]; warnings?: string[]; periodDaily?: boolean };
export type FlexPeriod = { from:string; to:string; startingNav:Money; nav:Money; externalFlow:Money; twr:Money; attribution?:FlexAttribution[]; performance?:FlexAttribution[]; cashBreakdown?:{label:string;amount:number}[] };
export type FlexImport = { periods:FlexPeriod[]; accountId: string; currency: string; from: string; to: string; days: FlexDay[]; kind: FlexKind };
export type FlexDailyResult = { date: string; nav: Money; startingNav: Money; cash: Money; externalFlow: Money; pnl: Money; dailyReturn: Money; returnSource: 'broker' | 'no-flow' | null; attribution: FlexAttribution[]; cashBreakdown?:{label:string;amount:number}[]; hasReport: boolean };
export type FlexSettingsInput = { token?: string; activityQueryId: string; confirmationQueryId?: string; expiresOn?: string; dailyEnabled: boolean; confirmationEnabled: boolean };
type FlexConfig = { _id: string; accountId?: string; currency?: string; sealedToken?: string; activityQueryId?: string; confirmationQueryId?: string; expiresOn?: string; dailyEnabled?: boolean; confirmationEnabled?: boolean; lastActivityAttempt?: Date; lastConfirmationAttempt?: Date; lastTradeMetadataAttempt?: Date; lastSuccess?: Date; lastSuccessDate?: string; lastError?: FlexIssue; lastActivityError?:FlexIssue; lastConfirmationError?:FlexIssue; lockId?: string; lockUntil?: Date; firstActivityDate?: string; updatedAt: Date };
type DayDoc = FlexDay & { _id: string; owner: string; accountId: string; updatedAt: Date };
type PeriodDoc = FlexPeriod & { _id:string; owner:string; accountId:string; updatedAt:Date };
type ConfirmationDoc = { _id: string; owner: string; accountId: string; date: string; trades: FlexTrade[]; updatedAt: Date };
type SyncLog = { owner: string; kind: FlexKind; at: Date; status: 'ok' | 'error'; date?: string; days?: number; trades?: number; error?: FlexIssue };
export type PortfolioSnapshot = {
    connected: boolean; account: string | null; currency: string | null; settings: { activityQueryId: string; confirmationQueryId: string; expiresOn: string; dailyEnabled: boolean; confirmationEnabled: boolean };
    lastSuccess: string | null; lastSuccessDate: string | null; lastError: FlexIssue | null; positionDate: string | null; positions: FlexPosition[] | null;
    days: FlexDailyResult[]; trades: FlexTrade[]; tradesTruncated: boolean; logs: { kind: FlexKind; at: string; status: 'ok' | 'error'; date?: string; days?: number; trades?: number; error?: FlexIssue }[];
    coverage: { from: string | null; to: string | null }; contributions: FlexAttribution[]; contributionComplete: boolean; reportPeriods: FlexPeriod[]; securityPnl:{symbol:string;realized:Money;unrealized:Money;dividends:Money;commission:Money}[];
    benchmark?: { date: string; adjustedClose: number }[];
};
export type StockPortfolio = { reportDate: string | null; currency: string | null; accountCurrency: string | null; positions: FlexPosition[]; trades: FlexTrade[]; quantity: Money; costPrice: Money; unrealizedBase: Money; valueBase: Money; realizedBase: Money; costLineAllowed: boolean };
const validId = /^[A-Za-z0-9._-]{1,80}$/;
const finite = (s: unknown): Money => {
    if (typeof s !== 'string' && typeof s !== 'number') return null;
    if (typeof s === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s.trim())) return null;
    const n = Number(s); return Number.isFinite(n) && Math.abs(n) < 1e15 ? n : null;
};
const str = (a: Attr, ...keys: string[]) => keys.map(k=>a[k]).find(v=>typeof v==='string'&&v.trim())?.trim().slice(0,300) || '';
const num = (a: Attr,...keys: string[]) => finite(str(a,...keys));
export function flexDate(raw: unknown): string | null {
    if(typeof raw!=='string')return null;
    const match = /^(\d{4})-?(\d{2})-?(\d{2})(?:$|[; T])/.exec(raw);
    if(!match)return null;
    const date = match.slice(1).join('-');
    const ms = Date.parse(date);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10)===date ? date : null;
}
const dateFrom=(a:Attr,...keys:string[])=>flexDate(str(a,...keys));
const isoToday=()=>new Date().toISOString().slice(0,10);
const currencyCode=(s:string)=>/^[A-Z]{3}$/.test(s)?s:'';
const baseValue=(value:Money,fx:Money)=>value===null||fx===null?null:value*fx;
const sumNullable=(values:Money[]):Money=>values.some(v=>v===null)?null:values.reduce<number>((n,v)=>n+(v??0),0);
const dateAdd=(date:string,d:number)=>new Date(Date.parse(date)+d*86400000).toISOString().slice(0,10);
const round=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
const isRecord=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const reportTypes = new Set(['FlexStatement','FlexQueryResponse','FlexStatements','FlexStatementResponse','FlexQueryStatement','FlexTradeConfirms','TradeConfirmations']);
function tree(xml: string): XmlNode {
    if (Buffer.byteLength(xml,'utf8')>FLEX_MAX_BYTES || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new FlexError('invalid_xml');
    const root:XmlNode={name:'root',attrs:{},children:[],text:''};const stack=[root];let count=0;
    const parser = new SaxesParser({xmlns:false});
    parser.on('doctype',()=>{throw new FlexError('invalid_xml');});
    parser.on('error',()=>{throw new FlexError('invalid_xml');});
    parser.on('opentag',(tag:SaxesTagPlain)=>{
        if (++count>150000 || stack.length>24 || Object.keys(tag.attributes).length>250) throw new FlexError('invalid_xml');
        const node:XmlNode={name:tag.name,attrs:{...tag.attributes},children:[],text:''};stack.at(-1)!.children.push(node);stack.push(node);
    });
    parser.on('closetag',()=>stack.pop());
    parser.on('text',(t)=>{const n=stack.at(-1);if(n)n.text=(n.text+t).slice(0,1000);});
    try{parser.write(xml).close();}catch{throw new FlexError('invalid_xml');}
    if(root.children.length!==1)throw new FlexError('invalid_xml');
    return root.children[0];
}
function nodes(root:XmlNode,names:string[]):XmlNode[]{
    const set=new Set(names);const result:XmlNode[]=[];const visit=(n:XmlNode)=>{if(set.has(n.name))result.push(n);for(const x of n.children)visit(x);};visit(root);return result;
}
const childText=(root:XmlNode,name:string)=>nodes(root,[name])[0]?.text.trim()||'';
function errorCode(xml:XmlNode):FlexIssue|null{
    const code=childText(xml,'ErrorCode'); const status=childText(xml,'Status').toLowerCase();
    if(!code && !['fail','failure','warn'].includes(status))return null;
    if(code==='1019'||code==='1009'||code==='1018')return 'report_not_ready';
    if(['1012','1013','1014','1015','1016','1020','1021'].includes(code))return 'auth_failed';
    return 'upstream_error';
}
function appSymbol(asset:string,symbol:string,currency:string,exchange:string):string|null{
    // Restrict automatic stock linkage to recognized currencies/listings, not arbitrary derivative symbols.
    if(asset!=='STK'&&asset!=='ETF')return null;
    let s=symbol.toUpperCase().replace(/ /g,'.');
    if(currency==='HKD'&&/^(SEHK|HKEX|HKG)/i.test(exchange)&&/^\d{1,5}$/.test(s))s=s.padStart(4,'0')+'.HK';
    else if(currency!=='USD')return null;
    if(!/^[A-Z0-9][A-Z0-9.\-&]{0,24}$/.test(s))return null;
    return s;
}
function instrument(a:Attr,base:string):FlexInstrument{
    const asset=str(a,'assetCategory','assetClass').toUpperCase();
    const symbol=str(a,'symbol').toUpperCase();
    const currency=currencyCode(str(a,'currency','currencyPrimary').toUpperCase());
    const exchange=str(a,'listingExchange','primaryExchange','exchange');
    const fx=num(a,'fxRateToBase')??(currency&&currency===base?1:null);
    const underlying=str(a,'underlyingSymbol').toUpperCase()||((asset==='STK'||asset==='ETF')?symbol:'');
    const mapped=appSymbol(asset,symbol,currency,exchange)??(asset==='OPT'?appSymbol('STK',underlying,currency,exchange):null);
    return {asset,symbol,underlying,appSymbol:mapped,currency,exchange,fx:fx!==null&&fx>0?fx:null,conid:str(a,'conid','conId'),multiplier:num(a,'multiplier'),description:str(a,'description').slice(0,150)};
}
function rowDate(a:Attr, fallback:string) {return dateFrom(a,'reportDate','tradeDate','date','dateTime','settleDateTarget')||fallback;}
const isSummary=(a:Attr)=>!str(a,'levelOfDetail')||['SUMMARY','ASSET','SYMBOL'].includes(str(a,'levelOfDetail').toUpperCase());
function parsePositions(root:XmlNode,base:string):FlexPosition[]|undefined{
    if(!nodes(root,['OpenPositions']).length)return undefined;
    const raw=nodes(root,['OpenPosition']);
    const selected=raw.filter(n=>isSummary(n.attrs));
    if(raw.length&&!selected.length)throw new FlexError('missing_fields');
    const result:FlexPosition[]=[];
    for(const n of selected){const a=n.attrs;const i=instrument(a,base);
        const quantity=num(a,'position','quantity');if(!i.symbol||!i.asset||!i.conid||!i.currency||quantity===null)throw new FlexError('missing_fields');
        if(quantity===0)continue;
        const value=num(a,'positionValue','marketValue');const unrealized=num(a,'fifoPnlUnrealized','fifoUnrealizedPnl','unrealizedPNL','unrealizedPnl');
        result.push({...i,quantity,costPrice:num(a,'costBasisPrice','costPrice'),markPrice:num(a,'markPrice','closePrice'),value,valueBase:baseValue(value,i.fx),unrealized,unrealizedBase:baseValue(unrealized,i.fx)});
    }
    return result;
}
function parseTradeRows(root:XmlNode,base:string,fallback:string,kind:FlexKind):FlexTrade[]|undefined{
    const section=nodes(root,kind==='activity'?['Trades']:['TradeConfirms','TradeConfirmations','Trades','FlexTradeConfirms']);
    const rows=nodes(root,kind==='activity'?['Trade']:['TradeConfirm','TradeConfirmation','Trade']);
    if(!section.length&&!rows.length)return undefined;
    const result:FlexTrade[]=[];
    for(const [idx,n] of rows.entries()){
        const a=n.attrs;const level=str(a,'levelOfDetail').toUpperCase();
        if(level&&!['EXECUTION','EXEC','TRADE'].includes(level))continue;
        const i=instrument(a,base), side=str(a,'buySell','side').toUpperCase(),quantity=num(a,'quantity'),price=num(a,'tradePrice','price');
        const date=dateFrom(a,'tradeDate','dateTime','date','reportDate')||fallback;
        if(!i.symbol||!i.asset||!i.currency||!i.conid||quantity===null||price===null||!(side==='BUY'||side==='SELL'))throw new FlexError('missing_fields');
        const tradeID=str(a,'tradeID','tradeId'),execID=str(a,'ibExecID','execID','ibExecId','executionID'),origTradeID=str(a,'origTradeID','origTradeId');
        // Activity report replaces the whole day, so a missing ID must not collapse two identical fills.
        const reportDate=dateFrom(a,'reportDate')||date;
        const key=execID||tradeID||str(a,'transactionID','transactionId')||'row:'+reportDate+':'+date+':'+idx;
        const commCurrency=currencyCode(str(a,'ibCommissionCurrency','commissionCurrency'))||i.currency;
        const commission=num(a,'ibCommission','commission');
        const codeTokens=str(a,'notes','codes','code','notesCodes').toUpperCase().split(/[;,\s]+/).filter(Boolean);
        const indicator=str(a,'openCloseIndicator','openClose','openCloseCode').toUpperCase().split(/[;,/\s]+/).filter(Boolean);
        const flags=indicator.length?indicator:codeTokens;
        const open=flags.includes('O')||flags.includes('OPEN'),close=flags.includes('C')||flags.includes('CLOSE');
        const openClose=open&&close?'mixed':close?'close':open?'open':undefined;
        const rawOrder=str(a,'ibOrderID','ibOrderId','orderID','orderId');
        const orderId=rawOrder&&rawOrder!=='0'?rawOrder:undefined;
        const transactionType=str(a,'transactionType').toLowerCase();
        const tradeStatus=codeTokens.includes('CA')||/cancel/.test(transactionType)?'cancelled':codeTokens.includes('CO')||/correct/.test(transactionType)?'corrected':undefined;

        result.push({...i,key,date,reportDate,time:str(a,'dateTime','tradeDateTime','tradeTime'),side,quantity:Math.abs(quantity),price,commission,commissionCurrency:commCurrency,realizedBase:baseValue(num(a,'fifoPnlRealized','realizedPnl'),i.fx),netCashBase:baseValue(num(a,'netCash'),i.fx),tradeID,execID,origTradeID,source:kind,...(orderId?{orderId}:{}),...(openClose?{openClose}:{}),...(tradeStatus?{tradeStatus}:{})});
    }
    if(rows.length&&!result.length&&kind==='activity')throw new FlexError('missing_fields');
    // A repeated authoritative execution ID is an exact duplicate, not a distinct fill.
    return [...new Map(result.map(t=>[t.key,t])).values()];
}
const depositType=(s:string)=>/^(deposits?\s*\/\s*withdrawals?|deposits?|withdrawals?|cash transfers?|incoming cash transfer|outgoing cash transfer)$/i.test(s);
function parseCash(root:XmlNode,base:string,fallback:string):FlexCash[]|undefined{
    if(!nodes(root,['CashTransactions']).length)return undefined;
    return nodes(root,['CashTransaction']).filter(n=>isSummary(n.attrs)||str(n.attrs,'levelOfDetail').toUpperCase()==='DETAIL').map(n=>{
        const a=n.attrs,currency=currencyCode(str(a,'currency','currencyPrimary')),amount=num(a,'amount'),type=str(a,'type');
        if(!type||amount===null||!currency)throw new FlexError('missing_fields');
        const fx=num(a,'fxRateToBase')??(currency===base?1:null);
        return {date:rowDate(a,fallback),type,symbol:str(a,'symbol').toUpperCase(),currency,amount,baseAmount:baseValue(amount,fx),transactionId:str(a,'transactionID','transactionId')};
    });
}
function parseAttribution(root:XmlNode):FlexAttribution[]|undefined{
    const rows=nodes(root,['MTMPerformanceSummaryUnderlying','MTMPerformanceSummaryInBase','MTMPerformanceSummary']);
    const res:FlexAttribution[]=[];
    for(const n of rows){const a=n.attrs;const sym=str(a,'underlyingSymbol','symbol').toUpperCase();
        const amount=num(a,'total','totalMtmPnl','mtmPnl','totalPnL','mtmPnlTotal','totalMTM','totalMtm');
        if(!sym||amount===null||/^(TOTAL|ALL)$/.test(sym))continue;
        res.push({symbol:sym,amount,kind:'market'});
    }
    if(!res.length)return undefined;
    const grouped=new Map<string,FlexAttribution>();for(const row of res){const prior=grouped.get(row.symbol);grouped.set(row.symbol,{...row,amount:(prior?.amount??0)+row.amount});}return [...grouped.values()];
}
function parsePerformance(root:XmlNode):FlexAttribution[]|undefined{
    const rows=nodes(root,['FIFOPerformanceSummaryUnderlying','RealizedUnrealizedPerformanceSummaryUnderlying','RealizedUnrealizedPerformanceSummaryInBase']);
    const result:FlexAttribution[]=[];
    for(const n of rows){const a=n.attrs;const symbol=str(a,'underlyingSymbol','symbol');if(!symbol||/^(TOTAL|ALL)$/i.test(symbol))continue;
        const realized=num(a,'totalRealizedPnl','fifoPnlRealized','totalRealized','realizedTotal','totalRealizedPNL','totalRealizedProfitLoss','fifoPnlRealizedTotal');
        const unrealized=num(a,'totalUnrealizedPnl','fifoPnlUnrealized','totalUnrealized','unrealizedTotal','totalUnrealizedPNL','totalUnrealizedProfitLoss','fifoPnlUnrealizedTotal');
        if(realized!==null&&unrealized!==null)result.push({symbol,amount:realized+unrealized,kind:'market',realized,unrealized});
    }
    return result.length?result:undefined;
}
function parseActions(root:XmlNode,fallback:string):FlexDay['actions'] {
    const sections=nodes(root,['CorporateActions','OptionEAE','OptionsExercisesAssignmentsExpirations','Transfers','IncomingOutgoingTradeTransfers']);
    if(!sections.length)return undefined;
    return nodes(root,['CorporateAction','OptionEAE','OptionEAERow','Transfer','IncomingOutgoingTradeTransfer']).filter(n=>str(n.attrs,'symbol','type')).map(n=>({
        date:rowDate(n.attrs,fallback),type:str(n.attrs,'type','actionType','code'),symbol:str(n.attrs,'symbol').toUpperCase(),quantity:num(n.attrs,'quantity'),amount:num(n.attrs,'proceeds','amount','marketValue'),
    }));
}
// IBKR reports some cash-only account transfers in Transfers rather than CashTransactions.
// Only accept fully dated cash records with explicit direction, positive FX and zero securities
// quantity/value; the period's official Change in NAV must independently reconcile before use.
function datedCashTransfers(rows:XmlNode[],base:string,from:string,to:string):Map<string,number>|null {
    const result=new Map<string,number>();
    for(const {attrs:a} of rows){
        const date=dateFrom(a,'reportDate','date','dateTime'), direction=str(a,'direction').toUpperCase();
        const currency=currencyCode(str(a,'currency')), fx=num(a,'fxRateToBase')??(currency===base?1:null);
        const cash=num(a,'cashTransfer');
        if(str(a,'assetCategory').toUpperCase()!=='CASH'||!date||date<from||date>to||!currency||
            fx===null||fx<=0||cash===null||!['IN','OUT'].includes(direction)||
            (direction==='IN'&&cash<0)||num(a,'quantity')!==0||num(a,'positionAmount')!==0)return null;
        const signed=(direction==='IN'?1:-1)*Math.abs(cash)*fx;
        result.set(date,(result.get(date)??0)+signed);
    }
    return result;
}
function changeNavFlow(a:Attr):Money {
    const cash=num(a,'depositsWithdrawals','depositsAndWithdrawals');
    if(cash===null)return null;
    const linking=num(a,'linkingAdjustments');
    if(linking!==null&&Math.abs(linking)>0.00001)return null;
    return cash+(num(a,'internalCashTransfers')??0)+(num(a,'assetTransfers')??0);
}
function reportTwr(a:Attr):Money{
    const value=str(a,'timeWeightedRateOfReturn','twr','timeWeightedReturn');
    const n=finite(value.replace(/%$/,''));return n===null||n < -100?null:n/100;
}
function parseNavCashBreakdown(n:Attr){
    const breakdown=[['Dividends','dividends'],['Interest','interest'],['Withholding tax','withholdingTax'],['Commissions','commissions'],['Other fees','otherFees'],['Client fees','clientFees'],['Advisor fees','advisorFees'],['Transaction tax','transactionTax'],['FX translation','forexTranslation'],['Dividend accruals','changeInDividendAccruals'],['Interest accruals','changeInInterestAccruals']];
    return breakdown.flatMap(([label,key])=>{const amount=num(n,key);return amount!==null?[{label,amount}]:[];});
}
function aggregateAttribution(rows:FlexAttribution[]|undefined,nav:Money,start:Money,flow:Money):FlexAttribution[]|undefined{
    if(!rows?.length)return undefined;
    const out=[...rows];
    if(nav!==null&&start!==null&&flow!==null){
        const residual=round(nav-start-flow-out.reduce((s,x)=>s+x.amount,0));
        if(Math.abs(residual)>=0.01)out.push({symbol:'Unallocated / FX / fees',amount:residual,kind:'other'});
    }
    return out;
}
const accountFrom=(a:Attr)=>str(a,'accountId','accountID','clientAccountID','clientAccountId');
export function parseFlexReport(xml:string,kind:FlexKind,knownCurrency?:string):FlexImport{
    const root=tree(xml);const error=errorCode(root);if(error)throw new FlexError(error);
    if(!reportTypes.has(root.name))throw new FlexError('invalid_xml');
    let statements=nodes(root,['FlexStatement']);
    if(!statements.length&&kind==='confirmation')statements=[root];
    if(!statements.length)throw new FlexError('missing_fields');
    const accountIds=new Set<string>();
    for(const n of statements){for(const a of [n.attrs,...nodes(n,['AccountInformation','TradeConfirm','TradeConfirmation','Trade','EquitySummaryByReportDateInBase','OpenPosition']).map(c=>c.attrs)]){const id=accountFrom(a);if(id)accountIds.add(id);}}
    if(accountIds.size!==1)throw new FlexError('unsupported_account');
    const accountId=[...accountIds][0];if(!validId.test(accountId))throw new FlexError('unsupported_account');
    const accountInfo=nodes(root,['AccountInformation'])[0]?.attrs??{};
    const currency=currencyCode(str(accountInfo,'currency','baseCurrency')||knownCurrency||'');
    if(!currency)throw new FlexError('missing_fields');
    const periods:FlexPeriod[]=[];const days=new Map<string,FlexDay>();const read=(date:string)=>{if(!days.has(date))days.set(date,{date});return days.get(date)!;};
    let globalFrom='',globalTo='';const statementRanges:{from:string;to:string}[]=[];
    for(const statement of statements){
        const a=statement.attrs;const tradeRows=nodes(statement,['Trade','TradeConfirm','TradeConfirmation']);
        const candidates=tradeRows.flatMap(n=>{const d=dateFrom(n.attrs,'tradeDate','dateTime','date','reportDate');return d?[d]:[];}).sort();
        const from=dateFrom(a,'fromDate','startDate')||candidates[0]||null,to=dateFrom(a,'toDate','endDate','reportDate')||candidates.at(-1)||null;
        if(!from||!to||from>to||to>dateAdd(isoToday(),1))throw new FlexError('invalid_range');
        if(statementRanges.some(p=>from<=p.to&&to>=p.from))throw new FlexError('unsupported_account');statementRanges.push({from,to});
        if(!globalFrom||from<globalFrom)globalFrom=from;if(!globalTo||to>globalTo)globalTo=to;
        const daily=from===to;
        const trades=parseTradeRows(statement,currency,to,kind);
        if(trades){const map=new Map<string,FlexTrade[]>();for(const t of trades){const bookDate=t.reportDate??t.date;const reportDate=bookDate<from||bookDate>to?to:bookDate;if(!map.has(reportDate))map.set(reportDate,[]);map.get(reportDate)!.push(t);}
            for(const [date,list] of map)read(date).trades=list;
            if(daily&&!map.has(to))read(to).trades=[];
        }
        if(kind==='confirmation')continue;
        const cash=parseCash(statement,currency,to);const cashByDate=new Map<string,FlexCash[]>();
        if(cash){for(const c of cash){if(!cashByDate.has(c.date))cashByDate.set(c.date,[]);cashByDate.get(c.date)!.push(c);}for(const [date,list] of cashByDate)read(date).cashTransactions=list;}
        const actions=parseActions(statement,to);if(actions){const map=new Map<string,NonNullable<FlexDay['actions']>>();for(const item of actions){if(!map.has(item.date))map.set(item.date,[]);map.get(item.date)!.push(item);}for(const [date,list] of map)read(date).actions=list;if(daily&&!map.has(to))read(to).actions=[];}
        const navRows=nodes(statement,['EquitySummaryByReportDateInBase','NetAssetValueSummaryInBase','NAVSummaryInBase']);
        for(const n of navRows){const r=n.attrs,date=dateFrom(r,'reportDate','date')||(daily?to:null);const nav=num(r,'total','totalNAV','netAssetValue','endingNAV','endingValue');if(!date||nav===null)continue;if(date<from||date>to)continue;const d=read(date);d.nav=nav;d.cash=num(r,'cash','totalCash','cashValue');}
        const navChangeRows=nodes(statement,['ChangeInNAV','ChangeInNAVRow']).filter(n=>num(n.attrs,'endingValue','endingNAV','endNAV')!==null);
        if(daily&&navChangeRows.length){const n=navChangeRows.at(-1)!.attrs;const d=read(to);d.periodDaily=true;d.startingNav=num(n,'startingValue','startingNAV','startNAV');d.nav=num(n,'endingValue','endingNAV','endNAV');d.externalFlow=changeNavFlow(n);
            const r=reportTwr(n);if(r!==null)d.dailyReturn=r;
            d.cashBreakdown=parseNavCashBreakdown(n);
            const mtm=parseAttribution(statement);const components:FlexAttribution[]=[...(mtm??[])];
            // MTM total may already contain commissions/dividends. Display the difference as unallocated, never double-count them.
            if(mtm?.length)d.attribution=components;
        }
        if(navChangeRows.length){
            const n=navChangeRows.at(-1)!.attrs;
            const nav=num(n,'endingValue','endingNAV','endNAV'),startingNav=num(n,'startingValue','startingNAV','startNAV'),externalFlow=changeNavFlow(n);
            periods.push({from,to,nav,startingNav,externalFlow,twr:reportTwr(n),attribution:aggregateAttribution(parseAttribution(statement),nav,startingNav,externalFlow),performance:parsePerformance(statement),cashBreakdown:parseNavCashBreakdown(n)});
            // Multiple-day range reports may only return period closing NAV, never treat the aggregate as daily.
            if(nav!==null&&read(to).nav===undefined)read(to).nav=nav;
            if(!daily&&days.get(from)?.nav!=null&&startingNav!==null)read(from).startingNav??=startingNav;
        }
        const end=read(to);const positions=parsePositions(statement,currency);if(positions!==undefined)end.positions=positions;
        if(daily&&cash!==undefined){end.cashTransactions??=[];if(end.externalFlow===undefined&&nodes(statement,['Transfers','IncomingOutgoingTradeTransfers']).length&&!nodes(statement,['Transfer','IncomingOutgoingTradeTransfer']).length)end.externalFlow=sumNullable(cash.filter(c=>depositType(c.type)).map(c=>c.baseAmount));}
        // A daily breakout only supports historical P/L if all external-flow sections are present
        // and no securities/other transfers could have escaped cash transactions.
        const transferSection=nodes(statement,['Transfers','IncomingOutgoingTradeTransfers']).length>0;
        const transferRows=nodes(statement,['Transfer','IncomingOutgoingTradeTransfer']);
        const periodChange=navChangeRows.at(-1)?.attrs;
        const brokerPeriodFlow=periodChange?changeNavFlow(periodChange):null;
        const observedCashFlow=cash!==undefined?sumNullable(cash.filter(c=>depositType(c.type)).map(c=>c.baseAmount)):null;
        const periodCashReconciles=brokerPeriodFlow!==null&&observedCashFlow!==null&&Math.abs(brokerPeriodFlow-observedCashFlow)<0.02
            &&(num(periodChange??{},'assetTransfers')??0)===0&&(num(periodChange??{},'internalCashTransfers')??0)===0;
        const cashTransfers=transferRows.length?datedCashTransfers(transferRows,currency,from,to):null;
        const cashTransfersReconcile=cashTransfers!==null&&brokerPeriodFlow!==null&&observedCashFlow!==null&&
            num(periodChange??{},'assetTransfers')===0&&
            Math.abs(brokerPeriodFlow-observedCashFlow-[...cashTransfers.values()].reduce((a,b)=>a+b,0))<0.02&&
            [...cashTransfers.keys(),...cashByDate.keys()].every(date=>date>=from&&date<=to&&days.get(date)?.nav!=null);
        if(!daily&&cash!==undefined&&(!transferRows.length&&(transferSection||periodCashReconciles)||cashTransfersReconcile)){
            for(const d of days.values())if(d.date>=from&&d.date<=to&&d.nav!==undefined){
                d.cashTransactions??=[];
                const cashFlow=sumNullable((cashByDate.get(d.date)??[]).filter(c=>depositType(c.type)).map(c=>c.baseAmount));
                d.externalFlow??=cashFlow===null?null:cashFlow+(cashTransfersReconcile?cashTransfers!.get(d.date)??0:0);
            }
        }
        if(daily){
            end.periodDaily=true;
            const r=parsePerformance(statement);if(r?.length)end.performance=r;
            if(end.attribution===undefined)end.attribution=parseAttribution(statement);
        }
        if(end.nav===undefined&&positions!==undefined)end.warnings=['NAV_missing'];
    }
    if(kind==='activity'&&![...days.values()].some(d=>d.nav!==undefined&&d.nav!==null))throw new FlexError('missing_fields');
    if(kind==='confirmation'&&!days.size)read(globalTo).trades=[];
    return {periods,accountId,currency,from:globalFrom,to:globalTo,days:[...days.values()].sort((a,b)=>a.date.localeCompare(b.date)),kind};
}

export function deriveDailyResults(days:FlexDay[]):FlexDailyResult[]{
    let prev:FlexDay|undefined;
    return [...days].filter(d=>d.nav!==undefined&&d.nav!==null).sort((a,b)=>a.date.localeCompare(b.date)).map(d=>{
        // A missing week-day can hide P&L and flows. Use broker starting NAV, else only immediately
        // consecutive report dates or a normal Friday-to-Monday gap.
        const gap=prev?(Date.parse(d.date)-Date.parse(prev.date))/86400000:0;
        const adjacent=gap===1||(gap===3&&prev&&new Date(prev.date+'T00:00:00Z').getUTCDay()===5);
        const startingNav=d.startingNav??(adjacent?prev?.nav??null:null);
        const externalFlow=d.externalFlow??null,nav=d.nav??null;
        const pnl=nav!==null&&startingNav!==null&&externalFlow!==null?round(nav-startingNav-externalFlow):null;
        const broker=d.dailyReturn!==undefined&&d.dailyReturn!==null?d.dailyReturn:null;
        const dailyReturn=broker??(pnl!==null&&externalFlow===0&&startingNav!==null&&startingNav>0?pnl/startingNav:null);
        const attribution=[...(d.attribution??[])];
        if(pnl!==null&&attribution.length){const diff=round(pnl-attribution.reduce((s,v)=>s+v.amount,0));if(Math.abs(diff)>=0.01)attribution.push({symbol:'Unallocated / FX / fees',amount:diff,kind:'other'});}
        prev=d;
        return {date:d.date,nav,startingNav,cash:d.cash??null,externalFlow,pnl,dailyReturn,returnSource:broker!==null?'broker':dailyReturn!==null?'no-flow':null,attribution,cashBreakdown:d.cashBreakdown,hasReport:true};
    });
}
function encryptionKey(){
    const secret=process.env.IBKR_FLEX_ENCRYPTION_KEY||process.env.BETTER_AUTH_SECRET||process.env.AUTH_SECRET;
    if(!secret||secret.length<32)throw new FlexError('storage_unavailable');
    return createHash('sha256').update('OpenStock IBKR Flex v1\0').update(secret).digest();
}
export function sealToken(owner:string,token:string){const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);cipher.setAAD(Buffer.from(owner));const payload=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),payload].map(b=>b.toString('base64url')).join('.');}
export function unsealToken(owner:string,encoded:string){
    try{const [iv,tag,payload]=encoded.split('.').map(s=>Buffer.from(s,'base64url'));const cipher=createDecipheriv('aes-256-gcm',encryptionKey(),iv);cipher.setAAD(Buffer.from(owner));cipher.setAuthTag(tag);return Buffer.concat([cipher.update(payload),cipher.final()]).toString('utf8');}catch{throw new FlexError('storage_unavailable');}
}
const digits=(s:unknown,max=32):s is string=>typeof s==='string'&&s.length>0&&s.length<=max&&/^\d+$/.test(s);
export function validateFlexSettings(v:unknown):FlexSettingsInput{
    if(!isRecord(v)||!digits(v.activityQueryId,15)||typeof v.dailyEnabled!=='boolean'||typeof v.confirmationEnabled!=='boolean')throw new FlexError('invalid_config');
    if(v.token!==undefined&&v.token!==''&&!digits(v.token,64))throw new FlexError('invalid_config');
    if(v.confirmationQueryId!==undefined&&v.confirmationQueryId!==''&&!digits(v.confirmationQueryId,15))throw new FlexError('invalid_config');
    if(v.confirmationEnabled&&!v.confirmationQueryId)throw new FlexError('invalid_config');
    if(v.expiresOn!==undefined&&v.expiresOn!==''&&(!flexDate(v.expiresOn)||String(v.expiresOn).length!==10))throw new FlexError('invalid_config');
    return {token:typeof v.token==='string'?v.token||undefined:undefined,activityQueryId:v.activityQueryId,confirmationQueryId:typeof v.confirmationQueryId==='string'?v.confirmationQueryId:undefined,expiresOn:typeof v.expiresOn==='string'?v.expiresOn:undefined,dailyEnabled:v.dailyEnabled,confirmationEnabled:v.confirmationEnabled};
}
export function validateRange(from:unknown,to:unknown):{from:string;to:string}|undefined{
    if(from===undefined&&to===undefined)return undefined;
    const f=flexDate(from),t=flexDate(to);
    if(!f||!t||from!==f||to!==t||f>t||t>isoToday()||(Date.parse(t)-Date.parse(f))/86400000>365)throw new FlexError('invalid_range');
    return {from:f,to:t};
}
type FetchLike=typeof fetch;
let flexProxy: { url: string; agent: ProxyAgent } | undefined;
const flexFetch: FetchLike = (input, init) => {
    const url=new URL(String(input));
    if(url.origin!==new URL(FLEX_HOST).origin||!url.pathname.startsWith(new URL(FLEX_HOST).pathname))throw new FlexError('invalid_config');
    const proxy=process.env.IBKR_FLEX_PROXY_URL?.trim();
    if(!proxy)return fetch(input,init);
    const endpoint=new URL(proxy);
    if(!['http:','https:'].includes(endpoint.protocol)||endpoint.username||endpoint.password||endpoint.pathname!=='/'||endpoint.search||endpoint.hash)throw new FlexError('invalid_config');
    if(flexProxy?.url!==proxy){
        const previous=flexProxy;
        flexProxy={url:proxy,agent:new ProxyAgent(endpoint.toString())};
        if(previous)void previous.agent.close().catch(()=>{});
    }
    const options:RequestInit & {dispatcher:ProxyAgent}={...init,redirect:'error',dispatcher:flexProxy.agent};
    return fetch(input,options);
};
export async function fetchFlexReport(token:string,queryId:string,range?:{from:string;to:string},options:{fetcher?:FetchLike;sleep?:(ms:number)=>Promise<void>;pollMs?:number[]}={}):Promise<string>{
    if(!digits(token,64)||!digits(queryId,15))throw new FlexError('invalid_config');
    const f=options.fetcher??flexFetch;const sleep=options.sleep??(ms=>new Promise(r=>setTimeout(r,ms)));
    async function request(path:'SendRequest'|'GetStatement',q:string){
        const url=new URL(path,FLEX_HOST);url.search=new URLSearchParams({t:token,q,v:'3'}).toString();
        if(path==='SendRequest'&&range){url.searchParams.set('fd',range.from.replace(/-/g,''));url.searchParams.set('td',range.to.replace(/-/g,''));}
        try{const res=await f(url,{method:'GET',headers:{'User-Agent':'OpenStock-Flex/1.0','Accept':'application/xml,text/xml'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12_000)});
            if(!res.ok)throw new FlexError(res.status===401||res.status===403?'auth_failed':'upstream_error');
            const advertised=Number(res.headers.get('content-length'));if(advertised>FLEX_MAX_BYTES)throw new FlexError('invalid_xml');
            if(!res.body)throw new FlexError('upstream_error');
            const reader=res.body.getReader();let bytes=0;const chunks:Uint8Array[]=[];try{while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>FLEX_MAX_BYTES){await reader.cancel();throw new FlexError('invalid_xml');}chunks.push(value);}
            }finally{reader.releaseLock();}
            return Buffer.concat(chunks).toString('utf8');
        }catch(e){if(e instanceof FlexError)throw e;throw new FlexError('upstream_error');}
    }
    const send=tree(await request('SendRequest',queryId));const err=errorCode(send);if(err)throw new FlexError(err);
    const reference=childText(send,'ReferenceCode');if(!digits(reference,40)||childText(send,'Status').toLowerCase()!=='success')throw new FlexError('upstream_error');
    for(const interval of options.pollMs??[1500,2500,4000,6000,9000,12000]){await sleep(interval);
        const xml=await request('GetStatement',reference);const parsed=tree(xml);const error=errorCode(parsed);if(error==='report_not_ready')continue;if(error)throw new FlexError(error);return xml;}
    throw new FlexError('report_not_ready');
}
const maskAccount=(id?:string)=>id?'••••'+id.slice(-4):null;
export function createFlexService(db:Db, options:{fetchReport?:typeof fetchFlexReport;now?:()=>Date}={}){
    const configs=db.collection<FlexConfig>('ibkr_flex_configs'),daily=db.collection<DayDoc>('ibkr_flex_daily'),periodReports=db.collection<PeriodDoc>('ibkr_flex_periods'),confirmations=db.collection<ConfirmationDoc>('ibkr_flex_confirmations'),logs=db.collection<SyncLog>('ibkr_flex_sync_logs');
    const now=options.now??(()=>new Date());const retrieve=options.fetchReport??fetchFlexReport;
    async function ensureIndexes(){await Promise.all([daily.createIndex({owner:1,date:1},{unique:true}),daily.createIndex({owner:1,'trades.appSymbol':1,date:-1}),confirmations.createIndex({owner:1,date:1},{unique:true}),confirmations.createIndex({owner:1,'trades.appSymbol':1,date:-1}),periodReports.createIndex({owner:1,from:1,to:1},{unique:true}),logs.createIndex({owner:1,at:-1}),logs.createIndex({at:1},{expireAfterSeconds:180*86400})]);}
    async function lease(owner:string){
        const id=randomUUID(),time=now();
        await configs.updateOne({_id:owner},{$setOnInsert:{updatedAt:time}},{upsert:true});
        const result=await configs.findOneAndUpdate({_id:owner,$or:[{lockUntil:{$lte:time}},{lockUntil:{$exists:false}}]},{$set:{lockId:id,lockUntil:new Date(time.valueOf()+180000)}},{returnDocument:'after'});
        if(!result)throw new FlexError('busy');
        return {id,config:result,release:()=>configs.updateOne({_id:owner,lockId:id},{$unset:{lockId:'',lockUntil:''}})};
    }
    async function save(owner:string,input:FlexSettingsInput){
        const l=await lease(owner);try{
            if(!input.token&&!l.config.sealedToken)throw new FlexError('invalid_config');
            const sealedToken=input.token?sealToken(owner,input.token):l.config.sealedToken!;
            await configs.updateOne({_id:owner,lockId:l.id},{$set:{sealedToken,activityQueryId:input.activityQueryId,confirmationQueryId:input.confirmationQueryId||'',expiresOn:input.expiresOn||'',dailyEnabled:input.dailyEnabled,confirmationEnabled:input.confirmationEnabled,updatedAt:now()},$unset:{lastError:'',lastActivityError:'',lastConfirmationError:'',lastActivityAttempt:'',lastConfirmationAttempt:''}});
        }finally{await l.release();}
    }
    async function disconnect(owner:string){const l=await lease(owner);try{await configs.updateOne({_id:owner,lockId:l.id},{$set:{dailyEnabled:false,confirmationEnabled:false,updatedAt:now()},$unset:{sealedToken:'',lastError:'',lastActivityError:'',lastConfirmationError:''}});}finally{await l.release();}}
    async function persist(owner:string,l:{id:string;config:FlexConfig},report:FlexImport){
        if(l.config.accountId&&l.config.accountId!==report.accountId)throw new FlexError('account_mismatch');
        if(l.config.currency&&l.config.currency!==report.currency)throw new FlexError('account_mismatch');
        await configs.updateOne({_id:owner,lockId:l.id},{$set:{accountId:report.accountId,currency:report.currency,updatedAt:now()}});
        for(const item of report.days){
            const id=owner+':'+item.date;
            if(report.kind==='confirmation'){
                if(item.trades===undefined)continue;
                await confirmations.updateOne({_id:id,owner},{$set:{date:item.date,owner,accountId:report.accountId,trades:item.trades,updatedAt:now()}},{upsert:true});
            }else{
                // Undefined means the template didn't include the section; don't erase an authoritative earlier daily report.
                const previous=await daily.findOne({_id:id,owner},{projection:{periodDaily:1}});
                const data=Object.fromEntries(Object.entries(item).filter(([k,v])=>v!==undefined&&!(previous?.periodDaily&&!item.periodDaily&&['nav','startingNav','externalFlow','dailyReturn','cash','attribution','performance','cashBreakdown','periodDaily'].includes(k))));
                await daily.updateOne({_id:id,owner},{$set:{...data,owner,accountId:report.accountId,date:item.date,updatedAt:now()}},{upsert:true});
            }
        }
        if(report.kind==='activity'){
            for(const period of report.periods){
                const id=owner+':'+period.from+':'+period.to;
                // Period rows are never inserted into daily attribution, and exact-range reruns replace instead of add.
                await periodReports.replaceOne({_id:id,owner},{...period,owner,accountId:report.accountId,updatedAt:now()},{upsert:true});
            }
        }
        const maxDate=await daily.find({owner,nav:{$ne:null,$exists:true}}).sort({date:-1}).limit(1).next();
        const minDate=await daily.find({owner,nav:{$ne:null,$exists:true}}).sort({date:1}).limit(1).next();
        const updates:Partial<FlexConfig>={lastSuccess:now(),updatedAt:now()};if(maxDate)updates.lastSuccessDate=maxDate.date;if(minDate)updates.firstActivityDate=minDate.date;
        const otherError=report.kind==='activity'?l.config.lastConfirmationError:l.config.lastActivityError;
        await configs.updateOne({_id:owner,lockId:l.id},{$set:{...updates,...(otherError?{lastError:otherError}:{})},$unset:{[report.kind==='activity'?'lastActivityError':'lastConfirmationError']:'',...(!otherError?{lastError:''}:{})}});
        const summary={kind:report.kind,at:now(),status:'ok' as const,date:report.to,days:report.days.length,trades:report.days.reduce((sum,d)=>sum+(d.trades?.length??0),0)};
        await logs.insertOne({owner,...summary});return summary;
    }
    async function run(owner:string,kind:FlexKind,range?:{from:string;to:string},xml?:string){
        const l=await lease(owner);try{
            if(!xml){const queryId=kind==='activity'?l.config.activityQueryId:l.config.confirmationQueryId;
                if(!queryId||!l.config.sealedToken)throw new FlexError('not_connected');
                if(l.config.expiresOn&&l.config.expiresOn<isoToday())throw new FlexError('auth_failed');
                const attempt=kind==='activity'?'lastActivityAttempt':'lastConfirmationAttempt';
                // A single job/owner at least six seconds apart to stay under IBKR pacing.
                const previous=l.config[attempt];if(previous&&now().valueOf()-previous.valueOf()<6000)throw new FlexError('busy');
                await configs.updateOne({_id:owner,lockId:l.id},{$set:{[attempt]:now()}});
                xml=await retrieve(unsealToken(owner,l.config.sealedToken),queryId,range);
            }
            const report=parseFlexReport(xml,kind,l.config.currency);
            if(range&&(report.from<range.from||report.to>range.to))throw new FlexError('invalid_range');
            return await persist(owner,l,report);
        }catch(error){const code=error instanceof FlexError?error.code:'storage_unavailable';
            // Only fixed error codes; never raw upstream bytes, token-bearing URLs or account identity.
            await configs.updateOne({_id:owner,lockId:l.id},{$set:{lastError:code,[kind==='activity'?'lastActivityError':'lastConfirmationError']:code,updatedAt:now()}}).catch(()=>null);
            await logs.insertOne({owner,kind,at:now(),status:'error',error:code}).catch(()=>null);
            throw new FlexError(code);
        }finally{await l.release();}
    }
    async function refreshTradeMetadata(owner:string,range:{from:string;to:string}){
        // Enrich existing activity fills only. Never replace history, NAV, realized P&L or positions.
        if(!validateRange(range.from,range.to))throw new FlexError('invalid_range');
        const l=await lease(owner);
        try{
            const c=l.config;if(!c.accountId||!c.activityQueryId||!c.sealedToken)throw new FlexError('not_connected');
            if(c.expiresOn&&c.expiresOn<isoToday())throw new FlexError('auth_failed');
            const last=Math.max(c.lastTradeMetadataAttempt?.valueOf()??0,c.lastActivityAttempt?.valueOf()??0,c.lastConfirmationAttempt?.valueOf()??0);
            if(now().valueOf()-last<6000)throw new FlexError('busy');
            await configs.updateOne({_id:owner,lockId:l.id},{$set:{lastTradeMetadataAttempt:now()}});
            const fresh=parseFlexReport(await retrieve(unsealToken(owner,c.sealedToken),c.activityQueryId,range),'activity',c.currency);
            if(fresh.accountId!==c.accountId||fresh.currency!==c.currency)throw new FlexError('account_mismatch');
            if(fresh.from<range.from||fresh.to>range.to)throw new FlexError('invalid_range');
            const index=new Map<string,FlexTrade|null>();
            for(const t of fresh.days.flatMap(d=>d.trades??[])){
                for(const id of [t.execID&&'e:'+t.execID,t.tradeID&&'t:'+t.tradeID].filter(Boolean)){
                    const previous=index.get(id);index.set(id,previous===undefined||previous===t?t:null);
                }
            }
            const rows=await daily.find({owner,accountId:c.accountId,date:{$gte:range.from,$lte:range.to},trades:{$exists:true}},{projection:{date:1,trades:1,updatedAt:1}}).toArray();
            let matched=0,updated=0,unmatched=0,conflicts=0;
            for(const day of rows){
                let changed=0;
                const enriched=(day.trades??[]).map(old=>{
                    const ids=[old.execID&&'e:'+old.execID,old.tradeID&&'t:'+old.tradeID].filter(Boolean);
                    const values=[...new Set(ids.map(id=>index.get(id)).filter(v=>v!==undefined))];
                    if(values.length!==1||!values[0]){if(values.length)conflicts++;else unmatched++;return old;}
                    const next=values[0];
                    if((old.execID&&next.execID&&old.execID!==next.execID)||(old.tradeID&&next.tradeID&&old.tradeID!==next.tradeID)||
                        old.conid!==next.conid||old.date!==next.date||old.side!==next.side||old.quantity!==next.quantity||old.price!==next.price||old.currency!==next.currency||
                        (old.realizedBase===null||next.realizedBase===null?old.realizedBase!==next.realizedBase:Math.abs(old.realizedBase-next.realizedBase)>0.005)){conflicts++;return old;}
                    const metadata={orderId:next.orderId,openClose:next.openClose,tradeStatus:next.tradeStatus,origTradeID:next.origTradeID&&next.origTradeID!=='0'?next.origTradeID:undefined};
                    if(Object.entries(metadata).some(([k,v])=>v&&old[k as keyof FlexTrade]&&old[k as keyof FlexTrade]!=='0'&&old[k as keyof FlexTrade]!==v)){conflicts++;return old;}
                    matched++;
                    const additions=Object.fromEntries(Object.entries(metadata).filter(([k,v])=>v&&(!old[k as keyof FlexTrade]||old[k as keyof FlexTrade]==='0')));
                    if(!Object.keys(additions).length)return old;
                    changed++;return {...old,...additions};
                });
                if(changed){
                    const result=await daily.updateOne({_id:day._id,owner,accountId:c.accountId,updatedAt:day.updatedAt},{$set:{trades:enriched}});
                    if(result.matchedCount===1)updated+=changed;else conflicts+=changed;
                }
            }
            return {matched,updated,unmatched,conflicts,reportFrom:fresh.from,reportTo:fresh.to};
        }catch(error){throw new FlexError(error instanceof FlexError?error.code:'storage_unavailable');}finally{await l.release();}
    }
    function dedupTrades(activity:DayDoc[],confirm:ConfirmationDoc[]){
        const officialDates=new Set(activity.filter(d=>d.trades!==undefined).map(d=>d.date));
        // EOD activity data wins, including an explicitly empty trades section.
        const rows=[...confirm.filter(d=>!officialDates.has(d.date)).flatMap(d=>d.trades),...[...activity].sort((a,b)=>a.date.localeCompare(b.date)).flatMap(d=>d.trades??[])];
        return [...new Map(rows.map(t=>[(t.execID||t.tradeID)?t.key:t.date+':'+t.key,t])).values()].sort((a,b)=>b.date.localeCompare(a.date)||b.time.localeCompare(a.time));
    }
    async function snapshot(owner:string):Promise<PortfolioSnapshot>{
        const c=await configs.findOne({_id:owner});
        const [d,cs,history,rawPeriods]=await Promise.all([daily.find({owner}).sort({date:-1}).limit(4000).toArray(),confirmations.find({owner}).sort({date:-1}).limit(90).toArray(),logs.find({owner}).sort({at:-1}).limit(20).toArray(),periodReports.find({owner}).sort({from:1,to:-1}).limit(4000).toArray()]);
        const positionDay=d.find(x=>x.positions!==undefined);const trades=dedupTrades(d,cs);
        const days=deriveDailyResults(d),totals=new Map<string,FlexAttribution>();
        const official=d.filter(x=>x.nav!==undefined&&x.nav!==null);
        const reportPeriods=rawPeriods.map(({from,to,startingNav,nav,externalFlow,twr,attribution,performance,cashBreakdown})=>({from,to,startingNav,nav,externalFlow,twr,attribution,performance,cashBreakdown}));
        // Pick non-overlapping authoritative MTM periods, preferring broad coverage. Then add daily
        // details outside those periods. Overlapping partial imports are marked incomplete, never summed twice.
        const selected:FlexPeriod[]=[];for(const p of reportPeriods.filter(p=>p.attribution?.length)){if(!selected.some(x=>p.from<=x.to&&p.to>=x.from))selected.push(p);}
        const covered=(day:FlexDay)=>selected.some(p=>day.date>=p.from&&day.date<=p.to);
        const add=(a:FlexAttribution)=>{const old=totals.get(a.symbol);totals.set(a.symbol,{...a,amount:(old?.amount??0)+a.amount});};
        selected.forEach(p=>p.attribution?.forEach(add));
        for(const day of official)if(!covered(day))deriveDailyResults([day])[0]?.attribution.forEach(add);
        // Realized from execution-level report fields, unrealized from the latest open-position report,
        // dividends/commissions only where the reporting currency conversion is known.
        const securities=new Map<string,{symbol:string;realized:Money;unrealized:Money;dividends:Money;commission:Money}>();
        const row=(symbol:string)=>{if(!securities.has(symbol))securities.set(symbol,{symbol,realized:0,unrealized:0,dividends:0,commission:0});return securities.get(symbol)!;};
        const plus=(a:Money,b:Money):Money=>a===null||b===null?null:a+b;
        for(const t of trades.filter(x=>x.source==='activity')){const v=row(t.underlying||t.symbol);v.realized=plus(v.realized,t.realizedBase);v.commission=plus(v.commission,baseValue(t.commission,t.commissionCurrency===c?.currency?1:t.commissionCurrency===t.currency?t.fx:null));}
        for(const p of positionDay?.positions??[]){const v=row(p.underlying||p.symbol);v.unrealized=plus(v.unrealized,p.unrealizedBase);}
        for(const day of d)for(const cash of day.cashTransactions??[])if(cash.symbol&&/dividend|payment in lieu|withholding tax/i.test(cash.type)){const v=row(cash.symbol);v.dividends=plus(v.dividends,cash.baseAmount);}

        return {connected:!!c?.sealedToken,account:maskAccount(c?.accountId),currency:c?.currency??null,settings:{activityQueryId:c?.activityQueryId??'',confirmationQueryId:c?.confirmationQueryId??'',expiresOn:c?.expiresOn??'',dailyEnabled:c?.dailyEnabled??true,confirmationEnabled:c?.confirmationEnabled??false},lastSuccess:c?.lastSuccess?.toISOString()??null,lastSuccessDate:c?.lastSuccessDate??null,lastError:c?.lastError??null,positionDate:positionDay?.date??null,positions:positionDay?.positions??null,days,trades:trades.slice(0,10000),tradesTruncated:trades.length>10000,logs:history.map(({kind,at,status,date,days,trades,error})=>({kind,at:at.toISOString(),status,date,days,trades,error})),coverage:{from:days[0]?.date??null,to:days.at(-1)?.date??null},contributions:[...totals.values()].sort((a,b)=>Math.abs(b.amount)-Math.abs(a.amount)),contributionComplete:official.length>0&&official.every(day=>covered(day)||day.attribution!==undefined),reportPeriods:reportPeriods.map(({from,to,startingNav,nav,externalFlow,twr,attribution,cashBreakdown})=>({from,to,startingNav,nav,externalFlow,twr,attribution,cashBreakdown})),securityPnl:[...securities.values()].sort((a,b)=>Math.abs((b.realized??0)+(b.unrealized??0))-Math.abs((a.realized??0)+(a.unrealized??0)))};
    }
    async function stock(owner:string,symbol:string):Promise<StockPortfolio|null>{
        // Read only user's latest position snapshot and matching trades, not other accounts.
        const c=await configs.findOne({_id:owner});if(!c?.accountId)return null;
        const [positionDay,activity,confirm]=await Promise.all([daily.find({owner,positions:{$exists:true}}).sort({date:-1}).limit(1).next(),daily.find({owner,trades:{$elemMatch:{appSymbol:symbol}}},{projection:{date:1,trades:1}}).sort({date:-1}).limit(2000).toArray(),confirmations.find({owner,trades:{$elemMatch:{appSymbol:symbol}}}).sort({date:-1}).limit(90).toArray()]);
        const positions=(positionDay?.positions??[]).filter(p=>p.appSymbol===symbol);const officialDates=await daily.find({owner,date:{$in:confirm.map(x=>x.date)},trades:{$exists:true}},{projection:{date:1}}).toArray();
        const existing=new Set(activity.map(x=>x.date));for(const d of officialDates)if(!existing.has(d.date))activity.push({...d,trades:[]});
        const trades=dedupTrades(activity,confirm).filter(t=>t.appSymbol===symbol).slice(0,1500);
        if(!positions.length&&!trades.length)return null;
        const equity=positions.filter(p=>p.asset==='STK'||p.asset==='ETF');
        const quantity=equity.length?equity.reduce((s,p)=>s+p.quantity,0):null;
        const oneCurrency=new Set(equity.map(p=>p.currency)).size===1,oneConid=new Set(equity.map(p=>p.conid)).size===1;
        const costPrice=quantity!==null&&quantity!==0&&oneConid&&oneCurrency&&equity.every(p=>p.costPrice!==null&&Math.sign(p.quantity)===Math.sign(quantity))?equity.reduce((s,p)=>s+p.quantity*p.costPrice!,0)/quantity:null;
        // Current broker cost plotted only when one instrument/currency is unambiguous; historical fills use dates.
        return {reportDate:positionDay?.date??null,currency:oneCurrency?equity[0]?.currency??null:null,accountCurrency:c?.currency??null,positions,trades,quantity,costPrice,unrealizedBase:equity.length?sumNullable(equity.map(p=>p.unrealizedBase)):null,valueBase:equity.length?sumNullable(equity.map(p=>p.valueBase)):null,realizedBase:trades.length?sumNullable(trades.filter(t=>t.source==='activity').map(t=>t.realizedBase)):null,costLineAllowed:costPrice!==null&&costPrice>0};
    }
    async function tick(){
        const time=now();const sh=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23',weekday:'short'}).formatToParts(time);
        const part=(k:string)=>sh.find(p=>p.type===k)?.value??'';const hour=Number(part('hour'));
        const ny=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',hour:'numeric',hourCycle:'h23'}).formatToParts(time);const usDay=ny.find(p=>p.type==='weekday')?.value,usHour=Number(ny.find(p=>p.type==='hour')?.value);
        const day=part('year')+'-'+part('month')+'-'+part('day');const candidates=await configs.find({sealedToken:{$exists:true},$or:[{dailyEnabled:true},{confirmationEnabled:true}]}).limit(100).toArray();const results:Record<string,number>={};
        const record=(key:string)=>results[key]=(results[key]??0)+1;
        for(const c of candidates){
            if(c.expiresOn&&c.expiresOn<day){await configs.updateOne({_id:c._id},{$set:{lastError:'auth_failed'}});record('expired');continue;}
            const activityDue=c.dailyEnabled&&c.lastActivityAttempt?.toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'})!==day;
            const retryDue=c.dailyEnabled&&!!c.lastActivityAttempt&&['report_not_ready','upstream_error'].includes(c.lastActivityError??'')&&time.valueOf()-c.lastActivityAttempt.valueOf()>3600000;
            if(hour>=9&&hour<21&&(activityDue||retryDue)){try{await run(c._id,'activity');record('activity_ok');}catch(e){record(e instanceof FlexError?e.code:'error');}}
            else if(c.confirmationEnabled&&c.confirmationQueryId&&!['Sat','Sun'].includes(usDay??'')&&usHour>=4&&usHour<21&&(!c.lastConfirmationAttempt||time.valueOf()-c.lastConfirmationAttempt.valueOf()>=900000)){
                try{await run(c._id,'confirmation');record('confirmation_ok');}catch(e){record(e instanceof FlexError?e.code:'error');}}
        }
        return results;
    }
    return {ensureIndexes,save,disconnect,run,refreshTradeMetadata,snapshot,stock,tick};
}
