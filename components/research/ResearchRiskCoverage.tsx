'use client';

import type {ResearchRiskCoverage} from '@/lib/research-coverage';
import {publicUrl} from '@/lib/decision-public-research';

const labels:Record<string,string>={
    found:'发现重大事件', 'none-found':'本次未发现', inconclusive:'证据不足 / 未能确认', 'not-applicable':'不适用',
    checked:'已完成覆盖检查', pending:'覆盖检查进行中', partial:'覆盖检查不完整',
    'no-new-candidate':'未发现新增候选', reconciled:'已补充遗漏',
    main:'主研究', recall:'独立遗漏复查', search:'检索', openPage:'原文访问', findInPage:'页内查找', other:'其他工具动作', unknown:'未知动作',
    positive:'正向催化', negative:'负向风险', mixed:'双向影响',
    company:'公司', industry:'行业', country:'国家 / 地区', product:'产品', customer:'客户', supplier:'供应商', regulatory:'监管暴露',
    company_disclosures:'公司公告与披露', industry_competition:'行业与竞争', law_regulation:'立法 / 监管', sanctions_access:'制裁 / 市场准入', material_news:'重大新闻', forward_catalysts:'前瞻催化剂',
    announced:'已宣布', proposed:'提议中', passed:'已通过', enrolled:'已送签', enacted:'已颁布', effective:'已生效', occurred:'已发生', scheduled:'已安排', conditional:'有条件', withdrawn:'已撤回', uncertain:'待确认',
    news:'重大新闻', filings:'公司披露', sanctions:'制裁 / 出口限制', catalysts:'催化剂',
    '30d':'近 30 天','90d':'近 90 天','180d-forward':'未来 180 天',
};
const label=(value:string)=>labels[value]??value;
const box='rounded-lg border border-line bg-frame p-3 min-w-0';
const heading='text-xs font-semibold text-foreground';
function when(value:string|null|undefined){return value||'未核实';}
function safeHttps(value:string|null|undefined){
    return publicUrl(value);
}
function tone(status:string){return ['partial','pending','inconclusive','negative'].includes(status)?'text-warn':status==='positive'||status==='checked'||status==='reconciled'?'text-brand-ink':'text-faint';}
function Status({value}:{value:string}){return <span className={'pill text-xs '+tone(value)}>{label(value)}</span>;}

