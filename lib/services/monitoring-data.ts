import type {Db} from 'mongodb';
import {fetchFmp,hasFmpKey} from '@/lib/fmp-client';
import {normalizeAnalystEps} from '@/lib/analyst-eps';
import {toFmpSymbol,normalizeFmpNews} from '@/lib/fmp';
import {hasFmpCompanyData} from '@/lib/markets';
import {normalizeAlphaiNews} from '@/lib/actions/alphai.helpers';
import {createStockNewsService,NEWS_COLLECTION,type StockNewsArticle} from '@/lib/stock-news-core';
import {getChartHistory} from './chart-history';
import type {MonitorSnapshot} from '@/lib/investment-monitoring';
const finite=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null;
const date=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))?v:null;
const curr=(v:unknown)=>typeof v==='string'&&/^[A-Z]{3}$/.test(v)?v:null;
export async function readMonitorNews(db:Db,symbol:string,now:Date){
 const service=createStockNewsService(db,{toFmpSymbol,normalizeFmpNews,normalizeAlphaiNews,eligible:hasFmpCompanyData});
 // Same provider-side budget and shared cache as stock detail; avoid independent scraping or duplicate requests.
 await service.ensureIndexes();await service.refresh([symbol],'auto').catch(()=>{});
 const row=await db.collection<{_id:string;articles?:StockNewsArticle[];lastSuccessAt?:Date;alphaSuccessAt?:Date}>(NEWS_COLLECTION).findOne({_id:symbol},{projection:{articles:1,lastSuccessAt:1,alphaSuccessAt:1}});
 const success=row?.lastSuccessAt??row?.alphaSuccessAt;
 return {articles:(row?.articles??[]).filter(a=>Date.parse(a.publishedAt)<=now.getTime()&&Date.parse(a.publishedAt)>=now.getTime()-30*86400000).slice(0,60),fresh:!!success&&now.getTime()-success.getTime()<=24*3600000};
}
export async function getMonitorSnapshot(symbol:string,now:Date):Promise<MonitorSnapshot>{
 const today=now.toISOString().slice(0,10),ticker=toFmpSymbol(symbol),company=!!ticker&&hasFmpCompanyData(symbol)&&hasFmpKey();
 const get=(endpoint:string,params:Record<string,string>)=>company?fetchFmp<Record<string,unknown>>(endpoint,{symbol:ticker!,...params},3600).catch(()=>[]):Promise.resolve([]);
 const [chart,estimates,income,cash]=await Promise.all([getChartHistory(symbol).catch(()=>null),get('analyst-estimates',{period:'annual',page:'0',limit:'10'}),get('income-statement',{period:'quarter',limit:'6'}),get('cash-flow-statement',{period:'quarter',limit:'6'})]);
 const bar=chart?.bars.filter(b=>Date.parse(b.time)<=now.getTime()&&finite(b.close)!>0).at(-1);
 const stale=!bar||now.getTime()-Date.parse(bar.time)>8*86400000;
 const eps=normalizeAnalystEps(estimates,ticker??'').filter(e=>e.periodEnd>=today).slice(0,5).map(e=>({periodEnd:e.periodEnd,consensus:e.consensus,revenue:finite(estimates.find(r=>r.symbol===ticker&&r.date===e.periodEnd)?.revenueAvg),analysts:e.analysts??null}));
 const valid=(rows:Record<string,unknown>[])=>rows.filter(r=>r.symbol===ticker&&date(r.date)&&String(r.date)<=today&&curr(r.reportedCurrency)&&date(r.filingDate??r.fillingDate)&&String(r.filingDate??r.fillingDate)<=today).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
 const rows=valid(income),r=rows[0],y=r&&rows.find(v=>v.period===r.period&&v.reportedCurrency===r.reportedCurrency&&Date.parse(String(r.date))-Date.parse(String(v.date))>=330*86400000&&Date.parse(String(r.date))-Date.parse(String(v.date))<=400*86400000);
 const revenue=finite(r?.revenue),past=finite(y?.revenue),operating=finite(r?.operatingIncome);
 const financial=r?{periodEnd:String(r.date),filingDate:date(r.filingDate??r.fillingDate),currency:String(r.reportedCurrency),revenue,revenueGrowth:revenue!==null&&past!==null&&past>0?(revenue/past-1)*100:null,operatingMargin:operating!==null&&revenue!==null&&revenue>0?operating/revenue*100:null,eps:finite(r.epsDiluted??r.epsdiluted??r.eps),freeCashFlow:finite(valid(cash).find(v=>v.date===r.date&&v.reportedCurrency===r.reportedCurrency)?.freeCashFlow)}:null;
 return {observedOn:today,retrievedAt:now.toISOString(),price:bar?.close??null,priceDate:bar?.time??null,currency:curr(chart?.currency),priceSource:chart?.source??null,eps,financial,gaps:[...(!bar||stale?['price_stale']:[]),...(!chart?.currency?['price_currency_unknown']:[]),...(!eps.length?['consensus_unavailable']:[]),...(!financial?['financials_unavailable']:[])]};
}
