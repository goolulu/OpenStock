import { createServer, type Server, type ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), yahoo: vi.fn() }));
vi.mock('@/lib/better-auth/auth', () => ({ getSession: mocks.session }));
vi.mock('@/lib/actions/yahoo.actions', () => ({ getYahooDailyQuotes: mocks.yahoo }));
let server: Server;
let requests: URL[];
let handler: (url: URL, res: ServerResponse) => void;
const json = (res: ServerResponse, value: unknown, status = 200) => { res.writeHead(status); res.end(JSON.stringify(value)); };
const quote = (symbol: string) => ({ symbol, price: 125, change: 0, changePercentage: 0, timestamp: 123, exchange: 'NYSE ARCA' });
const news = (symbol: string, n: number, url = `https://news.example/${symbol}/${n}`) => ({ symbol, title: `${symbol} ${n}`, url, publishedDate: `2026-07-15 10:0${n}:00` });

beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('OPENSTOCK_MARKET_PRICE_SOURCE','fmp');
    mocks.session.mockResolvedValue({ user: { id: 'owner' } });
    mocks.yahoo.mockReset().mockResolvedValue({});
    requests = [];
    handler = (url, res) => {
        const symbol = url.searchParams.get('symbol') || '';
        if (url.pathname.endsWith('/quote')) return json(res, [quote('WRONG'), null, quote(symbol)]);
        if (url.pathname.endsWith('/profile')) return json(res, [{ symbol, companyName: 'Company', currency: 'USD', marketCap: 3e12 }]);
        if (url.pathname.endsWith('/ratios-ttm')) return json(res, [{ symbol, dividendYieldTTM: 0.025 }]);
        json(res, []);
    };
    server = createServer((req, res) => { const url = new URL(req.url!, 'http://localhost'); requests.push(url); handler(url, res); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    vi.stubEnv('FMP_API_BASE_URL', `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/stable`);
    vi.stubEnv('FMP_API_KEY', 'fixture-key');
    vi.stubEnv('NEXT_PUBLIC_OPENSTOCK_DATA_MODE', 'cached');
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vi.restoreAllMocks(); vi.unstubAllEnvs();
});

