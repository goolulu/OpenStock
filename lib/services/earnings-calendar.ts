import 'server-only';

import { addCalendarDays, earningsTickerKey, normalizeEarningsWeek } from '@/lib/earnings-calendar';
import { fetchFmp } from '@/lib/fmp-client';
import { US_TICKERS } from '@/lib/seo/tickers';

const US_EXCHANGES = ['NASDAQ','NYSE','AMEX'] as const;
type Company = { symbol?: string; companyName?: string; exchangeShortName?: string; isEtf?: boolean; isFund?: boolean; isActivelyTrading?: boolean };
const day = 86_400;

export async function getEarningsCalendar(week: string) {
    const [rows, listings] = await Promise.all([
        fetchFmp('earnings-calendar', { from:week, to:addCalendarDays(week, 4) }, 900),
        Promise.allSettled(US_EXCHANGES.map(exchange => fetchFmp<Company>('company-screener', {
            exchange, isActivelyTrading:'true', isEtf:'false', isFund:'false', limit:'6000',
        }, day))),
    ]);
    // The bundled directory gives verified index coverage even during an FMP directory outage.
    const companies = new Map(US_TICKERS.map(({ symbol, name }) => [earningsTickerKey(symbol), name]));
    let partialCoverage = false;
    listings.forEach((list, i) => {
        let matched = 0;
        for (const row of list.status === 'fulfilled' ? list.value : []) {
            if (row?.exchangeShortName !== US_EXCHANGES[i] || row.isEtf || row.isFund || row.isActivelyTrading === false
                || typeof row.symbol !== 'string' || typeof row.companyName !== 'string' || !row.companyName.trim()) continue;
            companies.set(earningsTickerKey(row.symbol), row.companyName.trim().slice(0, 160));
            matched++;
        }
        if (!matched) partialCoverage = true;
    });
    return { events:normalizeEarningsWeek(rows, companies, week), ...(partialCoverage ? { partialCoverage:true } : {}) };
}
