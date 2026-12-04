import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { calendarWeek, easternCalendarDate } from '@/lib/earnings-calendar';

const f = vi.hoisted(() => ({ auth:vi.fn(), limited:vi.fn(), fmp:vi.fn(), configured:vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/better-auth/auth', () => ({ getSession:f.auth }));
vi.mock('@/lib/rate-limit', () => ({ isRateLimited:f.limited }));
vi.mock('@/lib/fmp-client', () => ({ fetchFmp:f.fmp, hasFmpKey:f.configured }));
import { GET } from '@/app/api/earnings-calendar/route';

const week = calendarWeek(easternCalendarDate());
const req = (value = week) => new NextRequest(`http://localhost/api/earnings-calendar?week=${encodeURIComponent(value)}`);
beforeEach(() => {
    vi.resetAllMocks();
    f.auth.mockResolvedValue({ user:{ id:'user' } });
    f.configured.mockReturnValue(true);
    f.limited.mockResolvedValue(false);
});

describe('earnings calendar route', () => {
    it('checks authentication, weekly boundary, vendor configuration and quotas first', async () => {
        f.auth.mockResolvedValueOnce(null);
        expect((await GET(req())).status).toBe(401);
        expect((await GET(req('2099-02-01'))).status).toBe(400);
        f.configured.mockReturnValueOnce(false);
        expect((await GET(req())).status).toBe(503);
        f.limited.mockResolvedValueOnce(true);
        expect((await GET(req())).status).toBe(429);
        expect(f.fmp).not.toHaveBeenCalled();
    });
    it('returns a private, bounded week from three US listings and the calendar', async () => {
        f.fmp.mockImplementation(async (endpoint: string,args: Record<string,string>) => endpoint === 'earnings-calendar'
            ? [{ date:week, symbol:'ORCL', epsEstimated:1.5 }, { date:week, symbol:'OTHER.TO' }]
            : [{ symbol:args.exchange === 'NYSE' ? 'ORCL' : 'ALT', companyName:'Oracle', exchangeShortName:args.exchange }]);
        const response = await GET(req());
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toContain('private');
        expect(await response.json()).toEqual({ week, events:[{ date:week, symbol:'ORCL', company:'Oracle', epsEstimated:1.5 }] });
    });
    it('preserves covered reports and labels partial results when one listing vendor times out', async () => {
        f.fmp.mockImplementation(async (endpoint: string,args: Record<string,string>) => {
            if (endpoint === 'earnings-calendar') return [
                { date:week, symbol:'AAPL', epsEstimated:1.5 },
                { date:week, symbol:'IBM', epsEstimated:2 },
                { date:week, symbol:'SHOP.TO', epsEstimated:1 },
            ];
            if (args.exchange === 'NASDAQ') throw new Error('timeout');
            return [{ symbol:'IBM', companyName:'IBM', exchangeShortName:args.exchange }];
        });
        const response = await GET(req());
        expect(response.status).toBe(200);
        const payload = await response.json();
        expect(payload.partialCoverage).toBe(true);
        expect(payload.events.map((row: { symbol:string })=>row.symbol)).toEqual(['AAPL','IBM']);
    });
    it('distinguishes provider failure from an empty calendar', async () => {
        f.fmp.mockRejectedValue(new Error('private vendor error'));
        const response = await GET(req());
        expect(response.status).toBe(502);
        expect(await response.json()).toEqual({ error:'unavailable' });
    });
});
