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

async function loadCandles(symbol: string, timeframe: CandleRequest['timeframe']) {
    const history = await getChartHistory(symbol);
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
    const history=await getChartHistory(symbol);
    if(!history)throw new DomainError('NOT_FOUND','No candle history is available for this symbol');
    const weekStart=chartWeekStartsOn(formatSymbolForTradingView(symbol));
    const shared={source:history.source,currency:history.currency??null};
    return {
        daily:{...shared,bars:history.bars.slice(-limit)},
        weekly:{...shared,bars:weeklyChartBars(history.bars,weekStart).slice(-limit)}
    };
}


// As-of simulation requires the exact completed US session, never falls back to
// the previous bar, and creates a partial last week using only known daily bars.
export async function getJointChartCandlesAsOf(symbol:string,limit:number,asOf:string){
    if(!symbolSchema.safeParse(symbol).success||!z.iso.date().safeParse(asOf).success||!expectedSession(asOf))throw new DomainError('INVALID_ARGUMENT','Select a valid US trading session');
    const history=await getHistoricalUsChartHistory(symbol,asOf);
    if(!history)throw new DomainError('NOT_FOUND','US equity or ETF history unavailable');
    const bars=history.bars.filter(b=>b.time<=asOf);
    if(!bars.length||bars.at(-1)!.time!==asOf)throw new DomainError('NOT_FOUND','No complete candle for the selected session');
    // Missing trading sessions or malformed bars mean we cannot assert the
    // historical snapshot was complete; fail closed instead of filling them.
    const dates=expectedSessions(bars[0].time,asOf);
    if(dates.length!==bars.length||dates.some((d,i)=>d!==bars[i].time))throw new DomainError('INVALID_ARGUMENT','Historical session coverage is incomplete');
    const shared={source:history.source,currency:history.currency??null};
    return {daily:{...shared,bars:bars.slice(-limit)},weekly:{...shared,bars:weeklyChartBars(bars,1).slice(-limit)}};
}

export async function validateChartAnchors({ symbol, timeframe, currency, drawings }: ChartPatternInput) {
    const history = await loadCandles(symbol, timeframe);
    if (drawings.some(({ type }) => type !== 'candle_range') && (!history.currency || currency !== history.currency)) {
        throw new DomainError('INVALID_ARGUMENT', 'Price drawings require the currency returned by get_candles');
    }

    const candleTimes = new Set(history.bars.map(({ time }) => time));
    for (const drawing of drawings) {
        const [start, end] = drawing.type === 'trend_line'
            ? [drawing.start.time, drawing.end.time]
            : [drawing.startTime, drawing.endTime];
        if (!candleTimes.has(start) || !candleTimes.has(end)) {
            throw new DomainError('INVALID_ARGUMENT', 'Use exact candle dates returned by get_candles for every drawing');
        }
    }
}
