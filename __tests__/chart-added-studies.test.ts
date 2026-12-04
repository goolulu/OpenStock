import { describe, expect, it } from 'vitest';
import { historicalVolatility, onBalanceVolume, rateOfChange, volumeAverage } from '@/lib/chart-technical-studies';
import { dowBreadthPoints, fundamentalStudyPoints, ivPercentilePoints, optionStudyPoints, turnoverPoints } from '@/lib/chart-external-studies';
import type { ChartBar } from '@/lib/chart-bars';

const bar = (time: string, close=100, volume=200): ChartBar<string> => ({time,close,open:close,high:close,low:close,volume});
const eps = (date: string, acceptedDate: string, period: string, epsDiluted: number, fiscalYear='2025') =>
    ({date,acceptedDate,period,epsDiluted,fiscalYear,reportedCurrency:'USD'});

describe('additional chart studies', () => {
    it('calculates technical inputs without treating absent volume as zero', () => {
        expect(rateOfChange([100,120,80,110],2)).toEqual([undefined,undefined,(.8-1)*100,(110/120-1)*100]);
        expect(onBalanceVolume([100,101,101,98,99,100],[10,50,12,undefined,40,3])).toEqual([0,50,50,undefined,0,3]);
        expect(volumeAverage([10,20,undefined,4,6],2)).toEqual([undefined,15,undefined,undefined,5]);
        const hv = historicalVolatility([100,110,100],2,252);
        expect(hv.slice(0,2)).toEqual([undefined,undefined]);
        expect(hv[2]).toBeCloseTo(Math.log(1.1)*Math.sqrt(2*252)*100);
    });

    it('applies EPS only after publication and requires four consecutive filed quarters for TTM', () => {
        const annual = [eps('2025-12-31','2026-01-30 16:08:00','FY',8)];
        const quarters = [
            eps('2025-03-31','2025-05-01 07:30:00','Q1',1), eps('2025-06-30','2025-08-01 07:30:00','Q2',2),
            eps('2025-09-30','2025-11-01 07:30:00','Q3',3), eps('2025-12-31','2026-01-30 16:08:00','Q4',4),
        ];
        const prices = ['2026-01-29','2026-01-30','2026-02-02'].map(time=>bar(time));
        const result = fundamentalStudyPoints(annual,quarters,prices);
        expect(result.FUND_EPS_FY).toEqual([{time:'2026-02-02',value:8}]);
        expect(result.FUND_EPS_Q?.map(p=>p.value)).toEqual([3,3,4]);
        expect(result.FUND_PE_STATIC?.map(p=>p.value)).toEqual([undefined,undefined,12.5]);
        expect(result.FUND_PE_TTM?.map(p=>p.value)).toEqual([undefined,undefined,10]);
        expect(result.FUND_EARNINGS_YIELD?.at(-1)?.value).toBe(10);
        expect(fundamentalStudyPoints(annual,quarters.filter((_,i)=>i!==1),prices).FUND_PE_TTM?.at(-1)?.value).toBeUndefined();
    });

    it('shows a loss in earnings yield but leaves P/E undefined', () => {
        const quarters=[1,2,3,4].map(i=>eps(`2025-0${i}-15`,`2025-0${i+1}-15 09:00:00`,`Q${i}`,-1));
        const out=fundamentalStudyPoints([],quarters,[bar('2025-12-01')]);
        expect(out.FUND_EARNINGS_YIELD?.[0].value).toBe(-4);
        expect(out.FUND_PE_TTM?.[0].value).toBeUndefined();
    });

    it('sums end-of-day option contracts and skips an undefined put/call ratio', () => {
        const time='2026-08-28';
        const result=optionStudyPoints([{tradeDate:time,cVolu:20,pVolu:5,cOi:0,pOi:90}]);
        expect(result.OPT_OI).toEqual([{time,value:90}]);
        expect(result.OPT_OIPCR).toEqual([]);
        expect(result.OPT_VOL).toEqual([{time,value:25}]);
        expect(result.OPT_VOLPCR).toEqual([{time,value:.25}]);
        expect(ivPercentilePoints([{tradeDate:time,ivRank1y:45,ivPct1y:80},{tradeDate:'2026-08-27',ivRank1y:10}])).toEqual([{time,value:80}]);
    });

    it('requires a dated and nonstale free float, with no future backfill on TOR', () => {
        const snapshots=[{date:'2026-08-01',floatShares:2000}];
        const data=turnoverPoints(snapshots,['2026-07-20','2026-08-05','2026-12-01'].map(time=>bar(time)));
        expect(data.map(p=>p.value)).toEqual([undefined,10,undefined]);
    });

    it('uses historical Dow members and strict own SMA200; missing constituents leave a gap', () => {
        const warmup=Array.from({length:202},(_,i)=>new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10));
        const series = (end:number,missing=false) => warmup.slice(0,missing ? 201 : undefined).map((time,i)=>bar(time,i>=199 ? end : 100));
        const dates=warmup.slice(-3), roster=['A','B'];
        const changes=[{date:dates[1],added:'A',removed:'C'}];
        const histories=new Map([['A',series(120)],['B',series(100,true)],['C',series(80)]]);
        expect(dowBreadthPoints(dates,roster,changes,histories,2).map(p=>p.value)).toEqual([0,50,undefined]);
    });
});
