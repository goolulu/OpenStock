import { normalizeYahooCorporateActions, type ChartCorporateAction } from '@/lib/chart-corporate-actions';
import { getMarketIndex } from '@/lib/market-indices';
import { usesYahooMarketPrices } from '@/lib/services/market-price-source';
import { fetchYahooFinance } from '@/lib/services/yahoo-fetch';
import {
    calendarChartBars, exchangeDateFormatter, fmpChartBars, fmpIntradayChartBars, isIntradayChartInterval,
    normalizeChartDate, yahooChartBars, yahooChartCurrency, yahooIntradayChartBars, type CalendarChartInterval,
    type ChartBar, type ChartHistoryInterval, type ChartTime, type ExtraChartInterval, type IntradayChartInterval,
} from '@/lib/chart-bars';
import { fmpTimestamp, toFmpSymbol } from '@/lib/fmp';
import { fetchFmp, FmpHttpError, hasFmpKey } from '@/lib/fmp-client';
import { hasFmpQuotes } from '@/lib/markets';
import { yahooChartSymbol } from '@/lib/sma';
import { normalizeYahooSymbol } from '@/lib/yahoo';
import { normalizeSymbol } from '@/lib/watchlist-lists';
import { formatSymbolForTradingView } from '@/lib/utils';
import {symbolSchema} from '@/lib/backtest';

const HISTORY_TTL = 3600;
const INTRADAY_TTL = 120;
const DAY_MS = 86_400_000;
const DAY_SECONDS = DAY_MS / 1000;
const MIN_HISTORY_MS = Date.parse('0001-01-01');
const INTRADAY_PAGE_DAYS = 28;
const YAHOO_INTRADAY_LOOKBACK: Record<IntradayChartInterval, number> = { '15m': 60, '1h': 730, '4h': 730 };
const FMP_INTRADAY: Record<IntradayChartInterval, string> = { '15m': '15min', '1h': '1hour', '4h': '4hour' };

/** Ordered candles and the provider metadata needed to render them consistently. */
export type ChartHistory<T extends ChartTime = ChartTime> = {
    bars: ChartBar<T>[];
    source: 'FMP' | 'Yahoo Finance';
    currency?: string;
    timeZone?: string;
    corporateActions?: ChartCorporateAction[];
    calendarId?: 'US_REGULAR';
};

/** Candles strictly before the cursor, plus a full replacement for a truncated boundary candle when available. */
export type ChartHistoryPage<T extends ChartTime = ChartTime> = ChartHistory<T> & { boundaryBar?: ChartBar<T> };

type HistorySource = ChartHistory['source'];
type YahooRange = string | { period1: number; period2: number };

class YahooChartHttpError extends Error {
    constructor(readonly status: number) {
        super(`Yahoo chart request failed (HTTP ${status})`);
    }
}

export function isChartHistorySource(source: unknown): source is HistorySource {
    return source === 'FMP' || source === 'Yahoo Finance';
}

export function parseChartHistoryBefore(interval: ChartHistoryInterval, value: string): ChartTime | undefined {
    const intraday = isIntradayChartInterval(interval);
    const time = intraday ? (/^-?\d{1,11}$/.test(value) ? Number(value) : undefined) : normalizeChartDate(value);
    if (time === undefined) return;
    const ms = typeof time === 'number' ? time * 1000 : Date.parse(time);
    if (ms < MIN_HISTORY_MS || ms > Date.now() + DAY_MS) return;
    if (interval === '1M' && !value.endsWith('-01')) return;
    if (interval === '1y' && !value.endsWith('-01-01')) return;
    return time;
}

const utcDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const fmpTimeZone = (ticker: string) => ticker.startsWith('BINANCE:') ? 'UTC' : 'America/New_York';

