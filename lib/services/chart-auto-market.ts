import {parseYahoo} from './backtest-market';
import {fetchYahooFinance} from './yahoo-fetch';
import {addDays,nyDate} from '@/lib/backtest';
import {expectedSessions} from '@/lib/backtest-calendar';
import {normalizeYahooCorporateActions} from '@/lib/chart-corporate-actions';
import {jointV2Snapshots} from '@/lib/chart-ai-v2-snapshot';
import {weeklyChartBars,yahooChartBars} from '@/lib/chart-bars';
import {closingPrint,dispatchSession} from '@/lib/chart-auto-plan';

type Meta={regularMarketTime?:number};
export function confirmedChartSnapshot(symbol:string,session:string,json:unknown,now:Date){
    if(dispatchSession(now)!==session)throw Error('session_closed');
    const meta=(json as {chart?:{result?:{meta?:Meta}[]}})?.chart?.result?.[0]?.meta;
    if(!Number.isFinite(meta?.regularMarketTime)||!closingPrint(new Date(meta!.regularMarketTime!*1000),session))throw Error('awaiting_close_print');
    // Validate the provider's currency, instrument type, exchange time zone and exact current OHLC.
    const current=parseYahoo(symbol,json,session,session,now.toISOString());
    if(current.bars.length!==1||current.bars[0].date!==session)throw Error('awaiting_daily_bar');
    const full=yahooChartBars(json,5*366);
    const last=full.at(-1);
    if(!last||last.time!==session||!last.volume||nyDate(now)<session)throw Error('awaiting_daily_bar');
    const actual=current.bars[0];
    if(last.open!==actual.open||last.high!==actual.high||last.low!==actual.low||last.close!==actual.close)throw Error('daily_bar_mismatch');
    // Skip rather than construct synthetic candles for missing regular sessions.
    if(!full.length||expectedSessions(full[0].time,session).some(d=>!full.some(b=>b.time===d)))throw Error('missing_daily_history');
    const weekly=weeklyChartBars(full,1);
    return jointV2Snapshots(symbol,{source:'Yahoo Finance',currency:'USD',bars:full,calendarId:'US_REGULAR',corporateActions:normalizeYahooCorporateActions(json).filter(e=>e.date<=session)},{source:'Yahoo Finance',currency:'USD',bars:weekly},now,session);
}
export async function fetchConfirmedChart(symbol:string,session:string,now:Date){
    const q=new URLSearchParams({interval:'1d',period1:String(Date.parse(addDays(session,-5*365))/1000),period2:String(Date.parse(addDays(session,2))/1000),events:'div,splits,capitalGains',includeAdjustedClose:'true'});
    const res=await fetchYahooFinance('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol)+'?'+q,{headers:{'User-Agent':'Mozilla/5.0'},cache:'no-store',signal:AbortSignal.timeout(12000)});
    if(!res.ok)throw Error('market_provider_unavailable');
    return confirmedChartSnapshot(symbol,session,await res.json(),now);
}
