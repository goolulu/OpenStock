import 'server-only';
import {randomUUID,createHash} from 'node:crypto';
import type {Db} from 'mongodb';
import {deriveDailyResults,type FlexDay,type FlexPosition} from '@/lib/ibkr-flex-core';
import {calculateExposure,calculateReturnRisk,correlationMatrix,deriveRiskPositions,DEFAULT_RISK_LIMITS,limitStatuses,previewRiskBuy,reconcileRiskAlerts,type RiskAlert,type RiskBenchmark,type RiskLimitRow,type RiskLimits,type RiskPosition,type RiskPriceSeries,type RiskProfile,type RiskWindow} from '@/lib/portfolio-risk';
import {fetchYahooFinance} from './yahoo-fetch';
import {fetchFmp,hasFmpKey} from '@/lib/fmp-client';
import {toFmpSymbol} from '@/lib/fmp';
import {hasFmpCompanyData} from '@/lib/markets';

const DAY=86400000;
const SYMBOL_BUDGET=20;
const MATRIX_LIMIT=12;
const MARKET_TTL=60*60*1000;
const FRESH_DAYS=7;
type FlexConfig={_id:string;accountId?:string;currency?:string;lastSuccessDate?:string;lastError?:string};
type MarketEvidence={profile:RiskProfile;series:RiskPriceSeries|null;};
const unknown=():RiskProfile=>({kind:'Unclassified',sector:null,industry:null});
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const text=(x:unknown)=>typeof x==='string'&&x.trim()?x.trim().slice(0,100):null;
const normalizeTicker=(s:string)=>/^[A-Z][A-Z0-9]{0,9}(\.[A-Z])?$/.test(s)?s.replace('.','-'):/^\d{4,5}\.HK$/.test(s)?s:null;
type ProfileRow={symbol?:string;currency?:string;sector?:string;industry?:string;isEtf?:boolean;isFund?:boolean;};
type ChartResponse={chart?:{result?:{meta?:{currency?:string;exchangeTimezoneName?:string;instrumentType?:string;symbol?:string};timestamp?:number[];indicators?:{adjclose?:{adjclose?:(number|null)[]}[]}}[]}};
const evidenceCache=new Map<string,{until:number,promise:Promise<MarketEvidence>}>();
const bounded=async<T>(p:Promise<T>,fallback:T,ms:number):Promise<T>=>{let t:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([p.catch(()=>fallback),new Promise<T>(r=>{t=setTimeout(()=>r(fallback),ms)})]);}finally{clearTimeout(t);}};
export function clearRiskMarketCache(){evidenceCache.clear();}
export async function riskMarketEvidence(symbol:string,currency:string,end:string,window:RiskWindow=365):Promise<MarketEvidence>{
    const ticker=normalizeTicker(symbol);
    if(!ticker||!/^([A-Z]{3})$/.test(currency))return {profile:unknown(),series:null};
    const key=symbol+'|'+currency+'|'+end+'|'+window;
    const prior=evidenceCache.get(key);if(prior&&Date.now()<prior.until)return prior.promise;
    const promise=(async()=>{
        const from=Date.parse(end)-(window+14)*DAY,to=Date.parse(end)+2*DAY;
        if(!finite(from)||!finite(to))return {profile:unknown(),series:null};
        async function yahoo(){
            const params=new URLSearchParams({interval:'1d',period1:String(Math.floor(from/1000)),period2:String(Math.floor(to/1000)),includeAdjustedClose:'true'});
            try{
                const r=await fetchYahooFinance('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(ticker!)+'?'+params,{headers:{'User-Agent':'Mozilla/5.0'},next:{revalidate:3600},signal:AbortSignal.timeout(5000)});
                if(!r.ok)return null;const data=await r.json() as ChartResponse;const result=data.chart?.result?.[0];
                if(!result?.meta||result.meta.currency!==currency||result.meta.symbol?.toUpperCase()!==ticker)return null;
                return result;
            }catch{return null;}
        }
        const fmpSymbol=hasFmpCompanyData(symbol)?toFmpSymbol(symbol):null;
        const [chart,profile]=await Promise.all([yahoo(),fmpSymbol&&hasFmpKey()?bounded(fetchFmp<ProfileRow>('profile',{symbol:fmpSymbol},86400).then(rows=>rows.find(x=>x.symbol===fmpSymbol&&x.currency===currency)??null),null,5500):Promise.resolve(null)]);
        const instrument=chart?.meta?.instrumentType?.toUpperCase(),fromFmp=profile?.isEtf===true||profile?.isFund===true?'ETF / fund':profile?.isEtf===false&&profile?.isFund===false&&text(profile.sector)?'Stock':null;
        const fromYahoo=instrument==='EQUITY'?'Stock':instrument==='ETF'||instrument==='MUTUALFUND'?'ETF / fund':null;
        const kind:RiskProfile['kind']=fromYahoo&&fromFmp&&fromYahoo!==fromFmp?'Unclassified':fromYahoo??fromFmp??'Unclassified';
        const resolved:RiskProfile={kind,sector:kind==='Stock'?text(profile?.sector):null,industry:kind==='Stock'?text(profile?.industry):null};
        const values=chart?.indicators?.adjclose?.[0]?.adjclose;
        let series:RiskPriceSeries|null=null;
        if(values&&chart?.timestamp?.length===values.length&&chart.meta?.exchangeTimezoneName){
            try{
                const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:chart.meta.exchangeTimezoneName,year:'numeric',month:'2-digit',day:'2-digit'});
                const observations=chart.timestamp.flatMap((t,i)=>{const v=values[i];if(!finite(t)||!finite(v)||v<=0)return [];const date=fmt.format(t*1000);return date<=end?[{date,adjustedClose:v}]:[];});
                const unique=[...new Map(observations.map(o=>[o.date,o])).values()].sort((a,b)=>a.date.localeCompare(b.date));
                // A stale last observation is usable historical evidence only, not a current risk metric.
                if(unique.length>1&&Date.parse(end)-Date.parse(unique.at(-1)!.date)<=FRESH_DAYS*DAY)series={symbol,currency,source:'Yahoo Finance',date:unique.at(-1)!.date,observations:unique,profile:resolved};
            }catch{/* no reliable exchange timezone */}
        }
        return {profile:resolved,series};
    })();
    if(evidenceCache.size>=500)evidenceCache.delete(evidenceCache.keys().next().value!);
    evidenceCache.set(key,{until:Date.now()+MARKET_TTL,promise});
    void promise.then(v=>{if(!v.series||v.profile.kind==='Unclassified'||(v.profile.kind==='Stock'&&!v.profile.sector)){const current=evidenceCache.get(key);if(current?.promise===promise)current.until=Date.now()+90_000;}});
    return promise;
}