function historySymbols(ticker: string) {
    const fmp = usesYahooMarketPrices() || getMarketIndex(ticker) ? null : toFmpSymbol(ticker);
    const exchangeTicker = !ticker.includes(':') && formatSymbolForTradingView(ticker) !== ticker;
    const forex = /^FX:([A-Z]{6})$/.exec(ticker);
    const yahoo = normalizeYahooSymbol(ticker)
        ?? (forex ? `${forex[1]}=X` : exchangeTicker ? ticker : yahooChartSymbol(ticker));
    // FMP's Binance mappings are USD reference prices.
    const currency = ticker.startsWith('BINANCE:') || (!ticker.includes(':') && !exchangeTicker) ? 'USD' : undefined;
    return { fmp, yahoo, currency };
}

async function fetchYahoo(symbol: string | null, interval: string, range: YahooRange, revalidate: number, extended = false): Promise<unknown> {
    if (!symbol) return null;
    const params = typeof range === 'string'
        ? new URLSearchParams({ interval, range })
        : new URLSearchParams({ interval, period1: String(range.period1), period2: String(range.period2) });
    if (extended) params.set('includePrePost', 'true');
    if (interval === '1d') params.set('events', 'div,splits,capitalGains');
    const res = await fetchYahooFinance(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${params}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        next: { revalidate },
        signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return res.json();
    if (typeof range === 'string' || res.status === 404) return null;
    if (res.status === 400 || res.status === 422) {
        const json: { chart?: { error?: { description?: unknown } } } | null = await res.json().catch(() => null);
        const description = json?.chart?.error?.description;
        // Yahoo can report an empty date range as a client error when it predates the listing or its retention window.
        if (typeof description === 'string' && /data doesn't exist|requested range must be within the last/i.test(description)) return null;
    }
    throw new YahooChartHttpError(res.status);
}

async function loadDailyHistory(ticker: string, longHistory = false): Promise<ChartHistory<string> | null> {
    const { fmp, yahoo, currency } = historySymbols(ticker);
    const from = longHistory
        ? `${new Date().getUTCFullYear() - 4}-01-01`
        : new Date(Date.now() - 365 * DAY_MS).toISOString().slice(0, 10);
    const limit = longHistory ? 5 * 366 : undefined;
    if (fmp && hasFmpKey()) {
        try {
            const bars = fmpChartBars(await fetchFmp('historical-price-eod/full', { symbol: fmp, from }, HISTORY_TTL), limit);
            const history = longHistory ? bars.filter((bar) => bar.time >= from) : bars;
            if (history.length) return { bars: history, source: 'FMP', currency };
        } catch {
            // Entitlements and temporary upstream failures may leave Yahoo as the available history source.
        }
    }

    try {
        const json = await fetchYahoo(yahoo, '1d', longHistory ? '5y' : '1y', HISTORY_TTL);
        const bars = yahooChartBars(json, limit);
        const history = longHistory ? bars.filter((bar) => bar.time >= from) : bars;
        // Do not render a single last-price observation as a historical index chart.
        if (history.length < (getMarketIndex(ticker) ? 2 : 1)) return null;
        const corporateActions = normalizeYahooCorporateActions(json).filter(event => event.date >= history[0].time && event.date <= history.at(-1)!.time);
        const meta=(json as {chart?:{result?:{meta?:{currency?:string;instrumentType?:string;exchangeTimezoneName?:string;dataGranularity?:string}}[]}})?.chart?.result?.[0]?.meta;
        const us=meta?.currency==='USD'&&['EQUITY','ETF'].includes(meta.instrumentType??'')&&meta.exchangeTimezoneName==='America/New_York'&&meta.dataGranularity==='1d';
        return { bars: history, source: 'Yahoo Finance', currency: yahooChartCurrency(json), ...(corporateActions.length ? { corporateActions } : {}),...(longHistory&&us?{calendarId:'US_REGULAR' as const}:{}),...(longHistory?{corporateActions}: {}) };
    } catch {
        return null;
    }
}

export async function getChartHistory(symbol: string, longHistory=false): Promise<ChartHistory<string> | null> {
    const ticker = normalizeSymbol(symbol);
    return ticker ? loadDailyHistory(ticker,longHistory) : null;
}


// Dedicated historical simulation loader: accept only Yahoo's verified US-listed USD
// equity/ETF daily series and bound the provider query to the cutoff. Unlike the
// live chart, this uses up to 130 weeks of lookback. The model never sees provider
// metadata, future events, or any candle beyond the requested session.
export async function getHistoricalUsChartHistory(symbol:string,asOf:string,longHistory=false):Promise<ChartHistory<string>|null>{
    const ticker=symbolSchema.parse(symbol),cutoff=normalizeChartDate(asOf);
    if(!cutoff)throw Error('chart_invalid_date');
    const end=Date.parse(cutoff);
    const data=await fetchYahoo(ticker,'1d',{
        period1:Math.floor((end-(longHistory?5*365:365)*DAY_MS)/1000),period2:Math.floor((end+DAY_MS)/1000)
    },HISTORY_TTL);
    const meta=(data as {chart?:{result?:{meta?:{symbol?:string;currency?:string;instrumentType?:string;exchangeTimezoneName?:string;dataGranularity?:string}}[]}}|null)?.chart?.result?.[0]?.meta;
    if(meta?.symbol?.toUpperCase()!==ticker||meta.currency!=='USD'||!['EQUITY','ETF'].includes(meta.instrumentType??'')||meta.exchangeTimezoneName!=='America/New_York'||meta.dataGranularity!=='1d')return null;
    const bars=yahooChartBars(data,longHistory?5*366:366).filter(bar=>bar.time<=cutoff);
    return bars.length?{bars,source:'Yahoo Finance',currency:'USD',timeZone:'America/New_York',calendarId:'US_REGULAR',corporateActions:normalizeYahooCorporateActions(data).filter(e=>e.date<=cutoff)}:null;
}

async function loadIntradayHistory(ticker: string, interval: IntradayChartInterval): Promise<ChartHistory<number> | null> {
    const { fmp, yahoo, currency } = historySymbols(ticker);
    // The app's native US and crypto listings have a known exchange time zone for FMP's date strings.
    if (fmp && hasFmpQuotes(ticker) && hasFmpKey()) {
        try {
            const from = new Date(Date.now() - 29 * DAY_MS).toISOString().slice(0, 10);
            const timeZone = fmpTimeZone(ticker);
            const rows = await fetchFmp(`historical-chart/${FMP_INTRADAY[interval]}`, { symbol: fmp, from }, INTRADAY_TTL);
            const bars = fmpIntradayChartBars(rows, timeZone);
            if (bars.length) return { bars, source: 'FMP', currency, timeZone };
        } catch {
            // Use Yahoo when the configured plan or symbol has no intraday access.
        }
    }

    try {
        const isQuarterHour = interval === '15m';
        const json = await fetchYahoo(yahoo, isQuarterHour ? '15m' : '60m', isQuarterHour ? '1mo' : '3mo', INTRADAY_TTL);
        const { bars, timeZone } = yahooIntradayChartBars(json, interval);
        return bars.length ? { bars, timeZone, source: 'Yahoo Finance', currency: yahooChartCurrency(json) } : null;
    } catch {
        return null;
    }
}

export async function getExtraChartHistory(symbol: string, interval: ExtraChartInterval): Promise<ChartHistory | null> {
    const ticker = normalizeSymbol(symbol);
    if (!ticker) return null;
    if (isIntradayChartInterval(interval)) return loadIntradayHistory(ticker, interval);
    const history = await loadDailyHistory(ticker, true);
    return history && { ...history, bars: calendarChartBars(history.bars, interval) };
}

async function loadOlderDailyHistory(
    ticker: string, interval: '1d' | CalendarChartInterval, before: string, source: HistorySource,
): Promise<ChartHistoryPage<string> | null> {
    const { fmp, yahoo, currency } = historySymbols(ticker);
    const beforeMs = Date.parse(before);
    // Keep month and year pages aligned to the candle boundary so an OHLCV bucket never spans pages.
    const from = interval === '1d'
        ? utcDate(Math.max(MIN_HISTORY_MS, beforeMs - 365 * DAY_MS))
        : `${String(Math.max(1, Number(before.slice(0, 4)) - 5)).padStart(4, '0')}${before.slice(4)}`;
    if (from >= before) return { bars: [], source };

    const fromMs = Date.parse(from);
    const limit = (beforeMs - fromMs) / DAY_MS + 3;
    const select = (bars: ChartBar[]) => {
        const older = bars.filter(({ time }) => time >= from && time < before);
        return interval === '1d' ? older : calendarChartBars(older, interval);
    };

    if (source === 'FMP') {
        if (!fmp || !hasFmpKey()) return null;
        const rows = await fetchFmp('historical-price-eod/full', { symbol: fmp, from, to: before }, HISTORY_TTL);
        return { bars: select(fmpChartBars(rows, limit)), source, currency };
    }
    if (!yahoo) return null;
    // Pad the UTC request because Yahoo dates are keyed to the exchange's local trading day.
    const json = await fetchYahoo(yahoo, '1d', {
        period1: (fromMs - DAY_MS) / 1000, period2: (beforeMs + DAY_MS) / 1000,
    }, HISTORY_TTL);
    const corporateActions = normalizeYahooCorporateActions(json).filter(event => event.date >= from && event.date < before);
    return { bars: select(yahooChartBars(json, limit)), source, currency: yahooChartCurrency(json), ...(corporateActions.length ? { corporateActions } : {}) };
}

async function loadOlderIntradayHistory(
    ticker: string, interval: IntradayChartInterval, before: number, source: HistorySource,
): Promise<ChartHistoryPage<number> | null> {
    const { fmp, yahoo, currency } = historySymbols(ticker);
    const windowSeconds = INTRADAY_PAGE_DAYS * DAY_SECONDS;
    if (source === 'FMP') {
        if (!fmp || !hasFmpKey() || !hasFmpQuotes(ticker)) return null;
        const timeZone = fmpTimeZone(ticker);
        const sessionDate = exchangeDateFormatter(timeZone);
        const from = sessionDate(Math.max(MIN_HISTORY_MS / 1000 + DAY_SECONDS, before - windowSeconds));
        // FMP accepts dates. Include the cursor's whole session, then keep only timestamps before it.
        const to = sessionDate(before + DAY_SECONDS);
        const start = fmpTimestamp(`${from}T00:00:00`, timeZone);
        if (start === null || start >= before) return { bars: [], source, timeZone, currency };
        const rows = await fetchFmp(`historical-chart/${FMP_INTRADAY[interval]}`, { symbol: fmp, from, to }, INTRADAY_TTL);
        const bars = fmpIntradayChartBars(rows, timeZone).filter(({ time }) => time >= start && time < before);
        return { bars, source, currency, timeZone };
    }

    if (!yahoo) return null;
    const now = Math.floor(Date.now() / 1000);
    // Leave a small margin at the rolling retention cutoff for provider clock skew and request time.
    const retentionStart = now - YAHOO_INTRADAY_LOOKBACK[interval] * DAY_SECONDS + 60;
    const period1 = Math.max(retentionStart, Math.floor(before / DAY_SECONDS) * DAY_SECONDS - windowSeconds);
    if (period1 >= before) return { bars: [], source };

    // The initial hourly range may begin within a four-hour candle. Request that whole bucket to repair the seam.
    const period2 = interval === '4h' ? Math.min(before + 4 * 3600, now) : before;
    const json = await fetchYahoo(yahoo, interval === '15m' ? '15m' : '60m', { period1, period2 }, INTRADAY_TTL);
    const { bars, timeZone } = yahooIntradayChartBars(json, interval);
    return {
        bars: bars.filter(({ time }) => time >= period1 && time < before), source, timeZone, currency: yahooChartCurrency(json),
        boundaryBar: interval === '4h' ? bars.find(({ time }) => time === before) : undefined,
    };
}

export async function getOlderChartHistory(
    symbol: string, interval: ChartHistoryInterval, before: ChartTime, source: HistorySource,
): Promise<ChartHistoryPage | null> {
    const ticker = normalizeSymbol(symbol);
    if (!ticker) return null;
    const context = { symbol: ticker, interval, before, source };
    try {
        let page: ChartHistoryPage | null;
        if (isIntradayChartInterval(interval)) {
            page = typeof before === 'number' ? await loadOlderIntradayHistory(ticker, interval, before, source) : null;
        } else {
            page = typeof before === 'string' ? await loadOlderDailyHistory(ticker, interval, before, source) : null;
        }
        console.debug('[chart-history] Earlier candle page loaded.', { ...context, count: page?.bars.length, available: !!page });
        return page;
    } catch (error) {
        const status = error instanceof FmpHttpError || error instanceof YahooChartHttpError ? error.status : undefined;
        if (error instanceof FmpHttpError && (status === 402 || status === 403)) {
            console.info('[chart-history] FMP denied access to this historical range.', { ...context, status });
            return { bars: [], source };
        }
        console.warn('[chart-history] Earlier candles request failed.', { ...context, status, error: error instanceof Error ? error.name : undefined });
        throw error;
    }
}

export type IntradaySession = {
    date: string;
    day: ChartHistory<number>;
    minutes: 5 | 15;
};

const shifted = (date: string, days: number) => utcDate(Date.parse(date) + days * DAY_MS);

export async function getIntradaySession(ticker: string, requested?: string): Promise<IntradaySession | null> {
    const { fmp, yahoo, currency } = historySymbols(ticker);
    const now = Math.floor(Date.now() / (5 * 60 * 1000)) * 5 * 60;
    const fallbackZone = fmpTimeZone(ticker);
    const fallbackDate = requested ?? exchangeDateFormatter(fallbackZone)(now);
    const dayMs = Date.parse(fallbackDate);
    const localBars = (bars: ChartBar<number>[], zone: string, date: string) => {
        const localDate = exchangeDateFormatter(zone);
        return bars.filter(({ time }) => localDate(time) === date && time <= now);
    };
    let day: ChartHistory<number> | undefined;
    let date = fallbackDate;
    let minutes: IntradaySession['minutes'] = 5;
    let failed = false;
    try {
        const period1 = Math.floor((dayMs - DAY_MS) / 1000);
        const period2 = Math.min(now + 299, Math.floor((dayMs + 2 * DAY_MS) / 1000));
        if (period1 < period2) {
            const json = await fetchYahoo(yahoo, '5m', { period1, period2 }, requested ? HISTORY_TTL : INTRADAY_TTL, true);
            const { bars, timeZone } = yahooIntradayChartBars(json, '5m');
            if (json) date = requested ?? exchangeDateFormatter(timeZone)(now);
            const selected = localBars(bars, timeZone, date);
            if (selected.length) day = { bars: selected, source: 'Yahoo Finance', timeZone, currency: yahooChartCurrency(json) };
        }
    } catch {
        failed = true;
    }
    if (!day && fmp && hasFmpQuotes(ticker) && hasFmpKey()) {
        for (const interval of [5, 15] as const) {
            try {
                const rows = await fetchFmp(`historical-chart/${interval}min`, { symbol: fmp, from: fallbackDate, to: shifted(fallbackDate, 1) },
                    requested ? HISTORY_TTL : INTRADAY_TTL);
                const bars = localBars(fmpIntradayChartBars(rows, fallbackZone), fallbackZone, fallbackDate);
                if (!bars.length) continue;
                date = fallbackDate;
                minutes = interval;
                day = { bars, source: 'FMP', timeZone: fallbackZone, currency };
                break;
            } catch (error) {
                if (!(error instanceof FmpHttpError) || ![401, 403, 404].includes(error.status)) failed = true;
            }
        }
    }
    if (!day) {
        if (failed) throw new Error('Intraday provider request failed');
        return null;
    }
    return { date, day, minutes };
}
