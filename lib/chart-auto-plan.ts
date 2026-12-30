import {z} from 'zod';
import {addDays,nyDate,symbolSchema} from '@/lib/backtest';
import {expectedSession} from '@/lib/backtest-calendar';

export const autoSource=z.enum(['holdings','watchlist','explicit']);
// Canonicalize US share classes (BRK.B -> BRK-B) consistently with Yahoo/backtest.
export const autoSymbol=(raw:unknown):string|null=>{
    if(typeof raw!=='string')return null;
    const parsed=symbolSchema.safeParse(raw.trim().toUpperCase().replace(/\.([ABC])$/,'-$1'));
    return parsed.success?parsed.data:null;
};
export const autoPlanInput=z.strictObject({
    enabled:z.boolean(),sources:z.array(autoSource).max(3),symbols:z.array(z.string().max(24)).max(500),revision:z.number().int().nonnegative(),
}).superRefine((v,c)=>{
    if(v.enabled&&!v.sources.length)c.addIssue({code:'custom',message:'select_source'});
    if(v.enabled&&v.sources.includes('explicit')&&!v.symbols.length)c.addIssue({code:'custom',message:'enter_symbols'});
    if(v.symbols.some(s=>!autoSymbol(s)))c.addIssue({code:'custom',message:'invalid_symbol'});
}).transform(v=>({...v,sources:[...new Set(v.sources)],symbols:[...new Set(v.symbols.map(s=>autoSymbol(s)!))]}));
export type AutoPlanInput=z.infer<typeof autoPlanInput>;
export type AutoPlan=AutoPlanInput&{updatedAt:string|null;enabledAt:string|null};
export type AutoBatch={session:string;revision:number;createdAt:string;symbols:string[];warnings:string[];holdingsDate?:string;seededAt?:string;closedAt?:string};
export type AutoStatus='waiting'|'dispatching'|'submitted'|'running'|'succeeded'|'failed'|'skipped';
export type AutoRun={id:string;session:string;symbol:string;status:AutoStatus;createdAt:string;updatedAt:string;attempts:number;nextAttemptAt?:string;lastError?:string;jobId?:string;finishedAt?:string};
export type AutoList={enabled:boolean;plan:AutoPlan;batches:AutoBatch[];runs:AutoRun[];nextCursor:string|null};
export const emptyAutoPlan:AutoPlan={enabled:false,sources:['watchlist'],symbols:[],revision:0,updatedAt:null,enabledAt:null};
const minuteNY=(d:Date)=>{const p=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'numeric',hourCycle:'h23'}).formatToParts(d);return Number(p.find(x=>x.type==='hour')?.value)*60+Number(p.find(x=>x.type==='minute')?.value);};
export function dispatchSession(now:Date):string|null{
    const date=nyDate(now),minute=minuteNY(now);
    if(minute>=18*60&&expectedSession(date))return date;
    const yesterday=addDays(date,-1);
    return minute<9*60+25&&expectedSession(yesterday)?yesterday:null;
}
export function previousSession(date:string){let last=addDays(date,-1);while(!expectedSession(last))last=addDays(last,-1);return last;}
// The regular-market timestamp should reflect at least the last trading minute.
// Half-day rules for NYSE: Friday after Thanksgiving, Christmas Eve, July 3 when open.
export function closingPrint(now:Date,session:string):boolean{
    if(nyDate(now)!==session)return false;
    const thanksgivingFriday=session.slice(5,7)==='11'&&new Date(session+'T12:00:00Z').getUTCDay()===5&&Number(session.slice(8))>=23&&Number(session.slice(8))<=29;
    const short=thanksgivingFriday||session.endsWith('-12-24')||session.endsWith('-07-03');
    return minuteNY(now)>=(short?13:16)*60-1;
}
