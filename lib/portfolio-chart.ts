import type { FlexTrade } from '@/lib/ibkr-flex-core';
import { chartWeekStart, type ChartBar, type ChartInterval, type ChartTime } from '@/lib/chart-bars';
export type PortfolioMarker={time:string;side:'BUY'|'SELL';qty:number;price:number|null;count:number};
export function portfolioMarkers(bars:ChartBar<ChartTime>[],trades:FlexTrade[],symbol:string,currency:string|undefined,interval:ChartInterval,weekStart:0|1=1):PortfolioMarker[]{
    if(!currency||!['1d','1w','1M','1y'].includes(interval))return [];
    const times=new Set(bars.map(b=>b.time));
    const result=new Map<string,PortfolioMarker>();
    for(const t of trades){
        if(t.appSymbol!==symbol||t.currency!==currency||!(t.asset==='STK'||t.asset==='ETF'))continue;
        const time=interval==='1w'?chartWeekStart(t.date,weekStart):interval==='1M'?t.date.slice(0,7)+'-01':interval==='1y'?t.date.slice(0,4)+'-01-01':t.date;
        if(!times.has(time))continue;
        const k=time+':'+t.side,old=result.get(k);
        result.set(k,{time,side:t.side,qty:(old?.qty??0)+t.quantity,count:(old?.count??0)+1,price:old?null:t.price});
    }
    return [...result.values()].sort((a,b)=>a.time.localeCompare(b.time));
}
