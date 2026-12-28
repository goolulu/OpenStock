'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowLeftRight, ArrowUp, ArrowUpDown, CalendarDays, ChevronLeft, ChevronRight, RefreshCw, Settings2, Wallet } from 'lucide-react';
import Panel from '@/components/Panel';
import type { FlexAttribution, FlexDailyResult, FlexKind, FlexPosition } from '@/lib/ibkr-flex-core';
import { unpackPortfolioOverview, PORTFOLIO_TRADE_PAGE_SIZE, type PortfolioOverview, type PortfolioOverviewWire, type PortfolioCalendar, type PortfolioTrades, type PortfolioAttribution, type PortfolioSettingsLog, type PortfolioBenchmark, type PortfolioBenchmarkTicker } from '@/lib/portfolio-views';
import { addDays, benchmarkSeries, brokerPeriodSummary, calendarWeeks, dailyTotals, portfolioTimeWindow, periods, positionUnrealizedReturn, shiftMonth, type PortfolioPeriod } from '@/lib/portfolio-math';
import { cn } from '@/lib/utils';
import { pnlSources, type PnlSources } from '@/lib/portfolio-pnl-sources';
import type { TradeStatsMode, TradeStatsAsset, TradeStatsGroup, TradeStatsResult, TradeStatsMetrics } from '@/lib/portfolio-trade-stats';

const errText:Record<string,string>={
    unauthorized:'Sign in again to access the portfolio.', invalid_xml:'Choose an XML Flex report (the XML must not contain a DTD).', missing_fields:'The report is missing required fields. Check your Flex Query template.',
    invalid_config:'Enter a valid token and query ID, enable confirmations only with a query ID.', auth_failed:'Flex could not authenticate. Check the token, expiration and IP restriction.',
    account_mismatch:'This report belongs to a different IBKR account or base currency. Existing history was preserved.',
    unsupported_account:'Use a Flex Query for exactly one account.', report_not_ready:'IBKR is still generating the report. Try again later.',
    upstream_error:'IBKR reporting service is temporarily unavailable.', busy:'A sync is already in progress or running too quickly. Try again shortly.',
    invalid_range:'Enter a valid historical date range.', invalid_view:'Invalid portfolio filters. Reload OpenStock and retry.', storage_unavailable:'Portfolio data is temporarily unavailable.', rate_limited:'Please wait before retrying.',
    not_connected:'Configure the Flex Web Service and query ID first.', forbidden:'Request rejected. Reload OpenStock and retry.',
};
import { flexMoney } from '@/lib/portfolio-format';
const percent=(n:number|null|undefined)=>n===null||n===undefined?'—':(n>0?'+':'')+n.toFixed(2)+'%';
const tone=(n:number|null|undefined)=>n===null||n===undefined||n===0?'text-faint':n>0?'text-up':'text-down';
const qty=(n:number)=>new Intl.NumberFormat('en-US',{maximumFractionDigits:6}).format(n);
const fmtDate=(d?:string|null)=>d??'—';
const today=new Date().toISOString().slice(0,10);
type View='overview'|'calendar'|'trades'|'trade-stats'|'attribution'|'settings';
const views: {key:View;label:string}[]=[{key:'overview',label:'Overview'},{key:'calendar',label:'Daily P&L'},{key:'trades',label:'Trades'},{key:'trade-stats',label:'Trade Stats'},{key:'attribution',label:'Attribution'},{key:'settings',label:'Sync settings'}];

