import 'server-only';

import { connectToDatabase } from '@/database/mongoose';
import { earningsTickerKey } from '@/lib/earnings-calendar';
import { US_TICKERS } from '@/lib/seo/tickers';

const fallback = new Map(US_TICKERS.map(({symbol,name})=>[earningsTickerKey(symbol),name]));
type Directory = { companies:ReadonlyMap<string,string>; partialCoverage:boolean; updatedAt?:string };
type StoredDirectory = { _id:string; refreshedAt:Date; entries:{ symbol:string; name:string }[] };
const fallbackResult:Directory = { companies:fallback, partialCoverage:true };
let memo: { until:number; value:Promise<Directory> } | undefined;

async function loadDirectory(): Promise<Directory> {
    try {
        const db = (await connectToDatabase()).connection.db;
        if (!db) return fallbackResult;
        const snapshot = await db.collection<StoredDirectory>('market_reference_data').findOne(
            { _id:'us-equity-symbols-v1' }, { projection:{ entries:1, refreshedAt:1 } },
        );
        if (!(snapshot?.refreshedAt instanceof Date) || !Number.isFinite(snapshot.refreshedAt.valueOf())
            || !Array.isArray(snapshot.entries)) return fallbackResult;
        const companies=new Map<string,string>();
        for (const entry of snapshot.entries) {
            if (typeof entry?.symbol === 'string' && typeof entry.name === 'string') {
                const normalized = earningsTickerKey(entry.symbol);
                if (normalized && entry.name.trim() && !companies.has(normalized)) companies.set(normalized,entry.name);
            }
        }
        if (companies.size < 1780) return fallbackResult;
        return { companies, partialCoverage:false, updatedAt:snapshot.refreshedAt.toISOString() };
    } catch { return fallbackResult; }
}

export function readUsStockDirectory(now=Date.now()): Promise<Directory> {
    if (memo && memo.until>now) return memo.value;
    const entry={until:now+60_000,value:loadDirectory()};
    memo=entry;
    void entry.value.then(value=>{ if (value.partialCoverage) entry.until=now+15_000; });
    return entry.value;
}
