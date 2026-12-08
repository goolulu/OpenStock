import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';

export const DIRECTORY_COLLECTION = 'market_reference_data';
export const DIRECTORY_ID = 'us-equity-symbols-v1';
const EXCHANGE_MINIMUMS = Object.freeze({ NASDAQ:1000, NYSE:700, AMEX:80 });
const MAX_ROWS = 6000;
const tickerPattern = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));

class DirectoryFetchError extends Error {
    constructor(message, retryable = true) { super(message); this.retryable = retryable; }
}

export function normalizeExchangeDirectory(exchange, rows, previousCount = 0) {
    if (!(exchange in EXCHANGE_MINIMUMS) || !Array.isArray(rows) || rows.length >= MAX_ROWS) {
        throw new Error(`${exchange}: listing response is invalid or reached the vendor limit`);
    }
    const bySymbol = new Map();
    for (const row of rows) {
        if (row?.exchangeShortName !== exchange || row.isEtf || row.isFund || row.isActivelyTrading === false
            || typeof row.symbol !== 'string' || typeof row.companyName !== 'string') continue;
        const raw = row.symbol.trim().toUpperCase();
        const name = row.companyName.trim().slice(0,160);
        if (!tickerPattern.test(raw) || !name) continue;
        const symbol = raw.replaceAll('.','-');
        if (!bySymbol.has(symbol)) bySymbol.set(symbol,name);
    }
    const minimum = Math.max(EXCHANGE_MINIMUMS[exchange],Math.ceil(previousCount*0.7));
    if (bySymbol.size < minimum) throw new Error(`${exchange}: ${bySymbol.size} listings is below the publish threshold (${minimum})`);
    return [...bySymbol].map(([symbol,name])=>({ symbol,name,exchange })).sort((a,b)=>a.symbol.localeCompare(b.symbol));
}

async function fetchDirectory(exchange, env = process.env) {
    const key=env.FMP_API_KEY?.trim();
    if (!key) throw new DirectoryFetchError('FMP_API_KEY is not configured',false);
    let url;
    try { url = new URL((env.FMP_API_BASE_URL?.trim() || 'https://financialmodelingprep.com/stable').replace(/\/+$/,'')+'/company-screener'); }
    catch { throw new DirectoryFetchError('Invalid FMP base URL',false); }
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new DirectoryFetchError('Invalid FMP base URL',false);
    }
    for(const [field,value] of Object.entries({ exchange,isActivelyTrading:'true',isEtf:'false',isFund:'false',limit:String(MAX_ROWS),apikey:key })) {
        url.searchParams.set(field,value);
    }
    try {
        const response = await fetch(url,{ signal:AbortSignal.timeout(15_000), redirect:'error' });
        if (!response.ok) throw new DirectoryFetchError(`${exchange}: FMP HTTP ${response.status}`,response.status>=500);
        return await response.json();
    } catch (error) {
        // fetch errors can contain the URL and API key; never pass them to logs.
        if (error instanceof DirectoryFetchError) throw error;
        throw new DirectoryFetchError(`${exchange}: FMP request timed out, failed, or returned invalid JSON`);
    }
}

export async function refreshDirectory(collection, { load = fetchDirectory, now = () => new Date(), wait = pause } = {}) {
    const prior = await collection.findOne({_id:DIRECTORY_ID},{projection:{refreshedAt:1,counts:1}});
    const counts = {};
    const entries = [];
    for (const exchange of Object.keys(EXCHANGE_MINIMUMS)) {
        let last;
        for (let attempt=0;attempt<2;attempt++) {
            try {
                const parsed = normalizeExchangeDirectory(exchange,await load(exchange),prior?.counts?.[exchange] ?? 0);
                counts[exchange]=parsed.length;
                entries.push(...parsed);
                last=undefined;
                break;
            } catch (error) {
                last=error;
                if (attempt===0 && (!(error instanceof DirectoryFetchError) || error.retryable)) await wait(1300);
                else break;
            }
        }
        if (last) throw last;
    }
    const refreshedAt = now();
    const next = { _id:DIRECTORY_ID, source:'FMP', refreshedAt, counts, entries };
    if (Buffer.byteLength(JSON.stringify(next)) > 8*1024*1024) throw new Error('Directory exceeds safe document size');
    const filter = prior ? { _id:DIRECTORY_ID,refreshedAt:prior.refreshedAt } : { _id:DIRECTORY_ID };
    const replaced = prior
        ? await collection.replaceOne(filter,next)
        : await collection.insertOne(next);
    if (prior && replaced.matchedCount!==1) throw new Error('Directory changed during refresh; retained newer version');
    return { refreshedAt:refreshedAt.toISOString(), counts, total:entries.length };
}

async function main() {
    const uri=process.env.MONGODB_URI;
    if (!uri) throw new Error('MONGODB_URI is not configured');
    const client=new MongoClient(uri,{serverSelectionTimeoutMS:6000});
    try {
        await client.connect();
        const result = await refreshDirectory(client.db().collection(DIRECTORY_COLLECTION));
        console.log(JSON.stringify({ status:'published', ...result }));
    } catch(error) {
        // Mongo connection and driver messages can contain private configuration. Only print controlled directory errors.
        const message = error instanceof DirectoryFetchError || (error instanceof Error && /^(NASDAQ|NYSE|AMEX):|^Directory /.test(error.message))
            ? error.message : 'Could not publish the directory; the previous snapshot was not replaced';
        console.error(message);
        process.exitCode=1;
    } finally { await client.close(); }
}

if (process.argv[1] === '-' || (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
    await main().catch(() => { console.error('Directory refresh could not start'); process.exitCode=1; });
}
