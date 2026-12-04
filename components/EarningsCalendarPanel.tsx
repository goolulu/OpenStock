import 'server-only';

import EarningsCalendar from '@/components/EarningsCalendar';
import { getSession } from '@/lib/better-auth/auth';
import { earningsTickerKey, easternCalendarDate } from '@/lib/earnings-calendar';
import { readGroups, readWatchlist } from '@/lib/services/watchlist';

export default async function EarningsCalendarPanel() {
    const session = await getSession();
    let watchlist: string[] | null = null;
    if (session?.user) {
        try {
            const [defaults, groups] = await Promise.all([readWatchlist(session.user.id), readGroups(session.user.id)]);
            watchlist = [...new Set([
                ...defaults.map(({ symbol }) => earningsTickerKey(symbol)),
                ...groups.flatMap(({ symbols }) => symbols.map(({ symbol }) => earningsTickerKey(symbol))),
            ])];
        } catch { /* Calendar remains available if saved lists fail to load. */ }
    }
    return <EarningsCalendar initialToday={easternCalendarDate()} watchlist={watchlist} />;
}
