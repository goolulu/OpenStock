import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { calendarWeek, easternCalendarDate } from '@/lib/earnings-calendar';

const f = vi.hoisted(() => ({ auth:vi.fn(), limited:vi.fn(), fmp:vi.fn(), configured:vi.fn(), directory:vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/better-auth/auth', () => ({ getSession:f.auth }));
vi.mock('@/lib/rate-limit', () => ({ isRateLimited:f.limited }));
vi.mock('@/lib/services/us-stock-directory', () => ({ readUsStockDirectory:f.directory }));
vi.mock('@/lib/fmp-client', () => ({ fetchFmp:f.fmp, hasFmpKey:f.configured }));
import { GET } from '@/app/api/earnings-calendar/route';

const week = calendarWeek(easternCalendarDate());
const req = (value = week) => new NextRequest(`http://localhost/api/earnings-calendar?week=${encodeURIComponent(value)}`);
beforeEach(() => {
    vi.resetAllMocks();
    f.auth.mockResolvedValue({ user:{ id:'user' } });
    f.configured.mockReturnValue(true);
    f.limited.mockResolvedValue(false);
    f.directory.mockResolvedValue({
        companies: new Map([['ORCL','Oracle'],['AAPL','Apple'],['IBM','IBM']]),
        partialCoverage:false, updatedAt:'2026-12-04T02:00:00.000Z',
    });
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
    it('loads only the FMP calendar and uses the persisted equity directory for company names', async () => {
        f.fmp.mockResolvedValue([{ date:week, symbol:'ORCL', epsEstimated:1.5 }, { date:week, symbol:'OTHER.TO' }]);
        const response = await GET(req());
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toContain('private');
        expect(f.fmp).toHaveBeenCalledTimes(1);
        expect(f.fmp.mock.calls[0][0]).toBe('earnings-calendar');
        expect(await response.json()).toEqual({ week, directoryUpdatedAt:'2026-12-04T02:00:00.000Z',
            events:[{ date:week, symbol:'ORCL', company:'Oracle', epsEstimated:1.5 }] });
    });
    it('labels results as partial when the stored directory cannot be read', async () => {
        f.directory.mockResolvedValueOnce({ companies:new Map([['AAPL','Apple']]), partialCoverage:true });
        f.fmp.mockResolvedValue([{ date:week, symbol:'AAPL', epsEstimated:1.5 }, { date:week, symbol:'IBM' }]);
        const response = await GET(req());
        expect(response.status).toBe(200);
        const payload = await response.json();
        expect(payload.partialCoverage).toBe(true);
        expect(payload.events.map((row: { symbol:string })=>row.symbol)).toEqual(['AAPL']);
    });
    it('distinguishes provider failure from an empty calendar', async () => {
        f.fmp.mockRejectedValue(new Error('private vendor error'));
        const response = await GET(req());
        expect(response.status).toBe(502);
        expect(await response.json()).toEqual({ error:'unavailable' });
    });
});
