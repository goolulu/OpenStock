import {describe,it,expect,vi,beforeEach} from 'vitest';
const f=vi.hoisted(()=>vi.fn());
vi.mock('server-only',()=>({}));
vi.mock('@/lib/services/yahoo-fetch',()=>({fetchYahooFinance:f}));
import {getHistoricalUsChartHistory} from '@/lib/services/chart-history';
const fixture=(instrumentType='EQUITY',symbol='V')=>({chart:{result:[{meta:{symbol,currency:'USD',exchangeTimezoneName:'America/New_York',dataGranularity:'1d',instrumentType},timestamp:['2026-01-22','2026-01-23','2026-01-26'].map(d=>Date.parse(d+'T14:30:00Z')/1000),indicators:{quote:[{open:[101,102,999],high:[104,105,1000],low:[100,101,998],close:[102,103,999],volume:[120,130,999999]}]}}]}});
beforeEach(()=>vi.clearAllMocks());
describe('dedicated as-of market data',()=>{
 it('binds the actual provider request cutoff and filters any unexpected future response rows',async()=>{
    f.mockResolvedValueOnce(Response.json(fixture()));
    const h=await getHistoricalUsChartHistory('V','2026-01-23');
    const url=new URL(f.mock.calls[0][0]);expect(url.pathname).toBe('/v8/finance/chart/V');expect(url.searchParams.get('period1')).toBe(String((Date.parse('2026-01-23')-365*86400000)/1000));expect(url.searchParams.get('period2')).toBe(String(Date.parse('2026-01-24')/1000));
    expect(h?.bars.map(b=>b.time)).toEqual(['2026-01-22','2026-01-23']);
    expect(h?.bars.at(-1)).toMatchObject({close:103,volume:130});
 });
 it('rejects wrong-symbol or unsupported metadata, even if bars exist',async()=>{
    f.mockResolvedValueOnce(Response.json(fixture('CRYPTOCURRENCY')));
    await expect(getHistoricalUsChartHistory('V','2026-01-23')).resolves.toBeNull();
    f.mockResolvedValueOnce(Response.json(fixture('EQUITY','MA')));
    await expect(getHistoricalUsChartHistory('V','2026-01-23')).resolves.toBeNull();
 });
});
