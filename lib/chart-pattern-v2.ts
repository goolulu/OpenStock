import {z} from 'zod';
import type {ChartBar} from './chart-bars';
import type {ChartDrawing} from './chart-patterns';
import type {ChartCorporateAction} from './chart-corporate-actions';
import type {ChartAiSnapshot} from './chart-ai';

export const DETECTOR_VERSION='geometry-v2.2';
export const PARAMS_VERSION='pivot2-atr14-v2.2';
export const EVALUATOR_VERSION='close-touch-v2.2';
export const PATTERN_TYPES=['uptrend','downtrend','ascending_channel','descending_channel','bullish_structure_shift','bearish_structure_shift','range','ascending_triangle','descending_triangle','symmetric_triangle','bull_flag','bear_flag','double_top','double_bottom','head_shoulders','inverse_head_shoulders','volume_breakout','breakout_retest','false_breakout','rising_wedge','falling_wedge','gap_up','gap_down'] as const;
export type PatternType=typeof PATTERN_TYPES[number];
export type Category='trend'|'consolidation'|'reversal'|'volume';
export type Direction='bullish'|'bearish'|'neutral';
export type Status='forming'|'confirmed'|'invalidated'|'ambiguous'|'expired';
export const categoryOf=(t:PatternType):Category=>t==='rising_wedge'||t==='falling_wedge'?'consolidation':PATTERN_TYPES.slice(0,6).includes(t)?'trend':PATTERN_TYPES.slice(6,12).includes(t)?'consolidation':PATTERN_TYPES.slice(12,16).includes(t)?'reversal':'volume';
export const DETECTOR_REGISTRY=PATTERN_TYPES.map(type=>({type,category:categoryOf(type),detectorVersion:DETECTOR_VERSION,paramsHash:PARAMS_VERSION,validatorId:'geometry-'+type,lifecycle:['forming','confirmed','invalidated','ambiguous','expired'] as const}));
export const PATTERN_COLORS:Record<Category,string>={trend:'#54b9a4',consolidation:'#d9ad63',reversal:'#b595f2',volume:'#6aa8ec'};
export type Pivot={index:number;time:string;knownAt:string;price:number;kind:'high'|'low'};
export type Anchor=Omit<Pivot,'index'>;
export type Condition={op:'close_above'|'close_below'|'touch_above'|'touch_below';price:number;confirmBars:number;minimumVolumeRatio:number|null};
export type StateEvent={status:Status|'detected';knownAt:string;evaluatorVersion:string;reason:string;breakoutDirection?:'bullish'|'bearish'};
export type PatternCandidate={candidateKey:string;detectorKey:string;type:PatternType;category:Category;subtype:PatternType;direction:Direction;breakoutDirection?:'bullish'|'bearish';anchorTolerance?:number;gapEvidence?:{sizePct:number;atrMultiple:number};startTime:string;endTime:string;knownAt:string;anchors:Anchor[];drawings:ChartDrawing[];trigger:Condition;invalidation:Condition;status:Status;events:StateEvent[];evidence:string[];counterEvidence:string[];volumeAssessment:'confirmed'|'weak'|'unavailable';origin:'detector'|'agent_discovery';aliases:string[]};
export type PatternReport=PatternCandidate&{id:string;label:string;note:string;rank:number;source:'agent_selected'|'agent_discovery';evidenceGrade:'verified'};
export type Hypothesis={label:string;note:string;type:string;reason:string;anchorTimes?:string[]};
export type IndicatorSet={SMA20:number|null;SMA50:number|null;EMA20:number|null;EMA50:number|null;EMA200:number|null;ATR14:number|null;RSI14:number|null;MACD:{line:number;signal:number;histogram:number}|null;volumeMA20:number|null;volumeRatio:number|null};
export type BenchmarkContext={trend:'above_both'|'below_both'|'mixed'|null;priceVsEMA50:number|null;priceVsEMA200:number|null;volatility20:number|null;volatilityPercentile:number|null;priceReturn20:number|null;priceReturn60:number|null;dataHash:string|null};
export type MarketContext={asOf:string;version:string;benchmarkTrend:{SPY:BenchmarkContext|null;QQQ:BenchmarkContext|null};volatilityRegime:'low'|'normal'|'high'|null;relativeStrength:{vsSPY20:number|null;vsSPY60:number|null};monthly:{lastCompletedMonth:string;trend:'above_ema12'|'below_ema12'|'flat'|null;return3m:number|null;months:number}|null;divergence:{timeframe:'1d'|'1w';indicator:'RSI14'|'MACD';direction:'bullish'|'bearish';knownAt:string;anchors:string[];priceChangePct:number;indicatorValues:[number,number]}[];unavailableReasons:string[]};
export type ScanLedger={schemaVersion:2;owner?:string;symbol?:string;timeframe?:'1d'|'1w';cohort?:string;source?:string;currency?:string|null;paramsHash?:string;offeredIds?:string[];promptBytes?:number;detectorVersion:string;paramsVersion:string;evaluatorVersion:string;scanRunId:string;priceBasis:string;calendarId:string;asOf:string|null;marketContext:MarketContext|null;contextEvidence?:{SPY?:{retrievedAt:string;closes:{date:string;close:number}[]};QQQ?:{retrievedAt:string;closes:{date:string;close:number}[]}};observedAt?:string;rawCount:number;uniqueCount:number;deduplicatedCount:number;rejectedCount:number;rejectionReasons:Record<string,number>;dedupGroups?:{canonicalKey:string;otherKey:string;otherAnchorPrices?:number[];reason:string}[];excludedCandidates?:{detectorKey:string;type:PatternType;reason:string}[];unselectedReasons?:Record<string,number>;candidates:PatternCandidate[];selectedIds:string[];unselectedIds:string[];agentDiscoveries:PatternCandidate[];carried?:PatternCandidate[];hypotheses:Hypothesis[];indicators:IndicatorSet;windowCount:number;warmupCount:number;closedThrough:string|null;dataSnapshotHash?:string;modelVersion?:string;promptVersion?:string};
export type MarketSnapshotV2={schemaVersion:2;closedThrough:string|null;asOf:string;calendarId:string;priceBasis:string;observedCount:number;warmupBars:ChartBar<string>[];knownSessions?:Record<string,string>;corporateActions?:ChartCorporateAction[];corporateActionsAvailable?:boolean;};
const avg=(a:number[])=>a.reduce((s,x)=>s+x,0)/a.length;
const sma=(a:number[],n:number)=>a.length>=n?avg(a.slice(-n)):null;
function emaSeries(a:number[],n:number){if(a.length<n)return [];let e=avg(a.slice(0,n)),out=[e];for(let i=n;i<a.length;i++){e=e+(a[i]-e)*2/(n+1);out.push(e);}return out;}
function atr(b:readonly ChartBar[],n=14){if(b.length<n+1)return null;const tr=b.slice(1).map((x,i)=>Math.max(x.high-x.low,Math.abs(x.high-b[i].close),Math.abs(x.low-b[i].close)));let a=avg(tr.slice(0,n));for(let i=n;i<tr.length;i++)a=(a*(n-1)+tr[i])/n;return a;}
function rsi(a:number[],n=14){if(a.length<=n)return null;let g=0,l=0;for(let i=1;i<=n;i++){const d=a[i]-a[i-1];g+=Math.max(0,d);l+=Math.max(0,-d);}g/=n;l/=n;for(let i=n+1;i<a.length;i++){const d=a[i]-a[i-1];g=(g*(n-1)+Math.max(0,d))/n;l=(l*(n-1)+Math.max(0,-d))/n;}return l===0?(g===0?50:100):100-100/(1+g/l);}
function volumeRatioAt(b:readonly ChartBar[],i:number){if(i<20||b[i].volume===undefined)return null;const v=b.slice(i-20,i).map(x=>x.volume);if(v.some(x=>x===undefined))return null;const mean=avg(v as number[]);return mean>0?b[i].volume!/mean:null;}
export function indicators(b:readonly ChartBar[]):IndicatorSet{const c=b.map(x=>x.close),fast=emaSeries(c,12),slow=emaSeries(c,26),line=slow.map((x,i)=>fast[i+14]-x),signal=emaSeries(line,9).at(-1),m=line.at(-1),v=b.slice(-21,-1).map(x=>x.volume);return {SMA20:sma(c,20),SMA50:sma(c,50),EMA20:emaSeries(c,20).at(-1)??null,EMA50:emaSeries(c,50).at(-1)??null,EMA200:emaSeries(c,200).at(-1)??null,ATR14:atr(b),RSI14:rsi(c),MACD:m!==undefined&&signal!==undefined?{line:m,signal,histogram:m-signal}:null,volumeMA20:v.length===20&&v.every(x=>x!==undefined)?avg(v as number[]):null,volumeRatio:volumeRatioAt(b,b.length-1)};}
export function causalPivots(b:readonly ChartBar[],right=2):Pivot[]{const out:Pivot[]=[];for(let i=right;i<b.length-right;i++){const neighbors=b.slice(i-right,i+right+1).filter((_,j)=>j!==right);const x=b[i];const high=neighbors.every(v=>x.high>v.high),low=neighbors.every(v=>x.low<v.low);if(high===low)continue;out.push({index:i,time:x.time,knownAt:b[i+right].time,price:high?x.high:x.low,kind:high?'high':'low'});}return out;}
const a=(p:Pivot):Anchor=>({time:p.time,knownAt:p.knownAt,price:p.price,kind:p.kind});
const cond=(direction:'bullish'|'bearish',price:number,volume:number|null=null):Condition=>({op:direction==='bullish'?'close_above':'close_below',price,confirmBars:1,minimumVolumeRatio:volume});
const inverse=(direction:'bullish'|'bearish')=>direction==='bullish'?'bearish':'bullish';
const line=(x:Pivot,y:Pivot):ChartDrawing=>({type:'trend_line',start:{time:x.time,price:x.price},end:{time:y.time,price:y.price}});
const zone=(startTime:string,endTime:string,low:number,high:number):ChartDrawing=>({type:'price_zone',startTime,endTime,low,high});
function matches(c:Condition,b:readonly ChartBar[],i:number){if(i-c.confirmBars+1<0)return false;for(let j=i-c.confirmBars+1;j<=i;j++){const x=b[j];if(!(c.op==='close_above'?x.close>c.price:c.op==='close_below'?x.close<c.price:c.op==='touch_above'?x.high>=c.price:x.low<=c.price))return false;if(c.minimumVolumeRatio!==null&&(volumeRatioAt(b,j)??-1)<c.minimumVolumeRatio)return false;}return true;}
export function evaluateCandidate(c:Pick<PatternCandidate,'knownAt'|'trigger'|'invalidation'|'events'|'category'>&Partial<Pick<PatternCandidate,'direction'|'breakoutDirection'>>,b:readonly ChartBar[],evaluatedThrough?:string):{status:Status;events:StateEvent[];breakoutDirection?:'bullish'|'bearish'}{
 const last=c.events.at(-1);let status:Status=last?.status==='detected'||!last?'forming':last.status;
 const events=c.events.length?c.events.slice():[{status:'detected' as const,knownAt:c.knownAt,evaluatorVersion:EVALUATOR_VERSION,reason:'confirmed causal anchors'}];
 let breakoutDirection=c.breakoutDirection??events.find(e=>e.status==='confirmed')?.breakoutDirection;
 const neutral=c.direction==='neutral';
 const finish=()=>({status,events,...(breakoutDirection?{breakoutDirection}:{})});
 if(['invalidated','ambiguous','expired'].includes(status))return finish();
 const transition=(next:Status,time:string,reason:string)=>{if(next!==status){status=next;events.push({status:next,knownAt:time,evaluatorVersion:EVALUATOR_VERSION,reason,...(breakoutDirection?{breakoutDirection}:{})});}};
 // If the last known state predates the retained observation window, the intervening
 // turns cannot be reconstructed. Terminal ambiguous, rather than an immortal candidate.
 const from=last?.knownAt??c.knownAt;
 if(b.length&&from<b[0].time){transition('ambiguous',b[0].time,'prior state outside retained closed-bar window');return finish();}
 for(let i=0;i<b.length;i++){const x=b[i];if(x.time<c.knownAt||evaluatedThrough&&x.time<=evaluatedThrough||last&&x.time<=last.knownAt&&last.status!=='detected')continue;
  const stateAt=events.at(-1)?.knownAt??c.knownAt,idx=b.findIndex(q=>q.time>=stateAt);
  if(idx>=0&&i-idx>=60){transition('expired',x.time,'60 completed bars following last state event');break;}
  const up=matches(c.trigger,b,i),down=matches(c.invalidation,b,i);
  if(neutral){
   if(status==='forming'){if(up&&down)transition('ambiguous',x.time,'both breakout predicates matched');else if(up||down){breakoutDirection=up?'bullish':'bearish';transition('confirmed',x.time,'closed-bar directional breakout');}}
   else if(status==='confirmed'&&((breakoutDirection==='bullish'&&x.close<c.trigger.price)||(breakoutDirection==='bearish'&&x.close>c.invalidation.price)))transition('invalidated',x.time,'closed back through breakout boundary');
  }else if(down&&(c.invalidation.op==='touch_above'||c.invalidation.op==='touch_below'))transition('invalidated',x.time,'full gap fill touched frozen boundary');else if(up&&down)transition('ambiguous',x.time,'both closed-bar predicates matched');else if(down)transition('invalidated',x.time,'closed-bar invalidation matched');else if(up)transition('confirmed',x.time,'closed-bar trigger matched');
  if(['invalidated','ambiguous','expired'].includes(status))break;
 }return finish();
}
export const effectiveDirection=(c:Pick<PatternCandidate,'direction'|'breakoutDirection'>):Direction=>c.direction==='neutral'?c.breakoutDirection??'neutral':c.direction;
type Shape={gapEvidence?:{sizePct:number;atrMultiple:number};type:PatternType;direction:Direction;anchors:Pivot[];trigger:Condition;invalidation:Condition;drawings:ChartDrawing[];evidence:string[];knownAt?:string;eventStatus?:Status};
function shape(type:PatternType,direction:Direction,p:Pivot[],trigger:Condition,invalidation:Condition,drawings:ChartDrawing[],evidence:string[],knownAt?:string,eventStatus?:Status):Shape{return {type,direction,anchors:p,trigger,invalidation,drawings,evidence,knownAt,eventStatus};}
const slope=(x:Pivot,y:Pivot)=>(y.price-x.price)/(y.index-x.index);
function geomFromPivots(p:Pivot[],b:readonly ChartBar[],typeHint?:PatternType):Shape[]{
 if(p.length<3)return [];const s:Shape[]=[];const knownIndex=b.findIndex(x=>x.time===p.map(x=>x.knownAt).sort().at(-1));if(knownIndex<0)return [];
 const av=atr(b.slice(0,knownIndex+1));if(!av||av<=0)return [];const tol=av*.6,minGap=av*.75;const h=p.filter(x=>x.kind==='high'),l=p.filter(x=>x.kind==='low'),first=p[0],last=p.at(-1)!;if(last.index-first.index>100||last.index-first.index<4)return [];
 const emit=(v:Shape)=>{if(!typeHint||v.type===typeHint)s.push(v);};
 const add=(type:PatternType,dir:Direction,tr:number,inv:number,draw:ChartDrawing[],why:string[])=>{const d=dir==='neutral'?'bullish':dir;emit(shape(type,dir,p,cond(d,tr),cond(inverse(d),inv),draw,why));};
 const rangeHigh=Math.max(...p.map(x=>x.price)),rangeLow=Math.min(...p.map(x=>x.price));
 if(h.length===2&&l.length===2&&p.length===4){
  const dh=h[1].price-h[0].price,dl=l[1].price-l[0].price,sh=slope(h[0],h[1]),sl=slope(l[0],l[1]);
  const drawn=[line(h[0],h[1]),line(l[0],l[1])];const span=last.index-first.index,wide=rangeHigh-rangeLow;
  const alternating=p.every((v,i)=>i===0||v.kind!==p[i-1].kind);
  const overlapStart=Math.max(h[0].index,l[0].index),overlapEnd=Math.min(h[1].index,l[1].index);
  const within=overlapEnd>overlapStart&&b.slice(overlapStart,overlapEnd+1).every((v,j)=>{const idx=j+overlapStart,upper=h[0].price+sh*(idx-h[0].index),lower=l[0].price+sl*(idx-l[0].index);return upper>lower&&v.high<=upper+av&&v.low>=lower-av;});
  if(alternating&&within&&wide>=2*av){
   if(dh>minGap&&dl>minGap){add('uptrend','bullish',h[1].price,l[1].price,drawn,['Two consecutive higher swing highs and higher lows']);if(Math.abs(sh-sl)*span<=av)add('ascending_channel','bullish',h[1].price,l[1].price,drawn,['Parallel rising swing boundaries']);}
   if(dh< -minGap&&dl< -minGap){add('downtrend','bearish',l[1].price,h[1].price,drawn,['Two consecutive lower swing highs and lower lows']);if(Math.abs(sh-sl)*span<=av)add('descending_channel','bearish',l[1].price,h[1].price,drawn,['Parallel falling swing boundaries']);}
   if(Math.abs(dh)<=tol&&Math.abs(dl)<=tol)add('range','neutral',rangeHigh,rangeLow,[zone(first.time,last.time,rangeLow,rangeHigh)],['Two repeated upper and lower pivots within ATR tolerance']);
   const right=last.index,upper=h[0].price+sh*(right-h[0].index),lower=l[0].price+sl*(right-l[0].index);
   const start=Math.max(h[0].index,l[0].index),width0=h[0].price+sh*(start-h[0].index)-l[0].price-sl*(start-l[0].index),width1=upper-lower;
   if(width0>av&&width1>av*.15&&width1<=width0*.8){
    if(Math.abs(dh)<=tol&&dl>minGap)add('ascending_triangle','bullish',rangeHigh,rangeLow,drawn,['Flat upper boundary and ascending lower boundary; converging']);
    if(Math.abs(dl)<=tol&&dh< -minGap)add('descending_triangle','bearish',rangeLow,rangeHigh,drawn,['Flat lower boundary and descending upper boundary; converging']);
    if(dh< -minGap&&dl>minGap)add('symmetric_triangle','neutral',upper,lower,drawn,['Both boundaries converge with positive remaining width']);
    if(dh>minGap&&dl>minGap&&sl>sh)add('rising_wedge','bearish',lower,upper,drawn,['Rising boundaries converge; confirmed only by close below frozen lower boundary']);
    if(dh< -minGap&&dl< -minGap&&sh<sl)add('falling_wedge','bullish',upper,lower,drawn,['Falling boundaries converge; confirmed only by close above frozen upper boundary']);
   }
   // Flag needs a preceding impulse and parallel retracement, not just a channel.
   const startBar=b[Math.max(0,first.index-10)],impulse=b[first.index].close-startBar.close;
   if(first.index>=10&&span<=25&&Math.abs(sh-sl)*span<av&&wide<Math.abs(impulse)*.65){
    if(impulse>3*av&&dh<0&&dl<0)add('bull_flag','bullish',h[1].price,l[1].price,drawn,['Positive 10-bar impulse then shallow descending parallel retracement']);
    if(impulse< -3*av&&dh>0&&dl>0)add('bear_flag','bearish',l[1].price,h[1].price,drawn,['Negative 10-bar impulse then shallow rising parallel retracement']);
   }
  }
 }
 if(p.length===3&&p[0].kind===p[2].kind&&p[0].kind!==p[1].kind&&Math.abs(p[0].price-p[2].price)<=tol&&Math.abs(p[0].price-p[1].price)>=2*av&&Math.abs(p[2].price-p[1].price)>=2*av&&b.slice(first.index,last.index+1).every(x=>x.high<=rangeHigh+tol&&x.low>=rangeLow-tol)){
  if(first.kind==='high')add('double_top','bearish',p[1].price,Math.max(first.price,last.price),[line(first,last),zone(first.time,last.time,rangeLow,rangeHigh)],['Two equal highs with intervening trough']);
  else add('double_bottom','bullish',p[1].price,Math.min(first.price,last.price),[line(first,last),zone(first.time,last.time,rangeLow,rangeHigh)],['Two equal lows with intervening peak']);
 }
 if(p.length===5&&p.every((v,i)=>i===0||v.kind!==p[i-1].kind)&&b.slice(first.index,last.index+1).every(x=>x.high<=rangeHigh+tol&&x.low>=rangeLow-tol)){
  const [left,n1,head,n2,right]=p,shoulder=Math.abs(left.price-right.price)<=av*.9,neck=Math.abs(n1.price-n2.price)<=av;
  if(shoulder&&neck&&left.kind==='high'&&head.price>Math.max(left.price,right.price)+av&&Math.min(left.price,right.price)>Math.max(n1.price,n2.price)+av)add('head_shoulders','bearish',Math.min(n1.price,n2.price),head.price,[line(n1,n2),zone(left.time,right.time,rangeLow,rangeHigh)],['Three alternating peaks, elevated head, comparable shoulders and neck']);
  if(shoulder&&neck&&left.kind==='low'&&head.price<Math.min(left.price,right.price)-av&&Math.max(left.price,right.price)<Math.min(n1.price,n2.price)-av)add('inverse_head_shoulders','bullish',Math.max(n1.price,n2.price),head.price,[line(n1,n2),zone(left.time,right.time,rangeLow,rangeHigh)],['Three alternating troughs, lower head, comparable shoulders and neck']);
 }
 if(p.length===6&&h.length===3&&l.length===3&&p.every((v,i)=>i===0||v.kind!==p[i-1].kind)){
  const [h0,h1,h2]=h,[l0,l1,l2]=l;
  if(h1.price<h0.price-minGap&&l1.price<l0.price-minGap&&h2.price>h1.price+minGap&&l2.price>l1.price+minGap)add('bullish_structure_shift','bullish',h2.price,l2.price,[line(h0,h1),line(h1,h2),line(l0,l1),line(l1,l2)],['Lower-high/lower-low sequence reverses to higher-high/higher-low']);
  if(h1.price>h0.price+minGap&&l1.price>l0.price+minGap&&h2.price<h1.price-minGap&&l2.price<l1.price-minGap)add('bearish_structure_shift','bearish',l2.price,h2.price,[line(h0,h1),line(h1,h2),line(l0,l1),line(l1,l2)],['Higher-high/higher-low sequence reverses to lower-high/lower-low']);
 }
 return s;
}
function breakoutShapes(b:readonly ChartBar[]):Shape[]{const out:Shape[]=[];for(let i=20;i<b.length;i++){
 const prev=b.slice(i-20,i),hi=Math.max(...prev.map(x=>x.high)),lo=Math.min(...prev.map(x=>x.low)),x=b[i],vr=volumeRatioAt(b,i);
 const direction=x.close>hi?'bullish':x.close<lo?'bearish':null;if(!direction||vr===null||vr<1.5)continue;
 const level=direction==='bullish'?hi:lo,pi=i-20+prev.findIndex(v=>direction==='bullish'?v.high===hi:v.low===lo),anchor:Pivot={index:pi,time:b[pi].time,knownAt:b[pi].time,price:level,kind:direction==='bullish'?'high':'low'},event:Pivot={index:i,time:x.time,knownAt:x.time,price:direction==='bullish'?x.high:x.low,kind:direction==='bullish'?'high':'low'};
 const av=atr(b.slice(0,i+1));if(!av||Math.abs(x.close-level)<av*.15)continue;
 const inv=direction==='bullish'?level-av*.15:level+av*.15;if(inv<=0)continue;
 out.push(shape('volume_breakout',direction,[anchor,event],cond(direction,level,1.5),cond(inverse(direction),inv),[{type:'candle_range',startTime:anchor.time,endTime:event.time}],['Close breaks prior 20-bar range with volume ratio ≥1.5'],event.time));
 for(let j=i+1;j<Math.min(i+11,b.length);j++){const q=b[j],opposite=direction==='bullish'?q.close<inv:q.close>inv;
  const test=direction==='bullish'?q.low<=level+av*.35&&q.close>level:q.high>=level-av*.35&&q.close<level;
  if(opposite||test){const ap:Pivot={index:j,time:q.time,knownAt:q.time,price:direction==='bullish'?q.low:q.high,kind:direction==='bullish'?'low':'high'};
   const d=opposite?inverse(direction):direction;out.push(shape(opposite?'false_breakout':'breakout_retest',d,[anchor,event,ap],cond(d,opposite?inv:level),cond(inverse(d),opposite?level:inv),[{type:'candle_range',startTime:anchor.time,endTime:ap.time}], [opposite?'Closed back inside old range within 10 bars':'Retested breakout boundary and closed beyond it'],ap.time));break;}
 }
 }return out;}