async function apiGet<T>(params:URLSearchParams,signal?:AbortSignal):Promise<T>{
    const res=await fetch('/api/ibkr-flex?'+params,{cache:'no-store',signal});
    const data=await res.json();if(!res.ok)throw new Error(data.error||'storage_unavailable');return data as T;
}
async function getOverview(signal?:AbortSignal){
    return unpackPortfolioOverview(await apiGet<PortfolioOverviewWire>(new URLSearchParams({view:'overview'}),signal));
}
// Per-mounted-page memory only: private responses are never placed in localStorage or shared caches.
type DetailCache=Map<string,unknown>;
type DetailContext={cache:DetailCache;revision:number};
function usePortfolioDetail<T>(context:DetailContext,params:URLSearchParams,enabled=true){
    const query=params.toString(),key=context.revision+':'+query,cache=context.cache;
    const [result,setResult]=useState<{key:string;data?:T;error?:string}>();
    const [attempt,setAttempt]=useState(0);
    const cached=cache.get(key) as T|undefined;
    useEffect(()=>{
        if(!enabled||cache.has(key))return;
        const controller=new AbortController();
        let active=true;
        void apiGet<T>(new URLSearchParams(query),controller.signal).then(data=>{
            if(active){if(cache.size>=64)cache.delete(cache.keys().next().value!);cache.set(key,data);setResult({key,data});}
        }).catch(error=>{if(active)setResult({key,error:error instanceof Error?error.message:'storage_unavailable'});});
        return()=>{active=false;controller.abort();};
    },[key,query,cache,attempt,enabled]);
    const current=result?.key===key?result:undefined;
    return {data:cached??current?.data,error:current?.error,retry:()=>{cache.delete(key);setResult(undefined);setAttempt(n=>n+1);}};
}
function DetailNotice({error,retry,label='Loading details…'}:{error?:string;retry:()=>void;label?:string}){
    return <div role={error?'alert':'status'} className="py-6 text-center text-sm text-faint">
        {error?(errText[error]??'Unable to load details.'):label}
        {error&&<button className="btn btn-ghost ms-2" onClick={retry}>Retry</button>}
    </div>;
}
async function apiPost(input:Record<string,unknown>|FormData){
    const body=input instanceof FormData?input:JSON.stringify(input);
    const res=await fetch('/api/ibkr-flex',{method:'POST',body,headers:input instanceof FormData?undefined:{'Content-Type':'application/json'},cache:'no-store'});
    const data=await res.json().catch(()=>({error:'storage_unavailable'}));
    if(!res.ok)throw new Error(data.error||'storage_unavailable');return data as {ok:boolean;days?:number;trades?:number;matched?:number;updated?:number;unmatched?:number;conflicts?:number};
}
function KPI({label,value,hint,color}:{label:string;value:string;hint?:string;color?:string}){
    return <div className="bento-tile col-span-1 gap-2"><div className="bento-head">{label}</div><div className={cn('num text-xl font-bold tracking-tight break-words',color)}>{value}</div><p className="text-xs text-faint">{hint}</p></div>;
}
function PerfChart({days,data,period,setPeriod,currency,offset,maxOffset,setOffset,benchmarkTicker,setBenchmarkTicker,benchmark,benchmarkDetail}:{days:FlexDailyResult[];data:PortfolioOverview;period:PortfolioPeriod;setPeriod:(p:PortfolioPeriod)=>void;currency:string;offset:number;maxOffset:number;setOffset:(offset:number)=>void;benchmarkTicker:PortfolioBenchmarkTicker;setBenchmarkTicker:(ticker:PortfolioBenchmarkTicker)=>void;benchmark:PortfolioOverview['benchmark'];benchmarkDetail:{loading:boolean;unavailable:boolean;retry:()=>void}}){
    const [mode,setMode]=useState<'return'|'nav'|'flows'>('return');
    const drag=useRef<{id:number;x:number;offset:number;plotWidth:number;steps:number}|null>(null);
    const [dragging,setDragging]=useState(false);
    const [hover,setHover]=useState<{index:number;y:number}|null>(null);
    const changeOffset=(next:number)=>{setHover(null);setOffset(Math.max(0,Math.min(maxOffset,Math.round(next))));};
    const endDrag=()=>{drag.current=null;setDragging(false);};
    const selectPeriod=(p:PortfolioPeriod)=>{endDrag();setHover(null);setPeriod(p);};
    const stats=useMemo(()=>dailyTotals(days),[days]),broker=useMemo(()=>brokerPeriodSummary(data,days,period==='ALL'),[data,days,period]);
    const comparableDailyPath=!broker||broker.from===days[0]?.date;
    const b=useMemo(()=>benchmarkSeries(days,benchmark,broker?.from),[days,benchmark,broker?.from]);
    const primary=mode==='return'?(comparableDailyPath?stats.series:stats.series.map(p=>({...p,value:null}))):days.map(d=>({date:d.date,value:mode==='nav'?d.nav:d.externalFlow}));
    const secondary=mode==='return'?b:[];
    const values=[...primary,...secondary].flatMap(v=>v.value===null?[]:[v.value]);const lo=values.length?Math.min(0,...values):0,hi=values.length?Math.max(0,...values):1;
    const min=mode==='nav'&&values.length?Math.min(...values)*0.97:lo, max=mode==='nav'&&values.length?Math.max(...values)*1.03:hi;const span=max-min||1;
    const W=680,H=208,x=(i:number)=>68+(primary.length>1?i/(primary.length-1)*590:0),y=(v:number)=>18+(max-v)/span*160;
    const path=(rows:{value:number|null}[])=>{let active=false;let out='';rows.forEach((v,i)=>{if(v.value===null){active=false;return;}out+=(active?' L ':' M ')+x(i)+' '+y(v.value);active=true;});return out;};
    const endBenchmark=secondary.at(-1)?.value;
    const hovered=hover?primary[hover.index]:undefined;
    const hoverBenchmark=hover?secondary[hover.index]:undefined;
    const tipX=hover?(x(hover.index)>W-210?x(hover.index)-184:x(hover.index)+8):0;
    const formatHover=(v:number|null|undefined)=>mode==='return'?percent(v):flexMoney(v,currency);
    return <Panel title="Performance" sub={mode==='return'?'Cash-flow adjusted returns; benchmark uses dividend/split-adjusted prices.':'IBKR report-date values in the base currency.'} action={<div className="flex flex-wrap gap-1">{periods.map(p=><button key={p} className={cn('btn btn-ghost px-2 text-xs',period===p&&'bg-brand-soft text-brand-ink')} aria-pressed={period===p} onClick={()=>selectPeriod(p)}>{p}</button>)}</div>}>
        <div className="flex flex-wrap gap-4 text-xs text-faint mb-2">{mode==='return'?<><span className="text-brand-ink">● Portfolio {percent(broker?.twr??stats.twr)}</span><span className="text-[#a9b9ef]">● {benchmarkTicker} total return {percent(endBenchmark)}</span>{(broker?.twr??stats.twr)!==null&&endBenchmark!=null&&<span>Relative {percent((broker?.twr??stats.twr)!-endBenchmark)} pts</span>}</>:<span>{mode==='nav'?'Net asset value':'External cash flow'}</span>}</div>
        {mode==='return'&&<div className="flex flex-wrap gap-1.5 items-center mb-1 text-xs text-faint">
            <span>Benchmark</span>
            {(['SPY','QQQ'] as const).map(ticker=><button key={ticker} className={cn('btn btn-ghost px-2 text-xs',ticker===benchmarkTicker&&'bg-brand-soft text-brand-ink')} aria-pressed={ticker===benchmarkTicker} onClick={()=>{setHover(null);setBenchmarkTicker(ticker);}}>{ticker}</button>)}
            {benchmarkDetail.loading&&<span role="status">Loading {benchmarkTicker}…</span>}
            {benchmarkDetail.unavailable&&<span role="status">{benchmarkTicker} unavailable <button className="underline" onClick={benchmarkDetail.retry}>Retry</button></span>}
        </div>}
        {values.length>0?<svg role="img" aria-label="Portfolio performance chart" viewBox={`0 0 ${W} ${H}`} className={cn('w-full min-h-40',maxOffset>0&&'touch-pan-y select-none',dragging?'cursor-grabbing':'cursor-crosshair')}
            onPointerDown={event=>{
                if(!maxOffset||!event.isPrimary||event.button!==0)return;
                const rect=event.currentTarget.getBoundingClientRect();
                const plotWidth=Math.min(rect.width/W,rect.height/H)*590;
                if(!plotWidth)return;
                event.preventDefault();
                drag.current={id:event.pointerId,x:event.clientX,offset,plotWidth,steps:Math.max(1,days.length-1)};
                event.currentTarget.setPointerCapture?.(event.pointerId);
                setHover(null);setDragging(true);
            }}
            onPointerMove={event=>{
                const d=drag.current;if(d&&d.id===event.pointerId){if(event.buttons!==0){changeOffset(d.offset+(event.clientX-d.x)/d.plotWidth*d.steps);return;}endDrag();}
                const rect=event.currentTarget.getBoundingClientRect(),scale=Math.min(rect.width/W,rect.height/H);
                if(!scale||!primary.length)return;
                const sx=(event.clientX-rect.left-(rect.width-W*scale)/2)/scale,sy=(event.clientY-rect.top-(rect.height-H*scale)/2)/scale;
                if(sx<68||sx>660||sy<18||sy>200){setHover(null);return;}
                const index=Math.max(0,Math.min(primary.length-1,Math.round((sx-68)/590*(primary.length-1))));
                setHover({index,y:Math.max(18,Math.min(178,sy))});
            }}
            onPointerLeave={()=>{setHover(null);endDrag();}}
            onDragStart={event=>event.preventDefault()} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={event=>{if(event.buttons===0)endDrag();}}>
            {Array.from({length:5},(_,i)=>{const v=min+i*span/4;return <g key={i}><line x1={68} x2={660} y1={y(v)} y2={y(v)} stroke="var(--line-strong)" strokeDasharray="3 4"/><text x={3} y={y(v)+4} fontSize="10" fill="var(--faint)">{mode==='return'?percent(v):Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1}).format(v)}</text></g>})}
            {mode==='flows'?primary.map((v,i)=>v.value!==null&&<rect key={v.date} x={x(i)-2} y={Math.min(y(0),y(v.value))} width={Math.max(2,Math.min(8,500/primary.length))} height={Math.max(1,Math.abs(y(v.value)-y(0)))} fill={v.value>=0?'#68d6b9':'#ed7979'}/>):<path d={path(primary)} stroke="var(--brand)" strokeWidth="2.5" fill="none"/>}
            {secondary.length>0&&<path d={path(secondary)} fill="none" stroke="#a6b8ed" strokeWidth="2"/>}
            {primary.length>0&&[0,Math.floor((primary.length-1)/2),primary.length-1].filter((v,i,all)=>all.indexOf(v)===i).map(i=><text key={i} x={x(i)} y={200} textAnchor={i===0?'start':i===primary.length-1?'end':'middle'} fill="var(--faint)" fontSize="10">{primary[i].date}</text>)}
            {hover&&hovered&&<g pointerEvents="none" data-performance-crosshair>
                <line x1={x(hover.index)} x2={x(hover.index)} y1={18} y2={178} stroke="var(--muted)" strokeDasharray="4 3"/>
                <line x1={68} x2={660} y1={hover.y} y2={hover.y} stroke="var(--muted)" strokeDasharray="4 3"/>
                {hovered.value!==null&&<circle cx={x(hover.index)} cy={y(hovered.value)} r={3.4} fill="var(--brand)" stroke="var(--card)" strokeWidth={1}/>}
                {hoverBenchmark?.value!=null&&<circle cx={x(hover.index)} cy={y(hoverBenchmark.value)} r={3.4} fill="#a6b8ed" stroke="var(--card)" strokeWidth={1}/>}
                <g role="tooltip" transform={`translate(${tipX},22)`}>
                    <rect width={176} height={mode==='return'?57:43} rx={5} fill="var(--card)" stroke="var(--line-strong)"/>
                    <text x={8} y={13} fontSize="10" fill="var(--muted)">{hovered.date}</text>
                    <text x={8} y={29} fontSize="11" fill="var(--brand)">{mode==='return'?'Portfolio':mode==='nav'?'NAV':'Cash flow'} {formatHover(hovered.value)}</text>
                    {mode==='return'&&<text x={8} y={45} fontSize="11" fill="#a6b8ed">{benchmarkTicker} {percent(hoverBenchmark?.value)}</text>}
                </g>
            </g>}
        </svg>:<div className="h-48 grid place-items-center text-faint text-sm">Waiting for confirmed Flex history.</div>}
        {days.length>0&&<div className="flex flex-col gap-1.5 mt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-faint">
                <span aria-live="polite" data-performance-range>{days[0].date} → {days.at(-1)!.date}</span>
                {maxOffset>0&&<button className="btn btn-ghost px-2 text-xs" disabled={offset===0} onClick={()=>changeOffset(0)}>Latest</button>}
            </div>
            {maxOffset>0&&<><input type="range" aria-label="Performance timeline" aria-valuetext={days[0].date+' to '+days.at(-1)!.date} className="w-full accent-[var(--brand)] cursor-ew-resize" min={0} max={maxOffset} step={1} value={maxOffset-offset} onChange={event=>changeOffset(maxOffset-Number(event.target.value))}/>
                <span className="text-xs text-faint">Drag the chart or timeline to browse earlier report dates.</span></>}
            {maxOffset===0&&period==='ALL'&&<span className="text-xs text-faint">All imported history is visible. Choose a shorter period to pan.</span>}
        </div>}
        <div className="flex flex-wrap gap-1 mt-2">{([['return','Return'],['nav','NAV'],['flows','Cash flows']] as const).map(([v,label])=><button key={v} aria-pressed={mode===v} onClick={()=>{setHover(null);setMode(v);}} className={cn('btn btn-ghost px-2 text-xs',mode===v&&'bg-brand-soft text-brand-ink')}>{label}</button>)}</div>
        {mode==='return'&&(stats.twr===null||!comparableDailyPath)&&<p className="text-xs text-faint mt-2">{broker?.twr!==null&&broker?.twr!==undefined?'IBKR official period return available; daily path is incomplete.':'TWR is unavailable until all daily returns and NAV continuity are confirmed.'} Currency: {currency}.</p>}
    </Panel>;
}
function Allocation({positions,latest,currency}:{positions:FlexPosition[]|null;latest?:FlexDailyResult;currency:string}){
    const classes=new Map<string,number>();const hasMissing=positions?.some(p=>p.valueBase===null);
    for(const p of positions??[]){const name=p.asset==='STK'||p.asset==='ETF'?'Stocks / ETFs':p.asset==='OPT'?'Options':p.asset==='BOND'?'Bonds':p.asset;classes.set(name,(classes.get(name)??0)+(p.valueBase??0));}
    if(latest?.cash!=null)classes.set('Cash',latest.cash);
    const entries=[...classes];const sum=entries.reduce((s,[,v])=>s+v,0);const total=latest?.nav??null;
    if(total!==null&&!hasMissing&&positions&&latest?.cash!=null&&Math.abs(total-sum)>0.02)entries.push(['Other / accruals',total-sum]);
    const colors=['#74d9c5','#7fa0d5','#e7be73','#8d9b86','#c4a0d5','#ce807e'];
    const positive=entries.every(([,v])=>v>=0)&&total!==null&&total>0&&!hasMissing&&positions!==null&&latest?.cash!=null;
    let start=0;const stops=entries.map(([,v],i)=>{const begin=start;start+=total&&total>0?v/total*100:0;return colors[i%colors.length]+' '+begin+'% '+start+'%';});
    return <Panel title="Asset allocation" sub="Base currency; signed net market value">
        {positive&&<div className="w-36 h-36 rounded-full grid place-items-center mx-auto mb-4" style={{background:'conic-gradient('+stops.join(',')+')'}}><div className="rounded-full bg-card h-28 w-28 grid place-content-center text-center"><span className="text-xs text-faint">NAV</span><span className="num font-semibold">{flexMoney(total,currency)}</span></div></div>}
        {!positive&&<p className="text-xs text-faint mb-2">Signed short / missing exposures use a table rather than an inaccurate pie.</p>}
        <div className="space-y-2">{entries.map(([name,value],i)=><div key={name} className="flex gap-3 items-center text-sm"><span className="size-2.5 rounded-sm" style={{background:colors[i%colors.length]}}/><span className="flex-1 text-muted-foreground">{name}</span><span className="num">{!hasMissing&&total&&total>0?(100*value/total).toFixed(1)+'%':'—'} · {flexMoney(value,currency)}</span></div>)}</div>
        {!entries.length&&<p className="text-faint text-sm">No position snapshot yet.</p>}
    </Panel>;
}
const POSITION_SORT_COLUMNS = [
    {key:'quantity',label:'Qty'},
    {key:'costPrice',label:'Avg cost',hint:'Quoted in the instrument currency'},
    {key:'markPrice',label:'Report price',hint:'Quoted in the instrument currency'},
    {key:'valueBase',label:'Market value'},
    {key:'unrealizedBase',label:'Unrealized P&L'},
    {key:'unrealizedReturn',label:'Unrealized P&L %',hint:'Unrealized P&L ÷ absolute open cost basis; not annualized or margin return'},
    {key:'weight',label:'Weight'},
] as const;
type PositionSortKey = typeof POSITION_SORT_COLUMNS[number]['key'];
type PositionSort = {key:PositionSortKey;direction:'ascending'|'descending'};
const positionWeight=(p:FlexPosition,nav:number|null)=>nav!==null&&nav!==0&&Number.isFinite(nav)&&p.valueBase!==null
    ?100*p.valueBase/nav:null;
