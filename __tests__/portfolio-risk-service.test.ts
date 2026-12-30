import {beforeAll,afterAll,beforeEach,describe,it,expect,vi} from 'vitest';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {MongoClient,type Db} from 'mongodb';
import type {FlexPosition} from '@/lib/ibkr-flex-core';
const mocks=vi.hoisted(()=>({yahoo:vi.fn(),fmp:vi.fn(),hasFmp:vi.fn()}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/services/yahoo-fetch',()=>({fetchYahooFinance:mocks.yahoo}));
vi.mock('@/lib/fmp-client',()=>({hasFmpKey:mocks.hasFmp,fetchFmp:mocks.fmp}));
import {createPortfolioRiskService,clearRiskMarketCache,readRiskPortfolio,riskMarketEvidence,riskFxEvidence} from '@/lib/services/portfolio-risk';
import {DEFAULT_RISK_LIMITS} from '@/lib/portfolio-risk';
import {emptyDecision} from '@/lib/investment-decision';
import {positionKey} from '@/lib/portfolio-risk-v03';
import {expectedSessions} from '@/lib/backtest-calendar';
let mongo:MongoMemoryServer,client:MongoClient,db:Db;
const now=new Date('2026-12-27T00:00:00Z');
const date='2026-12-24';
const position=(symbol:string,value:number):FlexPosition=>({conid:symbol,symbol,asset:'STK',appSymbol:symbol,underlying:symbol,currency:'USD',exchange:'NYSE',quantity:value/100,fx:1,multiplier:1,description:symbol,value,valueBase:value,costPrice:100,markPrice:100,unrealized:0,unrealizedBase:0});
function chart(symbol:string,currency='USD',instrumentType='EQUITY',adjusted=true){
    const dates=Array.from({length:40},(_,i)=>new Date(Date.parse('2026-11-15T21:00:00Z')+i*86400000));
    return new Response(JSON.stringify({chart:{result:[{meta:{symbol,currency,instrumentType,exchangeTimezoneName:'America/New_York'},timestamp:dates.map(d=>Math.floor(d.getTime()/1000)),indicators:adjusted?{adjclose:[{adjclose:dates.map((_,i)=>100+i+(i%3))}]}:{quote:[{close:dates.map((_,i)=>100+i)}]}}]}}),{status:200});
}
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('risk_test');},30000);
afterAll(async()=>{await client?.close();await mongo?.stop();});
beforeEach(async()=>{
    await db.dropDatabase();clearRiskMarketCache();vi.clearAllMocks();mocks.hasFmp.mockReturnValue(true);
    mocks.yahoo.mockImplementation((url:string)=>Promise.resolve(chart(new URL(url).pathname.split('/').at(-1)!)));
    mocks.fmp.mockImplementation((_end:string,{symbol}:{symbol:string})=>Promise.resolve([{symbol,currency:'USD',isEtf:false,isFund:false,sector:'Financial Services',industry:'Payments'}]));
    await db.collection('ibkr_flex_configs').insertMany([{_id:'owner1',accountId:'A1',currency:'USD',sealedToken:'NEVER_SERIALIZE'},{_id:'owner2',accountId:'A2',currency:'USD'}] as never[]);
    const row=(owner:string,accountId:string,value:number)=>({owner,accountId,date,nav:10000,startingNav:10000,dailyReturn:0,externalFlow:0,cash:10000-value,positions:[position('V',value)],trades:[{secret:'NEVER_SERIALIZE'}]});
    await db.collection('ibkr_flex_daily').insertMany([row('owner1','A1',2500),row('owner1','old-account',9900),row('owner2','A2',500)]);
});
describe('risk service owner isolation and persistence',()=>{
    it('projects exact owner/account; no token/trade/account IDs; alerts only on dashboard',async()=>{
        const svc=createPortfolioRiskService(db,()=>now);
        const read=await readRiskPortfolio(db,'owner1',now);
        expect(read.positions?.[0].valueBase).toBe(2500);
        const pure=await svc.readDashboard('owner1','SPY',90);
        expect(pure.exposure).toMatchObject({grossPct:25,largestStock:25,cashPct:75});
        expect(await db.collection('portfolio_risk_preferences').countDocuments()).toBe(0);
        const a=await svc.dashboard('owner1','SPY',90),b=await svc.dashboard('owner2','SPY',90);
        expect(a.alerts.some(r=>r.key==='singleStock'&&r.status==='breach')).toBe(true);
        expect(b.alerts).toHaveLength(0);
        expect(b.exposure.largestStock).toBe(5);
        const serialized=JSON.stringify(a);expect(serialized).not.toContain('NEVER_SERIALIZE');expect(serialized).not.toContain('accountRef');expect(serialized).not.toContain('A1');expect(serialized).not.toContain('owner1');
        const repeat=await svc.dashboard('owner1','QQQ',180);expect(repeat.alerts.map(r=>r.id)).toEqual(a.alerts.map(r=>r.id));
        const alert=a.alerts.find(r=>r.key==='singleStock')!;
        await expect(svc.acknowledge('owner2',alert.id)).rejects.toMatchObject({code:'risk_alert_not_found'});
        const ack=await svc.acknowledge('owner1',alert.id);expect(ack.alerts.find(r=>r.id===alert.id)?.acknowledgedAt).toBe(now.toISOString());
        await svc.saveLimits('owner1',{...DEFAULT_RISK_LIMITS,singleStock:40,industry:40});
        const resolved=await svc.dashboard('owner1','SPY',90);
        expect(resolved.alerts.find(r=>r.id===alert.id)?.resolvedAt).toBe(now.toISOString());
        expect((await svc.dashboard('owner2','SPY',90)).limits).toEqual(DEFAULT_RISK_LIMITS);
    });
    it('does not use a different report-date NAV or recover prior stale alerts',async()=>{
        const svc=createPortfolioRiskService(db,()=>now);const before=await svc.dashboard('owner1','SPY',90);
        await db.collection('ibkr_flex_daily').insertOne({owner:'owner1',accountId:'A1',date:'2026-12-25',nav:12000,startingNav:10000,cash:8000,dailyReturn:.2,externalFlow:0});
        const stale=await svc.dashboard('owner1','SPY',90);
        expect(stale).toMatchObject({fresh:false,positionDate:date,navDate:'2026-12-25'});
        expect(stale.exposure.grossPct).toBeNull();
        expect(stale.rules.every(r=>r.status==='unknown')).toBe(true);
        expect(stale.alerts.map(a=>a.id)).toEqual(before.alerts.map(a=>a.id));
        expect((await svc.preview('owner1',{symbol:'V',currency:'USD',amount:1000})).preview).toBeNull();
    });
    it('requires verified equity and actual adjusted closes, rejects fallback raw prices',async()=>{
        mocks.yahoo.mockImplementation((url:string)=>Promise.resolve(chart(new URL(url).pathname.split('/').at(-1)!,'USD','EQUITY',false)));
        const ev=await riskMarketEvidence('V','USD',date);expect(ev.series).toBeNull();expect(ev.profile.kind).toBe('Stock');
        clearRiskMarketCache();
        mocks.yahoo.mockImplementation((url:string)=>Promise.resolve(chart(new URL(url).pathname.split('/').at(-1)!,'USD','ETF')));
        // Provider conflict should become unclassified, not pretend ETF is a direct stock.
        expect((await riskMarketEvidence('V','USD',date)).profile.kind).toBe('Unclassified');
        const svc=createPortfolioRiskService(db,()=>now);expect(await svc.preview('owner1',{symbol:'V',currency:'USD',amount:500})).toEqual({preview:null,reason:'not_verified_stock'});
    });
    it('accepts only exact direct FX with verified quote currency, type, timezone and unique date observations',async()=>{
        const valid={symbol:'USDHKD=X',currency:'HKD',instrumentType:'CURRENCY',exchangeTimezoneName:'Europe/London',dataGranularity:'1d'};
        const response=(meta=valid,timestamps=['2026-12-22','2026-12-23','2026-12-25'])=>new Response(JSON.stringify({chart:{result:[{meta,timestamp:timestamps.map(d=>Date.parse(d+'T00:00Z')/1000),indicators:{adjclose:[{adjclose:[7.7,7.8,7.9]}]}}]}}));
        mocks.yahoo.mockImplementation(async()=>response());
        const fx=await riskFxEvidence('USD','HKD',date);expect(fx).toMatchObject({from:'USD',to:'HKD',pair:'USDHKD=X',exchangeTimezone:'Europe/London',observations:[{date:'2026-12-22',rate:7.7},{date:'2026-12-23',rate:7.8}]});
        expect(decodeURIComponent(String(mocks.yahoo.mock.calls[0][0]))).toContain('USDHKD=X');
        for(const meta of [{...valid,symbol:'HKDUSD=X'},{...valid,currency:'USD'},{...valid,instrumentType:'EQUITY'},{...valid,exchangeTimezoneName:'Asia/Hong_Kong'},{...valid,dataGranularity:'1wk'}]){
            clearRiskMarketCache();mocks.yahoo.mockImplementation(async()=>response(meta));expect(await riskFxEvidence('USD','HKD',date)).toBeNull();
        }
        clearRiskMarketCache();mocks.yahoo.mockImplementation(async()=>response(valid,['2026-12-22','2026-12-22','2026-12-23']));expect(await riskFxEvidence('USD','HKD',date)).toBeNull();
    });
    it('slow FX and benchmark degrade static evidence inside the shared deadline, preserving actual TWR',async()=>{
        await db.collection('ibkr_flex_configs').updateOne({_id:'owner1'} as never,{$set:{currency:'HKD'}});
        const stalled=new Promise<Response>(()=>{});
        mocks.yahoo.mockImplementation((url:string)=>{const symbol=decodeURIComponent(new URL(url).pathname.split('/').at(-1)!);return /^(SPY|QQQ|USDHKD=X)$/.test(symbol)?stalled:Promise.resolve(chart(symbol));});
        const svc=createPortfolioRiskService(db,()=>now),start=Date.now(),result=await svc.readDashboard('owner1','SPY',90);
        expect(Date.now()-start).toBeLessThan(12500);expect(result.risk).toBeDefined();expect(result.v03.static.partial).toBe(true);expect(result.v03.static.volatilityPct).toBeNull();expect(result.v03.static.betas.every(b=>b.beta===null)).toBe(true);
    },15000);
    it('previews same-currency equity buy without writing preferences or altering holdings',async()=>{
        const svc=createPortfolioRiskService(db,()=>now);
        const result=await svc.preview('owner1',{symbol:'V',currency:'USD',amount:500});
        expect(result.preview).toMatchObject({stockWeightBefore:25,stockWeightAfter:30,cashBefore:75,cashAfter:70});
        expect(await db.collection('portfolio_risk_preferences').countDocuments()).toBe(0);
        expect((await readRiskPortfolio(db,'owner1',now)).positions?.[0].valueBase).toBe(2500);
    });
    it('v0.3 computes full common window with frozen input digest and preserves existing actual risk',async()=>{
        const ds=expectedSessions('2025-10-01',date);
        mocks.yahoo.mockImplementation((url:string)=>{const symbol=new URL(url).pathname.split('/').at(-1)!;return Promise.resolve(new Response(JSON.stringify({chart:{result:[{meta:{symbol,currency:'USD',instrumentType:symbol==='V'?'EQUITY':'ETF',exchangeTimezoneName:'America/New_York'},timestamp:ds.map(d=>Date.parse(d+'T21:00:00Z')/1000),indicators:{adjclose:[{adjclose:ds.map((_,i)=>100+i*.1+Math.sin(i/3)*4)}]}}]}}),{status:200}));});
        mocks.fmp.mockImplementation((_end:string,{symbol}:{symbol:string})=>Promise.resolve([{symbol,currency:'USD',isEtf:symbol!=='V',isFund:false,sector:'Financial',industry:'Payments'}]));
        const svc=createPortfolioRiskService(db,()=>now),full=await svc.readDashboard('owner1','SPY',90),short=await svc.readDashboard('owner1','SPY',90,60),again=await svc.readDashboard('owner1','SPY',90);
        expect(full.risk).toEqual(short.risk);expect(full.v03.basis.status).toBe('reconciled');expect(full.v03.static.commonIntervals).toBe(252);expect(short.v03.static.commonIntervals).toBe(60);
        clearRiskMarketCache();await new Promise(r=>setTimeout(r,10));const refetched=await svc.readDashboard('owner1','SPY',90);expect(refetched.v03.static.provenance.digest).toBe(full.v03.static.provenance.digest);expect(refetched.v03.static.provenance.returns).toHaveLength(252);expect(full.v03.static.provenance.digest).toHaveLength(64);expect(full.v03.static.provenance.digest).toBe(again.v03.static.provenance.digest);expect(full.v03.static.provenance.digest).not.toBe(short.v03.static.provenance.digest);
        const original=mocks.yahoo.getMockImplementation()!;clearRiskMarketCache();mocks.yahoo.mockImplementation(async(url:string)=>{const response=await original(url),symbol=new URL(url).pathname.split('/').at(-1);if(symbol!=='QQQ')return response;const body=await response.json();body.chart.result[0].indicators.adjclose[0].adjclose[100]+=3;return Response.json(body);});const changed=await svc.readDashboard('owner1','SPY',90);expect(changed.v03.static.provenance.digest).not.toBe(full.v03.static.provenance.digest);expect(changed.v03.static.volatilityPct).toBe(full.v03.static.volatilityPct);
        expect(full.v03.static.rows[0].signedNavPct).toBe(25);expect(full.v03.static.betas.map(x=>x.beta)).toEqual([expect.closeTo(.25,8),expect.closeTo(.25,8)]);
        expect(await db.collection('portfolio_risk_classifications').countDocuments()).toBe(0);expect(await db.collection('portfolio_risk_stop_links').countDocuments()).toBe(0);expect(await db.collection('portfolio_risk_preferences').countDocuments()).toBe(0);
    });
    it('owner/account-scoped classification and explicit approved stop mapping require exact snapshot and bounded size',async()=>{
        const svc=createPortfolioRiskService(db,()=>now),decisionId='a9424b3d-b5ca-48ae-b924-42b86d4b8759',draft=emptyDecision();draft.title='V plan';draft.stage='monitoring';draft.thesis='Investment';draft.invalidation='Invalidation';draft.plan.stop=90;
        const approved={revision:2,at:'2026-12-20T00:00:00Z',draft},doc={_id:decisionId,owner:'owner1',symbol:'V',approved,revision:3,draft};
        await db.collection('investment_decisions').insertOne(doc as never);
        const position=positionKey((await readRiskPortfolio(db,'owner1',now)).positions![0])!;
        await svc.setClassification('owner1',{instrumentKey:'V|USD',industry:'Custom payments',themes:['软件','金融'],expectedVersion:0});
        const again=await svc.setClassification('owner1',{instrumentKey:'V|USD',industry:'Custom payments',themes:['金融'],expectedVersion:1});expect(again.classification.version).toBe(2);await expect(svc.setClassification('owner1',{instrumentKey:'V|USD',industry:null,themes:[],expectedVersion:1})).rejects.toMatchObject({status:409});
        const input={positionKey:position,snapshotDate:date,quantity:10,decisionId,approvalRevision:2,validThrough:'2027-01-31',expectedVersion:0};
        await expect(svc.linkStop('owner2',input)).rejects.toMatchObject({code:'risk_position_quantity_or_side_invalid'});
        await expect(svc.linkStop('owner2',{...input,quantity:1})).rejects.toMatchObject({code:'risk_approval_not_found_or_changed'});
        await expect(svc.linkStop('owner1',{...input,snapshotDate:'2026-12-23'})).rejects.toMatchObject({code:'risk_snapshot_or_expiry_invalid'});
        await expect(svc.linkStop('owner1',{...input,quantity:26})).rejects.toMatchObject({code:'risk_position_quantity_or_side_invalid'});
        await expect(svc.linkStop('owner1',{...input,approvalRevision:3})).rejects.toMatchObject({code:'risk_approval_not_found_or_changed'});
        await expect(svc.linkStop('owner1',{...input,validThrough:'2026-12-25'})).rejects.toMatchObject({code:'risk_snapshot_or_expiry_invalid'});
        await svc.linkStop('owner1',input);await expect(svc.linkStop('owner1',input)).rejects.toMatchObject({status:409});
        const own=await svc.readDashboard('owner1','SPY',90),other=await svc.readDashboard('owner2','SPY',90);
        expect(own.v03.concentration.rows[0]).toMatchObject({industry:'Custom payments',industrySource:'manual',themes:['金融']});
        expect(other.v03.concentration.rows[0]).toMatchObject({industry:'Payments',industrySource:'FMP',themes:[]});
        expect(own.v03.stops).toMatchObject({estimatedLoss:100,coveragePct:40,uncovered:1});
        expect(other.v03.stops.rows[0]).toMatchObject({status:'unlinked',availableApprovals:[],link:null});
        expect(JSON.stringify(own)).not.toContain('accountRef');
        expect(await db.collection('investment_decisions').findOne({_id:decisionId} as never)).toMatchObject(doc);
        await expect(svc.unlinkStop('owner2',position,1)).rejects.toMatchObject({code:'risk_settings_conflict'});
        await db.collection('investment_decisions').updateOne({_id:decisionId} as never,{$set:{'approved.revision':4}});
        expect((await svc.readDashboard('owner1','SPY',90)).v03.stops.rows[0].status).toBe('approval_changed');
        await svc.unlinkStop('owner1',position,1);await expect(svc.unlinkStop('owner1',position,1)).rejects.toMatchObject({status:409});const relink={...input,approvalRevision:4};await expect(svc.linkStop('owner1',{...relink,expectedVersion:0})).rejects.toMatchObject({status:409});expect((await svc.linkStop('owner1',{...relink,expectedVersion:2})).link.version).toBe(3);await expect(svc.unlinkStop('owner1',position,1)).rejects.toMatchObject({status:409});await svc.unlinkStop('owner1',position,3);
        expect((await svc.readDashboard('owner1','SPY',90)).v03.stops.rows[0].status).toBe('unlinked');
        // Moving to another broker account never imports prior settings or links.
        await db.collection('ibkr_flex_configs').updateOne({_id:'owner1'} as never,{$set:{accountId:'old-account'}});
        expect((await svc.readDashboard('owner1','SPY',90)).v03.concentration.rows[0].industrySource).toBe('FMP');
    });

    it('explicit manual short stop is owner/account/snapshot scoped, versioned, auditable, and leaves Decision unchanged',async()=>{
        const svc=createPortfolioRiskService(db,()=>now),short=position('V',-1000),draft=emptyDecision();draft.title='Existing approved long plan';draft.stage='monitoring';draft.thesis='Existing thesis';draft.invalidation='Existing invalidation';draft.plan.stop=90;
        const decisionId='a9424b3d-b5ca-48ae-b924-42b86d4b8759',existingDecision={_id:decisionId,owner:'owner1',symbol:'V',approved:{revision:2,at:'2026-12-20T00:00:00Z',draft},revision:3,draft};
        await db.collection('investment_decisions').insertOne(existingDecision as never);
        await db.collection('ibkr_flex_daily').updateMany({owner:{$in:['owner1','owner2']}},{$set:{positions:[short],cash:11000}});
        const first=await svc.readDashboard('owner1','SPY',90),other=await svc.readDashboard('owner2','SPY',90),scope=first.v03.stops.shortApprovalScope!,otherScope=other.v03.stops.shortApprovalScope!;
        expect(scope).not.toBe(otherScope);expect(first.v03.stops.rows[0].status).toBe('unlinked');
        const input={positionKey:positionKey(short)!,scope,snapshotDate:date,currency:'USD',holdingQuantity:-10,quantity:4,stop:110,validThrough:'2027-01-31',reason:'Short stop only',confirmed:true as const,expectedVersion:0};
        await expect(svc.approveShortStop('owner2',input)).rejects.toMatchObject({status:409});
        await expect(svc.linkStop('owner1',{positionKey:input.positionKey,snapshotDate:date,quantity:4,decisionId,approvalRevision:2,validThrough:input.validThrough,expectedVersion:0})).rejects.toMatchObject({code:'risk_position_quantity_or_side_invalid'});
        await expect(svc.approveShortStop('owner1',{...input,quantity:11})).rejects.toMatchObject({status:409});
        await expect(svc.approveShortStop('owner1',{...input,holdingQuantity:-11})).rejects.toMatchObject({status:409});
        await expect(svc.approveShortStop('owner1',{...input,currency:'EUR'})).rejects.toMatchObject({status:409});
        await expect(svc.approveShortStop('owner1',{...input,snapshotDate:'2026-12-23'})).rejects.toMatchObject({status:409});
        await expect(svc.approveShortStop('owner1',{...input,validThrough:'2026-12-25'})).rejects.toMatchObject({status:409});
        const saved=await svc.approveShortStop('owner1',input);expect(saved.link.manualApproval).toMatchObject({side:'short',quantity:4,revision:1,reason:'Short stop only',approvedAt:now.toISOString(),holdingQuantity:-10});
        await expect(svc.approveShortStop('owner1',input)).rejects.toMatchObject({status:409});
        const own=await svc.readDashboard('owner1','SPY',90);expect(own.v03.stops).toMatchObject({estimatedLoss:40,coveragePct:40,rows:[{status:'covered',uncoveredQty:6,availableApprovals:[]}]});
        expect((await svc.readDashboard('owner2','SPY',90)).v03.stops.rows[0].status).toBe('unlinked');
        await expect(svc.unlinkStop('owner1',input.positionKey,1)).rejects.toMatchObject({status:409});
        await expect(svc.unlinkStop('owner1',input.positionKey,1,otherScope)).rejects.toMatchObject({status:409});
        await expect(svc.unlinkStop('owner2',input.positionKey,1,scope)).rejects.toMatchObject({status:409});
        const replaced=await svc.approveShortStop('owner1',{...input,stop:95,expectedVersion:1,reason:'Changed limit'});expect(replaced.link.approvalRevision).toBe(2);
        expect((await svc.readDashboard('owner1','SPY',90)).v03.stops).toMatchObject({estimatedLoss:null,breached:1,rows:[{status:'breached',loss:null}]});
        expect((await db.collection('portfolio_risk_stop_links').findOne({owner:'owner1'}))?.manualApprovalHistory).toMatchObject([{revision:1,stop:110,reason:'Short stop only'},{revision:2,stop:95,reason:'Changed limit'}]);
        await expect(svc.unlinkStop('owner1',input.positionKey,1,scope)).rejects.toMatchObject({status:409});
        await svc.unlinkStop('owner1',input.positionKey,2,scope);
        expect((await svc.readDashboard('owner1','SPY',90)).v03.stops.rows[0]).toMatchObject({status:'unlinked',linkVersion:3});
        expect(await db.collection('investment_decisions').countDocuments()).toBe(1);expect(await db.collection('investment_decisions').findOne({_id:decisionId} as never)).toEqual(existingDecision);
        await db.collection('ibkr_flex_configs').updateOne({_id:'owner1'} as never,{$set:{accountId:'old-account'}});
        await expect(svc.approveShortStop('owner1',{...input,expectedVersion:3})).rejects.toMatchObject({status:409});
    });

});
