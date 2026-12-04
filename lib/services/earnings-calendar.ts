import 'server-only';

import { addCalendarDays, normalizeEarningsWeek } from '@/lib/earnings-calendar';
import { fetchFmp } from '@/lib/fmp-client';
import { readUsStockDirectory } from '@/lib/services/us-stock-directory';

export async function getEarningsCalendar(week: string) {
    const [rows, directory] = await Promise.all([
        fetchFmp('earnings-calendar', { from:week, to:addCalendarDays(week,4) }, 900),
        readUsStockDirectory(),
    ]);
    return { events:normalizeEarningsWeek(rows,directory.companies,week),
        ...(directory.partialCoverage ? { partialCoverage:true } : {}),
        ...(directory.updatedAt ? { directoryUpdatedAt:directory.updatedAt } : {}),
    };
}