export default function ResearchRiskCoveragePanel({coverage,origin}:{coverage:ResearchRiskCoverage;origin:string}){
    // Source identities are structural references, not proof of factual claims. Only
    // make a link when the accepted URL also has an actual open-page receipt.
    const opened=new Set(coverage.receipts.filter(r=>r.kind==='openPage').map(r=>safeHttps(r.url)).filter(Boolean));
    const verifiedLink=(source:ResearchRiskCoverage['sources'][number])=>{
        return [source.url,...(source.aliases??[])].map(safeHttps).find((url):url is string=>!!url&&opened.has(url))??null;
    };
    const refs=(ids:string[])=>ids.length?<div className="flex flex-wrap gap-1 mt-1">{ids.map((id,i)=>{
        const source=coverage.sources.find(s=>s.id===id),url=source&&verifiedLink(source);
        return url?<a key={id+i} className="pill text-brand-ink text-xs underline max-w-full break-all" href={url} target="_blank" rel="noreferrer" title={source?.title}>{id} ↗</a>:<span key={id+i} className="pill text-xs text-faint">{id}（未核实链接）</span>;
    })}</div>:null;
    const recalled=new Set(coverage.recall.candidateIds);
    const orderedEvents=[...coverage.events].sort((a,b)=>Number(recalled.has(b.id))-Number(recalled.has(a.id)));
    const counts=['found','none-found','inconclusive','not-applicable'].map(status=>({status,total:coverage.rows.filter(r=>r.status===status).length}));
    const eventCard=(e:ResearchRiskCoverage['events'][number])=><article key={e.id} className={box}>
                    <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="text-xs text-faint break-words">{e.id} · {label(e.category)} · {label(e.status)}</p><h4 className="text-sm font-semibold break-words">{e.identity}</h4>{recalled.has(e.id)&&<span className="text-xs text-brand-ink">独立复查新增候选</span>}</div><Status value={e.direction}/></div>
                    {e.evidencePartial&&<p className="text-xs text-warn mt-1">部分补充来源尚未核实；仅保留实际已核实来源，待复核：{e.missingSourceIds?.join(' · ')}</p>}{e.timingUnverified&&<p className="text-xs text-warn mt-1">已披露事件，但精确发生/里程碑日期尚不明；不计入已核验的完整时间窗。</p>}<div className="grid sm:grid-cols-3 gap-2 text-xs text-faint mt-2"><span>披露 {when(e.disclosedOn)}</span><span>发生 {when(e.occurrenceOn)}</span><span>生效 {when(e.effectiveOn)}</span></div>
                    {e.relativeDeadline&&<div className="text-xs text-warn mt-2 break-words">相对期限：{e.relativeDeadline.baseEvent} 后 {e.relativeDeadline.offsetDays} 天；基准日 {when(e.relativeDeadline.baseDate)}。{!e.relativeDeadline.baseDate?'基准日未确认，不推定日历日期。':''}{refs(e.relativeDeadline.sourceIds)}</div>}
                    <p className="text-sm mt-2 break-words"><b>重大性</b> · {e.materiality}</p><p className="text-sm mt-1 break-words"><b>触发条件</b> · {e.trigger}</p>{refs(e.sourceIds)}
                </article>;
    return <section aria-label="风险与催化剂覆盖" className="panel min-w-0 overflow-hidden">
        <div className="border-b border-line px-4 py-3 flex flex-wrap items-start justify-between gap-2">
            <div><h2 className="font-semibold text-sm">风险与催化剂覆盖检查</h2><p className="text-xs text-faint mt-1">{origin} · 资料截至 {coverage.asOf} · 检查记录 {when(coverage.checkedAt)}</p></div><Status value={coverage.status}/>
        </div>
        <div className="p-3 space-y-3 min-w-0">
            {coverage.status!=='checked'&&<p role="status" className={box+' text-sm text-warn'}>{coverage.status==='pending'?'主报告仍可查看，独立遗漏复查尚未结束。':'研究覆盖不完整：保留已验证的初始报告和尚未确认的缺口。'} 请勿把缺口视作无风险。</p>}
            <p className="text-xs text-faint">覆盖检查用于记录实际检索、原文访问和结构化来源关联；不保证找齐所有事件或证明模型陈述事实正确。“本次未发现”不等于不存在。没有查询文本的回执不会被解释为已核验检索词。每轮最多保留 120 条工具回执、24,000 个检索词字符；回执达到上限时，未保留的检索/原文记录不能支持完整覆盖。</p>
            <p className="text-xs text-faint">按类别与时间窗口统计的检查项数（不是事件数）。</p><div className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="覆盖状态计数">{counts.map(({status,total})=><div key={status} className={box}><p className="text-xs text-faint">{label(status)}</p><b className={'text-lg num '+tone(status)}>{total}</b></div>)}</div>
            <div className={box}><div className="flex flex-wrap items-center justify-between gap-2"><b className={heading}>独立遗漏复查</b><Status value={coverage.recall.status}/></div><p className="text-sm whitespace-pre-wrap break-words mt-2">{coverage.recall.reason||'尚无结果'}</p><p className="text-xs text-faint mt-1">{coverage.recall.candidateIds.length} 个候选事件{typeof coverage.recall.latencyMs==='number'?' · '+Math.round(coverage.recall.latencyMs/1000)+' 秒':''}{coverage.recall.model?' · '+coverage.recall.model:''}</p>{coverage.recall.candidateIds.length>0&&<p className="text-xs text-faint mt-1 break-words">候选事件：{coverage.recall.candidateIds.join(' · ')}</p>}</div>
            <details className={box}><summary className="text-sm cursor-pointer font-medium">覆盖明细与检索回执 ({coverage.rows.length})</summary>
                <div className="grid lg:grid-cols-2 gap-2 mt-3">{coverage.rows.map((r,i)=><div key={r.category+r.window+i} className={box}>
                    <div className="flex flex-wrap justify-between gap-1"><b className="text-sm">{label(r.category)} · {label(r.window)}</b><Status value={r.status}/></div>
                    <p className="text-sm whitespace-pre-wrap break-words mt-2">{r.reason}</p>
                    {r.exposureIds.length>0&&<p className="text-xs text-faint mt-1 break-words">暴露依据：{r.exposureIds.join(' · ')}</p>}
                    {r.eventIds.length>0&&<p className="text-xs text-faint mt-1 break-words">关联事件：{r.eventIds.join(' · ')}</p>}
                    {r.receiptIds.length>0&&<p className="text-xs text-faint mt-1 break-words">工具回执：{r.receiptIds.join(' · ')}</p>}{refs(r.sourceIds)}
                </div>)}</div>
                {!coverage.rows.length&&<p className="text-xs text-faint mt-2">暂无覆盖检查记录。</p>}
            </details>
            <details className={box}><summary className="text-sm cursor-pointer font-medium">业务暴露图 ({coverage.exposures.length})</summary><div className="space-y-2 mt-3">{coverage.exposures.map(e=><div key={e.id} className="border-b border-line pb-2 break-words"><p className="text-xs text-faint">{e.id} · {label(e.kind)}</p><b className="text-sm">{e.name}</b><p className="text-sm mt-1">{e.basis}</p>{refs(e.sourceIds)}</div>)}</div></details>
            <div className="space-y-2"><h3 className={heading}>已记录的重大事件与后续触发条件</h3>
                {orderedEvents.slice(0,4).map(eventCard)}
                {orderedEvents.length>4&&<details className={box}><summary className="text-sm cursor-pointer font-medium">查看其余 {orderedEvents.length-4} 项事件</summary><div className="space-y-2 mt-3">{orderedEvents.slice(4).map(eventCard)}</div></details>}
                {!!coverage.rejectedEvents?.length&&<details className={box}><summary className="text-xs text-warn cursor-pointer">未通过证据边界的候选（非事实） {coverage.rejectedEvents.length}</summary>{coverage.rejectedEvents.map((e,i)=><div key={i} className="text-xs break-words mt-2"><b>{e.identity}</b><p className="text-faint">{label(e.phase)} · {e.reason}</p></div>)}</details>}{!coverage.events.length&&<p className="text-xs text-faint">暂无已记录重大事件，不表示不存在风险。</p>}
            </div>
            {coverage.reconciliation&&<details className={box}><summary className="text-sm cursor-pointer font-medium">遗漏复查后补充</summary><p className="text-sm break-words whitespace-pre-wrap mt-2">{coverage.reconciliation.overviewAddendum}</p>{coverage.reconciliation.riskClaims.map((c,i)=><div key={i} className="mt-2"><span className="text-xs text-faint">{c.kind==='evidence'?'事实依据':c.kind==='inference'?'分析推断':'待核验'}</span><p className="text-sm break-words">{c.statement}</p><p className="text-xs text-faint">关联候选 {c.eventIds.join(' · ')}</p>{refs(c.evidenceIds)}</div>)}{coverage.reconciliation.checks.map((c,i)=><p key={i} className="text-sm mt-1 break-words">• {c}</p>)}</details>}
            <details className={box}><summary className="text-sm cursor-pointer font-medium">原文来源与真实工具回执 ({coverage.sources.length} / {coverage.receipts.length})</summary>
                <div className="space-y-2 mt-3">
                    {coverage.sources.map(s=>{const url=verifiedLink(s);return <div key={s.id} className="border-b border-line pb-2 min-w-0"><div className="text-xs text-faint break-words">{s.id} · {s.publisher} · 发布 {when(s.publishedOn)} · 查阅 {when(s.retrievedAt)}{s.originPhase?' · '+(s.originPhase==='main'?'主报告已核验':'复查原文') :''}{s.documentId?' · '+s.documentId:''}</div>{url?<a href={url} target="_blank" rel="noreferrer" className="text-sm text-brand-ink underline break-all">{s.title} ↗</a>:<p className="text-sm text-warn break-words">{s.title}（无已核实原文链接）</p>}<p className="text-sm break-words whitespace-pre-wrap">{s.finding}</p></div>;})}
                    <div className="max-h-96 overflow-auto space-y-2">{coverage.receipts.map(r=><div key={r.id} className="rounded border border-line p-2 min-w-0 text-xs"><p className="text-faint break-words">{r.id} · {label(r.phase)} · {label(r.kind)} · {when(r.at)}{r.serverItemId?' · item '+r.serverItemId:''}</p>{r.queries.length>0?<ul className="list-disc ps-4 mt-1 break-all">{r.queries.map((q,i)=><li key={i}>{q}</li>)}</ul>:r.kind==='search'&&<p className="text-warn mt-1">工具未返回实际查询文本，无法核实检索词。</p>}{r.url&&<p className="break-all mt-1">{r.url}</p>}</div>)}</div>
                </div>
            </details>
        </div>
    </section>;
}
