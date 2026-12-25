import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoClient, type Db } from 'mongodb';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { createStockNewsService, canonicalNewsUrl, newsRefreshMinutes, NEWS_COLLECTION, NEWS_CONTROL_COLLECTION } from '@/lib/stock-news-core';
import { normalizeFmpNews,toFmpSymbol } from '@/lib/fmp';
import { normalizeAlphaiNews } from '@/lib/actions/alphai.helpers';

let mongo:MongoMemoryServer;let client:MongoClient;let db:Db;let time:Date;
const env={FMP_API_KEY:'TEST_ONLY',STOCK_NEWS_DAILY_LIMIT:'60'};
const eligible=(s:string)=>/^[A-Z]+$/.test(s)&&s!=='SPX';
const adapters={normalizeFmpNews,toFmpSymbol,normalizeAlphaiNews,eligible};
const row=(symbol:string,title:string,url:string, publishedDate='2026-12-23 09:15:00')=>({symbol,title,url,publishedDate,publisher:'Fixture Wire',text:'Source snippet'});
const json=(data:unknown,status=200)=>Promise.resolve(Response.json(data,{status}));
beforeAll(async()=>{mongo=await MongoMemoryServer.create();client=new MongoClient(mongo.getUri());await client.connect();db=client.db('stock-news-test');},90000);
afterAll(async()=>{await client?.close();await mongo?.stop();});
beforeEach(async()=>{for(const name of [NEWS_COLLECTION,NEWS_CONTROL_COLLECTION,'watchlists','watchlistlists'])await db.collection(name).deleteMany({});time=new Date('2026-12-23T15:00:00Z');});
const service=(fetcher:typeof fetch, e:Record<string,string|undefined>=env)=>createStockNewsService(db,adapters,{now:()=>time,fetcher,env:e});

