import { buildTradeStats, parseTradeStatsQuery, type TradeStatsQuery, type TradeStatsResult } from './portfolio-trade-stats';
import { matchingMonthPeriod } from './portfolio-pnl-sources';
import type { FlexDailyResult, FlexPeriod, PortfolioSnapshot } from './ibkr-flex-core';

type DayRow = [FlexDailyResult['date'], FlexDailyResult['nav'], FlexDailyResult['startingNav'], FlexDailyResult['cash'],
    FlexDailyResult['externalFlow'], FlexDailyResult['pnl'], FlexDailyResult['dailyReturn'], FlexDailyResult['returnSource'], FlexDailyResult['hasReport']];
type PeriodRow = [FlexPeriod['from'], FlexPeriod['to'], FlexPeriod['startingNav'], FlexPeriod['nav'], FlexPeriod['externalFlow'], FlexPeriod['twr']];
type BenchmarkRow = [string, number];
export type PortfolioOverview = Omit<PortfolioSnapshot, 'trades' | 'tradesTruncated' | 'logs' | 'securityPnl'>;
export type PortfolioOverviewWire = Omit<PortfolioOverview, 'days' | 'reportPeriods' | 'benchmark'> & {
    days: DayRow[]; reportPeriods: PeriodRow[]; benchmark?: BenchmarkRow[];
};
export type PortfolioCalendar = Pick<PortfolioSnapshot, 'days'> & {monthPeriod?:FlexPeriod};
export type PortfolioTrades = Pick<PortfolioSnapshot, 'trades' | 'tradesTruncated'> & { total: number; page: number };
export type PortfolioAttribution = Pick<PortfolioSnapshot, 'contributions' | 'contributionComplete' | 'securityPnl'>;
export type PortfolioSettingsLog = Pick<PortfolioSnapshot, 'logs'>;
export type PortfolioBenchmarkTicker = 'SPY' | 'QQQ';
export type PortfolioBenchmark = {ticker:PortfolioBenchmarkTicker;benchmark:NonNullable<PortfolioSnapshot['benchmark']>|null};

// Explicit projection prevents accidentally serializing execution-level or daily attribution data
// in the initial response when new fields are added to the full snapshot.
export function packPortfolioOverview(s: PortfolioSnapshot): PortfolioOverviewWire {
    return {
        connected:s.connected, account:s.account, currency:s.currency, settings:s.settings,
        lastSuccess:s.lastSuccess, lastSuccessDate:s.lastSuccessDate, lastError:s.lastError,
        positionDate:s.positionDate, positions:s.positions, coverage:s.coverage,
        days:s.days.map(d=>[d.date,d.nav,d.startingNav,d.cash,d.externalFlow,d.pnl,d.dailyReturn,d.returnSource,d.hasReport]),
        reportPeriods:s.reportPeriods.map(p=>[p.from,p.to,p.startingNav,p.nav,p.externalFlow,p.twr]),
        contributions:[...s.contributions].sort((a,b)=>Math.abs(b.amount)-Math.abs(a.amount)).slice(0,8),
        contributionComplete:s.contributionComplete,
        benchmark:s.benchmark?.map(b=>[b.date,b.adjustedClose]),
    };
}
export function unpackPortfolioOverview(w: PortfolioOverviewWire): PortfolioOverview {
    return {
        ...w,
        days:w.days.map(([date,nav,startingNav,cash,externalFlow,pnl,dailyReturn,returnSource,hasReport])=>
            ({date,nav,startingNav,cash,externalFlow,pnl,dailyReturn,returnSource,hasReport,attribution:[]})),
        reportPeriods:w.reportPeriods.map(([from,to,startingNav,nav,externalFlow,twr])=>({from,to,startingNav,nav,externalFlow,twr})),
        benchmark:w.benchmark?.map(([date,adjustedClose])=>({date,adjustedClose})),
    };
}
export const PORTFOLIO_TRADE_PAGE_SIZE = 50;
export type PortfolioDetailQuery = TradeStatsQuery | {view:'calendar';month:string} | {view:'trades';page:number;date:string;q:string} | {view:'attribution'} | {view:'settings'};

export function parsePortfolioDetailQuery(params:URLSearchParams):PortfolioDetailQuery|null {
    const view=params.get('view');
    if(view==='trade-stats')return parseTradeStatsQuery(params);
    if(view==='calendar'){
        const month=params.get('month')??'';
        return /^\d{4}-(0[1-9]|1[0-2])$/.test(month)?{view,month}:null;
    }
    if(view==='trades'){
        const raw=params.get('page')??'0',date=params.get('date')??'',q=(params.get('q')??'').trim().toUpperCase();
        if(!/^\d{1,3}$/.test(raw)||Number(raw)>199||q.length>80)return null;
        if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))return null;
        return {view,page:Number(raw),date,q};
    }
    return view==='attribution'||view==='settings'?{view}:null;
}
export function portfolioDetail(s:PortfolioSnapshot,query:PortfolioDetailQuery):PortfolioCalendar|PortfolioTrades|PortfolioAttribution|PortfolioSettingsLog|TradeStatsResult {
    if(query.view==='trade-stats')return buildTradeStats(s,query);
    if(query.view==='calendar'){const days=s.days.filter(d=>d.date.startsWith(query.month));const monthPeriod=matchingMonthPeriod(query.month,days,s.reportPeriods??[]);return monthPeriod?{days,monthPeriod}:{days};}
    if(query.view==='attribution')return {contributions:s.contributions,contributionComplete:s.contributionComplete,securityPnl:s.securityPnl};
    if(query.view==='settings')return {logs:s.logs};
    const filtered=s.trades.filter(t=>(!query.date||t.date===query.date)&&(!query.q||t.symbol.includes(query.q)||t.underlying.includes(query.q)));
    const page=Math.min(query.page,Math.max(0,Math.ceil(filtered.length/PORTFOLIO_TRADE_PAGE_SIZE)-1));
    return {trades:filtered.slice(page*PORTFOLIO_TRADE_PAGE_SIZE,(page+1)*PORTFOLIO_TRADE_PAGE_SIZE),total:filtered.length,page,tradesTruncated:s.tradesTruncated};
}
