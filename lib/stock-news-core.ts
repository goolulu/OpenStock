import { randomUUID } from 'node:crypto';
import type { Db, Collection } from 'mongodb';
import type { FmpNews } from './fmp';
import type { AlphaiTickerNews } from './actions/alphai.helpers';

export const NEWS_COLLECTION = 'stock_news_cache';
export const NEWS_CONTROL_COLLECTION = 'stock_news_control';
const MINUTE = 60_000;
const DAY = 86_400_000;
const MAX_ARTICLES = 150;
const MAX_BATCH = 8;
const MAX_ROWS = 50;
const MANUAL_COOLDOWN = 5 * MINUTE;
const LEASE = 90_000;
export type NewsProvider = 'FMP' | 'AlphAI';
export type NewsCategory = 'company' | 'earnings' | 'analysis';
export type StockNewsArticle = { id: string; url: string; title: string; summary: string; publisher: string; publishedAt: string; category: NewsCategory; providers: NewsProvider[]; relevance?: number; impact?: string; sentiment?: 'positive' | 'neutral' | 'negative' };
export type NewsStatus = 'empty' | 'fresh' | 'stale' | 'error' | 'unavailable';
export type NewsOutcome = 'refreshed' | 'fresh' | 'busy' | 'cooldown' | 'budget' | 'error' | 'unavailable';
export type NewsSnapshot = {symbol:string; articles:StockNewsArticle[]; lastSuccessAt:string|null; lastAttemptAt:string|null; nextRefreshAt:string|null; status:NewsStatus; refreshMinutes:number; canRefresh:boolean; providerStatus?:'ok'|'error'|'budget'|'unavailable'; secondaryStatus?:'ok'|'error'|'budget'|'unavailable'};
type CacheDoc = {_id:string;articles?:StockNewsArticle[];lastSuccessAt?:Date;lastAttemptAt?:Date;nextAttemptAt?:Date;lastViewedAt?:Date;expiresAt?:Date;lastStatus?:'ok'|'error'|'budget'|'unavailable';needsSingle?:boolean;alphaAttemptAt?:Date;alphaSuccessAt?:Date;alphaStatus?:'ok'|'error'|'budget'|'unavailable'};
type ControlDoc = {_id:string;count?:number;expiresAt?:Date;owner?:string|null;until?:Date;blockedUntil?:Date};
export type ProviderAdapters = {
    toFmpSymbol:(symbol:string)=>string|null;
    normalizeFmpNews:(row:FmpNews)=>MarketNewsArticle|null;
    normalizeAlphaiNews:(symbol:string,payload:unknown)=>AlphaiTickerNews|null;
    eligible:(symbol:string)=>boolean;
};
type Options = { now?:()=>Date; fetcher?:typeof fetch; env?:Record<string,string|undefined>; canStartPrimary?:()=>boolean };
const eastern = new Intl.DateTimeFormat('en-CA',{ timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23' });
const dateParts = (now:Date) => Object.fromEntries(eastern.formatToParts(now).map(p=>[p.type,p.value]));
const easternDay = (now:Date) => { const d=dateParts(now); return `${d.year}-${d.month}-${d.day}`; };
export function newsRefreshMinutes(now:Date) {const p=dateParts(now);const minute=Number(p.hour)*60+Number(p.minute);return !['Sat','Sun'].includes(p.weekday)&&minute>=570&&minute<960 ? 15:60;}
const boundedInt=(v:string|undefined,fallback:number,max:number)=>v!==undefined&&/^\d+$/.test(v)&&Number(v)<=max?Number(v):fallback;
const cleanText=(v:unknown,limit:number)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,limit):'';
const DUPLICATE=(e:unknown)=>typeof e==='object'&&e!==null&&'code' in e&&e.code===11000;
const iso=(date?:Date)=>date instanceof Date&&Number.isFinite(date.getTime())?date.toISOString():null;
const later=(now:Date,ms:number)=>new Date(now.getTime()+ms);

export function canonicalNewsUrl(raw:string){
    try{const u=new URL(raw);if(!['http:','https:'].includes(u.protocol)||!u.hostname||u.username||u.password||raw.length>2048)return null;
        u.hash='';for(const key of [...u.searchParams.keys()])if(/^utm_/i.test(key)||['fbclid','gclid','mc_cid','mc_eid'].includes(key.toLowerCase()))u.searchParams.delete(key);
        u.searchParams.sort();return u.toString();}catch{return null;}
}
export function newsCategory(title:string):NewsCategory {
    // Only the headline determines the UI grouping; no inferred trading sentiment.
    if(/\b(earnings|quarterly results|financial results|quarter results|reports? (?:q[1-4]|fourth|third|second|first) quarter|revenue guidance)\b/i.test(title)||/财报|季度业绩|业绩公告/.test(title))return 'earnings';
    if(/\b(analysts?|price target|upgrade[sd]?|downgrade[sd]?|rating|coverage|initiates|reiterates)\b/i.test(title)||/分析师|目标价|评级/.test(title))return 'analysis';
    return 'company';
}
function normalizeArticle(raw:{url:string;title:string;summary:string;publisher:string;publishedAt:string;provider:NewsProvider;relevance?:number;impact?:string;sentiment?:StockNewsArticle['sentiment']},now:Date):StockNewsArticle|null{
    const url=canonicalNewsUrl(raw.url);const title=cleanText(raw.title,300);const timestamp=Date.parse(raw.publishedAt);
    if(!url||!title||!Number.isFinite(timestamp)||timestamp>now.getTime()+5*MINUTE||timestamp<now.getTime()-90*DAY)return null;
    return {id:url,url,title,summary:cleanText(raw.summary,400),publisher:cleanText(raw.publisher,100)||new URL(url).hostname,publishedAt:new Date(timestamp).toISOString(),category:newsCategory(title),providers:[raw.provider],...(raw.relevance===undefined?{}:{relevance:raw.relevance}),...(raw.impact?{impact:cleanText(raw.impact,240)}:{}),...(raw.sentiment?{sentiment:raw.sentiment}:{})};
}
export function mergeNews(articles:readonly StockNewsArticle[], additions:readonly StockNewsArticle[], now:Date){
    const merged=new Map<string,StockNewsArticle>();
    for(const item of [...articles,...additions]){
        if(Date.parse(item.publishedAt)<now.getTime()-90*DAY)continue;
        const existing=merged.get(item.id);
        if(!existing){merged.set(item.id,item);continue;}
        const primary=existing.providers.includes('FMP')&&!item.providers.includes('FMP')?existing:item;
        merged.set(item.id,{...existing,...item,...primary,summary:primary.summary||existing.summary||item.summary,providers:[...new Set([...existing.providers,...item.providers])],...(item.impact||existing.impact?{impact:item.impact||existing.impact,relevance:item.relevance??existing.relevance,sentiment:item.sentiment??existing.sentiment}:{}),});
    }
    return [...merged.values()].sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt)||a.id.localeCompare(b.id)).slice(0,MAX_ARTICLES);
}
class ProviderError extends Error {readonly status:number;constructor(status=0){super('News provider request failed');this.status=status;}}
async function strictJson(url:URL,fetcher:typeof fetch,headers?:HeadersInit){
    try{const r=await fetcher(url.toString(),{headers,signal:AbortSignal.timeout(5000),redirect:'error',cache:'no-store'});if(!r.ok)throw new ProviderError(r.status);return await r.json() as unknown;}
    catch(e){if(e instanceof ProviderError)throw e;throw new ProviderError();}
}
function fmpUrl(env:Record<string,string|undefined>,symbols:string[],now:Date){
    const base=new URL((env.FMP_API_BASE_URL?.trim()||'https://financialmodelingprep.com/stable').replace(/\/+$/,'')+'/news/stock');
    if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.hash||base.search)throw new ProviderError();
    const params={symbols:symbols.join(','),from:easternDay(later(now,-7*DAY)),to:easternDay(now),limit:String(MAX_ROWS),apikey:env.FMP_NEWS_API_KEY?.trim()||env.FMP_API_KEY?.trim()||''};
    for(const [k,v] of Object.entries(params))base.searchParams.set(k,v);return base;
}
async function initialize<T extends CacheDoc|ControlDoc>(collection:Collection<T>,id:string){
    // _id uniqueness plus an atomic conditional update prevents concurrent first-visit races.
    try{await collection.updateOne({_id:id} as never,{$setOnInsert:{_id:id}} as never,{upsert:true});}catch(e){if(!DUPLICATE(e))throw e;}
}
export function createStockNewsService(db:Db,adapters:ProviderAdapters,options:Options={}){
    const now=options.now??(()=>new Date());const env=options.env??process.env;const fetcher=options.fetcher??fetch;
    const cache=db.collection<CacheDoc>(NEWS_COLLECTION);const control=db.collection<ControlDoc>(NEWS_CONTROL_COLLECTION);
    const fmpLimit=()=>boundedInt(env.STOCK_NEWS_DAILY_LIMIT,60,2000);const alphaLimit=()=>boundedInt(env.STOCK_NEWS_ALPHAI_DAILY_LIMIT,24,100);
    const fmpAvailable=()=>!!(env.FMP_NEWS_API_KEY?.trim()||env.FMP_API_KEY?.trim())&&fmpLimit()>0;
    const alphaAvailable=()=>!!env.ALPHAI_API_KEY?.trim()&&alphaLimit()>0;
    async function snapshot(symbol:string,touch=false):Promise<NewsSnapshot>{
        const current=now();if(touch){await initialize(cache,symbol);await cache.updateOne({_id:symbol},{$set:{lastViewedAt:current,expiresAt:later(current,120*DAY)}});}
        const doc=await cache.findOne({_id:symbol},{maxTimeMS:1500});const minutes=newsRefreshMinutes(current);
        const due=doc?.lastSuccessAt?later(doc.lastSuccessAt,minutes*MINUTE):current;
        // Freshness changes at market open/close; backoff (not a former success's interval) is independent.
        const retry=doc?.lastStatus==='ok'?due:doc?.nextAttemptAt??due;
        const freshness=doc?.lastSuccessAt&&due>current;
        const status:NewsStatus=!fmpAvailable()?'unavailable':doc?.lastStatus==='error'?'error':doc?.lastStatus==='budget'?'stale':freshness?'fresh':doc?.lastSuccessAt?'stale':'empty';
        return {symbol,articles:mergeNews(doc?.articles??[],[],current),lastSuccessAt:iso(doc?.lastSuccessAt??doc?.alphaSuccessAt),lastAttemptAt:iso(doc?.lastAttemptAt),nextRefreshAt:iso(retry),status,refreshMinutes:minutes,canRefresh:fmpAvailable()||alphaAvailable(),providerStatus:doc?.lastStatus,secondaryStatus:doc?.alphaStatus};
    }
    async function acquire(){const current=now();await initialize(control,'lease');const token=randomUUID();const doc=await control.findOneAndUpdate({_id:'lease',$or:[{until:{$exists:false}},{until:{$lte:current}}]},{$set:{owner:token,until:later(current,LEASE)}},{returnDocument:'after'});return doc?.owner===token?token:null;}
    async function release(token:string){await control.updateOne({_id:'lease',owner:token},{$set:{owner:null,until:new Date(0)}});}
    async function reserve(provider:'fmp'|'alpha',limit:number){
        const current=now();const block=await control.findOne({_id:`${provider}:block`});if(block?.blockedUntil&&block.blockedUntil>current)return false;
        if(limit===0)return false;const id=`${provider}:day:${current.toISOString().slice(0,10)}`;await initialize(control,id);
        const count=await control.findOneAndUpdate({_id:id,$or:[{count:{$exists:false}},{count:{$lt:limit}}]},{$inc:{count:1},$set:{expiresAt:later(current,3*DAY)}},{returnDocument:'after'});return !!count;
    }
    async function blockIfNeeded(provider:'fmp'|'alpha',e:unknown){
        if(e instanceof ProviderError&&[401,403,429].includes(e.status)){
            const id=`${provider}:block`;await initialize(control,id);await control.updateOne({_id:id},{$set:{blockedUntil:later(now(),e.status===429?60*MINUTE:6*60*MINUTE)}});
        }
    }
    function due(doc:CacheDoc|undefined,mode:'auto'|'manual',current:Date){
        if(!doc)return true;
        // Backoff is honored even by manual refresh; don't let repeated clicks consume quota.
        if(doc.lastStatus!=='ok'&&doc.nextAttemptAt&&doc.nextAttemptAt>current)return false;
        return mode==='manual'? !doc.lastAttemptAt||later(doc.lastAttemptAt,MANUAL_COOLDOWN)<=current
            :!doc.lastSuccessAt||later(doc.lastSuccessAt,newsRefreshMinutes(current)*MINUTE)<=current;
    }
    async function mark(symbol:string,status:'error'|'budget'|'unavailable',current:Date,needsSingle=false){
        await cache.updateOne({_id:symbol},{$set:{lastAttemptAt:current,lastStatus:status,nextAttemptAt:later(current,status==='budget'?60*MINUTE:15*MINUTE),expiresAt:later(current,120*DAY),...(needsSingle?{needsSingle:true}:{})}});
    }
    async function supplement(symbol:string){
        if(!alphaAvailable())return;
        const current=now();const doc=await cache.findOne({_id:symbol});if(doc?.alphaAttemptAt&&later(doc.alphaAttemptAt,60*MINUTE)>current)return;
        if(!await reserve('alpha',alphaLimit())){await cache.updateOne({_id:symbol},{$set:{alphaAttemptAt:current,alphaStatus:'budget'}});return;}
        try{
            const url=new URL('https://api.alphai.io/api/news/');url.searchParams.set('symbol',symbol);url.searchParams.set('page_size','5');url.searchParams.set('min_relevance','5');url.searchParams.set('collapse','story');
            const payload=await strictJson(url,fetcher,{Authorization:`Bearer ${env.ALPHAI_API_KEY?.trim()}`,Accept:'application/json'});
            if(!payload||typeof payload!=='object'||!('results' in payload)||!Array.isArray(payload.results))throw new ProviderError();
            const parsed=adapters.normalizeAlphaiNews(symbol,payload);const rows=(parsed?.items??[]).flatMap(item=>{
                const article=normalizeArticle({title:item.title,url:item.url,summary:'',publisher:item.source,publishedAt:item.publishedAt??'',provider:'AlphAI',relevance:item.relevance,impact:item.impact??undefined,sentiment:item.sentiment??undefined},current);return article?[article]:[];});
            await cache.updateOne({_id:symbol},{$set:{articles:mergeNews(doc?.articles??[],rows,current),alphaAttemptAt:current,alphaSuccessAt:current,alphaStatus:'ok'}});
        }catch(e){await blockIfNeeded('alpha',e);await cache.updateOne({_id:symbol},{$set:{alphaAttemptAt:current,alphaStatus:'error'}});}
    }
    async function refresh(input:string[],mode:'auto'|'manual'='auto'):Promise<Record<string,NewsOutcome>>{
        const symbols=[...new Set(input)].filter(adapters.eligible).slice(0,MAX_BATCH);const outcome:Record<string,NewsOutcome>=Object.fromEntries(symbols.map(s=>[s,'fresh']));
        if(!symbols.length)return outcome;
        const token=await acquire();if(!token)return Object.fromEntries(symbols.map(s=>[s,'busy']));
        try{
            const current=now();const docs=await cache.find({_id:{$in:symbols}}).toArray();const byId=new Map(docs.map(doc=>[doc._id,doc]));
            const pending=symbols.filter(s=>{const yes=due(byId.get(s),mode,current);if(!yes)outcome[s]=mode==='manual'?'cooldown':'fresh';return yes;});
            if(!pending.length)return outcome;
            for(const s of pending)await initialize(cache,s);
            if(!fmpAvailable()){for(const s of pending){outcome[s]='unavailable';await mark(s,'unavailable',current);}await supplement(pending[0]);return outcome;}
            if(options.canStartPrimary&&!options.canStartPrimary()){for(const s of pending)outcome[s]='busy';return outcome;}
            if(!await reserve('fmp',fmpLimit())){for(const s of pending){outcome[s]='budget';await mark(s,'budget',current);}await supplement(pending[0]);return outcome;}
            try{
                const providerSymbols=pending.map(adapters.toFmpSymbol).filter((s):s is string=>!!s);if(providerSymbols.length!==pending.length)throw new ProviderError();
                const payload=await strictJson(fmpUrl(env,providerSymbols,current),fetcher);if(!Array.isArray(payload))throw new ProviderError();
                const normalized=payload.flatMap(row=>{const article=adapters.normalizeFmpNews(row);return article&&providerSymbols.includes(article.related.trim().toUpperCase())?[article]:[];});
                if(payload.length&&!normalized.length)throw new ProviderError();
                for(const [i,s] of pending.entries()){
                    const matches=normalized.filter(a=>a.related.trim().toUpperCase()===providerSymbols[i]);
                    if(payload.length>=MAX_ROWS&&!matches.length&&pending.length>1){await mark(s,'error',current,true);outcome[s]='error';continue;}
                    const rows=matches.flatMap(a=>{const article=normalizeArticle({title:a.headline,summary:a.summary,publisher:a.source,url:a.url,publishedAt:new Date(a.datetime*1000).toISOString(),provider:'FMP'},current);return article?[article]:[];});
                    if(matches.length&&!rows.length){await mark(s,'error',current);outcome[s]='error';continue;}
                    await cache.updateOne({_id:s},{$set:{articles:mergeNews(byId.get(s)?.articles??[],rows,current),lastSuccessAt:current,lastAttemptAt:current,lastStatus:'ok',needsSingle:false,expiresAt:later(current,120*DAY)}});outcome[s]='refreshed';
                }
            }catch(e){await blockIfNeeded('fmp',e);for(const s of pending){outcome[s]='error';await mark(s,'error',current);}}
            // At most one supplementary call per batch. Never let AlphAI delay or invalidate a primary snapshot.
            const alphaSymbol=pending.sort((a,b)=>(byId.get(a)?.alphaAttemptAt?.getTime()??0)-(byId.get(b)?.alphaAttemptAt?.getTime()??0))[0];await supplement(alphaSymbol);
            return outcome;
        }finally{await release(token);}
    }
    async function tick(){
        const current=now();const [starred,grouped,recent]=await Promise.all([db.collection('watchlists').distinct('symbol'),db.collection('watchlistlists').distinct('symbols.symbol'),cache.find({lastViewedAt:{$gt:later(current,-DAY)}},{projection:{_id:1}}).limit(1000).toArray()]);
        const symbols=[...new Set([...starred,...grouped,...recent.map(doc=>doc._id)])].filter((s):s is string=>typeof s==='string'&&adapters.eligible(s)).slice(0,1000);
        const docs=new Map((await cache.find({_id:{$in:symbols}},{projection:{articles:0}}).toArray()).map(doc=>[doc._id,doc]));
        const pending=symbols.filter(s=>due(docs.get(s),'auto',current)).sort((a,b)=>(docs.get(a)?.lastAttemptAt?.getTime()??0)-(docs.get(b)?.lastAttemptAt?.getTime()??0));
        const result:Record<string,NewsOutcome>={};
        for(let batch=0;batch<2&&pending.length;batch++){
            const single=pending.find(s=>docs.get(s)?.needsSingle);const next=single?[single]:pending.filter(s=>!docs.get(s)?.needsSingle).slice(0,MAX_BATCH);
            const outcomes=await refresh(next);Object.assign(result,outcomes);for(const s of next)pending.splice(pending.indexOf(s),1);if(Object.values(outcomes).some(s=>s==='budget'||s==='busy'||s==='unavailable'))break;
        }
        return result;
    }
    async function ensureIndexes(){await Promise.all([cache.createIndex({expiresAt:1},{expireAfterSeconds:0}),cache.createIndex({lastViewedAt:1}),control.createIndex({expiresAt:1},{expireAfterSeconds:0})]);}
    return {snapshot,refresh,tick,ensureIndexes};
}
