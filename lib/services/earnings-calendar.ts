import 'server-only';

import { addCalendarDays, earningsTickerKey, normalizeEarningsWeek } from '@/lib/earnings-calendar';
import { fetchFmp } from '@/lib/fmp-client';

const US_EXCHANGES = ['NASDAQ','NYSE','AMEX'] as const;
type Company = { symbol?: string; companyName?: string; exchangeShortName?: string; isEtf?: boolean; isFund?: boolean; isActivelyTrading?: boolean };
const day = 86_400;

export async function getEarningsCalendar(week: string) {
    const [rows, listings] = await Promise.all([
        fetchFmp('earnings-calendar', { from:week, to:addCalendarDays(week, 4) }, 900),
        Promise.all(US_EXCHANGES.map(exchange => fetchFmp<Company>('company-screener', {
            exchange, isActivelyTrading:'true', isEtf:'false', isFund:'false', limit:'6000',
        }, day))),
    ]);
    if (listings.some(list => !list.length)) throw new Error('U.S. company directory unavailable');
    const companies = new Map<string,string>();
    listings.forEach((list, i) => {
        for (const row of list) {
            if (row?.exchangeShortName !== US_EXCHANGES[i] || row.isEtf || row.isFund || row.isActivelyTrading === false
                || typeof row.symbol !== 'string' || typeof row.companyName !== 'string' || !row.companyName.trim()) continue;
            companies.set(earningsTickerKey(row.symbol), row.companyName.trim().slice(0, 160));
        }
    });
    if (!companies.size) throw new Error('U.S. company directory unavailable');
    return normalizeEarningsWeek(rows, companies, week);
}
