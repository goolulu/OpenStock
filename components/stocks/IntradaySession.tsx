'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AreaSeries, ColorType, HistogramSeries, createChart, type Time, type UTCTimestamp } from 'lightweight-charts';
import { useLocale } from 'next-intl';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { IntradaySession as Session } from '@/lib/services/chart-history';
import type { ChartBar } from '@/lib/chart-bars';

const en = {
    title: 'Intraday', date: 'Trading date', today: 'Today', price: 'Price', volume: 'Volume', retry: 'Retry',
    empty: 'No intraday data for this trading date. The market may be closed or the date outside the provider’s coverage.',
    load: 'Loading intraday history…', error: 'The data provider did not respond. Try again.',
    chart: 'Intraday price and volume', available: 'Premarket, regular and after-hours are shown when supplied by the provider.',
    unconfigured: 'An overnight data source is not configured.', unavailable: 'No overnight data was available for this date.',
    night: 'Overnight: BOATS (about 16 min delayed, includes the prior evening).',
};
const zh: Record<keyof typeof en, string> = {
    title: '分时图', date: '交易日期', today: '今天', price: '价格', volume: '成交量', retry: '重试',
    empty: '该交易日无分时数据。可能是休市，或超出数据源的历史范围。',
    load: '正在加载分时数据…', error: '行情源暂未响应，请重试。',
    chart: '分时价格和成交量', available: '显示数据源提供的盘前、正盘和盘后行情。',
    unconfigured: '尚未配置夜盘行情源。', unavailable: '该交易日暂无夜盘数据。',
    night: '夜盘：BOATS（约延迟 16 分钟，含前一晚）。',
};
export const intradayTitle = (locale: string) => locale.startsWith('zh') ? zh.title : en.title;

function Plot({ session, labels }: { session: Session; labels: typeof en }) {
    const locale = useLocale();
    const host = useRef<HTMLDivElement>(null);
    const [readout, setReadout] = useState<ChartBar<number>>();
    const zone = session.day.timeZone ?? 'UTC';
    const clock = useMemo(() => new Intl.DateTimeFormat(locale, {
        timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }), [locale, zone]);
    const priceFormat = useMemo(() => new Intl.NumberFormat(locale, {
        minimumFractionDigits: 2, maximumFractionDigits: 2,
    }), [locale]);
    const volumeFormat = useMemo(() => new Intl.NumberFormat(locale), [locale]);
    const bars = useMemo(() => {
        const all = new Map((session.overnight ?? []).map((bar) => [bar.time, bar]));
        for (const bar of session.day.bars) {
            if (!all.has(bar.time)) all.set(bar.time, bar);
        }
        return [...all.values()].sort((a, b) => a.time - b.time);
    }, [session]);
    const active = readout ?? bars.at(-1);

    useEffect(() => {
        if (!host.current) return;
        const timeLabel = (time: Time) => typeof time === 'number' ? clock.format(time * 1000) : '';
        const chart = createChart(host.current, {
            autoSize: true,
            layout: {
                attributionLogo: true,
                background: { type: ColorType.Solid, color: '#1f1e1a' },
                textColor: '#c6c2b9', panes: { separatorColor: '#403e36' },
            },
            grid: { vertLines: { color: '#2e2d26' }, horzLines: { color: '#2e2d26' } },
            localization: { locale, timeFormatter: timeLabel },
            timeScale: { timeVisible: true, secondsVisible: false, tickMarkFormatter: timeLabel },
        });
        const price = chart.addSeries(AreaSeries, {
            lineColor: '#65afff', topColor: '#65afff45', bottomColor: '#65afff05', lineWidth: 2, priceLineVisible: false,
            priceFormat: { type: 'custom', formatter: priceFormat.format },
        });
        const volume = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false }, 1);
        chart.panes()[0]?.setStretchFactor(3);
        price.setData(bars.map((bar) => ({ time: bar.time as UTCTimestamp, value: bar.close })));
        volume.setData(bars.map((bar) => ({
            time: bar.time as UTCTimestamp, value: bar.volume,
            color: bar.close >= bar.open ? '#26a69a90' : '#ef535090',
        })));
        const known = new Map(bars.map((bar) => [bar.time, bar]));
        chart.subscribeCrosshairMove(({ time }) => setReadout(typeof time === 'number' ? known.get(time) : undefined));
        chart.timeScale().fitContent();
        return () => chart.remove();
    }, [bars, clock, locale, priceFormat]);

    return <>
        <div className="flex flex-wrap gap-x-3 text-xs tabular-nums">
            {active && <><span>{clock.format(active.time * 1000)} ({zone})</span>
                <span>{labels.price} {priceFormat.format(active.close)} {session.day.currency}</span>
                <span>{labels.volume} {active.volume === undefined ? '—' : volumeFormat.format(active.volume)}</span></>}
        </div>
        <div ref={host} role="img" aria-label={labels.chart} className="h-[min(48dvh,365px)] min-h-44 w-full" />
    </>;
}

