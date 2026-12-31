import {addDays,eligibleDay,type Bar,type History} from './backtest';
import {expectedSessions} from './backtest-calendar';
import {sessions} from './backtest-engine';
import {evaluateCandidate,effectiveDirection,type PatternCandidate,type ScanLedger,type PatternType,type Status,type StateEvent} from './chart-pattern-v2';
import type {ChartAiSnapshot} from './chart-ai';
import type {ChartBar} from './chart-bars';
export const SCORE_VERSION='pattern-forward-v1';
export const HORIZONS=[5,20,60] as const;
export type Horizon=typeof HORIZONS[number];
export const SCORE_COSTS=[0,5,15] as const;
export type Cohort='prospective'|'simulation'|'archive';
export type Channel='detector'|'selected'|'discovery';
export type ScoreJob={id:string;symbol:string;owner:string;mode?:string;asOf?:string;createdAt:string;finishedAt?:string;status:string;model?:string;snapshot:ChartAiSnapshot;companionSnapshot?:ChartAiSnapshot;scanLedgers?:Partial<Record<'1d'|'1w',ScanLedger>>};
export type ScanMeta={scanRunId:string;timeframe:'1d'|'1w';version:string;asOf:string;detector:string;model:string;raw:number;unique:number;deduplicated:number;rejected:number;excluded:number;rejectionReasons:Record<string,number>;selected:number;discoveries:number;hypotheses:number;offered:number;windowCount:number;regime:string;successful:boolean;eligible:boolean;reason?:string;unselectedReasons?:Record<string,number>;snapshotHash?:string};
export type Observation={candidateKey:string;type:PatternType;timeframe:'1d'|'1w';channels:Channel[];frozen:PatternCandidate;scanRunId:string;version:string;regime:string;windowCount:number;eligible:boolean;reason?:string};
export type TradeMeasure={state:'filled'|'no-fill'|'unscorable';reason?:string;entryDate?:string;exitDate?:string;stop?:number;target?:number;netPct?:number;costSensitivity?:Record<string,number>;mfe?:number;mae?:number;exitReason?:string;};
export type PatternOutcome={candidateKey:string;type:PatternType;timeframe:'1d'|'1w';channels:Channel[];version:string;scanRunId:string;regime:string;windowCount:number;status:Status|'unscorable';reason?:string;confirmedAt?:string;newConfirmation:boolean;confirmationSessions?:number;events:StateEvent[];direction:'bullish'|'bearish'|'neutral';predictionDirection:'bullish'|'bearish'|'neutral';excessSpy?:number;excessQqq?:number;stockReturn?:number;trade:TradeMeasure};
export type ScoreWindow={window:Horizon;due:string;status:'pending'|'scored'|'unscorable';reason?:string;scoredAt?:string;outcomes?:PatternOutcome[];history?:{stock:History;spy:History;qqq:History};dataHash?:string};
export type StudyRun={owner:string;jobId:string;symbol:string;cohort:Cohort;asOf:string;issuedAt:string;entryStart:string;scans:ScanMeta[];candidateRefs?:Omit<Observation,'frozen'>[];checkpoints:ScoreWindow[];registeredAt:string;nextCheckAt:Date;lease?:string;leaseUntil?:Date};
const alive=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
const version=(s:ScanLedger,j:ScoreJob)=>[s.detectorVersion,s.paramsVersion,s.evaluatorVersion,s.promptVersion??'unknown-prompt',s.modelVersion??j.model??'unknown-model',s.marketContext?.version??'no-context',s.source??'unknown-source',s.priceBasis??'unknown-price-basis',SCORE_VERSION].join(' • ');
export function studyRun(j:ScoreJob,now:Date):StudyRun|null{
 if(j.mode!=='scheduled'&&j.mode!=='historical'||!j.scanLedgers||!alive(j.asOf)||!['succeeded','failed'].includes(j.status))return null;
 const cohort:Cohort=j.mode==='historical'?'simulation':Object.values(j.scanLedgers).every(s=>s.observedAt&&s.marketContext?.version==='market-context-v1')?'prospective':'archive';
 // No prospective score for failed model or missing actual publication timestamp.
 // The frozen scan denominator is still registered and never silently excluded.
 const validPublication=j.status==='succeeded'&&!!j.finishedAt&&Number.isFinite(Date.parse(j.finishedAt));
 const issuedAt=validPublication?j.finishedAt!:Object.values(j.scanLedgers).map(s=>s.observedAt).filter(Boolean).sort().at(-1)??j.createdAt;
 const boundary=cohort==='simulation'?addDays(j.asOf,1):[eligibleDay(issuedAt),addDays(j.asOf,1)].sort().at(-1)!;
 const dates=expectedSessions(boundary,addDays(boundary,130));if(dates.length<60)return null;
 const scans=Object.values(j.scanLedgers).flatMap(s=>{
  if(!s.timeframe||s.asOf!==j.asOf)return [];
  const min=s.timeframe==='1d'?250:156,eligible=!!validPublication&&s.calendarId==='US_REGULAR'&&s.currency==='USD'&&!!s.closedThrough&&s.windowCount>=min&&!!s.dataSnapshotHash;
  return [{scanRunId:s.scanRunId,timeframe:s.timeframe,asOf:s.asOf,version:version(s,j),detector:s.detectorVersion,model:s.modelVersion??j.model??'unknown',raw:s.rawCount,unique:s.uniqueCount,deduplicated:s.deduplicatedCount,rejected:s.rejectedCount,excluded:s.excludedCandidates?.length??0,rejectionReasons:s.rejectionReasons,selected:s.selectedIds.length,discoveries:s.agentDiscoveries.length,hypotheses:s.hypotheses.length,offered:s.offeredIds?.length??0,windowCount:s.windowCount,regime:s.marketContext?.volatilityRegime??'unknown',successful:validPublication,eligible,reason:eligible?undefined:!validPublication?'no_completed_model_publication':s.windowCount<min?'short_observation_window':'unverified_data',unselectedReasons:s.unselectedReasons,snapshotHash:s.dataSnapshotHash}];
 });
 if(!scans.length)return null;
 return {owner:j.owner,jobId:j.id,symbol:j.symbol,cohort,asOf:j.asOf,issuedAt,entryStart:dates[0],scans,registeredAt:now.toISOString(),checkpoints:HORIZONS.map(window=>({window,due:dates[window-1],status:'pending'})),nextCheckAt:now};
}
export function observations(j:ScoreJob,run:StudyRun):Observation[]{
 return run.scans.flatMap(m=>{const s=j.scanLedgers?.[m.timeframe];if(!s||s.scanRunId!==m.scanRunId)return [];const detector=new Map(s.candidates.map(c=>[c.candidateKey,c])),selected=new Set(s.selectedIds),discoveries=new Map(s.agentDiscoveries.map(c=>[c.candidateKey,c]));return [...new Set([...detector.keys(),...discoveries.keys()])].map(key=>({candidateKey:key,type:(detector.get(key)??discoveries.get(key)!).type,timeframe:m.timeframe,channels:[...(detector.has(key)?['detector' as const]:[]),...(selected.has(key)&&detector.has(key)?['selected' as const]:[]),...(discoveries.has(key)?['discovery' as const]:[])],frozen:detector.get(key)??discoveries.get(key)!,scanRunId:m.scanRunId,version:m.version,regime:m.regime,windowCount:m.windowCount,eligible:m.eligible,reason:m.reason}));});
}
const asBar=(b:Bar):ChartBar<string>=>({time:b.date,open:b.open,high:b.high,low:b.low,close:b.close,...(b.volume!==undefined?{volume:b.volume}:{})});
function frozenBars(s:ChartAiSnapshot):ChartBar<string>[]{const v=s.v2;if(!v?.closedThrough)return [];return [...v.warmupBars,...s.bars].filter(b=>b.time<=v.closedThrough!).map(b=>({...b,time:v.knownSessions?.[b.time]??b.time}));}
function completedWeeks(b:Bar[],after:string,through:string):ChartBar<string>[]{
 const groups=new Map<string,Bar[]>();for(const x of b){const day=new Date(x.date+'T00:00:00Z').getUTCDay(),m=addDays(x.date,-((day+6)%7));groups.set(m,[...(groups.get(m)??[]),x]);}
 return [...groups].flatMap(([m,rows])=>{const d=expectedSessions(m,addDays(m,6)),end=d.at(-1);if(!end||end<=after||end>through||rows.length!==d.length||d.some((x,i)=>x!==rows[i].date))return [];return [{time:end,open:rows[0].open,close:rows.at(-1)!.close,high:Math.max(...rows.map(x=>x.high)),low:Math.min(...rows.map(x=>x.low)),...(rows.every(x=>x.volume!==undefined)?{volume:rows.reduce((s,x)=>s+x.volume!,0)}:{})}];});}
