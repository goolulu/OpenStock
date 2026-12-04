import { fmpTimestamp } from '@/lib/fmp';

const INTRADAY_INTERVALS = ['15m', '1h', '4h'] as const;
const CALENDAR_INTERVALS = ['1M', '1y'] as const;
export const CHART_INTERVALS = [...INTRADAY_INTERVALS, '1d', '1w', ...CALENDAR_INTERVALS] as const;
export type IntradayChartInterval = (typeof INTRADAY_INTERVALS)[number];
export type CalendarChartInterval = (typeof CALENDAR_INTERVALS)[number];
export type ExtraChartInterval = IntradayChartInterval | CalendarChartInterval;
export type ChartInterval = (typeof CHART_INTERVALS)[number];
// The weekly chart is derived from the same daily history as the daily chart.
export type ChartHistoryInterval = Exclude<ChartInterval, '1w'>;

export function isExtraChartInterval(value: unknown): value is ExtraChartInterval {
    return [...INTRADAY_INTERVALS, ...CALENDAR_INTERVALS].some((interval) => interval === value);
}

export function isIntradayChartInterval(interval: ChartInterval): interval is IntradayChartInterval {
    return INTRADAY_INTERVALS.some((value) => value === interval);
}

export type ChartTime = string | number;
export type ChartBar<T extends ChartTime = string> = {
    time: T;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
};

type ProviderBar = Partial<Record<keyof ChartBar, unknown>>;

const DAILY_LIMIT = 366;
const INTRADAY_LIMIT = 3000;

export function normalizeChartDate(time: unknown): string | undefined {
    if (typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(time)) return;
    const date = new Date(time);
    if (Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === time) return time;
}

function normalizeBars<T extends ChartTime>(
    rows: ProviderBar[], parseTime: (time: unknown) => T | undefined, limit: number,
): ChartBar<T>[] {
    const bars = new Map<T, ChartBar<T>>();
    for (const { time: rawTime, open, high, low, close, volume } of rows) {
        const time = parseTime(rawTime);
        if (time === undefined) continue;
        if (typeof open !== 'number' || typeof high !== 'number' || typeof low !== 'number' || typeof close !== 'number'
            || ![open, high, low, close].every((price) => Number.isFinite(price) && price > 0)
            || low > Math.min(open, close) || high < Math.max(open, close)) continue;
        const bar: ChartBar<T> = { time, open, high, low, close };
        if (typeof volume === 'number' && Number.isFinite(volume) && volume >= 0) bar.volume = volume;
        bars.set(time, bar);
    }
    return [...bars.values()].sort((a, b) => a.time < b.time ? -1 : 1).slice(-limit);
}

function fmpRows(rows: unknown[]): ProviderBar[] {
    return rows.flatMap((value) => {
        if (!value || typeof value !== 'object') return [];
        const row = value as ProviderBar & { date?: unknown };
        return [{ ...row, time: row.date }];
    });
}

export function fmpChartBars(rows: unknown[], limit = DAILY_LIMIT): ChartBar[] {
    return normalizeBars(fmpRows(rows), normalizeChartDate, limit);
}

export function fmpIntradayChartBars(rows: unknown[], timeZone: 'America/New_York' | 'UTC'): ChartBar<number>[] {
    return normalizeBars(fmpRows(rows), (time) => typeof time === 'string'
        ? fmpTimestamp(time, timeZone) ?? undefined : undefined, INTRADAY_LIMIT);
}

type TradingPeriod = { start?: number };
type YahooHistoryResult = {
    timestamp?: unknown[];
    meta?: {
        exchangeTimezoneName?: string;
        currency?: string;
        regularMarketTime?: number;
        dataGranularity?: string;
        tradingPeriods?: TradingPeriod[][] | { regular?: TradingPeriod[][] };
    };
    indicators?: { quote?: Array<Partial<Record<'open' | 'high' | 'low' | 'close' | 'volume', unknown[]>>> };
};
type YahooHistory = { chart?: { result?: YahooHistoryResult[] } };

export function yahooChartCurrency(json: unknown): string | undefined {
    const currency = (json as YahooHistory | null)?.chart?.result?.[0]?.meta?.currency;
    return typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : undefined;
}

function yahooRows(result: YahooHistoryResult): ProviderBar[] {
    const quote = result.indicators?.quote?.[0];
    if (!Array.isArray(result.timestamp) || !quote) return [];
    return result.timestamp.map((time, index) => ({
        time, open: quote.open?.[index], high: quote.high?.[index], low: quote.low?.[index],
        close: quote.close?.[index], volume: quote.volume?.[index],
    }));
}

export function exchangeDateFormatter(timeZone: string) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    });
    return (time: number) => {
        const parts = Object.fromEntries(formatter.formatToParts(time * 1000).map(({ type, value }) => [type, value]));
        return `${parts.year}-${parts.month}-${parts.day}`;
    };
}

