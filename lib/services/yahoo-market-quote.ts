import type { MarketQuote } from '@/lib/fmp';
import { yahooChartSymbol } from '@/lib/sma';
import { dailyQuoteFromChart, normalizeYahooSymbol } from '@/lib/yahoo';
import { fetchYahooFinance } from '@/lib/services/yahoo-fetch';

type QuoteRow = {
    timestamp?: number[];
    meta?: { regularMarketTime?: number; regularMarketPrice?: number; regularMarketOpen?: number;
        regularMarketDayHigh?: number; regularMarketDayLow?: number; regularMarketPreviousClose?: number;
        regularMarketChange?: number; regularMarketChangePercent?: number; fulldayChange?:number };
    indicators?: { quote?: { open?:unknown[]; high?:unknown[]; low?:unknown[]; close?:unknown[] }[] };
};
const num = (x:unknown) => typeof x==='number' && Number.isFinite(x) ? x : undefined;

export function marketQuoteFromYahooChart(body:unknown):MarketQuote|null {
    const row=(body as {chart?:{result?:QuoteRow[]}})?.chart?.result?.[0];
    const daily=dailyQuoteFromChart(body);
    if (!row || !daily || !Number.isFinite(daily.price) || daily.price<=0) return null;
    const bars=row.indicators?.quote?.[0];
    const last=bars?.close?.findLastIndex(v=>(num(v) ?? 0)>0) ?? -1;
    const prior=last>0 ? bars?.close?.slice(0,last).findLast(v=>(num(v) ?? 0)>0) : undefined;
    const prev=num(row.meta?.regularMarketPreviousClose) ?? num(prior);
    return {
        c:daily.price,
        d:prev ? daily.price-prev : num(row.meta?.regularMarketChange) ?? num(row.meta?.fulldayChange),
        dp:prev ? (daily.price-prev)*100/prev : num(row.meta?.regularMarketChangePercent),
        o:num(row.meta?.regularMarketOpen) ?? num(bars?.open?.[last]),
        h:num(row.meta?.regularMarketDayHigh) ?? num(bars?.high?.[last]),
        l:num(row.meta?.regularMarketDayLow) ?? num(bars?.low?.[last]),
        pc:prev, t:num(row.meta?.regularMarketTime) ?? num(row.timestamp?.[last]),
    };
}

type Entry = { expires:number; promise:Promise<MarketQuote|null> };
const entries=new Map<string,Entry>();
let active=0;
let cooldownUntil=0;
const waiting:(()=>void)[]=[];
async function loadQuote(ticker:string, ttl:number):Promise<MarketQuote|null> {
    if (active>=8) {
        // Bound the queue so a large uncached watchlist cannot grow indefinitely.
        if (waiting.length>=50) return null;
        const acquired=await new Promise<boolean>(resolve=>{
            const take=()=>{ clearTimeout(expire); resolve(true); };
            const expire=setTimeout(()=>{
                const index=waiting.indexOf(take);
                if (index>=0) waiting.splice(index,1);
                resolve(false);
            },4500);
            waiting.push(take);
        });
        if (!acquired) return null;
    } else active++;
    try {
        if (Date.now()<cooldownUntil) return null;
        const url=`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=5d`;
        const r=await fetchYahooFinance(url,{
            headers:{'User-Agent':'Mozilla/5.0'}, signal:AbortSignal.timeout(4500),
            ...(ttl>=60 ? {next:{revalidate:ttl}} : {cache:'no-store' as const}),
        });
        if (r.status===429) cooldownUntil=Date.now()+60_000;
        return r.ok ? marketQuoteFromYahooChart(await r.json()) : null;
    } catch { return null; }
    finally {
        const next=waiting.shift();
        if (next) next();
        else active--;
    }
}

export function getYahooMarketQuote(symbol:string, ttl=0):Promise<MarketQuote|null> {
    const ticker=normalizeYahooSymbol(symbol) ?? yahooChartSymbol(symbol);
    if (!ticker) return Promise.resolve(null);
    const key=`${ticker}/${ttl}`;
    const now=Date.now();
    const entry=entries.get(key);
    if (entry && entry.expires>now) return entry.promise;
    if (entries.size>=900) {
        const oldest=entries.keys().next().value;
        if (oldest) entries.delete(oldest);
    }
    const current:Entry={expires:Infinity,promise:loadQuote(ticker,ttl)};
    entries.set(key,current);
    void current.promise.then(result=>{ current.expires=Date.now()+(result ? ttl*1000 : 10_000); });
    return current.promise;
}
