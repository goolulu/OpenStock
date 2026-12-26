import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortfolioSnapshot } from '@/lib/ibkr-flex-core';
const yahoo=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/services/yahoo-fetch',()=>({fetchYahooFinance:yahoo}));
vi.mock('@/database/mongoose',()=>({connectToDatabase:vi.fn()}));
import { getPortfolioBenchmark } from '@/lib/services/ibkr-flex';
const snapshot={currency:'USD',coverage:{from:'2026-12-22',to:'2026-12-23'},reportPeriods:[]} as Pick<PortfolioSnapshot,'currency'|'coverage'|'reportPeriods'>;
const response=(currency='USD',adjusted=true)=>Response.json({chart:{result:[{timestamp:[Date.parse('2026-12-22T20:00:00Z')/1000,Date.parse('2026-12-23T20:00:00Z')/1000],meta:{currency},indicators:adjusted?{adjclose:[{adjclose:[100,105]}]}:{quote:[{close:[100,110]}]}}]}});
beforeEach(()=>yahoo.mockReset());
describe('Portfolio adjusted-price benchmark',()=>{
    it('gets independent dividend-adjusted SPY and QQQ series and retains date and cache semantics',async()=>{
        yahoo.mockImplementation(async()=>response());
        const expected=[{date:'2026-12-22',adjustedClose:100},{date:'2026-12-23',adjustedClose:105}];
        expect(await getPortfolioBenchmark(snapshot)).toEqual(expected);
        expect(await getPortfolioBenchmark(snapshot,'QQQ')).toEqual(expected);
        expect(yahoo.mock.calls.map(([url])=>new URL(url).pathname)).toEqual(['/v8/finance/chart/SPY','/v8/finance/chart/QQQ']);
        expect(new URL(yahoo.mock.calls[1][0]).searchParams.get('includeAdjustedClose')).toBe('true');
        expect(yahoo.mock.calls[1][1].next).toEqual({revalidate:86400});
    });
    it('never substitutes raw close, wrong currency or fabricated price history',async()=>{
        yahoo.mockResolvedValueOnce(response('USD',false));
        expect(await getPortfolioBenchmark(snapshot,'QQQ')).toBeUndefined();
        yahoo.mockResolvedValueOnce(response('EUR'));
        expect(await getPortfolioBenchmark(snapshot,'QQQ')).toBeUndefined();
        yahoo.mockRejectedValueOnce(new Error('unreachable'));
        expect(await getPortfolioBenchmark(snapshot,'QQQ')).toBeUndefined();
        expect(await getPortfolioBenchmark({...snapshot,currency:'EUR'},'QQQ')).toBeUndefined();
        expect(yahoo).toHaveBeenCalledTimes(3);
    });
});