function normalizeTimestamp(time: unknown): number | undefined {
    if (typeof time === 'number' && Number.isSafeInteger(time) && Math.abs(time) <= 8_640_000_000_000) return time;
}

export function yahooChartBars(json: unknown, limit = DAILY_LIMIT): ChartBar[] {
    const result = (json as YahooHistory | null)?.chart?.result?.[0];
    if (!result) return [];
    // Daily timestamps identify the session in the exchange time zone, including Asia-Pacific exchanges.
    const sessionDate = exchangeDateFormatter(result.meta?.exchangeTimezoneName || 'UTC');
    return normalizeBars(yahooRows(result), (time) => {
        const timestamp = normalizeTimestamp(time);
        return timestamp === undefined ? undefined : sessionDate(timestamp);
    }, limit);
}

export function yahooIntradayChartBars(json: unknown, interval: IntradayChartInterval | '5m') {
    const result = (json as YahooHistory | null)?.chart?.result?.[0];
    const timeZone = result?.meta?.exchangeTimezoneName || 'UTC';
    const granularity = result?.meta?.dataGranularity;
    const expected = interval === '5m' ? ['5m'] : interval === '15m' ? ['15m'] : ['1h', '60m'];
    if (!result || (granularity && !expected.includes(granularity))) return { bars: [], timeZone };

    const rows = yahooRows(result);
    const last = rows.at(-1);
    // Yahoo can append the latest quote as an extra zero-volume row at the trade's timestamp.
    if (last && last.time === result.meta?.regularMarketTime && last.volume === 0
        && last.open === last.close && last.high === last.close && last.low === last.close) rows.pop();
    const bars = normalizeBars(rows, normalizeTimestamp, INTRADAY_LIMIT);
    if (interval !== '4h' || !bars.length) return { bars, timeZone };

    const sessionDate = exchangeDateFormatter(timeZone);
    const periods = result.meta?.tradingPeriods;
    const regular = Array.isArray(periods) ? periods : periods?.regular;
    const starts = new Map<string, number>();
    for (const period of regular?.flat() ?? []) {
        const start = normalizeTimestamp(period?.start);
        if (start === undefined) continue;
        const date = sessionDate(start);
        starts.set(date, Math.min(starts.get(date) ?? start, start));
    }
    // Align buckets to the trading session even when the first hourly bar is missing.
    const seconds = 4 * 3600;
    return { bars: aggregateChartBars(bars, (time) => {
        const date = sessionDate(time);
        const open = starts.get(date) ?? time;
        const start = Math.min(open, time);
        starts.set(date, start);
        return start + Math.floor((time - start) / seconds) * seconds;
    }), timeZone };
}

export function chartWeekStart(time: string, startDay: 0 | 1): string {
    const date = new Date(time);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() - startDay + 7) % 7);
    return date.toISOString().slice(0, 10);
}

export const chartWeekStartsOn = (tvSymbol: string): 0 | 1 => tvSymbol.startsWith('TADAWUL:') ? 0 : 1;

function aggregateChartBars<T extends ChartTime>(bars: ChartBar<T>[], bucketTime: (time: T) => T): ChartBar<T>[] {
    const buckets = new Map<T, ChartBar<T>>();
    for (const bar of bars) {
        const time = bucketTime(bar.time);
        const bucket = buckets.get(time);
        if (!bucket) {
            buckets.set(time, { ...bar, time });
            continue;
        }
        bucket.high = Math.max(bucket.high, bar.high);
        bucket.low = Math.min(bucket.low, bar.low);
        bucket.close = bar.close;
        bucket.volume = bucket.volume !== undefined && bar.volume !== undefined ? bucket.volume + bar.volume : undefined;
    }
    return [...buckets.values()];
}

export function weeklyChartBars(bars: ChartBar[], startDay: 0 | 1 = 1): ChartBar[] {
    return aggregateChartBars(bars, (time) => chartWeekStart(time, startDay));
}

export function calendarChartBars(bars: ChartBar[], interval: CalendarChartInterval): ChartBar[] {
    return aggregateChartBars(bars, (time) => interval === '1M' ? `${time.slice(0, 7)}-01` : `${time.slice(0, 4)}-01-01`);
}

/** Compare only bars with matching timestamps; rebase both series on their first common close. */
export function chartRelativeComparison(bars: readonly ChartBar<ChartTime>[], benchmark: readonly ChartBar<ChartTime>[]) {
    const byTime = new Map(benchmark.map(({ time, close }) => [time, close]));
    const overlap = bars.flatMap(({ time, close }) => {
        const other = byTime.get(time);
        return close > 0 && other !== undefined && other > 0 ? [{ time, close, other }] : [];
    });
    const base = overlap[0];
    return base ? overlap.map(({ time, close, other }) => ({
        time, primary: 100 * (close / base.close - 1), comparison: 100 * (other / base.other - 1),
    })) : [];
}
