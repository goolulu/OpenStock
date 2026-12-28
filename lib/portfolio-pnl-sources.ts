import type { FlexAttribution, FlexDailyResult, FlexPeriod } from './ibkr-flex-core';
export type PnlSources={pnl:number|null;rows:FlexAttribution[];cash:{label:string;amount:number}[];unexplained:number|null;knownDays:number;attributedDays:number;cashDays:number;periodCash:boolean;totalDays:number;period:{from:string;to:string}|null;basis:'daily'|'period'};
const residualLabel='Unallocated / FX / fees';
const round=(n:number)=>Math.round(n*100)/100;
const aggregate=(rows:FlexAttribution[])=>{
    const map=new Map<string,FlexAttribution>();
    for(const r of rows){
        // The existing synthetic reconciliation row is not evidence of a specific P&L source.
        if(r.kind==='other'&&r.symbol===residualLabel)continue;
        const key=JSON.stringify([r.kind,r.symbol]),old=map.get(key);
        map.set(key,{symbol:r.symbol,kind:r.kind,amount:(old?.amount??0)+r.amount});
    }
    return [...map.values()].map(r=>({...r,amount:round(r.amount)})).sort((a,b)=>Math.abs(b.amount)-Math.abs(a.amount));
};
export function pnlSources(days:FlexDailyResult[],period?:FlexPeriod):PnlSources{
    const known=days.filter(d=>d.pnl!==null);
    const rows=aggregate(period?.attribution?.length?period.attribution:known.flatMap(d=>d.attribution));
    const hasPeriod=!!period?.attribution?.length;
    const pnl=hasPeriod?(period!.nav!==null&&period!.startingNav!==null&&period!.externalFlow!==null?round(period!.nav-period!.startingNav-period!.externalFlow):null):known.length?round(known.reduce((n,d)=>n+d.pnl!,0)):null;
    const cash=new Map<string,number>();
    // Separately reported NAV components may overlap broker MTM, never add to securities or subtract again.
    for(const d of (hasPeriod&&period?.cashBreakdown?.length?[{cashBreakdown:period.cashBreakdown}]:days))for(const c of d.cashBreakdown??[])cash.set(c.label,(cash.get(c.label)??0)+c.amount);
    return {pnl,rows,cash:[...cash.entries()].map(([label,amount])=>({label,amount:round(amount)})),unexplained:pnl===null?null:round(pnl-rows.reduce((sum,r)=>sum+r.amount,0)),knownDays:known.length,attributedDays:known.filter(d=>aggregate(d.attribution).length>0).length,cashDays:days.filter(d=>!!d.cashBreakdown?.length).length,periodCash:!!(hasPeriod&&period?.cashBreakdown?.length),totalDays:days.length,period:hasPeriod?{from:period!.from,to:period!.to}:null,basis:hasPeriod?'period':'daily'};
}
// Only accept a report confined to the selected month, spanning the imported month dates.
// A longer report is never apportioned; a shorter month-to-date report may not silently omit later dates.
export function matchingMonthPeriod(month:string,days:FlexDailyResult[],periods:FlexPeriod[]){
    if(!days.length)return undefined;
    const first=days[0].date,last=days.at(-1)!.date;
    return periods.find(p=>p.from.startsWith(month)&&p.to.startsWith(month)&&p.from<=first&&p.to>=last&&p.nav!==null&&p.startingNav!==null&&p.externalFlow!==null&&!!p.attribution?.length);
}
