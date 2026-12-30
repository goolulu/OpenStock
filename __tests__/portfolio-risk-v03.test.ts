import {describe,it,expect} from 'vitest';
import {calculateConcentration,navBasis,staticIntervals,intervalReturns,ledoitWolf,contributions,staticRisk,stopCoverage,stopDistance,positionKey,occOption,derivativeExposure,type NavBasis,type StopApproval,type StopLink,type FxSeries} from '@/lib/portfolio-risk-v03';
import {deriveRiskPositions,type RiskPosition,type RiskPriceSeries} from '@/lib/portfolio-risk';
import type {FlexPosition} from '@/lib/ibkr-flex-core';
const asOf='2026-12-24',base:NavBasis={nav:100,currency:'USD',date:asOf,status:'reconciled',residual:0,roundingTolerance:.03};
const r=(symbol:string,value:number|null,kind:RiskPosition['kind']='Stock',currency='USD',asset='STK'):RiskPosition=>({id:symbol,symbol,appSymbol:symbol,currency,asset,kind,quantity:value===null?1:Math.sign(value),sector:null,industry:null,value,weight:value});
const p=(symbol:string,quantity=10,mark=100,extra:Partial<FlexPosition>={}):FlexPosition=>({conid:symbol,symbol,underlying:symbol,appSymbol:symbol,asset:'STK',currency:'USD',exchange:'NYSE',quantity,fx:1,multiplier:1,description:symbol,markPrice:mark,costPrice:100,value:mark*quantity,valueBase:mark*quantity,unrealized:0,unrealizedBase:0,...extra});
const dates=(keys:string[])=>[keys[0].split('|')[0],...keys.map(k=>k.split('|')[1])];
const series=(symbol:string,ds:string[],currency='USD',scale=1):RiskPriceSeries=>({symbol,currency,source:'Yahoo Finance',date:ds.at(-1)!,exchangeTimezone:'America/New_York',observations:ds.map((date,i)=>({date,adjustedClose:100+scale*(i*.1+Math.sin(i/3)*4)}))});
describe('portfolio risk v0.3 exposure and covariance',()=>{
 it('groups same security/currency absolute stock+ETF gross; excludes other categories and handles missing denominator',()=>{
    const rows=[r('V',60),r('V',-20),r('SPY',20,'ETF / fund','USD','ETF'),r('V',10,'Stock','HKD'),r('CASH',500,'Bond','USD','BILL'),r('V',100,'Derivative','USD','OPT')];
    const a=calculateConcentration(rows,base,{'V|USD':{industry:'Payments',source:'FMP',observedAt:'2026-12-24T00:00Z'}},[{instrumentKey:'V|USD',industry:'Custom',themes:['AI算力','软件'],version:2,updatedAt:'2026-12-24T00:00Z'}]);
    expect(a.eligibleGross).toBe(110);expect(a.coveredGross).toBe(110);expect(a.hhi).toBeCloseTo((80/110)**2+(20/110)**2+(10/110)**2);expect(a.effectiveCount).toBeCloseTo(1/a.hhi!);
    expect(a.top1NavPct).toBe(80);expect(a.top3NavPct).toBe(110);expect(a.top5NavPct).toBe(110);
    expect(a.rows[0]).toMatchObject({key:'V|USD',gross:80,net:40,industry:'Custom',industrySource:'manual',classificationVersion:2,signedNavPct:40});
    expect(a.themes.map(x=>x.navPct)).toEqual([80,80]);expect(a.themeCoveragePct).toBeCloseTo(80/110*100);expect(a.etfGross).toBe(20);
    const incomplete=calculateConcentration([...rows,r('UNKNOWN',null)],base);
    expect(incomplete.eligibleGross).toBeNull();expect(incomplete.coveragePct).toBeNull();expect(incomplete.knownEligibleGross).toBe(110);expect(incomplete.partial).toBe(true);expect(incomplete.hhi).toBeCloseTo(a.hhi!);
    expect(navBasis(null,100,rows,asOf,'USD').nav).toBeNull();expect(navBasis(100,null,rows,asOf,'USD').status).toBe('partial');expect(navBasis(100,100,rows,asOf,'USD').status).toBe('unreconciled');
    const unreconciled=calculateConcentration(rows,{...base,status:'unreconciled'});expect(unreconciled.hhi).toBeCloseTo(a.hhi!);expect(unreconciled.top3NavPct).toBeNull();expect(unreconciled.rows[0].navPct).toBeNull();
    expect(calculateConcentration(rows,{...base,status:'partial'}).top3NavPct).toBe(110);
 });
 it('uses book-consistent golden Ledoit–Wolf fixture independently computed with NumPy trace/dot and verified sklearn 1.10.0',()=>{
    const x=[[1,.3,2],[2,.8,1.7],[-1,-.5,-1.3],[4,2.2,3.1],[3,1.9,3],[-2,-1.1,-1.8],[-4,-1.8,-2.8],[0,.1,.2],[1,.6,.9],[-1,-.3,-1.2]].map(a=>a.map(v=>v/100));
    const fit=ledoitWolf(x)!;expect(fit.lambda).toBeCloseTo(0.16182882879577432,12);expect(fit.mu).toBeCloseTo(0.00035024,12);
    const golden=[[0.0004933661091948336,0.0002224506288376015,0.0003676218756901733],[0.0002224506288376015,0.0001728159264794895,0.00018635897820554756],[0.0003676218756901733,0.00018635897820554756,0.00038453796432567683]];
    fit.daily.forEach((row,i)=>row.forEach((value,j)=>expect(value).toBeCloseTo(golden[i][j],13)));
    // Positive diagonal and principal minors suffice for this three-variable symmetric golden matrix.
    const m=fit.daily;expect(m[0][0]).toBeGreaterThanOrEqual(0);expect(m[0][0]*m[1][1]-m[0][1]**2).toBeGreaterThanOrEqual(0);
    expect(m[0][0]*(m[1][1]*m[2][2]-m[1][2]**2)-m[0][1]*(m[0][1]*m[2][2]-m[1][2]*m[0][2])+m[0][2]*(m[0][1]*m[1][2]-m[1][1]*m[0][2])).toBeGreaterThanOrEqual(0);
    expect(ledoitWolf([[1],[2],[3]])?.lambda).toBe(0);
 });
 it('CCTR identity 60/40, negative hedge contribution, and zero variance unknown',()=>{
    const identity=contributions([.6,.4],[[1,0],[0,1]])!;
    expect(identity.rows[0].sharePct).toBeCloseTo(69.23076923);expect(identity.rows[1].sharePct).toBeCloseTo(30.76923077);expect(identity.sumSharesPct).toBeCloseTo(100);expect(identity.sumVolatilityPp).toBeCloseTo(identity.volatilityPct);
    const hedge=contributions([1,-.5],[[1,.8],[.8,1]])!;expect(hedge.rows[1].sharePct).toBeLessThan(0);expect(hedge.sumSharesPct).toBeCloseTo(100);expect(hedge.sumVolatilityPp).toBeCloseTo(hedge.volatilityPct);
    expect(contributions([.6,.4],[[0,0],[0,0]])).toBeNull();
 });
 it('fixed interval windows use N+1 true sessions, exact FX both ends; no weekend/holiday or missing-price returns',()=>{
    const keys=staticIntervals(asOf,60),ds=dates(keys);expect(keys).toHaveLength(60);expect(ds).toHaveLength(61);expect(ds).not.toContain('2026-11-26');
    const full=series('V',ds),gapped=series('V',ds.filter((_,i)=>i!==20));
    expect(intervalReturns(full,'USD',keys).size).toBe(60);expect(intervalReturns(gapped,'USD',keys).size).toBe(58);
    expect(intervalReturns({...full,exchangeTimezone:'Asia/Hong_Kong'},'USD',keys).size).toBe(0);
    const fx:FxSeries={from:'USD',to:'HKD',source:'Yahoo Finance',observedAt:'2026-12-24T00:00Z',observations:ds.map((date,i)=>({date,rate:7.8+i*.001}))};
    expect(intervalReturns(full,'HKD',keys).size).toBe(0);
    expect(intervalReturns(full,'HKD',keys,fx).get(keys[0])).toBeCloseTo(full.observations[1].adjustedClose*fx.observations[1].rate/(full.observations[0].adjustedClose*fx.observations[0].rate)-1);
    expect(intervalReturns(full,'HKD',keys,{...fx,observations:fx.observations.filter((_,i)=>i!==20)}).size).toBe(58);
    expect(intervalReturns(full,'HKD',keys,{...fx,to:'CAD'}).size).toBe(0);
 });
 it('minimum removed gross is exact, not greedy: keeps two smaller compatible names and excludes highest solo name',()=>{
    const keys=staticIntervals(asOf,120),ds=dates(keys);
    const rows=[r('AAA',40),r('BBB',35),r('CCC',30)],prices={'AAA|USD':series('AAA',ds.slice(0,61)),'BBB|USD':series('BBB',ds.slice(-61)),'CCC|USD':series('CCC',ds.slice(-61)),'SPY|USD':series('SPY',ds),'QQQ|USD':series('QQQ',ds)};
    const s=staticRisk(rows,base,120,{prices,fx:{}});
    expect(s.commonIntervals).toBe(60);expect(s.rows.map(r=>r.key)).toEqual(['BBB|USD','CCC|USD']);expect(s.excluded).toMatchObject([{key:'AAA|USD',reason:'minimum_gross_common_overlap_prune'}]);expect(s.coveredGross).toBe(65);expect(s.eligibleCoveragePct).toBeCloseTo(65/105*100);expect(s.grossNavPct).toBe(65);expect(s.rows.map(r=>r.signedNavPct)).toEqual([35,30]);expect(s.sumSharesPct).toBeCloseTo(100);expect(s.sumVolatilityPp).toBeCloseTo(s.volatilityPct!);expect(s.partial).toBe(true);
    expect(s.targetStart).toBe(ds[0]);expect(s.commonStart).toBe(ds[60]);expect(s.targetEnd).toBe(asOf);
 });
 it('preserves raw weights and tops 20; missing FX/coverage and an unreconciled NAV never fabricate metrics',()=>{
    const keys=staticIntervals(asOf,60),ds=dates(keys),rows=Array.from({length:21},(_,i)=>r('T'+i,21-i));
    const prices=Object.fromEntries([...rows.map(r=>[r.symbol+'|USD',series(r.symbol,ds)]),['SPY|USD',series('SPY',ds)],['QQQ|USD',series('QQQ',ds)]]);
    const s=staticRisk(rows,base,60,{prices,fx:{}});expect(s.rows).toHaveLength(20);expect(s.excluded).toMatchObject([{key:'T20|USD',reason:'top20_cap'}]);expect(s.grossNavPct).toBe(230);expect(s.betas[0].beta).toBeCloseTo(2.30);expect(s.betas[1].beta).toBeCloseTo(2.30);
    const partial=staticRisk([...rows.slice(0,1),r('UNKNOWN',null)],{...base,status:'partial'},60,{prices,fx:{}});expect(partial.eligibleGross).toBeNull();expect(partial.eligibleCoveragePct).toBeNull();expect(partial.volatilityPct).not.toBeNull();
    expect(staticRisk(rows,{...base,status:'unreconciled'},60,{prices,fx:{}})).toMatchObject({volatilityPct:null,grossNavPct:null,reason:'nav_unreconciled'});
    const missingFx=staticRisk(rows.slice(0,1),{...base,currency:'HKD'},60,{prices,fx:{}});expect(missingFx.volatilityPct).toBeNull();expect(missingFx.excluded[0].reason).toBe('missing_historical_fx');
    expect(staticRisk(rows.slice(0,1),{...base,nav:null,status:'unavailable'},60,{prices,fx:{}}).volatilityPct).toBeNull();
 });
});
it('NYSE December 31 2021 was an open regular session',()=>{expect(staticIntervals('2022-01-03',60)).toContain('2021-12-31|2022-01-03');});
describe('explicit stop coverage and verified derivatives',()=>{
 const approval:StopApproval={id:'decision1',symbol:'V',currency:'USD',revision:2,approvedAt:'2026-12-20T00:00Z',stop:90,title:'V plan',active:true,instrument:'equity'};
 const position=p('V'),key=positionKey(position)!;
 const link:StopLink={positionKey:key,decisionId:approval.id,approvalRevision:2,stop:90,quantity:4,holdingQuantity:10,sourceDate:'2026-12-20',validThrough:'2027-01-30',linkedAt:'2026-12-20T00:00Z',version:1};
 const calc=(raw=position,links=[link],ap=[approval],today=asOf)=>stopCoverage([raw],deriveRiskPositions([raw],100,{V:{kind:'Stock',sector:null,industry:null}}),base,links,ap,today);
 it('uses bounded linked quantity, marks breach and leaves no-stop, short, changed approval/qty and expiry unknown',()=>{
    expect(stopDistance(100,90,4,'long')).toEqual({breached:false,distance:10,amount:40});expect(stopDistance(100,110,4,'short')).toEqual({breached:false,distance:10,amount:40});
    expect(stopDistance(95,90,4,'short')?.amount).toBeNull();expect(stopDistance(85,90,4,'long')?.amount).toBeNull();
    const covered=calc();expect(covered.estimatedLoss).toBe(40);expect(covered.coveragePct).toBe(40);expect(covered.rows[0]).toMatchObject({coveredQty:4,uncoveredQty:6,status:'covered'});
    const notReconciled=stopCoverage([position],deriveRiskPositions([position],100),{...base,status:'unreconciled'},[link],[approval],asOf);expect(notReconciled).toMatchObject({estimatedLoss:40,estimatedLossNavPct:null,grossNavPct:null,coveragePct:40});
    expect(calc(p('V',10,85)).rows[0]).toMatchObject({status:'breached',loss:null,coveredQty:4});
    expect(calc(position,[]).rows[0].status).toBe('unlinked');
    expect(calc(position,[{...link,stop:null}],[{...approval,stop:null}]).rows[0].status).toBe('explicit_no_stop');
    expect(calc(p('V',-10)).rows[0].status).toBe('holding_changed');
    expect(calc(p('V',11)).rows[0].status).toBe('holding_changed');expect(calc(position,[link],[{...approval,revision:3}]).rows[0].status).toBe('approval_changed');
    expect(calc(position,[link],[approval],'2027-02-01').rows[0].status).toBe('expired_or_snapshot_unavailable');
    expect(calc(position,[{...link,quantity:11}]).rows[0].status).toBe('holding_changed');
    expect(calc(p('V',10,100,{markPrice:null}))).toMatchObject({linkedGross:400,pricedGross:0,estimatedLoss:null,partial:true,rows:[{status:'missing_mark_or_fx',linkedQty:4,coveredQty:4}]});
    expect(stopCoverage([position,position],deriveRiskPositions([position,position],100),base,[link],[approval],asOf).rows.every(r=>r.status==='ambiguous_position')).toBe(true);
 });
 it('requires independently approved exact short risk linkage, computes partial coverage, and marks breached/expired/replaced approval unknown',()=>{
    const short=p('V',-10),manualApproval={id:'manual-short',revision:1,approvedAt:link.linkedAt,side:'short' as const,positionKey:key,currency:'USD',holdingQuantity:-10,quantity:4,stop:110,sourceDate:link.sourceDate,validThrough:link.validThrough,reason:'Independent short stop'};
    const shortLink:StopLink={...link,decisionId:manualApproval.id,approvalRevision:1,stop:110,holdingQuantity:-10,manualApproval};
    expect(calc(short,[],[approval]).rows[0]).toMatchObject({side:'short',status:'unlinked',loss:null,availableApprovals:[]});
    expect(calc(short,[{...link,holdingQuantity:-10}]).rows[0]).toMatchObject({status:'approval_changed',loss:null});
    expect(calc(short,[shortLink])).toMatchObject({estimatedLoss:40,coveragePct:40,rows:[{status:'covered',linkedQty:4,coveredQty:4,uncoveredQty:6,loss:40}]});
    expect(calc(p('V',-10,110),[shortLink])).toMatchObject({estimatedLoss:null,breached:1,rows:[{status:'breached',distance:0,loss:null}]});
    expect(calc(p('V',-10,115),[shortLink]).rows[0]).toMatchObject({status:'breached',loss:null});
    expect(calc(p('V',-11),[shortLink]).rows[0].status).toBe('holding_changed');
    expect(calc(short,[{...shortLink,manualApproval:{...manualApproval,revision:2}}]).rows[0].status).toBe('approval_changed');
    expect(calc(short,[{...shortLink,manualApproval:{...manualApproval,currency:'EUR'}}]).rows[0].status).toBe('approval_changed');
    expect(calc(short,[shortLink],[],'2027-02-01').rows[0].status).toBe('expired_or_snapshot_unavailable');
    expect(calc(short,[{...shortLink,unlinked:true}]).rows[0].status).toBe('unlinked');
    expect(calc(short,[shortLink],[]).rows[0].status).toBe('covered');
 });
 it('aligns exact nonzero filtered positions even when zero rows occur before and between holdings',()=>{
    const before=p('Z',0),interleaved=p('W',0),other=p('AAA',2,25);
    const raw=[before,other,interleaved,position],derived=deriveRiskPositions(raw,100,{AAA:{kind:'Stock',sector:null,industry:null},V:{kind:'Stock',sector:null,industry:null}})!;
    const coverage=stopCoverage(raw,derived,base,[link],[approval],asOf);
    expect(coverage.rows.map(r=>[r.symbol,r.gross])).toEqual([['AAA',50],['V',1000]]);
    expect(coverage.rows[1]).toMatchObject({status:'covered',coveredQty:4,coveredGross:400,loss:40});expect(coverage.eligibleGross).toBe(1050);
    // If a caller supplies mismatched position order, never borrow another security's value.
    const mismatched=stopCoverage(raw,[...derived].reverse(),base,[link],[approval],asOf);
    expect(mismatched.rows.find(r=>r.symbol==='V')).toMatchObject({gross:null,status:'missing_mark_or_fx',loss:null});
 });
 it('separates conditional gross option and futures obligations from marked notional and leaves unknowns explicit',()=>{
    const put=p('V  270115P00100000',-2,2.5,{asset:'OPT',underlying:'V',appSymbol:'V',multiplier:100});
    const call=p('V  270219C00150000',1,5,{asset:'OPT',underlying:'V',appSymbol:'V',multiplier:100});
    const shortCall=p('V  270219C00150000',-2,5,{asset:'OPT',underlying:'V',appSymbol:'V',multiplier:100});
    const bad=p('X  270219C00150000',-1,5,{asset:'OPT',underlying:'V',appSymbol:'V',multiplier:100});
    const future=p('ESM7',-2,100,{asset:'FUT',underlying:'ES',appSymbol:null,multiplier:50});
    const d=derivativeExposure([put,call,shortCall,bad,future],base,[r('V',500)]);
    expect(occOption(put)).toMatchObject({expiry:'2027-01-15',strike:100,putCall:'put'});expect(occOption(bad)).toBeNull();
    expect(d.rows[0]).toMatchObject({side:'short',contractNotionalBase:20000,markedNotionalBase:500,conditionalCashBase:20000,cashKind:'short_put_assignment'});
    expect(d.optionalLongCallCashBase).toBe(15000);expect(d.rows[2].deliveryUnits).toBe(200);expect(d.rows[2].settlement).toBe('unverified');
    expect(d.futureNotionalBase).toBe(10000);expect(d.rows[4].expiry).toBeNull();expect(d.within30).toMatchObject({positions:1,contracts:2});expect(d.days31to90.positions).toBe(2);expect(d.unknownExpiry.positions).toBe(2);expect(d.unknownNotionalCount).toBe(1);expect(d.shortPutOrUnknownShortOptionCount).toBe(1);expect(d.optionalLongCallOrUnknownLongOptionCount).toBe(0);expect(d.coverageComplete).toBe(false);expect(d.greeks).toBeNull();expect(d.margin).toBeNull();expect(derivativeExposure(null,base)).toMatchObject({reportAvailable:false,positionCount:null,unknownNotionalCount:null,within30:{positions:null,contracts:null},shortPutCashBase:null});expect(stopCoverage(null,null,base,[],[],asOf)).toMatchObject({reportAvailable:false,breached:null,unlinked:null,uncovered:null});expect(derivativeExposure([put],{...base,currency:null},[r('V',500)]).shortPutCashBase).toBeNull();
 });
});
