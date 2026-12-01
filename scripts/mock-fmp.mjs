// Local synthetic fixture only. Never expose this server or point production to it.
import { createServer } from 'node:http';
const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const symbol = url.searchParams.get('symbol') || 'AAPL';
    let rows = [];
    if (url.pathname.endsWith('/quote')) rows = [{ symbol, price: 100, change: 1, changePercentage: 1.01, dayHigh: 102, dayLow: 98, open: 99, previousClose: 99, timestamp: 1790000000, exchange: 'NASDAQ' }];
    else if (url.pathname.endsWith('/profile')) rows = [{ symbol, companyName: 'Synthetic fixture', marketCap: 3e12, currency: 'USD', exchange: 'NASDAQ' }];
    else if (url.pathname.endsWith('/historical-price-eod/full')) {
        rows = Array.from({ length: 90 }, (_, i) => {
            const date = new Date(Date.UTC(2026, 10, 30 - i)).toISOString().slice(0, 10);
            const open = 100 - i / 5 + Math.sin(i) * 2;
            return { symbol, date, open, high: open + 2, low: open - 2, close: open + (i % 3 ? 1 : -1), volume: 5000 + i * 25 };
        });
    }
    else if (url.pathname.endsWith('/ratios-ttm')) rows = [{ symbol, dividendYieldTTM: 0.025 }];
    else if (/\/search-(symbol|name)$/.test(url.pathname)) rows = [{ symbol: 'AAPL', name: 'Synthetic fixture', exchange: 'NASDAQ' }];
    else if (url.pathname.includes('/news/stock')) rows = [{ symbol: 'AAPL', title: 'Synthetic fixture article', publishedDate: '2026-07-15 10:00:00', url: 'https://example.test/fixture' }];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(rows));
});
server.listen(Number(process.env.FMP_MOCK_PORT || 4010), '127.0.0.1', () => {
    const address = server.address();
    console.log(`Synthetic FMP fixture: http://127.0.0.1:${address.port}/stable`);
});
