import { describe, expect, it } from 'vitest';
import type { PortfolioSnapshot, FlexTrade } from '@/lib/ibkr-flex-core';
import { packPortfolioOverview, unpackPortfolioOverview, parsePortfolioDetailQuery, portfolioDetail } from '@/lib/portfolio-views';
import { brokerPeriodSummary, dailyTotals, benchmarkSeries } from '@/lib/portfolio-math';
const snap:PortfolioSnapshot={
    connected:true, account:'••••1234', currency:'USD', settings:{activityQueryId:'123',confirmationQueryId:'',expiresOn:'',dailyEnabled:true,confirmationEnabled:false},lastSuccess:null,lastSuccessDate:'2026-12-23',lastError:null,positionDate:null,positions:null,
    days:[{date:'2026-12-23',nav:10725,startingNav:10000,cash:5000,externalFlow:400,pnl:325,dailyReturn:.0325,returnSource:'broker',hasReport:true,attribution:[{symbol:'AMAT',amount:325,kind:'market'}],cashBreakdown:[{label:'Fees',amount:-1}]}],
    trades:Array.from({length:65},(_,i)=>({symbol:'AMAT',underlying:'AMAT',date:'2026-12-23',key:String(i)}) as FlexTrade),tradesTruncated:false,logs:[{kind:'activity',at:'2026-12-23T00:00:00Z',status:'ok'}],coverage:{from:'2026-12-23',to:'2026-12-23'},contributions:Array.from({length:10},(_,i)=>({symbol:'X'+i,amount:i,kind:'market'})),contributionComplete:true,
    reportPeriods:[{from:'2026-12-23',to:'2026-12-23',startingNav:10000,nav:10725,externalFlow:400,twr:.0325}],securityPnl:[{symbol:'AMAT',realized:0,unrealized:200,dividends:0,commission:-1}],benchmark:[{date:'2026-12-22',adjustedClose:100},{date:'2026-12-23',adjustedClose:103}],
};
describe('Portfolio view contract',()=>{
    it('keeps all exact chart/KPI values but excludes private details not needed for the overview',()=>{
        const packed=packPortfolioOverview(snap);
        expect(packed).not.toHaveProperty('trades');
        expect(packed).not.toHaveProperty('securityPnl');
        expect(packed).not.toHaveProperty('logs');
        expect(JSON.stringify(packed.days)).not.toContain('AMAT');
        expect(packed.contributions).toHaveLength(8);
        const decoded=unpackPortfolioOverview(JSON.parse(JSON.stringify(packed)));
        expect(dailyTotals(decoded.days)).toMatchObject({pnl:325,flows:400,twr:expect.closeTo(3.25)});
        expect(brokerPeriodSummary(decoded,decoded.days)).toEqual(brokerPeriodSummary(snap,snap.days));
        expect(benchmarkSeries(decoded.days,decoded.benchmark)).toEqual(benchmarkSeries(snap.days,snap.benchmark));
        expect(decoded.days[0].cash).toBe(5000);
        expect(decoded.reportPeriods).toEqual(snap.reportPeriods);
    });
    it('returns full calendar details only for the requested month',()=>{
        expect(portfolioDetail(snap,{view:'calendar',month:'2026-12'})).toEqual({days:snap.days});
        expect(portfolioDetail(snap,{view:'calendar',month:'2026-11'})).toEqual({days:[]});
    });
    it('pages and filters executions without losing the total or truncation status',()=>{
        expect(portfolioDetail(snap,{view:'trades',page:0,date:'',q:''})).toMatchObject({trades:expect.any(Array),total:65,page:0,tradesTruncated:false});
        expect(portfolioDetail(snap,{view:'trades',page:1,date:'2026-12-23',q:'AMAT'})).toEqual({trades:snap.trades.slice(50),total:65,page:1,tradesTruncated:false});
        expect(portfolioDetail(snap,{view:'trades',page:199,date:'',q:'not matching'})).toEqual({trades:[],total:0,page:0,tradesTruncated:false});
    });
    it('validates filters before performing a query',()=>{
        for(const input of ['view=calendar&month=2026-13','view=calendar','view=trades&page=-1','view=trades&page=200','view=trades&date=2026-02-30','view=unknown'])expect(parsePortfolioDetailQuery(new URLSearchParams(input))).toBeNull();
        expect(parsePortfolioDetailQuery(new URLSearchParams('view=trades&q=amat'))).toEqual({view:'trades',page:0,date:'',q:'AMAT'});
    });
});
