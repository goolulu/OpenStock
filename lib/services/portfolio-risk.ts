import 'server-only';
import {randomUUID,createHash} from 'node:crypto';
import type {Db} from 'mongodb';
import {deriveDailyResults,type FlexDay,type FlexPosition} from '@/lib/ibkr-flex-core';
import {calculateExposure,calculateReturnRisk,correlationMatrix,deriveRiskPositions,DEFAULT_RISK_LIMITS,limitStatuses,previewRiskBuy,reconcileRiskAlerts,type RiskAlert,type RiskBenchmark,type RiskLimitRow,type RiskLimits,type RiskPosition,type RiskPriceSeries,type RiskProfile,type RiskWindow} from '@/lib/portfolio-risk';
import {fetchYahooFinance} from './yahoo-fetch';
import {fetchFmp,hasFmpKey} from '@/lib/fmp-client';
import {toFmpSymbol} from '@/lib/fmp';
import {hasFmpCompanyData} from '@/lib/markets';
import {decisionDraftSchema,type DecisionApproval} from '@/lib/investment-decision';
import {calculateConcentration,navBasis,staticRisk,stopCoverage,derivativeExposure,eligibleSecurity,instrumentKey,positionKey,type StaticRiskWindow,type ProfileEvidence,type FxSeries,type Classification,type RiskTheme,type StopLink,type StopApproval,type ManualShortApproval} from '@/lib/portfolio-risk-v03';

