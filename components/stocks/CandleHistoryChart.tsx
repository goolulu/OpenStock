'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
    CandlestickSeries, ColorType, createChart, HistogramSeries, LineSeries, TickMarkType,
    type IChartApi, type ISeriesApi, type MouseEventParams, type Time,
} from 'lightweight-charts';
import { atr, bollingerbands, ema, macd, rsi, sma, stochastic, vwap } from 'technicalindicators';
import { useLocale, useTranslations } from 'next-intl';
import { Minus, MousePointer2, Scan, Square, TrendingUp, Undo2 } from 'lucide-react';
import type { ChartBar, ChartInterval, ChartTime } from '@/lib/chart-bars';
import { SIGNAL_LEVELS, SIGNAL_STYLES, type ChartSignalGroup } from '@/lib/chart-signals';
import { TradeSignalDetails } from '@/components/stocks/TradeSignalPanel';
import { FundamentalEventPreview, useFundamentals } from '@/components/stocks/FundamentalResearch';
import type { ChartEventGroup } from '@/lib/chart-fundamentals';
import {
    createChartDrawingPrimitive, fromSeriesTime, toSeriesTime, type DrawingPoint, type ManualChartDrawing,
} from '@/components/stocks/chart-drawing-primitive';
import type { ChartPattern } from '@/lib/chart-patterns';

const UP = '#26a69a';
const DOWN = '#ef5350';
const BLUE = '#78a9ff';
const GOLD = '#f0be59';

type Props = {
    bars: ChartBar<ChartTime>[];
    interval: ChartInterval;
    timeZone?: string;
    studies: readonly string[];
    signalGroups: ChartSignalGroup[];
    selectedId?: string;
    onSelectSignal: (id: string | null) => void;
    currency?: string;
    eventGroups: ChartEventGroup[];
    patternDrawing?: Pick<ChartPattern, 'id' | 'drawings'>;
    drawings: readonly ManualChartDrawing[];
    onDrawingsChange: (drawings: ManualChartDrawing[]) => void;
};

type Overlay = {
    width: number;
    height: number;
    selectedId?: string;
    selectedX?: number;
    markers: { group: ChartSignalGroup; x: number; y: number; candleY: number }[];
    events: { group: ChartEventGroup; x: number }[];
    levels: { field: (typeof SIGNAL_LEVELS)[number]['field']; color: string; value: number; x: number; y: number }[];
};

const noOverlay: Overlay = { width: 0, height: 0, markers: [], levels: [], events: [] };
const signalDirections = Object.keys(SIGNAL_STYLES) as (keyof typeof SIGNAL_STYLES)[];
const drawingTools = [
    { id: 'cursor', label: 'cursor', Icon: MousePointer2 },
    { id: 'trend_line', label: 'trendLine', Icon: TrendingUp },
    { id: 'horizontal_line', label: 'horizontalLine', Icon: Minus },
    { id: 'price_zone', label: 'priceZone', Icon: Square },
] as const;
type DrawingTool = (typeof drawingTools)[number]['id'];

function drawingFromPoints(tool: DrawingTool, end: DrawingPoint, anchor?: DrawingPoint): ManualChartDrawing | undefined {
    if (tool === 'horizontal_line') return { type: 'horizontal_line', price: end.price };
    if (!anchor || anchor.time === end.time) return;
    const [left, right] = anchor.time < end.time ? [anchor, end] : [end, anchor];
    if (tool === 'trend_line') return { type: 'trend_line', start: left, end: right };
    if (tool === 'price_zone' && anchor.price !== end.price) {
        return {
            type: 'price_zone', startTime: left.time, endTime: right.time,
            low: Math.min(anchor.price, end.price), high: Math.max(anchor.price, end.price),
        };
    }
}

