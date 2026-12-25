'use client';
import { useCallback,useEffect,useMemo,useRef,useState } from 'react';
import { ArrowUpRight, RefreshCw, Newspaper } from 'lucide-react';
import { useLocale,useTranslations } from 'next-intl';
import Panel from '@/components/Panel';
import type { NewsOutcome, NewsSnapshot, NewsCategory } from '@/lib/stock-news-core';

type Filter='all'|NewsCategory;
const filters:Filter[]=['all','company','earnings','analysis'];
const PAGE_SIZE=3;
const PAGE_INCREMENT=5;
export default function StockNewsCard({symbol}:{symbol:string}){
    const t=useTranslations('StockNews');const locale=useLocale();
    const [snapshot,setSnapshot]=useState<NewsSnapshot>();const [loading,setLoading]=useState(true);const [refreshing,setRefreshing]=useState(false);const [outcome,setOutcome]=useState<NewsOutcome>();const [failure,setFailure]=useState(false);
    const [filter,setFilter]=useState<Filter>('all');const [sort,setSort]=useState<'newest'|'oldest'>('newest');const [limit,setLimit]=useState(PAGE_SIZE);
    const mounted=useRef(false);const pending=useRef(false);const latest=useRef<NewsSnapshot>(undefined);
    const accept=useCallback((data:NewsSnapshot)=>{if(mounted.current){latest.current=data;setSnapshot(data);setFailure(false);}},[]);
    const refresh=useCallback(async(mode:'manual'|'auto')=>{
        if(pending.current||!mounted.current)return;
        pending.current=true;setRefreshing(true);setOutcome(undefined);
        try{const response=await fetch('/api/stock-news',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,mode})});
            if(!response.ok)throw new Error('News refresh unavailable');const data=await response.json() as NewsSnapshot&{outcome:NewsOutcome};
            if(mounted.current){accept(data);setOutcome(data.outcome);}}
        catch{if(mounted.current)setFailure(true);}
        finally{pending.current=false;if(mounted.current)setRefreshing(false);}
    },[symbol,accept]);
    const load=useCallback(async()=>{
        if(!mounted.current||pending.current)return;pending.current=true;
        try{const response=await fetch(`/api/stock-news?symbol=${encodeURIComponent(symbol)}`,{cache:'no-store'});if(!response.ok)throw new Error('News cache unavailable');const data=await response.json() as NewsSnapshot;accept(data);}
        catch{if(mounted.current)setFailure(true);}finally{pending.current=false;if(mounted.current)setLoading(false);}
        const value=latest.current;if(mounted.current&&value?.canRefresh&&(!value.nextRefreshAt||Date.parse(value.nextRefreshAt)<=Date.now()))void refresh('auto');
    },[symbol,accept,refresh]);
    useEffect(()=>{
        mounted.current=true;void load();const wake=()=>{if(document.visibilityState==='visible')void load();};
        // Read the shared cache periodically so scheduled refreshes are reflected without reloading the page.
        const timer=window.setInterval(wake,60_000);document.addEventListener('visibilitychange',wake);
        return()=>{mounted.current=false;window.clearInterval(timer);document.removeEventListener('visibilitychange',wake);};
    },[load]);
    const items=useMemo(()=>{const list=(snapshot?.articles??[]).filter(item=>filter==='all'||item.category===filter);return sort==='oldest'?[...list].reverse():list;},[snapshot,filter,sort]);
    const format=useMemo(()=>new Intl.DateTimeFormat(locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}),[locale]);
    const pretty=(date:string|null|undefined)=>date?format.format(new Date(date)):'—';
    const status=refreshing?'refreshing':failure?'error':snapshot?.status??'empty';
    const color=status==='fresh'?'text-up':status==='refreshing'?'text-brand-ink':status==='stale'||status==='error'?'text-amber-300':'text-faint';
    return <Panel title={t('title',{symbol})} sub={t('subtitle')} className="min-w-0" action={<div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-faint">
        <span role="status" className={color}>● {t(`status_${status}`)}</span>
        <span title={snapshot?.lastSuccessAt??undefined}>{t('updated',{time:pretty(snapshot?.lastSuccessAt)})}</span>
        <button type="button" className="btn btn-ghost h-8 gap-1.5 px-2.5 text-xs" onClick={()=>void refresh('manual')} disabled={refreshing||loading||snapshot?.canRefresh===false}><RefreshCw className={`size-3.5 ${refreshing?'animate-spin':''}`} aria-hidden />{t('refresh')}</button>
        {snapshot&&<span>{t('auto',{minutes:snapshot.refreshMinutes})}</span>}
    </div>} bodyClassName="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
            <div className="flex flex-wrap gap-1" role="group" aria-label={t('filter')}>{filters.map(value=><button key={value} type="button" aria-pressed={value===filter} className={`btn btn-ghost h-7 px-2.5 text-xs ${value===filter?'is-on':''}`} onClick={()=>{setFilter(value);setLimit(PAGE_SIZE);}}>{t(`filter_${value}`)}</button>)}</div>
            <select className="form-input h-8 w-auto px-2 text-xs" aria-label={t('sort')} value={sort} onChange={e=>{setSort(e.target.value==='oldest'?'oldest':'newest');setLimit(PAGE_SIZE);}}><option value="newest">{t('newest')}</option><option value="oldest">{t('oldest')}</option></select>
        </div>
        {(failure||snapshot?.status==='error'||snapshot?.status==='stale'||outcome==='budget'||outcome==='busy'||outcome==='cooldown'||snapshot?.status==='unavailable')&&<p role="status" className="border-b border-line bg-amber-500/5 px-3 py-2 text-xs text-amber-300">{failure?t('cacheError'):outcome==='cooldown'?t('cooldown'):outcome==='busy'?t('busy'):outcome==='budget'||snapshot?.providerStatus==='budget'?t('budget'):snapshot?.status==='unavailable'?t('unavailable'):t('stale')}</p>}
        {loading&&!snapshot?<p className="px-4 py-6 text-sm text-faint">{t('loading')}</p>:items.length===0?<div className="empty-state py-6"><span className="empty-icon"><Newspaper className="size-5"/></span><h3>{t('noNews')}</h3><p>{t('noNewsBody')}</p></div>:<ul className="row-list">{items.slice(0,limit).map(item=><li key={item.id}><a href={item.url} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-3 px-3 py-3 hover:bg-hover/50">
            <span className="min-w-0 flex-1"><span dir="auto" className="line-clamp-2 font-semibold text-foreground group-hover:text-brand-ink">{item.title}</span>
                {item.summary&&<span dir="auto" className="mt-1 block line-clamp-2 text-xs text-muted-foreground">{item.summary}</span>}
                {item.impact&&<span dir="auto" className="mt-1 block line-clamp-2 text-xs text-muted-foreground"><strong className="text-faint">AlphAI: </strong>{item.impact}</span>}
                <span className="mt-1 block text-xs text-faint sm:hidden">{item.publisher} · {pretty(item.publishedAt)}</span></span>
            <span className="hidden shrink-0 flex-col items-end gap-1 text-xs text-faint sm:flex"><span>{pretty(item.publishedAt)}</span><span className="max-w-44 truncate" title={item.publisher}>{item.publisher} · {item.providers.join(' / ')}</span></span>
            <ArrowUpRight className="mt-1 size-4 shrink-0 text-faint" aria-hidden/>
        </a></li>)}</ul>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs text-faint"><span>{t('retained')}</span>{items.length>limit&&<button type="button" className="btn btn-ghost h-7 px-3" onClick={()=>setLimit(value=>value+PAGE_INCREMENT)}>{t('more')}</button>}<span>{t('cachedCount',{count:snapshot?.articles.length??0})}</span></div>
    </Panel>;
}
