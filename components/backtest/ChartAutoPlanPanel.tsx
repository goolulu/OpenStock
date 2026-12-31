'use client';
import {useCallback,useEffect,useState} from 'react';
import Link from 'next/link';
import {getStudy} from './PatternStudyPanel';
import {RefreshCw,Save,CalendarClock} from 'lucide-react';
import {autoPlanInput,emptyAutoPlan,type AutoList,type AutoPlan,type AutoRun,type AutoPlanInput} from '@/lib/chart-auto-plan';
const sources=[['holdings','IBKR 持仓（含美股期权标的）'],['watchlist','星标自选股'],['explicit','指定股票池']] as const;
const statusText:Record<AutoRun['status'],string>={waiting:'等待数据 / 排队',dispatching:'检查最终日K',submitted:'分析已入队',running:'Codex 分析中',succeeded:'已完成',failed:'失败',skipped:'已跳过'};
const explanation=(code:string)=>({holdings_missing:'没有可用 IBKR 持仓报表',awaiting_close_print:'等待最终收盘报价',awaiting_daily_bar:'等待完整当日日K',daily_bar_mismatch:'行情不一致',missing_daily_history:'历史交易日缺失',market_provider_unavailable:'行情服务暂不可用',unsupported_or_missing_us_equity:'不支持的非美股 / ETF 或缺少标的元数据',chart_data_invalid:'日周线数据不足或无效',dispatch_window_closed:'提交窗口已结束，不补造预测',plan_paused:'自动分析已暂停',session_closed:'会话已结束或暂停',another_chart_running:'已有分析任务，稍后重试',dispatcher_interrupted:'服务重启，等待恢复',analysis_dispatch_failed:'分析提交暂时失败',revision_conflict:'设置已在其它设备更新，请刷新后保存',storage_unavailable:'服务暂不可用',invalid_request:'设置格式有误',invalid_symbol:'股票代码格式有误',enter_symbols:'请填写指定股票',select_source:'请选择股票来源'}[code]??(code.startsWith('holdings_stale:')?'IBKR 持仓数据过旧：'+code.slice(15):code.startsWith('unsupported_symbol:')?'不支持代码：'+code.slice(19):code));
const field='w-full rounded-lg border border-line bg-frame p-2 text-sm';
const dateText=(iso?:string|null)=>iso?iso.slice(0,16).replace('T',' ')+' UTC':'—';
export default function ChartAutoPlanPanel(){
    const [study,setStudy]=useState<{pending:number;scored:number;unscorable:number;nextDue:string|null}|null>(null);
    useEffect(()=>{const c=new AbortController();const load=()=>void getStudy({cohort:'prospective',timeframe:'1d',window:'20'},c.signal).then(r=>setStudy(r.checkpoints??null)).catch(()=>{});load();const timer=setInterval(load,60_000);return()=>{clearInterval(timer);c.abort();};},[]);
    const [data,setData]=useState<AutoList|null>(null),[draft,setDraft]=useState<AutoPlan>(emptyAutoPlan),[symbols,setSymbols]=useState(''),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[disabled,setDisabled]=useState(false),[paged,setPaged]=useState(false);
    const apply=useCallback((p:AutoPlan)=>{setDraft(p);setSymbols(p.symbols.join(', '));setDirty(false);},[]);
    const load=useCallback(async(before?:string,refreshDraft=false)=>{
        try{
            const r=await fetch('/api/chart-auto-plan'+(before?'?before='+encodeURIComponent(before):''),{cache:'no-store'});
            const x=await r.json();
            if(!r.ok)throw Error(x.error??'storage_unavailable');
            if(!x.enabled){setDisabled(true);return;}
            setData(old=>before&&old?{...x,runs:[...old.runs,...x.runs]}:x);setPaged(!!before);
            if(refreshDraft)apply(x.plan);
        }catch(e){setError(explanation(e instanceof Error?e.message:'storage_unavailable'));}
    },[apply]);
    useEffect(()=>{void load(undefined,true);},[load]);
    useEffect(()=>{if(dirty||busy||disabled||paged)return;const id=setInterval(()=>void load(undefined,!dirty),15_000);return ()=>clearInterval(id);},[dirty,busy,disabled,paged,load]);
    function edit(p:Partial<AutoPlan>){setDraft(d=>({...d,...p}));setDirty(true);setNotice('');}
    async function save(){
        const p=autoPlanInput.safeParse({enabled:draft.enabled,sources:draft.sources,symbols:symbols.split(/[,，\s]+/).filter(Boolean),revision:draft.revision});
        if(!p.success){setError(explanation(p.error.issues[0]?.message??'invalid_request'));return;}
        setBusy(true);setError('');
        try{
            const r=await fetch('/api/chart-auto-plan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p.data satisfies AutoPlanInput)});
            const x=await r.json();if(!r.ok)throw Error(x.error??'storage_unavailable');
            apply(x.plan);setNotice(x.plan.enabled?'已保存自动分析计划。':'已暂停自动分析。');await load();
        }catch(e){setError(explanation(e instanceof Error?e.message:'storage_unavailable'));}finally{setBusy(false);}
    }
    if(disabled)return <p className="rounded-lg border border-line p-4 text-faint text-sm">当前账户未配置 Codex 自动分析权限。</p>;
    return <div className="space-y-3">
        <div className="rounded-lg border border-line bg-card p-4 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2"><div><h2 className="font-semibold flex items-center gap-2"><CalendarClock className="size-5 text-brand-ink"/> 自动日K + 周K分析</h2><p className="text-xs text-faint">每日收盘后自动生成并冻结原始分析，供独立前瞻验证使用。</p></div><span className={'text-sm '+(data?.plan.enabled?'text-brand-ink':'text-faint')}>{data?.plan.enabled?'计划已启用':'计划未启用'}</span></div>
            {error&&<p role="alert" className="text-sm text-warn">{error}</p>}{notice&&<p role="status" className="text-sm text-brand-ink">{notice}</p>}
            {!data?<p className="text-sm text-faint">加载中…</p>:<>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.enabled} onChange={e=>edit({enabled:e.target.checked})} disabled={busy}/> 启用每日自动分析计划</label>
                <div className="grid md:grid-cols-3 gap-2">{sources.map(([key,label])=><label key={key} className="rounded-lg border border-line bg-frame p-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.sources.includes(key)} onChange={e=>edit({sources:e.target.checked?[...draft.sources,key]:draft.sources.filter(s=>s!==key)})} disabled={busy}/>{label}</label>)}</div>
                {draft.sources.includes('explicit')&&<label className="block text-xs text-faint">股票代码 · 逗号或空格分隔<input className={field} value={symbols} placeholder="V, AMZN, SPY, QQQ" onChange={e=>{setSymbols(e.target.value);setDirty(true);setNotice('');}} disabled={busy}/></label>}
                <div className="rounded-lg bg-frame border border-line p-3 text-xs text-faint space-y-1"><p>交易日 18:00 纽约时间开始，次日 09:25 前允许提交；节假日不生成。先核验最新完整行情，再由后台逐个排队。每个交易日的股票池在批次建立时固定，之后修改来源从下个未建立批次起生效。</p><p>失败数据会自动延时重试；未赶上窗口的股票标记跳过，不补造过去的预测。模型失败保留记录。暂停不打断已提交的分析。不自动下单或确认图表标注。</p><p>当前只支持 USD 美股和 ETF；自动计划没有应用每日推理上限，分析使用你的 Codex 配额。</p></div>
                <div className="flex flex-wrap gap-2 items-center"><button className="btn btn-primary" disabled={busy||!dirty} onClick={()=>void save()}><Save className="size-4"/> 保存设置</button><button className="btn btn-ghost" disabled={busy} onClick={()=>{setError('');setNotice('');void load(undefined,true);}}><RefreshCw className="size-4"/> 刷新</button><span className="text-xs text-faint">最后更新 {dateText(data.plan.updatedAt)}</span></div>
            </>}
        </div>
        <div className="rounded-lg border border-line bg-card p-4 space-y-2"><h3 className="font-semibold">计划批次</h3>{study&&<p className="text-xs text-faint">形态验证（20交易日）：未成熟 {study.pending} · 已评分 {study.scored} · 不可评 {study.unscorable} · 下一批到期 {study.nextDue??"—"}</p>}
            {!data?.batches.length&&<p className="text-sm text-faint">尚无批次。启用后等待下一个收盘检查窗口。</p>}
            {data?.batches.map(b=><details key={b.session} className="rounded-lg border border-line bg-frame p-2 text-sm"><summary className="cursor-pointer">{b.session} · {b.symbols.length} 只 · {b.closedAt?'窗口已关闭':'处理中'}</summary><p className="mt-2 text-xs break-all">{b.symbols.join(', ')||'股票池为空'}</p>{b.holdingsDate&&<p className="text-xs text-faint">持仓报表日 {b.holdingsDate}</p>}{b.warnings.map(w=><p className="text-xs text-warn" key={w}>{explanation(w)}</p>)}</details>)}
        </div>
        <div className="rounded-lg border border-line bg-card p-4 space-y-2"><h3 className="font-semibold">任务执行历史</h3><p className="text-xs text-faint">生成时刻以真实完成时间为准；完成后独立登记到回测，不计入历史模拟样本。</p><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-faint border-b border-line">{['股票 / 数据日','状态','检查次数','上次状态更新时间','完成时刻 / 结果'].map(t=><th key={t} className="py-2 pr-3">{t}</th>)}</tr></thead><tbody>{data?.runs.map(r=><tr className="border-b border-line" key={r.id}><td className="py-2 pr-3"><Link className="text-brand-ink" href={'/stocks/'+encodeURIComponent(r.symbol)}>{r.symbol}</Link><span className="block text-xs text-faint">{r.session}</span></td><td className="py-2 pr-3"><span className={r.status==='succeeded'?'text-brand-ink':r.status==='failed'||r.status==='skipped'?'text-warn':'text-faint'}>{statusText[r.status]}</span>{r.lastError&&r.status!=='succeeded'&&<span className="block text-xs text-faint">{explanation(r.lastError)}</span>}</td><td className="py-2 pr-3">{r.attempts}</td><td className="py-2 pr-3 text-xs">{dateText(r.updatedAt)}</td><td className="py-2 pr-3 text-xs">{dateText(r.finishedAt)}{r.jobId&&r.status==='succeeded'&&<Link className="block text-brand-ink" href={'/backtest?chartJob='+encodeURIComponent(r.jobId)+'&timeframe=1d'}>查看验证 →</Link>}</td></tr>)}</tbody></table></div>{!data?.runs.length&&<p className="text-faint text-sm">尚无自动分析任务。</p>}{data?.nextCursor&&<button className="btn btn-ghost" onClick={()=>void load(data.nextCursor??undefined)}>加载更多</button>}</div>
    </div>;
}
