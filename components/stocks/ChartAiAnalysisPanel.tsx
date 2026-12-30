'use client';
import {useState} from 'react';
import type {ChartAiSelection,ChartAiView,ChartAiVersionMode} from '@/lib/chart-ai';
import type {ChartPattern} from '@/lib/chart-patterns';
import type {TradeSignal} from '@/lib/services/trade-signals';
import {lastCompletedDay} from '@/lib/backtest';
import type {useChartAiHistory} from './use-chart-ai-history';
type Props=ChartAiSelection&{simulation?:boolean;onSimulation?:(simulation:boolean)=>void;onPattern:(p:ChartPattern)=>void;onSignal:(s:TradeSignal)=>void;history:ReturnType<typeof useChartAiHistory>;version:ChartAiView|null;mode:ChartAiVersionMode;onMode:(mode:ChartAiVersionMode,id?:string)=>void;visibleLevels:readonly string[];onToggleLevel:(key:string)=>void;};
const errors:Record<string,string>={chart_invalid_date:'请选择已完成的美股交易日（纽约时间），不能选择未来、当天或非交易日。',chart_historical_data_unavailable:'无法获得该日期完整的美股/ETF历史数据，未进行模拟。',historical_publish_forbidden:'历史模拟不能发布为实时交易信号或形态。',another_chart_running:'Another chart analysis is running. Try again later.',rate_limited:'Too many requests. Wait a moment and try again.',chart_data_invalid:'Both daily and weekly history need at least 20 valid candles.',stale_chart:'A newer candle is available. Generate a fresh analysis.',codex_timeout:'Analysis timed out. Try again.',worker_interrupted:'Worker interrupted. Try again.',chart_invalid_anchors:'AI returned invalid chart anchors. Generate again.',chart_invalid_signal:'AI returned invalid trade levels. Generate again.',chart_invalid_levels:'AI returned invalid key levels. Generate again.'};
export default function ChartAiAnalysisPanel({symbol,timeframe,onPattern,onSignal,history,version,mode,onMode,visibleLevels,onToggleLevel,simulation=false,onSimulation}:Props){
    const [busy,setBusy]=useState(false),[error,setError]=useState('');
    const maxDate=lastCompletedDay(new Date()),[asOf,setAsOf]=useState(maxDate);
    const {data,loaded,active,load,update}=history,job=version??data.job,enabled=data.enabled;
    async function submit(action:'generate'|'save-pattern'|'save-signal'){
        setBusy(true);setError('');
        try{
            const response=await fetch('/api/chart-ai',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,timeframe,action:action==='generate'&&simulation?'generate-historical':action,...(action==='generate'?(simulation?{asOf}:{}):{jobId:job?.id})})});
            const data=await response.json();if(!response.ok)throw Error(data.error||'chart_request_failed');
            if(action==='generate'){update(data,true);onMode('latest');}else if(action==='save-pattern'&&job){onPattern(data.pattern);update({...job,savedPattern:data.pattern},false);}else if(job){onSignal(data.signal);update({...job,savedSignal:data.signal},false);}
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
                <div className="rounded border border-line p-3"><h3 className="font-semibold">K-line pattern / K线形态</h3>
                    {result.pattern?<><div className="mt-1">{result.pattern.label}</div><p className="text-xs text-faint whitespace-pre-wrap">{result.pattern.note}</p>
                        <ul className="mt-1 text-xs">{result.pattern.drawings.map((d,i)=><li key={i}>{d.type==='trend_line'?`${d.start.time} @ ${d.start.price} → ${d.end.time} @ ${d.end.price}`:d.type==='price_zone'?`${d.startTime} – ${d.endTime} · ${d.low} – ${d.high}`:`${d.startTime} – ${d.endTime}`}</li>)}</ul>
                        {job.mode!=='historical'&&<button className="btn btn-ghost mt-2" disabled={busy||!!job.savedPattern} onClick={()=>void submit('save-pattern')}>{job.savedPattern?'Saved ✓':'Confirm & save pattern'}</button>}</>:<p className="text-faint">No defensible pattern found.</p>}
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