// Full open gap relative to prior range, normalized by ATR computed strictly
// before the gap. A full intraday fill terminates the event even if it closes outside.
function gapShapes(b:readonly ChartBar[]):Shape[]{const out:Shape[]=[];for(let i=15;i<b.length;i++){
 const prev=b[i-1],x=b[i],av=atr(b.slice(0,i));if(!av||av<=0)continue;
 const direction=x.open>prev.high?'bullish':x.open<prev.low?'bearish':null;if(!direction)continue;
 const edge=direction==='bullish'?prev.high:prev.low;if(Math.abs(x.open-edge)<av*.5)continue;
 const anchors:Pivot[]=[{index:i-1,time:prev.time,knownAt:prev.time,price:edge,kind:direction==='bullish'?'high':'low'},{index:i,time:x.time,knownAt:x.time,price:x.open,kind:direction==='bullish'?'low':'high'}];
 out.push({...shape(direction==='bullish'?'gap_up':'gap_down',direction,anchors,cond(direction,edge),{op:direction==='bullish'?'touch_below':'touch_above',price:edge,confirmBars:1,minimumVolumeRatio:null},[zone(prev.time,x.time,Math.min(edge,x.open),Math.max(edge,x.open))],['Open gap beyond prior high/low ≥ 0.5 prior ATR; full intraday fill invalidates'],x.time),gapEvidence:{sizePct:Math.abs(x.open/edge-1)*100,atrMultiple:Math.abs(x.open-edge)/av}});
 }return out;}
