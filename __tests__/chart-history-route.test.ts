import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ session: vi.fn(), limited: vi.fn(), fmp: vi.fn(), yahoo: vi.fn() }));
vi.mock('@/lib/better-auth/auth', () => ({ getSession: mocks.session }));
vi.mock('@/lib/rate-limit', () => ({ isRateLimited: mocks.limited }));
vi.mock('@/lib/fmp-client', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/lib/fmp-client')>(), hasFmpKey: () => true, fetchFmp: mocks.fmp,
}));

import { FmpHttpError } from '@/lib/fmp-client';
import { GET } from '@/app/api/chart-history/route';

const stamp = (date: string) => Date.parse(date) / 1000;
const candle = (date: string, close = 104) => ({ date, open: 100, high: 110, low: 99, close, volume: 10 });
const request = (interval: string, before: string | number, source = 'FMP', symbol = 'AAPL') => new NextRequest(
    `http://localhost/api/chart-history?${new URLSearchParams({ symbol, interval, before: String(before), source })}`,
);

beforeEach(() => {
    vi.stubEnv('OPENSTOCK_MARKET_PRICE_SOURCE','fmp');
    vi.resetAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-02T12:00:00Z'));
    mocks.session.mockResolvedValue({ user: { id: 'owner' } });
    mocks.limited.mockResolvedValue(false);
    vi.stubGlobal('fetch', mocks.yahoo);
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('earlier chart history', () => {
    it('limits and validates requests before fetching provider data', async () => {
        mocks.session.mockResolvedValueOnce(null);
        expect((await GET(request('1d', '2026-01-05'))).status).toBe(401);
        expect((await GET(request('1d', '2026-02-31'))).status).toBe(400);
        expect((await GET(request('1M', '2026-01-05'))).status).toBe(400);
        expect((await GET(request('1h', '2026-01-05'))).status).toBe(400);
        expect((await GET(request('1d', '2026-01-05', 'unknown'))).status).toBe(400);
        mocks.limited.mockResolvedValueOnce(true);
        expect((await GET(request('1d', '2026-01-05'))).status).toBe(429);
        expect(mocks.fmp).not.toHaveBeenCalled();
        expect(mocks.yahoo).not.toHaveBeenCalled();
    });

    it('returns daily candles in order before the cursor and preserves the initial source', async () => {
        mocks.fmp.mockResolvedValue([
            candle('2026-01-05'), candle('2025-12-31'), candle('2025-01-02'),
            candle('2025-12-30'), candle('2025-12-31', 106),
        ]);
        const response = await GET(request('1d', '2026-01-05'));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
            source: 'FMP', currency: 'USD', bars: [{ time: '2025-12-30' }, { time: '2025-12-31', close: 106 }],
        });
        expect(mocks.fmp).toHaveBeenCalledWith('historical-price-eod/full', { symbol: 'AAPL', from: '2025-01-05', to: '2026-01-05' }, 3600);
        expect(mocks.yahoo).not.toHaveBeenCalled();
    });

    it.each([['1M', '2026-03-01', '2021-03-01', '2026-02-01'], ['1y', '2026-01-01', '2021-01-01', '2025-01-01']])(
        'aggregates whole %s buckets strictly before the cursor', async (interval, before, from, bucket) => {
            const date = interval === '1M' ? '2026-02' : '2025-12';
            mocks.fmp.mockResolvedValue([candle(before), candle(`${date}-27`, 107), candle(`${date}-02`)]);
            const response = await GET(request(interval, before));
            expect(await response.json()).toMatchObject({ bars: [{ time: bucket, open: 100, close: 107, volume: 20 }] });
            expect(mocks.fmp).toHaveBeenCalledWith('historical-price-eod/full', { symbol: 'AAPL', from, to: before }, 3600);
        },
    );

    it('uses FMP exchange dates and keeps earlier intraday candles from the same session', async () => {
        mocks.fmp.mockResolvedValue([
            candle('2026-11-30 10:00:00'), candle('2026-11-30 09:45:00'), candle('2026-11-30 10:15:00'),
        ]);
        const response = await GET(request('15m', stamp('2026-11-30T15:00:00Z')));
        expect(await response.json()).toMatchObject({ timeZone: 'America/New_York', bars: [{ time: stamp('2026-11-30T14:45:00Z') }] });
        expect(mocks.fmp).toHaveBeenCalledWith('historical-chart/15min', { symbol: 'AAPL', from: '2026-11-02', to: '2026-12-01' }, 120);
    });

    it('pads Yahoo daily requests across UTC dates and filters by exchange trading day', async () => {
        const before = '2026-11-30';
        mocks.yahoo.mockResolvedValue(Response.json({ chart: { result: [{
            timestamp: [stamp('2026-11-26T23:00:00Z'), stamp('2026-11-29T23:00:00Z')],
            meta: { exchangeTimezoneName: 'Australia/Sydney', currency: 'AUD' },
            events: { dividends: { first: { date: stamp('2026-11-26T23:00:00Z'), amount: 0.5 }, boundary: { date: stamp('2026-11-29T23:00:00Z'), amount: 0.6 } } },
            indicators: { quote: [{ open: [100, 100], high: [110, 110], low: [99, 99], close: [104, 104] }] },
        }] } }));
        const response = await GET(request('1d', before, 'Yahoo Finance', 'BHP.AX'));
        expect(await response.json()).toMatchObject({ currency: 'AUD', bars: [{ time: '2026-11-27' }], corporateActions: [{ date:'2026-11-27', kind:'dividend', amount:0.5, currency:'AUD' }] });
        const url = new URL(mocks.yahoo.mock.calls[0][0]);
        expect(url.pathname).toBe('/v8/finance/chart/BHP.AX');
        expect(url.searchParams.get('period2')).toBe(String(stamp('2026-12-01')));
        expect(url.searchParams.get('events')).toBe('div,splits,capitalGains');
        expect(mocks.fmp).not.toHaveBeenCalled();
    });

    it('returns a full Yahoo four-hour boundary bucket when the initial range started mid-bucket', async () => {
        const before = stamp('2026-10-30T04:00:00Z');
        const hours = [before - 3600, before, before + 3600, before + 7200, before + 10800];
        mocks.yahoo.mockResolvedValue(Response.json({ chart: { result: [{
            timestamp: hours,
            meta: { exchangeTimezoneName: 'UTC', dataGranularity: '1h', tradingPeriods: [[{ start: before - 4 * 3600 }]] },
            indicators: { quote: [{
                open: [100, 102, 103, 104, 105], high: [110, 110, 110, 110, 110], low: [99, 99, 99, 99, 99],
                close: [103, 103, 104, 105, 106], volume: [10, 10, 10, 10, 10],
            }] },
        }] } }));
        const response = await GET(request('4h', before, 'Yahoo Finance', 'BINANCE:BTCUSDT'));
        expect(await response.json()).toMatchObject({
            bars: [{ time: before - 4 * 3600 }], boundaryBar: { time: before, open: 102, close: 106, volume: 40 },
        });
        const url = new URL(mocks.yahoo.mock.calls[0][0]);
        expect(url.searchParams.get('period2')).toBe(String(before + 4 * 3600));
    });

    it('clamps Yahoo intraday pages to the retention window and stops at its edge', async () => {
        const before = stamp('2026-10-12T12:00:00Z');
        const floor = stamp('2026-10-03T12:01:00Z');
        mocks.yahoo.mockResolvedValue(Response.json({ chart: { result: [], error: null } }));
        expect(await (await GET(request('15m', before, 'Yahoo Finance'))).json()).toMatchObject({ bars: [] });
        expect(new URL(mocks.yahoo.mock.calls[0][0]).searchParams.get('period1')).toBe(String(floor));
        expect(await (await GET(request('15m', floor, 'Yahoo Finance'))).json()).toEqual({ bars: [], source: 'Yahoo Finance' });
        expect(mocks.yahoo).toHaveBeenCalledTimes(1);
    });

    it('keeps upstream errors retryable and treats explicit range or access exhaustion as empty', async () => {
        const fmpRequest = request('1d', '2026-01-05');
        mocks.fmp.mockRejectedValueOnce(new FmpHttpError(429)).mockRejectedValueOnce(new FmpHttpError(402));
        expect((await GET(fmpRequest)).status).toBe(502);
        expect(await (await GET(fmpRequest)).json()).toEqual({ bars: [], source: 'FMP' });
        expect(mocks.yahoo).not.toHaveBeenCalled();
        const yahooRequest = request('1d', '2020-01-01', 'Yahoo Finance');
        mocks.yahoo.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(Response.json({
            chart: { error: { description: "Data doesn't exist for startDate = 1, endDate = 2" } },
        }, { status: 400 }));
        expect((await GET(yahooRequest)).status).toBe(502);
        expect(await (await GET(yahooRequest)).json()).toEqual({ bars: [], source: 'Yahoo Finance' });
    });
});
