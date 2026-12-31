'use client';
import {useState} from 'react';
import ChartPatternValidity from './ChartPatternValidity';
import type {ChartAiSelection,ChartAiView,ChartAiVersionMode} from '@/lib/chart-ai';
import {PATTERN_COLORS} from '@/lib/chart-pattern-v2';
import type {ChartPattern} from '@/lib/chart-patterns';
import type {TradeSignal} from '@/lib/services/trade-signals';
import {lastCompletedDay} from '@/lib/backtest';
import type {useChartAiHistory} from './use-chart-ai-history';
type Props=ChartAiSelection&{simulation?:boolean;onSimulation?:(simulation:boolean)=>void;onPattern:(p:ChartPattern)=>void;onSignal:(s:TradeSignal)=>void;history:ReturnType<typeof useChartAiHistory>;version:ChartAiView|null;mode:ChartAiVersionMode;onMode:(mode:ChartAiVersionMode,id?:string)=>void;visibleLevels:readonly string[];onToggleLevel:(key:string)=>void;patternVisibility?:Readonly<Record<string,boolean>>;patternFilter?:{category:string;status:string};onPatternFilter?:(filter:{category:string;status:string})=>void;onTogglePattern?:(key:string,visible:boolean)=>void;patternFocus?:string|null;onPatternFocus?:(key:string|null)=>void;};
const errors:Record<string,string>={chart_invalid_date:'请选择已完成的美股交易日（纽约时间），不能选择未来、当天或非交易日。',chart_historical_data_unavailable:'无法获得该日期完整的美股/ETF历史数据，未进行模拟。',historical_publish_forbidden:'历史模拟不能发布为实时交易信号或形态。',another_chart_running:'Another chart analysis is running. Try again later.',rate_limited:'Too many requests. Wait a moment and try again.',chart_data_invalid:'Both daily and weekly history need at least 20 valid candles.',stale_chart:'A newer candle is available. Generate a fresh analysis.',codex_timeout:'Analysis timed out. Try again.',worker_interrupted:'Worker interrupted. Try again.',chart_invalid_anchors:'AI returned invalid chart anchors. Generate again.',chart_invalid_signal:'AI returned invalid trade levels. Generate again.',chart_invalid_levels:'AI returned invalid key levels. Generate again.'};
export default function ChartAiAnalysisPanel({symbol,timeframe,onPattern,onSignal,history,version,mode,onMode,visibleLevels,onToggleLevel,patternVisibility={},patternFilter={category:'all',status:'all'},onPatternFilter,onTogglePattern,patternFocus,onPatternFocus,simulation=false,onSimulation}:Props){
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[validity,setValidity]=useState(false);
    const {category,status}=patternFilter;const [selectedPattern,setSelectedPattern]=useState('');
    const maxDate=lastCompletedDay(new Date()),[asOf,setAsOf]=useState(maxDate);
    const {data,loaded,active,load,update}=history,job=version??data.job,enabled=data.enabled;
    async function submit(action:'generate'|'save-pattern'|'save-signal',patternId?:string){
        setBusy(true);setError('');
        try{
            const response=await fetch('/api/chart-ai',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,timeframe,action:action==='generate'&&simulation?'generate-historical':action,...(action==='generate'?(simulation?{asOf}:{}):{jobId:job?.id,...(patternId?{patternId}:{})})})});
            const data=await response.json();if(!response.ok)throw Error(data.error||'chart_request_failed');
            if(action==='generate'){update(data,true);onMode('latest');}else if(action==='save-pattern'&&job){onPattern(data.pattern);update(data.patternId?{...job,savedPatterns:{...job.savedPatterns,[data.patternId]:data.pattern}}:{...job,savedPattern:data.pattern},false);}else if(job){onSignal(data.signal);update({...job,savedSignal:data.signal},false);}
        }catch(e){setError(e instanceof Error?e.message:'chart_request_failed');}finally{setBusy(false);}
    }
    const result=job?.result,snapshot=job?.snapshot,s=result?.signal;
    return <section aria-label="AI chart analysis" className="max-h-[42vh] overflow-y-auto border-b border-line bg-surface px-3 py-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><strong>AI K-line analysis / AI K线分析</strong> <span className="text-faint">{symbol} · 日线 + 周线 · 当前 {timeframe}</span></div>
            <button className="btn btn-ghost" disabled={!enabled||busy||active||simulation&&(!asOf||asOf>maxDate)} onClick={()=>void submit('generate')}>{active?'Analyzing…':simulation?'生成历史模拟':data.job?'Generate D/W again':'Generate D/W'}</button></div>
        {onSimulation&&<div className="flex flex-wrap items-center gap-2 mt-2 text-xs"><button className="btn btn-ghost" aria-pressed={!simulation} onClick={()=>onSimulation(false)}>实时/已存分析</button><button className="btn btn-ghost" aria-pressed={simulation} onClick={()=>onSimulation(true)}>历史模拟分析</button>{simulation&&<label>历史截点（纽约交易日） <input type="date" className="bg-frame border border-line rounded p-1" aria-label="历史模拟日期" max={maxDate} value={asOf} onChange={e=>setAsOf(e.target.value)}/></label>}</div>}
        {!loaded&&<p className="text-faint">Checking availability…</p>}
        {loaded&&!enabled&&<p className="text-faint">AI analysis is not enabled for this account.</p>}
        {enabled&&simulation&&<p className="mt-2 rounded border border-amber-500/40 p-2 text-xs text-amber-400">历史模拟 · 日周线仅截至所选交易日，匿名日期/指数价格、无工具盲测。历史数据为当前供应商提供的回溯口径（可能事后调整），模型训练记忆也无法完全排除，不能视为严格无未来信息的前瞻成绩。结果与真实分析分开保存，不可发布。文字中若有匿名数值，不用于真实价格，结构化价位已还原。</p>}
        {enabled&&!simulation&&<p className="text-xs text-faint">One combined daily + weekly analysis · Background task, safe to close the page · Research only, no orders or automatic publication.</p>}
        {data.versions.length>0&&<div className="flex flex-wrap items-center gap-2 mt-2 text-xs">
            <label>分析版本 <select className="bg-frame border border-line rounded p-1" aria-label="分析版本" value={mode} onChange={e=>onMode(e.target.value as ChartAiVersionMode,version?.id)}>
                <option value="latest">{simulation?'最近一次模拟':'最新分析'}</option>{!simulation&&<option value="history">历史分析 / 时间分段</option>}<option value="specified">指定版本</option></select></label>
            {mode==='specified'&&<select className="bg-frame border border-line rounded p-1" aria-label="指定分析版本" value={version?.id??''} onChange={e=>onMode('specified',e.target.value)}>{data.versions.map(v=><option key={v.id} value={v.id}>{v.mode==='historical'?'历史截点 '+v.asOf+' · ':v.mode==='scheduled'?'自动分析 '+v.asOf+' · ':''}{(v.finishedAt??v.createdAt).slice(0,19).replace('T',' ')} UTC · {v.comparison?'日+周':v.result?.keyLevels===undefined?'旧版':'单周期'} </option>)}</select>}
            {data.nextCursor&&<button className="btn btn-ghost text-xs" onClick={()=>void load(data.nextCursor!)}>加载更早版本</button>}
            <span className="text-faint">{simulation?'截点后的色带仅为回测参考，不表示预测持续有效；需加载相同来源历史 candles。':mode==='history'?'图表按时间分段；此处展示最新详情。':mode==='specified'?'指定快照仅作对照，不代表之后持续有效。':'价位仅自分析时点向后有效。'}</span>
            </div>}
        {job?.mode==='historical'&&<p className="mt-2 text-xs text-amber-400">模拟截点 {job.asOf} · 实际生成 {(job.finishedAt??job.createdAt).slice(0,19).replace('T',' ')} UTC</p>}
        {job?.mode==='scheduled'&&<p className="mt-2 text-xs text-faint">自动分析 · 截点 {job.asOf} · 实际生成 {(job.finishedAt??job.createdAt).slice(0,19).replace('T',' ')} UTC</p>}
        {snapshot&&<p className="mt-2 text-xs text-faint">{snapshot.source} · {snapshot.count} candles · {snapshot.first} – {snapshot.last} · {snapshot.currency??'Unknown currency'} · {simulation?'日线已收盘；末根周线可能未完成。':'Latest candle may be incomplete.'}</p>}
        {active&&<p role="status" className="mt-2">{data.job?.status==='queued'?'Queued for background worker…':'AI is analyzing daily and weekly snapshots…'} (up to 30 minutes)</p>}
        {(error||history.error||data.job?.error)&&<p role="alert" className="mt-2 text-rose-400">{errors[error||history.error||data.job?.error||'']??'Analysis unavailable. Please try again.'}</p>}
        {history.error&&<button className="btn btn-ghost text-xs" onClick={()=>void load()}>重试读取分析记录</button>}
        {job?.status==='succeeded'&&result&&<div className="mt-3 space-y-2">
            {result.scanSummary?.marketContext&&<div className="rounded border border-line p-2 text-xs space-y-1"><b>市场上下文 · {result.scanSummary.marketContext.asOf}</b><p>SPY {result.scanSummary.marketContext.benchmarkTrend.SPY?.trend??'未知'} · QQQ {result.scanSummary.marketContext.benchmarkTrend.QQQ?.trend??'未知'} · 波动 {result.scanSummary.marketContext.volatilityRegime??'未知'}</p><p>相对 SPY 20/60日 {result.scanSummary.marketContext.relativeStrength.vsSPY20?.toFixed(2)??'—'} / {result.scanSummary.marketContext.relativeStrength.vsSPY60?.toFixed(2)??'—'} pp · 月线 {result.scanSummary.marketContext.monthly?.trend??'未知'}</p>{result.scanSummary.marketContext.divergence.map((d,i)=><p key={i}>{d.timeframe} {d.indicator} {d.direction==='bullish'?'底背离':'顶背离'} · {d.knownAt} · 价格 {d.priceChangePct?.toFixed(2)??'—'}% · 指标 {d.indicatorValues?.map(v=>v.toFixed(2)).join(' → ')??'—'}（证据，不独立发信号）</p>)}{result.scanSummary.marketContext.unavailableReasons.map(x=><p key={x} className="text-faint">{x}</p>)}</div>}
            {job.combinedSummary&&<div className="rounded-md border border-line p-3"><h3 className="font-semibold">多周期综合判断 / Daily + Weekly</h3><p className="mt-1 whitespace-pre-wrap">{job.combinedSummary}</p></div>}
            {(job.validationWarnings?.length||job.comparison?.validationWarnings?.length)?<div role="status" className="rounded border border-amber-500/40 p-2 text-xs text-amber-400">
                {job.validationWarnings?.map(w=><p key={w}>{timeframe==='1d'?'日线':'周线'}：{w}</p>)}
                {job.comparison?.validationWarnings?.map(w=><p key={w}>{job.comparison!.timeframe==='1d'?'日线':'周线'}：{w}</p>)}
                <p>仅显示及保存通过校验的标注；文字分析不代表被剔除价位有效。</p>
            </div>:null}
            <div className="grid gap-2 md:grid-cols-2">
                <div className="rounded border border-line p-3"><h3 className="font-semibold">{timeframe==='1d'?'日线':'周线'}分析 · 当前图表</h3><p className="mt-1 whitespace-pre-wrap">{result.summary}</p></div>
                {job.comparison&&<div className="rounded border border-line p-3"><h3 className="font-semibold">{job.comparison.timeframe==='1d'?'日线':'周线'}分析</h3><p className="text-xs text-faint">{job.comparison.snapshot.count} candles · {job.comparison.snapshot.first} – {job.comparison.snapshot.last}</p><p className="mt-1 whitespace-pre-wrap">{job.comparison.summary}</p><p className="text-xs text-faint">切换对应 K 线周期查看形态、关键价位和交易信号。</p></div>}
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label="AI key levels">{result.keyLevels===undefined?<p className="text-faint text-xs">旧版分析没有结构化关键价位，重新生成可绘图。</p>:result.keyLevels.length===0?<p className="text-faint text-xs">无可验证关键价位。</p>:result.keyLevels.map((level,i)=>{const color={support:'#36b8ad',core_support:'#579ee7',resistance:'#edb34e',upper_resistance:'#e97676'}[level.kind],key=job.id+':'+timeframe+':'+i,enabled=!visibleLevels.includes(key);
                return <button key={key} aria-pressed={enabled} className="rounded-md border p-2 text-start" style={{borderColor:color,backgroundColor:color+'20',opacity:enabled?1:.45}} onClick={()=>onToggleLevel(key)} title={level.reason}><span className="text-xs" style={{color}}>{level.label} · {enabled?'显示中':'已隐藏'}</span><b className="block">{level.low.toFixed(2)}{level.low!==level.high?'–'+level.high.toFixed(2):''}</b><small className="text-faint">{level.reason}</small></button>;
            })}</div>
            <div className="grid gap-2 md:grid-cols-2">
                <div className="rounded border border-line p-3"><h3 className="font-semibold">K-line pattern / K线形态</h3><div className="flex gap-2 my-1"><button className="btn btn-ghost text-xs" aria-pressed={!validity} onClick={()=>setValidity(false)}>形态</button><button className="btn btn-ghost text-xs" aria-pressed={validity} onClick={()=>setValidity(true)}>有效性</button></div>
                    {validity?<ChartPatternValidity job={job}/>:<>
                    {result.schemaVersion===2?<div className="space-y-2 mt-2">
                    {result.scanSummary&&<p className="text-xs text-faint">全扫描 {result.scanSummary.rawCount} · 唯一候选 {result.scanSummary.uniqueCount} · AI 筛选 {result.scanSummary.selectedCount} · 自主发现 {result.scanSummary.discoveryCount??0} · 已完成交易日截至 {result.scanSummary.closedThroughSession??result.scanSummary.closedThrough??'未知'}</p>}
                    <div className="flex gap-2 flex-wrap text-xs"><label>分类 <select aria-label="形态分类" className="bg-frame p-1" value={category} onChange={e=>onPatternFilter?.({...patternFilter,category:e.target.value})}><option value="all">全部</option><option value="trend">趋势</option><option value="consolidation">整理</option><option value="reversal">反转</option><option value="volume">量价</option></select></label><label>状态 <select aria-label="形态状态" className="bg-frame p-1" value={status} onChange={e=>onPatternFilter?.({...patternFilter,status:e.target.value})}><option value="all">全部</option><option value="forming">形成中</option><option value="confirmed">已确认</option><option value="invalidated">已失效</option><option value="ambiguous">歧义</option><option value="expired">过期</option></select></label></div>
                    {!result.patterns?.length&&<p className="text-faint">无已验证形态。</p>}
                    {(result.patterns??[]).filter(p=>(category==='all'||category===p.category)&&(status==='all'||status===p.status)).map((p,i)=>{
                        const key=job.id+':'+timeframe+':'+p.id,visible=patternVisibility[key]??i<3,selected=onPatternFocus?patternFocus===key:selectedPattern===p.id,labels={forming:'形成中',confirmed:'已确认',invalidated:'已失效',ambiguous:'歧义',expired:'过期'};
                        return <div key={p.id} className="rounded border p-2" style={{borderColor:PATTERN_COLORS[p.category]??'#baa0ff',backgroundColor:(PATTERN_COLORS[p.category]??'#baa0ff')+'16'}}>
                         <button className="w-full text-left font-medium" aria-expanded={selected} onClick={()=>{setSelectedPattern(selected?'':p.id);onPatternFocus?.(selected?null:key);if(!visible)onTogglePattern?.(key,true);}}>{p.rank}. {p.label} · {labels[p.status]} · {(p.breakoutDirection??p.direction)==='bullish'?'偏多':(p.breakoutDirection??p.direction)==='bearish'?'偏空':'中性'}</button>
                         <label className="text-xs flex gap-1"><input type="checkbox" checked={visible} onChange={e=>onTogglePattern?.(key,e.target.checked)}/>显示形态</label>
                         {selected&&<div className="text-xs space-y-1 mt-1"><p>{p.startTime} – {p.endTime} · 已知 {p.knownAt} · {p.source==='agent_discovery'?'AI自主发现':'扫描器候选'}</p><p>{p.note}</p><p>确认：{p.direction==='neutral'?'上破或下破边界；':''}{p.trigger.op==='close_above'?'收盘高于':'收盘低于'} {p.trigger.price.toFixed(2)}（{p.trigger.confirmBars}根）</p><p>{p.direction==='neutral'?'下破确认 / 突破后回到边界内失效：':'失效：'}{p.invalidation.op==='touch_above'?'盘中达到 / 高于':p.invalidation.op==='touch_below'?'盘中达到 / 低于':p.invalidation.op==='close_above'?'收盘高于':'收盘低于'} {p.invalidation.price.toFixed(2)}</p>{p.gapEvidence&&<p>缺口幅度 {p.gapEvidence.sizePct.toFixed(2)}% · {p.gapEvidence.atrMultiple.toFixed(2)} ATR</p>}<p>量能：{p.volumeAssessment==='confirmed'?'支持':p.volumeAssessment==='weak'?'证据较弱':'不可用'}</p><p>证据：{p.evidence.join('；')}</p><p>反证：{p.counterEvidence.join('；')}</p><p>锚点：{p.anchors.map(a=>a.time+' @ '+a.price.toFixed(2)).join(' / ')}</p>
                         {job.mode!=='historical'&&<button className="btn btn-ghost" disabled={busy||!!job.savedPatterns?.[p.id]} onClick={()=>void submit('save-pattern',p.id)}>{job.savedPatterns?.[p.id]?'Saved ✓':'确认保存此形态'}</button>}</div>}
                        </div>;
                    })}
                    {!!result.hypotheses?.length&&<details className="text-xs text-amber-400"><summary>未验证探索 ({result.hypotheses.length}) · 不用于信号</summary>{result.hypotheses.map((h,i)=><div key={i}><strong>{h.label}</strong> {h.note} · {h.reason}</div>)}</details>}
                    </div>:result.pattern?<><div className="mt-1">{result.pattern.label} <small>旧版（未通过 V2 形态校验）</small></div><p className="text-xs text-faint whitespace-pre-wrap">{result.pattern.note}</p>
                        <ul className="mt-1 text-xs">{result.pattern.drawings.map((d,i)=><li key={i}>{d.type==='trend_line'?`${d.start.time} @ ${d.start.price} → ${d.end.time} @ ${d.end.price}`:d.type==='price_zone'?`${d.startTime} – ${d.endTime} · ${d.low} – ${d.high}`:`${d.startTime} – ${d.endTime}`}</li>)}</ul>
                        {job.mode!=='historical'&&<button className="btn btn-ghost mt-2" disabled={busy||!!job.savedPattern} onClick={()=>void submit('save-pattern')}>{job.savedPattern?'Saved ✓':'Confirm & save pattern'}</button>}</>:<p className="text-faint">No defensible pattern found.</p>}</>}
                </div>
                <div className="rounded border border-line p-3"><h3 className="font-semibold">Trade signal / 交易信号</h3>
                    {s?<><div className="mt-1 font-semibold">{s.direction}</div><p className="text-xs text-faint whitespace-pre-wrap">{s.rationale}</p>
                        <p className="mt-1 text-xs">Entry: {s.entryPrice??'—'} · Stop: {s.stopLoss??'—'} · Target: {s.takeProfit??'—'}</p>
                        {job.mode!=='historical'&&<button className="btn btn-ghost mt-2" disabled={busy||!!job.savedSignal} onClick={()=>void submit('save-signal')}>{job.savedSignal?'Saved ✓':'Confirm & save signal'}</button>}</>:<p className="text-faint">No defensible signal found.</p>}
                </div>
            </div>
            <p className="text-xs text-faint">Model: {job.model??'Unknown'} · {simulation?'历史模拟永不发布为实时标注。':'AI 版本预览自动保留，不会发布交易信号或形态；确认后才保存为原有图表标注。'}</p>
            {job.mode&&<a className="btn btn-ghost text-xs" href={'/backtest?chartJob='+encodeURIComponent(job.id)+'&timeframe='+timeframe}>{simulation?'查看历史模拟回测':'查看分析前瞻验证'}</a>}
        </div>}
    </section>;
}
