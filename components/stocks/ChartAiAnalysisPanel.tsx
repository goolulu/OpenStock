'use client';
import {useEffect,useState,useCallback} from 'react';
import type {ChartAiSelection,ChartAiView} from '@/lib/chart-ai';
import type {ChartPattern} from '@/lib/chart-patterns';
import type {TradeSignal} from '@/lib/services/trade-signals';
type Props=ChartAiSelection&{onPattern:(p:ChartPattern)=>void;onSignal:(s:TradeSignal)=>void};
const errors:Record<string,string>={another_chart_running:'Another chart analysis is running. Try again later.',chart_daily_limit:'Daily analysis limit reached.',chart_data_invalid:'At least 20 valid candles are required.',stale_chart:'A newer candle is available. Generate a fresh analysis.',codex_timeout:'Analysis timed out. Try again.',worker_interrupted:'Worker interrupted. Try again.',chart_invalid_anchors:'AI returned invalid chart anchors. Generate again.',chart_invalid_signal:'AI returned invalid trade levels. Generate again.'};
export default function ChartAiAnalysisPanel({symbol,timeframe,onPattern,onSignal}:Props){
    const [job,setJob]=useState<ChartAiView|null>(null),[enabled,setEnabled]=useState<boolean>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
    const load=useCallback(async(signal?:AbortSignal)=>{
        try{
            const response=await fetch('/api/chart-ai?'+new URLSearchParams({symbol,timeframe}),{cache:'no-store',signal});
            const data=await response.json();if(!response.ok)throw Error(data.error||'chart_request_failed');
            setEnabled(data.enabled);setJob(data.job);
        }catch(e){if(!signal?.aborted)setError(e instanceof Error?e.message:'chart_request_failed');}
    },[symbol,timeframe]);
    useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load]);
    const active=job?.status==='queued'||job?.status==='running';
    useEffect(()=>{if(!active||busy)return;const controller=new AbortController();const timer=setInterval(()=>void load(controller.signal),5000);return()=>{controller.abort();clearInterval(timer);};},[active,busy,load]);
    async function submit(action:'generate'|'save-pattern'|'save-signal'){
        setBusy(true);setError('');
        try{
            const response=await fetch('/api/chart-ai',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,timeframe,action,...(action==='generate'?{}:{jobId:job?.id})})});
            const data=await response.json();if(!response.ok)throw Error(data.error||'chart_request_failed');
            if(action==='generate')setJob(data);else if(action==='save-pattern'){onPattern(data.pattern);setJob(j=>j&&{...j,savedPattern:data.pattern});}else{onSignal(data.signal);setJob(j=>j&&{...j,savedSignal:data.signal});}
        }catch(e){setError(e instanceof Error?e.message:'chart_request_failed');}finally{setBusy(false);}
    }
    const result=job?.result,snapshot=job?.snapshot,s=result?.signal;
    return <section aria-label="AI chart analysis" className="max-h-[42vh] overflow-y-auto border-b border-line bg-surface px-3 py-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><strong>AI K-line analysis / AI K线分析</strong> <span className="text-faint">{symbol} · {timeframe}</span></div>
            <button className="btn btn-ghost" disabled={!enabled||busy||active} onClick={()=>void submit('generate')}>{active?'Analyzing…':job?'Generate again':'Generate'}</button></div>
        {enabled===undefined&&<p className="text-faint">Checking availability…</p>}
        {enabled===false&&<p className="text-faint">AI analysis is not enabled for this account.</p>}
        {enabled&&<p className="text-xs text-faint">Recent real OHLCV · Background task, safe to close the page · Research only, no orders or automatic publication.</p>}
        {snapshot&&<p className="mt-2 text-xs text-faint">{snapshot.source} · {snapshot.count} candles · {snapshot.first} – {snapshot.last} · {snapshot.currency??'Unknown currency'} · Latest candle may be incomplete.</p>}
        {active&&<p role="status" className="mt-2">{job?.status==='queued'?'Queued for background worker…':'AI is analyzing the snapshot…'} (up to 30 minutes)</p>}
        {(error||job?.error)&&<p role="alert" className="mt-2 text-rose-400">{errors[error||job?.error||'']??'Analysis unavailable. Please try again.'}</p>}
        {job?.status==='succeeded'&&result&&<div className="mt-3 space-y-2">
            <p className="whitespace-pre-wrap">{result.summary}</p>
            <div className="grid gap-2 md:grid-cols-2">
                <div className="rounded border border-line p-3"><h3 className="font-semibold">K-line pattern / K线形态</h3>
                    {result.pattern?<><div className="mt-1">{result.pattern.label}</div><p className="text-xs text-faint whitespace-pre-wrap">{result.pattern.note}</p>
                        <ul className="mt-1 text-xs">{result.pattern.drawings.map((d,i)=><li key={i}>{d.type==='trend_line'?`${d.start.time} @ ${d.start.price} → ${d.end.time} @ ${d.end.price}`:d.type==='price_zone'?`${d.startTime} – ${d.endTime} · ${d.low} – ${d.high}`:`${d.startTime} – ${d.endTime}`}</li>)}</ul>
                        <button className="btn btn-ghost mt-2" disabled={busy||!!job.savedPattern} onClick={()=>void submit('save-pattern')}>{job.savedPattern?'Saved ✓':'Confirm & save pattern'}</button></>:<p className="text-faint">No defensible pattern found.</p>}
                </div>
                <div className="rounded border border-line p-3"><h3 className="font-semibold">Trade signal / 交易信号</h3>
                    {s?<><div className="mt-1 font-semibold">{s.direction}</div><p className="text-xs text-faint whitespace-pre-wrap">{s.rationale}</p>
                        <p className="mt-1 text-xs">Entry: {s.entryPrice??'—'} · Stop: {s.stopLoss??'—'} · Target: {s.takeProfit??'—'}</p>
                        <button className="btn btn-ghost mt-2" disabled={busy||!!job.savedSignal} onClick={()=>void submit('save-signal')}>{job.savedSignal?'Saved ✓':'Confirm & save signal'}</button></>:<p className="text-faint">No defensible signal found.</p>}
                </div>
            </div>
            <p className="text-xs text-faint">Model: {job.model??'Unknown'} · Preview is not saved to chart until confirmed separately.</p>
        </div>}
    </section>;
}