describe('FMP consumers over simulated HTTP', () => {
    it('matches the requested symbol, normalizes units, and keeps ETF exchange discovery', async () => {
        const actions = await import('@/lib/actions/fmp.actions');
        expect(await actions.getQuote('BRK.B')).toMatchObject({ c: 125, d: 0, t: 123 });
        expect(requests[0].searchParams.get('symbol')).toBe('BRK-B');
        expect(await actions.getCompanyProfile('AAPL')).toMatchObject({ marketCapitalization: 3e6 });
        expect(await actions.getStockMetrics('AAPL')).toBe(2.5);
        expect(await actions.getTradingViewExchange('NONPOPULAR')).toBe('AMEX');
        expect(await actions.getQuote('BINANCE:BTCUSDT')).toMatchObject({ c: 125 });
        expect(requests.at(-1)?.searchParams.get('symbol')).toBe('BTCUSD');
        expect(requests.every((url) => url.pathname.startsWith('/stable/'))).toBe(true);
    });
    it('never substitutes another security or guesses an unknown exchange', async () => {
        handler = (url, res) => json(res, url.pathname.endsWith('/profile') ? [{ symbol: 'ZZZ', exchange: 'Mystery' }] : [quote('WRONG')]);
        const actions = await import('@/lib/actions/fmp.actions');
        expect(await actions.getQuote('ZZZ')).toBeNull();
        expect(await actions.getTradingViewExchange('ZZZ')).toBeNull();
        expect(await actions.getStockMetrics('ZZZ')).toBeNull();
    });
    it('keeps missing prices absent and preserves Yahoo and unsupported market routing', async () => {
        mocks.yahoo.mockResolvedValue({ 'GPW:PKO': { price: 10, change: 1, changePercent: 2, currency: 'PLN', name: 'PKO' } });
        handler = (_url, res) => json(res, []);
        const actions = await import('@/lib/actions/fmp.actions');
        const rows = await actions.getWatchlistData(['AAPL', 'BINANCE:BTCUSDT', 'GPW:PKO', 'XETR:SAP']);
        expect(rows[0].price).toBeUndefined();
        expect(rows[1]).toMatchObject({ symbol: 'BINANCE:BTCUSDT', currency: 'USD', price: undefined });
        expect(rows[2]).toMatchObject({ price: 10, currency: 'PLN' });
        expect(requests.every((url) => ['AAPL', 'BTCUSD'].includes(url.searchParams.get('symbol')!))).toBe(true);
        expect(await actions.getQuote('BINANCE:ETHBTC')).toBeNull();
        expect(await actions.getCompanyProfile('BINANCE:BTCUSDT')).toBeNull();
    });
    it('makes no provider calls for empty, oversized, or unauthorized searches', async () => {
        const { searchStocks } = await import('@/lib/actions/fmp.actions');
        expect((await searchStocks()).length).toBeGreaterThan(0);
        expect(await searchStocks('x'.repeat(81))).toEqual([]);
        mocks.session.mockResolvedValue(null);
        expect(await searchStocks('AAPL')).toEqual([]);
        expect(requests).toHaveLength(0);
    });
    it('finds named indices independently of a vendor key and still enforces authentication', async () => {
        const actions = await import('@/lib/actions/fmp.actions');
        vi.stubEnv('FMP_API_KEY','');
        expect((await actions.searchStocks('标普500'))[0]).toMatchObject({symbol:'^GSPC',name:'S&P 500',type:'Index'});
        expect((await actions.searchStocks('指数')).length).toBe(25);
        mocks.session.mockResolvedValue(null);
        expect(await actions.searchStocks('^NDX')).toEqual([]);
        expect(requests).toHaveLength(0);
    });
    it('retains the index name and uses its own quote, never an ETF', async () => {
        const actions = await import('@/lib/actions/fmp.actions');
        mocks.yahoo.mockResolvedValue({'^NDX':{price:25000,change:100,changePercent:.4,currency:'USD',name:'vendor'}});
        expect(await actions.getWatchlistData(['^NDX','^GSPC'])).toMatchObject([
            {symbol:'^NDX',name:'Nasdaq 100',price:25000},{symbol:'^GSPC',name:'S&P 500',price:undefined},
        ]);
        expect(mocks.yahoo).toHaveBeenCalledWith(['^NDX','^GSPC']);
        expect(requests).toHaveLength(0);
    });
    it('merges deduplicated search results up to 15 and tolerates one endpoint failing', async () => {
        handler = (url, res) => json(res, url.pathname.endsWith('search-name')
            ? [{ symbol: 'S0', name: 'duplicate' }, ...Array.from({ length: 20 }, (_, n) => ({ symbol: `S${n + 1}`, name: `Stock ${n}` }))]
            : [{ symbol: 'S0', name: 'Stock 0' }]);
        const { searchStocks } = await import('@/lib/actions/fmp.actions');
        const found = await searchStocks('Stock');
        expect(found).toHaveLength(15);
        expect(new Set(found.map((row) => row.symbol)).size).toBe(15);
        handler = (url, res) => url.pathname.endsWith('search-name') ? json(res, { error: 'plan' }, 403) : json(res, [{ symbol: 'BRK-B' }]);
        expect(await searchStocks('Berkshire')).toMatchObject([{ symbol: 'BRK.B' }]);
    });
    it('round-robins watchlist news, deduplicates URLs and sorts six articles by time', async () => {
        handler = (_url, res) => json(res, [news('AAPL', 1), news('AAPL', 2), news('AAPL', 3), news('MSFT', 4), news('MSFT', 5), news('MSFT', 6), news('MSFT', 7), news('MSFT', 1, 'https://news.example/AAPL/1')]);
        const { getNews } = await import('@/lib/actions/fmp.actions');
        const rows = await getNews(['AAPL', 'MSFT', 'AAPL', 'BINANCE:BTCUSDT']);
        expect(requests).toHaveLength(1);
        expect(requests[0].searchParams.get('symbols')).toBe('AAPL,MSFT');
        expect(rows).toHaveLength(6);
        expect(rows.filter((row) => row.related === 'AAPL')).toHaveLength(3);
        expect(new Set(rows.map((row) => row.url)).size).toBe(6);
        expect(rows.map((row) => row.datetime)).toEqual(rows.map((row) => row.datetime).sort((a, b) => b - a));
    });
    it('falls back to latest stock news, and returns an empty list when news is unavailable', async () => {
        handler = (url, res) => json(res, url.pathname.endsWith('stock-latest') ? [news('AAPL', 1), news('AAPL', 1)] : []);
        const { getNews } = await import('@/lib/actions/fmp.actions');
        expect(await getNews(['AAPL'])).toHaveLength(1);
        expect(requests.map((url) => url.pathname)).toEqual(['/stable/news/stock', '/stable/news/stock-latest']);
        vi.resetModules();
        handler = (_url, res) => json(res, { error: 'unavailable' }, 503);
        expect(await (await import('@/lib/actions/fmp.actions')).getNews(['MSFT'])).toEqual([]);
    });
    it.each(['cached', 'realtime'])('shares quotes for the configured %s interval', async (mode) => {
        vi.stubEnv('NEXT_PUBLIC_OPENSTOCK_DATA_MODE', mode);
        let now = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        const { getLiveQuotes } = await import('@/lib/actions/fmp.actions');
        await getLiveQuotes(['AAPL', 'AAPL']);
        now += (mode === 'cached' ? 3600 : 15) * 1000 - 1;
        await getLiveQuotes(['AAPL']);
        expect(requests).toHaveLength(1);
    });
    it.each([
        ['profile', 86400], ['ratios', 3600], ['news', 300], ['search', 1800],
    ] as const)('uses the documented %s cache lifetime', async (resource, ttl) => {
        let now = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        const actions = await import('@/lib/actions/fmp.actions');
        const read = () => resource === 'profile' ? actions.getCompanyProfile('AAPL')
            : resource === 'ratios' ? actions.getStockMetrics('AAPL')
            : resource === 'news' ? actions.getNews() : actions.searchStocks('Apple');
        await read();
        const count = requests.length;
        expect(count).toBeGreaterThan(0);
        now += ttl * 1000 - 1;
        await read();
        expect(requests).toHaveLength(count);
        now += 2;
        await read();
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(requests).toHaveLength(count * 2);
    });

});
