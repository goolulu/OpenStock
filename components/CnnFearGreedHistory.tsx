'use client';

import { useEffect, useRef, useState } from 'react';
import { ColorType, createChart, LineSeries, type MouseEventParams } from 'lightweight-charts';
import type { CnnFearGreedPoint } from '@/lib/cnn-fear-greed';

export default function CnnFearGreedHistory({
    points, locale, label,
}: { points: CnnFearGreedPoint[]; locale: string; label: string }) {
    const host = useRef<HTMLDivElement>(null);
    const [hover, setHover] = useState<CnnFearGreedPoint>();
    useEffect(() => {
        if (!host.current) return;
        const chart = createChart(host.current, {
            autoSize: true,
            layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#d0c9bc' },
            grid: { vertLines: { visible: false }, horzLines: { color: '#454038' } },
            timeScale: { borderVisible: false, minBarSpacing: 0.5 },
            rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.08 } },
            localization: { locale },
        });
        const line = chart.addSeries(LineSeries, {
            color: '#78a9ff', lineWidth: 2, priceLineVisible: false, lastValueVisible: false,
            autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
        });
        line.setData(points);
        chart.timeScale().fitContent();
        const move = (event: MouseEventParams) => {
            const datum = event.point && event.seriesData.get(line);
            setHover(typeof event.time === 'string' && datum && 'value' in datum
                ? { time: event.time, value: datum.value } : undefined);
        };
        chart.subscribeCrosshairMove(move);
        return () => chart.remove();
    }, [locale, points]);

    return <div className="relative mt-3 min-w-0 overflow-hidden" role="group" aria-label={label}>
        {hover && <div className="pointer-events-none absolute start-2 top-1 z-10 rounded bg-canvas px-2 py-1 text-xs text-foreground">
            <time dateTime={hover.time}>{hover.time}</time>: <bdi>{new Intl.NumberFormat(locale, {
                minimumFractionDigits: 2, maximumFractionDigits: 2,
            }).format(hover.value)}</bdi>
        </div>}
        <div className="h-36 w-full" ref={host} />
    </div>;
}