const totalReturn=(bars:Bar[])=>100*(bars.at(-1)!.adjustedClose/(bars[0].open*bars[0].adjustedClose/bars[0].close)-1);
function trade(bars:Bar[],candidate:PatternCandidate,start:string,confirmation:string|undefined):TradeMeasure{
 if(!confirmation||confirmation<start)return {state:'no-fill',reason:'no_new_eligible_confirmation'};
 if(effectiveDirection(candidate)!=='bullish')return {state:'no-fill',reason:'long_only'};
 const i=bars.findIndex(b=>b.date>confirmation&&b.date>=start);if(i<0)return {state:'no-fill',reason:'next_session_outside_horizon'};
 const entry=bars[i],stop=candidate.direction==='neutral'?candidate.trigger.price:candidate.invalidation.price;
 if(!Number.isFinite(stop)||stop<=0||entry.open<=stop)return {state:'no-fill',reason:'open_at_or_below_frozen_stop'};
 const simulate=(bps:number)=>{const slip=bps/10000,price=entry.open*(1+slip),qty=Math.floor((2000-1)/price);if(qty<=0)return null;const target=price+2*(price-stop);let exit=bars.at(-1)!,exitBase=exit.close,reason='horizon_close',div=0,mfe=0,mae=0;
  for(let k=i;k<bars.length;k++){const b=bars[k];if(k>i)div+=b.dividend;
   if(k>i&&b.open<=stop){exit=b;exitBase=b.open;reason='stop-gap';mae=Math.min(mae,100*(b.open/price-1));break;}
   if(k>i&&b.open>=target){exit=b;exitBase=b.open;reason='target-gap';mfe=Math.max(mfe,100*(b.open/price-1));break;}
   if(b.low<=stop){exit=b;exitBase=stop;reason=k===i?'same-day-stop':'stop';mae=Math.min(mae,100*(stop/price-1));break;}
   if(k>i&&b.high>=target){exit=b;exitBase=target;reason='target';mfe=Math.max(mfe,100*(target/price-1));break;}
   // The exact intraday path is unknown; on exit bars use only the trigger,
   // not the subsequent high/low. MFE/MAE are conservative observed excursions.
   mfe=Math.max(mfe,100*(b.high/price-1));mae=Math.min(mae,100*(b.low/price-1));
  }
  const exitPrice=reason==='target'||reason==='target-gap'?Math.max(target,exitBase*(1-slip)):exitBase*(1-slip);
  return {netPct:100*((qty*(exitPrice+div)-1)-(qty*price+1))/(qty*price+1),entryDate:entry.date,exitDate:exit.date,stop,target,mfe,mae,exitReason:reason};};
 const measures=SCORE_COSTS.map(x=>[x,simulate(x)] as const),main=measures.find(([x])=>x===5)?.[1];if(!main)return {state:'no-fill',reason:'insufficient_simulated_capital'};return {state:'filled',...main,costSensitivity:Object.fromEntries(measures.flatMap(([x,v])=>v?[[String(x),v.netPct]]:[]))};}
