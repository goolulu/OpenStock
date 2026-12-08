// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EarningsCalendar from '@/components/EarningsCalendar';
import en from '@/messages/en.json';

const today = '2026-12-02';
const view = () => render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
    <EarningsCalendar initialToday={today} watchlist={['CRM']} />
</NextIntlClientProvider>);
afterEach(() => vi.unstubAllGlobals());
describe('Overview calendar UI', () => {
    it('renders the selected day, switches to watchlist, and loads the next week with no stale rows', async () => {
        const fetchWeek = vi.fn(async (url: string) => {
            const week = new URL(url,'http://localhost').searchParams.get('week');
            return Response.json({ week, events:week === '2026-11-30' ? [
                { date:today, symbol:'CRM', company:'Salesforce', epsEstimated:3.45, epsActual:4.14 },
                { date:today, symbol:'SHOP', company:'Shopify', session:'afterClose' },
                { date:'2026-12-03', symbol:'ADBE', company:'Adobe' },
            ] : [] });
        });
        vi.stubGlobal('fetch', fetchWeek);
        view();
        expect((await screen.findByRole('link', { name:'CRM' })).getAttribute('href')).toBe('/stocks/CRM');
        expect(screen.getByText('Reported')).not.toBeNull();
        expect(screen.getByText('After close')).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name:'Watchlist' }));
        expect(screen.queryByRole('link', { name:'SHOP' })).toBeNull();
        expect(screen.getByRole('link', { name:'CRM' })).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name:'All stocks' }));
        fireEvent.click(screen.getByRole('button', { name:/Thursday, December 3, 2026/ }));
        expect(screen.getByRole('link', { name:'ADBE' })).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name:'Next week' }));
        expect(await screen.findByText('No reports for this date.')).not.toBeNull();
        expect(screen.queryByRole('link', { name:'ADBE' })).toBeNull();
        expect(fetchWeek.mock.calls.at(-1)?.[0]).toBe('/api/earnings-calendar?week=2026-12-07');
    });

    it('does not report a partial empty result as no earnings', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ week:'2026-11-30', events:[], partialCoverage:true })));
        view();
        expect(await screen.findByText(/Results and counts may be incomplete/)).not.toBeNull();
        expect(screen.getByText('No matching reports in currently available data.')).not.toBeNull();
    });
    it('provides retry when the vendor fails', async () => {
        const fetchWeek = vi.fn().mockResolvedValueOnce(Response.json({ error:'unavailable' }, { status:502 }))
            .mockResolvedValueOnce(Response.json({ week:'2026-11-30', events:[] }));
        vi.stubGlobal('fetch', fetchWeek);
        view();
        expect(await screen.findByText('Earnings data is unavailable.')).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name:'Retry' }));
        expect(await screen.findByText('No reports for this date.')).not.toBeNull();
    });
});
