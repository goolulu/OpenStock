import {describe,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/services/chart-history',()=>({getChartHistory:mock}));
import {getJointChartCandles} from '@/lib/services/mcp-chart-history';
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
});
