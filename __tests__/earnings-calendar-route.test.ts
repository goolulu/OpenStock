import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { calendarWeek, easternCalendarDate } from '@/lib/earnings-calendar';

const f = vi.hoisted(() => ({ auth:vi.fn(), limited:vi.fn(), findOne:vi.fn(), directory:vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/better-auth/auth', () => ({ getSession:f.auth }));
vi.mock('@/lib/rate-limit', () => ({ isRateLimited:f.limited }));
vi.mock('@/lib/services/us-stock-directory', () => ({ readUsStockDirectory:f.directory }));
vi.mock('@/lib/fmp-client', () => { throw new Error('Request dependencies must not include FMP'); });
vi.mock('@/database/mongoose', () => ({ connectToDatabase:async () => ({ connection:{ db:{collection:()=>({findOne:f.findOne})}} }) }));
import { GET } from '@/app/api/earnings-calendar/route';

const week = calendarWeek(easternCalendarDate());
const req = (value = week) => new NextRequest(`http://localhost/api/earnings-calendar?week=${encodeURIComponent(value)}`);
beforeEach(() => {
    vi.resetAllMocks();
    f.auth.mockResolvedValue({ user:{ id:'user' } });
    f.limited.mockResolvedValue(false);
    f.directory.mockResolvedValue({
        companies: new Map([['ORCL','Oracle'],['AAPL','Apple'],['IBM','IBM']]),
        partialCoverage:false, updatedAt:'2026-12-04T02:00:00.000Z',
    });
});

describe('earnings calendar route', () => {
    it('checks authentication, weekly boundary and quotas first', async () => {
        f.auth.mockResolvedValueOnce(null);
        expect((await GET(req())).status).toBe(401);
        expect((await GET(req('2099-02-01'))).status).toBe(400);
        f.limited.mockResolvedValueOnce(true);
        expect((await GET(req())).status).toBe(429);
        expect(f.findOne).not.toHaveBeenCalled();
    });
    it('reads MongoDB and uses the persisted equity directory for company names', async () => {
        f.findOne.mockResolvedValue({ refreshedAt:new Date('2026-12-04T03:00:00Z'), rows:[{ date:week, symbol:'ORCL', epsEstimated:1.5 }, { date:week, symbol:'OTHER.TO' }] });
        const response = await GET(req());
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toContain('private');
        expect(f.findOne).toHaveBeenCalledTimes(1);
        expect(f.findOne.mock.calls[0][0]).toEqual({ _id:week });
        expect(await response.json()).toEqual({ week, calendarUpdatedAt:'2026-12-04T03:00:00.000Z', directoryUpdatedAt:'2026-12-04T02:00:00.000Z',
            events:[{ date:week, symbol:'ORCL', company:'Oracle', epsEstimated:1.5 }] });
    });
    it('labels results as partial when the stored directory cannot be read', async () => {
        f.directory.mockResolvedValueOnce({ companies:new Map([['AAPL','Apple']]), partialCoverage:true });
        f.findOne.mockResolvedValue({ refreshedAt:new Date(), rows:[{ date:week, symbol:'AAPL', epsEstimated:1.5 }, { date:week, symbol:'IBM' }] });
        const response = await GET(req());
        expect(response.status).toBe(200);
        const payload = await response.json();
        expect(payload.partialCoverage).toBe(true);
        expect(payload.events.map((row: { symbol:string })=>row.symbol)).toEqual(['AAPL']);
    });
    it('distinguishes an unsynced week from a genuinely empty week', async () => {
        f.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ refreshedAt:new Date(), rows:[] });
        const missing = await GET(req());
        expect(missing.status).toBe(503);
        expect(await missing.json()).toEqual({ error:'not_synced' });
        const available = await GET(req());
        expect(available.status).toBe(200);
        expect((await available.json()).events).toEqual([]);
    });
    it('does not disclose Mongo errors', async () => {
        f.findOne.mockRejectedValue(new Error('private database error'));
        const response = await GET(req());
        expect(response.status).toBe(502);
        expect(await response.json()).toEqual({ error:'unavailable' });
    });
});
