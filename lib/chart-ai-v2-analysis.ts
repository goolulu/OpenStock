import {createHash} from 'node:crypto';
import {z} from 'zod';
import {chartAiGeneratedResult,checkedChartAi,checkedChartAiJoint,type ChartAiSnapshot,type ChartAiResult} from './chart-ai';
import {scanSnapshot,validateDiscovery,modelPatternSelection,modelFreePattern,PATTERN_LABELS,PATTERN_TYPES,DETECTOR_VERSION,PARAMS_VERSION,overlapCandidate,evaluateCandidate,effectiveDirection,type PatternCandidate,type PatternReport,type ScanLedger,type Hypothesis} from './chart-pattern-v2';
import {addDays} from './backtest';

export const CHART_V2_PROMPT_VERSION='chart-v2.3-context';
const period=z.strictObject({summary:chartAiGeneratedResult.shape.summary,keyLevels:chartAiGeneratedResult.shape.keyLevels,signal:chartAiGeneratedResult.shape.signal,selections:z.array(modelPatternSelection).max(6),discoveries:z.array(modelFreePattern).max(6),supportingPatternIds:z.array(z.string().max(500)).max(6),opposingPatternIds:z.array(z.string().max(500)).max(6)});
export const chartAiV2Response=z.strictObject({combinedSummary:z.string().min(1).max(3000),daily:period,weekly:period});
type ModelPeriod=z.infer<typeof period>;
const sha=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const closed=(s:ChartAiSnapshot)=>s.v2?.calendarId==='US_REGULAR'&&s.v2.corporateActionsAvailable===true&&s.v2.closedThrough?s.bars.filter(b=>b.time<=s.v2!.closedThrough!):[];
const dateOf=(s:ChartAiSnapshot,t:string)=>s.v2?.knownSessions?.[t]??t;
function withSessionDates(s:ChartAiSnapshot,c:PatternCandidate):PatternCandidate{return {...c,knownAt:dateOf(s,c.knownAt),anchors:c.anchors.map(a=>({...a,knownAt:dateOf(s,a.knownAt)})),events:c.events.map(e=>({...e,knownAt:dateOf(s,e.knownAt)}))};}
function makeKey(owner:string,cohort:string,s:ChartAiSnapshot,raw:string,anchorPrices:number[]=[]){return sha([owner,cohort,s.symbol,s.timeframe,s.source,s.currency,s.v2?.calendarId,s.v2?.priceBasis,DETECTOR_VERSION,PARAMS_VERSION,raw,anchorPrices]).slice(0,40);}
export function freezeScan(owner:string,cohort:string,id:string,s:ChartAiSnapshot,prior?:ScanLedger){
 const scan=scanSnapshot(s,id+':'+s.timeframe);scan.owner=owner;scan.symbol=s.symbol;scan.timeframe=s.timeframe;scan.cohort=cohort;scan.source=s.source;scan.currency=s.currency;scan.paramsHash=sha([PARAMS_VERSION,DETECTOR_VERSION]);const {capturedAt:_,...data}=s;scan.dataSnapshotHash=sha(data);scan.promptVersion=CHART_V2_PROMPT_VERSION;
 const priorEligible=prior?.schemaVersion===2&&prior.owner===owner&&prior.cohort===cohort&&prior.symbol===s.symbol&&prior.timeframe===s.timeframe&&prior.source===scan.source&&prior.currency===scan.currency&&prior.priceBasis===scan.priceBasis&&prior.detectorVersion===scan.detectorVersion&&prior.paramsVersion===scan.paramsVersion&&prior.calendarId===scan.calendarId&&prior.asOf&&scan.asOf&&prior.asOf<scan.asOf?prior:undefined;
 const used=new Set<string>();const old=priorEligible?[...new Map([...priorEligible.candidates,...priorEligible.agentDiscoveries,...(priorEligible.carried??[])].map(c=>[c.candidateKey,c])).values()]:[];
 const bars=closed(s).map(b=>({...b,time:dateOf(s,b.time)}));
 const advance=(c:PatternCandidate)=>{if(!bars.length&&scan.asOf&&['forming','confirmed'].includes(c.status))return {status:'ambiguous' as const,events:[...c.events,{status:'ambiguous' as const,knownAt:scan.asOf,evaluatorVersion:scan.evaluatorVersion,reason:'closed-bar evidence unavailable'}]};const split=(s.v2?.corporateActions??[]).find(e=>e.kind==='split'&&e.date>=(c.events.at(-1)?.knownAt??c.knownAt)&&e.date<=(bars.at(-1)?.time??''));
  if(split&&['forming','confirmed'].includes(c.status))return {status:'ambiguous' as const,events:[...c.events,{status:'ambiguous' as const,knownAt:split.date,evaluatorVersion:scan.evaluatorVersion,reason:'split adjustment basis changed or unverified'}]};
  return evaluateCandidate(c,bars,priorEligible?.asOf??undefined);};
 scan.candidates=scan.candidates.map(raw=>{
  const c=withSessionDates(s,raw),key=makeKey(owner,cohort,s,c.candidateKey,c.anchors.map(a=>a.price));
  const exact=old.find(x=>x.candidateKey===key||x.aliases.includes(key));
  // Do not merge competing shapes. Require same type/direction and >= two
  // exactly shared causal pivot dates/prices and substantial anchor overlap.
  const matches=old.filter(x=>!used.has(x.candidateKey)&&['forming','confirmed','invalidated','expired','ambiguous'].includes(x.status)&&overlapCandidate(x,c));
  const prev=exact??(matches.length===1?matches[0]:undefined);
  const dedupAliases=(scan.dedupGroups??[]).filter(g=>g.canonicalKey===raw.detectorKey).map(g=>makeKey(owner,cohort,s,g.otherKey,g.otherAnchorPrices??[]));
  if(prev&&!used.has(prev.candidateKey)&&prev.anchors.every(a=>!s.bars.some(b=>b.time===a.time)||s.bars.some(b=>b.time===a.time&&a.price>=b.low-(prev.anchorTolerance??0)&&a.price<=b.high+(prev.anchorTolerance??0)))){
    used.add(prev.candidateKey);return {...prev,...advance(prev),aliases:[...new Set([...prev.aliases,key,...dedupAliases])].filter(x=>x!==prev.candidateKey),origin:'detector' as const};
  }
  return {...c,candidateKey:key,aliases:[...new Set(dedupAliases)].filter(x=>x!==key)};
 });
 // Older active candidates are kept in a separate lifecycle ledger, not
 // counted as newly detected scanner observations. Frozen predicates persist.
 scan.carried=old.filter(c=>!used.has(c.candidateKey)&&!scan.candidates.some(x=>x.candidateKey===c.candidateKey)&&(c.status==='forming'||c.status==='confirmed')).map(c=>({...c,...advance(c)}));
 scan.unselectedReasons={not_yet_reviewed:scan.candidates.length};
 scan.unselectedIds=scan.candidates.map(c=>c.candidateKey);
 return scan;
}
function periodPrompt(s:ChartAiSnapshot,scan:ScanLedger,blind:boolean,offset:number,ref:number,volumeRef:number){
 const d=(v:string)=>blind?addDays(v,offset):v,p=(v:number)=>blind?100*v/ref:v;
 const v=(n:number|undefined)=>n===undefined||blind&&!volumeRef?null:blind?n/volumeRef:n;
 const priceInd=scan.indicators;const i={...priceInd,SMA20:priceInd.SMA20===null?null:p(priceInd.SMA20),SMA50:priceInd.SMA50===null?null:p(priceInd.SMA50),EMA20:priceInd.EMA20===null?null:p(priceInd.EMA20),EMA50:priceInd.EMA50===null?null:p(priceInd.EMA50),EMA200:priceInd.EMA200===null?null:p(priceInd.EMA200),ATR14:priceInd.ATR14===null?null:p(priceInd.ATR14),MACD:priceInd.MACD?{line:p(priceInd.MACD.line),signal:p(priceInd.MACD.signal),histogram:p(priceInd.MACD.histogram)}:null,volumeMA20:priceInd.volumeMA20===null?null:v(priceInd.volumeMA20)};
 // Keep the complete scan in storage; bound the model prompt with recent and
 // diverse candidates. No identifiers derived from the symbol/date go to blind Codex.
 const preferred=scan.candidates.slice().sort((a,b)=>b.knownAt.localeCompare(a.knownAt)||a.type.localeCompare(b.type));
 const first=PATTERN_TYPES.flatMap(type=>preferred.find(c=>c.type===type)??[]);
 const offered=[...new Map([...first,...preferred].map(c=>[c.candidateKey,c])).values()].slice(0,80);scan.offeredIds=offered.map(c=>c.candidateKey);
 const aliases=new Map(offered.map((c,index)=>['c'+(index+1),c]));
 const context=scan.marketContext;const marketContext=context?{version:context.version,benchmarkTrend:Object.values(context.benchmarkTrend).map(v=>v?{trend:v.trend,priceVsEMA50:v.priceVsEMA50,priceVsEMA200:v.priceVsEMA200,volatilityPercentile:v.volatilityPercentile}:null),volatilityRegime:context.volatilityRegime,relativeStrength:context.relativeStrength,monthly:context.monthly?{trend:context.monthly.trend,return3m:context.monthly.return3m,months:context.monthly.months}:null,divergence:context.divergence.filter(v=>v.timeframe===s.timeframe).map(v=>({...v,knownAt:d(v.knownAt),anchors:v.anchors.map(d),indicatorValues:v.indicator==='MACD'?v.indicatorValues.map(p):v.indicatorValues})),unavailableReasons:context.unavailableReasons}:null;
 const data={marketContext,timeframe:s.timeframe,source:blind?'anonymous':s.source,symbol:blind?'BLIND':s.symbol,currency:blind?'indexed':s.currency,closedThrough:scan.closedThrough?d(scan.closedThrough):null,columns:['time','open','high','low','close','volume'],bars:closed(s).map(b=>[d(b.time),p(b.open),p(b.high),p(b.low),p(b.close),v(b.volume)]),indicators:i,corporateActionsAvailable:!!s.v2?.corporateActionsAvailable,corporateActions:s.v2?.corporateActions?.map(e=>({date:d(e.date),kind:e.kind})),totalScannerCandidates:scan.uniqueCount,offeredCount:offered.length,candidates:[...aliases].map(([id,c])=>({id,type:c.type,status:c.status,direction:c.direction,breakoutDirection:c.breakoutDirection,anchors:c.anchors.map(a=>[d(a.time),p(a.price),d(a.knownAt),a.kind]),trigger:{...c.trigger,price:p(c.trigger.price)},invalidation:{...c.invalidation,price:p(c.invalidation.price)},evidence:c.evidence,gapEvidence:c.gapEvidence,volumeAssessment:c.volumeAssessment}))};
 return {data,aliases};
}
function withDiscoveryScope(owner:string,cohort:string,s:ChartAiSnapshot,raw:PatternCandidate){const c=withSessionDates(s,raw);return {...c,candidateKey:makeKey(owner,cohort,s,raw.candidateKey,raw.anchors.map(a=>a.price)),aliases:[]};}
export function chartV2Analysis(owner:string,cohort:string,a:ChartAiSnapshot,b:ChartAiSnapshot,sa:ScanLedger,sb:ScanLedger,historical=false){
 if(!a.v2||!b.v2||a.timeframe===b.timeframe||a.symbol!==b.symbol||a.currency!==b.currency||a.source!==b.source||a.capturedAt!==b.capturedAt||a.v2.asOf!==b.v2.asOf)throw Error('chart_data_invalid');
 const daily=a.timeframe==='1d'?a:b;if(historical&&(daily.bars.at(-1)?.time!==daily.v2!.asOf||[a,b].some(s=>s.bars.some(x=>x.time>s.v2!.asOf)||s.v2!.warmupBars.some(x=>x.time>s.v2!.asOf))))throw Error('chart_data_invalid');const asOf=daily.v2!.asOf,ref=(closed(daily).at(-1)??daily.bars.at(-1)!).close,offset=historical?(Date.parse('2000-01-03')-Date.parse(asOf))/86400000:0;
 const volumes=closed(daily).map(x=>x.volume).filter((n):n is number=>n!==undefined&&n>0),volumeRef=volumes.length?volumes.reduce((x,y)=>x+y,0)/volumes.length:0;
 const pa=periodPrompt(a,sa,historical,offset,ref,volumeRef),pb=periodPrompt(b,sb,historical,offset,ref,volumeRef);
 const exact=new Map<number,number>();if(historical)for(const s of [a,b])for(const x of s.bars)for(const n of [x.open,x.high,x.low,x.close])exact.set(100*n/ref,n);
 const p=(n:number)=>historical?exact.get(n)??n/100*ref:n,dp=(n:number|null)=>n===null?null:p(n),date=(s:string)=>historical?addDays(s,-offset):s;
 const prompt='AI K线 V2：你是谨慎技术分析员。只使用真实提供数据、已知的确定性扫描候选和计算指标。无工具、文件、联网、MCP、下单。分别分析日线及周线；附 combinedSummary 说明共振、冲突、触发及失效。扫描候选有确定性几何与收盘状态，取舍并排序最多6个（selections 按重要性，candidateKey 用本报告的 c1 等局部 ID，note 解释证据/反证），不得创造扫描 ID。你也可以自主发现，discoveries 提交标准 type、按时间排序的实际 pivot bar 日期 anchorTimes 和 label/note（最多6，无法验证的仅作研究假设）。不必凑数。主信号关联 supportingPatternIds/opposingPatternIds 使用已选的 c1 等局部 ID；自主发现可用 d1/d2 等 discovery 顺序 ID，若不足则 HOLD 或 null。独立 keyLevels，仅有真实 OHLC 的区间；BUY止损低于入场，SELL相反，HOLD无价格。最新K线可能未收盘，不能将其作为新确认事件。格式为结构化 JSON，中文。'+(historical?'历史盲测：日期匿名平移至2000-01-03的截点，价格以最后日收盘=100的匿名指数，量归一；禁止识别股票/真实日期或用训练记忆补充事实；所有数字字段使用匿名坐标，文字不要复述匿名价格日期。':'实时研究：注意保守的已完成 bar 截点。')+'\n类型:'+PATTERN_TYPES.join(',')+'\n日线:'+JSON.stringify(a.timeframe==='1d'?pa.data:pb.data)+'\n周线:'+JSON.stringify(a.timeframe==='1w'?pa.data:pb.data);
 function result(s:ChartAiSnapshot,scan:ScanLedger,mp:ModelPeriod,aliases:Map<string,PatternCandidate>){
  const patterns:PatternReport[]=[],hypotheses:Hypothesis[]=[],picked=new Set<string>(),warnings:string[]=[];if(!s.v2?.corporateActionsAvailable)warnings.push('公司行动信息不可用，未确认形态');if(!scan.closedThrough)warnings.push('交易日历或连续历史覆盖不足，未确认任何新形态');if(scan.windowCount<(s.timeframe==='1d'?250:156))warnings.push('历史长度不足目标窗口，按真实可用K线分析');if(scan.indicators.EMA200===null)warnings.push('EMA200 预热数据不足，不填充指标');if(scan.excludedCandidates?.length)warnings.push('有 '+scan.excludedCandidates.length+' 个候选跨越已知拆股，调整口径未独立核实，已排除');
  const remember=(c:PatternCandidate,note:string,source:PatternReport['source'])=>{if(picked.has(c.candidateKey)||patterns.length>=6)return false;try{checkedChartAi(s,{summary:'validation',pattern:{label:PATTERN_LABELS[c.type],note,drawings:c.drawings},signal:null,keyLevels:[]});}catch{warnings.push('形态绘图无法在当前快照核验');return false;}picked.add(c.candidateKey);patterns.push({...c,id:c.candidateKey,label:PATTERN_LABELS[c.type],note,rank:patterns.length+1,source,evidenceGrade:'verified'});return true;};
  for(const selected of mp.selections){const c=aliases.get(selected.candidateKey);if(!c){warnings.push('忽略无法对应扫描候选的形态 ID');continue;}remember(c,selected.note,'agent_selected');}
  const discoveryAliases=new Map<string,PatternCandidate>();
  for(const [di,raw] of mp.discoveries.entries()){const c=validateDiscovery(s,{...raw,anchorTimes:raw.anchorTimes.map(date)});if(!c){hypotheses.push({label:raw.label,type:raw.type,note:raw.note,reason:'未通过确定性几何与实际确认锚点校验',anchorTimes:raw.anchorTimes.map(date)});continue;}const scoped=withDiscoveryScope(owner,cohort,s,c);const existing=scan.candidates.find(x=>x.candidateKey===scoped.candidateKey||x.aliases.includes(scoped.candidateKey)||overlapCandidate(x,scoped));
   if(existing){const offered=scan.offeredIds?.includes(existing.candidateKey)===true;if(!offered&&!scan.agentDiscoveries.some(x=>x.candidateKey===existing.candidateKey))scan.agentDiscoveries.push({...existing,origin:'agent_discovery'});remember(existing,raw.note,offered?'agent_selected':'agent_discovery');discoveryAliases.set('d'+(di+1),existing);continue;}
   const previous=scan.carried?.find(x=>x.origin==='agent_discovery'&&(x.candidateKey===scoped.candidateKey||overlapCandidate(x,scoped)));const actual=previous?{...previous,aliases:[...new Set([...previous.aliases,scoped.candidateKey])].filter(id=>id!==previous.candidateKey)}:scoped;
   if(!scan.agentDiscoveries.some(x=>x.candidateKey===actual.candidateKey))scan.agentDiscoveries.push(actual);
   if(previous)scan.carried=scan.carried?.filter(x=>x.candidateKey!==previous.candidateKey);
   remember(actual,raw.note,'agent_discovery');discoveryAliases.set('d'+(di+1),actual);
  }
  scan.selectedIds=patterns.filter(c=>c.source==='agent_selected').map(c=>c.id);scan.unselectedIds=scan.candidates.filter(c=>!scan.selectedIds.includes(c.candidateKey)).map(c=>c.candidateKey);scan.hypotheses=hypotheses;scan.unselectedReasons={outside_prompt:scan.candidates.filter(c=>!scan.selectedIds.includes(c.candidateKey)&&![...aliases.values()].some(a=>a.candidateKey===c.candidateKey)).length,offered_not_selected:scan.candidates.filter(c=>!scan.selectedIds.includes(c.candidateKey)&&[...aliases.values()].some(a=>a.candidateKey===c.candidateKey)).length};
  const idSet=(ids:string[])=>[...new Set(ids.flatMap(id=>{const c=aliases.get(id)??discoveryAliases.get(id);return c&&picked.has(c.candidateKey)?[c.candidateKey]:[];}))];
  const supports=idSet(mp.supportingPatternIds),opposes=idSet(mp.opposingPatternIds);
  const ambiguous=patterns.filter(c=>supports.includes(c.id)).some(c=>c.status==='forming'||c.status==='invalidated'||c.status==='ambiguous'||c.status==='expired');
  let signal=mp.signal?{...mp.signal,entryPrice:dp(mp.signal.entryPrice),stopLoss:dp(mp.signal.stopLoss),takeProfit:dp(mp.signal.takeProfit)}:null;
  if(signal&&signal.direction!=='HOLD'&&(!supports.length||ambiguous||supports.some(x=>opposes.includes(x))||!scan.closedThrough||[...scan.candidates,...(scan.carried??[]),...scan.agentDiscoveries,...patterns].some(c=>c.status==='confirmed'&&effectiveDirection(c)===(signal!.direction==='BUY'?'bearish':'bullish'))||patterns.filter(c=>supports.includes(c.id)).every(c=>effectiveDirection(c)!==(signal!.direction==='BUY'?'bullish':'bearish')))){warnings.push('交易依据缺少已确认形态或存在冲突，降级为 HOLD');signal={direction:'HOLD',rationale:signal.rationale+'（结构未确认，观望）',entryPrice:null,stopLoss:null,takeProfit:null};}
  let primary=patterns[0];if(!s.currency){patterns.splice(0);primary=undefined as never;warnings.push('币种未知，价格标注不发布');}
  const raw={summary:mp.summary,pattern:primary?{label:primary.label,note:primary.note,drawings:primary.drawings}:null,signal,keyLevels:(scan.closedThrough?mp.keyLevels:[]).map(l=>({...l,low:p(l.low),high:p(l.high)}))};
  return {raw,patterns,hypotheses,supports,opposes,warnings};
 }
 sa.promptBytes=sb.promptBytes=Buffer.byteLength(prompt,'utf8');
 return {prompt,decode(input:unknown){
  const m=chartAiV2Response.parse(input),aa=result(a,sa,a.timeframe==='1d'?m.daily:m.weekly,pa.aliases),bb=result(b,sb,b.timeframe==='1d'?m.daily:m.weekly,pb.aliases);
  if(aa.raw.signal&&bb.raw.signal&&((aa.raw.signal.direction==='BUY'&&bb.raw.signal.direction==='SELL')||(aa.raw.signal.direction==='SELL'&&bb.raw.signal.direction==='BUY'))){for(const v of [aa,bb]){v.warnings.push('日周线方向冲突，主信号降级为 HOLD');v.raw.signal={direction:'HOLD',rationale:'日周线方向冲突，等待共振',entryPrice:null,stopLoss:null,takeProfit:null};}}
  const val=checkedChartAiJoint(a,b,{combinedSummary:m.combinedSummary,daily:a.timeframe==='1d'?aa.raw:bb.raw,weekly:a.timeframe==='1w'?aa.raw:bb.raw});
  function final(v:ChartAiResult,part:typeof aa,s:ScanLedger):ChartAiResult{
   const valid=part.patterns.filter(c=>c.drawings.every(d=>d.type!=='price_zone'||d.high>d.low));return {...v,schemaVersion:2,patterns:valid,hypotheses:part.hypotheses,supportingPatternIds:part.supports.filter(id=>valid.some(c=>c.id===id)),opposingPatternIds:part.opposes.filter(id=>valid.some(c=>c.id===id)),scanSummary:{scanRunId:s.scanRunId,dataSnapshotHash:s.dataSnapshotHash!,rawCount:s.rawCount,uniqueCount:s.uniqueCount,deduplicatedCount:s.deduplicatedCount,rejectedCount:s.rejectedCount,selectedCount:s.selectedIds.length,discoveryCount:s.agentDiscoveries.length,closedThrough:s.closedThrough,closedThroughSession:s.closedThrough?dateOf(a.timeframe===s.timeframe?a:b,s.closedThrough):null,priceBasis:s.priceBasis,marketContext:s.marketContext,warnings:part.warnings}};
  }
  return {...val,result:final(val.result,aa,sa),companionResult:final(val.companionResult,bb,sb),validationWarnings:[...val.validationWarnings,...aa.warnings],companionValidationWarnings:[...val.companionValidationWarnings,...bb.warnings]};
 }};
}
