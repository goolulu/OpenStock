'use server';

import { cache } from 'react';
import { POPULAR_STOCKS } from '@/lib/constants';
import { getMarketIndex, searchMarketIndices, isExactIndexQuery, isIndexCategoryQuery } from '@/lib/market-indices';
import { getYahooMarketQuote } from '@/lib/services/yahoo-market-quote';
import { usesYahooMarketPrices } from '@/lib/services/market-price-source';
import { QUOTE_TTL_SECONDS } from '@/lib/market-data';
import { hasFmpCompanyData, hasFmpQuotes } from '@/lib/markets';
import { getYahooDailyQuotes } from '@/lib/actions/yahoo.actions';
import { isYahooSymbol } from '@/lib/yahoo';
import { getSession } from '@/lib/better-auth/auth';
import { getDateRange } from '@/lib/utils';
import { fetchFmp, hasFmpKey, RecentFmpFailure } from '@/lib/fmp-client';
import {
    fromFmpSymbol, toFmpSymbol, normalizeFmpQuote, normalizeFmpProfile,
    normalizeFmpDividendYield, normalizeFmpNews, tradingViewExchangeForFmp,
    type FmpQuote, type FmpProfile, type FmpSearchResult, type FmpNews,
} from '@/lib/fmp';

const logFailure = (what: string, symbol: string, error: unknown) => {
    if (!(error instanceof RecentFmpFailure)) console.error(`FMP ${what} failed for ${symbol}`, error);
};

export async function getQuote(symbol: string, revalidateSeconds = 0) {
    if (usesYahooMarketPrices()) {
        return hasFmpQuotes(symbol) || getMarketIndex(symbol) ? getYahooMarketQuote(symbol,revalidateSeconds) : null;
    }
    const providerSymbol = toFmpSymbol(symbol);
    if (!providerSymbol || !hasFmpQuotes(symbol)) return null;
    try {
        const rows = await fetchFmp<FmpQuote>('quote', { symbol: providerSymbol }, revalidateSeconds);
        return normalizeFmpQuote(rows.find((row) => row?.symbol === providerSymbol));
    } catch (error) {
        logFailure('quote', symbol, error);
        return null;
    }
}

export async function getLiveQuotes(symbols: string[]) {
    const unique = [...new Set(symbols)];
    const rows = await Promise.all(unique.map(async (symbol) => [symbol, await getQuote(symbol, QUOTE_TTL_SECONDS)] as const));
    return Object.fromEntries(rows);
}

export async function getCompanyProfile(symbol: string) {
    if (!hasFmpCompanyData(symbol)) return null;
    const providerSymbol = toFmpSymbol(symbol);
    if (!providerSymbol) return null;
    try {
        const rows = await fetchFmp<FmpProfile>('profile', { symbol: providerSymbol }, 86400);
        return normalizeFmpProfile(rows.find((row) => row?.symbol === providerSymbol));
    } catch (error) {
        logFailure('profile', symbol, error);
        return null;
    }
}

export async function getTradingViewExchange(symbol: string): Promise<string | null> {
    if (!hasFmpCompanyData(symbol)) return null;
    const profile = await getCompanyProfile(symbol);
    const known = tradingViewExchangeForFmp(profile?.exchange);
    if (known) return known;
    const popular = POPULAR_STOCKS.find((stock) => stock.symbol === symbol);
    if (popular) return tradingViewExchangeForFmp(popular.exchange);
    // ETF profiles can be unavailable on some plans; quote also includes its exchange.
    if (usesYahooMarketPrices()) return null;
    const quote = await getQuote(symbol, QUOTE_TTL_SECONDS);
    return tradingViewExchangeForFmp(quote?.exchange);
}

export async function getStockMetrics(symbol: string): Promise<number | null> {
    if (!hasFmpCompanyData(symbol)) return null;
    const providerSymbol = toFmpSymbol(symbol);
    if (!providerSymbol) return null;
    try {
        const rows = await fetchFmp<{ symbol?: string; dividendYieldTTM?: number }>('ratios-ttm', { symbol: providerSymbol }, 3600);
        return normalizeFmpDividendYield(rows.find((row) => row?.symbol === providerSymbol));
    } catch (error) {
        logFailure('dividend yield', symbol, error);
        return null;
    }
}

