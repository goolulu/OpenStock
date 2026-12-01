import {
    calendarChartBars, fmpChartBars, fmpIntradayChartBars, isIntradayChartInterval, yahooChartBars,
    yahooChartCurrency, yahooIntradayChartBars, type ChartBar, type ChartTime, type ExtraChartInterval,
    type IntradayChartInterval,
} from '@/lib/chart-bars';
import { toFmpSymbol } from '@/lib/fmp';
import { fetchFmp, hasFmpKey } from '@/lib/fmp-client';
import { hasFmpQuotes } from '@/lib/markets';
import { yahooChartSymbol } from '@/lib/sma';
import { normalizeYahooSymbol } from '@/lib/yahoo';
import { normalizeSymbol } from '@/lib/watchlist-lists';
import { formatSymbolForTradingView } from '@/lib/utils';

const HISTORY_TTL = 3600;
const INTRADAY_TTL = 120;
const DAY_MS = 86_400_000;
const FMP_INTRADAY: Record<IntradayChartInterval, string> = { '15m': '15min', '1h': '1hour', '4h': '4hour' };

export type ChartHistory<T extends ChartTime = ChartTime> = {
    bars: ChartBar<T>[];
    source: 'FMP' | 'Yahoo Finance';
    currency?: string;
    timeZone?: string;
};

function historySymbols(ticker: string) {
    const fmp = toFmpSymbol(ticker);
    const exchangeTicker = !ticker.includes(':') && formatSymbolForTradingView(ticker) !== ticker;
    const forex = /^FX:([A-Z]{6})$/.exec(ticker);
    const yahoo = normalizeYahooSymbol(ticker)
        ?? (forex ? `${forex[1]}=X` : exchangeTicker ? ticker : yahooChartSymbol(ticker));
    // FMP's Binance mappings are USD reference prices.
    const currency = ticker.startsWith('BINANCE:') || (!ticker.includes(':') && !exchangeTicker) ? 'USD' : undefined;
    return { fmp, yahoo, currency };
}

async function fetchYahoo(symbol: string | null, interval: string, range: string, revalidate: number): Promise<unknown> {
    if (!symbol) return null;
    const params = new URLSearchParams({ interval, range });
    const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${params}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        next: { revalidate },
        signal: AbortSignal.timeout(5000),
    });
    return res.ok ? res.json() : null;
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
        return history.length ? { bars: history, source: 'Yahoo Finance', currency: yahooChartCurrency(json) } : null;
    } catch {
        return null;
    }
}

export async function getChartHistory(symbol: string): Promise<ChartHistory<string> | null> {
    const ticker = normalizeSymbol(symbol);
    return ticker ? loadDailyHistory(ticker) : null;
}

async function loadIntradayHistory(ticker: string, interval: IntradayChartInterval): Promise<ChartHistory<number> | null> {
    const { fmp, yahoo, currency } = historySymbols(ticker);
    // The app's native US and crypto listings have a known exchange time zone for FMP's date strings.
    if (fmp && hasFmpQuotes(ticker) && hasFmpKey()) {
        try {
            const from = new Date(Date.now() - 29 * DAY_MS).toISOString().slice(0, 10);
            const timeZone = ticker.startsWith('BINANCE:') ? 'UTC' : 'America/New_York';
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
