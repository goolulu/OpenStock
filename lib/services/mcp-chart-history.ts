import { chartWeekStartsOn, weeklyChartBars } from '@/lib/chart-bars';
import type { ChartPatternInput } from '@/lib/chart-patterns';
import { formatSymbolForTradingView } from '@/lib/utils';
import { getChartHistory } from '@/lib/services/chart-history';
import { DomainError } from '@/lib/services/errors';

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
