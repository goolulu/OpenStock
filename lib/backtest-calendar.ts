// US regular-session dates only. Full-day NYSE holidays; early closes remain sessions.
// Unknown exceptional closures fail data coverage rather than silently inventing a market holiday.
import {addDays} from './backtest';
const fmt=(y:number,m:number,d:number)=>new Date(Date.UTC(y,m-1,d)).toISOString().slice(0,10);
const weekday=(d:string)=>new Date(d+'T00:00:00Z').getUTCDay();
const nth=(y:number,m:number,w:number,n:number)=>{const first=fmt(y,m,1);return addDays(first,(w-weekday(first)+7)%7+7*(n-1));};
const last=(y:number,m:number,w:number)=>{const d=fmt(y,m+1,0);return addDays(d,-((weekday(d)-w+7)%7));};
const observe=(d:string)=>weekday(d)===6?addDays(d,-1):weekday(d)===0?addDays(d,1):d;
function easter(y:number){const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),month=Math.floor((h+l-7*m+114)/31),day=(h+l-7*m+114)%31+1;return fmt(y,month,day);}
const cache=new Map<number,Set<string>>();
function holidays(y:number){let set=cache.get(y);if(set)return set;const newYear=fmt(y,1,1);set=new Set([weekday(newYear)===0?addDays(newYear,1):newYear,nth(y,1,1,3),nth(y,2,1,3),addDays(easter(y),-2),last(y,5,1),observe(fmt(y,7,4)),nth(y,9,1,1),nth(y,11,4,4),observe(fmt(y,12,25)),...(y>=2022?[observe(fmt(y,6,19))]:[]),...(y===2025?['2025-01-09']:[]),...(y===2018?['2018-12-05']:[])]);cache.set(y,set);return set;}
export function expectedSession(d:string){const w=weekday(d);return w>0&&w<6&&!holidays(Number(d.slice(0,4))).has(d);}
export function expectedSessions(start:string,end:string){const dates:string[]=[];for(let d=start;d<=end;d=addDays(d,1)){if(expectedSession(d))dates.push(d);if(dates.length>3000)throw Error('range_too_long');}return dates;}
