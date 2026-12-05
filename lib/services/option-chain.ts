import 'server-only';
import { easternCalendarDate } from '@/lib/earnings-calendar';
import { isOptionDate, optionNumber, optionRows, parseOptionSnapshot, type OptionChain, type OptionContract } from '@/lib/option-chain';

const DATA = 'https://data.alpaca.markets';
type Feed = OptionChain['feed'];
const fmt = (date: Date) => date.toISOString().slice(0,10);
const daysAfter = (date:string, days:number) => fmt(new Date(Date.parse(date)+86400000*days));

export class OptionProviderError extends Error {
    constructor(readonly kind: 'not_configured' | 'provider_auth' | 'unavailable') { super(kind); }
}
function config() {
    const id = process.env.OPENSTOCK_ALPACA_OPTIONS_KEY_ID?.trim();
    const secret = process.env.OPENSTOCK_ALPACA_OPTIONS_SECRET_KEY?.trim();
    if (!id || !secret) throw new OptionProviderError('not_configured');
    return {
        feed: (process.env.OPENSTOCK_ALPACA_OPTIONS_FEED === 'opra' ? 'opra' : 'indicative') as Feed,
        contractOrigin: process.env.OPENSTOCK_ALPACA_OPTIONS_ACCOUNT === 'live' ? 'https://api.alpaca.markets' : 'https://paper-api.alpaca.markets',
        headers: { 'APCA-API-KEY-ID':id, 'APCA-API-SECRET-KEY':secret, Accept:'application/json' },
    };
}
type Config = ReturnType<typeof config>;
async function get<T>(origin: string, pathname: string, values: Record<string,string>, settings: Config, signal: AbortSignal, revalidate=60): Promise<T> {
    const url = new URL(pathname,origin);
    url.search = new URLSearchParams(values).toString();
    const response = await fetch(url,{ headers:settings.headers, redirect:'error', signal, next:{revalidate} });
    if (!response.ok) throw new OptionProviderError([401,403].includes(response.status) ? 'provider_auth' : 'unavailable');
    return response.json() as Promise<T>;
}
type Snapshot = Parameters<typeof parseOptionSnapshot>[2];
async function snapshots(symbol: string, today:string, settings: Config, signal:AbortSignal) {
    const contracts: OptionContract[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    // Bound work and expose incomplete data instead of silently suggesting the chain is complete.
    for (let p=0;p<8;p++) {
        const result = await get<{snapshots?:Record<string,Snapshot>; next_page_token?:string|null}>(DATA,
            `/v1beta1/options/snapshots/${symbol}`, { root_symbol:symbol, feed:settings.feed, limit:'1000',
                expiration_date_gte:today, expiration_date_lte:daysAfter(today,90), ...(cursor?{page_token:cursor}:{}) }, settings, signal);
        if (!result.snapshots || typeof result.snapshots !== 'object' || Array.isArray(result.snapshots)) throw new OptionProviderError('unavailable');
        for (const [ticker,row] of Object.entries(result.snapshots)) {
            const item = parseOptionSnapshot(symbol,ticker,row);
            if (item && item.expiration >= today && item.expiration <= daysAfter(today,90)) contracts.push(item);
        }
        const next = result.next_page_token;
        if (!next) return {contracts,truncated:false};
        if (typeof next !== 'string' || seen.has(next)) break;
        seen.add(next); cursor=next;
    }
    return {contracts,truncated:true};
}
type Meta = { symbol:string; open_interest?: string|number|null; open_interest_date?:string|null };
async function openInterest(symbol:string, expiration:string, settings:Config, signal:AbortSignal) {
    const m = new Map<string, { openInterest:number; openInterestDate:string }>();
    let cursor: string|undefined;
    for (let i=0;i<3;i++) {
        const data = await get<{option_contracts?:Meta[]; next_page_token?:string|null}>(settings.contractOrigin,'/v2/options/contracts',
            { underlying_symbols:symbol, root_symbol:symbol, expiration_date:expiration, status:'active', limit:'1000',
                ...(cursor?{page_token:cursor}:{}) },settings,signal,900);
        for (const row of data.option_contracts ?? []) {
            const count = typeof row.open_interest === 'string' && /^\d+$/.test(row.open_interest)
                ? Number(row.open_interest) : row.open_interest;
            if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 &&
                typeof row.open_interest_date === 'string' && isOptionDate(row.open_interest_date)) {
                m.set(row.symbol,{openInterest:count,openInterestDate:row.open_interest_date});
            }
        }
        const next = data.next_page_token;
        if (!next || next===cursor) break;
        cursor=next;
    }
    return m;
}
async function volumes(contracts:OptionContract[], anchor:number|undefined, settings:Config, signal:AbortSignal) {
    const lastQuote = contracts.map(c=>c.quoteAt).filter((v):v is string=>!!v).sort().at(-1);
    const m = new Map<string,{volume:number;volumeDate:string}>();
    if (!lastQuote || !anchor) return m;
    const day = easternCalendarDate(new Date(lastQuote));
    const names = optionRows(contracts,anchor,50).flatMap(({call,put})=>[call?.symbol,put?.symbol]).filter(Boolean);
    if (!names.length) return m;
    const result = await get<{bars?:Record<string,{t:string;v:number}[]>}>(DATA,'/v1beta1/options/bars',{
        symbols:names.join(','), timeframe:'1Day', start:day, end:daysAfter(day,1), limit:'500',
    },settings,signal,300);
    for (const [symbol,bars] of Object.entries(result.bars ?? {})) for (const bar of bars) {
        const value = optionNumber(bar.v);
        if (typeof bar.t !== 'string' || !Number.isFinite(Date.parse(bar.t)) || value===undefined) continue;
        if (easternCalendarDate(new Date(bar.t))===day) m.set(symbol,{volume:value,volumeDate:day});
    }
    return m;
}

export async function getChartOptionChain(symbol:string, expiration?:string, anchor?:number, now=new Date()):Promise<OptionChain> {
    const settings=config();
    const today=easternCalendarDate(now);
    const {contracts,truncated}=await snapshots(symbol,today,settings,AbortSignal.timeout(10_000));
    const expirations=[...new Set(contracts.map(c=>c.expiration))].sort();
    const selected=expiration ?? expirations[0];
    const matched=contracts.filter(c=>c.expiration===selected);
    if (!matched.length || !selected) return {feed:settings.feed,expirations,expiration:selected,contracts:[],truncated};
    const [oi,vol]=await Promise.all([
        openInterest(symbol,selected,settings,AbortSignal.timeout(3500)).catch(()=>new Map()),
        volumes(matched,anchor,settings,AbortSignal.timeout(3500)).catch(()=>new Map()),
    ]);
    return {feed:settings.feed,expirations,expiration:selected,truncated,
        contracts:matched.map(c=>({...c,...oi.get(c.symbol),...vol.get(c.symbol)}))};
}
