import { fmpChartBars, yahooChartBars, yahooChartCurrency } from '@/lib/chart-bars';
import { toFmpSymbol } from '@/lib/fmp';
import { fetchFmp, hasFmpKey } from '@/lib/fmp-client';
import { yahooChartSymbol } from '@/lib/sma';
import { normalizeYahooSymbol } from '@/lib/yahoo';
import { normalizeSymbol } from '@/lib/watchlist-lists';
import { formatSymbolForTradingView } from '@/lib/utils';

const HISTORY_TTL = 3600;

export async function getChartHistory(symbol: string) {
    const ticker = normalizeSymbol(symbol);
    if (!ticker) return null;

    const fmp = toFmpSymbol(ticker);
    const exchangeTicker = !ticker.includes(':') && formatSymbolForTradingView(ticker) !== ticker;
    if (fmp && hasFmpKey()) {
        try {
            const from = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
            const bars = fmpChartBars(await fetchFmp('historical-price-eod/full', { symbol: fmp, from }, HISTORY_TTL));
            // App tickers without an exchange suffix are US listings. Binance pairs use FMP USD reference prices.
            const currency = ticker.startsWith('BINANCE:') || (!ticker.includes(':') && !exchangeTicker) ? 'USD' : undefined;
            if (bars.length) return { bars, source: 'FMP', currency } as const;
        } catch {
            // Entitlements and temporary upstream failures may leave Yahoo as the available history source.
        }
    }

    const forex = /^FX:([A-Z]{6})$/.exec(ticker);
    const yahoo = normalizeYahooSymbol(ticker)
        ?? (forex ? `${forex[1]}=X` : exchangeTicker ? ticker : yahooChartSymbol(ticker));
    if (!yahoo) return null;

    try {
        const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahoo)}?interval=1d&range=1y`, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            next: { revalidate: HISTORY_TTL },
            signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return null;
        const json: unknown = await res.json();
        const bars = yahooChartBars(json);
        return bars.length ? { bars, source: 'Yahoo Finance', currency: yahooChartCurrency(json) } as const : null;
    } catch {
        return null;
    }
}
