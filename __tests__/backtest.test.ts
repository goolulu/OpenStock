import {describe,it,expect} from 'vitest';
import {configSchema,eligibleDay,sourceAvailable,lastCompletedDay,type Config,type History,type Source,type Bar} from '@/lib/backtest';
import {expectedSessions} from '@/lib/backtest-calendar';
import {runBacktest,evaluate} from '@/lib/backtest-engine';
import {parseYahoo} from '@/lib/services/backtest-market';
const config:Config={symbol:'V',source:'chart',sourceId:'chart:1',start:'2026-01-05',end:'2026-01-09',capital:10000,maxWeight:20,commission:1,slippageBps:0,benchmark:'SPY',fast:2,slow:3};
const b=(date:string,open=100,high=open+2,low=open-2,close=open,dividend=0):Bar=>({date,open,high,low,close,adjustedClose:close,dividend});
const hist=(symbol:string,bars:Bar[],splits:string[]=[]):History=>({symbol,bars,splits,retrievedAt:'2026-06-30T00:00:00Z',source:'Yahoo Finance',currency:'USD'});
const dates=expectedSessions('2026-01-05','2026-01-09');
const bench=hist('SPY',dates.map(d=>b(d)));
const source:Source={id:'chart:1',source:'chart',symbol:'V',version:'v1',issuedAt:'2026-01-02T22:00:00Z',direction:'positive',instrument:'equity',currency:'USD',thesis:'Original',invalidation:'Original limit',snapshot:{},plan:{entries:[{low:95,high:100,limit:100,weightPct:null,quantity:null,condition:'price-only'}],stop:90,targets:[{price:110,action:'take'}],targetWeight:null,riskPct:null,exitRule:''}};
describe('backtest deterministic engine',()=>{
it('never buys before publication, stop wins on same-bar conflict, exact costs, closed win denominator',()=>{const stock=hist('V',[b(dates[0],100,112,89,105),...dates.slice(1).map(d=>b(d,120))]);const r=runBacktest(config,stock,bench,bench,source);expect(r.fills.map(f=>[f.date,f.side,f.quantity,f.price])).toEqual([[dates[0],'BUY',19,100],[dates[0],'SELL',19,90]]);expect(r.metrics.returnPct).toBeCloseTo(-1.92);expect(r.metrics.fees).toBe(2);expect(r.metrics.winRatePct).toBe(0);expect(r.executionState).toBe('filled');expect(r.metrics.endingShares).toBe(0);});
it('no fill if price never reaches entry; not scored a loss; incomplete sizing rejects',()=>{const s=hist('V',dates.map(d=>b(d,120)));const r=runBacktest(config,s,bench,bench,source);expect(r.executionState).toBe('no-fill');expect(r.metrics.winRatePct).toBeNull();expect(r.metrics.returnPct).toBe(0);expect(sourceAvailable({...source,source:'committee'})).toBe(false);});
it('gap through stop uses open including slippage and gives dividends only to carried positions',()=>{const stock=hist('V',[b(dates[0],99,105,96,102),b(dates[1],85,90,80,88,1),...dates.slice(2).map(d=>b(d,100))]);const r=runBacktest({...config,slippageBps:10},stock,bench,bench,source);expect(r.fills[1].price).toBeCloseTo(84.915);expect(r.metrics.dividends).toBe(20);expect(r.fills[1].reason).toBe('stop-gap');});
it('EMA trigger uses previous close only; extending future bars cannot change earlier executions',()=>{const all=expectedSessions('2025-12-15','2026-01-09');const stock=hist('V',all.map(d=>b(d,d<'2026-01-06'?100:120))),sp=hist('SPY',all.map(d=>b(d)));const c={...config,source:'ema' as const,sourceId:undefined};const r=runBacktest(c,stock,sp,sp),r2=runBacktest({...c,end:'2026-01-07'},stock,sp,sp);expect(r.fills[0].date).toBe('2026-01-07');expect(r2.fills).toEqual(r.fills.filter(f=>f.date<='2026-01-07'));expect(r.metrics.closedTrades).toBe(0);expect(r.metrics.winRatePct).toBeNull();});
it('rejects missing session, even when both benchmarks omit same date; split after frozen issue also rejects',()=>{expect(()=>runBacktest(config,hist('V',dates.slice(1).map(d=>b(d))),bench,bench,source)).toThrow('missing_session');const short=hist('SPY',dates.slice(0,-1).map(d=>b(d)));expect(()=>runBacktest(config,bench,short,short,source)).toThrow('calendar_incomplete');expect(()=>runBacktest(config,hist('V',dates.map(d=>b(d)),['2026-02-01']),bench,bench,source)).toThrow('split_not_supported');});
it('validates NY date before and after open, holidays + daylight savings',()=>{expect(eligibleDay('2026-01-05T14:29:59Z')).toBe('2026-01-05');expect(eligibleDay('2026-01-05T14:30:00Z')).toBe('2026-01-06');expect(eligibleDay('2026-07-06T13:29:00Z')).toBe('2026-07-06');expect(lastCompletedDay(new Date('2026-12-29T02:30:00Z'))).toBe('2026-12-27');expect(expectedSessions('2026-12-24','2026-12-28')).toEqual(['2026-12-24','2026-12-28']);expect(expectedSessions('2025-01-09','2025-01-10')).toEqual(['2025-01-10']);expect(expectedSessions('2026-04-02','2026-04-06')).toEqual(['2026-04-02','2026-04-06']);});
it('scores true total return only when checkpoint matures; neutral is not directional; future values ignored',()=>{const dates=expectedSessions('2026-01-05','2026-03-31'),stock=hist('V',dates.map((d,i)=>({...b(d,100+i),adjustedClose:100+i}))),sp=hist('SPY',dates.map(d=>b(d))),qq=hist('QQQ',dates.map(d=>b(d)));expect(evaluate(30,source,stock,sp,qq,'2026-01-25','x').status).toBe('pending');const result=evaluate(30,{...source,direction:'neutral'},stock,sp,qq,'2026-03-31','x');expect(result.status).toBe('scored');expect(result.end).toBe('2026-02-04');expect(result.directionalVerdict).toBe('not-applicable');expect(result.excessSpy).toBeGreaterThan(10);expect(result.planState).toBe('not-applicable');expect(evaluate(180,source,stock,sp,qq,'2026-03-31','x').status).toBe('pending');});
it('no future dates or invalid source config; parse provider null close and non-US metadata',()=>{expect(configSchema.safeParse({...config,sourceId:undefined}).success).toBe(false);const fixture={chart:{result:[{meta:{currency:'USD',instrumentType:'EQUITY',exchangeTimezoneName:'America/New_York',dataGranularity:'1d',symbol:'V'},timestamp:[Date.parse('2026-01-05T14:30:00Z')/1000],indicators:{quote:[{open:[100],high:[102],low:[98],close:[null]}],adjclose:[{adjclose:[100]}]}}]}};expect(()=>parseYahoo('V',fixture,'2026-01-05','2026-01-05','x')).toThrow('incomplete_daily_bar');fixture.chart.result[0].indicators.quote[0].close[0]=100 as never;expect(parseYahoo('V',fixture,'2026-01-05','2026-01-05','x').bars[0].adjustedClose).toBe(100);fixture.chart.result[0].meta.currency='HKD';expect(()=>parseYahoo('V',fixture,'2026-01-05','2026-01-05','x')).toThrow('unsupported');});
it('ignores later incomplete OHLC while retaining later splits; missing required bars still reject',()=>{
 const fixture={chart:{result:[{meta:{currency:'USD',instrumentType:'EQUITY',exchangeTimezoneName:'America/New_York',dataGranularity:'1d',symbol:'AMZN'},timestamp:['2026-12-24','2026-12-28'].map(d=>Date.parse(d+'T14:30:00Z')/1000),indicators:{quote:[{open:[100,100],high:[102,102],low:[98,98],close:[100,null]}],adjclose:[{adjclose:[100,null]}]},events:{splits:{later:{date:Date.parse('2026-12-28T14:30:00Z')/1000}}}}]}};
 const historical=parseYahoo('AMZN',fixture,'2026-12-24','2026-12-28','x','2026-12-24');
 expect(historical.bars.map(b=>b.date)).toEqual(['2026-12-24']);
 expect(historical.splits).toEqual(['2026-12-28']);
 const frozen={...source,symbol:'AMZN',issuedAt:'2026-12-23T22:00:00Z'};
 const sp=hist('SPY',[b('2026-12-24')]);
 expect(()=>runBacktest({...config,symbol:'AMZN',start:'2026-12-24',end:'2026-12-24'},historical,sp,sp,frozen)).toThrow('split_not_supported');
 expect(()=>parseYahoo('AMZN',fixture,'2026-12-24','2026-12-28','x','2026-12-28')).toThrow('incomplete_daily_bar:2026-12-28');
 expect(expectedSessions('2026-12-31','2027-01-04')).toEqual(['2026-12-31','2027-01-04']);
});
});

it('retrospective date does not overwrite issue time and a delayed schedule cannot backdate trades',()=>{
 const all=expectedSessions('2026-01-05','2026-02-02'),stock=hist('V',all.map(d=>b(d))),sp=hist('SPY',all.map(d=>b(d)));
 const simulation:Source={...source,chartMode:'historical',asOf:'2026-01-02',issuedAt:'2026-12-01T22:00:00Z'};
 const score=evaluate(5,simulation,stock,sp,sp,'2026-01-09','actual scoring');expect(score.start).toBe('2026-01-05');expect(score.end).toBe('2026-01-09');
 expect(score.planResult?.warnings.some(w=>w.includes('Not prospective'))).toBe(true);
 const scheduled:Source={...simulation,chartMode:'scheduled',issuedAt:'2026-01-05T15:00:00Z'};
 expect(evaluate(5,scheduled,stock,sp,sp,'2026-01-09','later').status).toBe('pending');
 expect(evaluate(5,scheduled,stock,sp,sp,'2026-01-12','later').start).toBe('2026-01-06');
});
