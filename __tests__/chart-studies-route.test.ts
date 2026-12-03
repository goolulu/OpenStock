import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const remote = vi.hoisted(()=>({auth:vi.fn(),rate:vi.fn(),fmp:vi.fn(),fetch:vi.fn()}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/better-auth/auth',()=>({getSession:remote.auth}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:remote.rate}));
vi.mock('@/lib/fmp-client',()=>({fetchFmp:remote.fmp,hasFmpKey:()=>true}));
import { GET } from '@/app/api/chart-studies/route';

const query = (group: string, symbol = 'AAPL') => new NextRequest(`http://localhost/api/chart-studies?${new URLSearchParams({group,symbol})}`);
beforeEach(()=>{
    vi.resetAllMocks();
    vi.stubEnv('ORATS_API_TOKEN','');
    remote.auth.mockResolvedValue({user:{id:'owner'}});
    remote.rate.mockResolvedValue(false);
    vi.stubGlobal('fetch',remote.fetch);
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});

describe('signed-in chart study feeds',()=>{
    it('does not contact a data vendor for unauthorized, rate-limited or invalid queries',async()=>{
        remote.auth.mockResolvedValueOnce(null);
        expect((await GET(query('options'))).status).toBe(401);
        expect((await GET(query('arbitrary-path'))).status).toBe(400);
        remote.rate.mockResolvedValueOnce(true);
        expect((await GET(query('fundamentals'))).status).toBe(429);
        expect(remote.fmp).not.toHaveBeenCalled();
        expect(remote.fetch).not.toHaveBeenCalled();
    });

    it('does not invent options numbers when no feed is configured',async()=>{
        expect(await (await GET(query('options'))).json()).toEqual({series:{},state:'not-configured'});
        expect(remote.fetch).not.toHaveBeenCalled();
    });

    it('uses whole-underlying ORATS totals and never returns the server token',async()=>{
        vi.stubEnv('ORATS_API_TOKEN','secret-for-test');
        remote.fetch.mockResolvedValue(Response.json({data:[{ticker:'AAPL',tradeDate:'2026-03-20',cVolu:200,pVolu:50,cOi:2000,pOi:3000}]}));
        const result=await (await GET(query('options'))).json();
        expect(result.series.OPT_OIPCR[0].value).toBe(1.5);
        expect(result.series.OPT_VOL[0].value).toBe(250);
        expect(JSON.stringify(result)).not.toContain('secret-for-test');
        const provider=new URL(remote.fetch.mock.calls[0][0]);
        expect(provider.host).toBe('api.orats.io');
        expect(provider.pathname).toBe('/datav2/hist/cores');
    });

    it('uses only dated FMP floats on unadjusted candles',async()=>{
        remote.fmp.mockImplementation(async (endpoint: string)=>{
            if (endpoint.includes('shares_float')) return [{date:'2026-03-10',floatShares:100}];
            return [{date:'2026-03-11',open:100,high:110,low:80,close:100,volume:20}];
        });
        const result=await (await GET(query('turnover'))).json();
        expect(result.series.FUND_TOR).toEqual([{time:'2026-03-11',value:20}]);
        expect(remote.fmp.mock.calls.some(([endpoint])=>endpoint.endsWith('/non-split-adjusted'))).toBe(true);
    });
});