function addStudies(chart: IChartApi, bars: ChartBar<ChartTime>[], studies: readonly string[]) {
    const openHighLow = {
        high: bars.map((bar) => bar.high),
        low: bars.map((bar) => bar.low),
        close: bars.map((bar) => bar.close),
    };
    const values = openHighLow.close;
    const series: ISeriesApi<'Line'>[] = [];
    let pane = chart.panes().length;
    const line = (title: string, color: string, data: (number | undefined)[], paneIndex = 0) => {
        const offset = bars.length - data.length;
        const points = data.flatMap((value, index) => value !== undefined && Number.isFinite(value)
            ? [{ time: toSeriesTime(bars[offset + index].time), value }]
            : []);
        if (!points.length) return;
        const indicator = chart.addSeries(LineSeries, {
            title, color, lineWidth: 1, priceLineVisible: false,
        }, paneIndex);
        indicator.setData(points);
        series.push(indicator);
    };

    if (studies.includes('STD;SMA')) line('SMA 20', BLUE, sma({ period: 20, values }));
    if (studies.includes('STD;EMA')) line('EMA 20', GOLD, ema({ period: 20, values }));
    if (studies.includes('STD;Bollinger_Bands')) {
        const bands = bollingerbands({ period: 20, stdDev: 2, values });
        line('BB upper', BLUE, bands.map((bar) => bar.upper));
        line('BB middle', '#5980ab', bands.map((bar) => bar.middle));
        line('BB lower', BLUE, bands.map((bar) => bar.lower));
    }
    if (studies.includes('STD;VWAP') && bars.every((bar) => bar.volume !== undefined)) {
        line('VWAP ≈', '#c99af1', vwap({ ...openHighLow, volume: bars.map((bar) => bar.volume ?? 0) }));
    }
    if (studies.includes('STD;RSI')) {
        line('RSI 14', '#c99af1', rsi({ period: 14, values }), pane);
        pane = chart.panes().length;
    }
    if (studies.includes('STD;MACD')) {
        const data = macd({ values, fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, SimpleMAOscillator: false, SimpleMASignal: false });
        line('MACD', BLUE, data.map((bar) => bar.MACD), pane);
        line('Signal', GOLD, data.map((bar) => bar.signal), pane);
        pane = chart.panes().length;
    }
    if (studies.includes('STD;Stochastic')) {
        const data = stochastic({ ...openHighLow, period: 14, signalPeriod: 3 });
        line('%K', BLUE, data.map((bar) => bar.k), pane);
        line('%D', GOLD, data.map((bar) => bar.d), pane);
        pane = chart.panes().length;
    }
    if (studies.includes('STD;Average_True_Range')) line('ATR 14', GOLD, atr({ ...openHighLow, period: 14 }), pane);

    chart.panes().forEach((entry, index) => entry.setStretchFactor(index === 0 ? 4 : 1));
    return series;
}

