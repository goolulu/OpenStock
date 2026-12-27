import {describe,expect,it} from 'vitest';
import type {FlexPosition,FlexDailyResult} from '@/lib/ibkr-flex-core';
import {deriveRiskPositions,calculateExposure,adjustedReturns,matchedStats,calculateReturnRisk,correlationMatrix,stressTest,limitStatuses,DEFAULT_RISK_LIMITS,validateRiskLimits,reconcileRiskAlerts,previewRiskBuy,type RiskProfile,type RiskHistory} from '@/lib/portfolio-risk';
const stock=(symbol:string,value:number|null,quantity=1,asset='STK',currency='USD'):FlexPosition=>({conid:symbol,symbol,asset,appSymbol:symbol,underlying:symbol,currency,exchange:'NYSE',quantity,fx:1,multiplier:1,description:symbol,value,valueBase:value,costPrice:null,markPrice:null,unrealized:null,unrealizedBase:null});
const profiles:Record<string,RiskProfile>={V:{kind:'Stock',sector:'Financial',industry:'Payments'},A:{kind:'Stock',sector:'Technology',industry:'Software'},B:{kind:'Stock',sector:'Technology',industry:'Hardware'},C:{kind:'Stock',sector:'Technology',industry:'Hardware'},SGOV:{kind:'ETF / fund',sector:null,industry:null},Q:{kind:'ETF / fund',sector:null,industry:null}};
const rows=[stock('V',20000),stock('A',18000),stock('B',14000),stock('C',12000),stock('SGOV',16000),stock('PUT',-1000,-1,'OPT')];
const positions=deriveRiskPositions(rows,100000,profiles)!;
const exposure=calculateExposure(positions,100000,20000);
const noRisk=calculateReturnRisk({days:[],prices:{},window:90,benchmark:'SPY',end:null},'USD');
const d=(date:string,startingNav:number,nav:number,ret:number|null):FlexDailyResult=>({date,startingNav,nav,cash:0,externalFlow:0,pnl:nav-startingNav,dailyReturn:ret,returnSource:ret===null?null:'broker',attribution:[],hasReport:true});
describe('portfolio risk signed market value and unknown fields',()=>{
    it('aggregates cash separately, signed shorts and derivative market value but no ETF lookthrough',()=>{
        expect(exposure).toMatchObject({grossPct:81,longPct:80,shortPct:1,netPct:79,stockNetPct:64,stockGrossPct:64,cashPct:20,largestStock:20,topThree:52,largestSector:44,knownCount:6,positionCount:6,residual:1000});
        expect(positions.find(p=>p.symbol==='SGOV')).toMatchObject({kind:'ETF / fund',sector:null});
        expect(positions.find(p=>p.symbol==='PUT')).toMatchObject({kind:'Derivative',value:-1000});
    });
    it('never substitutes zero for absent base market value, asset type or sector',()=>{
        const p=deriveRiskPositions([stock('Q',null),stock('MYSTERY',-100,-1),stock('V',2000),stock('A',1000)],10000,{...profiles,A:{...profiles.A,sector:null}});
        const e=calculateExposure(p,10000,1000);
        expect(e).toMatchObject({grossPct:null,stockNetPct:null,largestStock:null,largestSector:null,unknownBaseCount:1,unclassifiedCount:1,knownCount:3});
        expect(calculateExposure(null,1000,100)).toMatchObject({gross:null,net:null,largestStock:null,stockGrossPct:null,positionCount:null});
        expect(deriveRiskPositions([stock('V',100,-1)],1000,profiles)?.[0].value).toBeNull();
    });
    it('groups identical direct-stock positions by symbol rather than counting every lot separately',()=>{
        const p=deriveRiskPositions([stock('V',1000),stock('V',1000),stock('A',1000)],10000,profiles)!;
        expect(calculateExposure(p,10000,1000)).toMatchObject({largestStock:20,topThree:30,largestSector:20});
    });
});
describe('adjusted series, exact date interval and cash-flow adjusted history',()=>{
    it('does not match a two-session return to a one-session return merely by end date',()=>{
        const a=adjustedReturns([{date:'2026-11-12',adjustedClose:100},{date:'2026-11-13',adjustedClose:102},{date:'2026-11-16',adjustedClose:103}]);
        const b=adjustedReturns([{date:'2026-11-12',adjustedClose:100},{date:'2026-11-16',adjustedClose:103}]);
        expect(matchedStats(a,b)).toMatchObject({samples:0,correlation:null,beta:null});
    });
    it('uses covariance and at least 30 valid aligned observations',()=>{
        let a=new Map<string,number>(),b=new Map<string,number>();
        for(let i=0;i<40;i++){a.set('d'+i,(i%6-3)*.02);b.set('d'+i,(i%6-3)*.01);}
        expect(matchedStats(a,b)).toMatchObject({samples:40,correlation:expect.closeTo(1),beta:expect.closeTo(2)});
        b=new Map([...b.entries()].slice(0,29));expect(matchedStats(a,b).correlation).toBeNull();
        a=new Map([...a.keys()].map(k=>[k,0]));expect(matchedStats(a,a).correlation).toBeNull();
    });
    it('does not count cash flow as return and catches missing/unreconciled rows',()=>{
        const hist:RiskHistory={window:90,benchmark:'SPY',end:'2026-12-04',prices:{},days:[
            d('2026-12-01',100,100,0),{...d('2026-12-02',100,200,0),externalFlow:100},d('2026-12-03',200,180,-.1),d('2026-12-04',180,198,.1)
        ]};
        const r=calculateReturnRisk(hist,'USD');
        expect(r.maxDrawdown).toBeCloseTo(-10);expect(r.currentDrawdown).toBeCloseTo(-1);expect(r.volatility).toBeNull();
        hist.days[3].startingNav=190;expect(calculateReturnRisk(hist,'USD').maxDrawdown).toBeNull();
        hist.days=[d('2026-12-01',100,100,0),d('2026-12-04',100,100,0)];expect(calculateReturnRisk(hist,'USD').maxDrawdown).toBeNull();
    });
    it('does not compute cross-currency FX-adjusted correlation from local currency prices',()=>{
        const obs=Array.from({length:42},(_,i)=>({date:new Date(Date.parse('2026-10-01')+i*86400000).toISOString().slice(0,10),adjustedClose:100+i+(i%3)}));
        const matrix=correlationMatrix([{symbol:'USD',currency:'USD',source:'Yahoo Finance',date:'2026-11-11',observations:obs},{symbol:'HKD',currency:'HKD',source:'Yahoo Finance',date:'2026-11-11',observations:obs}],'USD',90,'2026-11-11');
        expect(matrix[0].cells[0].correlation).toBeCloseTo(1);expect(matrix[0].cells[1]).toMatchObject({samples:0,correlation:null});expect(matrix[1].cells[1].correlation).toBeNull();
    });
});
describe('deterministic stress scenarios and limits',()=>{
    it('multiplies joint shocks and uses signed shorts, with non-covered securities null',()=>{
        expect(stressTest(positions,100000,{stockShock:-10,sector:'',sectorShock:0})).toMatchObject({pnl:-6400,pnlPct:expect.closeTo(-6.4),partialNav:93600,coveredCount:4,totalCount:6});
        const joint=stressTest(positions,100000,{stockShock:-10,sector:'Technology',sectorShock:-25});
        expect(joint.rows.find(r=>r.symbol==='A')).toMatchObject({shock:expect.closeTo(-32.5),pnl:expect.closeTo(-5850)});
        expect(joint.rows.find(r=>r.symbol==='SGOV')).toMatchObject({pnl:null,covered:false});
        const shorts=deriveRiskPositions([stock('V',-10000,-1)],100000,profiles)!;
        expect(stressTest(shorts,100000,{stockShock:-10,sector:'',sectorShock:0}).pnl).toBe(1000);
        expect(stressTest(null,null,{stockShock:-10,sector:'',sectorShock:0}).pnl).toBeNull();
    });
    it('validates strict thresholds, handles equality/warning, and does not recover unknown metrics',()=>{
        expect(validateRiskLimits({...DEFAULT_RISK_LIMITS,cash:-1})).toBeNull();
        expect(validateRiskLimits({...DEFAULT_RISK_LIMITS,x:1})).toBeNull();
        const rules=limitStatuses(exposure,noRisk,DEFAULT_RISK_LIMITS,true);
        expect(rules.find(r=>r.key==='singleStock')?.status).toBe('warning');
        expect(rules.find(r=>r.key==='industry')?.status).toBe('breach');
        const first=reconcileRiskAlerts([],rules,'first',key=>key);
        expect(first).toHaveLength(3);
        const unknownRows=limitStatuses(exposure,noRisk,DEFAULT_RISK_LIMITS,false);
        expect(reconcileRiskAlerts(first,unknownRows,'unknown',key=>key)).toEqual(first);
        const next=limitStatuses(exposure,noRisk,{...DEFAULT_RISK_LIMITS,singleStock:30,industry:60,topThree:80},true);
        expect(reconcileRiskAlerts(first,next,'recovered',key=>key).every(a=>a.resolvedAt==='recovered')).toBe(true);
    });
    it('preview recalculates cash/stock risk, excludes short cover and missing cash',()=>{
        const p=previewRiskBuy(positions,exposure,noRisk,DEFAULT_RISK_LIMITS,{symbol:'V',currency:'USD',amount:5000,sector:'Financial'},true,'USD')!;
        expect(p).toMatchObject({stockWeightBefore:20,stockWeightAfter:25,cashBefore:20,cashAfter:15});
        expect(p.after.find(r=>r.key==='singleStock')?.status).toBe('breach');
        expect(previewRiskBuy(positions,exposure,noRisk,DEFAULT_RISK_LIMITS,{symbol:'V',currency:'HKD',amount:5000,sector:'Financial'},true,'USD')).toBeNull();
        expect(previewRiskBuy(positions,exposure,noRisk,DEFAULT_RISK_LIMITS,{symbol:'V',currency:'USD',amount:21000,sector:'Financial'},true,'USD')).toBeNull();
        expect(previewRiskBuy(positions,exposure,noRisk,DEFAULT_RISK_LIMITS,{symbol:'V',currency:'USD',amount:5000,sector:'Financial'},false,'USD')).toBeNull();
    });
});
