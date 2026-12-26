import type { FlexDailyResult, FlexPosition, PortfolioSnapshot } from '@/lib/ibkr-flex-core';

export type PortfolioPeriod='1M'|'3M'|'YTD'|'1Y'|'ALL';
export const periods:PortfolioPeriod[]=['1M','3M','YTD','1Y','ALL'];
export const addDays=(d:string,days:number)=>new Date(Date.parse(d)+days*86400000).toISOString().slice(0,10);
export function periodDays(days:FlexDailyResult[],period:PortfolioPeriod){
    const end=days.at(-1)?.date;if(!end||period==='ALL')return days;
    const y=end.slice(0,4);
    const start=period==='YTD'?y+'-01-01':addDays(end,-(period==='1M'?30:period==='3M'?90:365));
    return days.filter(d=>d.date>=start);
}
/** Browse the full imported history using the selected preset's latest window size.
 * Offset counts report dates back from the latest; clamping prevents blank space.
 */
export function portfolioTimeWindow(days:FlexDailyResult[],period:PortfolioPeriod,offset=0){
    const size=periodDays(days,period).length;
    const maxOffset=Math.max(0,days.length-size);
    const back=Math.max(0,Math.min(maxOffset,Math.round(offset)));
    const end=days.length-back;
    return {days:days.slice(end-size,end),offset:back,maxOffset};
}
export function dailyTotals(days:FlexDailyResult[]){
    const known=days.filter(d=>d.pnl!==null);
    const complete=days.length>0&&known.length===days.length;
    const pnl=known.length?known.reduce((s,d)=>s+d.pnl!,0):null;
    const flows=days.length&&days.every(d=>d.externalFlow!==null)?days.reduce((s,d)=>s+d.externalFlow!,0):null;
    // Do not chain known days across an unknown day. If NAV does not join, coverage is incomplete.
    let factor=1,valid=days.length>0,previous:FlexDailyResult|undefined;
    const series=days.map(d=>{
        if(d.dailyReturn===null||d.dailyReturn<=-1||(previous&&previous.nav!==null&&d.startingNav!==null&&Math.abs(previous.nav-d.startingNav)>0.02))valid=false;
        if(valid)factor*=1+d.dailyReturn!;
        previous=d;return {date:d.date,value:valid?(factor-1)*100:null};
    });
    return {pnl,flows,complete,twr:valid?(factor-1)*100:null,series,knownCount:known.length,
        winning:known.filter(d=>d.pnl!>0).length,losing:known.filter(d=>d.pnl!<0).length,
        best:known.filter(d=>d.pnl!>0).sort((a,b)=>b.pnl!-a.pnl!)[0],
        worst:known.filter(d=>d.pnl!<0).sort((a,b)=>a.pnl!-b.pnl!)[0]};
}
export function benchmarkSeries(days:FlexDailyResult[], benchmark:PortfolioSnapshot['benchmark'],startDate?:string){
    if(!days.length||!benchmark?.length)return [];
    const sorted=[...benchmark].sort((a,b)=>a.date.localeCompare(b.date));
    const start=startDate??days[0].date;const base=sorted.filter(b=>b.date<start).at(-1);
    if(!base||Date.parse(start)-Date.parse(base.date)>7*86400000)return [];
    return days.map(d=>{const b=sorted.filter(v=>v.date<=d.date).at(-1);return {date:d.date,value:b&&Date.parse(d.date)-Date.parse(b.date)<=7*86400000?(b.adjustedClose/base.adjustedClose-1)*100:null};});
}
export function calendarWeeks(month:string){
    const first=new Date(month+'-01T00:00:00Z');const start=addDays(first.toISOString().slice(0,10),-((first.getUTCDay()+6)%7));
    const next=new Date(first);next.setUTCMonth(next.getUTCMonth()+1);
    const last=addDays(next.toISOString().slice(0,10),-1);const end=addDays(last,(7-new Date(last+'T00:00:00Z').getUTCDay())%7);
    const result:string[][]=[];
    for(let d=start;d<=end;d=addDays(d,7))result.push(Array.from({length:7},(_,i)=>addDays(d,i)));
    return result;
}
export function shiftMonth(month:string,delta:number){const date=new Date(month+'-01T00:00:00Z');date.setUTCMonth(date.getUTCMonth()+delta);return date.toISOString().slice(0,7);}

/** Combine exact IBKR statement ranges only when they form a contiguous, NAV-reconciled chain.
 * Do not overlap daily and period queries; prefer longest exact period and then fill gaps from
 * smaller reports. Missing or ambiguous periods stay unavailable.
 */
export function brokerPeriodSummary(data:Pick<PortfolioSnapshot,'reportPeriods'>,days:FlexDailyResult[],allowEarlierStart=false){
    if(!days.length)return null;
    const last=days.at(-1)!.date;
    const valid=data.reportPeriods.filter(p=>p.to<=last&&p.startingNav!==null&&p.nav!==null);
    const first=allowEarlierStart?valid.filter(p=>p.from<=days[0].date).sort((a,b)=>a.from.localeCompare(b.from))[0]?.from??days[0].date:days[0].date;
    const period=valid.filter(p=>p.from>=first);
    const selected:typeof period=[];
    let cursor=first;
    while(cursor<=last){
        const row=period.filter(p=>p.from===cursor).sort((a,b)=>b.to.localeCompare(a.to))[0];
        if(!row)return null;
        if(selected.length&&Math.abs(selected.at(-1)!.nav!-row.startingNav!)>0.02)return null;
        selected.push(row);
        if(row.to===last)break;
        const nextPeriod=period.filter(p=>p.from>row.to).sort((a,b)=>a.from.localeCompare(b.from))[0];
        if(nextPeriod&&Date.parse(nextPeriod.from)-Date.parse(row.to)<=4*86400000){cursor=nextPeriod.from;continue;}
        return null;
    }
    if(selected.at(-1)?.to!==last)return null;
    const flows=selected.every(p=>p.externalFlow!==null)?selected.reduce((s,p)=>s+p.externalFlow!,0):null;
    const pnl=flows===null?null:selected.at(-1)!.nav!-selected[0].startingNav!-flows;
    const twr=selected.every(p=>p.twr!==null)?(selected.reduce((f,p)=>f*(1+p.twr!),1)-1)*100:null;
    return {pnl,flows,twr,from:selected[0].from,to:selected.at(-1)!.to};
}

/** Cumulative unrealized return on the absolute open cost basis, not on margin.
 * IBKR reports market value and FIFO unrealized P&L in the same currency, so
 * their difference is the signed remaining cost basis. This also handles
 * short positions, option multipliers and bond price conventions without
 * relying on the rounded displayed average price.
 */
export function positionUnrealizedReturn(position: Pick<FlexPosition,'valueBase'|'unrealizedBase'|'value'|'unrealized'>):number|null {
    const {valueBase,unrealizedBase,value,unrealized}=position;
    const [market,pnl]=valueBase!==null&&unrealizedBase!==null?[valueBase,unrealizedBase]:[value,unrealized];
    if(market===null||pnl===null||!Number.isFinite(market)||!Number.isFinite(pnl))return null;
    const cost=Math.abs(market-pnl);
    if(cost===0||!Number.isFinite(cost))return null;
    const rate=100*pnl/cost;
    return Number.isFinite(rate)?rate:null;
}
