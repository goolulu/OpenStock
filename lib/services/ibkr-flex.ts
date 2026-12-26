import { connectToDatabase } from '@/database/mongoose';
import { createFlexService, type PortfolioSnapshot } from '@/lib/ibkr-flex-core';
import type { PortfolioBenchmarkTicker } from '@/lib/portfolio-views';
import { fetchYahooFinance } from '@/lib/services/yahoo-fetch';

export async function getFlexService(){
    const db=(await connectToDatabase()).connection.db;if(!db)throw new Error('Database unavailable');
    const service=createFlexService(db);return service;
}
type BenchmarkResponse={chart?:{result?:{timestamp?:number[];meta?:{currency?:string};indicators?:{adjclose?:{adjclose?:(number|null)[]}[]}}[]}};
export async function getPortfolioBenchmark(snapshot:Pick<PortfolioSnapshot,'currency'|'coverage'|'reportPeriods'>,ticker:PortfolioBenchmarkTicker='SPY'):Promise<PortfolioSnapshot['benchmark']>{
    // Adjusted closes incorporate dividends/splits. Do not substitute unadjusted prices.
    if(snapshot.currency!=='USD'||!snapshot.coverage.from||!snapshot.coverage.to)return undefined;
    const first=[snapshot.coverage.from,...snapshot.reportPeriods.map(p=>p.from)].sort()[0];
    const from=Date.parse(first)-7*86400000,to=Date.parse(snapshot.coverage.to)+2*86400000;
    const params=new URLSearchParams({interval:'1d',period1:String(Math.floor(from/1000)),period2:String(Math.floor(to/1000)),includeAdjustedClose:'true'});
    try{
        const res=await fetchYahooFinance('https://query1.finance.yahoo.com/v8/finance/chart/'+ticker+'?'+params,{headers:{'User-Agent':'Mozilla/5.0'},next:{revalidate:86400},signal:AbortSignal.timeout(5000)});
        if(!res.ok)return undefined;const json=await res.json() as BenchmarkResponse;const r=json.chart?.result?.[0];
        const values=r?.indicators?.adjclose?.[0]?.adjclose;
        if(!r?.timestamp||!values||r.meta?.currency!=='USD'||values.length!==r.timestamp.length)return undefined;
        const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
        const result=r.timestamp.flatMap((t,i)=>{const value=values[i];return Number.isFinite(t)&&typeof value==='number'&&Number.isFinite(value)&&value>0?[{date:formatter.format(t*1000),adjustedClose:value}]:[];});
        return result.length>1?result:undefined;
    }catch{return undefined;}
}
