import 'server-only';

import type { Db } from 'mongodb';
import { connectToDatabase } from '@/database/mongoose';
import { normalizeAnalystEps, selectEpsPeriod, type AnalystEpsData, type AnalystEpsObservation, type AnalystEpsPeriod } from '@/lib/analyst-eps';
import { easternCalendarDate } from '@/lib/earnings-calendar';
import { fetchFmp } from '@/lib/fmp-client';

type Snapshot = AnalystEpsObservation & {
    _id: string; ticker: string; period: AnalystEpsPeriod; periodEnd: string; expiresAt: Date;
};
const indexJobs = new WeakMap<Db, Promise<unknown>>();
const DAY_MS = 86_400_000;
const TTL_DAYS = 550;

export async function getAnalystEps(ticker: string, period: AnalystEpsPeriod, target?: string, now = new Date()): Promise<AnalystEpsData> {
    const rows = await fetchFmp('analyst-estimates', { symbol:ticker, period, page:'0', limit:'10' }, 3600);
    const estimates = normalizeAnalystEps(rows,ticker);
    const observedOn = easternCalendarDate(now);
    const selected = selectEpsPeriod(estimates,observedOn,target);
    const result: AnalystEpsData = { estimates, selected, history:[], historyAvailable:true };
    if (!selected) return result;
    try {
        const db = (await connectToDatabase()).connection.db;
        if (!db) throw new Error('Snapshot database unavailable');
        const collection = db.collection<Snapshot>('analyst_eps_observations');
        let indexed = indexJobs.get(db);
        if (!indexed) {
            indexed = Promise.all([
                collection.createIndex({ expiresAt:1 }, { expireAfterSeconds:0 }),
                collection.createIndex({ ticker:1, period:1, periodEnd:1, observedOn:-1 }),
            ]).catch(error => { indexJobs.delete(db); throw error; });
            indexJobs.set(db,indexed);
        }
        await indexed;
        await collection.bulkWrite(estimates.map(({ periodEnd, consensus }) => {
            const _id = JSON.stringify([ticker,period,periodEnd,observedOn]);
            return { updateOne: {
                filter:{ _id }, upsert:true,
                update:{ $setOnInsert:{ _id, ticker, period, periodEnd, observedOn, consensus, expiresAt:new Date(now.getTime()+TTL_DAYS*DAY_MS) } },
            } };
        }), { ordered:false });
        const samples = await collection.find({ ticker, period, periodEnd:selected }, { projection:{ _id:0, observedOn:1, consensus:1 } })
            .sort({ observedOn:-1 }).limit(250).toArray();
        result.history = samples.reverse().map(({ observedOn, consensus }) => ({ observedOn, consensus }));
    } catch {
        // Forecast values are still usable when the optional storage is unavailable.
        result.historyAvailable = false;
    }
    return result;
}
