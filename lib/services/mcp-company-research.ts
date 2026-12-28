import {fetchFmp,hasFmpKey} from '@/lib/fmp-client';
import {toFmpSymbol} from '@/lib/fmp';
import {hasFmpCompanyData} from '@/lib/markets';
import {connectToDatabase} from '@/database/mongoose';
import {NEWS_COLLECTION,type StockNewsArticle} from '@/lib/stock-news-core';
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null;
const str=(v:unknown,max=100)=>typeof v==='string'?v.slice(0,max):'';
export async function getCompanyResearchData(symbol:string){
 const ticker=toFmpSymbol(symbol),retrievedAt=new Date().toISOString(),today=retrievedAt.slice(0,10);
 // Only public data; neither private dossiers nor portfolio are queried.
 if(!ticker||!hasFmpCompanyData(symbol))return {symbol,retrievedAt,financials:[],profile:null,news:[],gaps:['Unsupported public financial provider symbol']};
 const fields=['revenue','grossProfit','operatingIncome','netIncome','epsDiluted','epsdiluted','weightedAverageShsOutDil','capitalExpenditure','freeCashFlow','operatingCashFlow','totalDebt','totalStockholdersEquity','cashAndCashEquivalents','totalAssets'] as const;
 const get=async(endpoint:string,params:Record<string,string>)=>hasFmpKey()?fetchFmp<Record<string,unknown>>(endpoint,{symbol:ticker,...params},3600).catch(()=>[]):[];
 const [income,cash,balance,profiles,cache]=await Promise.all([get('income-statement',{period:'annual',limit:'4'}),get('cash-flow-statement',{period:'annual',limit:'4'}),get('balance-sheet-statement',{period:'annual',limit:'4'}),get('profile',{}),(async()=>{try{return await (await connectToDatabase()).connection.db?.collection<{_id:string;articles?:StockNewsArticle[]}>(NEWS_COLLECTION).findOne({_id:symbol},{projection:{articles:1}});}catch{return null;}})()]);
 const valid=(rows:Record<string,unknown>[])=>rows.filter(r=>r.symbol===ticker&&typeof r.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&r.date<=today&&typeof r.reportedCurrency==='string'&&/^[A-Z]{3}$/.test(r.reportedCurrency));
 const financials=([['income-statement',income],['cash-flow-statement',cash],['balance-sheet-statement',balance]] as const).flatMap(([kind,rows])=>valid(rows).slice(0,4).map(r=>({kind,periodEnd:r.date,period:str(r.period),currency:r.reportedCurrency,filingDate:str(r.filingDate??r.fillingDate??r.acceptedDate,10)||null,metrics:Object.fromEntries(fields.filter(k=>num(r[k])!==null).map(k=>[k,num(r[k])]))}))).filter(r=>Object.keys(r.metrics).length>0);
 const p=profiles.find(r=>r.symbol===ticker);
 const profile=p?{company:str(p.companyName,160),industry:str(p.industry),sector:str(p.sector),country:str(p.country),currency:str(p.currency),description:str(p.description,700)}:null;
 const news=(cache?.articles??[]).filter(a=>Number.isFinite(Date.parse(a.publishedAt))&&a.publishedAt.slice(0,10)<=today).slice(0,5).map(a=>({title:str(a.title,160),publishedAt:a.publishedAt,url:a.url,publisher:str(a.publisher),summary:str(a.summary,250)}));
 return {symbol,retrievedAt,financials,profile,news,gaps:[...(financials.length?[]:['FMP statements unavailable']),...(profile?[]:['FMP profile unavailable']),...(news.length?[]:['No cached company news'])]};
}
