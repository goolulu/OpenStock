import { afterEach, expect, it, vi } from 'vitest';
import { fetchYahooFinance } from '@/lib/services/yahoo-fetch';

const target='https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=5m';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('does not set a dispatcher when deployed without a Yahoo proxy', async () => {
    vi.stubEnv('YAHOO_FINANCE_PROXY_URL','');
    const request=vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal('fetch',request);
    await fetchYahooFinance(target,{next:{revalidate:60}});
    expect(request).toHaveBeenCalledWith(target,{next:{revalidate:60}});
});

it('uses a shared request-local dispatcher and does not follow redirects via the proxy', async () => {
    vi.stubEnv('YAHOO_FINANCE_PROXY_URL','http://127.0.0.1:17892');
    const request=vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal('fetch',request);
    await fetchYahooFinance(target,{next:{revalidate:60}});
    await fetchYahooFinance(target);
    expect(request.mock.calls[0][1]).toMatchObject({redirect:'error',next:{revalidate:60},dispatcher:expect.anything()});
    expect(request.mock.calls[0][1].dispatcher).toBe(request.mock.calls[1][1].dispatcher);
    expect(() => fetchYahooFinance('https://financialmodelingprep.com/stable/quote')).toThrow('Invalid Yahoo Finance origin');
    expect(request).toHaveBeenCalledTimes(2);
});

it('does not fall back to direct Yahoo traffic after a proxy connection failure', async () => {
    vi.stubEnv('YAHOO_FINANCE_PROXY_URL','http://127.0.0.1:17892');
    const request=vi.fn().mockRejectedValue(new Error('Proxy unreachable'));
    vi.stubGlobal('fetch',request);
    await expect(fetchYahooFinance(target)).rejects.toThrow('Proxy unreachable');
    expect(request).toHaveBeenCalledTimes(1);
});
