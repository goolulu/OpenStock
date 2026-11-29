import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Real HTTP, synthetic credentials. These fixtures test our transport, not FMP subscription access.
let server: Server;
let requests: URL[];
let handler: (req: IncomingMessage, res: ServerResponse) => void;
let base: string;
const key = 'fixture-only-$&?key';
const reply = (res: ServerResponse, body: unknown = [{ symbol: 'AAPL', price: 100, timestamp: 123 }], status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
};
const pause = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(async () => {
    vi.resetModules();
    requests = [];
    handler = (_req, res) => reply(res);
    server = createServer((req, res) => {
        requests.push(new URL(req.url!, 'http://localhost'));
        handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/stable`;
    vi.stubEnv('FMP_API_BASE_URL', base);
    vi.stubEnv('FMP_API_KEY', key);
});
afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('FMP HTTP boundary', () => {
    it('authenticates by query, encodes parameters, and shares in-flight requests', async () => {
        handler = (_req, res) => setTimeout(() => reply(res), 20);
        const { fetchFmp } = await import('@/lib/fmp-client');
        const [a, b] = await Promise.all([fetchFmp('quote', { symbol: 'BRK-B' }, 3600), fetchFmp('quote', { symbol: 'BRK-B' }, 3600)]);
        expect(a).toEqual(b);
        expect(requests).toHaveLength(1);
        expect(requests[0].pathname).toBe('/stable/quote');
        expect(requests[0].searchParams.get('apikey')).toBe(key);
        expect(requests[0].searchParams.get('symbol')).toBe('BRK-B');
        await expect(fetchFmp('quote', { apikey: key })).rejects.toThrow('server configuration');
        expect(requests).toHaveLength(1);
    });
    it('never exceeds two slots under a queue with new arrivals', async () => {
        let active = 0;
        let maximum = 0;
        handler = (_req, res) => {
            active++;
            maximum = Math.max(maximum, active);
            setTimeout(() => { active--; reply(res); }, 15);
        };
        const { fetchFmp } = await import('@/lib/fmp-client');
        await Promise.all(Array.from({ length: 14 }, (_, n) => fetchFmp('quote', { symbol: `T${n}` })));
        expect(maximum).toBe(2);
        expect(requests).toHaveLength(14);
    });
    it.each([15, 3600])('shares the %i-second quote cache and preserves stale source timestamps', async (ttl) => {
        let now = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        const { fetchFmp } = await import('@/lib/fmp-client');
        const first = await fetchFmp('quote', { symbol: 'AAPL' }, ttl);
        now += ttl * 1000 - 1;
        expect(await fetchFmp('quote', { symbol: 'AAPL' }, ttl)).toEqual(first);
        expect(requests).toHaveLength(1);
        handler = (_req, res) => reply(res, { error: 'fixture credentials must never escape' }, 503);
        now += 2;
        expect(await fetchFmp('quote', { symbol: 'AAPL' }, ttl)).toEqual(first);
        await pause();
        expect(requests).toHaveLength(2);
        expect(await fetchFmp('quote', { symbol: 'AAPL' }, ttl)).toEqual(first);
        expect(requests).toHaveLength(2);
        expect(first).toEqual([{ symbol: 'AAPL', price: 100, timestamp: 123 }]);
    });
    it.each([401, 402, 403, 500, 503])('cools failed resources for HTTP %i without leaking response bodies', async (status) => {
        handler = (_req, res) => reply(res, { url: `${base}?apikey=${key}`, key }, status);
        let now = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        const { fetchFmp } = await import('@/lib/fmp-client');
        await expect(fetchFmp('quote', { symbol: 'AAPL' })).rejects.toThrow(`HTTP ${status}`);
        await expect(fetchFmp('quote', { symbol: 'AAPL' })).rejects.toThrow('cooling down');
        expect(requests).toHaveLength(1);
        now += 60_001;
        handler = (_req, res) => reply(res);
        await expect(fetchFmp('quote', { symbol: 'AAPL' })).resolves.toHaveLength(1);
        expect(requests).toHaveLength(2);
    });
    it('shares 429 cooldown across endpoints and recovers after a minute', async () => {
        let now = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        handler = (_req, res) => reply(res, { error: 'quota' }, 429);
        const { fetchFmp } = await import('@/lib/fmp-client');
        await expect(fetchFmp('quote')).rejects.toThrow('HTTP 429');
        await expect(fetchFmp('profile')).rejects.toThrow('quota is cooling down');
        expect(requests).toHaveLength(1);
        now += 60_001;
        handler = (_req, res) => reply(res);
        await expect(fetchFmp('profile')).resolves.toHaveLength(1);
        expect(requests).toHaveLength(2);
    });
    it.each(['invalid-json', 'error-object'])('sanitizes %s including errors returned with HTTP 200', async (mode) => {
        handler = (_req, res) => mode === 'invalid-json' ? res.end(`invalid ${key}`) : reply(res, { 'Error Message': key });
        const { fetchFmp } = await import('@/lib/fmp-client');
        const error = await fetchFmp('quote').catch((err: Error) => err);
        expect(String(error)).not.toContain(key);
        expect(String(error)).not.toContain('apikey=');
        await expect(fetchFmp('quote')).rejects.toThrow('cooling down');
        expect(requests).toHaveLength(1);
    });
    it('times out after five seconds and releases a slot for queued work', async () => {
        handler = (req, res) => {
            if (!req.url!.includes('stuck')) reply(res);
        };
        const { fetchFmp } = await import('@/lib/fmp-client');
        const jobs = ['stuck1', 'stuck2', 'healthy'].map((symbol) => fetchFmp('quote', { symbol }).catch((err: Error) => err));
        const [a, b, healthy] = await Promise.all(jobs);
        expect(String(a)).toContain('timed out');
        expect(String(b)).not.toContain(key);
        expect(healthy).toEqual([{ symbol: 'AAPL', price: 100, timestamp: 123 }]);
        expect(requests).toHaveLength(3);
    }, 12_000);
    it('sanitizes credential-bearing network exceptions and rejects credentials in the base URL', async () => {
        vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error(`${base}/quote?apikey=${key}`));
        const { fetchFmp } = await import('@/lib/fmp-client');
        const error = await fetchFmp('quote').catch((err: Error) => err);
        expect(String(error)).not.toContain(key);
        expect(String(error)).not.toContain('apikey=');
        vi.resetModules();
        vi.stubEnv('FMP_API_BASE_URL', `${base}?apikey=${key}`);
        const other = await import('@/lib/fmp-client');
        await expect(other.fetchFmp('quote')).rejects.toThrow('without credentials');
        vi.resetModules();
        vi.stubEnv('FMP_API_BASE_URL', `invalid url?apikey=${key}`);
        const invalid = await import('@/lib/fmp-client');
        const invalidError = await invalid.fetchFmp('quote').catch((err: Error) => err);
        expect(String(invalidError)).not.toContain(key);
        expect(String(invalidError)).not.toContain('apikey=');
        expect(requests).toHaveLength(0);
    });
    it('does not send a request when the server key is missing', async () => {
        vi.stubEnv('FMP_API_KEY', '');
        const { fetchFmp } = await import('@/lib/fmp-client');
        await expect(fetchFmp('quote')).rejects.toThrow('not configured');
        expect(requests).toHaveLength(0);
    });
});
