import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';

export const COLLECTION = 'earnings_calendar_weeks';
const LIMIT = 4000;
const DAY = 86_400_000;
const eastern = new Intl.DateTimeFormat('en-CA', {
    timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit',
});
const plus = (date, days) => new Date(Date.parse(date)+days*DAY).toISOString().slice(0,10);
const weekOf = date => plus(date,-((new Date(date).getUTCDay()+6)%7));
const validSymbol = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;
const numericKeys = ['epsEstimated','epsActual','revenueActual'];
class UpstreamError extends Error {}

async function fetchCalendar(from,to) {
    const key = process.env.FMP_API_KEY?.trim();
    if (!key) throw new UpstreamError('FMP key is not configured');
    let url;
    try {
        url = new URL((process.env.FMP_API_BASE_URL?.trim() || 'https://financialmodelingprep.com/stable').replace(/\/+$/,'')+'/earnings-calendar');
    } catch { throw new UpstreamError('Invalid FMP base URL'); }
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new UpstreamError('Invalid FMP base URL');
    }
    for (const [name,value] of Object.entries({ from,to,includeReportTimes:'true',apikey:key })) url.searchParams.set(name,value);
    try {
        const response = await fetch(url,{ signal:AbortSignal.timeout(12_000), redirect:'error' });
        if (!response.ok) throw new UpstreamError(`FMP HTTP ${response.status}`);
        return await response.json();
    } catch (error) {
        if (error instanceof UpstreamError) throw error;
        throw new UpstreamError('FMP calendar timed out or returned invalid JSON');
    }
}

const optionalSession = /^[a-z ]{2,30}$/i;
async function loadRange(from,to,load) {
    const payload = await load(from,to);
    if (!Array.isArray(payload)) throw new UpstreamError('Unexpected FMP calendar response');
    const span = Math.round((Date.parse(to)-Date.parse(from))/DAY);
    if (payload.length >= LIMIT) {
        if (!span) throw new UpstreamError('FMP daily row limit reached');
        const mid = plus(from,Math.floor(span/2));
        return [...await loadRange(from,mid,load),...await loadRange(plus(mid,1),to,load)];
    }
    const rows=[];
    for (const entry of payload) {
        const date = entry?.date;
        const symbol = typeof entry?.symbol === 'string' ? entry.symbol.trim().toUpperCase() : '';
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to
            || !Number.isFinite(Date.parse(date)) || plus(date,0) !== date || !validSymbol.test(symbol)) continue;
        const row = { date,symbol };
        for (const key of numericKeys) if (Number.isFinite(entry[key])) row[key]=entry[key];
        if (entry.confirmed === true) row.confirmed = true;
        const session = entry.time ?? entry.session;
        if (typeof session === 'string' && optionalSession.test(session)) row.session = session;
        rows.push(row);
    }
    if (payload.length && !rows.length) throw new UpstreamError('FMP response had no usable calendar rows');
    return rows;
}

export async function syncCalendar(collection, { load=fetchCalendar, now=()=>new Date() } = {}) {
    const startedAt = now();
    const current = weekOf(eastern.format(startedAt));
    const weeks = Array.from({length:64},(_,i)=>plus(current,(i-51)*7));
    const existing = new Map((await collection.find({ _id:{ $in:weeks } },
        { projection:{ refreshedAt:1,rows:{ $slice:1 } } }).toArray()).map(doc=>[doc._id,doc]));
    // Start near today; old weeks need a one-time backfill, not repeated polling.
    const due = weeks.filter(week=>!existing.has(week) || week>=plus(current,-14));
    const batches = [];
    for (const week of due) {
        const last = batches.at(-1);
        if (last && last.length < 2 && plus(last.at(-1),7)===week && (week>=plus(current,-14))===(last[0]>=plus(current,-14))) last.push(week);
        else batches.push([week]);
    }
    batches.sort((a,b)=>Number(b[0]>=plus(current,-14))-Number(a[0]>=plus(current,-14)));
    const failures = [];
    let published = 0;
    let rowCount = 0;
    for (const batch of batches) {
        try {
            const rows = await loadRange(batch[0],plus(batch.at(-1),4),load);
            for (const week of batch) {
                const weekRows=rows.filter(row=>row.date>=week && row.date<=plus(week,4));
                const previous=existing.get(week);
                if (!weekRows.length && previous?.rows?.length && week <= current) {
                    failures.push({ week, reason:'unexpected empty response; kept prior snapshot' });
                    continue;
                }
                const snapshot = { _id:week, rows:weekRows, refreshedAt:startedAt, expiresAt:new Date(plus(week,400)), source:'FMP' };
                try {
                    if (previous) {
                        const result = await collection.replaceOne({ _id:week, refreshedAt:previous.refreshedAt },snapshot);
                        if (!result.matchedCount) continue;
                    } else {
                        await collection.insertOne(snapshot);
                    }
                    published++;
                    rowCount+=weekRows.length;
                } catch (error) {
                    if (error?.code!==11000) failures.push({ week, reason:'MongoDB write failed' });
                }
            }
        } catch (error) {
            const reason=error instanceof UpstreamError ? error.message : 'Calendar batch failed';
            for (const week of batch) failures.push({ week,reason });
            if (reason === 'FMP HTTP 429' || reason === 'FMP HTTP 401' || reason === 'FMP HTTP 403'
                || reason === 'FMP key is not configured' || reason === 'Invalid FMP base URL') break;
        }
    }
    return { refreshedAt:startedAt.toISOString(), published, rowCount, failures };
}

async function main() {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error('Missing MongoDB configuration');
    const client=new MongoClient(uri,{ serverSelectionTimeoutMS:6000 });
    try {
        await client.connect();
        const collection = client.db().collection(COLLECTION);
        await collection.createIndex({ expiresAt:1 },{ expireAfterSeconds:0 });
        const result = await syncCalendar(collection);
        console.log(JSON.stringify({ status:result.failures.length ? 'partial' : 'published', ...result }));
        if (result.failures.length) process.exitCode=1;
    } finally { await client.close(); }
}

if (process.argv[1] === '-' || (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
    await main().catch(()=>{ console.error('Calendar sync could not complete; existing weeks remain available'); process.exitCode=1; });
}
