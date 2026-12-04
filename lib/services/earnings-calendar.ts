import 'server-only';

import { connectToDatabase } from '@/database/mongoose';
import { normalizeEarningsWeek } from '@/lib/earnings-calendar';
import { readUsStockDirectory } from '@/lib/services/us-stock-directory';

type CalendarWeek = { _id:string; refreshedAt:Date; rows:unknown[] };

export async function getEarningsCalendar(week: string) {
    const [snapshot, directory] = await Promise.all([
        connectToDatabase().then(connection=>connection.connection.db?.collection<CalendarWeek>('earnings_calendar_weeks')
            .findOne({ _id:week }, {projection:{ rows:1, refreshedAt:1 }, maxTimeMS:1500})),
        readUsStockDirectory(),
    ]);
    if (!Array.isArray(snapshot?.rows) || !(snapshot.refreshedAt instanceof Date) || !Number.isFinite(snapshot.refreshedAt.valueOf())) return null;
    return { events:normalizeEarningsWeek(snapshot.rows,directory.companies,week),
        calendarUpdatedAt:snapshot.refreshedAt.toISOString(),
        ...(directory.partialCoverage ? { partialCoverage:true } : {}),
        ...(directory.updatedAt ? { directoryUpdatedAt:directory.updatedAt } : {}),
    };
}
