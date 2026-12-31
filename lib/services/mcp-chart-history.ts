import { chartWeekStartsOn, weeklyChartBars } from '@/lib/chart-bars';
import type { ChartPatternInput } from '@/lib/chart-patterns';
import { formatSymbolForTradingView } from '@/lib/utils';
import { getChartHistory, getHistoricalUsChartHistory } from '@/lib/services/chart-history';
import { DomainError } from '@/lib/services/errors';
import { expectedSessions, expectedSession } from '@/lib/backtest-calendar';
import { symbolSchema } from '@/lib/backtest';
import { z } from 'zod';

type CandleRequest = Pick<ChartPatternInput, 'symbol' | 'timeframe'> & {
    limit: number;
    from?: string;
    to?: string;
};

async function loadCandles(symbol: string, timeframe: CandleRequest['timeframe'],longHistory=false) {
    const history = await (longHistory?getChartHistory(symbol,true):getChartHistory(symbol));
    if (!history) throw new DomainError('NOT_FOUND', 'No candle history is available for this symbol');
    const weekStart = chartWeekStartsOn(formatSymbolForTradingView(symbol));
    return {
        source: history.source, currency: history.currency ?? null,
        bars: timeframe === '1w' ? weeklyChartBars(history.bars, weekStart) : history.bars,
    };
}

export async function getCandles({ symbol, timeframe, limit, from, to }: CandleRequest) {
    const { bars, source, currency } = await loadCandles(symbol, timeframe);
    const matching = bars.filter(({ time }) => (!from || time >= from) && (!to || time <= to));
    return { symbol, timeframe, source, currency, bars: matching.slice(-limit), hasMore: matching.length > limit };
}

// Derive both periods from one provider response, avoiding mismatched dates or adjustment bases.
export async function getJointChartCandles(symbol:string,limit:number) {
    const history=await (limit>120?getChartHistory(symbol,true):getChartHistory(symbol));
    if(!history)throw new DomainError('NOT_FOUND','No candle history is available for this symbol');
    const weekStart=chartWeekStartsOn(formatSymbolForTradingView(symbol));
    const shared={source:history.source,currency:history.currency??null,...(limit>120?{corporateActions:history.corporateActions,calendarId:history.calendarId}:{})};
    return {
        daily:{...shared,bars:history.bars.slice(-limit)},
        weekly:{...shared,bars:weeklyChartBars(history.bars,weekStart).slice(-limit)}
    };
}


// As-of simulation requires the exact completed US session, never falls back to
// the previous bar, and creates a partial last week using only known daily bars.
export async function getJointChartCandlesAsOf(symbol:string,limit:number,asOf:string){
    if(!symbolSchema.safeParse(symbol).success||!z.iso.date().safeParse(asOf).success||!expectedSession(asOf))throw new DomainError('INVALID_ARGUMENT','Select a valid US trading session');
    const history=await (limit>120?getHistoricalUsChartHistory(symbol,asOf,true):getHistoricalUsChartHistory(symbol,asOf));
    if(!history)throw new DomainError('NOT_FOUND','US equity or ETF history unavailable');
    const bars=history.bars.filter(b=>b.time<=asOf);
    if(!bars.length||bars.at(-1)!.time!==asOf)throw new DomainError('NOT_FOUND','No complete candle for the selected session');
    // Missing trading sessions or malformed bars mean we cannot assert the
    // historical snapshot was complete; fail closed instead of filling them.
    const dates=expectedSessions(bars[0].time,asOf);
    if(limit<=120&&(dates.length!==bars.length||dates.some((d,i)=>d!==bars[i].time)))throw new DomainError('INVALID_ARGUMENT','Historical session coverage is incomplete');
    const shared={source:history.source,currency:history.currency??null,...(limit>120?{corporateActions:history.corporateActions,calendarId:history.calendarId}:{})};
    return {daily:{...shared,bars:bars.slice(-limit)},weekly:{...shared,bars:weeklyChartBars(bars,1).slice(-limit)}};
}

export async function validateChartAnchors({ symbol, timeframe, currency, drawings }: ChartPatternInput,longHistory=false,expectedSource?:string) {
    const history = await loadCandles(symbol, timeframe,longHistory);
    if (drawings.some(({ type }) => type !== 'candle_range') && (!history.currency || currency !== history.currency)) {
        throw new DomainError('INVALID_ARGUMENT', 'Price drawings require the currency returned by get_candles');
    }

    if(expectedSource&&history.source!==expectedSource)throw new DomainError('INVALID_ARGUMENT','Historical chart source changed; use a fresh analysis');
    const candleTimes = new Set(history.bars.map(({ time }) => time));
    const byTime=new Map(history.bars.map(b=>[b.time,b]));
    for (const drawing of drawings) {
        const [start, end] = drawing.type === 'trend_line'
            ? [drawing.start.time, drawing.end.time]
            : [drawing.startTime, drawing.endTime];
        if(longHistory&&drawing.type==='trend_line'&&[drawing.start,drawing.end].some(p=>{const bar=byTime.get(p.time);return !bar||p.price<bar.low||p.price>bar.high;}))throw new DomainError('INVALID_ARGUMENT','Historical price anchors changed; use a fresh analysis');
        if(longHistory&&drawing.type==='price_zone'){const range=history.bars.filter(b=>b.time>=start&&b.time<=end);if(!range.length||drawing.low<Math.min(...range.map(b=>b.low))||drawing.high>Math.max(...range.map(b=>b.high)))throw new DomainError('INVALID_ARGUMENT','Historical price zone changed; use a fresh analysis');}
        if (!candleTimes.has(start) || !candleTimes.has(end)) {
            throw new DomainError('INVALID_ARGUMENT', 'Use exact candle dates returned by get_candles for every drawing');
        }
    }
}
