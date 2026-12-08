// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import EarningsTimeline from '@/components/stocks/EarningsTimeline';
import { groupEarningsEvents, normalizeEarningsReports } from '@/lib/chart-earnings';
import messages from '@/messages/en.json';

const bar = (time: string) => ({ time, open:1, high:2, low:1, close:2 });
const earnings = { symbol:'AMZN', date:'2026-10-29', epsActual:1.89, epsEstimated:1.7, revenueActual:201944000000 };
const quarter = { symbol:'AMZN', date:'2026-09-30', filingDate:'2026-10-30', fiscalYear:'2026', period:'Q3' };

describe('chart earnings', () => {
    it('uses the announcement, not filing or period end, and omits estimates, future dates, duplicates and other symbols', () => {
        const reports = normalizeEarningsReports([
            earnings, earnings,
            { ...earnings, date:'2026-11-01', epsActual:null, revenueActual:null },
            { ...earnings, date:'2027-02-04' },
            { ...earnings, symbol:'AAPL' },
        ], [quarter], 'AMZN', '2026-12-04');
        expect(reports).toEqual([{ date:'2026-10-29', fiscalQuarter:'FY2026 Q3', epsActual:1.89, epsEstimated:1.7, revenueActual:201944000000 }]);
    });

    it('does not guess a fiscal quarter if filing matches are ambiguous', () => {
        expect(normalizeEarningsReports([earnings], [quarter, { ...quarter, period:'Q2' }], 'AMZN', '2026-12-04')[0].fiscalQuarter).toBeUndefined();
    });

    it('aligns a weekend release with the next trading day and groups by weekly bar, retaining the original date', () => {
        const events = [{ date:'2026-10-31' }, { date:'2026-11-03' }, { date:'2026-10-21' }];
        const daily = [bar('2026-10-30'),bar('2026-11-02'),bar('2026-11-03')];
        expect(groupEarningsEvents(daily,events,false,1).map(g => g.time)).toEqual(['2026-11-02','2026-11-03']);
        expect(groupEarningsEvents(daily,events,true,1)).toEqual([{ time:'2026-11-02', events:events.slice(0,2) }]);
    });

    it('reveals AMZN report information on hover or click and dismisses on escape', () => {
        const events = normalizeEarningsReports([earnings], [quarter], 'AMZN', '2026-12-04');
        render(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
            <EarningsTimeline width={600} positions={[{ group:{ time:'2026-10-29', events }, x:220 }]} />
        </NextIntlClientProvider>);
        const marker = screen.getByRole('button', { name:/Earnings report: Oct 29, 2026/ });
        fireEvent.mouseEnter(marker);
        expect(screen.getByRole('tooltip').textContent).toContain('FY2026 Q3');
        fireEvent.mouseLeave(marker);
        expect(screen.queryByRole('tooltip')).toBeNull();
        fireEvent.click(marker);
        expect(screen.getByRole('tooltip').textContent).toContain('Actual EPS: 1.89');
        fireEvent.keyDown(marker, { key:'Escape' });
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('opens the exact SEC filing in a new tab and preserves hover details', () => {
        const filing = 'https://www.sec.gov/Archives/edgar/data/1018724/000101872426000038/0001018724-26-000038-index.htm';
        const events = [{ date:'2026-10-29', secFilingUrl:filing, epsActual:1.89 }];
        render(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
            <EarningsTimeline width={600} positions={[{ group:{ time:'2026-10-29', events }, x:220 }]} />
        </NextIntlClientProvider>);
        const marker = screen.getByRole('link', { name:/Oct 29, 2026.*Open SEC filing/ });
        expect(marker.getAttribute('href')).toBe(filing);
        expect(marker.getAttribute('target')).toBe('_blank');
        fireEvent.mouseEnter(marker);
        expect(screen.getByRole('tooltip').textContent).toContain('Actual EPS: 1.89');
    });

});
