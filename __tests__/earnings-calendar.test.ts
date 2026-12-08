import { describe, expect, it } from 'vitest';
import { calendarDays, calendarWeek, easternCalendarDate, normalizeEarningsWeek, selectedWeekday, weekInRange } from '@/lib/earnings-calendar';

describe('Overview earnings calendar', () => {
    it('uses U.S. Eastern dates across UTC midnight and DST, with a Monday-based trading week', () => {
        expect(easternCalendarDate(new Date('2026-12-07T02:00:00Z'))).toBe('2026-12-06');
        expect(easternCalendarDate(new Date('2026-07-07T02:00:00Z'))).toBe('2026-07-06');
        expect(calendarWeek('2026-12-06')).toBe('2026-11-30');
        expect(calendarDays('2026-11-30')).toEqual(['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04']);
        expect(selectedWeekday('2026-12-06')).toBe(4);
        expect(weekInRange('2027-04-12','2026-11-30')).toBe(false);
    });

    it('filters to listed equities and requested dates, preserves zero and never infers time or confirmation', () => {
        const companies = new Map([['CRM','Salesforce'],['BRK-B','Berkshire Hathaway']]);
        const rows = normalizeEarningsWeek([
            { symbol:'CRM', date:'2026-12-02', epsEstimated:3.45 },
            { symbol:'CRM', date:'2026-12-02', epsActual:0, epsEstimated:3.45, time:'not supplied' },
            { symbol:'BRK.B', date:'2026-12-03', time:'amc', confirmed:true },
            { symbol:'SHOP.TO', date:'2026-12-02', epsEstimated:1 },
            { symbol:'CRM', date:'2026-12-06', epsEstimated:1 },
            null,
        ], companies, '2026-11-30');
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({ symbol:'CRM', company:'Salesforce', epsActual:0, epsEstimated:3.45 });
        expect(rows[0].session).toBeUndefined();
        expect(rows[0].confirmed).toBeUndefined();
        expect(rows[1]).toMatchObject({ symbol:'BRK.B', session:'afterClose', confirmed:true });
    });
});
