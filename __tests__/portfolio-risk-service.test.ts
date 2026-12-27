import {beforeAll,afterAll,beforeEach,describe,it,expect,vi} from 'vitest';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {MongoClient,type Db} from 'mongodb';
import type {FlexPosition} from '@/lib/ibkr-flex-core';
const mocks=vi.hoisted(()=>({yahoo:vi.fn(),fmp:vi.fn(),hasFmp:vi.fn()}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/services/yahoo-fetch',()=>({fetchYahooFinance:mocks.yahoo}));
vi.mock('@/lib/fmp-client',()=>({hasFmpKey:mocks.hasFmp,fetchFmp:mocks.fmp}));
import {createPortfolioRiskService,clearRiskMarketCache,readRiskPortfolio,riskMarketEvidence} from '@/lib/services/portfolio-risk';
import {DEFAULT_RISK_LIMITS} from '@/lib/portfolio-risk';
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
    it('previews same-currency equity buy without writing preferences or altering holdings',async()=>{
        const svc=createPortfolioRiskService(db,()=>now);
        const result=await svc.preview('owner1',{symbol:'V',currency:'USD',amount:500});
        expect(result.preview).toMatchObject({stockWeightBefore:25,stockWeightAfter:30,cashBefore:75,cashAfter:70});
        expect(await db.collection('portfolio_risk_preferences').countDocuments()).toBe(0);
        expect((await readRiskPortfolio(db,'owner1',now)).positions?.[0].valueBase).toBe(2500);
    });
});
