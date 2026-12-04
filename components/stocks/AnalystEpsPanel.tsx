'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ColorType, createChart, LineSeries, LineType, type MouseEventParams } from 'lightweight-charts';
import { useLocale, useTranslations } from 'next-intl';
import Panel from '@/components/Panel';
import { ANALYST_EPS_PERIODS, type AnalystEpsData, type AnalystEpsObservation, type AnalystEpsPeriod } from '@/lib/analyst-eps';

type Failure = 'plan_restricted' | 'not_configured' | 'unavailable';
type Result = { key:string; data?:AnalystEpsData; error?:Failure };

function RevisionChart({ values, locale, format }: { values:AnalystEpsObservation[]; locale:string; format:Intl.NumberFormat }) {
    const t = useTranslations('StockChart.analystEps');
    const host = useRef<HTMLDivElement>(null);
    const [hover, setHover] = useState<AnalystEpsObservation>();
    const latest = hover ?? values.at(-1);
    useEffect(() => {
        if (!host.current) return;
        const chart = createChart(host.current, {
            autoSize:true, layout:{ background:{ type:ColorType.Solid, color:'#1f1e1a' }, textColor:'#d0c9bc' },
            grid:{ vertLines:{ color:'#34312a' }, horzLines:{ color:'#34312a' } },
            localization:{ locale, priceFormatter:(value: number)=>format.format(value) }, timeScale:{ borderColor:'#454038' },
            rightPriceScale:{ borderColor:'#454038' },
        });
        const line=chart.addSeries(LineSeries, {
            color:'#78a9ff', lineWidth:2, lineType:LineType.WithSteps, priceLineVisible:false,
            priceFormat:{ type:'custom', formatter:(value: number)=>format.format(value), minMove:0.01 },
        });
        line.setData(values.map(({ observedOn,consensus })=>({ time:observedOn, value:consensus })));
        chart.timeScale().fitContent();
        const move=({ time, point, seriesData }:MouseEventParams)=>{
            const datum=point && seriesData.get(line);
            setHover(typeof time === 'string' && datum && 'value' in datum ? { observedOn:time, consensus:datum.value } : undefined);
        };
        chart.subscribeCrosshairMove(move);
        return ()=>{ chart.unsubscribeCrosshairMove(move); chart.remove(); };
    }, [format,locale,values]);
    return <>
        {latest && <p className="px-3 pt-2 text-xs text-faint">{t('observedOn')} <time dateTime={latest.observedOn}>{latest.observedOn}</time>
            <bdi className="num ms-2 text-foreground">{format.format(latest.consensus)}</bdi></p>}
        <div ref={host} className="h-48 w-full" aria-label={t('history')} />
    </>;
}

export default function AnalystEpsPanel({ symbol }: { symbol:string }) {
    const t = useTranslations('StockChart.analystEps');
    const indicators = useTranslations('StockChart.indicators');
    const locale = useLocale();
    const [period,setPeriod]=useState<AnalystEpsPeriod>('annual');
    const [target,setTarget]=useState<string>();
    const [result,setResult]=useState<Result>();
    const key=`${symbol}:${period}:${target ?? ''}`;
    const current=result?.key===key ? result : undefined;
    const data=current?.data;
    const priorForPeriod=result?.key.startsWith(`${symbol}:${period}:`) ? result?.data : undefined;
    const estimate=data?.estimates.find(item=>item.periodEnd===data.selected);
    const format=useMemo(()=>new Intl.NumberFormat(locale,{ minimumFractionDigits:2, maximumFractionDigits:2 }),[locale]);
    const periods=data?.estimates ?? priorForPeriod?.estimates;
    useEffect(()=>{
        const controller=new AbortController();
        const query=new URLSearchParams({ symbol, period });
        if (target) query.set('target',target);
        void (async()=>{
            try {
                const response=await fetch(`/api/analyst-eps?${query}`,{signal:controller.signal});
                const payload=await response.json();
                if (controller.signal.aborted) return;
                if (response.ok && Array.isArray(payload.estimates) && Array.isArray(payload.history)) setResult({key,data:payload});
                else setResult({key,error:payload?.error==='plan_restricted' || payload?.error==='not_configured' ? payload.error : 'unavailable'});
            } catch {
                if (!controller.signal.aborted) setResult({key,error:'unavailable'});
            }
        })();
        return ()=>controller.abort();
    },[key,period,symbol,target]);

    return <Panel title={indicators('analystEps')} sub={t('source')} action={
        <div role="group" aria-label={t('cadence')} className="flex shrink-0 gap-1 rounded-full border border-line p-0.5">
            {ANALYST_EPS_PERIODS.map(value=><button key={value} type="button" aria-pressed={period===value}
                className="btn btn-ghost h-7 rounded-full px-2 text-xs aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                onClick={()=>{setPeriod(value);setTarget(undefined);}}>{t(value)}</button>)}
        </div>
    }>
        {!!periods?.length && <label className="flex flex-wrap items-center gap-2 px-3 pt-3 text-xs text-faint">
            {t('periodEnd')}
            <select className="rounded-md border border-line bg-card px-2 py-1.5 text-sm text-foreground"
                value={target ?? data?.selected ?? priorForPeriod?.selected ?? ''}
                onChange={event=>setTarget(event.target.value)}>
                {periods.map(({periodEnd})=><option key={periodEnd} value={periodEnd}>{periodEnd}</option>)}
            </select>
        </label>}
        {!current || current.error || !estimate || !data ? <p role="status" className="p-3 text-sm text-faint">
            {t(!current ? 'loading' : current.error ?? 'empty')}
        </p> : <>
            <dl className="grid grid-cols-2 gap-2 px-3 py-3 sm:grid-cols-4">
                <div><dt className="text-xs text-faint">{t('consensus')}</dt><dd className="num text-lg font-semibold">{format.format(estimate.consensus)}</dd></div>
                <div><dt className="text-xs text-faint">{t('low')}</dt><dd className="num">{estimate.low===undefined?'—':format.format(estimate.low)}</dd></div>
                <div><dt className="text-xs text-faint">{t('high')}</dt><dd className="num">{estimate.high===undefined?'—':format.format(estimate.high)}</dd></div>
                <div><dt className="text-xs text-faint">{t('analysts')}</dt><dd className="num">{estimate.analysts ?? '—'}</dd></div>
            </dl>
            <div className="border-t border-line">
                <h3 className="px-3 pt-3 text-sm font-semibold">{t('history')}</h3>
                {data.history.length > 1 ? <RevisionChart key={key} values={data.history} locale={locale} format={format} /> :
                    <p className="px-3 py-2 text-xs text-faint" role="status">
                        {t(data.historyAvailable ? 'waitingHistory' : 'historyUnavailable')}
                    </p>}
                <p className="px-3 pb-3 text-xs text-faint">{t('method')}</p>
            </div>
        </>}
    </Panel>;
}