export default function IntradaySession({ symbol, initialDate, container, onClose, onRestoreFocus }: {
    symbol: string; initialDate: string; container?: HTMLElement | null; onClose: () => void; onRestoreFocus: () => void;
}) {
    const locale = useLocale();
    const labels = locale.startsWith('zh') ? zh : en;
    const [date, setDate] = useState(initialDate);
    const [attempt, retry] = useState(0);
    const [response, setResponse] = useState<{ key: string; value: Session | 'empty' | 'error' }>();
    const key = `${symbol}:${date}:${attempt}`;
    const result = response?.key === key ? response.value : undefined;

    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            if (document.hidden) return;
            const params = new URLSearchParams({ symbol, ...(date ? { date } : {}) });
            let value: Session | 'empty' | 'error';
            try {
                const res = await fetch(`/api/intraday-session?${params}`, { signal: controller.signal });
                value = res.ok ? await res.json() as Session : res.status === 404 ? 'empty' : 'error';
            } catch {
                value = 'error';
            }
            if (!controller.signal.aborted) setResponse((previous) =>
                value === 'error' && previous?.key === key && typeof previous.value === 'object' ? previous : { key, value });
        };
        void load();
        const timer = !date ? window.setInterval(load, 120_000) : undefined;
        document.addEventListener('visibilitychange', load);
        return () => {
            controller.abort();
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', load);
        };
    }, [date, key, symbol]);

    const session = typeof result === 'object' ? result : undefined;
    return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent container={container} className="max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-auto sm:max-w-3xl"
            onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}>
            <DialogTitle>{symbol} · {labels.title}</DialogTitle>
            <DialogDescription>{labels.available}</DialogDescription>
            <div className="flex flex-wrap items-center gap-2">
                <label className="flex flex-wrap items-center gap-2 text-sm">
                    {labels.date}
                    <input type="date" min="1900-01-01" value={date || session?.date || ''}
                        className="min-w-0 rounded border border-line bg-page px-2 py-1"
                        onChange={(event) => setDate(event.target.value)} />
                </label>
                <button type="button" className="btn btn-ghost" aria-pressed={!date} onClick={() => setDate('')}>{labels.today}</button>
            </div>
            {session ? <>
                <Plot key={session.date} session={session} labels={labels} />
                <div className="text-xs text-faint">
                    {session.day.bars.length ? `${session.date} · ${session.day.source} · ${session.minutes} min` : session.date}
                    {session.overnightStatus !== 'unsupported' && <p>
                        {labels[session.overnightStatus === 'available' ? 'night' : session.overnightStatus]}
                    </p>}
                </div>
            </> : <div role="status" className="grid min-h-44 place-content-center gap-2 text-center text-sm text-faint">
                {result === 'empty' ? labels.empty : result === 'error' ? labels.error : labels.load}
                {result === 'error' && <button type="button" className="btn btn-ghost" onClick={() => retry((n) => n + 1)}>{labels.retry}</button>}
            </div>}
        </DialogContent>
    </Dialog>;
}
