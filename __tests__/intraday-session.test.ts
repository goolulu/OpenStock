import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ session: vi.fn(), limited: vi.fn(), fmp: vi.fn(), fetch: vi.fn() }));
vi.mock('@/lib/better-auth/auth', () => ({ getSession: mocks.session }));
vi.mock('@/lib/rate-limit', () => ({ isRateLimited: mocks.limited }));
vi.mock('@/lib/fmp-client', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/lib/fmp-client')>(), hasFmpKey: () => true, fetchFmp: mocks.fmp,
}));
import { GET } from '@/app/api/intraday-session/route';
import { FmpHttpError } from '@/lib/fmp-client';

const stamp = (date: string) => Date.parse(date) / 1000;
const request = (date = '') => new NextRequest(`http://localhost/api/intraday-session?symbol=AAPL${date ? '&date=' + date : ''}`);
const yahoo = (times: string[]) => Response.json({ chart: { result: [{
    timestamp: times.map(stamp), meta: { exchangeTimezoneName: 'America/New_York', dataGranularity: '5m', currency: 'USD' },
    indicators: { quote: [{
        open: times.map(() => 100), high: times.map(() => 110), low: times.map(() => 99),
        close: times.map(() => 104), volume: times.map((_, i) => 1050 + i),
    }] },
}] } });

beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-03T02:35:00Z'));
    mocks.session.mockResolvedValue({ user: { id: 'owner' } });
    mocks.limited.mockResolvedValue(false);
    mocks.fmp.mockResolvedValue([]);
    vi.stubGlobal('fetch', mocks.fetch);
    vi.stubEnv('ALPACA_API_KEY', '');
    vi.stubEnv('ALPACA_API_SECRET', '');
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('intraday session request', () => {
    it('uses the exchange date, preserves extended-hours volume and never includes another date', async () => {
        const times = ['2026-12-02T04:00:00Z', '2026-12-02T09:10:00Z', '2026-12-02T15:35:00Z', '2026-12-03T00:40:00Z'];
        mocks.fetch.mockResolvedValue(yahoo(times));
        const response = await GET(request());
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
            date: '2026-12-02', overnightStatus: 'unconfigured',
            day: { timeZone: 'America/New_York', bars: times.slice(1).map((time, i) => ({ time: stamp(time), volume: 1051 + i })) },
        });
        const url = new URL(mocks.fetch.mock.calls[0][0]);
        expect(url.searchParams.get('includePrePost')).toBe('true');
        expect(url.searchParams.get('interval')).toBe('5m');
    });

    it('uses the selected historical trading date, and reports the coarser interval when it falls back', async () => {
        mocks.fetch.mockResolvedValue(new Response(null, { status: 429 }));
        mocks.fmp.mockRejectedValueOnce(new FmpHttpError(403)).mockResolvedValueOnce([
            { date: '2024-04-19 09:30:00', open: 100, high: 110, low: 99, close: 104, volume: 320 },
            { date: '2024-04-20 09:30:00', open: 100, high: 110, low: 99, close: 104, volume: 999 },
        ]);
        const response = await GET(request('2024-04-19'));
        expect(await response.json()).toMatchObject({
            date: '2024-04-19', minutes: 15,
            day: { source: 'FMP', bars: [{ time: stamp('2024-04-19T13:30:00Z'), volume: 320 }] },
        });
    });

    it('requests the prior evening from BOATS without mixing it into daytime volume', async () => {
        vi.stubEnv('ALPACA_API_KEY', 'test-key');
        vi.stubEnv('ALPACA_API_SECRET', 'test-secret');
        mocks.fetch.mockImplementation(async (input: string) => {
            if (!input.includes('alpaca.markets')) return yahoo(['2026-12-02T14:30:00Z']);
            const params = new URL(input).searchParams;
            expect(params.get('feed')).toBe('boats');
            expect(params.get('start')).toBe('2026-12-02T01:00:00.000Z');
            expect(params.get('end')).toBe('2026-12-02T09:00:00.000Z');
            return Response.json({ bars: [{ t: '2026-12-02T01:10:00Z', o: 98, h: 101, l: 97, c: 99, v: 72 }] });
        });
        const response = await GET(request('2026-12-02'));
        expect(await response.json()).toMatchObject({
            overnightStatus: 'available', overnight: [{ time: stamp('2026-12-02T01:10:00Z'), volume: 72 }],
            day: { bars: [{ time: stamp('2026-12-02T14:30:00Z'), volume: 1050 }] },
        });
    });

    it('returns no session for an empty date and rejects invalid or unauthorized requests', async () => {
        expect((await GET(request('2026-02-30'))).status).toBe(400);
        expect(mocks.fetch).not.toHaveBeenCalled();
        mocks.session.mockResolvedValueOnce(null);
        expect((await GET(request())).status).toBe(401);
        mocks.fetch.mockResolvedValue(yahoo([]));
        expect((await GET(request('2026-11-29'))).status).toBe(404);
    });
});