export async function getWatchlistData(symbols: string[]) {
    if (!symbols?.length) return [];
    const yahoo = await getYahooDailyQuotes(symbols.filter(isYahooSymbol));
    return Promise.all(symbols.map(async (symbol) => {
        const daily = yahoo[symbol];
        const index = getMarketIndex(symbol);
        if (daily) return {
            symbol, price: daily.price, change: daily.change, changePercent: daily.changePercent,
            currency: daily.currency, name: index?.name || daily.name || symbol, logo: undefined, marketCap: undefined, peRatio: 0,
        };
        if (index) return { symbol, price: undefined, change: undefined, changePercent: undefined, currency: undefined, name: index.name, logo: undefined, marketCap: undefined, peRatio: 0 };
        const [quote, profile] = await Promise.all([
            getQuote(symbol, QUOTE_TTL_SECONDS), getCompanyProfile(symbol),
        ]);
        return {
            symbol, price: quote?.c, change: quote?.d, changePercent: quote?.dp,
            currency: profile?.currency || 'USD', name: profile?.name || symbol,
            logo: profile?.logo, marketCap: profile?.marketCapitalization, peRatio: 0,
        };
    }));
}

export async function getNews(symbols?: string[]): Promise<MarketNewsArticle[]> {
    const unique = [...new Set((symbols || []).map((symbol) => symbol.trim().toUpperCase()).filter(hasFmpCompanyData))];
    const articles = (rows: FmpNews[]) => rows.map(normalizeFmpNews).filter((row): row is MarketNewsArticle => row !== null);
    if (unique.length) {
        const range = getDateRange(5);
        // One request for a watchlist, instead of one request per ticker.
        try {
            const providerSymbols = unique.map(toFmpSymbol).filter((symbol): symbol is string => Boolean(symbol));
            const rows = articles(await fetchFmp<FmpNews>('news/stock', {
                symbols: providerSymbols.join(','), from: range.from, to: range.to, limit: '50',
            }, 300));
            const groups = unique.map((symbol) => rows.filter((row) => row.related === toFmpSymbol(symbol)).sort((a, b) => b.datetime - a.datetime));
            const selected: MarketNewsArticle[] = [];
            const seen = new Set<string>();
            for (let round = 0; round < rows.length && selected.length < 6; round++) {
                for (const group of groups) {
                    const row = group[round];
                    if (row && !seen.has(row.url)) { selected.push(row); seen.add(row.url); }
                    if (selected.length === 6) break;
                }
            }
            if (selected.length) return selected.sort((a, b) => b.datetime - a.datetime);
        } catch (error) { logFailure('company news', unique.join(','), error); }
    }
    try {
        const rows = articles(await fetchFmp<FmpNews>('news/stock-latest', { limit: '30' }, 300));
        const seen = new Set<string>();
        return rows.filter((row) => {
            if (seen.has(row.url)) return false;
            seen.add(row.url);
            return true;
        }).sort((a, b) => b.datetime - a.datetime).slice(0, 6);
    } catch (error) {
        logFailure('market news', 'general', error);
        return [];
    }
}

export const searchStocks = cache(async (query?: string): Promise<StockWithWatchlistStatus[]> => {
    const trimmed = typeof query === 'string' ? query.trim() : '';
    if (!trimmed) return POPULAR_STOCKS.map(({ symbol, name, exchange }) => ({
        symbol, name, exchange, type: 'Stock', isInWatchlist: false,
    })).slice(0, 15);
    if (trimmed.length > 80 || !(await getSession())?.user) return [];
    const indices = searchMarketIndices(trimmed);
    const indexMatches = indices.map(({symbol,name,market})=>({symbol,name,exchange:market,type:'Index',isInWatchlist:false}));
    if (!hasFmpKey() || isIndexCategoryQuery(trimmed) || (indices.length===1 && isExactIndexQuery(trimmed,indices[0]))) return indexMatches;
    try {
        const params = { query: toFmpSymbol(trimmed) || trimmed, limit: '15' };
        const [bySymbol, byName] = await Promise.allSettled([
            fetchFmp<FmpSearchResult>('search-symbol', params, 1800),
            fetchFmp<FmpSearchResult>('search-name', { query: trimmed, limit: '15' }, 1800),
        ]);
        const seen = new Set(indexMatches.map(row=>row.symbol));
        const stocks = [bySymbol, byName].flatMap((result) => result.status === 'fulfilled' ? result.value : [])
            .filter((row) => {
                if (typeof row?.symbol !== 'string' || !row.symbol.trim()) return false;
                const symbol = fromFmpSymbol(row.symbol, row.exchange);
                if (symbol.startsWith('^') || getMarketIndex(symbol) || seen.has(symbol)) return false;
                seen.add(symbol);
                return true;
            }).slice(0, 15).map((row) => ({
                symbol: fromFmpSymbol(row.symbol!, row.exchange), name: row.name || row.symbol!,
                exchange: row.exchange || row.exchangeFullName || '', type: 'Stock', isInWatchlist: false,
            }));
        return [...indexMatches,...stocks].slice(0,15);
    } catch (error) {
        logFailure('search', trimmed, error);
        return indexMatches;
    }
});