export function scorePatterns(j:ScoreJob,run:StudyRun,window:ScoreWindow,h:{stock:History;spy:History;qqq:History},scoredAt:string):PatternOutcome[]{
 const obs=observations(j,run);let all:Bar[]=[],prices:Bar[]=[],sr:number|undefined,sp:number|undefined,qq:number|undefined,error:string|undefined;
 try{all=sessions(h.stock,h.spy,addDays(run.asOf,1),window.due);prices=sessions(h.stock,h.spy,run.entryStart,window.due);const s=sessions(h.spy,h.qqq,run.entryStart,window.due),q=sessions(h.qqq,h.spy,run.entryStart,window.due);if([h.stock,h.spy,h.qqq].some(x=>x.splits.some(d=>d>=run.asOf)))throw Error('split_after_frozen_observation');const d=j.snapshot.timeframe==='1d'?j.snapshot:j.companionSnapshot;const original=d&&frozenBars(d).at(-1),revised=h.stock.bars.find(b=>b.date===original?.time);if(!original||!revised||Math.abs(original.close-revised.close)>Math.max(.000001,Math.abs(original.close)*.001))throw Error('frozen_price_basis_mismatch');sr=totalReturn(prices);sp=totalReturn(s);qq=totalReturn(q);}catch(e){error=e instanceof Error?e.message:'data_unavailable';}
 return obs.map(o=>{
  const c=o.frozen,base={candidateKey:o.candidateKey,type:o.type,timeframe:o.timeframe,channels:o.channels,version:o.version,scanRunId:o.scanRunId,regime:o.regime,windowCount:o.windowCount,events:c.events,newConfirmation:false,direction:effectiveDirection(c),predictionDirection:effectiveDirection(c)};
  const fail=(reason:string):PatternOutcome=>({...base,status:'unscorable',reason,trade:{state:'unscorable',reason}});
  if(c.knownAt>run.asOf||c.events.some(e=>e.knownAt>run.asOf))return fail('future_frozen_event');
  if(!o.eligible||error)return fail(o.reason??error??'unverified_data');
  const s=j.snapshot.timeframe===o.timeframe?j.snapshot:j.companionSnapshot;if(!s)return fail('frozen_snapshot_missing');const frozen=frozenBars(s),last=frozen.at(-1)?.time;if(!last)return fail('frozen_snapshot_missing');
  const future=o.timeframe==='1d'?all.map(asBar):completedWeeks(h.stock.bars,last,window.due);
  if(o.timeframe==='1w'){const dueWeeks=expectedSessions(addDays(last,1),window.due).filter(d=>{const m=addDays(d,-((new Date(d+'T00:00:00Z').getUTCDay()+6)%7));return expectedSessions(m,addDays(m,6)).at(-1)===d;});if(dueWeeks.some(d=>!future.some(b=>b.time===d)))return fail('weekly_sessions_missing');}
  if(c.trigger.minimumVolumeRatio!==null&&c.status==='forming'&&[...frozen.slice(-20),...future].some(b=>b.volume===undefined))return fail('forward_volume_unavailable');
  const merged=[...frozen,...future.filter(b=>b.time>last)],state=evaluateCandidate(c,merged,last);
  const old=c.events.some(e=>e.status==='confirmed'),confirmation=state.events.find(e=>e.status==='confirmed'),fresh=!old&&!!confirmation&&confirmation.knownAt>=run.entryStart;
  const direction=effectiveDirection({...c,...state}),d=base.predictionDirection==='bearish'?-1:base.predictionDirection==='bullish'?1:0;
  const confirmedAt=confirmation?.knownAt;
  return {...base,...state,direction,newConfirmation:fresh,confirmedAt,confirmationSessions:fresh&&confirmedAt?expectedSessions(run.entryStart,confirmedAt).length:undefined,stockReturn:sr,excessSpy:d&&sr!==undefined&&sp!==undefined?d*(sr-sp):undefined,excessQqq:d&&sr!==undefined&&qq!==undefined?d*(sr-qq):undefined,trade:trade(prices,{...c,...state},run.entryStart,fresh?confirmedAt:undefined)};
 });}
