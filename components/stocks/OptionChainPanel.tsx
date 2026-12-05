'use client';

import { useEffect, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import Panel from '@/components/Panel';
import { optionRows, type OptionChain, type OptionContract } from '@/lib/option-chain';

const fields = ['iv','openInterest','volume','last','bid','ask'] as const;
const putFields = [...fields].reverse();
type Field = typeof fields[number];
type ChainError = 'not_configured' | 'provider_auth' | 'rate_limited' | 'unavailable';
const chainError = (error: unknown): ChainError =>
    error === 'not_configured' || error === 'provider_auth' || error === 'rate_limited' ? error : 'unavailable';
type Props = {symbol:string; anchor?:number; id:string; close:()=>void};

export default function OptionChainPanel({ symbol, anchor, id, close }:Props) {
    const t=useTranslations('OptionChain');
    const locale=useLocale();
    const [expiration,setExpiration]=useState<string>();
    const [side,setSide]=useState<'both'|'call'|'put'>('both');
    const [scope,setScope]=useState<'near'|'all'>('near');
    const [selected,setSelected]=useState<string>();
    const [result,setResult]=useState<{key:string;data?:OptionChain;error?:ChainError}>();
    const [retry,setRetry]=useState(0);
    // Round to coalesce quote requests across users and avoid reloading on every chart tick.
    const reference=useMemo(()=>anchor && anchor>0 ? Math.max(0.01,Number(anchor.toPrecision(3))) : undefined,[anchor]);
    const key=`${symbol}:${expiration ?? ''}:${reference ?? ''}:${retry}`;
    const current=result?.key===key ? result : undefined;
    const data=current?.data;
    const options=data?.expirations ?? (result?.key.startsWith(`${symbol}:`) ? result.data?.expirations : undefined);
    const value=expiration ?? data?.expiration ?? options?.[0] ?? '';
    useEffect(()=>{
        const abort=new AbortController();
        const query=new URLSearchParams({symbol});
        if(expiration) query.set('expiration',expiration);
        if(reference) query.set('anchor',String(reference));
        void (async()=>{
            try {
                const response=await fetch(`/api/option-chain?${query}`,{signal:abort.signal});
                const payload=await response.json();
                if (abort.signal.aborted) return;
                if (response.ok && Array.isArray(payload.contracts) && Array.isArray(payload.expirations)) {
                    setResult({key,data:payload});
                } else {
                    setResult({key,error:chainError(payload?.error)});
                }
            } catch {
                if (!abort.signal.aborted) setResult({key,error:'unavailable'});
            }
        })();
        return ()=>abort.abort();
    },[symbol,expiration,reference,key]);
    const calls=side!=='put';
    const puts=side!=='call';
    const available=(data?.contracts ?? []).filter(c=>side==='both'||c.side===side);
    const rows=optionRows(available,reference,scope==='near'?13:Infinity);
    const center=reference ? optionRows(available,reference,1)[0]?.strike : undefined;
    const detail=available.find(c=>c.symbol===selected);
    const price=new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2});
    const count=new Intl.NumberFormat(locale,{maximumFractionDigits:0});
    const percent=new Intl.NumberFormat(locale,{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1});
    const time=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short',timeZone:'America/New_York'});
    function display(c:OptionContract|undefined,f:Field) {
        const n=c?.[f];
        if(n===undefined) return '—';
        return f==='iv'?percent.format(n):f==='volume'||f==='openInterest'?count.format(n):price.format(n);
    }
    function body(c:OptionContract|undefined,columns:readonly Field[]) {
        return columns.map(f=><td key={f} className="border-b border-line px-2 py-2 text-right num"
            title={f==='volume'?c?.volumeDate:f==='openInterest'?c?.openInterestDate:undefined}>
            {c && f==='bid' ? <button className="btn btn-ghost h-7 px-1" type="button"
                aria-label={`${t(c.side)} ${price.format(c.strike)} · ${t('details')}`}
                aria-pressed={detail?.symbol===c.symbol} onClick={()=>setSelected(c.symbol)}>{display(c,f)}</button> : display(c,f)}
        </td>);
    }
    return <div id={id} className="min-w-0">
        <Panel title={t('title')} sub={data?.feed==='opra'?t('opra'):t('indicative')}
            action={<button type="button" className="icon-btn" aria-label={t('close')} onClick={close}><X className="size-4" aria-hidden /></button>}>
            <div className="flex flex-wrap items-end gap-3 border-b border-line px-3 py-3 text-xs">
                <label className="grid gap-1">{t('expiration')}<select disabled={!options?.length} value={value}
                    className="rounded-md border border-line bg-card px-2 py-1.5" onChange={e=>{setExpiration(e.target.value);setSelected(undefined);}}>
                    {!options?.length && <option value="">—</option>}
                    {options?.map(d=><option key={d} value={d}>{d}</option>)}</select></label>
                <label className="grid gap-1">{t('strikes')}<select value={scope} disabled={!reference}
                    className="rounded-md border border-line bg-card px-2 py-1.5" onChange={e=>setScope(e.target.value==='all'?'all':'near')}>
                    <option value="near">{t(reference?'near':'all')}</option><option value="all">{t('all')}</option></select></label>
                <label className="grid gap-1">{t('side')}<select value={side} className="rounded-md border border-line bg-card px-2 py-1.5"
                    onChange={e=>setSide(e.target.value==='call'?'call':e.target.value==='put'?'put':'both')}>
                    <option value="both">{t('both')}</option><option value="call">{t('call')}</option><option value="put">{t('put')}</option></select></label>
                {reference!==undefined && <span className="ms-auto pb-1.5 text-faint">{symbol} · {t('lastClose', {price:price.format(anchor ?? reference)})}</span>}
            </div>
            {!current && <p role="status" className="p-4 text-sm text-faint">{t('loading')}</p>}
            {current?.error && <div className="p-4 text-sm"><p role="status">{t(current.error)}</p>
                {current.error!=='not_configured' && <button type="button" className="btn btn-ghost mt-1" onClick={()=>setRetry(n=>n+1)}>{t('retry')}</button>}</div>}
            {current?.data && !rows.length && <p role="status" className="p-4 text-sm text-faint">{t('empty')}</p>}
            {data?.truncated && <p role="status" className="px-3 pt-2 text-xs text-faint">{t('truncated')}</p>}
            {!!rows.length && <div className={`grid min-w-0 gap-3 p-3 ${detail?'2xl:grid-cols-[minmax(0,1fr)_210px]':''}`}>
                <div tabIndex={0} aria-label={t('title')} className="max-h-[460px] overflow-auto rounded-md border border-line">
                    <table dir="ltr" className="w-full whitespace-nowrap text-xs">
                        <caption className="sr-only">{t('title')}</caption>
                        <thead className="sticky top-0 z-10 bg-card">
                            <tr>{calls && <th colSpan={fields.length} scope="colgroup" className="bg-teal-500/10 py-2">{t('call')}</th>}
                                <th scope="col" rowSpan={2} className="border-x border-line bg-card px-3">{t('strike')}</th>
                                {puts && <th colSpan={putFields.length} scope="colgroup" className="bg-sky-500/10 py-2">{t('put')}</th>}</tr>
                            <tr>{(calls?fields:[]).map(f=><th key={f} scope="col" className="px-2 py-2 text-right">{t(f)}</th>)}
                                {(puts?putFields:[]).map(f=><th key={f} scope="col" className="px-2 py-2 text-right">{t(f)}</th>)}</tr>
                        </thead>
                        <tbody>{rows.map(({strike,call,put})=><tr key={strike} className={detail?.strike===strike?'bg-brand-soft':strike===center?'bg-teal-500/10':''}>
                            {calls && body(call,fields)}<th scope="row" className="border-x border-b border-line px-3 py-2 text-right num">{price.format(strike)}</th>
                            {puts && body(put,putFields)}</tr>)}</tbody>
                    </table>
                </div>
                {detail && <aside className="rounded-md border border-line p-3 text-xs">
                    <h3 className="font-semibold">{t('details')}</h3>
                    <p className="my-2 break-all font-mono">{detail.symbol}</p>
                    <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-2">
                        <dt>{t('expiration')}</dt><dd>{detail.expiration}</dd>
                        {fields.map(f=><div key={f} className="contents"><dt>{t(f)}</dt><dd>{display(detail,f)}</dd></div>)}
                        {detail.volumeDate && <><dt>{t('volumeDate')}</dt><dd>{detail.volumeDate}</dd></>}
                        {detail.openInterestDate && <><dt>{t('openInterestDate')}</dt><dd>{detail.openInterestDate}</dd></>}
                    </dl>
                    {detail.quoteAt && <p className="mt-3 text-faint">{t('quoteTime')} <time dateTime={detail.quoteAt}>{time.format(new Date(detail.quoteAt))} ET</time></p>}
                </aside>}
            </div>}
            <p className="px-3 pb-3 pt-2 text-xs text-faint">{t('method')}</p>
        </Panel>
    </div>;
}
