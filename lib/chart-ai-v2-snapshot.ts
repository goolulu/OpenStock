import {checkedSnapshot,type ChartAiSelection} from './chart-ai';
import {type ChartBar} from './chart-bars';
import type {ChartCorporateAction} from './chart-corporate-actions';
import {expectedSessions} from './backtest-calendar';
import {addDays,lastCompletedDay,symbolSchema} from './backtest';
import type {MarketSnapshotV2} from './chart-pattern-v2';
type Series={source:string;currency:string|null;bars:ChartBar[];corporateActions?:ChartCorporateAction[];calendarId?:'US_REGULAR'};
export function jointV2Snapshots(symbol:string,daily:Series,weekly:Series,now:Date,completedAsOf?:string){
 // For live analysis, use a conservative completed previous NY date. Historical
 // and scheduled callers supply the exact already-completed session. Unknown
 // exchange calendars are allowed to render but not to confirm new patterns.
 const us=daily.currency==='USD'&&symbolSchema.safeParse(symbol).success&&daily.calendarId==='US_REGULAR';
 const cutoff=completedAsOf??lastCompletedDay(now);
 const candidateDaily=us?daily.bars.filter(b=>b.time<=cutoff):[];
 const last=candidateDaily.at(-1)?.time,dates=last?expectedSessions(candidateDaily[0].time,cutoff):[];
 const available=new Set(candidateDaily.map(b=>b.time));let i=dates.length-1;
 while(i>=0&&available.has(dates[i]))i--;
 const suffix=dates.slice(i+1),start=suffix[0];
 const closedDaily=daily.corporateActions!==undefined&&suffix.length>=20?candidateDaily.filter(b=>b.time>=start&&suffix.includes(b.time)):[];
 const dayEnd=closedDaily.at(-1)?.time??null;
 const safeDaily=dayEnd?{...daily,bars:daily.bars.filter(b=>b.time>=start&&(b.time>cutoff||suffix.includes(b.time)))}:daily;
 const knownSessions:Record<string,string>={};for(const w of weekly.bars){
  if(!us||!dayEnd)continue;const end=addDays(w.time,6),sessions=expectedSessions(w.time,end);
  if(sessions.length&&sessions.at(-1)!<=dayEnd&&sessions.every(d=>closedDaily.some(x=>x.time===d)))knownSessions[w.time]=sessions.at(-1)!;
 }
 const weekEnd=Object.keys(knownSessions).length>=20?Object.keys(knownSessions).sort().at(-1)??null:null;
 const safeWeekly={...weekly,bars:weekly.bars.filter(w=>!weekEnd||w.time>weekEnd||!!knownSessions[w.time])};
 const base={schemaVersion:2 as const,asOf:completedAsOf??cutoff,priceBasis:daily.source==='Yahoo Finance'?'Yahoo provider OHLC as delivered; split adjustment not independently verified; not dividend total-return; historical revisions possible':'provider-ohlcv-as-delivered; corporate-action adjustment unverified',calendarId:us?'US_REGULAR':'unknown',corporateActions:daily.corporateActions?.filter(e=>e.date<=(completedAsOf??cutoff))??[],corporateActionsAvailable:daily.corporateActions!==undefined};
 const make=(timeframe:ChartAiSelection['timeframe'],data:Series,closedThrough:string|null,known?:Record<string,string>)=>checkedSnapshot({symbol,timeframe},data.source,data.currency,data.bars,now,{...base,closedThrough,...(known?{knownSessions:known}:{})});
 return {daily:make('1d',safeDaily,dayEnd),weekly:make('1w',safeWeekly,weekEnd,knownSessions)};
}
