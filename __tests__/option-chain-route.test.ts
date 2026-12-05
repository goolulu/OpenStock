import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const remote=vi.hoisted(()=>({auth:vi.fn(),rate:vi.fn(),chain:vi.fn()}));
vi.mock('@/lib/better-auth/auth',()=>({getSession:remote.auth}));
vi.mock('@/lib/rate-limit',()=>({isRateLimited:remote.rate}));
vi.mock('@/lib/services/option-chain',()=>({
    getChartOptionChain:remote.chain,
    OptionProviderError:class extends Error {constructor(readonly kind:string) {super(kind);}},
}));
import { GET } from '@/app/api/option-chain/route';
import { OptionProviderError } from '@/lib/services/option-chain';

const q=(query:string)=>new NextRequest('http://localhost/api/option-chain?'+query);
beforeEach(()=>{
    vi.resetAllMocks(); remote.auth.mockResolvedValue({user:{id:'user'}}); remote.rate.mockResolvedValue(false);
});
it('checks authorization, ticker and expiration before contacting the data provider',async()=>{
    remote.auth.mockResolvedValueOnce(null);
    expect((await GET(q('symbol=AMAT'))).status).toBe(401);
    expect((await GET(q('symbol=AMAT&expiration=2026-02-31'))).status).toBe(400);
    expect((await GET(q('symbol=%5ENDX'))).status).toBe(400);
    remote.rate.mockResolvedValueOnce(true);
    expect((await GET(q('symbol=AMAT'))).status).toBe(429);
    expect(remote.chain).not.toHaveBeenCalled();
});
it('keeps successful quote responses private and distinguishable from missing config',async()=>{
    remote.chain.mockRejectedValueOnce(new OptionProviderError('not_configured'));
    const unavailable=await GET(q('symbol=AMAT'));
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({error:'not_configured'});
    remote.chain.mockResolvedValueOnce({feed:'indicative',expirations:[],contracts:[],truncated:false});
    const res=await GET(q('symbol=AMAT&expiration=2026-12-18&anchor=301'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('private');
    expect(remote.chain).toHaveBeenLastCalledWith('AMAT','2026-12-18',301);
});