const DAY=86400000;
const SYMBOL_BUDGET=20;
const MATRIX_LIMIT=12;
const MARKET_TTL=60*60*1000;
const FRESH_DAYS=7;
type FlexConfig={_id:string;accountId?:string;currency?:string;lastSuccessDate?:string;lastError?:string};
type MarketEvidence={profile:RiskProfile;series:RiskPriceSeries|null;industry?:ProfileEvidence};
const unknown=():RiskProfile=>({kind:'Unclassified',sector:null,industry:null});
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const text=(x:unknown)=>typeof x==='string'&&x.trim()?x.trim().slice(0,100):null;
const normalizeTicker=(s:string)=>/^[A-Z][A-Z0-9]{0,9}(\.[A-Z])?$/.test(s)?s.replace('.','-'):/^\d{4,5}\.HK$/.test(s)?s:null;
type ProfileRow={symbol?:string;currency?:string;sector?:string;industry?:string;isEtf?:boolean;isFund?:boolean;};
type ChartResponse={chart?:{result?:{meta?:{currency?:string;exchangeTimezoneName?:string;instrumentType?:string;symbol?:string;dataGranularity?:string};timestamp?:number[];indicators?:{adjclose?:{adjclose?:(number|null)[]}[]}}[]}};
const fxCache=new Map<string,{until:number,promise:Promise<FxSeries|null>}>();
const evidenceCache=new Map<string,{until:number,promise:Promise<MarketEvidence>}>();
const bounded=async<T>(p:Promise<T>,fallback:T,ms:number):Promise<T>=>{let t:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([p.catch(()=>fallback),new Promise<T>(r=>{t=setTimeout(()=>r(fallback),ms)})]);}finally{clearTimeout(t);}};
export function clearRiskMarketCache(){evidenceCache.clear();fxCache.clear();}
export async function riskMarketEvidence(symbol:string,currency:string,end:string,window:RiskWindow=365):Promise<MarketEvidence>{
    const ticker=normalizeTicker(symbol);
    if(!ticker||!/^([A-Z]{3})$/.test(currency))return {profile:unknown(),series:null};
    const key=symbol+'|'+currency+'|'+end+'|'+window;
    const prior=evidenceCache.get(key);if(prior&&Date.now()<prior.until)return prior.promise;
    const promise:Promise<MarketEvidence>=(async()=>{
        const from=Date.parse(end)-(window+14)*DAY,to=Date.parse(end)+2*DAY;
        if(!finite(from)||!finite(to))return {profile:unknown(),series:null};
        async function yahoo(){
            const params=new URLSearchParams({interval:'1d',period1:String(Math.floor(from/1000)),period2:String(Math.floor(to/1000)),includeAdjustedClose:'true'});
            try{
                const r=await fetchYahooFinance('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(ticker!)+'?'+params,{headers:{'User-Agent':'Mozilla/5.0'},next:{revalidate:3600},signal:AbortSignal.timeout(5000)});
                if(!r.ok)return null;const data=await r.json() as ChartResponse;const result=data.chart?.result?.[0];
                if(!result?.meta||result.meta.currency!==currency||result.meta.symbol?.toUpperCase()!==ticker||result.meta.dataGranularity!==undefined&&result.meta.dataGranularity!=='1d')return null;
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
                if(unique.length>1&&Date.parse(end)-Date.parse(unique.at(-1)!.date)<=FRESH_DAYS*DAY)series={symbol,currency,source:'Yahoo Finance',date:unique.at(-1)!.date,observations:unique,profile:resolved,exchangeTimezone:chart.meta.exchangeTimezoneName,observedAt:new Date().toISOString()};
            }catch{/* no reliable exchange timezone */}
        }
        return {profile:resolved,series,industry:{industry:resolved.industry,source:resolved.industry?'FMP' as const:null,observedAt:resolved.industry?new Date().toISOString():null}};
    })();
    if(evidenceCache.size>=500)evidenceCache.delete(evidenceCache.keys().next().value!);
    evidenceCache.set(key,{until:Date.now()+MARKET_TTL,promise});
    void promise.then(v=>{if(!v.series||v.profile.kind==='Unclassified'||(v.profile.kind==='Stock'&&!v.profile.sector)){const current=evidenceCache.get(key);if(current?.promise===promise)current.until=Date.now()+90_000;}});
    return promise;
}


// Historical cross rates only. A verified pair observation at each exact
// security-session endpoint is required; never use today's Flex conversion as history.
export async function riskFxEvidence(from:string,to:string,end:string):Promise<FxSeries|null>{
    if(!/^[A-Z]{3}$/.test(from)||!/^[A-Z]{3}$/.test(to)||from===to)return null;
    const key=from+'|'+to+'|'+end,old=fxCache.get(key);if(old&&old.until>Date.now())return old.promise;
    const promise=(async()=>{
        const pair=from+to+'=X',start=Date.parse(end)-379*DAY,finish=Date.parse(end)+2*DAY;
        if(!finite(start)||!finite(finish))return null;
        try{
            const q=new URLSearchParams({interval:'1d',period1:String(Math.floor(start/1000)),period2:String(Math.floor(finish/1000)),includeAdjustedClose:'true'});
            const response=await fetchYahooFinance('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(pair)+'?'+q,{headers:{'User-Agent':'Mozilla/5.0'},next:{revalidate:3600},signal:AbortSignal.timeout(5000)});
            if(!response.ok)return null;const payload=await response.json() as ChartResponse,result=payload.chart?.result?.[0],meta=result?.meta;
            if(!result||meta?.currency!==to||meta.symbol?.toUpperCase()!==pair||meta.instrumentType?.toUpperCase()!=='CURRENCY'||meta.dataGranularity!==undefined&&meta.dataGranularity!=='1d'||!meta.exchangeTimezoneName||!['Europe/London','UTC','Etc/UTC','GMT'].includes(meta.exchangeTimezoneName))return null;
            const values=result.indicators?.adjclose?.[0]?.adjclose;
            if(!values||result.timestamp?.length!==values.length)return null;
            const format=new Intl.DateTimeFormat('en-CA',{timeZone:meta.exchangeTimezoneName,year:'numeric',month:'2-digit',day:'2-digit'});
            const observations=result.timestamp.flatMap((t,i)=>{const v=values[i];if(!finite(t)||!finite(v)||v<=0)return [];const date=format.format(t*1000);return date<=end?[{date,rate:v}]:[];});
            const rows=[...observations].sort((a,b)=>a.date.localeCompare(b.date));if(new Set(rows.map(r=>r.date)).size!==rows.length)return null;
            return rows.length>1?{from,to,pair,exchangeTimezone:meta.exchangeTimezoneName,source:'Yahoo Finance' as const,observedAt:new Date().toISOString(),observations:rows}:null;
        }catch{return null;}
    })();
    if(fxCache.size>=500)fxCache.delete(fxCache.keys().next().value!);fxCache.set(key,{until:Date.now()+MARKET_TTL,promise});
    void promise.then(v=>{if(!v){const current=fxCache.get(key);if(current?.promise===promise)current.until=Date.now()+90_000;}});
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
    const groups=new Map<string,{key:string;symbol:string;currency:string;gross:number}>();
    for(const p of positions??[]){
        if(!p.appSymbol||!eligibleSecurity(p)||!p.currency)continue;
        const key=instrumentKey(p);if(!key)continue;
        const row=groups.get(key)??{key,symbol:p.appSymbol,currency:p.currency,gross:0};
        if(finite(p.valueBase))row.gross+=Math.abs(p.valueBase);groups.set(key,row);
    }
    const sorted=[...groups.values()].sort((a,b)=>b.gross-a.gross||a.key.localeCompare(b.key));
    return {all:sorted.length,items:sorted.slice(0,SYMBOL_BUDGET),currency:accountCurrency};
}
async function loadMarket(read:RiskRead,benchmark:RiskBenchmark,window:RiskWindow,includeStatic=true){
    const selection=selectedSymbols(read.positions,read.currency),profiles:Record<string,RiskProfile>={},prices:Record<string,RiskPriceSeries>={},staticPrices:Record<string,RiskPriceSeries>={},industry:Record<string,ProfileEvidence>={},fx:Record<string,FxSeries>={};
    const end=read.days.at(-1)?.date??read.positionDate;
    if(!end)return {profiles,prices,staticPrices,industry,fx,selected:selection,missing:selection.all};
    const items=new Map(selection.items.map(x=>[x.key,x]));
    // The legacy TWR beta checks the actual base currency independently.
    if(read.currency==='USD'||includeStatic){for(const symbol of includeStatic?['SPY','QQQ']:[benchmark,'SPY']){const key=symbol+'|USD';if(!items.has(key))items.set(key,{key,symbol,currency:'USD',gross:0});}}
    const readItems=[...items.values()];
    if(includeStatic)readItems.sort((a,b)=>Number(['SPY','QQQ'].includes(b.symbol))-Number(['SPY','QQQ'].includes(a.symbol)));
    const tasks:Array<()=>Promise<void>>=readItems.map(({key,symbol,currency})=>async()=>{
        const r=await bounded(riskMarketEvidence(symbol,currency,end,365),{profile:unknown(),series:null},Math.max(1,before-Date.now()));
        profiles[key]=r.profile;
        if(r.series){staticPrices[key]=r.series;if(!prices[symbol]||currency===read.currency)prices[symbol]=r.series;}
        if(r.industry)industry[key]=r.industry;
    });
    if(includeStatic&&read.currency){
        const base=read.currency;
        const pairs=[...new Set([...items.values()].map(x=>x.currency).filter(c=>c!==base))];
        let insertAt=Math.min(3,tasks.length);for(const currency of pairs)tasks.splice(insertAt++,0,async()=>{const r=await bounded(riskFxEvidence(currency,base,end),null,Math.max(1,before-Date.now()));if(r)fx[currency+'|'+base]=r;});
    }
    // Same existing cap, concurrency, cache and shared 11s wall-clock deadline.
    let cursor=0,done=0;const before=Date.now()+11_000;
    const worker=async()=>{while(cursor<tasks.length&&Date.now()<before){await tasks[cursor++]();done++;}};
    await Promise.all(Array.from({length:6},worker));
    return {profiles,prices,staticPrices,industry,fx,selected:selection,missing:Math.max(0,selection.all-selection.items.length)+selection.items.filter(({key})=>!staticPrices[key]).length,done,window};
}
type RiskState={read:RiskRead;positions:RiskPosition[]|null;exposure:ReturnType<typeof calculateExposure>;risk:ReturnType<typeof calculateReturnRisk>;matrix:ReturnType<typeof correlationMatrix>;alertRisk:ReturnType<typeof calculateReturnRisk>;market:Awaited<ReturnType<typeof loadMarket>>;metadata:{selected:number;total:number;available:number;matrixLimit:number};};
async function buildRiskState(db:Db,owner:string,benchmark:RiskBenchmark,window:RiskWindow,now:Date,includeStatic=true):Promise<RiskState>{
    const read=await readRiskPortfolio(db,owner,now),market=await loadMarket(read,benchmark,window,includeStatic);
    const positions=deriveRiskPositions(read.positions,read.nav,market.profiles);
    const exposure=calculateExposure(positions,read.nav,read.cash);
    const risk=calculateReturnRisk({days:read.days,prices:market.prices,window,benchmark,end:read.days.at(-1)?.date??null},read.currency);
    const alertRisk=window===90&&benchmark==='SPY'?risk:calculateReturnRisk({days:read.days,prices:market.prices,window:90,benchmark:'SPY',end:read.days.at(-1)?.date??null},read.currency);
    const series=market.selected.items.slice(0,MATRIX_LIMIT).map(({key,symbol,currency})=>market.staticPrices[key]??{symbol,currency,source:'Yahoo Finance' as const,date:'',observations:[]});
    const matrix=correlationMatrix(series,read.currency,window,risk.end);
    return {read,positions,exposure,risk,alertRisk,matrix,market,metadata:{selected:market.selected.items.length,total:market.selected.all,available:market.selected.items.filter(({key})=>!!market.staticPrices[key]).length,matrixLimit:MATRIX_LIMIT}};
}

type ClassificationDoc=Classification&{_id:string;owner:string;accountRef:string};
type StopDoc=StopLink&{_id:string;owner:string;accountRef:string;manualApprovalHistory?:ManualShortApproval[]};
type DecisionDoc={_id:string;owner:string;symbol:string;approved:DecisionApproval|null};
const classificationKey=(owner:string,accountRef:string,key:string)=>createHash('sha256').update(JSON.stringify([owner,accountRef,key])).digest('hex');
function checkedApproval(doc:DecisionDoc,now:Date):StopApproval|null{
    const a=doc.approved;if(!a||!Number.isInteger(a.revision)||a.revision<1||!finite(Date.parse(a.at))||Date.parse(a.at)>now.getTime())return null;
    const parsed=decisionDraftSchema.safeParse(a.draft);if(!parsed.success)return null;const d=parsed.data;
    return {id:doc._id,symbol:doc.symbol,currency:d.currency,revision:a.revision,approvedAt:a.at,stop:d.plan.stop,title:d.title,active:d.stage!=='exited'&&d.stage!=='abandoned'&&d.plan.status!=='cancelled',instrument:d.instrument};
}
async function approvedStops(db:Db,owner:string,now:Date){
    const rows=await db.collection<DecisionDoc>('investment_decisions').find({owner,deletedAt:{$exists:false},approved:{$ne:null}},{projection:{_id:1,symbol:1,approved:1}}).limit(120).toArray();
    return rows.flatMap(r=>{const a=checkedApproval(r,now);return a?[a]:[];});
}
const shortScope=(accountRef:string)=>createHash('sha256').update('risk-short-stop\0'+accountRef).digest('hex');
const publicClassification=({instrumentKey,industry,themes,version,updatedAt}:ClassificationDoc):Classification=>({instrumentKey,industry,themes,version,updatedAt});
const publicStop=({positionKey,decisionId,approvalRevision,stop,quantity,holdingQuantity,sourceDate,validThrough,linkedAt,version,unlinked,manualApproval}:StopDoc):StopLink=>({positionKey,decisionId,approvalRevision,stop,quantity,holdingQuantity,sourceDate,validThrough,linkedAt,version,unlinked,manualApproval});
async function buildV03(db:Db,owner:string,state:RiskState,window:StaticRiskWindow,now:Date){
    const {read,positions,market}=state,accountRef=read.accountRef;
    const filter={owner,accountRef:accountRef??''};
    const [classes,links,approvals]=await Promise.all([accountRef?db.collection<ClassificationDoc>('portfolio_risk_classifications').find(filter).toArray():Promise.resolve([]),accountRef?db.collection<StopDoc>('portfolio_risk_stop_links').find(filter).toArray():Promise.resolve([]),approvedStops(db,owner,now)]);
    const basis=navBasis(read.nav,read.cash,positions,read.positionDate,read.currency);
    const concentration=calculateConcentration(positions,basis,market.industry,classes.map(publicClassification));
    const {input,...staticOutput}=staticRisk(positions,basis,window,{prices:market.staticPrices,fx:market.fx});
    // Freeze exact ordered keys/weights/returns and method for reproducibility,
    // while avoiding unnecessary client disclosure of the complete return matrix.
    const normalized={...input,weights:input.weights.map(({priceObservedAt:_p,fxObservedAt:_f,...w})=>w),benchmarks:input.benchmarks.map(({observedAt:_p,fxObservedAt:_f,...b})=>b)};
    const provenance={...input,digest:createHash('sha256').update(JSON.stringify(normalized)).digest('hex'),digestVersion:'risk-v03-input-2' as const};
    const stops=stopCoverage(read.positions,positions,basis,links.map(publicStop),approvals,now.toISOString().slice(0,10));
    const derivatives=derivativeExposure(read.positions,basis,positions);
    return {basis,concentration,static:{...staticOutput,provenance},stops:{...stops,shortApprovalScope:accountRef?shortScope(accountRef):null},derivatives};
}
const freshPrefs=(owner:string):RiskPreference=>({_id:owner,version:0,limits:{...DEFAULT_RISK_LIMITS},accountRef:null,alerts:[],updatedAt:''});
const publicPrefs=(prefs:RiskPreference)=>({limits:prefs.limits,alerts:prefs.alerts});
const prefsForAccount=(prefs:RiskPreference,accountRef:string|null):RiskPreference=>prefs.accountRef===accountRef?prefs:{...prefs,accountRef,alerts:[]};
function publicState(state:RiskState,prefs:RiskPreference,rules:RiskLimitRow[],v03:Awaited<ReturnType<typeof buildV03>>){
    const {read,positions,exposure,risk,matrix,metadata}=state;
    return {currency:read.currency,positionDate:read.positionDate,navDate:read.navDate,lastSuccessDate:read.lastSuccessDate,lastError:read.lastError,fresh:read.fresh,staleReason:read.staleReason,positions,exposure,risk,matrix,metadata,...publicPrefs(prefs),rules,v03};
}
export type RiskDashboardData=Omit<ReturnType<typeof publicState>,'v03'>&{v03?:Awaited<ReturnType<typeof buildV03>>};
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
    async function dashboard(owner:string,benchmark:RiskBenchmark,window:RiskWindow,staticWindow:StaticRiskWindow=252){
        const state=await buildRiskState(db,owner,benchmark,window,clock());const p=await mutate(owner,state.read.accountRef,p=>record(state,p));
        return publicState(state,p,evaluate(state,p),await buildV03(db,owner,state,staticWindow,clock()));
    }
    async function readDashboard(owner:string,benchmark:RiskBenchmark,window:RiskWindow,staticWindow:StaticRiskWindow=252){
        const state=await buildRiskState(db,owner,benchmark,window,clock()),p=await prefs(owner,state.read.accountRef);
        return publicState(state,p,evaluate(state,p),await buildV03(db,owner,state,staticWindow,clock()));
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
        const state=await buildRiskState(db,owner,'SPY',90,clock(),false),p=await prefs(owner,state.read.accountRef);
        const end=state.read.positionDate;if(!end||!state.read.fresh||state.read.currency!==input.currency)return {preview:null,reason:'unavailable' as const};
        const evidence=await riskMarketEvidence(input.symbol,input.currency,end,365);
        if(evidence.profile.kind!=='Stock')return {preview:null,reason:'not_verified_stock' as const};
        const preview=previewRiskBuy(state.positions,state.exposure,state.risk,p.limits,{...input,sector:evidence.profile.sector},state.read.fresh,state.read.currency);
        return {preview,...(preview?{}:{reason:'unavailable' as const})};
    }

    async function versionedWrite<T>(write:()=>Promise<T>){try{return await write();}catch(e){if((e as {code?:number})?.code===11000)throw new RiskServiceError('risk_settings_conflict',409);throw e;}}
    async function setClassification(owner:string,input:{instrumentKey:string;industry:string|null;themes:RiskTheme[];expectedVersion:number}){
        const now=clock(),read=await readRiskPortfolio(db,owner,now),accountRef=read.accountRef;
        if(!accountRef||!read.positions?.some(p=>p.quantity!==0&&eligibleSecurity(p)&&instrumentKey(p)===input.instrumentKey))throw new RiskServiceError('risk_instrument_not_found',404);
        const _id=classificationKey(owner,accountRef,input.instrumentKey);
        const {expectedVersion,...classification}=input;
        const row=await versionedWrite(()=>db.collection<ClassificationDoc>('portfolio_risk_classifications').findOneAndUpdate({_id,owner,accountRef,version:expectedVersion},{$set:{...classification,updatedAt:now.toISOString()},$setOnInsert:{_id,owner,accountRef},$inc:{version:1}},{upsert:expectedVersion===0,returnDocument:'after'}));
        if(!row)throw new RiskServiceError('risk_settings_conflict',409);
        return {classification:publicClassification(row)};
    }
    async function linkStop(owner:string,input:{positionKey:string;snapshotDate:string;quantity:number;decisionId:string;approvalRevision:number;validThrough:string;expectedVersion:number}){
        const now=clock(),read=await readRiskPortfolio(db,owner,now),accountRef=read.accountRef;
        if(!accountRef||!read.fresh||!read.positionDate||read.positionDate!==input.snapshotDate||input.validThrough<now.toISOString().slice(0,10)||input.validThrough<read.positionDate)throw new RiskServiceError('risk_snapshot_or_expiry_invalid',409);
        const matches=read.positions?.filter(p=>positionKey(p)===input.positionKey)??[];
        if(matches.length!==1)throw new RiskServiceError('risk_position_not_found',404);
        const p=matches[0];if(!eligibleSecurity(p)||!p.appSymbol||p.quantity<=0||!finite(input.quantity)||input.quantity<=0||input.quantity>p.quantity)throw new RiskServiceError('risk_position_quantity_or_side_invalid',409);
        const doc=await db.collection<DecisionDoc>('investment_decisions').findOne({_id:input.decisionId,owner,deletedAt:{$exists:false}},{projection:{_id:1,symbol:1,approved:1}});
        const approval=doc?checkedApproval(doc,now):null;
        if(!approval?.active||approval.instrument!=='equity'||approval.currency!==p.currency||instrumentKey({symbol:approval.symbol,appSymbol:approval.symbol,currency:approval.currency})!==instrumentKey(p)||approval.revision!==input.approvalRevision)throw new RiskServiceError('risk_approval_not_found_or_changed',409);
        const _id=classificationKey(owner,accountRef,input.positionKey);
        const expectedVersion=input.expectedVersion;
        const row=await versionedWrite(()=>db.collection<StopDoc>('portfolio_risk_stop_links').findOneAndUpdate({_id,owner,accountRef,version:expectedVersion},{$set:{unlinked:false,manualApproval:null,positionKey:input.positionKey,decisionId:approval.id,approvalRevision:approval.revision,stop:approval.stop,quantity:input.quantity,holdingQuantity:p.quantity,sourceDate:read.positionDate!,validThrough:input.validThrough,linkedAt:now.toISOString()},$setOnInsert:{_id,owner,accountRef},$inc:{version:1}},{upsert:expectedVersion===0,returnDocument:'after'}));
        if(!row)throw new RiskServiceError('risk_settings_conflict',409);
        return {link:publicStop(row)};
    }
    // Explicit risk-only approval and linkage are a single compare-and-swap.
    // Historical manual approvals are appended, never edited or reinterpreted.
    async function approveShortStop(owner:string,input:{positionKey:string;snapshotDate:string;scope:string;currency:string;holdingQuantity:number;quantity:number;stop:number;validThrough:string;reason:string;confirmed:true;expectedVersion:number}){
        const now=clock(),read=await readRiskPortfolio(db,owner,now),accountRef=read.accountRef;
        if(!accountRef||input.scope!==shortScope(accountRef)||!read.fresh||!read.positionDate||read.positionDate!==input.snapshotDate||input.validThrough<now.toISOString().slice(0,10)||input.validThrough<read.positionDate)throw new RiskServiceError('risk_snapshot_or_expiry_invalid',409);
        const matches=read.positions?.filter(p=>positionKey(p)===input.positionKey&&p.quantity!==0)??[];
        if(matches.length!==1)throw new RiskServiceError('risk_position_not_found',404);
        const p=matches[0];
        if(!eligibleSecurity(p)||!p.appSymbol||p.currency!==input.currency||p.quantity>=0||p.quantity!==input.holdingQuantity||!finite(input.quantity)||input.quantity<=0||input.quantity>Math.abs(p.quantity)||!finite(input.stop)||input.stop<=0||input.stop>1e12||input.confirmed!==true||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0)throw new RiskServiceError('risk_position_quantity_or_side_invalid',409);
        const _id=classificationKey(owner,accountRef,input.positionKey),expectedVersion=input.expectedVersion,approvedAt=now.toISOString(),
            approval:ManualShortApproval={id:randomUUID(),revision:expectedVersion+1,approvedAt,side:'short',positionKey:input.positionKey,currency:p.currency,holdingQuantity:p.quantity,quantity:input.quantity,stop:input.stop,sourceDate:read.positionDate!,validThrough:input.validThrough,reason:input.reason.trim()};
        const row=await versionedWrite(()=>db.collection<StopDoc>('portfolio_risk_stop_links').findOneAndUpdate({_id,owner,accountRef,version:expectedVersion},{$set:{unlinked:false,positionKey:approval.positionKey,decisionId:approval.id,approvalRevision:approval.revision,stop:approval.stop,quantity:approval.quantity,holdingQuantity:p.quantity,sourceDate:read.positionDate!,validThrough:approval.validThrough,linkedAt:approvedAt,manualApproval:approval},$setOnInsert:{_id,owner,accountRef},$inc:{version:1},$push:{manualApprovalHistory:approval}},{upsert:expectedVersion===0,returnDocument:'after'}));
        if(!row)throw new RiskServiceError('risk_settings_conflict',409);
        return {link:publicStop(row)};
    }
    async function unlinkStop(owner:string,key:string,expectedVersion:number,scope?:string){
        const now=clock(),read=await readRiskPortfolio(db,owner,now),accountRef=read.accountRef;
        if(!accountRef)throw new RiskServiceError('risk_position_not_found',404);
        if(scope!==undefined&&scope!==shortScope(accountRef))throw new RiskServiceError('risk_settings_conflict',409);
        const updated=await db.collection<StopDoc>('portfolio_risk_stop_links').updateOne({_id:classificationKey(owner,accountRef,key),owner,accountRef,version:expectedVersion,unlinked:{$ne:true},...(scope===undefined?{manualApproval:null}:{})},{$set:{unlinked:true},$inc:{version:1}});
        if(!updated.matchedCount)throw new RiskServiceError('risk_settings_conflict',409);
        return {unlinked:true};
    }
    return {dashboard,readDashboard,saveLimits,acknowledge,preview,setClassification,linkStop,approveShortStop,unlinkStop};

}