const positionSortValue=(p:FlexPosition,key:PositionSortKey,nav:number|null)=>{
    const value=key==='weight'?positionWeight(p,nav):key==='unrealizedReturn'?positionUnrealizedReturn(p):p[key];
    return typeof value==='number'&&Number.isFinite(value)?value:null;
};
function Positions({positions,currency,nav,date}:{positions:FlexPosition[]|null;currency:string;nav:number|null;date:string|null}){
    const [asset,setAsset]=useState('ALL');
    const [sort,setSort]=useState<PositionSort>();
    const rows=useMemo(()=>{
        const filtered=(positions??[]).map((p,i)=>({p,i})).filter(({p})=>asset==='ALL'||p.asset===asset);
        if(!sort)return filtered;
        return filtered.sort((a,b)=>{
            const x=positionSortValue(a.p,sort.key,nav),y=positionSortValue(b.p,sort.key,nav);
            // Missing values stay at the bottom for either direction, and equal values keep report order.
            if(x===null||y===null)return x===y?a.i-b.i:x===null?1:-1;
            return (sort.direction==='ascending'?x-y:y-x)||a.i-b.i;
        });
    },[positions,asset,nav,sort]);
    const toggleSort=(key:PositionSortKey)=>setSort(previous=>previous?.key!==key?{key,direction:'descending'}
        :previous.direction==='descending'?{key,direction:'ascending'}:undefined);
    return <Panel title="Open positions" sub={'IBKR report-date snapshot · '+fmtDate(date)} action={<select aria-label="Asset class" value={asset} onChange={e=>setAsset(e.target.value)} className="rounded-lg border border-line bg-card p-2 text-xs"><option value="ALL">All assets</option>{[...new Set((positions??[]).map(p=>p.asset))].map(a=><option key={a}>{a}</option>)}</select>}>
        <div className="overflow-x-auto"><table className="w-full text-xs"><thead className="text-faint border-b border-line"><tr><th scope="col" className="font-medium text-start p-2 whitespace-nowrap">Symbol</th>{POSITION_SORT_COLUMNS.map(column=>{
            const active=sort?.key===column.key,direction=active?sort.direction:'none';
            const Icon=direction==='ascending'?ArrowUp:direction==='descending'?ArrowDown:ArrowUpDown;
            return <th key={column.key} scope="col" aria-sort={direction} className="font-medium text-end p-2 whitespace-nowrap">
                <button type="button" className={cn('inline-flex items-center justify-end gap-1 rounded px-0.5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand',active&&'text-brand-ink')}
                    title={('hint' in column?column.hint+' · ':'')+'Click to sort descending, ascending, then reset'} onClick={()=>toggleSort(column.key)}>
                    {column.label}<Icon aria-hidden className={cn('size-3 shrink-0',!active&&'opacity-60')}/>
                </button>
            </th>;
        })}</tr></thead><tbody>
            {rows.map(({p,i})=><tr key={p.conid+'-'+i} className="border-b border-line last:border-0"><td className="p-2 min-w-24">{p.appSymbol?<Link className="text-brand-ink font-semibold hover:underline" href={'/stocks/'+encodeURIComponent(p.appSymbol)}>{p.symbol}</Link>:<span className="font-semibold">{p.symbol}</span>}<span className="text-faint block">{p.asset} · {p.currency}</span></td><td className="num p-2 text-end">{qty(p.quantity)}</td><td className="num p-2 text-end">{flexMoney(p.costPrice,p.currency)}</td><td className="num p-2 text-end">{flexMoney(p.markPrice,p.currency)}</td><td className="num p-2 text-end">{flexMoney(p.valueBase,currency)}</td><td className={cn('num p-2 text-end',tone(p.unrealizedBase))}>{flexMoney(p.unrealizedBase,currency,true)}</td><td className={cn('num p-2 text-end',tone(positionUnrealizedReturn(p)))} title="Unrealized P&L / absolute remaining cost basis">{percent(positionUnrealizedReturn(p))}</td><td className="num p-2 text-end">{positionWeight(p,nav)===null?'—':positionWeight(p,nav)!.toFixed(2)+'%'}</td></tr>)}
        </tbody></table></div>{!rows.length&&<p className="text-sm text-faint py-5 text-center">{positions===null?'No complete open-position report.':'No matching positions.'}</p>}
        <p className="text-xs text-faint mt-2">Report prices and FX are not live. Options remain separate contracts; selecting an underlying opens its stock page.</p>
    </Panel>;
}
function Contribution({rows,currency,partial,title='P&L contribution',limit=100}:{rows:FlexAttribution[];currency:string;partial:boolean;title?:string;limit?:number}){
    const max=Math.max(1,...rows.map(r=>Math.abs(r.amount)));const shown=[...rows].sort((a,b)=>Math.abs(b.amount)-Math.abs(a.amount)).slice(0,limit);
    return <Panel title={title} sub={partial?'Available reconciled report dates only; some attribution is missing.':'IBKR MTM attribution by underlying'}>
        <div className="space-y-2">{shown.map(({symbol,amount},i)=><div key={symbol+i} className="grid grid-cols-[minmax(72px,1fr)_minmax(40px,2fr)_max-content] items-center gap-3 border-b border-line pb-2"><span className="text-xs truncate" title={symbol}>{symbol}</span><span className="h-2 rounded-full bg-frame overflow-hidden"><span className={cn('block h-full rounded-full',amount>=0?'bg-up':'bg-down')} style={{width:Math.abs(amount)/max*100+'%'}}/></span><span className={cn('num text-xs',tone(amount))}>{flexMoney(amount,currency,true)}</span></div>)}</div>
        {!shown.length&&<p className="text-sm text-faint">No matching IBKR MTM report data yet.</p>}
        <p className="text-xs text-faint mt-3">Unallocated cash/FX/fees reconcile differences; no double-counting dividends already included in IBKR totals.</p>
    </Panel>;
}
function PnlSourceCard({title,sources,currency,action}:{title:string;sources:PnlSources;currency:string;action?:React.ReactNode}){
    const max=Math.max(1,...sources.rows.map(r=>Math.abs(r.amount)));
    return <Panel title={title} sub={sources.period?'IBKR period report · '+sources.period.from+' → '+sources.period.to:'Confirmed daily reports · '+sources.attributedDays+'/'+sources.totalDays+' dates with MTM'} action={action}>
        <div className="grid grid-cols-2 gap-2 pb-3 border-b border-line text-xs"><div><span className="text-faint block">Net account P&L</span><b className={cn('num text-lg',tone(sources.pnl))}>{flexMoney(sources.pnl,currency,true)}</b></div><div><span className="text-faint block">Unexplained / FX / fees</span><b className={cn('num text-lg',tone(sources.unexplained))}>{flexMoney(sources.unexplained,currency,true)}</b></div></div>
        {sources.basis==='daily'&&sources.attributedDays<sources.totalDays&&<p className="text-xs text-warn py-2">Partial attribution: {sources.knownDays}/{sources.totalDays} dates with confirmed account P&L; {sources.attributedDays}/{sources.totalDays} with identifiable MTM sources.</p>}
        <h3 className="text-xs font-semibold mt-3 mb-2">Security MTM sources</h3>
        {!sources.rows.length?<p className="text-xs text-faint">No matching IBKR MTM report data yet. Net P&L cannot be assigned to individual securities.</p>:<div className="space-y-2 max-h-64 overflow-y-auto">{sources.rows.map(r=><div key={r.kind+':'+r.symbol} className="grid grid-cols-[minmax(60px,1fr)_minmax(30px,1fr)_max-content] items-center gap-2 text-xs"><span title={r.symbol} className="truncate">{r.symbol}</span><span className="h-2 rounded-full bg-frame"><span className={cn('block h-full rounded-full',r.amount>=0?'bg-up':'bg-down')} style={{width:Math.abs(r.amount)/max*100+'%'}}/></span><span className={cn('num',tone(r.amount))}>{flexMoney(r.amount,currency,true)}</span></div>)}</div>}
        <h3 className="text-xs font-semibold mt-3 mb-2">Cash & fee components</h3>
        <p className="text-[10px] text-faint">Separately reported NAV components; may overlap MTM and must not be added to it. {sources.periodCash?'Cash detail from the period report.':sources.cashDays+'/'+sources.totalDays+' dates with cash detail.'}</p>
        {sources.cash.length?sources.cash.map(c=><div key={c.label} className="flex justify-between py-1 text-xs"><span className="text-faint">{c.label}</span><span className={cn('num',tone(c.amount))}>{flexMoney(c.amount,currency,true)}</span></div>):<p className="text-xs text-faint mt-1">No confirmed cash breakdown for this selection.</p>}
    </Panel>;
}
function CalendarMonthInput({month,onSelect}:{month:string;onSelect:(month:string)=>void}){
    const [draft,setDraft]=useState(month),[invalid,setInvalid]=useState(false);
    const commit=(revertInvalid:boolean)=>{
        const next=draft.trim();
        if(!/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/.test(next)||next>today.slice(0,7)){
            if(revertInvalid){setDraft(month);setInvalid(false);}else setInvalid(true);
            return;
        }
        setInvalid(false);setDraft(next);if(next!==month)onSelect(next);
    };
    return <span className="inline-flex flex-wrap items-center gap-1">
        <input type="text" aria-label="Calendar month" aria-invalid={invalid} title="Enter YYYY-MM and press Enter" placeholder="YYYY-MM" maxLength={7} value={draft}
            className={cn('w-28 rounded-md border border-line bg-card px-2 py-1 text-sm font-semibold num focus:border-brand outline-none',invalid&&'border-down')}
            onChange={event=>{setDraft(event.target.value);setInvalid(false);}} onBlur={()=>commit(true)}
            onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();commit(false);}else if(event.key==='Escape'){event.preventDefault();setDraft(month);setInvalid(false);}}}/>
        {invalid&&<span role="alert" className="text-xs font-normal text-down">Enter a valid past or current month (YYYY-MM).</span>}
    </span>;
}
function Calendar({summaryDays,currency,onTrades,onSync,onMonthSync,busy,context}:{summaryDays:FlexDailyResult[];currency:string;onTrades:(date:string)=>void;onSync?:(date:string)=>void;onMonthSync?:(from:string,to:string)=>void;busy:boolean;context:DetailContext}){
    const last=summaryDays.at(-1)?.date??today, [requestedMonth,setMonth]=useState<string>(),month=requestedMonth??last.slice(0,7),[chosen,setChosen]=useState<string>();
    const detail=usePortfolioDetail<PortfolioCalendar>(context,new URLSearchParams({view:'calendar',month}));
    const monthDays=detail.data?.days??summaryDays.filter(d=>d.date.startsWith(month));
    const selected=chosen&&chosen.startsWith(month)?chosen:monthDays.at(-1)?.date;
    const selectedDay=monthDays.find(d=>d.date===selected);const [display,setDisplay]=useState<'amount'|'return'>('amount');
    const map=new Map(monthDays.map(d=>[d.date,d]));const totals=dailyTotals(monthDays);
    const monthStart=month+"-01",monthEnd=addDays(shiftMonth(month,1)+"-01",-1),fetchEnd=monthEnd<today?monthEnd:(monthDays.at(-1)?.date??addDays(today,-1));
    return <>
      <div className="grid grid-cols-2 gap-3">
        <KPI label="Monthly P&L" value={flexMoney(totals.pnl,currency,true)} color={tone(totals.pnl)} hint={totals.complete?'Confirmed report dates':'Available data only'}/>
        <KPI label="Winning days" value={String(totals.winning)} color="text-up" hint="Confirmed P&L"/>
        <KPI label="Losing days" value={String(totals.losing)} color="text-down" hint="Confirmed P&L"/>
        <KPI label="Best day" value={flexMoney(totals.best?.pnl,currency,true)} color="text-up" hint={totals.best?.date}/>
        <KPI label="Worst day" value={flexMoney(totals.worst?.pnl,currency,true)} color="text-down" hint={totals.worst?.date}/>
      </div>
      <div className="rounded-lg border border-line bg-brand-soft/30 p-3 text-xs text-muted-foreground">Daily P&L = ending NAV − starting NAV − external cash flow. Deposits and withdrawals are not gains. Dates follow IBKR reporting, not browser time.</div>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(290px,360px)]">
        <Panel title={<span className="flex flex-wrap items-center gap-1.5">Daily P&L · <CalendarMonthInput key={month} month={month} onSelect={next=>{setMonth(next);setChosen(undefined);}}/></span>} sub="Select a day to inspect P&L attribution and trades." action={<div className="flex flex-wrap gap-1 items-center"><button className="icon-btn" aria-label="Previous month" onClick={()=>setMonth(shiftMonth(month,-1))}><ChevronLeft/></button><button className="btn btn-ghost px-2 text-xs" onClick={()=>{setMonth(last.slice(0,7));setChosen(undefined);}}>Latest</button><button className="icon-btn" aria-label="Next month" disabled={month>=today.slice(0,7)} onClick={()=>setMonth(shiftMonth(month,1))}><ChevronRight/></button><button className="btn btn-ghost px-2 text-xs" onClick={()=>setDisplay(v=>v==='amount'?'return':'amount')}>{display==='amount'?'Amount':'Return'}</button></div>}>
          <div className="overflow-x-auto"><div className="min-w-[620px] grid grid-cols-[repeat(7,minmax(0,1fr))_minmax(72px,0.75fr)] gap-1.5">
            {['Mon','Tue','Wed','Thu','Fri','Sat','Sun','Week'].map(d=><span key={d} className="text-xs text-center text-faint py-1">{d}</span>)}
            {calendarWeeks(month).map(week=>{
              const confirmed=week.flatMap(d=>{const value=map.get(d);return d.startsWith(month)&&value?.pnl!=null?[value]:[];});const weekAmount=confirmed.length?confirmed.reduce((s,d)=>s+d.pnl!,0):null;const weekReturn=dailyTotals(confirmed).twr;
              return <div className="contents" key={week[0]}>{week.map(date=>{
                const data=map.get(date),v=data?.pnl;const current=date.startsWith(month);const inactive=!current||date>today;
                const weekend=[0,6].includes(new Date(date+'T00:00:00Z').getUTCDay());
                return <button key={date} type="button" disabled={inactive} aria-pressed={selected===date} onClick={()=>setChosen(date)}
                  className={cn('min-h-24 rounded-lg px-2 py-2 text-start border border-line flex flex-col justify-between',inactive?'opacity-30 cursor-default':selected===date?'ring-2 ring-brand':'hover:border-line-strong',v!=null&&v>0?'bg-up-soft':v!=null&&v<0?'bg-down-soft':'bg-frame')}>
                  <span className="text-xs font-semibold">{Number(date.slice(-2))}</span>
                  {data&&v!=null?<><strong className={cn('num text-sm break-all',tone(v))}>{display==='amount'?flexMoney(v,currency,true):percent(data.dailyReturn===null?null:data.dailyReturn*100)}</strong><span className="text-[10px] text-faint">{display==='amount'?percent(data.dailyReturn===null?null:data.dailyReturn*100):flexMoney(v,currency,true)}</span>{data.externalFlow!==null&&data.externalFlow!==0&&<span className="text-[10px] text-warn">Flow {flexMoney(data.externalFlow,currency,true)}</span>}</>:<span className="text-[10px] text-faint">{!current?'—':date>today?'Future':weekend?'No report':data?'P&L unknown':'No report'}</span>}
                </button>;
              })}<div className={cn('min-h-24 rounded-lg border border-line p-2 grid place-content-center text-center bg-frame',tone(weekAmount))}><span className="text-[10px] text-faint">Confirmed</span><b className="num text-xs">{display==='amount'?flexMoney(weekAmount,currency,true):percent(weekReturn)}</b></div></div>;
            })}
          </div></div><p className="mt-3 text-xs text-faint">Green/red = reported profit/loss; missing or unreconciled dates are not zero. Week/month amounts include confirmed days only.</p>
        </Panel>
        <div className="space-y-3"><Panel title={selected??'Select a report date'} sub="Daily account reconciliation">
          {selectedDay?<><div className="pb-3 border-b border-line"><p className="text-xs text-faint">Net P&L</p><strong className={cn('num text-3xl',tone(selectedDay.pnl))}>{flexMoney(selectedDay.pnl,currency,true)}</strong><p className={cn('text-xs',tone(selectedDay.dailyReturn))}>{percent(selectedDay.dailyReturn===null?null:selectedDay.dailyReturn*100)}</p></div>
            {[['Starting NAV',selectedDay.startingNav],['Ending NAV',selectedDay.nav],['External flow',selectedDay.externalFlow]].map(([label,value])=><div key={String(label)} className="flex justify-between border-b border-line py-3 text-sm"><span className="text-faint">{label}</span><span className="num">{flexMoney(value as number|null,currency)}</span></div>)}
            {!!selectedDay.cashBreakdown?.length&&<div className="mt-3"><h3 className="text-xs font-semibold mb-1">Cash & fee components</h3><p className="text-[10px] text-faint">Included in account P&L; may also be included in MTM attribution.</p>{selectedDay.cashBreakdown.filter(c=>c.amount!==0).map(c=><div key={c.label} className="flex justify-between py-1 text-xs"><span className="text-faint">{c.label}</span><span className={cn('num',tone(c.amount))}>{flexMoney(c.amount,currency,true)}</span></div>)}</div>}
            <button onClick={()=>onTrades(selectedDay.date)} className="btn btn-ghost mt-3 w-full text-brand-ink">View trades for this date →</button>
          </>:<p className="text-sm text-faint py-4">No confirmed daily data on this date.</p>}
          {selected&&onSync&&selected<=today&&<button className="btn btn-ghost mt-2 w-full text-brand-ink" disabled={busy} onClick={()=>onSync(selected)}>Fetch this report date</button>}
        </Panel>{selected&&<>{detail.data?<PnlSourceCard title={'Daily P&L sources · '+selected} sources={pnlSources(selectedDay?[selectedDay]:[])} currency={currency}/>:<Panel title="Daily P&L sources"><DetailNotice error={detail.error} retry={detail.retry}/></Panel>}</>}{detail.data?<PnlSourceCard title={'Monthly P&L sources · '+month} sources={pnlSources(monthDays,detail.data.monthPeriod)} currency={currency} action={onMonthSync&&monthStart<=fetchEnd?<button className="btn btn-ghost text-xs text-brand-ink" disabled={busy} onClick={()=>onMonthSync(monthStart,fetchEnd)}>Fetch month report</button>:undefined}/>:<Panel title="Monthly P&L sources"><DetailNotice error={detail.error} retry={detail.retry}/></Panel>}</div>
      </div>
    </>;
}
function TradeTable({currency,date,setDate,context}:{currency:string;date:string;setDate:(v:string)=>void;context:DetailContext}){
    const [search,setSearch]=useState(''),[querySearch,setQuerySearch]=useState(''),[page,setPage]=useState(0);
    useEffect(()=>{if(search.trim()===querySearch)return;const timer=setTimeout(()=>{setQuerySearch(search.trim());setPage(0);},250);return()=>clearTimeout(timer);},[search,querySearch]);
    const detail=usePortfolioDetail<PortfolioTrades>(context,new URLSearchParams({view:'trades',page:String(page),date,q:querySearch}));
    const trades=detail.data?.trades??[],total=detail.data?.total??0;
    const pages=Math.max(1,Math.ceil(total/PORTFOLIO_TRADE_PAGE_SIZE)),current=detail.data?.page??page;
    return <Panel title="Trade history" sub="Flex executions; daily activity supersedes confirmations" action={<div className="flex flex-wrap gap-2"><input aria-label="Filter symbol" className="rounded-md border border-line bg-frame p-2 text-xs w-36" placeholder="Symbol" value={search} maxLength={80} onChange={e=>setSearch(e.target.value)}/><input type="date" aria-label="Filter date" className="rounded-md border border-line bg-frame p-2 text-xs" value={date} onChange={e=>{setDate(e.target.value);setPage(0);}}/>{date&&<button className="btn btn-ghost text-xs" onClick={()=>{setDate('');setPage(0);}}>Clear</button>}</div>}>
      <div className="overflow-x-auto"><table className="w-full text-xs"><thead className="text-faint border-b border-line"><tr>{['Date / time','Symbol','Side','Qty','Fill price','Commission','Realized P&L','Source'].map(s=><th key={s} className="p-2 font-medium text-start whitespace-nowrap">{s}</th>)}</tr></thead><tbody>{trades.map((t,i)=><tr key={t.date+t.key+i} className="border-b border-line"><td className="num p-2 whitespace-nowrap">{t.date}<br/><span className="text-faint">{t.time}</span></td><td className="p-2">{t.appSymbol?<Link className="text-brand-ink" href={'/stocks/'+encodeURIComponent(t.appSymbol)}>{t.symbol}</Link>:t.symbol}<span className="block text-faint">{t.asset}</span></td><td className={cn('p-2 font-semibold',t.side==='BUY'?'text-up':'text-down')}>{t.side}</td><td className="num p-2">{qty(t.quantity)}</td><td className="num p-2">{flexMoney(t.price,t.currency)}</td><td className="num p-2">{flexMoney(t.commission,t.commissionCurrency)}</td><td className={cn('num p-2',tone(t.realizedBase))}>{flexMoney(t.realizedBase,currency,true)}</td><td className="text-xs text-faint p-2">{t.source}</td></tr>)}</tbody></table></div>
      {!detail.data?<DetailNotice error={detail.error} retry={detail.retry} label="Loading trades…"/>:<>{!trades.length&&<p className="text-faint text-sm text-center py-5">No matching executions.</p>}<div className="flex justify-between items-center mt-3 text-xs text-faint"><span>{total} trades{detail.data.tradesTruncated?' · limited to newest 10,000':''}</span><div className="flex gap-2"><button aria-label="Previous trade page" className="btn btn-ghost px-2" disabled={current===0} onClick={()=>setPage(current-1)}>‹</button><span>{current+1} / {pages}</span><button aria-label="Next trade page" className="btn btn-ghost px-2" disabled={current>=pages-1} onClick={()=>setPage(current+1)}>›</button></div></div></>}
    </Panel>;
}
function SyncSettings({data,busy,run,reload,context}:{data:PortfolioOverview;busy:boolean;run:(operation:()=>Promise<void>)=>void;reload:()=>Promise<void>;context:DetailContext}){
    const detail=usePortfolioDetail<PortfolioSettingsLog>(context,new URLSearchParams({view:'settings'}));
    const logs=detail.data?.logs??[];
    const tokenRef=useRef<HTMLInputElement>(null), fileRef=useRef<HTMLInputElement>(null);
    const [activity,setActivity]=useState(data.settings.activityQueryId),[confirmation,setConfirmation]=useState(data.settings.confirmationQueryId),[expiry,setExpiry]=useState(data.settings.expiresOn),[daily,setDaily]=useState(data.settings.dailyEnabled),[intraday,setIntraday]=useState(data.settings.confirmationEnabled);
    const [from,setFrom]=useState(addDays(today,-365)),[to,setTo]=useState(addDays(today,-1)),[kind,setKind]=useState<FlexKind>('activity'),[progress,setProgress]=useState('');
    const save=()=>run(async()=>{const token=tokenRef.current?.value.trim();await apiPost({action:'save',token:token||undefined,activityQueryId:activity.trim(),confirmationQueryId:confirmation.trim(),expiresOn:expiry,dailyEnabled:daily,confirmationEnabled:intraday});if(tokenRef.current)tokenRef.current.value='';await reload();await apiPost({action:'sync',kind:'activity'});});
    const importRange=()=>run(async()=>{
        if(!from||!to||from>to||to>today||(Date.parse(to)-Date.parse(from))/86400000>3650)throw new Error('invalid_range');
        let cursor=from,completed=0;
        while(cursor<=to){const end=addDays(cursor,364)<to?addDays(cursor,364):to;setProgress('Importing '+cursor+' → '+end);await apiPost({action:'sync',kind:'activity',from:cursor,to:end});completed++;cursor=addDays(end,1);if(cursor<=to)await new Promise(r=>setTimeout(r,6500));}
        setProgress('Completed '+completed+' historical batch(es).');
    });
    const upload=()=>run(async()=>{const f=fileRef.current?.files?.[0];if(!f)throw new Error('invalid_body');const form=new FormData();form.append('report',f);form.append('kind',kind);await apiPost(form);if(fileRef.current)fileRef.current.value='';});
    return <>
       <div className="grid gap-3 lg:grid-cols-2"><Panel title="Flex connection" sub="Token stays encrypted on the server; never returned to the browser.">
        <div className="space-y-4"><label className="block text-sm text-muted-foreground">Flex Web Service Token<input ref={tokenRef} type="password" name="flex-token" autoComplete="new-password" placeholder={data.connected?'•••••••• (leave blank to keep)':'Paste the read-only Flex token'} className="block w-full mt-2 rounded-lg border border-line bg-frame p-3 text-white"/></label>
        <label className="block text-sm text-muted-foreground">Activity Flex Query ID<input inputMode="numeric" value={activity} onChange={e=>setActivity(e.target.value)} className="block w-full mt-2 rounded-lg border border-line bg-frame p-3 text-white" placeholder="Required"/></label>
        <label className="block text-sm text-muted-foreground">Trade Confirmation Query ID (optional)<input inputMode="numeric" value={confirmation} onChange={e=>setConfirmation(e.target.value)} className="block w-full mt-2 rounded-lg border border-line bg-frame p-3 text-white" placeholder="Optional"/></label>
        <label className="block text-sm text-muted-foreground">Token expires on (optional)<input type="date" value={expiry} onChange={e=>setExpiry(e.target.value)} className="block mt-2 rounded-lg border border-line bg-frame p-2 text-white"/></label>
        <div className="flex flex-wrap gap-2"><button className="btn btn-primary" disabled={busy||!activity} onClick={save}>Save & verify</button><button className="btn btn-ghost" disabled={busy||!data.connected} onClick={()=>run(async()=>{if(window.confirm('Disconnect Flex and keep imported history?'))await apiPost({action:'disconnect'});})}>Disconnect</button></div>
        <p className="text-xs text-faint">Client Portal → Performance & Reports → Flex Queries. <a className="text-brand-ink underline" href="https://www.interactivebrokers.com/docs/web-api/flex-web-service/client-portal-configuration/enable-and-create-access-token" target="_blank" rel="noreferrer">Official setup</a>. One account, XML format; enable daily NAV breakdown and execution-level trades.</p></div>
       </Panel>
       <Panel title="Sync & import" sub="Only Flex report access; no live brokerage session or order permissions.">
        <div className="space-y-4"><label className="flex gap-2 items-center"><input type="checkbox" checked={daily} onChange={e=>setDaily(e.target.checked)} className="accent-brand"/><span className="text-sm">Daily Activity sync after 09:00 Beijing time</span></label>
        <label className="flex gap-2 items-center"><input type="checkbox" checked={intraday} disabled={!confirmation} onChange={e=>setIntraday(e.target.checked)} className="accent-brand"/><span className="text-sm">Optional intraday confirmations every 15 min</span></label>
        <p className="text-xs text-faint">Click Save & verify to persist the schedule. Missing/not-ready reports retain the last known data.</p>
        <div className="border border-line rounded-lg p-3"><b className="text-sm">Import account history</b><p className="text-xs text-faint mb-2">Reports are requested in batches up to one year. Import from the account opening date, as available in IBKR.</p><div className="flex flex-wrap gap-2"><label className="text-xs text-faint">From<input type="date" className="block p-2 border border-line rounded bg-frame" value={from} onChange={e=>setFrom(e.target.value)}/></label><label className="text-xs text-faint">To<input type="date" className="block p-2 border border-line rounded bg-frame" value={to} onChange={e=>setTo(e.target.value)}/></label></div><button className="btn btn-ghost text-brand-ink mt-3" disabled={busy||!data.connected} onClick={importRange}>Import date range →</button><p className="text-xs text-faint" aria-live="polite">{progress}</p></div>
        <div className="border border-line rounded-lg p-3"><b className="text-sm">Import XML file</b><p className="text-xs text-faint mb-2">For historical reports not available from the API. Max 8 MB, activity report first.</p><select className="bg-frame border border-line rounded p-2 text-xs" value={kind} onChange={e=>setKind(e.target.value as FlexKind)}><option value="activity">Activity</option><option value="confirmation">Trade Confirmation</option></select><input ref={fileRef} type="file" accept=".xml,text/xml,application/xml" className="block mt-3 w-full text-xs" aria-label="Flex XML report"/><button className="btn btn-ghost text-brand-ink mt-3" onClick={upload} disabled={busy}>Import XML</button></div>
        </div>
       </Panel></div>
       <Panel title="Synchronization log" sub={'Coverage: '+(data.coverage.from??'—')+' → '+(data.coverage.to??'—')}>
         <div className="overflow-x-auto"><table className="w-full text-xs"><thead className="text-faint"><tr>{['Run time','Report date','Report','Status','Days','Trades'].map(s=><th key={s} className="p-2 text-start font-medium">{s}</th>)}</tr></thead><tbody>{logs.map((l,i)=><tr key={l.at+i} className="border-t border-line"><td className="p-2">{new Date(l.at).toLocaleString()}</td><td className="p-2">{l.date??'—'}</td><td className="p-2">{l.kind}</td><td className={cn('p-2',l.status==='ok'?'text-up':'text-warn')}>{l.status==='ok'?'Success':errText[l.error??'']??'Error'}</td><td className="p-2">{l.days??'—'}</td><td className="p-2">{l.trades??'—'}</td></tr>)}</tbody></table></div>{!detail.data?<DetailNotice error={detail.error} retry={detail.retry} label="Loading synchronization log…"/>:!logs.length&&<p className="text-faint text-sm py-4">No synchronization history yet.</p>}
       </Panel>
    </>;
}
const tradeRatio=(value:number|null)=>value==null?'—':value.toFixed(2)+'×';
const tradeWinRate=(value:number|null)=>value==null?'—':value.toFixed(1)+'%';
const statsColumns=[{key:'count',label:'Closed'},{key:'winRate',label:'Win rate'},{key:'payoff',label:'Payoff'},{key:'profitFactor',label:'Profit factor'},{key:'netPnl',label:'Net realized P&L'}] as const;
type StatsSortKey=typeof statsColumns[number]['key'];
const statCell=(key:StatsSortKey,m:TradeStatsMetrics,currency:string)=>key==='count'?String(m.count):key==='winRate'?tradeWinRate(m.winRate):key==='netPnl'?flexMoney(m.netPnl,currency,true):tradeRatio(m[key]);
function TradeStats({context,currency,onSettings,connected,busy,coverage,run}:{context:DetailContext;currency:string;onSettings:()=>void;connected:boolean;busy:boolean;coverage:PortfolioOverview['coverage'];run:(operation:()=>Promise<void>)=>void}){
    const [period,setPeriod]=useState<PortfolioPeriod>('ALL'),[asset,setAsset]=useState<TradeStatsAsset>('all'),[symbol,setSymbol]=useState(''),[group,setGroup]=useState<TradeStatsGroup>('asset'),[mode,setMode]=useState<TradeStatsMode>('auto'),[detailKey,setDetailKey]=useState(''),[page,setPage]=useState(0);
    const [sort,setSort]=useState<{key:StatsSortKey;desc:boolean}>({key:'count',desc:true});
    const [refreshProgress,setRefreshProgress]=useState('');
    const refreshHistory=()=>run(async()=>{
        const from=coverage.from,to=coverage.to;
        if(!from||!to||from>to||to>today||(Date.parse(to)-Date.parse(from))/86400000>4000)throw new Error('invalid_range');
        let cursor=from,updated=0,unmatched=0,conflicts=0;
        while(cursor<=to){
            const end=addDays(cursor,364)<to?addDays(cursor,364):to;
            setRefreshProgress('Refreshing trade fields '+cursor+' → '+end+'…');
            const response=await apiPost({action:'refresh-trade-metadata',from:cursor,to:end});
            updated+=response.updated??0;unmatched+=response.unmatched??0;conflicts+=response.conflicts??0;
            cursor=addDays(end,1);if(cursor<=to)await new Promise(r=>setTimeout(r,6500));
        }
        setRefreshProgress('Metadata refreshed: '+updated+' executions updated, '+unmatched+' unmatched, '+conflicts+' conflicts. Financial balances and P&L preserved.');
    });
    const params=new URLSearchParams({view:'trade-stats',period,asset,symbol,group,mode,detail:detailKey,page:String(page)});
    const detail=usePortfolioDetail<TradeStatsResult>(context,params);
    const data=detail.data;
    const resetDetail=()=>{setDetailKey('');setPage(0);};
    const options=[...new Set([...(data?.symbols??[]),...(symbol?[symbol]:[])])];
    const metrics=data?.summary;
    const rows=useMemo(()=>[...(data?.breakdown??[])].sort((a,b)=>{
        const x=a.metrics[sort.key],y=b.metrics[sort.key];
        if(x===null||y===null)return x===y?a.label.localeCompare(b.label):x===null?1:-1;
        return (sort.desc?y-x:x-y)||a.label.localeCompare(b.label);
    }),[data,sort]);
    const unit=data?.mode==='orders'?'order':'execution';
    const approx=data?.mode==='executions';
    const selectClass='rounded-lg border border-line bg-frame px-2.5 py-2 text-xs text-foreground';
    return <>
        <div className="page-head flex flex-wrap gap-3 items-center justify-between">
            <div><h2 className="text-lg font-bold">Trade Stats</h2><p className="text-xs text-faint">Evaluate trade quality using IBKR realized P&L.</p></div>
            <div className="flex flex-wrap gap-1.5 items-center">
                {periods.map(p=><button key={p} className={cn('btn btn-ghost px-2 text-xs',period===p&&'bg-brand-soft text-brand-ink')} aria-pressed={period===p} onClick={()=>{setPeriod(p);resetDetail();}}>{p}</button>)}
                <select className={selectClass} aria-label="Trade stats asset class" value={asset} onChange={e=>{setAsset(e.target.value as TradeStatsAsset);resetDetail();}}><option value="all">All assets</option><option value="stocks">Stocks / ETFs</option><option value="options">Options</option><option value="other">Other</option></select>
                <select className={selectClass} aria-label="Trade stats symbol" value={symbol} onChange={e=>{setSymbol(e.target.value);resetDetail();}}><option value="">All symbols</option>{options.map(s=><option key={s} value={s}>{s}</option>)}</select>
                <select className={selectClass} aria-label="Trade stats calculation mode" value={mode} onChange={e=>{setMode(e.target.value as TradeStatsMode);resetDetail();}}><option value="auto">Auto mode</option><option value="orders">Closing orders</option><option value="executions">Executions (legacy)</option></select>
            </div>
        </div>
        {!data?<Panel title="Trade Stats"><DetailNotice error={detail.error} retry={detail.retry} label="Loading closed-trade statistics…"/></Panel>:<>
            <div className={cn('rounded-lg border border-line p-3 text-xs flex flex-wrap gap-x-4 gap-y-1 items-center',approx||data.quality.partial?'text-warn bg-frame':'text-muted-foreground bg-brand-soft/30')}>
                <strong>{approx?'Execution-level estimate (not an order win rate)':'Confirmed closing orders · per contract and side'}</strong>
                <span>{data.from??'—'} → {data.to??'—'}</span>
                <span>{data.quality.orderRecords} orders · {data.quality.executionRecords} realized executions</span>
                {data.quality.truncated&&<span>History limited to the newest 10,000 execution rows.</span>}
                {data.quality.partial&&<span>Incomplete coverage: {data.quality.missingOrder} missing order IDs · {data.quality.unknownClose} unknown open/close · {data.quality.missingPnl} missing or inconsistent P&L · {data.quality.unresolvedCorrections} unresolved corrections · {data.quality.skippedOrders} incomplete orders.</span>}
                {(approx||data.quality.partial)&&<span>Legacy zero or missing P&L without closing evidence is excluded. For exact order results, enable IB Order ID, Open/Close Indicator, Notes/Codes and Realized PNL in Activity Flex, then refresh historical trade fields. <button className="underline" onClick={onSettings}>Sync settings</button>.</span>}
                {(approx||data.quality.partial)&&connected&&coverage.from&&coverage.to&&<button className="btn btn-ghost text-xs text-brand-ink" disabled={busy} onClick={refreshHistory}>Refresh historical trade fields</button>}
                {refreshProgress&&<span role="status">{refreshProgress}</span>}
            </div>
            <div className="grid grid-cols-2 gap-3">
                <KPI label={approx?'Observed win rate':'Win rate'} value={tradeWinRate(metrics!.winRate)} color="text-brand-ink" hint={metrics!.wins+' wins / '+metrics!.count+' closed '+unit+'s'}/>
                <KPI label="Payoff ratio" value={tradeRatio(metrics!.payoff)} color="text-brand-ink" hint={flexMoney(metrics!.avgWin,currency,true)+' / '+flexMoney(metrics!.avgLoss==null?null:-metrics!.avgLoss,currency,true)+' avg. win / loss'}/>
                <KPI label="Profit factor" value={tradeRatio(metrics!.profitFactor)} hint={metrics!.count?flexMoney(metrics!.grossProfit,currency,true)+' / '+flexMoney(-metrics!.grossLoss,currency,true):'No confirmed realized results'}/>
                <KPI label="Expectancy" value={flexMoney(metrics!.expectancy,currency,true)} color={tone(metrics!.expectancy)} hint={'Per '+unit+' · Net realized P&L '+flexMoney(metrics!.netPnl,currency,true)}/>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
                <Panel title="Outcome distribution" sub={metrics!.count+' counted '+unit+'s; break-even requires confirmed closing evidence.'}>
                    {metrics!.count>0?<div className="flex h-3 rounded-full overflow-hidden bg-frame gap-px mb-4" role="img" aria-label="Winning, losing and break-even distribution">
                        {([['Wins',metrics!.wins,'bg-up'],['Losses',metrics!.losses,'bg-down'],['Break-even',metrics!.breakEven,'bg-[var(--faint)]']] as const).map(([k,n,c])=>n>0&&<span key={k} className={c} style={{width:(100*n/metrics!.count)+'%'}} title={k+' '+n}/>)}
                    </div>:<div className="h-3 rounded-full bg-frame mb-4"/>}
                    <div className="grid grid-cols-3 gap-2">{([['Wins',metrics!.wins,'text-up'],['Losses',metrics!.losses,'text-down'],['Break-even',metrics!.breakEven,'text-faint']] as const).map(([k,n,c])=><div key={k} className="border-e border-line last:border-0"><div className="text-xs text-faint">{k}</div><div className={cn('num text-xl font-semibold',c)}>{n}</div><div className="text-xs text-faint">{tradeWinRate(metrics!.count?100*n/metrics!.count:null)}</div></div>)}</div>
                </Panel>
                <Panel title="Average win vs. loss" sub={'Base-currency realized P&L per winning or losing '+unit+'.'}>
                    <div className="space-y-3">{([['Avg. winner',metrics!.avgWin,'bg-up','text-up'],['Avg. loser',metrics!.avgLoss,'bg-down','text-down']] as const).map(([k,n,bar,color],i)=><div key={k} className="flex flex-wrap items-center gap-2 text-xs"><span className="w-24 text-faint">{k}</span><div className="flex-1 min-w-12 h-2.5 rounded-full bg-frame overflow-hidden"><div className={cn('h-full rounded-full',bar)} style={{width:100*(n??0)/Math.max(metrics!.avgWin??0,metrics!.avgLoss??0,0.00001)+'%'}}/></div><b className={cn('num text-end min-w-16',color)}>{flexMoney(n==null?null:i===1?-n:n,currency,true)}</b></div>)}</div>
                    <div className="border-t border-line mt-4 pt-2 text-xs text-faint flex flex-wrap justify-between gap-2"><span>Average win ÷ absolute average loss</span><b className="text-brand-ink">{tradeRatio(metrics!.payoff)}</b></div>
                </Panel>
            </div>
            <Panel title="Performance breakdown" sub="Select a row to inspect the corresponding closed records." action={<select className={selectClass} aria-label="Trade stats group by" value={group} onChange={e=>{setGroup(e.target.value as TradeStatsGroup);resetDetail();}}><option value="asset">By asset class</option><option value="symbol">By symbol</option><option value="month">By month</option></select>}>
                <div className="overflow-x-auto"><table className="w-full text-xs whitespace-nowrap min-w-[620px]"><thead className="border-b border-line text-faint"><tr><th className="py-2 px-2 text-start font-medium">{group==='asset'?'Asset class':group==='symbol'?'Underlying':'Month'}</th><th aria-sort={sort.key==='count'?(sort.desc?'descending':'ascending'):'none'} className="p-2 text-end font-medium"><button className="inline-flex items-center gap-1" onClick={()=>setSort({key:'count',desc:sort.key==='count'?!sort.desc:true})}>Closed {sort.key==='count'?(sort.desc?<ArrowDown className="size-3"/>:<ArrowUp className="size-3"/>):<ArrowUpDown className="size-3"/>}</button></th><th className="p-2 text-end font-medium">W / L / BE</th>{statsColumns.slice(1).map(({key,label})=><th key={key} aria-sort={sort.key===key?(sort.desc?'descending':'ascending'):'none'} className="p-2 text-end font-medium"><button className="inline-flex items-center gap-1" onClick={()=>setSort({key,desc:sort.key===key?!sort.desc:true})}>{label} {sort.key===key?(sort.desc?<ArrowDown className="size-3"/>:<ArrowUp className="size-3"/>):<ArrowUpDown className="size-3"/>}</button></th>)}</tr></thead>
                    <tbody>{rows.map(row=><tr key={row.key} className={cn('border-b border-line',detailKey===row.key&&'bg-brand-soft/30')}><td className="p-2"><button className="text-brand-ink font-semibold text-start hover:underline" aria-expanded={detailKey===row.key} onClick={()=>{setDetailKey(detailKey===row.key?'':row.key);setPage(0);}}>{row.label}</button></td><td className="num p-2 text-end">{row.metrics.count}</td><td className="num p-2 text-end">{row.metrics.wins} / {row.metrics.losses} / {row.metrics.breakEven}</td>{statsColumns.slice(1).map(({key})=><td key={key} className={cn('num p-2 text-end',key==='netPnl'&&tone(row.metrics.netPnl))}>{statCell(key,row.metrics,currency)}</td>)}</tr>)}
                    <tr className="font-semibold"><td className="p-2">ALL</td><td className="num p-2 text-end">{metrics!.count}</td><td className="num p-2 text-end">{metrics!.wins} / {metrics!.losses} / {metrics!.breakEven}</td>{statsColumns.slice(1).map(({key})=><td key={key} className={cn('num p-2 text-end',key==='netPnl'&&tone(metrics!.netPnl))}>{statCell(key,metrics!,currency)}</td>)}</tr></tbody></table></div>
                {!rows.length&&<p className="py-3 text-center text-xs text-faint">No verified closed records for these filters.</p>}
            </Panel>
            {data.detail&&<Panel title={'Closed '+unit+'s · '+data.detail.label} sub={data.detail.total+' records'} action={<button className="btn btn-ghost text-xs" onClick={resetDetail}>Close details</button>}>
                <div className="overflow-x-auto"><table className="w-full text-xs whitespace-nowrap"><thead className="border-b border-line text-faint"><tr>{['Close date','Instrument','Underlying','Side','Fills','Realized P&L'].map((h,i)=><th key={h} className={cn('p-2 font-medium',i>=4?'text-end':'text-start')}>{h}</th>)}</tr></thead><tbody>{data.detail.rows.map((r,i)=><tr key={r.date+':'+r.symbol+':'+i} className="border-b border-line"><td className="p-2">{r.date}</td><td className="p-2 font-semibold">{r.symbol}</td><td className="p-2">{r.underlying}</td><td className="p-2">{r.side}</td><td className="p-2 text-end num">{r.fills}</td><td className={cn('p-2 text-end num',tone(r.pnl))}>{flexMoney(r.pnl,currency,true)}</td></tr>)}</tbody></table></div>
                <div className="flex items-center justify-between gap-2 mt-2"><button className="btn btn-ghost text-xs" disabled={data.detail.page===0} onClick={()=>setPage(data.detail!.page-1)}>Previous</button><span className="text-xs text-faint">{data.detail.page+1} / {Math.max(1,Math.ceil(data.detail.total/50))}</span><button className="btn btn-ghost text-xs" disabled={(data.detail.page+1)*50>=data.detail.total} onClick={()=>setPage(data.detail!.page+1)}>Next</button></div>
            </Panel>}
            <div className="rounded-lg border border-line bg-brand-soft/30 p-3 text-xs text-muted-foreground"><strong className="text-brand-ink">Calculation scope</strong> · Realized P&L from Activity Flex, net of broker-reported commissions (not deducted twice). Open positions, mark-to-market, dividends, deposits and withdrawals are excluded. Confirmed order stats group split fills by IB order ID, contract and side; they do not estimate multi-leg strategy P&L or full holding-period round trips.</div>
        </>}
    </>;
}
function Attribution({context,currency}:{context:DetailContext;currency:string}){
    const detail=usePortfolioDetail<PortfolioAttribution>(context,new URLSearchParams({view:'attribution'}));
    const data=detail.data;
    if(!data)return <Panel title="Attribution"><DetailNotice error={detail.error} retry={detail.retry} label="Loading attribution…"/></Panel>;
    return <><Contribution rows={data.contributions} currency={currency} partial={!data.contributionComplete}/>
        <Panel title="Underlying P&L breakdown" sub="Realized execution P&L and latest unrealized; dividends and commissions shown separately (not additive to MTM)."><div className="overflow-x-auto"><table className="w-full text-xs"><thead className="text-faint border-b border-line"><tr>{['Underlying','Realized (imported)','Open unrealized','Dividends / tax','Commission'].map(s=><th key={s} className="p-2 text-end first:text-start">{s}</th>)}</tr></thead><tbody>{data.securityPnl.map(r=><tr key={r.symbol} className="border-b border-line"><td className="p-2 font-semibold">{r.symbol}</td>{[r.realized,r.unrealized,r.dividends,r.commission].map((n,i)=><td key={i} className={cn('p-2 text-end num',tone(n))}>{flexMoney(n,currency,true)}</td>)}</tr>)}</tbody></table></div>{!data.securityPnl.length&&<p className="text-sm text-faint py-4">No execution or position detail imported.</p>}</Panel></>;
}
export default function PortfolioDashboard(){
    const [data,setData]=useState<PortfolioOverview>();const [error,setError]=useState<string>(),[busy,setBusy]=useState(false),[view,setView]=useState<View>('overview'),[period,setPeriod]=useState<PortfolioPeriod>('ALL'),[historyOffset,setHistoryOffset]=useState(0),[benchmarkTicker,setBenchmarkTicker]=useState<PortfolioBenchmarkTicker>('SPY'),[tradeDate,setTradeDate]=useState('');
    const detailCache=useRef<DetailCache>(new Map()),[revision,setRevision]=useState(0);
    const context={cache:detailCache.current,revision};
    const qqq=usePortfolioDetail<PortfolioBenchmark>(context,new URLSearchParams({view:'benchmark',ticker:'QQQ'}),!!data&&view==='overview'&&benchmarkTicker==='QQQ');
    const benchmark=benchmarkTicker==='SPY'?data?.benchmark:qqq.data?.benchmark??undefined;
    const benchmarkDetail={loading:benchmarkTicker==='QQQ'&&!qqq.data&&!qqq.error,unavailable:benchmarkTicker==='QQQ'&&(!!qqq.error||qqq.data?.benchmark===null),retry:qqq.retry};
    const load=async()=>{try{setData(await getOverview());}finally{detailCache.current.clear();setRevision(n=>n+1);}};
    useEffect(()=>{let dead=false;const controller=new AbortController();void getOverview(controller.signal).then(v=>{if(!dead)setData(v);}).catch(e=>{if(!dead)setError(e.message);});return()=>{dead=true;controller.abort();};},[]);
    const run=(operation:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError(undefined);void operation().catch(e=>setError(String(e.message))).finally(async()=>{try{await load();}catch(e){setError(old=>old??(e instanceof Error?e.message:'storage_unavailable'));}setBusy(false);});};
    const timeWindow=useMemo(()=>portfolioTimeWindow(data?.days??[],period,historyOffset),[data,period,historyOffset]);
    const days=timeWindow.days;
    const selectPeriod=(next:PortfolioPeriod)=>{setPeriod(next);setHistoryOffset(0);};
    const totals=useMemo(()=>dailyTotals(days),[days]);
    const currency=data?.currency??'USD',latest=data?.days.at(-1),pending=data?.connected&&!data.lastSuccessDate,connected=data?.connected&&!!data.lastSuccessDate&&!data.lastError;
    const first=data?.days[0],all=data?dailyTotals(data.days):null;
    const allBroker=data?brokerPeriodSummary(data,data.days,true):null,rangeBroker=data?brokerPeriodSummary(data,days,period==='ALL'):null;
    const allPnl=allBroker?.pnl??(all?.complete?all.pnl:null),allFlows=allBroker?.flows??all?.flows??null;
    const selectedBenchmark=benchmarkSeries(days,benchmark,rangeBroker?.from).at(-1)?.value;
    const positionNav=data?.positionDate?data.days.find(d=>d.date===data.positionDate)?.nav??null:null;
    const allocationDate=data?.positionDate?data.days.find(d=>d.date===data.positionDate):undefined;
    const expiryDays=data?.settings.expiresOn?Math.ceil((Date.parse(data.settings.expiresOn)-Date.parse(today))/86400000):null;
    return <>
       <header className="page-head flex flex-wrap gap-3 items-center justify-between"><div><h1 className="page-title flex items-center gap-2"><Wallet className="size-6"/> Portfolio</h1><p className="page-sub">IBKR Flex · {data?.account??'No linked account'} · {currency} · Read only</p></div><div className="flex flex-wrap gap-2 items-center"><span className={cn('pill',connected?'text-up':'text-warn')}>{connected?'● Report '+data?.lastSuccessDate:pending?'Configured · verify connection':data?.lastError?'Needs attention':'Not connected'}</span><button className="btn btn-ghost" onClick={()=>setView('settings')}><Settings2 className="size-4"/> Sync settings</button><button className="btn btn-primary" disabled={busy||!data?.connected} onClick={()=>run(async()=>{await apiPost({action:'sync',kind:'activity'});if(data?.settings.confirmationEnabled)await apiPost({action:'sync',kind:'confirmation'});})}><RefreshCw className={cn('size-4',busy&&'animate-spin')}/> {busy?'Synchronizing…':'Sync now'}</button></div></header>
       <nav aria-label="Portfolio sections" className="flex flex-wrap gap-1 border-b border-line pb-2">{views.map(({key,label})=><button key={key} className={cn('btn btn-ghost text-sm',view===key&&'bg-brand-soft text-brand-ink')} aria-pressed={view===key} onClick={()=>setView(key)}>{key==='calendar'&&<CalendarDays className="size-4"/>}{key==='trades'&&<ArrowLeftRight className="size-4"/>}{label}</button>)}</nav>
       {expiryDays!==null&&expiryDays<=7&&data?.connected&&<div role="status" className="rounded-lg border border-line p-3 text-warn text-sm">{expiryDays<0?'Flex token has expired.':'Flex token expires in '+expiryDays+' day(s).'} <button className="underline ms-2" onClick={()=>setView('settings')}>Update token</button></div>}
       {(error||data?.lastError)&&<div role="alert" className="rounded-lg border border-line bg-card px-3 py-2 text-warn text-sm">{errText[error??data?.lastError??'']??'Portfolio request failed.'} <button className="underline ms-2" onClick={()=>{setError(undefined);setView('settings');}}>Sync settings</button></div>}
       {!data?<Panel title="Portfolio"><div className="py-12 text-center text-faint">{error?'Unable to load portfolio.':'Loading private portfolio…'}{error&&<button className="btn btn-ghost ms-2" onClick={()=>{setError(undefined);void load().catch(e=>setError(e.message));}}>Retry</button>}</div></Panel>:null}
       {data&&!data.days.length&&view!=='settings'&&<Panel title="Connect IBKR"><p className="text-sm text-faint">Import your first Flex report to see actual portfolio values. No sample or live data is invented.</p><button className="btn btn-primary mt-3" onClick={()=>setView('settings')}>Configure Flex →</button></Panel>}
       {data&&view==='overview'&&data.days.length>0&&<>
          <div className="grid grid-cols-2 gap-3">
              <KPI label="Net asset value" value={flexMoney(latest?.nav,currency)} hint={latest?.date}/>
              <KPI label="Net external flow" value={flexMoney(allFlows,currency,true)} hint={'Imported since '+(first?.date??'—')}/>
              <KPI label="Net P&L" value={flexMoney(allPnl,currency,true)} color={tone(allPnl)} hint={allPnl!==null?'Imported report period; incl. fees':'Incomplete history / flows'}/>
              <KPI label="Time-weighted return" value={percent(rangeBroker?.twr??totals.twr)} color={tone(rangeBroker?.twr??totals.twr)} hint={(timeWindow.offset>0?(days[0].date+' → '+days.at(-1)!.date):period)+' · '+benchmarkTicker+' '+percent(selectedBenchmark)}/>
              <KPI label="Cash" value={flexMoney(latest?.cash,currency)} hint={latest?.nav&&latest.cash!==null?(100*latest.cash/latest.nav).toFixed(1)+'% of NAV':'Report date'}/>
          </div>
          <div className="grid gap-3 xl:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)]"><PerfChart days={days} data={data} period={period} setPeriod={selectPeriod} currency={currency} offset={timeWindow.offset} maxOffset={timeWindow.maxOffset} setOffset={setHistoryOffset} benchmarkTicker={benchmarkTicker} setBenchmarkTicker={setBenchmarkTicker} benchmark={benchmark} benchmarkDetail={benchmarkDetail}/><Allocation positions={data.positions} latest={allocationDate} currency={currency}/></div>
          <div className="grid gap-3 xl:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)]"><Positions positions={data.positions} date={data.positionDate} nav={positionNav} currency={currency}/><Contribution rows={data.contributions} partial={!data.contributionComplete} currency={currency} limit={8}/></div>
          <Panel title="Daily P&L calendar" sub="See every report date and drill into underlying attribution." action={<button className="btn btn-ghost text-brand-ink" onClick={()=>setView('calendar')}>Open calendar →</button>}><div className="flex flex-wrap gap-2">{data.days.slice(-7).map(d=><button key={d.date} className={cn('flex-1 min-w-24 rounded-lg border border-line p-2 text-start',d.pnl!=null&&d.pnl>0?'bg-up-soft':d.pnl!=null&&d.pnl<0?'bg-down-soft':'bg-frame')} onClick={()=>setView('calendar')}><span className="text-xs text-faint">{d.date}</span><b className={cn('num block text-sm',tone(d.pnl))}>{flexMoney(d.pnl,currency,true)}</b></button>)}</div></Panel>
       </>}
       {data&&view==='calendar'&&<Calendar summaryDays={data.days} context={context} currency={currency} busy={busy} onSync={data.connected?date=>run(async()=>{await apiPost({action:'sync',kind:'activity',from:date,to:date});}):undefined} onMonthSync={data.connected?(from,to)=>run(async()=>{await apiPost({action:'sync',kind:'activity',from,to});}):undefined} onTrades={date=>{setTradeDate(date);setView('trades');}}/>}
       {data&&view==='trades'&&<TradeTable context={context} currency={currency} date={tradeDate} setDate={setTradeDate}/>}
       {data&&view==='trade-stats'&&<TradeStats context={context} currency={currency} onSettings={()=>setView('settings')} connected={data.connected} busy={busy} coverage={data.coverage} run={run}/>}
       {data&&view==='attribution'&&<Attribution context={context} currency={currency}/>}
       {data&&view==='settings'&&<SyncSettings data={data} busy={busy} run={run} reload={load} context={context}/>}
    </>;
}