describe('stock news cache and refresh with actual MongoDB and mocked upstream',()=>{
 it('reads without calling provider; stores ticker-specific rows, deduplicates normalized URLs, and respects 15-minute cache',async()=>{
  const fetcher=vi.fn<typeof fetch>().mockResolvedValue(Response.json([row('HOOD','Quarterly earnings results','https://news.example/a?utm_source=fmp'),row('HOOD','Quarterly earnings results','https://news.example/a?utm_campaign=dup'),row('AMAT','Unrelated','https://news.example/b')]));
  const s=service(fetcher);await s.ensureIndexes();expect((await s.snapshot('HOOD',true)).status).toBe('empty');expect(fetcher).not.toHaveBeenCalled();
  expect(await s.refresh(['HOOD'])).toEqual({HOOD:'refreshed'});const cached=await s.snapshot('HOOD');expect(cached.status).toBe('fresh');expect(cached.articles).toHaveLength(1);expect(cached.articles[0]).toMatchObject({url:'https://news.example/a',publisher:'Fixture Wire',category:'earnings'});
  const params=new URL(String(fetcher.mock.calls[0][0])).searchParams;expect(params.get('symbols')).toBe('HOOD');expect(params.get('apikey')).toBe('TEST_ONLY');
  time=new Date('2026-12-23T15:04:00Z');expect(await s.refresh(['HOOD'],'manual')).toEqual({HOOD:'cooldown'});expect(await s.refresh(['HOOD'])).toEqual({HOOD:'fresh'});expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('retains prior article and timestamp when upstream returns 429, and blocks other ticker requests',async()=>{
  const f=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([row('HOOD','Company release','https://news.example/a')])).mockResolvedValueOnce(Response.json({error:'rate'}, {status:429}));const s=service(f);
  await s.refresh(['HOOD']);const before=await s.snapshot('HOOD');time=new Date('2026-12-23T15:16:00Z');expect(await s.refresh(['HOOD'])).toEqual({HOOD:'error'});
  const after=await s.snapshot('HOOD');expect(after.lastSuccessAt).toEqual(before.lastSuccessAt);expect(after.articles).toEqual(before.articles);expect(after.status).toBe('error');
  expect(await s.refresh(['AMAT'],'manual')).toEqual({AMAT:'budget'});expect(f).toHaveBeenCalledTimes(2);
 });
 it('merges new data over old, retains historical items on empty vendor response, and reports successful empty cache',async()=>{
  const f=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([row('HOOD','Company release','https://news.example/a')])).mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([]));const s=service(f);
  await s.refresh(['HOOD']);time=new Date('2026-12-23T15:16:00Z');await s.refresh(['HOOD']);const after=await s.snapshot('HOOD');expect(after.articles).toHaveLength(1);expect(after.lastSuccessAt).toBe(time.toISOString());await s.refresh(['AMAT']);expect(await s.snapshot('AMAT')).toMatchObject({articles:[],status:'fresh',lastSuccessAt:time.toISOString()});
 });
 it('serializes multiple instances using Mongo lease and obeys the shared daily budget',async()=>{
  let resolve!: (v:Response)=>void;let start!:()=>void;const requested=new Promise<void>(r=>{start=r;});const f=vi.fn<typeof fetch>().mockImplementationOnce(()=>{start();return new Promise(r=>{resolve=r;});});const a=service(f,{...env,STOCK_NEWS_DAILY_LIMIT:'1'});const b=service(f,{...env,STOCK_NEWS_DAILY_LIMIT:'1'});const first=a.refresh(['HOOD']);await requested;expect(await b.refresh(['AMAT'],'manual')).toEqual({AMAT:'busy'});resolve(Response.json([]));await first;expect(await b.refresh(['AMAT'],'manual')).toEqual({AMAT:'budget'});expect(f).toHaveBeenCalledTimes(1);
 });
 it('uses scheduled batching of watchlists, groups and recently visited symbols without querying ineligible symbols',async()=>{
  await db.collection('watchlists').insertMany([{symbol:'HOOD'},{symbol:'SPX'}]);await db.collection('watchlistlists').insertOne({symbols:[{symbol:'AMAT'}]});const f=vi.fn<typeof fetch>().mockImplementation(()=>json([]));const s=service(f);await s.snapshot('QQQ',true);expect(await s.tick()).toEqual({HOOD:'refreshed',AMAT:'refreshed',QQQ:'refreshed'});expect(f).toHaveBeenCalledTimes(1);expect(new URL(String(f.mock.calls[0][0])).searchParams.get('symbols')?.split(',').sort()).toEqual(['AMAT','HOOD','QQQ']);expect(await s.tick()).toEqual({});
 });
 it('does not mark an absent ticker fresh when a batch has reached the provider row limit',async()=>{
  const payload=Array.from({length:50},(_,i)=>row('HOOD','Headline '+i,'https://news.example/'+i));const f=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(payload)).mockResolvedValueOnce(Response.json([row('AMAT','Example','https://news.example/a')]));const s=service(f);expect(await s.refresh(['HOOD','AMAT'])).toEqual({HOOD:'refreshed',AMAT:'error'});expect((await s.snapshot('AMAT')).lastSuccessAt).toBeNull();await db.collection('watchlists').insertOne({symbol:'AMAT'});time=new Date('2026-12-23T15:16:00Z');expect(await s.tick()).toEqual({AMAT:'refreshed'});expect(new URL(String(f.mock.calls[1][0])).searchParams.get('symbols')).toBe('AMAT');
 });
 it('keeps FMP and AlphAI provider identity while deduplicating the same story',async()=>{
  const f=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([row('HOOD','Company release','https://news.example/a?utm_source=fmp')])).mockResolvedValueOnce(Response.json({results:[{original:{uid:'a',url:'https://news.example/a',title:'Company release',source:'Fixture Wire',time_published:'2026-12-23T14:15:00Z'},enrichment:{relevance_score:8,ai_trading_insights:{ticker_analysis:[{ticker:'HOOD',impact_analysis:{sentiment:'neutral',summary:'Provider impact'}}]}}}]}));
  const s=service(f,{...env,ALPHAI_API_KEY:'TEST_ONLY',STOCK_NEWS_ALPHAI_DAILY_LIMIT:'1'});expect(await s.refresh(['HOOD'])).toEqual({HOOD:'refreshed'});const cached=await s.snapshot('HOOD');expect(cached.articles).toHaveLength(1);expect(cached.articles[0]).toMatchObject({providers:['FMP','AlphAI'],summary:'Source snippet',impact:'Provider impact',relevance:8});expect(cached.secondaryStatus).toBe('ok');expect(f).toHaveBeenCalledTimes(2);
 });
 it('yields to existing market requests before reserving quota',async()=>{
  const f=vi.fn<typeof fetch>();const s=createStockNewsService(db,adapters,{now:()=>time,fetcher:f,env,canStartPrimary:()=>false});expect(await s.refresh(['HOOD'])).toEqual({HOOD:'busy'});expect(f).not.toHaveBeenCalled();expect(await db.collection<{_id:string}>(NEWS_CONTROL_COLLECTION).findOne({_id:'fmp:day:2026-12-23'})).toBeNull();
 });
 it('runs standalone scheduler entry point without a separate Node build or contacting real providers',async()=>{
  const result=await promisify(execFile)(process.execPath,['--experimental-strip-types','scripts/sync-stock-news.mjs'],{env:{...process.env,MONGODB_URI:mongo.getUri('stock-news-test'),FMP_API_KEY:'',FMP_NEWS_API_KEY:'',ALPHAI_API_KEY:''}});expect(result.stdout).toContain('Stock news refresh {}');
 });
 it('honors off-hours intervals and URL sanitization',()=>{
  expect(newsRefreshMinutes(new Date('2026-12-23T15:00:00Z'))).toBe(15);expect(newsRefreshMinutes(new Date('2026-12-23T22:00:00Z'))).toBe(60);expect(newsRefreshMinutes(new Date('2026-12-26T15:00:00Z'))).toBe(60);expect(canonicalNewsUrl('javascript:alert(1)')).toBeNull();expect(canonicalNewsUrl('https://user:secret@news.example/article')).toBeNull();expect(canonicalNewsUrl('https://news.example/a?utm_medium=x&story=2#x')).toBe('https://news.example/a?story=2');
 });
});
