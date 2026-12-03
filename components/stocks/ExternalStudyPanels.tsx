'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ColorType, createChart, LineSeries, LineType, type MouseEventParams } from 'lightweight-charts';
import { useLocale, useTranslations } from 'next-intl';
import Panel from '@/components/Panel';
import type { ExternalStudy, ExternalStudyGroup, ExternalStudyResponse, StudyPoint } from '@/lib/chart-external-studies';

const emptyPoints: StudyPoint[] = [];
const dataNotes = {
    fundamentals:'fundamentalSource', turnover:'turnoverSource', options:'optionSource', iv:'ivSource', dow:'dowSource',
} as const satisfies Record<ExternalStudyGroup, string>;

function StudyChart({ contract, values }: { contract: ExternalStudy; values: StudyPoint[] }) {
    const locale = useLocale();
    const t = useTranslations('StockChart');
    const host = useRef<HTMLDivElement>(null);
    const [hover, setHover] = useState<{time:string; value?:number}>();
    const title = t(`indicators.${contract.labelKey}`);
    const active = hover ?? values.findLast(point=>point.value !== undefined);
    const format = useMemo(() => {
        const nf = new Intl.NumberFormat(locale,{minimumFractionDigits:contract.unit === 'count' ? 0 : 2,
            maximumFractionDigits:contract.unit === 'count' ? 0 : 2});
        return (value: number) => nf.format(value) + (contract.unit === 'percent' ? '%' : contract.unit === 'multiple' ? '×' : '');
    },[contract.unit,locale]);
    useEffect(() => {
        if (!host.current) return;
        const chart=createChart(host.current,{
            autoSize:true,
            layout:{background:{type:ColorType.Solid,color:'#1f1e1a'},textColor:'#d0c9bc'},
            grid:{vertLines:{color:'#34312a'},horzLines:{color:'#34312a'}},
            timeScale:{borderColor:'#454038'}, rightPriceScale:{borderColor:'#454038'},
            localization:{locale,priceFormatter:format},
        });
        const line=chart.addSeries(LineSeries,{
            color:'#78a9ff',lineWidth:2,lineType:contract.plot === 'step' ? LineType.WithSteps : LineType.Simple,
            priceFormat:{type:'custom',formatter:format,minMove:contract.unit === 'count' ? 1 : .01},
            priceLineVisible:false,lastValueVisible:false,
        });
        line.setData(values.map(({time,value})=>value === undefined ? {time} : {time,value}));
        chart.timeScale().fitContent();
        const crosshair = (event: MouseEventParams) => {
            const datum = event.point && event.seriesData.get(line);
            setHover(typeof event.time === 'string' && datum
                ? {time:event.time,value:'value' in datum ? datum.value : undefined} : undefined);
        };
        chart.subscribeCrosshairMove(crosshair);
        return () => chart.remove();
    },[contract.plot,contract.unit,format,locale,values]);

    return <>
        <div className="flex gap-2 px-2 py-1 text-xs text-faint" aria-label={title}>
            <time>{active?.time}</time><bdi className="num text-foreground">{active?.value === undefined ? '—' : format(active.value)}</bdi>
        </div>
        <div ref={host} className="h-48 w-full" />
    </>;
}

export default function ExternalStudyPanels({ symbol, group, studies }: {
    symbol: string; group: ExternalStudyGroup; studies: ExternalStudy[];
}) {
    const [data,setData]=useState<ExternalStudyResponse>();
    const t=useTranslations('StockChart');
    const target = group === 'dow' ? 'DJI' : symbol;
    useEffect(()=>{
        const controller=new AbortController();
        const query=new URLSearchParams({symbol:target,group});
        const run=async()=>{
            try {
                const response=await fetch(`/api/chart-studies?${query}`,{signal:controller.signal});
                const value=response.ok ? await response.json() as ExternalStudyResponse : {series:{},state:'unavailable' as const};
                if (!controller.signal.aborted) setData(value);
            } catch {
                if (!controller.signal.aborted) setData({series:{},state:'unavailable'});
            }
        };
        void run();
        return ()=>controller.abort();
    },[group,target]);
    return <div className={`grid min-w-0 gap-3 ${studies.length>1?'xl:grid-cols-2':''}`}>
        {studies.map(study=>{
            const values=data?.series[study.id]??emptyPoints;
            const hasData=values.some(point=>point.value !== undefined);
            return <Panel key={study.id} title={t(`indicators.${study.labelKey}`)} sub={t(`studyData.${dataNotes[group]}`)}>
                {hasData ? <StudyChart contract={study} values={values} /> :
                    <p role="status" className="px-3 py-4 text-sm text-faint">{t(!data ? 'studyData.loading' :
                        data.state === 'not-configured' ? 'studyData.notConfigured' : 'studyData.unavailable')}</p>}
            </Panel>;
        })}
    </div>;
}