function fromShape(s:Shape,b:readonly ChartBar[],origin:PatternCandidate['origin']):PatternCandidate{
 const knownAt=s.knownAt??s.anchors.map(p=>p.knownAt).sort().at(-1)!,startTime=s.anchors[0].time,endTime=s.anchors.at(-1)!.time;
 const candidateKey=[s.type,...s.anchors.map(p=>p.kind+':'+p.time)].join('|');
 const vi=b.findIndex(x=>x.time===knownAt),vr=volumeRatioAt(b,vi);
 const base={candidateKey,detectorKey:candidateKey,type:s.type,subtype:s.type,category:categoryOf(s.type),direction:s.direction,anchorTolerance:(atr(b.slice(0,vi+1))??0)*.25,startTime,endTime,knownAt,...(s.gapEvidence?{gapEvidence:s.gapEvidence}:{}),anchors:s.anchors.map(a),drawings:s.drawings.every(d=>d.type==='trend_line')?[...s.drawings,{type:'candle_range' as const,startTime,endTime}]:s.drawings,trigger:s.trigger,invalidation:s.invalidation,evidence:s.evidence,counterEvidence:[s.invalidation.op.startsWith('touch')?'Full gap fill invalidates even if the close recovers':'Invalidation requires the documented close condition'],volumeAssessment:(vr===null?'unavailable':vr>=1.5?'confirmed':'weak') as PatternCandidate['volumeAssessment'],origin,aliases:[]};
 return {...base,...evaluateCandidate({...base,events:[]},b)};
}
export function overlapCandidate(a:PatternCandidate,b:PatternCandidate){
 if(a.type!==b.type||a.direction!==b.direction)return false;
 const common=a.anchors.filter(x=>b.anchors.some(y=>x.time===y.time&&x.kind===y.kind&&Math.abs(x.price-y.price)<=Math.max(1e-9,Math.min(a.anchorTolerance??0,b.anchorTolerance??0)))).length;
 return common>=Math.max(2,Math.ceil(Math.max(a.anchors.length,b.anchors.length)*2/3));
}
const uniq=(shapes:Shape[],b:readonly ChartBar[])=>{
 const candidates:PatternCandidate[]=[],dedupGroups:NonNullable<ScanLedger['dedupGroups']>=[],rawCount=shapes.length;
 for(const s of shapes){const c=fromShape(s,b,'detector'),matches=candidates.filter(x=>x.candidateKey===c.candidateKey||overlapCandidate(x,c));const existing=matches.length===1?matches[0]:undefined;
  if(existing){dedupGroups.push({canonicalKey:existing.candidateKey,otherKey:c.candidateKey,otherAnchorPrices:c.anchors.map(a=>a.price),reason:existing.candidateKey===c.candidateKey?'exact':'overlapping confirmed pivots'});if(existing.candidateKey!==c.candidateKey)existing.aliases.push(c.candidateKey);continue;}
  candidates.push(c);
 }
 return {rawCount,uniqueCount:candidates.length,candidates,deduplicatedCount:rawCount-candidates.length,dedupGroups};
};
export function scanSnapshot(s:ChartAiSnapshot,scanRunId:string):ScanLedger{
 const meta=s.v2,closedThrough=meta?.corporateActionsAvailable===true&&meta.calendarId==='US_REGULAR'?meta.closedThrough??null:null,closed=closedThrough?s.bars.filter(b=>b.time<=closedThrough):[];
 const warm=(meta?.warmupBars??[]).filter(b=>closedThrough&&b.time<=closedThrough),all=[...warm,...closed],p=causalPivots(closed),shapes:Shape[]=[];let rejectedCount=0;
 // Every consecutive 3–6 pivot sequence in the available observations is scanned. No report cap.
 for(let i=0;i<p.length;i++)for(let n=3;n<=6;n++)if(i+n<=p.length){const found=geomFromPivots(p.slice(i,i+n),closed);if(!found.length)rejectedCount++;shapes.push(...found);}
 shapes.push(...breakoutShapes(closed),...gapShapes(closed));const splitDates=(meta?.corporateActions??[]).filter(e=>e.kind==='split').map(e=>e.date);const lastClosed=closed.at(-1)?.time,closedDate=lastClosed?(meta?.knownSessions?.[lastClosed]??lastClosed):'';
 const excludedCandidates=shapes.filter(x=>splitDates.some(d=>d>=x.anchors[0].time&&d<=closedDate)).map(x=>({detectorKey:[x.type,...x.anchors.map(a=>a.kind+':'+a.time)].join('|'),type:x.type,reason:'split inside evidence/evaluation; adjustment not independently verified'}));
 const eligible=shapes.filter(x=>!splitDates.some(d=>d>=x.anchors[0].time&&d<=closedDate));const u=uniq(eligible,closed);return {schemaVersion:2,detectorVersion:DETECTOR_VERSION,paramsVersion:PARAMS_VERSION,evaluatorVersion:EVALUATOR_VERSION,scanRunId,priceBasis:meta?.priceBasis??'unknown',calendarId:meta?.calendarId??'unknown',asOf:meta?.asOf??null,marketContext:null,...u,rawCount:shapes.length,excludedCandidates,rejectedCount,rejectionReasons:{no_supported_geometry:rejectedCount,split_overlap:excludedCandidates.length},selectedIds:[],unselectedIds:u.candidates.map(x=>x.candidateKey),agentDiscoveries:[],hypotheses:[],indicators:indicators(all),windowCount:closed.length,warmupCount:warm.length,closedThrough};
}
export const modelPatternSelection=z.strictObject({candidateKey:z.string().min(1).max(500),note:z.string().min(1).max(500)});
export const modelFreePattern=z.strictObject({type:z.string().min(1).max(80),label:z.string().min(1).max(80),anchorTimes:z.array(z.iso.date()).min(2).max(6),note:z.string().min(1).max(500)});
export function validateDiscovery(s:ChartAiSnapshot,raw:z.infer<typeof modelFreePattern>):PatternCandidate|null{
 const b=s.v2?.corporateActionsAvailable===true&&s.v2.calendarId==='US_REGULAR'&&s.v2.closedThrough?s.bars.filter(x=>x.time<=s.v2!.closedThrough!):[];if((s.v2?.corporateActions??[]).some(e=>e.kind==='split'&&e.date>=raw.anchorTimes[0]&&e.date<=(b.length?(s.v2?.knownSessions?.[b.at(-1)!.time]??b.at(-1)!.time):'')))return null;if(!PATTERN_TYPES.includes(raw.type as PatternType)||new Set(raw.anchorTimes).size!==raw.anchorTimes.length)return null;
 if(categoryOf(raw.type as PatternType)==='volume'){const event=[...breakoutShapes(b),...gapShapes(b)].find(s=>s.type===raw.type&&s.anchors.map(a=>a.time).join('|')===raw.anchorTimes.join('|'));return event?fromShape(event,b,'agent_discovery'):null;}
 const p=causalPivots(b),selected=raw.anchorTimes.map(t=>p.find(x=>x.time===t));if(selected.some(x=>!x)||raw.anchorTimes.some((t,i)=>i>0&&t<=raw.anchorTimes[i-1]))return null;
 const shapes=geomFromPivots(selected as Pivot[],b,raw.type as PatternType);if(!shapes.length)return null;
 return fromShape(shapes[0],b,'agent_discovery');
}
export const PATTERN_LABELS:Record<PatternType,string>={uptrend:'上升趋势',downtrend:'下降趋势',ascending_channel:'上升通道',descending_channel:'下降通道',bullish_structure_shift:'多头结构转换',bearish_structure_shift:'空头结构转换',range:'箱体',ascending_triangle:'上升三角',descending_triangle:'下降三角',symmetric_triangle:'对称三角',bull_flag:'多头旗形',bear_flag:'空头旗形',double_top:'双顶',double_bottom:'双底',head_shoulders:'头肩顶',inverse_head_shoulders:'头肩底',volume_breakout:'放量突破',breakout_retest:'突破回踩',false_breakout:'假突破',rising_wedge:'上升楔形',falling_wedge:'下降楔形',gap_up:'向上跳空',gap_down:'向下跳空'};