export default function CandleHistoryChart({
    bars, interval, timeZone, studies, signalGroups, selectedId, onSelectSignal, currency, eventGroups,
    patternDrawing, drawings, onDrawingsChange,
}: Props) {
    const locale = useLocale();
    const t = useTranslations('StockChart.tools');
    const signalsText = useTranslations('TradeSignals');
    const fundamentalText = useTranslations('Fundamentals');
    const { activeEvent, selectEvent } = useFundamentals();
    const host = useRef<HTMLDivElement>(null);
    const chart = useRef<IChartApi | null>(null);
    const candles = useRef<ISeriesApi<'Candlestick'> | null>(null);
    const volume = useRef<ISeriesApi<'Histogram'> | null>(null);
    const [hovered, setHovered] = useState<ChartTime>();
    const [overlay, setOverlay] = useState<Overlay>(noOverlay);
    const [tool, setTool] = useState<DrawingTool>('cursor');
    const [anchor, setAnchor] = useState<DrawingPoint>();
    const price = useMemo(() => new Intl.NumberFormat(locale, { maximumSignificantDigits: 8 }), [locale]);
    const timeLabels = useMemo(() => {
        if (!timeZone) return;
        const clock = { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;
        return {
            full: new Intl.DateTimeFormat(locale, {
                ...clock, year: 'numeric', month: 'short', day: 'numeric', timeZoneName: 'short',
            }),
            clock: new Intl.DateTimeFormat(locale, clock),
            day: new Intl.DateTimeFormat(locale, { timeZone, day: 'numeric' }),
            month: new Intl.DateTimeFormat(locale, { timeZone, month: 'short' }),
            year: new Intl.DateTimeFormat(locale, { timeZone, year: 'numeric' }),
        };
    }, [locale, timeZone]);
    const hasVolume = bars.some((bar) => bar.volume !== undefined);
    const selectedGroup = signalGroups.find(({ signals }) => signals.some(({ id }) => id === selectedId));
    const selected = selectedGroup?.signals.find(({ id }) => id === selectedId);

    useEffect(() => {
        if (!host.current) return;
        const api = createChart(host.current, {
            autoSize: true,
            layout: {
                attributionLogo: true,
                background: { type: ColorType.Solid, color: '#1f1e1a' },
                textColor: '#c6c2b9',
                panes: { separatorColor: '#403e36', separatorHoverColor: '#4d4a40' },
            },
            grid: { vertLines: { color: '#2e2d26' }, horzLines: { color: '#2e2d26' } },
            localization: {
                locale,
                timeFormatter: timeLabels ? (time: Time) => typeof time === 'number' ? timeLabels.full.format(time * 1000) : '' : undefined,
            },
            timeScale: {
                timeVisible: !!timeLabels,
                secondsVisible: false,
                tickMarkFormatter: timeLabels ? (time: Time, type: TickMarkType) => {
                    if (typeof time !== 'number') return null;
                    const formatter = type === TickMarkType.Year ? timeLabels.year
                        : type === TickMarkType.Month ? timeLabels.month
                            : type === TickMarkType.DayOfMonth ? timeLabels.day : timeLabels.clock;
                    return formatter.format(time * 1000);
                } : undefined,
            },
        });
        chart.current = api;
        candles.current = api.addSeries(CandlestickSeries, {
            upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false,
            priceFormat: { type: 'custom', formatter: (value: number) => price.format(value) },
        });
        if (hasVolume) {
            volume.current = api.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false }, 1);
        }
        api.subscribeCrosshairMove(({ time }) => setHovered(fromSeriesTime(time)));
        return () => {
            api.remove();
            chart.current = null;
            candles.current = null;
            volume.current = null;
        };
    }, [hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        candles.current?.setData(bars.map((bar) => ({ ...bar, time: toSeriesTime(bar.time) })));
        volume.current?.setData(bars.flatMap((bar) => bar.volume === undefined ? [] : [{
            time: toSeriesTime(bar.time), value: bar.volume, color: bar.close >= bar.open ? '#26a69a80' : '#ef535080',
        }]));
        chart.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 90) - 1, to: bars.length + 2 });
    }, [bars, hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        const api = chart.current;
        if (!api) return;
        const overlays = addStudies(api, bars, studies);
        return () => {
            if (chart.current === api) overlays.forEach((series) => api.removeSeries(series));
        };
    }, [bars, hasVolume, studies, locale, price, timeLabels]);

    useEffect(() => {
        const api = chart.current;
        const series = candles.current;
        if (!api || !series || !patternDrawing) return;
        const primitive = createChartDrawingPrimitive(api, series, patternDrawing.drawings);
        series.attachPrimitive(primitive);
        return () => {
            if (chart.current === api) series.detachPrimitive(primitive);
        };
    }, [patternDrawing, bars, hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        const api = chart.current;
        const series = candles.current;
        const surface = host.current;
        if (!api || !series || !surface || (tool === 'cursor' && !drawings.length)) return;

        const primitive = createChartDrawingPrimitive(api, series, drawings, true);
        series.attachPrimitive(primitive);
        primitive.setPreview({ anchor });
        const scale = api.timeScale();
        let down: PointerEvent | undefined;

        const pointAt = (time: Time | undefined, y: number): DrawingPoint | undefined => {
            const barTime = fromSeriesTime(time);
            const value = series.coordinateToPrice(y);
            if (barTime !== undefined && value !== null && Number.isFinite(value) && value > 0) {
                return { time: barTime, price: value };
            }
        };
        const move = ({ time, point, paneIndex }: MouseEventParams) => {
            const position = point && paneIndex === 0 ? pointAt(time, point.y) : undefined;
            primitive.setPreview({ anchor, drawing: position && drawingFromPoints(tool, position, anchor) });
        };
        const start = (event: PointerEvent) => {
            if (event.isPrimary && event.button === 0) down = event;
        };
        const place = (event: PointerEvent) => {
            if (!down || down.pointerId !== event.pointerId) return;
            const distance = Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY);
            down = undefined;
            if (distance > 6) return;
            const bounds = surface.getBoundingClientRect();
            const x = event.clientX - bounds.left;
            const y = event.clientY - bounds.top;
            if (x < 0 || x >= scale.width() || y < 0 || y >= api.panes()[0].getHeight()) return;
            const point = pointAt(scale.coordinateToTime(x) ?? undefined, y);
            if (!point) return;
            const drawing = drawingFromPoints(tool, point, anchor);
            if (drawing) {
                onDrawingsChange([...drawings, drawing]);
                setAnchor(undefined);
                setTool('cursor');
            } else if (!anchor) {
                setAnchor(point);
            }
        };
        const cancel = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            setAnchor(undefined);
            setTool('cursor');
        };
        if (tool !== 'cursor') {
            // The chart's click callback can swallow a second click within the double-click window.
            surface.addEventListener('pointerdown', start, true);
            surface.addEventListener('pointerup', place, true);
            api.subscribeCrosshairMove(move);
            window.addEventListener('keydown', cancel);
        }
        return () => {
            surface.removeEventListener('pointerdown', start, true);
            surface.removeEventListener('pointerup', place, true);
            window.removeEventListener('keydown', cancel);
            if (chart.current !== api) return;
            series.detachPrimitive(primitive);
            if (tool !== 'cursor') api.unsubscribeCrosshairMove(move);
        };
    }, [anchor, tool, drawings, onDrawingsChange, hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        const api = chart.current;
        const series = candles.current;
        if (!api || !series || (!signalGroups.length && !eventGroups.length)) {
            setOverlay(noOverlay);
            return;
        }

        const scale = api.timeScale();
        let frame = 0;
        const measure = () => {
            frame = 0;
            const width = scale.width();
            const height = api.panes()[0].getHeight();
            const events = eventGroups.flatMap((group) => {
                const x = scale.timeToCoordinate(group.time);
                return x !== null && x >= 0 && x <= width ? [{ group, x: Math.round(x) }] : [];
            });
            const markers = signalGroups.flatMap((group) => {
                const signal = (group === selectedGroup && selected) || group.signals[0];
                const below = signal.direction === 'BUY';
                const x = scale.timeToCoordinate(group.bar.time);
                const y = series.priceToCoordinate(below ? group.bar.low : group.bar.high);
                if (x === null || y === null || x < 0 || x > width || y < 0 || y > height) return [];
                return [{ group, x: Math.round(x), candleY: Math.round(y),
                    y: Math.round(Math.max(14, Math.min(height - 14, y + (below ? 22 : -22)))) }];
            });
            const origin = selectedGroup && scale.timeToCoordinate(selectedGroup.bar.time);
            const selectedX = origin != null && origin >= 0 && origin <= width ? Math.round(origin) : undefined;
            const levels = selected && currency && selected.currency === currency && origin != null && origin < width
                ? SIGNAL_LEVELS.flatMap(({ field, color }) => {
                    const value = selected[field];
                    const y = value === undefined ? null : series.priceToCoordinate(value);
                    return value !== undefined && y != null && y >= 0 && y <= height
                        ? [{ field, color, value, x: Math.max(0, Math.round(origin)), y: Math.round(y) }]
                        : [];
                }) : [];
            setOverlay((previous) => {
                const sameMarkers = previous.markers.length === markers.length && previous.markers.every(
                    (marker, i) => marker.group === markers[i].group && marker.x === markers[i].x
                        && marker.y === markers[i].y && marker.candleY === markers[i].candleY,
                );
                const sameEvents = previous.events.length === events.length && previous.events.every(
                    (event, i) => event.group === events[i].group && event.x === events[i].x,
                );
                const sameLevels = previous.levels.length === levels.length && previous.levels.every(
                    (level, i) => level.field === levels[i].field && level.value === levels[i].value
                        && level.x === levels[i].x && level.y === levels[i].y,
                );
                return previous.width === width && previous.height === height && previous.selectedId === selected?.id
                    && previous.selectedX === selectedX && sameMarkers && sameLevels && sameEvents
                    ? previous
                    : { width, height, markers, levels, events, selectedX, selectedId: selected?.id };
            });
        };
        const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
        // Chart invalidations cover both axes, pane changes, and data updates.
        const primitive = { updateAllViews: schedule };
        series.attachPrimitive(primitive);
        scale.subscribeSizeChange(schedule);
        schedule();
        return () => {
            cancelAnimationFrame(frame);
            if (chart.current === api) {
                series.detachPrimitive(primitive);
                scale.unsubscribeSizeChange(schedule);
            }
        };
    }, [bars, hasVolume, locale, price, timeLabels, signalGroups, selectedGroup, selected, currency, eventGroups]);

    const active = bars.find((bar) => bar.time === hovered) ?? bars.at(-1);
    const activeDate = typeof active?.time === 'number' ? new Date(active.time * 1000) : undefined;
    const dateLabel = typeof active?.time === 'string'
        ? active.time.slice(0, interval === '1y' ? 4 : interval === '1M' ? 7 : 10)
        : activeDate && (timeLabels?.full.format(activeDate) ?? activeDate.toISOString());
    const instruction = tool === 'cursor' ? undefined
        : tool === 'horizontal_line' ? 'placeLine' : anchor ? 'placeSecondPoint' : 'placeFirstPoint';
    const showSelected = selected && overlay.selectedId === selected.id;
    return (
        <div className="flex min-h-0 flex-col group-[:fullscreen]:flex-1">
            <div className="flex h-[560px] min-h-0 flex-col group-[:fullscreen]:flex-1">
                <div className="flex min-h-0 flex-1 flex-col sm:flex-row" dir="ltr">
                    <div role="group" aria-label={t('label')}
                        className="flex shrink-0 items-center gap-1 border-b border-line p-1 sm:flex-col sm:border-r sm:border-b-0">
                        {drawingTools.map(({ id, label, Icon }) => (
                            <button key={id} type="button" aria-pressed={tool === id}
                                aria-label={t(label)} title={t(label)}
                                className="icon-btn aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                                onClick={() => {
                                    setTool(id === tool ? 'cursor' : id);
                                    setAnchor(undefined);
                                }}>
                                <Icon aria-hidden="true" />
                            </button>
                        ))}
                        <span aria-hidden="true" className="mx-1 h-5 w-px bg-line sm:my-1 sm:h-px sm:w-5" />
                        <button type="button" className="icon-btn" disabled={!drawings.length} aria-label={t('undo')} title={t('undo')}
                            onClick={() => onDrawingsChange(drawings.slice(0, -1))}>
                            <Undo2 aria-hidden="true" />
                        </button>
                        <button type="button" className="icon-btn" aria-label={t('fit')} title={t('fit')}
                            onClick={() => chart.current?.timeScale().fitContent()}>
                            <Scan aria-hidden="true" />
                        </button>
                    </div>
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                        {active && <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-xs text-faint">
                            <time dateTime={typeof active.time === 'string' ? active.time : activeDate?.toISOString()}>{dateLabel}</time>
                            <span>O {price.format(active.open)}</span><span>H {price.format(active.high)}</span>
                            <span>L {price.format(active.low)}</span><span>C {price.format(active.close)}</span>
                        </div>}
                        <div className="relative min-h-0 flex-1">
                            <div ref={host} data-stock-candles data-chart-pattern-active={patternDrawing?.id} className="absolute inset-0 z-0" />
                            {instruction && <div role="status" className="pointer-events-none absolute start-2 top-2 z-[3] rounded-md border border-line bg-card px-2 py-1 text-xs text-muted-foreground">
                                {t(instruction)}
                            </div>}
                            {(signalGroups.length > 0 || eventGroups.length > 0) && <div className="pointer-events-none absolute start-0 top-0 z-[1] overflow-hidden"
                                inert={tool !== 'cursor'} style={{ width: overlay.width, height: overlay.height }}>
                                {overlay.events.filter(({ group }) => eventGroups.includes(group)).map(({ group, x }) => {
                                    const current = group.analyses.find(({ id }) => activeEvent?.id === id);
                                    const analysis = current ?? group.analyses[0];
                                    const compact = overlay.events.some((other) => other.group !== group && Math.abs(other.x - x) < 90);
                                    const edge = compact ? 14 : 40;
                                    return (
                                        <div key={group.time}>
                                            <div className={`absolute inset-y-0 border-l border-dashed ${current ? 'border-amber-300/70' : 'border-amber-400/35'}`}
                                                style={{ left: x }} />
                                            <button type="button" data-fundamental-marker={group.time} aria-pressed={!!current}
                                                aria-label={`${analysis.event.title} · ${analysis.event.date}`}
                                                className="pointer-events-auto absolute bottom-1 z-[2] -translate-x-1/2 whitespace-nowrap rounded-md border border-amber-400/40 bg-[#332b1d] px-1.5 py-1 text-xs font-semibold text-amber-200 aria-pressed:ring-1 aria-pressed:ring-amber-300"
                                                style={{ left: `clamp(${edge}px, ${x}px, calc(100% - ${edge}px))` }}
                                                onClick={() => selectEvent(analysis.id)}>
                                                ◆{!compact && ` ${fundamentalText(analysis.event.kind)}`}
                                                {group.analyses.length > 1 && !compact && ` ×${group.analyses.length}`}
                                            </button>
                                        </div>
                                    );
                                })}
                                {showSelected && overlay.selectedX !== undefined && <div className="absolute inset-y-0 border-l border-dashed border-white/35"
                                    style={{ left: overlay.selectedX }} />}
                                {showSelected && overlay.levels.map(({ field, color, value, x, y }) => (
                                    <div key={field} data-signal-level={field} className="absolute end-0 border-t border-dashed"
                                        style={{ left: x, top: y, borderColor: color }}>
                                        <span className="absolute end-0 -translate-y-1/2 rounded bg-card px-1 text-[10px] whitespace-nowrap"
                                            style={{ color }}>{signalsText(field)} {price.format(value)}</span>
                                    </div>
                                ))}
                                {overlay.markers.filter(({ group }) => signalGroups.includes(group)).map(({ group, x, y, candleY }) => {
                                    const isSelected = group === selectedGroup;
                                    const signal = (isSelected && selected) || group.signals[0];
                                    const style = SIGNAL_STYLES[signal.direction];
                                    return (
                                        <div key={group.bar.time}>
                                            <span className="absolute border-l" style={{
                                                left: x, top: Math.min(y, candleY), height: Math.abs(y - candleY), borderColor: style.border,
                                            }} />
                                            <button type="button" data-signal-marker={group.bar.time} aria-pressed={isSelected}
                                                aria-label={signalsText('marker', { direction: signalsText(signal.direction), date: group.bar.time })}
                                                className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-md border px-1.5 py-1 text-xs font-semibold whitespace-nowrap aria-pressed:ring-2 aria-pressed:ring-white/60"
                                                style={{ left: `clamp(37px, ${x}px, calc(100% - 37px))`, top: y, color: style.color,
                                                    background: style.background, borderColor: style.border }}
                                                onClick={() => onSelectSignal(isSelected ? null : signal.id)}>
                                                {style.icon} {signalsText(signal.direction)}{group.signals.length > 1 && ` ×${group.signals.length}`}
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>}
                        </div>
                    </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-1 text-[10px] text-faint">
                    <small className="text-[10px]" dir="ltr">TradingView Lightweight Charts™ · © 2025 TradingView, Inc.</small>
                    {(signalGroups.length > 0 || eventGroups.length > 0) && <div className="flex flex-wrap gap-2">
                        {eventGroups.length > 0 && <span className="text-amber-300">◆ {fundamentalText('toggleEvents')}</span>}
                        {signalGroups.length > 0 && signalDirections.map((direction) => (
                            <span key={direction} style={{ color: SIGNAL_STYLES[direction].color }}>
                                {SIGNAL_STYLES[direction].icon} {signalsText(direction)}
                            </span>
                        ))}
                    </div>}
                </div>
            </div>
            {selected && selectedGroup && <aside data-signal-detail className="max-h-56 overflow-auto border-t border-line bg-card px-4 py-3" aria-live="polite">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                    <strong style={{ color: SIGNAL_STYLES[selected.direction].color }}>
                        {SIGNAL_STYLES[selected.direction].icon} {signalsText(selected.direction)}
                    </strong>
                    <time className="text-faint" dateTime={selected.barTime}>{selected.barTime}</time>
                    <bdi className="text-faint">{selected.timeframe}</bdi>
                    {selectedGroup.signals.length > 1 && <button type="button" className="btn btn-ghost px-2 text-xs"
                        onClick={() => {
                            const next = (selectedGroup.signals.indexOf(selected) + 1) % selectedGroup.signals.length;
                            onSelectSignal(selectedGroup.signals[next].id);
                        }}>
                        {signalsText('nextOnBar', { current: selectedGroup.signals.indexOf(selected) + 1, total: selectedGroup.signals.length })}
                    </button>}
                </div>
                <TradeSignalDetails signal={selected} />
                {selected.currency && selected.currency !== currency && SIGNAL_LEVELS.some(({ field }) => selected[field] !== undefined)
                    && <p className="mt-2 text-xs text-faint">{signalsText('currencyMismatch')}</p>}
            </aside>}
            <FundamentalEventPreview />
        </div>
    );
}
