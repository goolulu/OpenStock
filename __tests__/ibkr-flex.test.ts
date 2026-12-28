import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoClient,type Db } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createFlexService, deriveDailyResults, fetchFlexReport, parseFlexReport, sealToken, unsealToken, validateRange } from '@/lib/ibkr-flex-core';
import { dailyTotals, calendarWeeks, benchmarkSeries, brokerPeriodSummary } from '@/lib/portfolio-math';
import { portfolioMarkers } from '@/lib/portfolio-chart';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const iso='2026-12-23', account='U0000001';
const xml=(date='20261223',attrs={start:10000,nav:10725,flow:400,account,position:10,trade:true})=>`<?xml version="1.0"?><FlexQueryResponse><FlexStatements><FlexStatement accountId="${attrs.account}" fromDate="${date}" toDate="${date}">
<AccountInformation accountId="${attrs.account}" currency="USD"/>
<EquitySummaryInBase><EquitySummaryByReportDateInBase accountId="${attrs.account}" reportDate="${date}" cash="5000" total="${attrs.nav}"/></EquitySummaryInBase>
<ChangeInNAV><ChangeInNAV accountId="${attrs.account}" startingValue="${attrs.start}" endingValue="${attrs.nav}" depositsWithdrawals="${attrs.flow}" assetTransfers="0" internalCashTransfers="0" twr="3.25"/></ChangeInNAV>
<OpenPositions>${attrs.position?'<OpenPosition symbol="AMAT" underlyingSymbol="AMAT" assetCategory="STK" currency="USD" conid="100" position="'+attrs.position+'" costBasisPrice="280" markPrice="300" positionValue="'+attrs.position*300+'" fifoPnlUnrealized="'+attrs.position*20+'" fxRateToBase="1" levelOfDetail="SUMMARY"/><OpenPosition symbol="AMAT 270319C00310000" underlyingSymbol="AMAT" assetCategory="OPT" currency="USD" conid="101" position="2" multiplier="100" costBasisPrice="8" markPrice="10" positionValue="2000" fifoPnlUnrealized="400" fxRateToBase="1" levelOfDetail="SUMMARY"/>':''}</OpenPositions>
<Trades>${attrs.trade?'<Trade symbol="AMAT" assetCategory="STK" currency="USD" conid="100" tradeDate="'+date+'" dateTime="'+date+';102300" buySell="BUY" quantity="5" tradePrice="280" ibCommission="-1" ibCommissionCurrency="USD" fifoPnlRealized="0" tradeID="trade-1" ibExecID="exec-1" levelOfDetail="EXECUTION"/><Trade symbol="AMAT" assetCategory="STK" currency="USD" conid="100" tradeDate="'+date+'" dateTime="'+date+';102300" buySell="BUY" quantity="5" tradePrice="280" ibCommission="-1" ibCommissionCurrency="USD" fifoPnlRealized="0" tradeID="trade-2" ibExecID="exec-2" levelOfDetail="EXECUTION"/>':''}</Trades>
<CashTransactions><CashTransaction currency="USD" reportDate="${date}" type="Deposits/Withdrawals" amount="${attrs.flow}" fxRateToBase="1" transactionID="cash-1"/></CashTransactions><Transfers/>
<MTMPerformanceSummaryInBase><MTMPerformanceSummaryUnderlying symbol="AMAT" assetCategory="STK" total="220"/><MTMPerformanceSummaryUnderlying symbol="AMAT" underlyingSymbol="AMAT" assetCategory="OPT" total="100"/></MTMPerformanceSummaryInBase>
<CorporateActions/>
</FlexStatement></FlexStatements></FlexQueryResponse>`;
const confirmation=(date='20261223')=>`<FlexQueryResponse><FlexStatements><FlexStatement accountId="${account}" fromDate="${date}" toDate="${date}"><TradeConfirms><TradeConfirm accountId="${account}" assetCategory="STK" symbol="AMAT" currency="USD" conid="100" dateTime="${date};102300" buySell="BUY" quantity="5" price="280" execID="exec-1"/></TradeConfirms></FlexStatement></FlexStatements></FlexQueryResponse>`;
describe('IBKR Flex parser and calculations',()=>{
    it('parses exact fills, options, cash flow and NAV, separates external deposit',()=>{
        const r=parseFlexReport(xml(),'activity');expect(r.accountId).toBe(account);expect(r.currency).toBe('USD');
        const d=r.days[0];expect(d.positions).toHaveLength(2);expect(d.positions![1]).toMatchObject({asset:'OPT',quantity:2,multiplier:100,valueBase:2000,appSymbol:'AMAT'});
        expect(d.trades).toHaveLength(2);expect(d.trades![0]).toMatchObject({key:'exec-1',price:280,quantity:5});
        const days=deriveDailyResults(r.days);expect(days[0]).toMatchObject({pnl:325,externalFlow:400,dailyReturn:.0325,returnSource:'broker'});
        expect(days[0].attribution.reduce((s,a)=>s+a.amount,0)).toBe(325);expect(dailyTotals(days)).toMatchObject({pnl:325,flows:400,twr:expect.closeTo(3.25,4)});
        expect(r.days[0].attribution?.length).toBe(1);
    });
    it('retains IB order IDs, close/mixed indicators and exact cancellation codes for trade statistics',()=>{
        const enriched=xml().replace('tradeID="trade-1"','tradeID="trade-1" ibOrderID="12345" openCloseIndicator="O;C" notes="C;P"').replace('tradeID="trade-2"','tradeID="trade-2" ibOrderID="12346" notes="C;Ca" origTradeID="trade-1"');
        const rows=parseFlexReport(enriched,'activity').days[0].trades!;
        expect(rows[0]).toMatchObject({orderId:'12345',openClose:'mixed'});
        expect(rows[1]).toMatchObject({orderId:'12346',openClose:'close',tradeStatus:'cancelled',origTradeID:'trade-1'});
        expect(parseFlexReport(xml(),'activity').days[0].trades![0]).not.toHaveProperty('openClose');
    });
    it('does not mistake asset transfers and period totals for daily investment profit',()=>{
        const r=parseFlexReport(xml().replace('assetTransfers="0"','assetTransfers="200"').replace('internalCashTransfers="0"','internalCashTransfers="100"'),'activity');
        expect(deriveDailyResults(r.days)[0]).toMatchObject({externalFlow:700,pnl:25});
        const multi=xml().replace('fromDate="20261223"','fromDate="20261221"');
        const period=parseFlexReport(multi,'activity');
        expect(period.periods[0]).toMatchObject({from:'2026-12-21',to:iso,nav:10725,startingNav:10000,externalFlow:400,twr:.0325});
        expect(period.days.find(d=>d.date===iso)?.attribution).toBeUndefined();
        expect(deriveDailyResults(period.days).at(-1)?.pnl).toBeNull();
    });
    it('reconstructs dated cash-only transfers when the full official period reconciles',()=>{
        const transfer='<Transfer assetCategory="CASH" currency="SGD" fxRateToBase="0.75371" reportDate="20261222" type="INTERNAL" direction="IN" quantity="0" positionAmount="0" cashTransfer="30"/>';
        const report=xml().replace('fromDate="20261223"','fromDate="20261221"')
            .replace('depositsWithdrawals="400"','depositsWithdrawals="422.6113"')
            .replace('<EquitySummaryInBase>','<EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="20261221" total="10000"/><EquitySummaryByReportDateInBase reportDate="20261222" total="10022.6113"/>')
            .replace('<Transfers/>','<Transfers>'+transfer+'</Transfers>');
        const days=deriveDailyResults(parseFlexReport(report,'activity').days);
        expect(days[0].externalFlow).toBe(0);expect(days[1].externalFlow).toBeCloseTo(22.6113);
        expect(days[1].pnl).toBe(0);expect(days[2].externalFlow).toBe(400);
        // Never assign zero to unreconciled, duplicated or non-cash transfer periods.
        for(const bad of [
            report.replace('depositsWithdrawals="422.6113"','depositsWithdrawals="400"'),
            report.replace('assetCategory="CASH"','assetCategory="STK"'),
            report.replace('quantity="0" positionAmount="0"','quantity="1" positionAmount="100"'),
            report.replace('fxRateToBase="0.75371"','fxRateToBase=""'),
            report.replace('reportDate="20261222" type="INTERNAL"','reportDate="20261220" type="INTERNAL"'),
            report.replace(transfer,transfer+transfer),
        ])expect(parseFlexReport(bad,'activity').days.every(d=>d.externalFlow==null)).toBe(true);
        const withdrawal=report.replace('direction="IN"','direction="OUT"').replace('depositsWithdrawals="422.6113"','depositsWithdrawals="377.3887"');
        expect(parseFlexReport(withdrawal,'activity').days[1].externalFlow).toBeCloseTo(-22.6113);
    });
    it('rejects DTD, non-XML, missing NAV and multiple accounts',()=>{
        expect(()=>parseFlexReport('<!DOCTYPE a [<!ENTITY x "bad">]><a/>','activity')).toThrow('invalid_xml');
        expect(()=>parseFlexReport('CSV,not XML','activity')).toThrow('invalid_xml');
        expect(()=>parseFlexReport(xml().replaceAll('total="10725"','').replaceAll('endingValue="10725"',''),'activity')).toThrow('missing_fields');
        expect(()=>parseFlexReport(xml().replace('accountId="U0000001" currency','accountId="U0000002" currency'),'activity')).toThrow('unsupported_account');
    });
    it('does not invent daily cash flows or returns for missing history',()=>{
        const days=deriveDailyResults([{date:'2026-12-01',nav:100},{date:'2026-12-03',nav:110,externalFlow:0}]);
        expect(days[1].pnl).toBeNull();expect(dailyTotals(days).twr).toBeNull();
        const one=deriveDailyResults([{date:iso,nav:120,startingNav:100,externalFlow:10}]);expect(one[0]).toMatchObject({pnl:10,dailyReturn:null});
        expect(calendarWeeks('2026-12')[0][0]).toBe('2026-11-30');
        expect(validateRange('2024-07-25','2025-07-24')).toBeTruthy(); expect(()=>validateRange('2024-01-01','2026-01-01')).toThrow('invalid_range');
    });
    it('groups actual execution dates separately from chart signals',()=>{
        const r=parseFlexReport(xml(),'activity');
        const bars=[{time:iso,open:280,high:300,low:270,close:290}];
        expect(portfolioMarkers(bars,r.days[0].trades!,'AMAT','USD','1d')).toEqual([{time:iso,side:'BUY',qty:10,count:2,price:null}]);
        expect(portfolioMarkers(bars,r.days[0].trades!,'AMAT','HKD','1d')).toEqual([]);
        expect(portfolioMarkers(bars,r.days[0].trades!,'AMAT','USD','1h')).toEqual([]);
    });
    it('uses adjusted benchmark only when there is a preceding close',()=>{
        const days=deriveDailyResults([{date:iso,nav:120,startingNav:100,externalFlow:0}]);
        expect(benchmarkSeries(days,[{date:'2026-12-22',adjustedClose:100},{date:iso,adjustedClose:105}])[0].value).toBeCloseTo(5);
        expect(benchmarkSeries(days,[{date:iso,adjustedClose:105}])).toEqual([]);
        expect(benchmarkSeries(days,[{date:'2026-12-20',adjustedClose:90},{date:'2026-12-22',adjustedClose:100},{date:iso,adjustedClose:105}],'2026-12-21')[0].value).toBeCloseTo(16.6667);
    });
    it('uses the configured request-local proxy without relaxing HTTPS or redirect checks',async()=>{
        vi.stubEnv('IBKR_FLEX_PROXY_URL','http://127.0.0.1:7890');
        const f=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('<FlexStatementResponse><Status>Success</Status><ReferenceCode>123456</ReferenceCode></FlexStatementResponse>')).mockResolvedValueOnce(new Response(xml()));
        vi.stubGlobal('fetch',f);
        try{
            expect(await fetchFlexReport('1234','111',undefined,{sleep:async()=>{},pollMs:[1]})).toBe(xml());
            expect(f.mock.calls).toHaveLength(2);
            for(const [u,opts] of f.mock.calls){expect(new URL(String(u)).origin).toBe('https://ndcdyn.interactivebrokers.com');expect(opts).toMatchObject({redirect:'error',dispatcher:expect.any(Object)});}
        }finally{vi.unstubAllEnvs();vi.unstubAllGlobals();}
    });
    it('requests fixed HTTPS endpoints; ignores upstream URL; polls only safe report-not-ready error',async()=>{
        const f=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('<FlexStatementResponse><Status>Success</Status><ReferenceCode>123456</ReferenceCode><url>https://malicious.example</url></FlexStatementResponse>')).mockResolvedValueOnce(new Response('<FlexStatementResponse><Status>Warn</Status><ErrorCode>1019</ErrorCode></FlexStatementResponse>')).mockResolvedValueOnce(new Response(xml()));
        expect(await fetchFlexReport('1234','111',{from:iso,to:iso},{fetcher:f,sleep:async()=>{},pollMs:[1,1]})).toBe(xml());
        const send=f.mock.calls[0][0] as URL,poll=f.mock.calls[1][0] as URL;expect(send.hostname).toBe('ndcdyn.interactivebrokers.com');expect(send.searchParams.get('fd')).toBe('20261223');expect(poll.searchParams.get('q')).toBe('123456');expect(poll.hostname).toBe(send.hostname);expect(f.mock.calls[0][1]?.redirect).toBe('error');
    });
});
let mongo:MongoMemoryServer;let client:MongoClient;let db:Db;
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('ibkr-flex-test');},90000);
afterAll(async()=>{await client?.close();await mongo?.stop();});
beforeEach(async()=>{for(const name of ['ibkr_flex_configs','ibkr_flex_daily','ibkr_flex_confirmations','ibkr_flex_sync_logs','ibkr_flex_periods'])await db.collection(name).deleteMany({});process.env.IBKR_FLEX_ENCRYPTION_KEY='test-only-'.repeat(5);});
describe('Flex storage with isolated MongoDB',()=>{
    it('encrypts token, binds it to owner, never returns token, maintains per-account isolation',async()=>{
        const s=createFlexService(db);await s.ensureIndexes();const input={token:'123456789',activityQueryId:'1234',dailyEnabled:true,confirmationEnabled:false};
        await s.save('ownerA',input);
        const raw=await db.collection<{_id:string;sealedToken:string}>('ibkr_flex_configs').findOne({_id:'ownerA'});expect(JSON.stringify(raw)).not.toContain('123456789');
        expect(unsealToken('ownerA',raw!.sealedToken)).toBe('123456789');expect(()=>unsealToken('ownerB',raw!.sealedToken)).toThrow('storage_unavailable');
        expect(sealToken('ownerA','123456789')).not.toEqual(raw!.sealedToken);expect(JSON.stringify(await s.snapshot('ownerA'))).not.toContain('123456789');
        await s.run('ownerA','activity',undefined,xml());expect((await s.snapshot('ownerB')).days).toEqual([]);expect(await s.stock('ownerB','AMAT')).toBeNull();
        const stock=await s.stock('ownerA','AMAT');expect(stock).toMatchObject({quantity:10,costPrice:280,valueBase:3000,unrealizedBase:200,reportDate:iso,costLineAllowed:true});
    });
    it('replaces daily records idempotently; confirmed activity supersedes confirmation; no data loss on error',async()=>{
        const s=createFlexService(db);await s.ensureIndexes();await s.run('a','activity',undefined,xml());await s.run('a','activity',undefined,xml());
        expect((await s.snapshot('a')).trades).toHaveLength(2);expect((await s.snapshot('a')).days).toHaveLength(1);
        await s.run('a','confirmation',undefined,confirmation());expect((await s.snapshot('a')).trades).toHaveLength(2);
        await expect(s.run('a','activity',undefined,'<bad/>')).rejects.toThrow('invalid_xml');expect((await s.snapshot('a')).positions).toHaveLength(2);
        await expect(s.run('a','activity',undefined,xml('20261224',{start:10000,nav:10500,flow:0,account:'U000002',position:0,trade:false}))).rejects.toThrow('account_mismatch');
        await s.run('a','activity',undefined,xml('20261224',{start:10725,nav:10800,flow:0,account,position:0,trade:false}));
        expect((await s.snapshot('a')).positions).toEqual([]);expect((await s.snapshot('a')).positionDate).toBe('2026-12-24');
    });
    it('enriches historical trade metadata only for the same owner and matching unchanged financial fill',async()=>{
        const legacy=xml();
        const verified=legacy.replace('tradeID="trade-1"','tradeID="trade-1" ibOrderID="order-1" openCloseIndicator="C"').replace('tradeID="trade-2"','tradeID="trade-2" ibOrderID="order-2" openCloseIndicator="O"').replace('tradeID="trade-2" ibOrderID="order-2" openCloseIndicator="O"','tradeID="trade-2" ibOrderID="order-2" openCloseIndicator="O"').replace('tradePrice="280" ibCommission="-1" ibCommissionCurrency="USD" fifoPnlRealized="0" tradeID="trade-2"','tradePrice="281" ibCommission="-1" ibCommissionCurrency="USD" fifoPnlRealized="0" tradeID="trade-2"');
        const retrieve=vi.fn().mockResolvedValue(verified);
        let now=new Date('2026-12-24T01:00:00Z');
        const s=createFlexService(db,{fetchReport:retrieve,now:()=>now});
        await s.save('a',{token:'123456789',activityQueryId:'1',dailyEnabled:true,confirmationEnabled:false});
        await s.run('a','activity',undefined,legacy);
        await s.run('b','activity',undefined,legacy);
        const before=await s.snapshot('a'),otherBefore=await s.snapshot('b');
        const result=await s.refreshTradeMetadata('a',{from:iso,to:iso});
        expect(result).toMatchObject({matched:1,updated:1,conflicts:1,unmatched:0});
        const after=await s.snapshot('a');
        expect(after.days).toEqual(before.days);expect(after.positions).toEqual(before.positions);expect(after.securityPnl).toEqual(before.securityPnl);
        expect(after.trades.find(t=>t.tradeID==='trade-1')).toMatchObject({orderId:'order-1',openClose:'close',realizedBase:0});
        expect(after.trades.find(t=>t.tradeID==='trade-2')).not.toHaveProperty('orderId');
        expect((await s.snapshot('b')).trades).toEqual(otherBefore.trades);
        await expect(s.refreshTradeMetadata('a',{from:iso,to:iso})).rejects.toThrow('busy');
        now=new Date(now.valueOf()+7000);
        expect(await s.refreshTradeMetadata('a',{from:iso,to:iso})).toMatchObject({matched:1,updated:0,conflicts:1});
    });
    it('retains the last valid data when fetch fails and disconnecting clears token but keeps history',async()=>{
        const s=createFlexService(db,{fetchReport:async()=>{throw Error('sensitive endpoint?token=123456789');}});
        await s.save('a',{token:'123456789',activityQueryId:'1',dailyEnabled:true,confirmationEnabled:false});await s.run('a','activity',undefined,xml());await expect(s.run('a','activity')).rejects.toThrow('storage_unavailable');
        const data=await s.snapshot('a');expect(data.days).toHaveLength(1);expect(JSON.stringify(data)).not.toContain('123456789');
        await s.disconnect('a');const disconnected=await s.snapshot('a');expect(disconnected.connected).toBe(false);expect(disconnected.days).toHaveLength(1);
    });
    it('deduplicates overlapping historical report periods and retains broker TWR',async()=>{
        const s=createFlexService(db);await s.ensureIndexes();
        await s.run('a','activity',undefined,xml().replace('fromDate="20261223"','fromDate="20261221"'));
        await s.run('a','activity',undefined,xml());
        const snapshot=await s.snapshot('a');
        expect(snapshot.reportPeriods).toHaveLength(2);
        expect(snapshot.contributions.find(c=>c.symbol==='AMAT')?.amount).toBe(320);
        expect(brokerPeriodSummary(snapshot,snapshot.days,true)).toMatchObject({pnl:325,flows:400,twr:expect.closeTo(3.25,4)});
    });
    it('scheduled job checks only configured accounts once after 09:00 Beijing',async()=>{
        let time=new Date('2026-12-24T00:30:00Z');const retrieve=vi.fn().mockResolvedValue(xml());
        const s=createFlexService(db,{fetchReport:retrieve,now:()=>time});
        await s.save('a',{token:'123456789',activityQueryId:'1',dailyEnabled:true,confirmationEnabled:false});
        expect(await s.tick()).toEqual({});expect(retrieve).not.toHaveBeenCalled();
        time=new Date('2026-12-24T01:10:00Z');expect(await s.tick()).toEqual({activity_ok:1});
        time=new Date('2026-12-24T01:25:00Z');expect(await s.tick()).toEqual({});expect(retrieve).toHaveBeenCalledTimes(1);
    });
    it('standalone sync script starts safely with no configured accounts',async()=>{
        const r=await promisify(execFile)(process.execPath,['--experimental-strip-types','scripts/sync-ibkr-flex.mjs'],{env:{...process.env,MONGODB_URI:mongo.getUri('ibkr-empty-test')}});expect(r.stdout).toContain('IBKR Flex synchronization {}');
    });
});
