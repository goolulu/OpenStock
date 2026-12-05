import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getQuote } from '@/lib/actions/fmp.actions';
import { getChartHistory, getExtraChartHistory, getIntradaySession, getOlderChartHistory } from '@/lib/services/chart-history';
import { marketQuoteFromYahooChart } from '@/lib/services/yahoo-market-quote';

const state=vi.hoisted(()=>({fmp:vi.fn(),yahoo:vi.fn()}));
vi.mock('@/lib/better-auth/auth',()=>({getSession:vi.fn()}));
vi.mock('@/lib/fmp-client',async (actual)=>({
 ...await actual<typeof import('@/lib/fmp-client')>(), fetchFmp:state.fmp, hasFmpKey:()=>true,
}));
vi.mock('@/lib/services/yahoo-fetch',()=>({fetchYahooFinance:state.yahoo}));
const dec4=Date.parse('2026-12-04T18:00:00Z')/1000;
const sample={chart:{result:[{timestamp:[dec4-86400,dec4],
 meta:{exchangeTimezoneName:'America/New_York',currency:'USD',regularMarketPrice:108,regularMarketTime:dec4},
 indicators:{quote:[{open:[102,104],high:[107,109],low:[97,103],close:[100,106],volume:[20,30]}]},
}]}};

beforeEach(()=>{
    vi.resetAllMocks();
    vi.stubEnv('OPENSTOCK_MARKET_PRICE_SOURCE','');
    vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-12-04T19:30:00Z'));
    state.yahoo.mockImplementation(async()=>Response.json(sample));
});
afterEach(()=>{vi.unstubAllEnvs(); vi.restoreAllMocks();});

describe('Yahoo Finance is the default standalone price source',()=>{
    it('uses actual last-trade and previous daily close instead of the range-opening price',()=>{
        expect(marketQuoteFromYahooChart(sample)).toMatchObject({c:108,d:8,dp:8,pc:100,o:104,h:109,l:103,t:dec4});
    });
    it('fetches regular prices and exchange-independent crypto reference prices from Yahoo',async()=>{
        expect(await getQuote('AAPL',3600)).toMatchObject({c:108});
        expect(await getQuote('BINANCE:BTCUSDT')).toMatchObject({c:108});
        const paths=state.yahoo.mock.calls.map(([u])=>new URL(u).pathname);
        expect(paths).toEqual(['/v8/finance/chart/AAPL','/v8/finance/chart/BTC-USD']);
        expect(state.fmp).not.toHaveBeenCalled();
    });
    it('uses Yahoo for daily and intraday candles and preserves the provider on older dates',async()=>{
        expect(await getChartHistory('AAPL')).toMatchObject({source:'Yahoo Finance',bars:[{time:'2026-12-03'},{time:'2026-12-04'}]});
        expect(await getExtraChartHistory('AAPL','15m')).toMatchObject({source:'Yahoo Finance'});
        expect(await getIntradaySession('AAPL','2026-12-04')).toMatchObject({day:{source:'Yahoo Finance'},minutes:5});
        expect(await getOlderChartHistory('AAPL','1d','2026-12-04','Yahoo Finance')).toMatchObject({source:'Yahoo Finance',bars:[{time:'2026-12-03'}]});
        expect(await getOlderChartHistory('AAPL','1d','2026-12-04','FMP')).toBeNull();
        expect(state.fmp).not.toHaveBeenCalled();
    });
    it('does not mix in FMP prices if Yahoo is down',async()=>{
        state.yahoo.mockImplementation(async()=>new Response(null,{status:503}));
        expect(await getQuote('MSFT')).toBeNull();
        expect(await getChartHistory('MSFT')).toBeNull();
        await expect(getIntradaySession('MSFT','2026-12-04')).rejects.toThrow('Intraday provider request failed');
        expect(state.fmp).not.toHaveBeenCalled();
    });
});
