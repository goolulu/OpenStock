import { describe, expect, it } from 'vitest';
import { getMarketIndex, isExactIndexQuery, MARKET_INDICES, searchMarketIndices } from '@/lib/market-indices';
import { normalizeSymbol } from '@/lib/watchlist-lists';
import { normalizeYahooSymbol } from '@/lib/yahoo';
import { formatSymbolForTradingView } from '@/lib/utils';
import { hasFmpCompanyData, hasFmpQuotes } from '@/lib/markets';

describe('market indices',()=>{
    it.each([['SPX','^GSPC'],['标普500','^GSPC'],['纳指100','^NDX'],['纳指综指','^IXIC'],['恒生科技','HSTECH.HK'],['沪深300','000300.SS'],['Nikkei 225','^N225']])
        ('finds %s as the index %s, not as an ETF',(query,symbol)=>{
            expect(searchMarketIndices(query)[0]?.symbol).toBe(symbol);
        });
    it('can browse the whole catalog and limits market categories',()=>{
        expect(searchMarketIndices('指数')).toHaveLength(25);
        expect(searchMarketIndices('港股指数').map(i=>i.symbol)).toEqual(['^HSI','HSTECH.HK','^HSCE']);
        expect(searchMarketIndices('AAPL')).toEqual([]);
        expect(isExactIndexQuery('COMP', getMarketIndex('^IXIC')!)).toBe(false);
    });
    it('accepts only listed caret symbols, preserves index quotes and maps chart vendors independently',()=>{
        const symbols = new Set(MARKET_INDICES.map(i=>i.symbol));
        expect(symbols.size).toBe(MARKET_INDICES.length);
        for (const index of MARKET_INDICES) {
            expect(normalizeSymbol(index.symbol.toLowerCase())).toBe(index.symbol);
            expect(normalizeYahooSymbol(index.symbol)).toBe(index.symbol);
            expect(formatSymbolForTradingView(index.symbol)).toBe(index.tv);
            expect(hasFmpQuotes(index.symbol)).toBe(false);
            expect(hasFmpCompanyData(index.symbol)).toBe(false);
        }
        expect(normalizeSymbol('^NOT_REAL')).toBe(null);
        expect(normalizeSymbol('BRK.B')).toBe('BRK.B');
    });
});
