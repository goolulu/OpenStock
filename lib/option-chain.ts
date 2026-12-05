export type OptionContract = {
    symbol: string; expiration: string; strike: number; side: 'call' | 'put';
    bid?: number; ask?: number; last?: number; iv?: number; quoteAt?: string;
    volume?: number; volumeDate?: string; openInterest?: number; openInterestDate?: string;
};
export type OptionChain = {
    feed: 'indicative' | 'opra'; expirations: string[]; expiration?: string; contracts: OptionContract[]; truncated: boolean;
};
export const isOptionUnderlying = (value: string) => /^[A-Z][A-Z0-9]{0,5}$/.test(value);
export function isOptionDate(value: string): boolean {
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
    const time = new Date(value);
    return Number.isFinite(time.getTime()) && time.toISOString().slice(0,10) === value;
}
export const optionNumber = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
type Snapshot = { latestQuote?: { bp?: unknown; ap?: unknown; t?: unknown }; latestTrade?: { p?: unknown }; impliedVolatility?: unknown };
export function parseOptionSnapshot(root: string, ticker: string, snapshot: Snapshot): OptionContract | undefined {
    const match = /^([A-Z0-9]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(ticker);
    // Exclude adjusted/nonstandard roots so they don't overwrite standard contracts at the same strike.
    if (!match || match[1] !== root || !snapshot || typeof snapshot !== 'object') return;
    const expiration = `20${match[2]}-${match[3]}-${match[4]}`;
    const strike = Number(match[6]) / 1000;
    if (!isOptionDate(expiration) || strike <= 0) return;
    const q = snapshot.latestQuote;
    const quoteAt = typeof q?.t === 'string' && Number.isFinite(Date.parse(q.t)) ? q.t : undefined;
    return { symbol:ticker, expiration, strike, side:match[5] === 'C' ? 'call' : 'put',
        bid:optionNumber(q?.bp), ask:optionNumber(q?.ap), last:optionNumber(snapshot.latestTrade?.p),
        iv:optionNumber(snapshot.impliedVolatility), quoteAt };
}
export function optionRows(contracts: OptionContract[], anchor?: number, limit = Infinity) {
    const grouped = new Map<number, { strike:number; call?:OptionContract; put?:OptionContract }>();
    for (const c of contracts) {
        const row = grouped.get(c.strike) ?? {strike:c.strike};
        row[c.side] = c;
        grouped.set(c.strike,row);
    }
    const all = [...grouped.values()].sort((a,b)=>a.strike-b.strike);
    if (!anchor || !Number.isFinite(anchor) || all.length <= limit) return all;
    const nearest = [...all].sort((a,b)=>Math.abs(a.strike-anchor)-Math.abs(b.strike-anchor)||a.strike-b.strike);
    return nearest.slice(0,limit).sort((a,b)=>a.strike-b.strike);
}
