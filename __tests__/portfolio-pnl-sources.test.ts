import {describe,it,expect} from 'vitest';
import {pnlSources,matchingMonthPeriod} from '@/lib/portfolio-pnl-sources';
import type {FlexDailyResult, FlexPeriod} from '@/lib/ibkr-flex-core';
const day=(date:string,pnl:number|null,amount?:number):FlexDailyResult=>({date,nav:1000,startingNav:900,cash:null,externalFlow:0,pnl,dailyReturn:null,returnSource:null,hasReport:true,attribution:amount===undefined?[]:[{symbol:'V',kind:'market',amount},{symbol:'Unallocated / FX / fees',kind:'other',amount:10}],cashBreakdown:[{label:'Commissions',amount:-2}]});
describe('calendar P&L sources',()=>{
    it('aggregates real daily sources and reconciles missing days without adding overlapping commissions',()=>{
        const rows=[day('2026-10-01',100,90),day('2026-10-02',40),day('2026-10-05',null,15)];
        expect(pnlSources(rows)).toMatchObject({pnl:140,rows:[{symbol:'V',amount:90}],unexplained:50,knownDays:2,attributedDays:1,totalDays:3,cash:[{label:'Commissions',amount:-6}]});
        expect(pnlSources([rows[1]])).toMatchObject({pnl:40,rows:[],unexplained:40});
        expect(pnlSources([rows[2]])).toMatchObject({pnl:null,rows:[],unexplained:null});
    });
    it('uses only a matching month report instead of adding daily or allocating long periods',()=>{
        const days=[day('2026-10-01',100,90),day('2026-10-30',40)];
        const p:FlexPeriod={from:'2026-10-01',to:'2026-10-31',startingNav:1000,nav:1140,externalFlow:0,twr:null,attribution:[{symbol:'V',kind:'market',amount:120}]};
        expect(matchingMonthPeriod('2026-10',days,[{...p,from:'2026-09-01'}])).toBeUndefined();
        expect(matchingMonthPeriod('2026-10',days,[{...p,to:'2026-10-29'}])).toBeUndefined();
        expect(pnlSources(days,matchingMonthPeriod('2026-10',days,[p]))).toMatchObject({basis:'period',pnl:140,rows:[{symbol:'V',amount:120}],unexplained:20});
    });
});