type RiskPreference={_id:string;version:number;limits:RiskLimits;accountRef:string|null;alerts:RiskAlert[];updatedAt:string};
type DayDoc=FlexDay&{owner:string;accountId:string};
type RiskRead={currency:string|null;positionDate:string|null;navDate:string|null;lastSuccessDate:string|null;lastError:boolean;positions:FlexPosition[]|null;days:ReturnType<typeof deriveDailyResults>;accountRef:string|null;nav:number|null;cash:number|null;fresh:boolean;staleReason:string|null};
export async function readRiskPortfolio(db:Db,owner:string,now:Date):Promise<RiskRead>{
    // Read the exact account stored for the owner; never fetch account IDs, tokens or executions into the UI.
    const config=await db.collection<FlexConfig>('ibkr_flex_configs').findOne({_id:owner},{projection:{accountId:1,currency:1,lastSuccessDate:1,lastError:1}});
    const empty:RiskRead={currency:null,positionDate:null,navDate:null,lastSuccessDate:null,lastError:false,positions:null,days:[],accountRef:null,nav:null,cash:null,fresh:false,staleReason:'No imported Flex account'};
    if(!config?.accountId||!config.currency)return empty;
    const filter={owner,accountId:config.accountId},daily=db.collection<DayDoc>('ibkr_flex_daily');
    const [position,rows]=await Promise.all([
        daily.find({...filter,positions:{$exists:true}},{projection:{_id:0,date:1,positions:1}}).sort({date:-1}).limit(1).next(),
        daily.find({...filter,nav:{$exists:true,$ne:null}},{projection:{_id:0,date:1,nav:1,startingNav:1,cash:1,externalFlow:1,dailyReturn:1}}).sort({date:-1}).limit(420).toArray()
    ]);
    const days=deriveDailyResults(rows),latest=days.at(-1),positionDate=position?.date??null,navDate=latest?.date??null,sameDay=positionDate!==null&&positionDate===navDate;
    const nav=sameDay&&finite(latest?.nav)&&latest.nav>0?latest.nav:null;
    const cash=sameDay&&finite(latest?.cash)?latest.cash:null;
    const age=positionDate?now.getTime()-Date.parse(positionDate):Infinity;
    const fresh=!!(sameDay&&nav!==null&&age>=0&&age<=FRESH_DAYS*DAY);
    const staleReason=positionDate===null?'Position report not imported':!sameDay?'Latest NAV and positions are from different dates':nav===null?'Positive same-day NAV unavailable':!fresh?'Position report older than seven calendar days or in the future':null;
    return {currency:config.currency,positionDate,navDate,lastSuccessDate:config.lastSuccessDate??null,lastError:!!config.lastError,positions:position?.positions??null,days,accountRef:createHash('sha256').update(owner+'\0'+config.accountId).digest('hex'),nav,cash,fresh,staleReason};
}
function selectedSymbols(positions:FlexPosition[]|null,accountCurrency:string|null){
    const sorted=(positions??[]).filter(p=>p.appSymbol&&(p.asset==='STK'||p.asset==='ETF')&&!!p.currency)
        .sort((a,b)=>Math.abs(b.valueBase??0)-Math.abs(a.valueBase??0)||a.symbol.localeCompare(b.symbol));
    const symbols=new Map<string,string>();for(const p of sorted){if(p.appSymbol&&!symbols.has(p.appSymbol))symbols.set(p.appSymbol,p.currency);}
    return {all:symbols.size,items:[...symbols.entries()].slice(0,SYMBOL_BUDGET),currency:accountCurrency};
}
async function loadMarket(read:RiskRead,benchmark:RiskBenchmark,window:RiskWindow){
    const selection=selectedSymbols(read.positions,read.currency),profiles:Record<string,RiskProfile>={},prices:Record<string,RiskPriceSeries>={},end=read.days.at(-1)?.date??read.positionDate;
    if(!end)return {profiles,prices,selected:selection,missing:selection.all};
    const items=new Map(selection.items);
    // The benchmark is in USD. Never silently equate it to a non-USD account return.
    if(read.currency==='USD'){items.set(benchmark,'USD');items.set('SPY','USD');}
    // Yahoo calls are limited to a few batches. A shared wall-clock deadline prevents the risk route
    // from serially stalling while FMP's rate-limiter drains optional issuer profiles.
    const tasks=[...items.entries()];let cursor=0;let done=0;
    const before=Date.now()+11_000;
    const worker=async()=>{while(cursor<tasks.length&&Date.now()<before){const [symbol,currency]=tasks[cursor++];const r=await bounded(riskMarketEvidence(symbol,currency,end,365),{profile:unknown(),series:null},Math.max(1,before-Date.now()));profiles[symbol]=r.profile;if(r.series)prices[symbol]=r.series;done++;}};
    await Promise.all(Array.from({length:6},worker));
    return {profiles,prices,selected:selection,missing:Math.max(0,selection.all-selection.items.length)+selection.items.filter(([symbol])=>!prices[symbol]).length,done,window};
}
type RiskState={read:RiskRead;positions:RiskPosition[]|null;exposure:ReturnType<typeof calculateExposure>;risk:ReturnType<typeof calculateReturnRisk>;matrix:ReturnType<typeof correlationMatrix>;alertRisk:ReturnType<typeof calculateReturnRisk>;metadata:{selected:number;total:number;available:number;matrixLimit:number};};
async function buildRiskState(db:Db,owner:string,benchmark:RiskBenchmark,window:RiskWindow,now:Date):Promise<RiskState>{
    const read=await readRiskPortfolio(db,owner,now),market=await loadMarket(read,benchmark,window);
    const positions=deriveRiskPositions(read.positions,read.nav,market.profiles);
    const exposure=calculateExposure(positions,read.nav,read.cash);
    const risk=calculateReturnRisk({days:read.days,prices:market.prices,window,benchmark,end:read.days.at(-1)?.date??null},read.currency);
    const alertRisk=window===90&&benchmark==='SPY'?risk:calculateReturnRisk({days:read.days,prices:market.prices,window:90,benchmark:'SPY',end:read.days.at(-1)?.date??null},read.currency);
    const series=market.selected.items.slice(0,MATRIX_LIMIT).map(([symbol,currency])=>market.prices[symbol]??{symbol,currency,source:'Yahoo Finance' as const,date:'',observations:[]});
    const matrix=correlationMatrix(series,read.currency,window,risk.end);
    return {read,positions,exposure,risk,alertRisk,matrix,metadata:{selected:market.selected.items.length,total:market.selected.all,available:market.selected.items.filter(([s])=>!!market.prices[s]).length,matrixLimit:MATRIX_LIMIT}};
}
const freshPrefs=(owner:string):RiskPreference=>({_id:owner,version:0,limits:{...DEFAULT_RISK_LIMITS},accountRef:null,alerts:[],updatedAt:''});
const publicPrefs=(prefs:RiskPreference)=>({limits:prefs.limits,alerts:prefs.alerts});
const prefsForAccount=(prefs:RiskPreference,accountRef:string|null):RiskPreference=>prefs.accountRef===accountRef?prefs:{...prefs,accountRef,alerts:[]};
function publicState(state:RiskState,prefs:RiskPreference,rules:RiskLimitRow[]){
    const {read,positions,exposure,risk,matrix,metadata}=state;
    return {currency:read.currency,positionDate:read.positionDate,navDate:read.navDate,lastSuccessDate:read.lastSuccessDate,lastError:read.lastError,fresh:read.fresh,staleReason:read.staleReason,positions,exposure,risk,matrix,metadata,...publicPrefs(prefs),rules};
}
export type RiskDashboardData=ReturnType<typeof publicState>;
export class RiskServiceError extends Error{constructor(public readonly code:string,public readonly status=400){super(code);}}
export function createPortfolioRiskService(db:Db,clock=()=>new Date()){
    const collection=db.collection<RiskPreference>('portfolio_risk_preferences');
    async function prefs(owner:string,accountRef:string|null){return prefsForAccount(await collection.findOne({_id:owner})??freshPrefs(owner),accountRef);}
    async function mutate(owner:string,accountRef:string|null,change:(p:RiskPreference)=>RiskPreference,force=false){
        // Version compare-and-swap protects a limit edit and acknowledgement from a concurrent risk refresh.
        for(let i=0;i<5;i++){
            const old=await collection.findOne({_id:owner}),base=prefsForAccount(old??freshPrefs(owner),accountRef),next=change(base);
            const changed=JSON.stringify({limits:old?.limits??DEFAULT_RISK_LIMITS,alerts:old?.alerts??[],accountRef:old?.accountRef??null})!==JSON.stringify({limits:next.limits,alerts:next.alerts,accountRef:next.accountRef});
            if(!changed&&!force)return next;
            const data={...next,version:(old?.version??0)+1,updatedAt:clock().toISOString()};
            if(old){const result=await collection.replaceOne({_id:owner,version:old.version},data);if(result.modifiedCount===1)return data;}
            else {try{await collection.insertOne(data);return data;}catch(err){if((err as {code?:number}).code!==11000)throw err;}}
        }
        throw new RiskServiceError('risk_settings_conflict',409);
    }
    const evaluate=(state:RiskState,p:RiskPreference)=>limitStatuses(state.exposure,state.alertRisk,p.limits,state.read.fresh);
    function record(state:RiskState,p:RiskPreference){
        const rules=evaluate(state,p), reconciled=reconcileRiskAlerts(p.alerts,rules,clock().toISOString(),()=>randomUUID());
        // Keep stable timestamps/id until a rule actually changes (or the observed trading date advances).
        const alerts=reconciled.map(a=>{const old=p.alerts.find(o=>o.id===a.id);return old&&old.status===a.status&&old.value===a.value&&old.threshold===a.threshold&&old.resolvedAt===a.resolvedAt&&old.acknowledgedAt===a.acknowledgedAt?old:a;});
        return {...p,alerts};
    }
    async function dashboard(owner:string,benchmark:RiskBenchmark,window:RiskWindow){
        const state=await buildRiskState(db,owner,benchmark,window,clock());const p=await mutate(owner,state.read.accountRef,p=>record(state,p));
        return publicState(state,p,evaluate(state,p));
    }
    async function readDashboard(owner:string,benchmark:RiskBenchmark,window:RiskWindow){
        const state=await buildRiskState(db,owner,benchmark,window,clock()),p=await prefs(owner,state.read.accountRef);
        return publicState(state,p,evaluate(state,p));
    }
    async function saveLimits(owner:string,limits:RiskLimits){
        const read=await readRiskPortfolio(db,owner,clock()),p=await mutate(owner,read.accountRef,p=>({...p,limits}),true);
        return publicPrefs(p);
    }
    async function acknowledge(owner:string,id:string){
        const read=await readRiskPortfolio(db,owner,clock());const p=await mutate(owner,read.accountRef,p=>{
            if(!p.alerts.some(a=>a.id===id&&!a.resolvedAt))throw new RiskServiceError('risk_alert_not_found',404);
            return {...p,alerts:p.alerts.map(a=>a.id===id?{...a,acknowledgedAt:a.acknowledgedAt??clock().toISOString()}:a)};
        });return publicPrefs(p);
    }
    async function preview(owner:string,input:{symbol:string;currency:string;amount:number}){
        const state=await buildRiskState(db,owner,'SPY',90,clock()),p=await prefs(owner,state.read.accountRef);
        const end=state.read.positionDate;if(!end||!state.read.fresh||state.read.currency!==input.currency)return {preview:null,reason:'unavailable' as const};
        const evidence=await riskMarketEvidence(input.symbol,input.currency,end,365);
        if(evidence.profile.kind!=='Stock')return {preview:null,reason:'not_verified_stock' as const};
        const preview=previewRiskBuy(state.positions,state.exposure,state.risk,p.limits,{...input,sector:evidence.profile.sector},state.read.fresh,state.read.currency);
        return {preview,...(preview?{}:{reason:'unavailable' as const})};
    }
    return {dashboard,readDashboard,saveLimits,acknowledge,preview};
}
