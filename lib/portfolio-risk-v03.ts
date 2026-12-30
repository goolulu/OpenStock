import {expectedSessions} from '@/lib/backtest-calendar';
import type {FlexPosition} from '@/lib/ibkr-flex-core';
import type {RiskPosition,RiskPriceSeries} from '@/lib/portfolio-risk';

export const STATIC_RISK_WINDOWS=[60,120,252] as const;
export type StaticRiskWindow=typeof STATIC_RISK_WINDOWS[number];
export const RISK_THEMES=['AI算力','软件','半导体','医疗','能源','金融','工业','消费','其他'] as const;
export type RiskTheme=typeof RISK_THEMES[number];
export type Classification={instrumentKey:string;industry:string|null;themes:RiskTheme[];version:number;updatedAt:string};
export type ProfileEvidence={industry:string|null;source:'FMP'|null;observedAt:string|null};
export type NavBasis={nav:number|null;date:string|null;currency:string|null;status:'reconciled'|'partial'|'unreconciled'|'unavailable';residual:number|null;roundingTolerance:number|null};
export type FxSeries={from:string;to:string;source:'Yahoo Finance';observedAt:string;pair?:string;exchangeTimezone?:string;observations:{date:string;rate:number}[]};
export type StopApproval={id:string;symbol:string;currency:string;revision:number;approvedAt:string;stop:number|null;title:string;active:boolean;instrument:'equity'|'other'};
export type ManualShortApproval={id:string;revision:number;approvedAt:string;side:'short';positionKey:string;currency:string;holdingQuantity:number;quantity:number;stop:number;sourceDate:string;validThrough:string;reason:string};
export type StopLink={positionKey:string;decisionId:string;approvalRevision:number;stop:number|null;quantity:number;holdingQuantity:number;sourceDate:string;validThrough:string;linkedAt:string;version:number;unlinked?:boolean;manualApproval?:ManualShortApproval|null};
const number=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const positive=(v:unknown):v is number=>number(v)&&v>0;
const date=(s:string|null|undefined):s is string=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString().slice(0,10)===s;
const sum=(v:number[])=>v.reduce((n,x)=>n+x,0);
const pct=(x:number|null,d:number|null)=>x!==null&&positive(d)?100*x/d:null;
const validCurrency=(c:string|null|undefined):c is string=>typeof c==='string'&&/^[A-Z]{3}$/.test(c);
const canonicalSymbol=(s:string|null|undefined)=>typeof s==='string'&&/^[A-Z0-9][A-Z0-9.\-&]{0,24}$/.test(s.toUpperCase())?s.toUpperCase().replace(/\.([A-Z])$/,'-$1'):null;
export const instrumentKey=(p:{appSymbol:string|null;symbol:string;currency:string})=>{const symbol=canonicalSymbol(p.appSymbol);return symbol&&validCurrency(p.currency)?symbol+'|'+p.currency:null;};
export const positionKey=(p:FlexPosition)=>typeof p.conid==='string'&&p.conid.trim()&&validCurrency(p.currency)&&p.symbol&&p.asset? [p.conid,p.symbol,p.currency,p.asset,p.exchange].map(encodeURIComponent).join('|'):null;
export const eligibleSecurity=(p:FlexPosition|RiskPosition)=>p.asset==='STK'||p.asset==='ETF';
export function navBasis(nav:number|null,cash:number|null,positions:RiskPosition[]|null,dateInput:string|null,currency:string|null):NavBasis{
    if(!positive(nav)||!date(dateInput)||!validCurrency(currency))return {nav:null,date:dateInput,currency,status:'unavailable',residual:null,roundingTolerance:null};
    if(!number(cash)||positions===null||positions.some(p=>!number(p.value)))return {nav,date:dateInput,currency,status:'partial',residual:null,roundingTolerance:null};
    const tolerance=.02+(positions.length+1)*.005,residual=nav-cash-sum(positions.map(p=>p.value!));
    return {nav,date:dateInput,currency,status:Math.abs(residual)<=tolerance?'reconciled':'unreconciled',residual,roundingTolerance:tolerance};
}
type SecurityGroup={key:string;symbol:string;currency:string;kind:RiskPosition['kind'];gross:number;net:number;count:number;valueComplete:boolean;industry:string|null;industrySource:'FMP'|'manual'|null;industryObservedAt:string|null;manualIndustry:string|null;classificationVersion:number|null;themes:RiskTheme[];themeUpdatedAt:string|null;};
function securityGroups(positions:RiskPosition[]|null,profiles:Record<string,ProfileEvidence>={},manual:Classification[]=[]){
    const eligible=positions?.filter(eligibleSecurity)??[],overrides=new Map(manual.map(c=>[c.instrumentKey,c])),groups=new Map<string,SecurityGroup>();
    for(const p of eligible){
        const key=instrumentKey(p);if(!key)continue;
        const symbol=key.split('|')[0],profile=profiles[key],override=overrides.get(key),known=number(p.value);
        const entry=groups.get(key)??{key,symbol,currency:p.currency,kind:p.kind,gross:0,net:0,count:0,valueComplete:true,industry:null,industrySource:null,industryObservedAt:null,manualIndustry:override?.industry??null,classificationVersion:override?.version??null,themes:override?.themes??[],themeUpdatedAt:override?.updatedAt??null};
        if(entry.kind!==p.kind)entry.kind='Unclassified';
        if(known){entry.gross+=Math.abs(p.value!);entry.net+=p.value!;}else entry.valueComplete=false;entry.count++;
        if(entry.kind==='Stock'){entry.industry=override?.industry??(profile?.source==='FMP'?profile.industry:null);entry.industrySource=override?.industry?'manual':profile?.industry&&profile.source==='FMP'?'FMP':null;entry.industryObservedAt=override?.industry?override.updatedAt:profile?.source==='FMP'?profile.observedAt:null;}
        else {entry.industry=null;entry.industrySource=null;entry.industryObservedAt=null;}
        groups.set(key,entry);
    }
    const rows=[...groups.values()].sort((a,b)=>b.gross-a.gross||a.key.localeCompare(b.key));
    const missingValue=eligible.filter(p=>!number(p.value)).length,missingIdentity=eligible.filter(p=>!instrumentKey(p)).length;
    const knownEligibleGross=sum(eligible.filter(p=>number(p.value)).map(p=>Math.abs(p.value!)));
    const eligibleGross=positions===null||missingValue?null:knownEligibleGross;
    const coveredGross=sum(rows.map(r=>r.gross));
    return {rows,knownEligibleGross,eligibleGross,coveredGross,missingValue:positions===null?null:missingValue,missingIdentity:positions===null?null:missingIdentity,eligibleCount:positions===null?null:eligible.length,coveragePct:pct(coveredGross,eligibleGross)};
}
export function calculateConcentration(positions:RiskPosition[]|null,basis:NavBasis,profiles:Record<string,ProfileEvidence>={},manual:Classification[]=[]){
    const eligible=securityGroups(positions,profiles,manual),den=eligible.coveredGross;
    // HHI describes the identifiable known subset; disclose if the full universe is missing.
    const hhi=den>0?sum(eligible.rows.map(r=>(r.gross/den)**2)):null,nav=basis.status==='unreconciled'?null:basis.nav;
    const industries=new Map<string,{label:string,gross:number,count:number}>(),themes=new Map<RiskTheme,{label:RiskTheme,gross:number,count:number}>();
    let industryGross=0,stockGross=0,industryUnknownValue=false,themeGross=0,themeUnknownValue=false,etfGross=0,unclassifiedGross=0;
    for(const g of eligible.rows){
        if(g.kind==='Stock'){
            stockGross+=g.gross;if(!g.valueComplete)industryUnknownValue=true;
            const label=g.industry??'未分类直接股票',row=industries.get(label)??{label,gross:0,count:0};row.gross+=g.gross;row.count++;industries.set(label,row);if(g.industry&&g.industrySource)industryGross+=g.gross;
        }else if(g.kind==='ETF / fund')etfGross+=g.gross;else {unclassifiedGross+=g.gross;industryUnknownValue=true;}
        if(g.themes.length)themeGross+=g.gross;if(!g.valueComplete)themeUnknownValue=true;
        for(const t of g.themes){const row=themes.get(t)??{label:t,gross:0,count:0};row.gross+=g.gross;row.count++;themes.set(t,row);}
    }
    const ranked=(data:Iterable<{label:string,gross:number,count:number}>)=>[...data].sort((a,b)=>b.gross-a.gross||a.label.localeCompare(b.label)).map(r=>({...r,navPct:pct(r.gross,nav)}));
    return {...eligible,rows:eligible.rows.map(r=>({...r,navPct:pct(r.gross,nav),signedNavPct:pct(r.net,nav)})),hhi,effectiveCount:hhi!==null&&hhi>0?1/hhi:null,partial:positions===null||eligible.missingValue!==0||eligible.missingIdentity!==0,
        top1NavPct:pct(positions===null||!eligible.rows.length&&eligible.eligibleCount!==0?null:sum(eligible.rows.slice(0,1).map(r=>r.gross)),nav),
        top3NavPct:pct(positions===null||!eligible.rows.length&&eligible.eligibleCount!==0?null:sum(eligible.rows.slice(0,3).map(r=>r.gross)),nav),
        top5NavPct:pct(positions===null||!eligible.rows.length&&eligible.eligibleCount!==0?null:sum(eligible.rows.slice(0,5).map(r=>r.gross)),nav),
        industries:ranked(industries.values()),industryCoveragePct:industryUnknownValue||eligible.missingValue!==0||eligible.missingIdentity!==0?null:pct(industryGross,stockGross),knownIndustryGross:industryGross,stockGross,
        themes:ranked(themes.values()),themedGross:themeGross,themeCoveragePct:themeUnknownValue?null:pct(themeGross,eligible.eligibleGross),etfGross,unclassifiedGross};
}
// Use exact exchange sessions, including recognized holidays. Do not replace
// missing observations or extend the requested interval window.
export function staticIntervals(end:string|null,window:StaticRiskWindow){
    if(!date(end))return [];
    const start=new Date(Date.parse(end)-410*86400000).toISOString().slice(0,10);
    const dates=expectedSessions(start,end).slice(-(window+1));
    return dates.slice(1).map((d,i)=>dates[i]+'|'+d);
}
export function intervalReturns(series:RiskPriceSeries|undefined,base:string|null,keys:string[],fx?:FxSeries){
    const r=new Map<string,number>();
    if(!series||series.exchangeTimezone!=='America/New_York'||!validCurrency(base)||series.currency!==base&&(!fx||fx.from!==series.currency||fx.to!==base))return r;
    const prices=new Map(series.observations.filter(o=>date(o.date)&&positive(o.adjustedClose)).map(o=>[o.date,o.adjustedClose]));
    const rates=series.currency===base?null:new Map(fx!.observations.filter(o=>date(o.date)&&positive(o.rate)).map(o=>[o.date,o.rate]));
    for(const k of keys){
        const [a,b]=k.split('|'),p=prices.get(a),q=prices.get(b),fa=rates?rates.get(a):1,fb=rates?rates.get(b):1;
        if(positive(p)&&positive(q)&&positive(fa)&&positive(fb)){const value=q*fb/(p*fa)-1;if(number(value))r.set(k,value);}
    }
    return r;
}
const bitTable=[0,1,1,2,1,2,2,3,1,2,2,3,2,3,3,4];
const bitCount=(v:bigint)=>{const hex=v.toString(16);let count=0;for(let i=0;i<hex.length;i++){const c=hex.charCodeAt(i);count+=bitTable[c<58?c-48:c-87];}return count;};
type Candidate={group:SecurityGroup;returns:Map<string,number>;series:RiskPriceSeries;fx?:FxSeries;mask:bigint};
function chooseCommon(candidates:Candidate[],keys:string[]){
    const all=(BigInt(1)<<BigInt(keys.length))-BigInt(1);
    if(!candidates.length)return {selected:[] as Candidate[],mask:BigInt(0)};
    const full=candidates.reduce((m,c)=>m&c.mask,all);
    if(bitCount(full)>=60)return {selected:candidates,mask:full};
    // Exact maximum-gross compatible subset (<=20 names); branch and bound,
    // stable gross/key order and include-first ties. Never grow the date window.
    const suffix=Array<number>(candidates.length+1).fill(0);for(let i=candidates.length-1;i>=0;i--)suffix[i]=suffix[i+1]+candidates[i].group.gross;
    let best=-1,bestMask=BigInt(0),bestSet=0;
    function search(i:number,m:bigint,gross:number,set:number){
        if(gross+suffix[i]<=best)return;
        if(i===candidates.length){if(set&&gross>best){best=gross;bestMask=m;bestSet=set;}return;}
        const next=m&candidates[i].mask;if(bitCount(next)>=60)search(i+1,next,gross+candidates[i].group.gross,set|(1<<i));
        search(i+1,m,gross,set);
    }
    search(0,all,0,0);
    return {selected:candidates.filter((_,i)=>(bestSet&(1<<i))!==0),mask:bestMask};
}
/** Ledoit–Wolf MLE covariance, shrink target mu*I. Independently checked against numerical fixture. */
export function ledoitWolf(rows:number[][]){
    const n=rows.length,p=rows[0]?.length??0;
    if(n<2||!p||rows.some(r=>r.length!==p||r.some(v=>!number(v))))return null;
    const means=Array.from({length:p},(_,j)=>sum(rows.map(r=>r[j]))/n);
    const x=rows.map(r=>r.map((v,j)=>v-means[j])),emp=Array.from({length:p},()=>Array<number>(p).fill(0));
    let betaSum=0;
    for(let i=0;i<p;i++)for(let j=0;j<p;j++){
        const products=x.map(r=>r[i]*r[j]),cov=sum(products)/n;emp[i][j]=cov;
        betaSum+=sum(products.map(v=>v*v))/n-cov*cov;
    }
    const mu=sum(emp.map((r,i)=>r[i]))/p;
    const delta=sum(emp.flatMap((r,i)=>r.map((v,j)=>(v-(i===j?mu:0))**2)))/p;
    if(!number(mu)||!number(delta)||!number(betaSum))return null;
    const beta=Math.min(delta,Math.max(0,betaSum/(n*p))),lambda=p===1||delta<=0?0:Math.min(1,Math.max(0,beta/delta));
    return {daily:emp.map((r,i)=>r.map((v,j)=>(1-lambda)*v+(i===j?lambda*mu:0))),lambda,mu};
}
export function contributions(weights:number[],cov:number[][]){
    if(!weights.length||cov.length!==weights.length||weights.some(w=>!number(w))||cov.some(r=>r.length!==weights.length||r.some(v=>!number(v))))return null;
    const prod=cov.map(r=>sum(r.map((v,j)=>v*weights[j]))),variance=sum(prod.map((v,i)=>v*weights[i]));
    if(!number(variance)||variance<=1e-24)return null;
    const sigma=Math.sqrt(variance),values=prod.map((v,i)=>weights[i]*v/sigma);
    return {sigma,volatilityPct:sigma*100,rows:values.map(v=>({volatilityPp:v*100,sharePct:v/sigma*100})),sumVolatilityPp:100*sum(values),sumSharesPct:100*sum(values)/sigma};
}
function betaOf(x:number[],y:number[]){
    if(x.length<60||x.length!==y.length)return null;
    const a=sum(x)/x.length,b=sum(y)/y.length,c=sum(x.map((v,i)=>(v-a)*(y[i]-b))),d=sum(y.map(v=>(v-b)**2));
    return d>0?c/d:null;
}
export type StaticEvidence={prices:Record<string,RiskPriceSeries>;fx:Record<string,FxSeries>};
export function staticRisk(positions:RiskPosition[]|null,basis:NavBasis,window:StaticRiskWindow,evidence:StaticEvidence){
    const eligible=securityGroups(positions),keys=staticIntervals(basis.date,window),excluded:{key:string;symbol:string;gross:number;reason:string;usableIntervals:number}[]=[],candidates:Candidate[]=[];
    const limitRows=eligible.rows.slice(0,20),excludedRow=(g:SecurityGroup,reason:string,usableIntervals=0)=>excluded.push({key:g.key,symbol:g.symbol,gross:g.gross,reason,usableIntervals});
    const nav=basis.nav;
    for(const g of eligible.rows.slice(20))excludedRow(g,'top20_cap');
    for(const g of limitRows){
        if(!positive(nav)){excludedRow(g,'nav_unavailable');continue;}
        if(basis.status==='unreconciled'){excludedRow(g,'nav_unreconciled');continue;}
        if(!g.valueComplete){excludedRow(g,'missing_base_market_value');continue;}
        if(g.kind!=='Stock'&&g.kind!=='ETF / fund'){excludedRow(g,'unverified_instrument');continue;}
        const series=evidence.prices[g.key],fx=nav&&series&&series.currency!==basis.currency?evidence.fx[series.currency+'|'+basis.currency]:undefined;
        if(!series||series.currency!==g.currency){excludedRow(g,'missing_adjusted_history');continue;}
        if(series.exchangeTimezone!=='America/New_York'){excludedRow(g,'unsupported_exchange_calendar');continue;}
        if(series.currency!==basis.currency&&!fx){excludedRow(g,'missing_historical_fx');continue;}
        const returns=intervalReturns(series,basis.currency,keys,fx);
        if(returns.size<60){excludedRow(g,series.currency!==basis.currency?'insufficient_price_fx_intervals':'insufficient_intervals',returns.size);continue;}
        const mask=keys.reduce((m,k,i)=>returns.has(k)?m|(BigInt(1)<<BigInt(i)):m,BigInt(0));candidates.push({group:g,returns,series,fx,mask});
    }
    const chosen=chooseCommon(candidates,keys),chosenKeys=keys.filter((_,i)=>(chosen.mask&(BigInt(1)<<BigInt(i)))!==BigInt(0)),selected=chosen.selected;
    const selectedSet=new Set(selected.map(c=>c.group.key));for(const c of candidates)if(!selectedSet.has(c.group.key))excludedRow(c.group,'minimum_gross_common_overlap_prune',c.returns.size);
    const coveredGross=sum(selected.map(c=>c.group.gross)),weights=selected.map(c=>c.group.net/nav!);
    const returns=chosenKeys.map(k=>selected.map(c=>c.returns.get(k)!)),fit=selected.length&&chosenKeys.length>=60?ledoitWolf(returns):null;
    const computed=fit?contributions(weights,fit.daily.map(r=>r.map(v=>v*252))):null;
    const portfolio=returns.map(r=>sum(r.map((v,i)=>v*weights[i])));
    const benchmarkEvidence:{symbol:string;source:string|null;priceDate:string|null;observedAt:string|null;fxSource:string|null;fxObservedAt:string|null;fxPair:string|null;fxTimezone:string|null;priceTimezone:string|null;intervals:string[];returns:number[]}[]=[];
    const betas=(['SPY','QQQ'] as const).map(symbol=>{
        const series=evidence.prices[symbol+'|USD'],fx=basis.currency==='USD'?undefined:evidence.fx['USD|'+basis.currency],map=intervalReturns(series,basis.currency,chosenKeys,fx);
        const ids=chosenKeys.flatMap((k,i)=>map.has(k)?[i]:[]);benchmarkEvidence.push({symbol,source:series?.source??null,priceDate:series?.date??null,observedAt:series?.observedAt??null,fxSource:fx?.source??null,fxObservedAt:fx?.observedAt??null,fxPair:fx?.pair??null,fxTimezone:fx?.exchangeTimezone??null,priceTimezone:series?.exchangeTimezone??null,intervals:ids.map(i=>chosenKeys[i]),returns:ids.map(i=>map.get(chosenKeys[i])!)});const value=computed?betaOf(ids.map(i=>portfolio[i]),ids.map(i=>map.get(chosenKeys[i])!)):null;
        return {symbol,beta:value,samples:ids.length,reason:!series?'missing_benchmark':series.currency!==basis.currency&&!fx?'missing_historical_fx':ids.length<60?'insufficient_common_intervals':value===null?'zero_variance_or_unavailable':null};
    });
    const input={method:'ledoit-wolf-muI-mle',version:'risk-v03-lw-1',annualization:252,window,reportDate:basis.date,base:basis.currency,nav,intervals:chosenKeys,weights:selected.map((c,i)=>({key:c.group.key,weight:weights[i],gross:c.group.gross,priceSource:c.series.source,priceDate:c.series.date,priceObservedAt:c.series.observedAt??null,fxSource:c.fx?.source??null,fxObservedAt:c.fx?.observedAt??null,fxPair:c.fx?.pair??null,fxTimezone:c.fx?.exchangeTimezone??null,priceTimezone:c.series.exchangeTimezone??null})),returns,benchmarks:benchmarkEvidence};
    const positiveContribution=computed?sum(computed.rows.map(r=>Math.max(0,r.volatilityPp))):null,negativeContribution=computed?sum(computed.rows.map(r=>Math.min(0,r.volatilityPp))):null;
    return {positiveContribution,negativeContribution,grossContributionPp:positiveContribution!==null&&negativeContribution!==null?positiveContribution-negativeContribution:null,method:input.method,version:input.version,window,requestedIntervals:keys.length,targetStart:keys[0]?.split('|')[0]??null,targetEnd:keys.at(-1)?.split('|')[1]??null,commonStart:chosenKeys[0]?.split('|')[0]??null,commonEnd:chosenKeys.at(-1)?.split('|')[1]??null,commonIntervals:chosenKeys.length,navStatus:basis.status,coveredGross,eligibleGross:eligible.eligibleGross,knownEligibleGross:eligible.knownEligibleGross,eligibleCoveragePct:pct(coveredGross,eligible.eligibleGross),grossNavPct:pct(coveredGross,basis.status==='unreconciled'?null:nav),missingValue:eligible.missingValue,missingIdentity:eligible.missingIdentity,partial:eligible.missingValue!==0||eligible.missingIdentity!==0||excluded.length>0||basis.status!=='reconciled'||chosenKeys.length<window,
        volatilityPct:computed?.volatilityPct??null,lambda:fit?.lambda??null,sumVolatilityPp:computed?.sumVolatilityPp??null,sumSharesPct:computed?.sumSharesPct??null,reason:!nav?'nav_unavailable':basis.status==='unreconciled'?'nav_unreconciled':!selected.length?'insufficient_common_intervals':!computed?'zero_variance':null,
        rows:selected.map((c,i)=>({key:c.group.key,symbol:c.group.symbol,currency:c.group.currency,signedNavPct:weights[i]*100,gross:c.group.gross,usableIntervals:c.returns.size,volatilityPp:computed?.rows[i].volatilityPp??null,sharePct:computed?.rows[i].sharePct??null,priceDate:c.series.date,priceSource:c.series.source,fxSource:c.fx?.source??null})),excluded,betas,input};
}
export function stopDistance(mark:number,stop:number,q:number,side:'long'|'short'){
    if(!positive(mark)||!positive(stop)||!positive(q))return null;
    const breached=side==='long'?mark<=stop:mark>=stop;
    // Distance-to-stop only, NOT a realized fill. Breached has no estimate of
    // still-open downside; a 0 distance must not imply safe or closed.
    return {breached,distance:Math.max(0,side==='long'?mark-stop:stop-mark),amount:breached?null:Math.max(0,side==='long'?mark-stop:stop-mark)*q};
}
function validManualShort(link:StopLink,p:FlexPosition,key:string){
    const a=link.manualApproval;
    return !!a&&a.side==='short'&&a.id===link.decisionId&&a.revision===link.approvalRevision&&a.revision===link.version&&a.approvedAt===link.linkedAt&&Number.isFinite(Date.parse(a.approvedAt))&&a.positionKey===key&&a.currency===p.currency&&a.holdingQuantity===p.quantity&&a.quantity===link.quantity&&positive(a.stop)&&a.stop===link.stop&&a.sourceDate===link.sourceDate&&a.validThrough===link.validThrough&&typeof a.reason==='string'&&a.reason.trim().length>0;
}
export function stopCoverage(raw:FlexPosition[]|null,positions:RiskPosition[]|null,basis:NavBasis,links:StopLink[],approvals:StopApproval[],today:string){
    const byLink=new Map(links.filter(l=>!l.unlinked).map(l=>[l.positionKey,l])),versions=new Map(links.map(l=>[l.positionKey,l.version])),ap=new Map(approvals.map(a=>[a.id,a])),counts=new Map<string,number>(),rawKnown=raw??[];
    rawKnown.filter(p=>p.quantity!==0).forEach(p=>{const key=positionKey(p);if(key)counts.set(key,(counts.get(key)??0)+1);});
    const eligible=(positions??[]).filter(eligibleSecurity),base=basis.currency;
    const rows=rawKnown.filter(p=>p.quantity!==0).flatMap((p,i)=>{
        if(!eligibleSecurity(p))return [];
        const candidate=positions?.[i],risk=candidate?.symbol===p.symbol&&candidate.currency===p.currency&&candidate.asset===p.asset&&candidate.quantity===p.quantity?candidate:null,key=positionKey(p),link=key?byLink.get(key):undefined,approval=link?ap.get(link.decisionId):undefined,
            gross=number(risk?.value)?Math.abs(risk!.value!):null,quantity=Math.abs(p.quantity),side=p.quantity>0?'long' as const:'short' as const,
            mark=positive(p.markPrice)?p.markPrice:null,fx=validCurrency(base)?p.currency===base?1:positive(p.fx)?p.fx:null:null;
        const matching=approvals.filter(a=>!!canonicalSymbol(p.appSymbol)&&a.active&&a.instrument==='equity'&&a.currency===p.currency&&canonicalSymbol(a.symbol)===canonicalSymbol(p.appSymbol)&&side==='long');
        let status='unlinked',linkedQty=0,coveredQty=0,loss:number|null=null,distance:number|null=null,stop:number|null=null;
        if(!key||counts.get(key)!==1||!positive(quantity))status='ambiguous_position';
        else if(link){
            if(!basis.date||!date(link.sourceDate)||link.sourceDate>basis.date||!date(link.validThrough)||link.validThrough<today||link.validThrough<basis.date)status='expired_or_snapshot_unavailable';
            else if(link.holdingQuantity!==p.quantity||link.quantity>quantity||!positive(link.quantity))status='holding_changed';
            else if(side==='short'? !validManualShort(link,p,key) : !!link.manualApproval||!approval?.active||approval.instrument!=='equity'||approval.revision!==link.approvalRevision||approval.currency!==p.currency||canonicalSymbol(approval.symbol)!==canonicalSymbol(p.appSymbol)||approval.stop!==link.stop)status='approval_changed';
            else {
                linkedQty=link.quantity;stop=link.stop;
                if(stop===null)status='explicit_no_stop';
                else if(!positive(stop))status='invalid_stop';
                else {
                    coveredQty=linkedQty;
                    const d=mark===null?null:stopDistance(mark,stop,linkedQty,side);
                    if(d?.breached){status='breached';distance=d.distance;}
                    else if(!d||fx===null||!risk)status='missing_mark_or_fx';
                    else {status='covered';distance=d.distance;loss=d.amount===null?null:d.amount*fx;}
                }
            }
        }
        return [{positionKey:key,symbol:p.symbol,currency:p.currency,quantity,side,gross,mark,fx,linkedQty,linkedGross:gross===null?null:gross*linkedQty/quantity,linkVersion:key?versions.get(key)??0:0,coveredQty,uncoveredQty:Math.max(0,quantity-coveredQty),coveredGross:gross===null?null:gross*coveredQty/quantity,loss,distance,stop,status,link:link??null,availableApprovals:matching.map(a=>({id:a.id,revision:a.revision,title:a.title,stop:a.stop,approvedAt:a.approvedAt}))}];
    });
    const knownEligibleGross=sum(eligible.filter(p=>number(p.value)).map(p=>Math.abs(p.value!))),eligibleGross=positions===null||eligible.some(p=>!number(p.value))?null:knownEligibleGross,coveredGross=sum(rows.map(r=>r.coveredGross??0));
    const priced=rows.filter(r=>r.status==='covered'&&r.loss!==null),breaches=rows.filter(r=>r.status==='breached');
    const linkedGross=sum(rows.map(r=>r.linkedGross??0)),pricedGross=sum(priced.map(r=>r.coveredGross??0)),breachedGross=sum(breaches.map(r=>r.coveredGross??0));
    return {rows,linkedGross:raw===null?null:linkedGross,linkedCoveragePct:pct(linkedGross,eligibleGross),pricedGross:raw===null?null:pricedGross,pricedCoveragePct:pct(pricedGross,eligibleGross),breachedGross:raw===null?null:breachedGross,knownUnpricedGross:raw===null?null:Math.max(0,knownEligibleGross-pricedGross),missingGrossCount:raw===null?null:rows.filter(r=>r.gross===null).length,reportAvailable:raw!==null&&positions!==null,reportDate:basis.date,today,eligibleGross,knownEligibleGross,coveredGross,coveragePct:pct(coveredGross,eligibleGross),grossNavPct:pct(coveredGross,basis.status==='unreconciled'?null:basis.nav),estimatedLoss:priced.length?sum(priced.map(r=>r.loss!)):null,estimatedLossNavPct:priced.length?pct(sum(priced.map(r=>r.loss!)),basis.status==='unreconciled'?null:basis.nav):null,breached:raw===null||positions===null?null:breaches.length,unlinked:raw===null||positions===null?null:rows.filter(r=>r.status==='unlinked').length,uncovered:raw===null||positions===null?null:rows.filter(r=>r.uncoveredQty>0||r.status!=='covered').length,partial:positions===null||eligibleGross===null||rows.some(r=>r.uncoveredQty>0||r.status!=='covered')};
}
export function occOption(p:FlexPosition){
    if(p.asset!=='OPT'||p.currency!=='USD'||!p.underlying||!positive(p.multiplier)||!Number.isInteger(p.multiplier)||!Number.isInteger(p.quantity)||p.quantity===0)return null;
    // Exact standard OCC suffix; a matching underlying root is mandatory.
    // Nonstandard deliverables, cash settlement and adjusted contracts remain
    // unknown even when a strike and multiplier can be decoded.
    const m=/^([A-Z0-9]{1,6})\s*(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(p.symbol.trim().toUpperCase());
    if(!m||m[1]!==p.underlying.trim().toUpperCase())return null;
    const expiry='20'+m[2]+'-'+m[3]+'-'+m[4],strike=Number(m[6])/1000;
    if(!date(expiry)||!positive(strike))return null;
    return {expiry,strike,putCall:m[5]==='P'?'put' as const:'call' as const,source:'OCC symbol + Flex multiplier' as const};
}
export function derivativeExposure(raw:FlexPosition[]|null,basis:NavBasis,positions:RiskPosition[]|null=null){
    const directEquity=new Set((positions??[]).filter(p=>p.kind==='Stock'||p.kind==='ETF / fund').map(p=>instrumentKey(p)));
    const rows=(raw??[]).filter(p=>['OPT','FOP','FUT','CFD','WAR','SSOPT','SWAP'].includes(p.asset)&&p.quantity!==0).map(p=>{
        const quantity=Math.abs(p.quantity),multiplier=positive(p.multiplier)?p.multiplier:null,mark=number(p.markPrice)?p.markPrice:null,
            fx=validCurrency(basis.currency)?p.currency===basis.currency?1:positive(p.fx)?p.fx:null:null,side=p.quantity>0?'long':'short',opt=occOption(p),units=multiplier!==null&&positive(quantity)&&(['OPT','FOP','FUT'].includes(p.asset)?Number.isInteger(quantity):true)?quantity*multiplier:null,
            strikeNotional=opt&&units!==null?opt.strike*units:null,
            markedNotional=units!==null&&mark!==null?Math.abs(mark)*units:null,
            toBase=(v:number|null)=>v!==null&&fx!==null?v*fx:null;
        const underlyingKey=instrumentKey({symbol:p.underlying,appSymbol:p.appSymbol,currency:p.currency});
        const knownEquity=underlyingKey!==null&&directEquity.has(underlyingKey),standardPhysical=!!opt&&knownEquity&&multiplier===100;
        const expiryDays=opt&&basis.date?(Date.parse(opt.expiry)-Date.parse(basis.date))/86400000:null;
        const conditionalCash=opt&&(side==='short'&&opt.putCall==='put'||side==='long'&&opt.putCall==='call')?strikeNotional:null;
        const deliveryUnits=opt&&side==='short'&&opt.putCall==='call'&&multiplier===100?units:null;
        return {symbol:p.symbol,underlying:p.underlying,asset:p.asset,currency:p.currency,side,quantity,multiplier,mark,fx,expiry:opt?.expiry??null,expiryDays,strike:opt?.strike??null,putCall:opt?.putCall??null,source:opt?.source??'Flex mark/multiplier/quantity',
            contractNotional:opt?strikeNotional:p.asset==='FUT'?markedNotional:null,contractNotionalBase:opt?toBase(strikeNotional):p.asset==='FUT'?toBase(markedNotional):null,
            markedNotional,markedNotionalBase:toBase(markedNotional),conditionalCash,conditionalCashBase:toBase(conditionalCash),
            cashKind:conditionalCash!==null?(side==='short'?'short_put_assignment':'long_call_exercise'):null,
            contractUnits:units,deliveryUnits,standardPhysical,settlement:'unverified' as const};
    });
    const bucket=(lo:number,hi:number)=>rows.filter(r=>r.expiryDays!==null&&r.expiryDays>=lo&&r.expiryDays<=hi);
    const bucketRow=(list:typeof rows)=>({positions:raw===null?null:list.length,contracts:raw===null?null:sum(list.map(r=>r.quantity))});
    const sumKnown=(values:(number|null)[])=>{const known=values.filter(number);return known.length?sum(known):null;};
    return {reportAvailable:raw!==null,positionCount:raw===null?null:rows.length,reportDate:basis.date,rows,shortPutCashBase:sumKnown(rows.filter(r=>r.cashKind==='short_put_assignment').map(r=>r.conditionalCashBase)),optionalLongCallCashBase:sumKnown(rows.filter(r=>r.cashKind==='long_call_exercise').map(r=>r.conditionalCashBase)),
        shortPutOrUnknownShortOptionCount:raw===null?null:rows.filter(r=>['OPT','FOP'].includes(r.asset)&&r.side==='short'&&(r.putCall===null||r.putCall==='put'&&r.conditionalCashBase===null)).length,optionalLongCallOrUnknownLongOptionCount:raw===null?null:rows.filter(r=>['OPT','FOP'].includes(r.asset)&&r.side==='long'&&(r.putCall===null||r.putCall==='call'&&r.conditionalCashBase===null)).length,
        futureNotionalBase:sumKnown(rows.filter(r=>r.asset==='FUT').map(r=>r.contractNotionalBase)),knownNotionalCount:raw===null?null:rows.filter(r=>r.contractNotionalBase!==null).length,unknownNotionalCount:raw===null?null:rows.filter(r=>r.contractNotionalBase===null).length,
        within30:bucketRow(bucket(0,30)),days31to90:bucketRow(bucket(31,90)),after90:bucketRow(bucket(91,Infinity)),expired:bucketRow(bucket(-Infinity,-1)),unknownExpiry:bucketRow(rows.filter(r=>r.expiryDays===null)),
        coverageComplete:false,greeks:null,margin:null};
}
