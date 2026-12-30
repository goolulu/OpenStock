import {describe,expect,it,vi} from 'vitest';
const {mock,mockHistorical}=vi.hoisted(()=>({mock:vi.fn(),mockHistorical:vi.fn()}));
vi.mock('@/lib/services/chart-history',()=>({getChartHistory:mock,getHistoricalUsChartHistory:mockHistorical}));
import {expectedSessions} from '@/lib/backtest-calendar';
import {getJointChartCandles,getJointChartCandlesAsOf} from '@/lib/services/mcp-chart-history';
describe('joint chart history',()=>{
 it('loads once, creates real weekly aggregation before truncating daily series',async()=>{
  const bars=Array.from({length:150},(_,i)=>({time:new Date(Date.UTC(2026,0,5+i)).toISOString().slice(0,10),open:100+i,high:104+i,low:98+i,close:102+i,volume:100}));
  mock.mockResolvedValueOnce({bars,source:'Yahoo Finance',currency:'USD'});
  const {daily,weekly}=await getJointChartCandles('V',120);
  expect(mock).toHaveBeenCalledTimes(1);
  expect(daily.bars).toHaveLength(120);
  expect(weekly.bars.length).toBeGreaterThan(20);
  expect(weekly.bars[0]).toMatchObject({time:'2026-01-05',open:100,high:110,low:98,close:108,volume:700});
  expect(weekly.bars.at(-1)?.close).toBe(daily.bars.at(-1)?.close);
  expect(weekly.currency).toBe(daily.currency);
 });
 it('cuts exact daily history BEFORE deriving weekly candles; fails on session gaps',async()=>{
  const asOf='2026-04-15';
  const bars=expectedSessions('2025-01-02','2026-04-17').map((time,i)=>({time,open:100+i,high:104+i,low:98+i,close:102+i,volume:100}));
  // A large future value must never contaminate this partial week's high or volume.
  const future=bars.map(b=>b.time>asOf?{...b,high:99999,volume:99999}:b);
  mockHistorical.mockResolvedValueOnce({bars:future,source:'Yahoo Finance',currency:'USD'});
  const {daily,weekly}=await getJointChartCandlesAsOf('V',120,asOf);
  expect(mockHistorical).toHaveBeenCalledWith('V',asOf);
  expect(daily.bars.at(-1)?.time).toBe(asOf);
  expect(weekly.bars.at(-1)).toMatchObject({time:'2026-04-13',close:daily.bars.at(-1)?.close,high:Math.max(...bars.filter(b=>b.time>='2026-04-13'&&b.time<=asOf).map(b=>b.high)),volume:300});
  mockHistorical.mockResolvedValueOnce({bars:future.filter(b=>b.time!==asOf),source:'Yahoo Finance',currency:'USD'});
  await expect(getJointChartCandlesAsOf('V',120,asOf)).rejects.toThrow();
  mockHistorical.mockResolvedValueOnce({bars:future.filter(b=>b.time!=='2026-04-14'),source:'Yahoo Finance',currency:'USD'});
  await expect(getJointChartCandlesAsOf('V',120,asOf)).rejects.toThrow();
 });
});
