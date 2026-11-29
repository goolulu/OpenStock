// Optional live smoke check: eight sequential requests, no retries, no prices or credentials logged.
import 'dotenv/config';

const key = process.env.FMP_API_KEY?.trim();
if (!key) {
    console.error('FMP_API_KEY is missing; live verification was not run.');
    process.exit(2);
}
let base;
try {
    base = new URL(process.env.FMP_API_BASE_URL?.trim() || 'https://financialmodelingprep.com/stable');
    if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error();
} catch {
    console.error('FMP_API_BASE_URL must be an HTTP(S) root without credentials or query parameters.');
    process.exit(2);
}
const checks = [
    ['US quote', 'quote', { symbol: 'AAPL' }, (row) => row?.symbol === 'AAPL' && Number.isFinite(row.price) && row.price > 0],
    ['Crypto USD reference', 'quote', { symbol: 'BTCUSD' }, (row) => row?.symbol === 'BTCUSD' && Number.isFinite(row.price) && row.price > 0],
    ['Company profile', 'profile', { symbol: 'AAPL' }, (row) => row?.symbol === 'AAPL' && typeof row.companyName === 'string'],
    ['TTM ratios', 'ratios-ttm', { symbol: 'AAPL' }, (row) => row?.symbol === 'AAPL' && Number.isFinite(row.dividendYieldTTM)],
    ['Symbol search', 'search-symbol', { query: 'AAPL', limit: '1' }, (row) => typeof row?.symbol === 'string'],
    ['Name search', 'search-name', { query: 'Apple', limit: '1' }, (row) => typeof row?.symbol === 'string'],
    ['Company news', 'news/stock', { symbols: 'AAPL', limit: '1' }, (row) => Boolean(row?.title && row.url && row.publishedDate)],
    ['Latest news', 'news/stock-latest', { limit: '1' }, (row) => Boolean(row?.title && row.url && row.publishedDate)],
];
for (const [label, path, params, valid] of checks) {
    const url = new URL(`${base.href.replace(/\/+$/, '')}/${path}`);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    url.searchParams.set('apikey', key);
    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
        if (!response.ok) {
            console.error(`${label}: HTTP ${response.status}; check entitlement/quota.`);
            process.exitCode = 1;
            if (response.status === 429) break;
            continue;
        }
        const rows = await response.json();
        if (!Array.isArray(rows) || !rows.some(valid)) {
            console.error(`${label}: no usable expected row; check coverage and field contract.`);
            process.exitCode = 1;
        } else console.log(`${label}: passed.`);
    } catch {
        console.error(`${label}: request timed out or returned invalid data.`);
        process.exitCode = 1;
    }
}
console.log('This check does not establish real-time exchange licensing or the timezone of zoneless news.');
