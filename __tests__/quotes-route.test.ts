import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ session: vi.fn(), limited: vi.fn(), quotes: vi.fn() }));
vi.mock('@/lib/better-auth/auth', () => ({ getSession: mocks.session }));
vi.mock('@/lib/rate-limit', () => ({ isRateLimited: mocks.limited }));
vi.mock('@/lib/actions/fmp.actions', () => ({ getLiveQuotes: mocks.quotes }));
import { GET } from '@/app/api/quotes/route';
const req = () => new NextRequest('http://localhost/api/quotes?symbols=aapl,AAPL,BINANCE:BTCUSDT,invalid!');
beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ user: { id: 'owner' } });
    mocks.limited.mockResolvedValue(false);
    mocks.quotes.mockResolvedValue({ AAPL: { c: 100 }, 'BINANCE:BTCUSDT': { c: 90_000 } });
});
describe('quote API access', () => {
    it('rejects anonymous users before querying prices', async () => {
        mocks.session.mockResolvedValue(null);
        expect((await GET(req())).status).toBe(401);
        expect(mocks.quotes).not.toHaveBeenCalled();
        expect(mocks.limited).not.toHaveBeenCalled();
    });
    it('applies per-user symbol cost and stops limited requests', async () => {
        mocks.limited.mockResolvedValue(true);
        expect((await GET(req())).status).toBe(429);
        expect(mocks.limited).toHaveBeenCalledWith('quotes:user:owner', 300, 60, 2);
        expect(mocks.quotes).not.toHaveBeenCalled();
    });
    it('returns compact quotes with private cache headers and unchanged symbols', async () => {
        const res = await GET(req());
        expect(mocks.quotes).toHaveBeenCalledWith(['AAPL', 'BINANCE:BTCUSDT']);
        expect(await res.json()).toEqual({ AAPL: { c: 100 }, 'BINANCE:BTCUSDT': { c: 90_000 } });
        expect(res.headers.get('Cache-Control')).toBe('private, max-age=5');
    });
});
