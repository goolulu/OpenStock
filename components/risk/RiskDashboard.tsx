'use client';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ShieldCheck,RefreshCw,Settings2,ArrowRight,AlertTriangle,Info} from 'lucide-react';
import Link from 'next/link';
import Panel from '@/components/Panel';
import {cn} from '@/lib/utils';
import {DEFAULT_RISK_LIMITS,RISK_RULES,RISK_WINDOWS,stressTest,validateRiskLimits,validateStressInput,type RiskBenchmark,type RiskStatus,type RiskWindow,type RiskDrawdownPoint,type StressInput} from '@/lib/portfolio-risk';
import type {RiskDashboardData} from '@/lib/services/portfolio-risk';
import {RiskV03Overview,RiskConcentration,RiskStaticContribution,RiskStopDetails,RiskDerivatives} from './RiskV03Panels';
import type {StaticRiskWindow} from '@/lib/portfolio-risk-v03';

const navs=[['overview','Overview · 风险总览'],['exposure','Exposure · 风险敞口'],['correlation','Correlation & Drawdown · 相关性与回撤'],['stress','Stress test · 压力测试'],['limits','Limits & Alerts · 限额与告警']] as const;
type View=typeof navs[number][0];
const statusLabels:Record<RiskStatus,string>={normal:'正常',warning:'预警',breach:'超限',unknown:'未知'};
const statusStyle=(s:RiskStatus)=>s==='normal'?'text-up':s==='warning'?'text-warn':s==='breach'?'text-down':'text-faint';
const num=(n:number|null|undefined,d=2)=>typeof n==='number'&&Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d}):'—';
const percent=(n:number|null|undefined,d=1)=>typeof n==='number'&&Number.isFinite(n)?num(n,d)+'%':'—';
const money=(n:number|null|undefined,currency:string|null)=>{if(typeof n!=='number'||!Number.isFinite(n))return '—';try{return new Intl.NumberFormat('en-US',{style:'currency',currency:currency??'USD',maximumFractionDigits:2}).format(n);}catch{return num(n);}};
const sign=(v:number|null|undefined)=>v===null||v===undefined?'text-faint':v<0?'text-down':v>0?'text-up':'text-foreground';
const weight=(value:number,nav:number|null)=>nav!==null&&nav>0?100*value/nav:null;
const colors=['#57cdb9','#91a2dc','#d69b5f','#80af7a','#cf88ad','#9b9a90','#7899b0'];
const defaultStress:StressInput={stockShock:-10,sector:'',sectorShock:0};
function KPI({label,value,hint,tone}:{label:string;value:string;hint:string;tone?:string}){return <div className="bento-tile col-span-1 gap-2"><div className="bento-head">{label}</div><div className={cn('num text-xl font-bold tracking-tight break-words',tone)}>{value}</div><p className="text-xs text-faint">{hint}</p></div>;}
function RulePill({status}:{status:RiskStatus}){return <span className={cn('pill',statusStyle(status))}>{statusLabels[status]}</span>;}
function Empty({children}:{children:React.ReactNode}){return <p className="py-6 text-center text-sm text-faint">{children}</p>;}
const tableClass='w-full text-xs text-start [&_th]:py-2 [&_th]:px-2 [&_th]:text-faint [&_th]:font-medium [&_th]:text-start [&_td]:px-2 [&_td]:py-2 [&_tr]:border-b [&_tr]:border-line [&_tbody_tr:last-child]:border-0';
const DRAW_HEIGHT=208,DRAW_LEFT=52,DRAW_RIGHT=12,DRAW_TOP=15,DRAW_BOTTOM=166;
function DrawdownChart({points,bench,benchmark}:{points:RiskDrawdownPoint[];bench:RiskDrawdownPoint[];benchmark:RiskBenchmark}){
    const [offset,setOffset]=useState(0),[hover,setHover]=useState<number|null>(null),[scale,setScale]=useState(100),[width,setWidth]=useState(565);
    const svg=useRef<SVGSVGElement>(null),drag=useRef<{x:number;offset:number;pixelsPerPoint:number}|null>(null),hasPoints=points.length>0;
    useEffect(()=>{setOffset(0);setHover(null);drag.current=null;},[points]);
    // A fixed-height SVG with a 565px viewBox letterboxes on wide panels.
    // Keep one CSS-pixel coordinate space for the path, labels, pointer and slider.
    useLayoutEffect(()=>{
        const element=svg.current;if(!element)return;
        const measure=()=>{const w=element.getBoundingClientRect().width;if(w>0)setWidth(w);};
        measure();
        const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(measure):null;
        observer?.observe(element);window.addEventListener('resize',measure);
        return()=>{observer?.disconnect();window.removeEventListener('resize',measure);};
    },[hasPoints]);
    const plotWidth=Math.max(1,width-DRAW_LEFT-DRAW_RIGHT),plotEnd=DRAW_LEFT+plotWidth;
    const maxVisible=Math.max(2,Math.round(points.length*scale/100)),maxOffset=Math.max(0,points.length-maxVisible),back=Math.min(offset,maxOffset);
    const shown=points.slice(Math.max(0,points.length-back-maxVisible),points.length-back);
    const byDate=new Map(bench.map(p=>[p.date,p.value]));const bp=shown.map(p=>({date:p.date,value:byDate.get(p.date)??null}));
    const vals=[...shown,...bp].flatMap(p=>p.value===null?[]:[p.value]),minimum=Math.min(-.1,...vals)*1.1;
    const x=(i:number)=>DRAW_LEFT+plotWidth*(shown.length<2?.5:i/(shown.length-1)),y=(v:number)=>DRAW_TOP+(DRAW_BOTTOM-DRAW_TOP)*v/minimum;
    const path=(p:RiskDrawdownPoint[])=>{let move=true;return p.map((v,i)=>{if(v.value===null){move=true;return '';}const cmd=move?'M':'L';move=false;return cmd+x(i)+' '+y(v.value);}).join(' ');};
    const selected=hover!==null?shown[hover]:undefined;
    const pointerX=(clientX:number,element:SVGSVGElement)=>{const box=element.getBoundingClientRect();return box.width>0?(clientX-box.left)*width/box.width:null;};
    if(!hasPoints)return <Empty>暂无可用现金流调整后的组合收益历史。</Empty>;
    return <div>
        <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-faint"><span>拖动时间轴 / 缩放查看历史 · 鼠标查看日期与回撤</span><label className="flex items-center gap-2">Zoom <input aria-label="Chart zoom" type="range" min="25" max="100" step="5" value={scale} onChange={e=>{const next=Number(e.target.value);setScale(next);setOffset(v=>Math.min(v,Math.max(0,points.length-Math.max(2,Math.round(points.length*next/100)))));setHover(null);drag.current=null;}} className="accent-brand w-20"/></label></div>
        <svg ref={svg} className="block h-52 w-full cursor-crosshair touch-none select-none" viewBox={`0 0 ${width} ${DRAW_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label="Portfolio drawdown history"
             onPointerDown={e=>{const local=pointerX(e.clientX,e.currentTarget),box=e.currentTarget.getBoundingClientRect();if(local===null||local<DRAW_LEFT||local>plotEnd||!maxOffset)return;drag.current={x:e.clientX,offset:back,pixelsPerPoint:plotWidth*box.width/width/Math.max(1,shown.length-1)};setHover(null);e.currentTarget.setPointerCapture?.(e.pointerId);}}
             onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}
             onLostPointerCapture={()=>{drag.current=null;}}
             onPointerLeave={()=>{if(!drag.current)setHover(null);}}
             onPointerMove={e=>{if(drag.current){const change=(e.clientX-drag.current.x)/drag.current.pixelsPerPoint;setOffset(Math.max(0,Math.min(maxOffset,Math.round(drag.current.offset+change))));setHover(null);}else{const local=pointerX(e.clientX,e.currentTarget);if(local===null||local<DRAW_LEFT||local>plotEnd){setHover(null);return;}const i=Math.round((local-DRAW_LEFT)/plotWidth*(shown.length-1));setHover(Math.max(0,Math.min(shown.length-1,i)));}}}>
            {[0,.5,1].map(t=><g key={t}><line x1={DRAW_LEFT} x2={plotEnd} y1={y(minimum*t)} y2={y(minimum*t)} stroke="var(--line)"/><text x="4" y={y(minimum*t)+4} fill="var(--faint)" fontSize="10">{num(t===0?0:minimum*t,1)}%</text></g>)}
            <path d={path(shown)} fill="none" stroke="var(--brand)" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
            {bench.length>0&&<path d={path(bp)} fill="none" stroke="var(--faint)" strokeDasharray="5 4" strokeWidth="1.4" vectorEffect="non-scaling-stroke"/>}
            {shown.length===1&&<text x={x(0)} textAnchor="middle" y="190" fontSize="10" fill="var(--faint)">{shown[0].date}</text>}
            {shown.length>1&&<><text x={DRAW_LEFT} y="190" fontSize="10" fill="var(--faint)">{shown[0].date}</text><text textAnchor="end" x={plotEnd} y="190" fontSize="10" fill="var(--faint)">{shown.at(-1)?.date}</text></>}
            {selected&&hover!==null&&<g><line x1={x(hover)} x2={x(hover)} y1="8" y2={DRAW_BOTTOM+3} stroke="var(--brand-ink)" strokeDasharray="3 3"/>{selected.value!==null&&<circle cx={x(hover)} cy={y(selected.value)} r="4" fill="var(--brand)"/>}</g>}
        </svg>
        <div className="flex flex-wrap gap-4 text-xs"><span className="text-brand-ink">━ Portfolio</span>{bench.length>0&&<span className="text-faint">┄ {benchmark}</span>}<span className="mono">{selected?selected.date+' · '+percent(selected.value,2)+(byDate.has(selected.date)?' · '+benchmark+' '+percent(byDate.get(selected.date),2):''):'缺失区间不连线'}</span></div>
        <div className="mt-2" style={{marginLeft:DRAW_LEFT/width*100+'%',marginRight:DRAW_RIGHT/width*100+'%'}}><input aria-label="Chart time axis" aria-valuetext={shown.length?`${shown[0].date} – ${shown.at(-1)?.date}`:undefined} type="range" min="0" max={maxOffset} value={maxOffset-back} disabled={!maxOffset} onChange={e=>{setOffset(maxOffset-Number(e.target.value));setHover(null);drag.current=null;}} className="block w-full accent-brand"/></div>
    </div>;
}
function CorrelationMatrix({rows}:{rows:RiskDashboardData['matrix']}){
    if(!rows.length)return <Empty>尚无可核实的持仓历史行情。</Empty>;
    return <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-1 text-center text-xs num"><thead><tr><th></th>{rows.map(r=><th key={r.symbol} className="font-medium text-faint mono">{r.symbol}</th>)}</tr></thead>
        <tbody>{rows.map(row=><tr key={row.symbol}><th className="font-medium text-faint mono text-start">{row.symbol}</th>{row.cells.map(cell=><td key={cell.symbol} title={row.symbol+' / '+cell.symbol+' · '+cell.samples+' aligned intervals · '+(row.date||'no adjusted data')} className="rounded py-2 px-1" style={{background:cell.correlation===null?'var(--frame)':cell.correlation>=0?'color-mix(in oklch, var(--brand) '+Math.round(10+50*cell.correlation)+'%, var(--card))':'color-mix(in oklch, var(--down) '+Math.round(10-50*cell.correlation)+'%, var(--card))'}}>{num(cell.correlation,2)}</td>)}</tr>)}</tbody></table>
        <p className="mt-2 text-xs text-faint">同一交易区间的复权收益 Pearson；每组至少 30 个匹配样本。悬停查看样本数。其他币种不使用未换汇收益，不用零填补缺失。</p>
    </div>;
}
function ExposureBreakdown({data,kind='asset'}:{data:RiskDashboardData;kind?:'asset'|'currency'|'sector'}){
    const rows=kind==='asset'?data.exposure.byAsset:kind==='currency'?data.exposure.byCurrency:data.exposure.bySector;
    const nav=data.exposure.nav,gross=rows.reduce((s,r)=>s+r.gross,0);let running=0;
    const segments=rows.map((r,i)=>{const old=running;running+=gross?100*r.gross/gross:0;return colors[i%colors.length]+' '+old+'% '+running+'%';});
    if(!rows.length)return <Empty>尚无可换算到基准币的持仓。</Empty>;
    return <div className="flex items-center gap-4 flex-wrap">
        <div className="relative grid shrink-0 place-items-center rounded-full size-28" style={{background:gross>0?'conic-gradient('+segments.join(',')+')':'var(--frame)'}}><div className="absolute inset-[12px] grid content-center text-center rounded-full bg-card"><b className="num text-lg">{percent(weight(gross,nav))}</b><span className="text-[10px] text-faint">Known gross / NAV</span></div></div>
        <div className="min-w-[150px] flex-1 space-y-2">{rows.map((r,i)=><div key={r.label} className="grid grid-cols-[9px_minmax(0,1fr)_auto_auto] gap-2 items-center text-xs"><span className="size-2 rounded-sm" style={{background:colors[i%colors.length]}}/><span className="truncate" title={r.label}>{r.label}</span><span className="font-medium num">{money(r.gross,data.currency)}</span><b className="num">{percent(weight(r.gross,nav))}</b></div>)}</div>
        <p className="basis-full text-xs text-faint border-t border-line pt-2">证券绝对市值构成；现金单列，不将净敞口或保证金等同于总风险。</p>
    </div>;
}
function Concentration({data,open}:{data:RiskDashboardData;open:()=>void}){
    return <div className="space-y-3">{data.rules.filter(r=>['singleStock','topThree','industry','cash'].includes(r.key)).map(r=><div key={r.key}><div className="flex justify-between items-center text-xs"><span>{r.label}</span><span className={cn('num',statusStyle(r.status))}>{percent(r.value)} / {percent(r.threshold)}</span></div><div className="h-1.5 rounded bg-hover mt-2 overflow-hidden"><div className={cn('h-full rounded',r.status==='breach'?'bg-down':r.status==='warning'?'bg-warn':'bg-brand')} style={{width:r.value===null?'0%':Math.min(100,Math.max(0,r.threshold>0?r.value/r.threshold*100:100))+'%'}}/></div></div>)}<button onClick={open} className="btn btn-ghost text-brand-ink">查看限额与告警 <ArrowRight className="size-3"/></button><p className="text-xs text-faint">行业集中度仅计算确认的直接股票发行人，没有 ETF 穿透时不推断行业。</p></div>;
}
function ExposureTable({data}:{data:RiskDashboardData}) {
    const [sort,setSort]=useState<'gross'|'symbol'>('gross');
    const positions=[...(data.positions??[])].sort((a,b)=>sort==='symbol'?a.symbol.localeCompare(b.symbol):a.value===null?1:b.value===null?-1:Math.abs(b.value)-Math.abs(a.value));
    if(data.positions===null)return <Empty>持仓报告尚未导入或不可用。</Empty>;
    return <div className="overflow-x-auto"><div className="row flex items-center justify-end mb-2"><button className="btn btn-ghost text-xs" onClick={()=>setSort(sort==='gross'?'symbol':'gross')}>Sort: {sort==='gross'?'Absolute market value':'Symbol'}</button></div><table className={tableClass}><thead><tr><th>证券</th><th>类型 / 方向</th><th>行业 / 板块</th><th>币种</th><th>有符号市值 (Base)</th><th>净敞口 / NAV</th></tr></thead><tbody>{positions.map(p=><tr key={p.id}><td>{p.appSymbol&&p.kind==='Stock'?<Link href={'/stocks/'+encodeURIComponent(p.appSymbol)} className="mono text-brand-ink">{p.symbol}</Link>:<b className="mono">{p.symbol}</b>}</td><td>{p.kind} <span className={p.quantity>0?'text-up':'text-down'}>{p.quantity>0?'Long':'Short'}</span></td><td>{p.kind==='Stock'?p.sector??'未知':p.kind==='ETF / fund'?'未穿透':'未建模'}{p.industry?' / '+p.industry:''}</td><td className="mono">{p.currency}</td><td className={cn('num',sign(p.value))}>{money(p.value,data.currency)}</td><td className="num">{percent(p.weight)}</td></tr>)}</tbody></table>{!positions.length&&<Empty>当前报告无证券持仓。</Empty>}</div>;
}
function StressPanel({data}:{data:RiskDashboardData}){
    const sectors=data.exposure.bySector.filter(r=>r.label!=='Unknown direct-stock sector').map(r=>r.label);
    const [inputs,setInputs]=useState({stockShock:'-10',sector:'',sectorShock:'0'});
    const [applied,setApplied]=useState<StressInput>(defaultStress);
    const [error,setError]=useState('');
    const result=useMemo(()=>stressTest(data.positions,data.exposure.nav,applied),[data.positions,data.exposure.nav,applied]);
    function applyPreset(kind:'stock'|'sector'|'joint'){
        const p={stockShock:kind==='sector'?0:-10,sector:sectors.find(x=>x.toLowerCase().includes('technology'))??sectors[0]??'',sectorShock:kind==='stock'?0:-25};
        setInputs({stockShock:String(p.stockShock),sector:p.sector,sectorShock:String(p.sectorShock)});setApplied(p);
    }
    function apply(){
        const valid=validateStressInput({stockShock:inputs.stockShock.trim()===''?NaN:Number(inputs.stockShock),sector:inputs.sector,sectorShock:inputs.sectorShock.trim()===''?NaN:Number(inputs.sectorShock)});
        if(!valid||(valid.sectorShock!==0&&!sectors.includes(valid.sector))){setError('冲击必须在 −100% 至 +100%，且行业冲击须选择已核实板块。');return;}
        setError('');setApplied(valid);
    }
    return <>
        <div className="rounded-lg border border-line bg-frame px-3 py-2 text-sm text-muted">静态持仓压力测试，不预测概率。以持仓报告中的基准币市值估计直接股票损失，汇率不变；未穿透 ETF、短债、期权 Greeks、利率、流动性和保证金均未建模。</div>
        <div className="grid gap-3 xl:grid-cols-2">
            <Panel title="情景参数" sub="Scenario inputs"><div className="flex flex-wrap gap-2 mb-4"><button className="btn btn-ghost" onClick={()=>applyPreset('stock')}>股票整体 −10%</button><button className="btn btn-ghost" disabled={!sectors.length} onClick={()=>applyPreset('sector')}>行业 −25%</button><button className="btn btn-ghost" disabled={!sectors.length} onClick={()=>applyPreset('joint')}>联合冲击</button></div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2"><label className="text-xs text-faint">股票整体冲击 (%)<input className="h-9 w-full mt-1 rounded-lg border border-line bg-frame px-2 text-foreground num" type="number" min={-100} max={100} value={inputs.stockShock} onChange={e=>setInputs({...inputs,stockShock:e.target.value})}/></label><label className="text-xs text-faint">附加板块<select className="h-9 w-full mt-1 rounded-lg border border-line bg-frame px-2 text-foreground" value={inputs.sector} onChange={e=>setInputs({...inputs,sector:e.target.value})}><option value="">None</option>{sectors.map(s=><option key={s}>{s}</option>)}</select></label><label className="text-xs text-faint">附加冲击 (%)<input className="h-9 w-full mt-1 rounded-lg border border-line bg-frame px-2 text-foreground num" type="number" min={-100} max={100} value={inputs.sectorShock} onChange={e=>setInputs({...inputs,sectorShock:e.target.value})}/></label></div>
                <p className="text-xs text-faint mt-3">总冲击 = (1 + 股票冲击) × (1 + 命中板块冲击) − 1。空头按有符号市值估计，现金不变。</p>{error&&<p role="alert" className="text-warn text-xs mt-2">{error}</p>}
                <button disabled={!data.fresh} className="btn btn-primary mt-3" onClick={apply}>重新计算情景</button>{!data.fresh&&<p className="mt-2 text-xs text-warn">持仓和 NAV 不够新鲜，情景结果不可用于当前决策。</p>}</Panel>
            <Panel title="情景结果" sub="Modelled direct-stock positions only"><div className={cn('rounded-lg border border-line p-3 mb-2',result.pnl!==null&&result.pnl<0?'bg-down-soft':'bg-frame')}><p className="text-xs text-faint">已覆盖证券的估计盈亏 / NAV</p><p className={cn('num text-2xl font-bold',sign(result.pnl))}>{data.fresh?money(result.pnl,data.currency):'—'}</p><p className={cn('num',sign(result.pnl))}>{data.fresh?percent(result.pnlPct,2):'—'}</p></div>
                <p className="text-sm">部分冲击后 NAV：<b className="mono">{data.fresh?money(result.partialNav,data.currency):'—'}</b></p>
                <p className="text-xs text-faint mt-2">模型覆盖 {result.coveredCount} / {result.totalCount??'—'} 仓位 · 绝对市值 / NAV {percent(result.coveragePct)}。未覆盖持仓不代表零损益；结果不是组合完整预测。</p></Panel>
        </div>
        <Panel title="持仓损益贡献" sub="逐证券估算，未覆盖项明确标记"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>证券</th><th>基准币市值</th><th>情景冲击</th><th>模拟盈亏</th><th>模型覆盖</th></tr></thead><tbody>{result.rows.map(r=><tr key={r.id}><td className="mono">{r.symbol}</td><td className="num">{money(r.value,data.currency)}</td><td className="num">{data.fresh?percent(r.shock,2):'—'}</td><td className={cn('num',sign(r.pnl))}>{data.fresh?money(r.pnl,data.currency):'—'}</td><td className={r.covered?'text-brand-ink':'text-faint'}>{r.covered?'Direct stock':r.reason}</td></tr>)}</tbody></table>{!result.rows.length&&<Empty>没有可评估仓位。</Empty>}</div></Panel>
    </>;
}
async function post(input:unknown){const res=await fetch('/api/portfolio-risk',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const data=await res.json();if(!res.ok)throw new Error(data.error??'risk_unavailable');return data;}
export default function RiskDashboard(){
    const [view,setView]=useState<View>('overview'),[data,setData]=useState<RiskDashboardData|null>(null),[benchmark,setBenchmark]=useState<RiskBenchmark>('SPY'),[window,setWindow]=useState<RiskWindow>(90),[staticWindow,setStaticWindow]=useState<StaticRiskWindow>(252),[loading,setLoading]=useState(true),[error,setError]=useState(''),[saving,setSaving]=useState(false);
    const [limits,setLimits]=useState<Record<string,string>>(()=>Object.fromEntries(RISK_RULES.map(r=>[r.key,String(DEFAULT_RISK_LIMITS[r.key])])));
    const [savedMessage,setSavedMessage]=useState('');
    const newest=useRef(0);
    const load=useCallback(async ()=>{
        const request=++newest.current;setLoading(true);setError('');
        try{const res=await fetch('/api/portfolio-risk?benchmark='+benchmark+'&window='+window+(staticWindow===252?'':'&staticWindow='+staticWindow),{cache:'no-store'});const body=await res.json();if(!res.ok)throw new Error(body.error??'risk_unavailable');if(request!==newest.current)return false;setData(body as RiskDashboardData);setLimits(Object.fromEntries(RISK_RULES.map(r=>[r.key,String(body.limits[r.key])])));return true;}
        catch(e){if(request===newest.current)setError(e instanceof Error?e.message:'risk_unavailable');return false;}
        finally{if(request===newest.current)setLoading(false);}
    },[benchmark,window,staticWindow]);
    const invalidate=useCallback(()=>{newest.current++;},[]);
    useEffect(()=>{void load();return invalidate;},[load,invalidate]);
    async function saveLimits(){
        const next=validateRiskLimits(Object.fromEntries(RISK_RULES.map(r=>[r.key,limits[r.key]?.trim()===''?NaN:Number(limits[r.key])])));if(!next){setSavedMessage('请输入有效范围内的所有限额。');return;}
        setSaving(true);setSavedMessage('');try{await post({action:'save-limits',limits:next});setSavedMessage('限额已保存。');await load();}catch{setSavedMessage('保存失败，请重试。');}finally{setSaving(false);}
    }
    async function ack(id:string){setSaving(true);try{await post({action:'acknowledge',id});await load();}catch{setSavedMessage('确认失败，请刷新重试。');}finally{setSaving(false);}}
    async function editV03(input:unknown){setSaving(true);setSavedMessage('');try{await post(input);const refreshed=await load();setSavedMessage(refreshed?'设置已保存。':'设置已保存，但刷新失败；请刷新后再编辑。');}finally{setSaving(false);}}
    const c=data?.currency??null,sum=data?.exposure,risk=data?.risk,active=data?.alerts.filter(a=>!a.resolvedAt)??[];
    const controls=<div className="flex items-center gap-2"><select className="rounded-lg border border-line bg-frame px-2 py-1 text-sm" aria-label="Risk time window" value={window} onChange={e=>setWindow(Number(e.target.value) as RiskWindow)}>{RISK_WINDOWS.map(w=><option key={w} value={w}>{w}D</option>)}</select><select aria-label="Risk benchmark" className="rounded-lg border border-line bg-frame px-2 py-1 text-sm" value={benchmark} onChange={e=>setBenchmark(e.target.value as RiskBenchmark)}><option>SPY</option><option>QQQ</option></select></div>;
    return <>
        <header className="page-head flex flex-wrap gap-3 items-center justify-between"><div><h1 className="page-title flex items-center gap-2"><ShieldCheck className="size-6"/> Risk <span className="text-faint text-lg font-normal">组合风险</span></h1><p className="page-sub">IBKR Flex · Read-only risk analytics · {c??'未连接'} · 证券风险不等同券商保证金</p></div><div className="flex gap-2 items-center flex-wrap"><span className={cn('pill',data?.fresh?'text-up':'text-warn')}>{data?.positionDate?'Position '+data.positionDate:'No position report'}</span><button onClick={()=>setView('limits')} className="btn btn-ghost"><Settings2 className="size-4"/> 风险限额</button><button className="btn btn-primary" disabled={loading||saving} onClick={()=>void load()}><RefreshCw className={cn('size-4',loading&&'animate-spin')}/> {loading?'Refreshing…':'Refresh'}</button></div></header>
        <nav aria-label="Risk sections" className="flex gap-1 flex-wrap border-b border-line pb-2">{navs.map(([key,label])=><button key={key} onClick={()=>setView(key)} className={cn('btn btn-ghost text-sm',key===view&&'bg-brand-soft text-brand-ink')} aria-pressed={key===view}>{label}</button>)}</nav>
        {savedMessage&&view!=='limits'&&<p role="status" className="text-xs text-brand-ink">{savedMessage}</p>}
        {error&&<div role="alert" className="rounded-lg border border-line px-3 py-2 text-warn">风险数据未能加载。{data?'当前展示上次加载的数据，请刷新。':''} <button className="underline" onClick={()=>void load()}>Retry</button></div>}
        {data&&!data.fresh&&<div className="rounded-lg border border-line bg-frame px-3 py-2 text-warn text-sm flex items-center gap-2"><AlertTriangle className="size-4 shrink-0"/>{data.staleReason}；绝不将缺失数据当作零风险。<Link className="underline" href="/portfolio">Portfolio</Link></div>}
        {data?.lastError&&<div className="rounded-lg border border-line bg-frame px-3 py-2 text-warn text-xs">最近一次 Flex 同步有错误；请检查 Portfolio 同步状态。风险展示按报告日期，不是实时报价。</div>}
        {loading&&!data&&<Panel title="组合风险"><Empty>Loading portfolio exposures and adjusted prices…</Empty></Panel>}
        {loading&&data&&<p className="text-xs text-warn">正在刷新风险数据，暂显示上一份结果。</p>}
        {data&&sum&&risk&&view==='overview'&&<>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <KPI label="账户净资产 NAV" value={money(sum.nav,c)} hint={'报告 '+(data.navDate??'—')+' · Cash '+percent(sum.cashPct)}/>
                <KPI label="直接股票净敞口" value={percent(sum.stockNetPct)} hint={'总证券市值敞口 '+percent(sum.grossPct)+' · 期权仅市值'} />
                <KPI label="年化波动 / Beta" value={percent(risk.volatility)} hint={risk.benchmark+' Beta '+num(risk.beta)+' · '+risk.returnSamples+' 个有效收益'}/>
                <KPI label={'最大回撤 '+risk.window+'D'} value={percent(risk.maxDrawdown)} hint={'当前 '+percent(risk.currentDrawdown)+' · '+risk.drawdownCoverage.valid+'/'+risk.drawdownCoverage.total+' 报告'} tone="text-down"/>
            </div>
            {data.v03&&<RiskV03Overview v={data.v03} onExposure={()=>setView('exposure')} onCorrelation={()=>setView('correlation')}/>}
            <div className="grid gap-3 xl:grid-cols-2">
                <Panel title="资产敞口" sub="基准币 · NAV 权重" action={<button className="btn btn-ghost" onClick={()=>setView('exposure')}>展开明细 <ArrowRight className="size-3"/></button>}><ExposureBreakdown data={data}/><div className="flex flex-wrap justify-between mt-2 text-xs"><span>现金 {money(sum.cash,c)} ({percent(sum.cashPct)})</span><span className="text-brand-ink">Long {percent(sum.longPct)} / Short {percent(sum.shortPct)}</span></div></Panel>
                <Panel title="集中度" sub="按限额比较" action={<span className="pill text-warn">{active.length} 项未恢复</span>}><Concentration data={data} open={()=>setView('limits')}/></Panel>
                <Panel title="组合回撤" sub="现金流调整后的权益指数" action={controls}><DrawdownChart points={risk.chart} bench={risk.benchmarkChart} benchmark={risk.benchmark}/></Panel>
                <Panel title="相关性矩阵" sub={risk.window+'D · 复权日收益'} action={<button className="btn btn-ghost" onClick={()=>setView('correlation')}>展开 <ArrowRight className="size-3"/></button>}><CorrelationMatrix rows={data.matrix.slice(0,6).map(r=>({...r,cells:r.cells.slice(0,6)}))}/></Panel>
                <Panel title="压力测试摘要" sub="静态假设 · 不预测概率" action={<button className="btn btn-ghost" onClick={()=>setView('stress')}>自定义情景 <ArrowRight className="size-3"/></button>}><div className="space-y-3">{[{name:'股票整体 −10%',input:defaultStress},{name:'最大已知板块 −25%',input:{stockShock:0,sector:data.exposure.bySector.find(r=>r.label!=='Unknown direct-stock sector')?.label??'',sectorShock:-25}}].map(r=>{const valid=r.input.sectorShock===0||r.input.sector!=='';const result=stressTest(data.positions,sum.nav,r.input);return <div className="flex justify-between gap-2 text-sm border-b border-line pb-2" key={r.name}><div>{r.name}<p className="text-xs text-faint">覆盖 {valid?result.coveredCount:'—'}/{result.totalCount??'—'} 仓位</p></div><span className="text-down num">{data.fresh&&valid?money(result.pnl,c):'—'} / {data.fresh&&valid?percent(result.pnlPct,2):'—'}</span></div>;})}</div><p className="text-xs text-faint mt-2">未覆盖证券损益未知；不估算利率、FX、期权、保证金。</p></Panel>
                <Panel title="风险提醒" sub="阈值检查 · 仅站内提醒" action={<button className="btn btn-ghost" onClick={()=>setView('limits')}>查看 <ArrowRight className="size-3"/></button>}>
                    {active.length?active.slice(0,6).map(a=><div key={a.id} className="flex gap-2 items-center border-b border-line py-2 text-sm"><AlertTriangle className={cn('size-4',statusStyle(a.status))}/><div className="flex-1"><b>{RISK_RULES.find(r=>r.key===a.key)?.label}</b><p className="text-xs text-faint">{percent(a.value)} / {percent(a.threshold)}{a.acknowledgedAt?' · 已确认':''}{data.rules.find(r=>r.key===a.key)?.status==='unknown'?' · 现状未知':''}</p></div><RulePill status={a.status}/></div>):<Empty>{data.rules.some(r=>r.status==='unknown')?'部分风险指标未知，暂无可验证的活动预警。':'没有活动预警。'}</Empty>}
                </Panel>
            </div>
        </>}
        {data&&sum&&view==='exposure'&&<>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3"><KPI label="证券总敞口 (绝对市值)" value={percent(sum.grossPct)} hint={money(sum.gross,c)}/><KPI label="多头敞口" value={percent(sum.longPct)} hint={money(sum.long,c)} tone="text-up"/><KPI label="空头敞口" value={percent(sum.shortPct)} hint={money(sum.short,c)} tone="text-down"/><KPI label="净敞口" value={percent(sum.netPct)} hint={money(sum.net,c)}/><KPI label="净现金 / NAV" value={percent(sum.cashPct)} hint={money(sum.cash,c)}/><KPI label="负净现金" value={money(sum.borrowed,c)} hint="不等于实际保证金借款"/><KPI label="前三直接股票集中度" value={percent(sum.topThree)} hint="同一证券绝对市值汇总"/><KPI label="资产 / NAV 未分配差额" value={money(sum.residual,c)} hint="NAV − 净证券市值 − 净现金；非零不假定分配"/></div>
            <div className="grid gap-3 xl:grid-cols-2"><Panel title="按资产类型"><ExposureBreakdown data={data}/></Panel><Panel title="按币种"><ExposureBreakdown data={data} kind="currency"/></Panel><Panel title="直接股票发行人板块"><ExposureBreakdown data={data} kind="sector"/></Panel><Panel title="数据覆盖"><div className="space-y-2 text-sm"><p>同报告日 Base 市值：{sum.knownCount} / {sum.positionCount??'—'}</p><p>未分类证券：{sum.unclassifiedCount??'—'} · 未核实股票板块：{sum.missingSectorCount??'—'}</p><p className="text-faint text-xs">ETF 无穿透成分，不作为直接股票行业敞口；期权仅有报告市值，无可靠 Delta/名义敞口，不能作为最大损失。</p></div></Panel></div>
            {data.v03&&<><RiskConcentration v={data.v03} onSave={editV03} disabled={loading||saving||!!error}/><RiskStopDetails v={data.v03} onSave={editV03} disabled={loading||saving||!!error}/><RiskDerivatives v={data.v03}/></>}
            <Panel title="全部持仓" sub="来自 IBKR Flex 同步报告，不依赖实时交易接口"><ExposureTable data={data}/></Panel>
        </>}
        {data&&risk&&view==='correlation'&&<>
            <div className="flex flex-wrap gap-2 items-center justify-between"><p className="text-sm text-faint">实有报告 {risk.observationStart??'—'} → {risk.end??'—'} · 时间加权收益 · 至少 30 个有效日</p>{controls}</div>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3"><KPI label="年化波动率" value={percent(risk.volatility)} hint={risk.returnSamples+' 有效日收益 × √252'}/><KPI label={'Beta vs '+risk.benchmark} value={num(risk.beta)} hint={risk.betaSamples+' 个同区间样本 · '+(risk.benchmarkPriceDate??'—')}/><KPI label="最大回撤" value={percent(risk.maxDrawdown)} hint={risk.drawdownCoverage.valid+'/'+risk.drawdownCoverage.total+' 连续报告'} tone="text-down"/><KPI label="当前回撤 / 修复幅度" value={percent(risk.currentDrawdown)} hint={risk.recovery===null?'未知':num(risk.recovery,1)+' 个百分点'}/></div>
            <Panel title="组合回撤时间轴" sub="报告序列存在缺失或断链时，不显示完整最大回撤；不将存取款算作收益"><DrawdownChart points={risk.chart} bench={risk.benchmarkChart} benchmark={risk.benchmark}/></Panel>
            {data.v03&&<RiskStaticContribution v={data.v03} window={staticWindow} onWindow={setStaticWindow} disabled={loading||saving}/>}
            <Panel title="相关性矩阵" sub={'前 '+data.metadata.matrixLimit+' 大可映射持仓 · '+data.metadata.available+'/'+data.metadata.total+' 已有复权行情'}><CorrelationMatrix rows={data.matrix}/></Panel>
            <Panel title="行情证据"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>标的</th><th>价格币种</th><th>最后有效复权观察日</th><th>来源</th><th>同币种覆盖</th></tr></thead><tbody>{data.matrix.map(r=><tr key={r.symbol}><td className="mono">{r.symbol}</td><td>{r.currency}</td><td>{r.date||'不可用'}</td><td>{r.date?'Yahoo Finance adjusted close':'—'}</td><td>{r.currency===c?'Same currency':'FX conversion unavailable'}</td></tr>)}</tbody></table></div></Panel>
        </>}
        {data&&view==='stress'&&<StressPanel data={data}/>}
        {data&&view==='limits'&&<>
            <Panel title="风险阈值设置" sub="按账户基准币/NAV；最大回撤使用固定 90 天窗口，不随图表切换"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>规则</th><th>当前值</th><th>阈值 (%)</th><th>状态</th></tr></thead><tbody>{RISK_RULES.map(rule=>{const r=data.rules.find(r=>r.key===rule.key)!;return <tr key={rule.key}><td>{rule.label}</td><td className="num">{percent(r.value)}</td><td><input className="w-24 h-8 border rounded-md border-line bg-frame px-2 num" aria-label={rule.label+' threshold'} type="number" min={0} max={rule.max} step=".1" value={limits[rule.key]} onChange={e=>setLimits({...limits,[rule.key]:e.target.value})}/> %</td><td><RulePill status={r.status}/></td></tr>;})}</tbody></table></div><div className="flex items-center gap-2 mt-3"><button disabled={saving||loading} className="btn btn-primary" onClick={()=>void saveLimits()}>保存限额</button><span className="text-xs text-faint" role="status">{savedMessage}</span></div><p className="text-xs text-faint mt-2">预警：达到上限的 85%，或低于最低现金要求的 115%；超限：越过用户阈值。数据未知时不恢复旧告警。</p></Panel>
            <Panel title="活动告警" sub="刷新风险数据时检查；无外部通知、无自动交易">{active.length?active.map(a=><div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-line text-sm"><div><b>{RISK_RULES.find(r=>r.key===a.key)?.label}</b><p className="text-xs text-faint">首次 {a.firstSeen.slice(0,16).replace('T',' ')} UTC · {percent(a.value)} / {percent(a.threshold)} {data.rules.find(r=>r.key===a.key)?.status==='unknown'?'· 当前未知':''}</p></div><RulePill status={a.status}/><button className="btn btn-ghost" disabled={saving||!!a.acknowledgedAt} onClick={()=>void ack(a.id)}>{a.acknowledgedAt?'已确认':'确认已读'}</button></div>):<Empty>暂无已触发告警。未知数据不代表风险安全。</Empty>}</Panel>
            <Panel title="恢复历史" sub="仅保留最近 100 次已恢复记录"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>规则</th><th>首次触发</th><th>恢复</th><th>确认</th></tr></thead><tbody>{data.alerts.filter(a=>a.resolvedAt).map(a=><tr key={a.id}><td>{RISK_RULES.find(r=>r.key===a.key)?.label}</td><td className="mono">{a.firstSeen.slice(0,16)}</td><td className="mono">{a.resolvedAt?.slice(0,16)}</td><td>{a.acknowledgedAt?'已确认':'未确认'}</td></tr>)}</tbody></table></div></Panel>
            <Panel title="Decision 联动" sub="独立组合风控 / 单笔决策风险预算"><p className="text-sm text-faint">交易计划的拟增仓试算读取当前 Risk 仓位、现金和限额；检测上限，不修改批准版本或自动下单。仓位、NAV 或币种证据不足时显示不可计算。</p><Link className="btn btn-ghost mt-2 text-brand-ink" href="/decision">打开 Decision <ArrowRight className="size-3"/></Link></Panel>
        </>}
        {data&&<footer className="text-xs text-faint flex flex-wrap gap-2 border-t border-line pt-3"><Info className="size-4"/> 数据：IBKR Flex（持仓/NAV报告）· Yahoo Finance adjusted close（历史）· FMP（发行人板块）；{data.metadata.available}/{data.metadata.total} 可映射行情标的。不是实时风险、可用购买力或保证金引擎；不下单。</footer>}
        {!data&&!loading&&!error&&<Empty>暂无已连接账户。 <Link href="/portfolio">前往 Portfolio</Link></Empty>}
    </>;
}
