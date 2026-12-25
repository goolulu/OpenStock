const BASE_URL = (process.env.FMP_API_BASE_URL?.trim() || 'https://financialmodelingprep.com/stable').replace(/\/+$/, '');
const MAX_CACHE_ENTRIES = 1000;
const FAILURE_TTL_MS = 60_000;
const cache = new Map<string, { value: unknown; freshUntil: number; failed?: boolean }>();
const pending = new Map<string, Promise<unknown>>();
const waiting: (() => void)[] = [];
let active = 0;
let rateLimitedUntil = 0;

export class RecentFmpFailure extends Error {}

export class FmpHttpError extends Error {
    constructor(readonly status: number) {
        super(`FMP request failed (HTTP ${status})`);
    }
}

// A news refresh on the web server is opportunistic; it must never wait in front of a quote or financial request.
export function canStartBackgroundFmpRequest() { return active === 0 && waiting.length === 0 && Date.now() >= rateLimitedUntil; }

export function hasFmpKey() {
    return Boolean(process.env.FMP_API_KEY?.trim());
}

async function request<T>(url: string, ttl: number): Promise<T[]> {
    const existing = pending.get(url);
    if (existing) return existing as Promise<T[]>;
    const task = (async () => {
        // Transfer a released slot directly to the oldest waiter. A new arrival cannot steal it.
        if (active >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
        else active++;
        try {
            if (Date.now() < rateLimitedUntil) throw new RecentFmpFailure('FMP request quota is cooling down');
            const key = process.env.FMP_API_KEY?.trim();
            if (!key) throw new Error('FMP_API_KEY is not configured');
            const authenticated = new URL(url);
            authenticated.searchParams.set('apikey', key);
            let response: Response;
            try {
                response = await fetch(authenticated.toString(), {
                    signal: AbortSignal.timeout(5000),
                    ...(ttl >= 60 ? { next: { revalidate: ttl } } : { cache: 'no-store' as const }),
                });
            } catch {
                // Fetch errors can include the credential-bearing URL; never propagate them to logs.
                throw new Error('FMP request failed or timed out');
            }
            if (response.status === 429) rateLimitedUntil = Date.now() + FAILURE_TTL_MS;
            if (!response.ok) throw new FmpHttpError(response.status);
            let data: unknown;
            try { data = await response.json(); } catch { throw new Error('FMP returned invalid JSON'); }
            // Stable endpoints used here return arrays. Error objects may arrive with HTTP 200.
            if (!Array.isArray(data)) throw new Error('FMP returned an unexpected response; check API permissions');
            return data as T[];
        } finally {
            const next = waiting.shift();
            if (next) next();
            else active--;
        }
    })().finally(() => pending.delete(url));
    pending.set(url, task);
    return task;
}

export async function fetchFmp<T>(endpoint: string, params: Record<string, string> = {}, ttl = 0): Promise<T[]> {
    let base: URL;
    try { base = new URL(BASE_URL); } catch {
        throw new Error('FMP base URL must be a valid HTTP(S) root');
    }
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
        throw new Error('FMP base URL must be an HTTP(S) root without credentials or query parameters');
    }
    const url = new URL(`${BASE_URL}/${endpoint}`);
    for (const [key, value] of Object.entries(params)) {
        if (key.toLowerCase() === 'apikey') throw new Error('FMP credentials must use server configuration');
        url.searchParams.set(key, value);
    }
    const cacheKey = url.toString(); // Never includes the API key.
    const store = (entry: { value: unknown; freshUntil: number; failed?: boolean }) => {
        if (!cache.has(cacheKey) && cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
        cache.set(cacheKey, entry);
    };
    const refresh = () => request<T>(cacheKey, ttl).then(
        (value) => { store({ value, freshUntil: Date.now() + ttl * 1000 }); return value; },
        (error) => {
            const previous = cache.get(cacheKey);
            store(previous && previous.value !== null
                ? { value: previous.value, freshUntil: Date.now() + FAILURE_TTL_MS, failed: true }
                : { value: null, freshUntil: Date.now() + FAILURE_TTL_MS, failed: true });
            throw error;
        },
    );
    const hit = cache.get(cacheKey);
    if (!hit || (hit.failed && hit.freshUntil <= Date.now())) return refresh();
    if (hit.failed) {
        if (hit.value !== null) return hit.value as T[];
        throw new RecentFmpFailure('FMP endpoint is cooling down');
    }
    if (!ttl) return refresh();
    if (hit.freshUntil <= Date.now()) void refresh().catch(() => {});
    return hit.value as T[];
}
