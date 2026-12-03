'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import {
    BarSeries, CandlestickSeries, ColorType, createChart, HistogramSeries, LineSeries, PriceScaleMode, TickMarkType,
    type IChartApi, type ISeriesApi, type LogicalRange, type MouseEventParams, type Time,
} from 'lightweight-charts';
import { atr, bollingerbands, ema, macd, rsi, sma, stochastic, vwap } from 'technicalindicators';
import { useLocale, useTranslations } from 'next-intl';
import {
    Brush, ChartBarBig, ChevronRight, MoveUpRight, Eye, EyeOff, ListFilter, Lock, LockOpen, Magnet, Minus, MousePointer2, SeparatorVertical,
    Repeat, Ruler, Scan, Square, Trash2, TrendingUp, Type,
} from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ChartBar, ChartInterval, ChartTime } from '@/lib/chart-bars';
import { SIGNAL_LEVELS, SIGNAL_STYLES, type ChartSignalGroup } from '@/lib/chart-signals';
import { TradeSignalDetails } from '@/components/stocks/TradeSignalPanel';
import { FundamentalEventPreview, useFundamentals } from '@/components/stocks/FundamentalResearch';
import type { ChartEventGroup } from '@/lib/chart-fundamentals';
import { rollingVwap, type IndicatorParameters } from '@/lib/chart-indicator-parameters';
import { calculateVolumeProfile } from '@/lib/chart-volume-profile';
import {
    chartBarSpacing, createChartDrawingPrimitive, DrawingTool, fromSeriesTime, toSeriesTime,
    type DrawingPoint, type ManualChartDrawing,
} from '@/components/stocks/chart-drawing-primitive';
import type { ChartPattern } from '@/lib/chart-patterns';

const UP = '#26a69a';
const DOWN = '#ef5350';
const BLUE = '#78a9ff';
const GOLD = '#f0be59';
const EMA_COLORS = [GOLD, '#56d1ba', '#ed92bb', '#a5b4fc', '#ff9d68', '#86c8ff', '#b4d66a', '#d994fb', '#fa7777', '#c0b5a0'];
const HISTORY_PREFETCH_BARS = 15;

type Props = {
    bars: ChartBar<ChartTime>[];
    interval: ChartInterval;
    timeZone?: string;
    studies: readonly string[];
    indicatorParameters: IndicatorParameters;
    logarithmicPriceScale: boolean;
    hollowCandles: boolean;
    signalGroups: ChartSignalGroup[];
    selectedId?: string;
    onSelectSignal: (id: string | null) => void;
    currency?: string;
    eventGroups: ChartEventGroup[];
    patternDrawing?: Pick<ChartPattern, 'id' | 'drawings'>;
    drawings: readonly ManualChartDrawing[];
    onDrawingsChange: (drawings: ManualChartDrawing[]) => void;
    onLoadOlder?: () => void;
    historyNotice?: ReactNode;
    chartType?: 'candles' | 'line' | 'bars';
    comparisonPoints?: readonly { time: ChartTime; primary: number; comparison: number }[];
    comparisonSymbol?: string;
    snapshotRef?: RefObject<(() => void) | null>;
    symbolForSnapshot?: string;
    toolbarContainer?: HTMLElement | null;
    drawingsLocked?: boolean;
    onDrawingsLockChange?: (locked: boolean) => void;
    onOpenIntraday?: (date: string) => void;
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
    { id: DrawingTool.Cursor, label: 'cursor', Icon: MousePointer2 },
    { id: DrawingTool.TrendLine, label: 'trendLine', Icon: TrendingUp },
    { id: DrawingTool.HorizontalLine, label: 'horizontalLine', Icon: Minus },
    { id: DrawingTool.VerticalLine, label: 'verticalLine', Icon: SeparatorVertical },
    { id: DrawingTool.Ray, label: 'ray', Icon: MoveUpRight },
    { id: DrawingTool.PriceZone, label: 'priceZone', Icon: Square },
    { id: DrawingTool.Fibonacci, label: 'fibonacci', Icon: ListFilter },
    { id: DrawingTool.VolumeProfile, label: 'volumeProfile', Icon: ChartBarBig },
    { id: DrawingTool.Measure, label: 'measure', Icon: Ruler },
    { id: DrawingTool.Brush, label: 'brush', Icon: Brush },
    { id: DrawingTool.Note, label: 'note', Icon: Type },
] as const;

const drawingGroups = [
    { key: 'trend', ids: [DrawingTool.TrendLine, DrawingTool.HorizontalLine, DrawingTool.VerticalLine, DrawingTool.Ray] },
    { key: 'fib', ids: [DrawingTool.Fibonacci] },
    { key: 'forecast', ids: [DrawingTool.VolumeProfile] },
    { key: 'geometry', ids: [DrawingTool.Brush, DrawingTool.PriceZone] },
    { key: 'annotation', ids: [DrawingTool.Note] },
] as const;

function drawingFromPoints(tool: DrawingTool, end: DrawingPoint, anchor?: DrawingPoint): ManualChartDrawing | undefined {
    if (tool === DrawingTool.HorizontalLine) return { type: 'horizontal_line', price: end.price };
    if (tool === DrawingTool.VerticalLine) return { type: DrawingTool.VerticalLine, time: end.time };
    if (!anchor || anchor.time === end.time) return;
    if (tool === DrawingTool.Fibonacci && anchor.price !== end.price) {
        return { type: DrawingTool.Fibonacci, start: anchor, end };
    }
    const [left, right] = anchor.time < end.time ? [anchor, end] : [end, anchor];
    if (tool === DrawingTool.Ray) return { type: DrawingTool.Ray, start: anchor, end };
    if (tool === DrawingTool.TrendLine) return { type: 'trend_line', start: left, end: right };
    if (tool === DrawingTool.PriceZone && anchor.price !== end.price) {
        return {
            type: 'price_zone', startTime: left.time, endTime: right.time,
            low: Math.min(anchor.price, end.price), high: Math.max(anchor.price, end.price),
        };
    }
}

type StudyLine = {
    title: string;
    color: string;
    data: (number | undefined)[];
    pane?: 'rsi' | 'macd' | 'stochastic' | 'atr';
    label?: string;
};

function studyLinesFor(bars: ChartBar<ChartTime>[], studies: readonly string[], params: IndicatorParameters) {
    const openHighLow = {
        high: bars.map((bar) => bar.high),
        low: bars.map((bar) => bar.low),
        close: bars.map((bar) => bar.close),
    };
    const values = openHighLow.close;
    const lines: StudyLine[] = [];
    const line = (title: string, color: string, data: StudyLine['data'], pane?: StudyLine['pane'], label?: string) =>
        lines.push({ title, color, data, pane, label });

    if (studies.includes('STD;SMA')) line(`SMA ${params.smaPeriod}`, BLUE, sma({ period: params.smaPeriod, values }));
    if (studies.includes('STD;EMA')) params.emaPeriods.forEach((period, index) =>
        line(`EMA ${period}`, EMA_COLORS[index % EMA_COLORS.length], ema({ period, values })));
    if (studies.includes('STD;Bollinger_Bands')) {
        const bands = bollingerbands({ period: params.bollingerPeriod, stdDev: params.bollingerDeviation, values });
        line('BB upper', BLUE, bands.map((bar) => bar.upper));
        line('BB middle', '#5980ab', bands.map((bar) => bar.middle));
        line('BB lower', BLUE, bands.map((bar) => bar.lower));
    }
    if (studies.includes('STD;VWAP')) {
        const volume = bars.map((bar) => bar.volume ?? 0);
        const data = bars.some((bar) => bar.volume === undefined) ? [] : params.vwapWindow
            ? rollingVwap(bars.map(({ high, low, close }) => (high + low + close) / 3), volume, params.vwapWindow)
            : vwap({ ...openHighLow, volume });
        line(params.vwapWindow ? `VWAP ${params.vwapWindow}` : 'VWAP ≈', '#c99af1', data);
    }
    if (studies.includes('STD;RSI')) {
        line(`RSI ${params.rsiPeriod}`, '#c99af1', rsi({ period: params.rsiPeriod, values }), 'rsi');
    }
    if (studies.includes('STD;MACD')) {
        const data = macd({
            values, fastPeriod: params.macdFast, slowPeriod: params.macdSlow, signalPeriod: params.macdSignal,
            SimpleMAOscillator: params.macdOscillatorSma === 1, SimpleMASignal: params.macdSignalSma === 1,
        });
        line('MACD', BLUE, data.map((bar) => bar.MACD), 'macd');
        line('Signal', GOLD, data.map((bar) => bar.signal), 'macd', 'MACD Signal');
    }
    if (studies.includes('STD;Stochastic')) {
        const data = stochastic({ ...openHighLow, period: params.stochasticPeriod, signalPeriod: params.stochasticSignal });
        line('%K', BLUE, data.map((bar) => bar.k), 'stochastic', 'Stoch %K');
        line('%D', GOLD, data.map((bar) => bar.d), 'stochastic', 'Stoch %D');
    }
    if (studies.includes('STD;Average_True_Range')) line(`ATR ${params.atrPeriod}`, GOLD, atr({ ...openHighLow, period: params.atrPeriod }), 'atr');

    return lines;
}

function addStudies(chart: IChartApi, bars: ChartBar<ChartTime>[], lines: StudyLine[]) {
    const series: ISeriesApi<'Line'>[] = [];
    const panes = new Map<NonNullable<StudyLine['pane']>, number>();
    for (const { title, color, data, pane } of lines) {
        const offset = bars.length - data.length;
        const points = data.flatMap((value, index) => value !== undefined && Number.isFinite(value)
            ? [{ time: toSeriesTime(bars[offset + index].time), value }]
            : []);
        if (!points.length) continue;
        const paneIndex = pane ? panes.get(pane) ?? chart.panes().length : 0;
        const indicator = chart.addSeries(LineSeries, { title, color, lineWidth: 1, priceLineVisible: false }, paneIndex);
        if (pane) panes.set(pane, paneIndex);
        indicator.setData(points);
        series.push(indicator);
    }
    chart.panes().forEach((entry, index) => entry.setStretchFactor(index === 0 ? 4 : 1));
    return series;
}

export default function CandleHistoryChart({
    bars, interval, timeZone, studies, indicatorParameters, logarithmicPriceScale, hollowCandles, signalGroups, selectedId, onSelectSignal, currency, eventGroups,
    patternDrawing, drawings, onDrawingsChange, onLoadOlder, historyNotice, onOpenIntraday, snapshotRef, symbolForSnapshot, toolbarContainer, chartType = 'candles', comparisonPoints, comparisonSymbol, drawingsLocked = false, onDrawingsLockChange,
}: Props) {
    const locale = useLocale();
    const t = useTranslations('StockChart.tools');
    const common = useTranslations('Common');
    const toolbar = useTranslations('StockChart.toolbar');
    const signalsText = useTranslations('TradeSignals');
    const fundamentalText = useTranslations('Fundamentals');
    const { activeEvent, selectEvent } = useFundamentals();
    const host = useRef<HTMLDivElement>(null);
    const noteInput = useRef<HTMLInputElement>(null);
    const chart = useRef<IChartApi | null>(null);
    const priceSeries = useRef<ISeriesApi<'Candlestick'> | ISeriesApi<'Bar'> | ISeriesApi<'Line'> | null>(null);
    const volume = useRef<ISeriesApi<'Histogram'> | null>(null);
    const renderedFirst = useRef<ChartTime>(undefined);
    const savedRange = useRef<LogicalRange | null>(null);
    const visibleStart = useRef<number>(undefined);
    const [hovered, setHovered] = useState<{ time: ChartTime; x: number; y: number; width: number; height: number }>();
    const [overlay, setOverlay] = useState<Overlay>(noOverlay);
    const [tool, setTool] = useState(DrawingTool.Cursor);
    const [anchor, setAnchor] = useState<DrawingPoint>();
    const [snap, setSnap] = useState(false);
    const [keepDrawing, setKeepDrawing] = useState(false);
    const [lastTool, setLastTool] = useState<Partial<Record<(typeof drawingGroups)[number]['key'], DrawingTool>>>({});
    const [drawingsHidden, setDrawingsHidden] = useState(false);
    const [rangeWithoutVolume, setRangeWithoutVolume] = useState(false);
    const price = useMemo(() => new Intl.NumberFormat(locale, { maximumSignificantDigits: 8 }), [locale]);
    const percentChange = useMemo(() => new Intl.NumberFormat(locale, {
        style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero',
    }), [locale]);
    const studyLines = useMemo(() => studyLinesFor(bars, studies, indicatorParameters), [bars, studies, indicatorParameters]);
    const indicatorNumber = useMemo(() => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), [locale]);
    const barIndices = useMemo(() => new Map(bars.map(({ time }, index) => [time, index])), [bars]);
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
    const canProfile = bars.some((bar) => (bar.volume ?? 0) > 0);
    const selectedGroup = signalGroups.find(({ signals }) => signals.some(({ id }) => id === selectedId));
    const selected = selectedGroup?.signals.find(({ id }) => id === selectedId);

    const stopDrawing = useCallback(() => {
        setTool(DrawingTool.Cursor);
        setAnchor(undefined);
        setRangeWithoutVolume(false);
    }, []);

    const addDrawing = useCallback((drawing: ManualChartDrawing) => {
        onDrawingsChange([...drawings, drawing]);
        if (keepDrawing) { setAnchor(undefined); setRangeWithoutVolume(false); }
        else stopDrawing();
    }, [drawings, keepDrawing, onDrawingsChange, stopDrawing]);

    const selectTool = (next: DrawingTool) => {
        setAnchor(undefined);
        setRangeWithoutVolume(false);
        setTool(next === tool ? DrawingTool.Cursor : next);
        if (next !== DrawingTool.Cursor) setDrawingsHidden(false);
    };

    const saveNote = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const text = String(new FormData(event.currentTarget).get('note') ?? '').trim();
        if (text && anchor) addDrawing({ type: DrawingTool.Note, point: anchor, text });
    };

    useEffect(() => {
        if (tool === DrawingTool.Note && anchor) noteInput.current?.focus({ preventScroll: true });
    }, [tool, anchor]);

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
                lockVisibleTimeRangeOnResize: true,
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
        const priceFormat = { type: 'custom' as const, formatter: (value: number) => price.format(value) };
        priceSeries.current = chartType === 'bars' ? api.addSeries(BarSeries, { upColor: UP, downColor: DOWN, priceFormat })
            : chartType === 'line' ? api.addSeries(LineSeries, { color: BLUE, lineWidth: 2, priceFormat })
                : api.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
                    borderVisible: false, priceFormat });
        if (hasVolume) {
            volume.current = api.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false }, 1);
        }
        api.subscribeCrosshairMove(({ time, point, paneIndex }) => {
            const barTime = fromSeriesTime(time);
            const surface = host.current;
            if (barTime === undefined || !point || !surface) {
                setHovered(undefined);
                return;
            }
            const paneY = paneIndex && paneIndex > 0
                ? api.panes().slice(0, paneIndex).reduce((total, pane) => total + pane.getHeight() + 1, 0) : 0;
            setHovered({ time: barTime, x: point.x, y: point.y + paneY, width: surface.clientWidth, height: surface.clientHeight });
        });
        return () => {
            // A page with volume can recreate the chart. Preserve the view only after its first layout settled.
            savedRange.current = visibleStart.current === undefined ? null : api.timeScale().getVisibleLogicalRange();
            api.remove();
            chart.current = null;
            priceSeries.current = null;
            volume.current = null;
        };
    }, [chartType, hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        const scale = chart.current?.timeScale();
        if (!scale || !bars.length) return;
        const previous = scale.getVisibleLogicalRange() ?? savedRange.current;
        const anchor = renderedFirst.current;
        const added = anchor === undefined ? undefined : barIndices.get(anchor);
        visibleStart.current = undefined;
        if (chartType === 'line') {
            (priceSeries.current as ISeriesApi<'Line'> | null)?.setData(bars.map(({ time, close }) => ({ time: toSeriesTime(time), value: close })));
        } else if (chartType === 'bars') {
            (priceSeries.current as ISeriesApi<'Bar'> | null)?.setData(bars.map((bar) => ({ ...bar, time: toSeriesTime(bar.time) })));
        } else {
            const candles = priceSeries.current as ISeriesApi<'Candlestick'> | null;
            candles?.applyOptions({ borderVisible: hollowCandles });
            candles?.setData(bars.map((bar, index) => {
                const candle = { ...bar, time: toSeriesTime(bar.time) };
                if (!hollowCandles) return candle;
                const previousClose = bars[index - 1]?.close ?? bar.open;
                const trendColor = bar.close >= previousClose ? UP : DOWN;
                return {
                    ...candle,
                    color: bar.close > bar.open ? 'transparent' : trendColor,
                    borderColor: trendColor,
                    wickColor: trendColor,
                };
            }));
        }
        volume.current?.setData(bars.flatMap((bar) => bar.volume === undefined ? [] : [{
            time: toSeriesTime(bar.time), value: bar.volume, color: bar.close >= bar.open ? '#26a69a80' : '#ef535080',
        }]));
        // Prepending candles shifts every existing logical index by the same number of bars.
        renderedFirst.current = bars[0].time;
        savedRange.current = null;
        const initialRange = { from: Math.max(0, bars.length - 90) - 1, to: bars.length + 2 };
        let frame: number;
        const applyRange = (range: { from: number; to: number }) => {
            scale.setVisibleLogicalRange(range);
            // The chart publishes intermediate ranges during a redraw. Use its settled range as the scroll baseline.
            frame = requestAnimationFrame(() => { visibleStart.current = scale.getVisibleLogicalRange()?.from ?? range.from; });
        };
        if (previous && added !== undefined) {
            applyRange({ from: previous.from + added, to: previous.to + added });
        } else {
            // Wait for the first layout so a short series can be scaled to the actual canvas width.
            frame = requestAnimationFrame(() => applyRange(initialRange));
        }
        return () => cancelAnimationFrame(frame);
    }, [chartType, barIndices, bars, hasVolume, hollowCandles, locale, price, timeLabels]);

    useEffect(() => {
        // Only the primary price scale changes. Indicator panes and the time scale keep their settings.
        chart.current?.priceScale('right', 0).applyOptions({
            mode: logarithmicPriceScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
        });
    }, [chartType, logarithmicPriceScale, hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        const scale = chart.current?.timeScale();
        if (!scale || !onLoadOlder) return;
        const loadOnScroll = (range: LogicalRange | null) => {
            const previous = visibleStart.current;
            if (!range || previous === undefined) return;
            visibleStart.current = range.from;
            // Wait for movement into older history, even if a short series already fits on the first screen.
            if (range.from < previous - 0.01 && range.from <= HISTORY_PREFETCH_BARS) onLoadOlder();
        };
        scale.subscribeVisibleLogicalRangeChange(loadOnScroll);
        return () => {
            if (chart.current?.timeScale() === scale) scale.unsubscribeVisibleLogicalRangeChange(loadOnScroll);
        };
    }, [chartType, onLoadOlder, hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        const api = chart.current;
        if (!api || !onOpenIntraday || tool !== DrawingTool.Cursor || !api.subscribeDblClick) return;
        const openDay = ({ time, paneIndex }: { time?: Time; paneIndex?: number }) => {
            const date = fromSeriesTime(time);
            if ((paneIndex === undefined || paneIndex === 0) && typeof date === 'string' && barIndices.has(date)) onOpenIntraday(date);
        };
        api.subscribeDblClick(openDay);
        return () => { if (chart.current === api) api.unsubscribeDblClick(openDay); };
    }, [chartType, barIndices, hasVolume, locale, onOpenIntraday, price, timeLabels, tool]);

    useEffect(() => {
        const api = chart.current;
        if (!api) return;
        const overlays = addStudies(api, bars, studyLines);
        return () => {
            if (chart.current === api) overlays.forEach((series) => api.removeSeries(series));
        };
    }, [chartType, bars, hasVolume, studyLines, locale, price, timeLabels]);

    useEffect(() => {
        const api = chart.current;
        if (!api || !comparisonPoints || comparisonPoints.length < 2 || !comparisonSymbol) return;
        const pane = api.panes().length;
        const format = { type: 'custom' as const, formatter: (number: number) => `${number.toFixed(2)}%` };
        const primary = api.addSeries(LineSeries, { title: symbolForSnapshot, color: BLUE, priceFormat: format, priceLineVisible: false }, pane);
        const benchmark = api.addSeries(LineSeries, { title: comparisonSymbol, color: GOLD, priceFormat: format, priceLineVisible: false }, pane);
        primary.setData(comparisonPoints.map(({ time, primary }) => ({ time: toSeriesTime(time), value: primary })));
        benchmark.setData(comparisonPoints.map(({ time, comparison }) => ({ time: toSeriesTime(time), value: comparison })));
        api.panes()[pane]?.setStretchFactor(1.4);
        return () => {
            if (chart.current === api) { api.removeSeries(primary); api.removeSeries(benchmark); }
        };
    }, [chartType, comparisonPoints, comparisonSymbol, hasVolume, locale, price, symbolForSnapshot, timeLabels]);

    useEffect(() => {
        const api = chart.current;
        const series = priceSeries.current;
        if (!api || !series || !patternDrawing) return;
        const primitive = createChartDrawingPrimitive(api, series, patternDrawing.drawings);
        series.attachPrimitive(primitive);
        return () => {
            if (chart.current === api) series.detachPrimitive(primitive);
        };
    }, [chartType, patternDrawing, bars, hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        const api = chart.current;
        const series = priceSeries.current;
        const surface = host.current;
        const visibleDrawings = drawingsHidden ? [] : drawings;
        if (!api || !series || !surface || (tool === DrawingTool.Cursor && !visibleDrawings.length)) return;

        const primitive = createChartDrawingPrimitive(api, series, visibleDrawings, true);
        series.attachPrimitive(primitive);
        primitive.setPreview({ anchor });
        const scale = api.timeScale();
        let down: PointerEvent | undefined;
        let stroke: { points: DrawingPoint[]; lastX: number; lastY: number } | undefined;
        const scrollOptions = api.options().handleScroll;
        const originalScroll = typeof scrollOptions === 'object' ? { ...scrollOptions } : scrollOptions;
        if (tool === DrawingTool.Brush) {
            // A freehand drag belongs to the drawing. The other tools still allow chart panning.
            api.applyOptions({ handleScroll: { pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false } });
        }

        const pointAt = (x: number, y: number): DrawingPoint | undefined => {
            if (x < 0 || x >= scale.width() || y < 0 || y >= api.panes()[0].getHeight()) return;
            const barTime = fromSeriesTime(scale.coordinateToTime(x) ?? undefined);
            const value = series.coordinateToPrice(y);
            if (barTime === undefined || value === null || !Number.isFinite(value) || value <= 0) return;
            if (tool === DrawingTool.Brush) {
                const center = scale.timeToCoordinate(toSeriesTime(barTime));
                const barOffset = center === null ? 0 : (x - center) / chartBarSpacing(scale);
                return { time: barTime, price: value, barOffset };
            }
            let snappedPrice: number = value;
            const index = barIndices.get(barTime);
            if (snap && index !== undefined) {
                const { open, high, low, close } = bars[index];
                let closest = 10;
                for (const price of [open, high, low, close]) {
                    const coordinate = series.priceToCoordinate(price);
                    if (coordinate !== null && Math.abs(coordinate - y) < closest) {
                        closest = Math.abs(coordinate - y);
                        snappedPrice = price;
                    }
                }
            }
            return { time: barTime, price: snappedPrice };
        };

        const pointerPoint = (event: PointerEvent) => {
            const bounds = surface.getBoundingClientRect();
            return pointAt(event.clientX - bounds.left, event.clientY - bounds.top);
        };

        const draft = (point: DrawingPoint): ManualChartDrawing | undefined => {
            if (tool !== DrawingTool.Measure) return drawingFromPoints(tool, point, anchor);
            if (!anchor || (anchor.time === point.time && anchor.price === point.price)) return;
            const start = barIndices.get(anchor.time);
            const end = barIndices.get(point.time);
            if (start === undefined || end === undefined) return;
            const delta = point.price - anchor.price;
            return {
                type: DrawingTool.Measure, start: anchor, end: point,
                label: t('measurement', {
                    change: `${delta > 0 ? '+' : ''}${price.format(delta)}`,
                    percent: percentChange.format(delta / anchor.price),
                    count: Math.abs(end - start),
                }),
            };
        };

        const move = ({ point, paneIndex }: MouseEventParams) => {
            const position = point && paneIndex === 0 ? pointAt(point.x, point.y) : undefined;
            primitive.setPreview({ anchor, drawing: position && draft(position) });
        };

        const start = (event: PointerEvent) => {
            if (!event.isPrimary || event.button !== 0) return;
            if (tool === DrawingTool.Brush) {
                const point = pointerPoint(event);
                if (!point) return;
                stroke = { points: [point], lastX: event.clientX, lastY: event.clientY };
                surface.setPointerCapture(event.pointerId);
            }
            down = event;
        };

        const trace = (event: PointerEvent) => {
            if (!stroke || down?.pointerId !== event.pointerId
                || Math.hypot(event.clientX - stroke.lastX, event.clientY - stroke.lastY) < 2) return;
            const point = pointerPoint(event);
            if (!point) return;
            stroke.points.push(point);
            stroke.lastX = event.clientX;
            stroke.lastY = event.clientY;
            primitive.setPreview({ drawing: { type: DrawingTool.Brush, points: stroke.points } });
        };

        const cancelPointer = () => {
            down = undefined;
            stroke = undefined;
            primitive.setPreview({ anchor });
        };
        const place = (event: PointerEvent) => {
            if (!down || down.pointerId !== event.pointerId) return;
            if (tool === DrawingTool.Brush) {
                trace(event);
                const points = stroke?.points;
                cancelPointer();
                if (points && points.length > 1) addDrawing({ type: DrawingTool.Brush, points });
                return;
            }
            const distance = Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY);
            down = undefined;
            if (distance > 6) return;
            const point = pointerPoint(event);
            if (!point) return;
            if (tool === DrawingTool.VolumeProfile && anchor) {
                const start = barIndices.get(anchor.time);
                const end = barIndices.get(point.time);
                if (start === undefined || end === undefined) return;
                const first = Math.min(start, end);
                const last = Math.max(start, end);
                const profile = calculateVolumeProfile(bars.slice(first, last + 1));
                if (profile) {
                    addDrawing({ type: DrawingTool.VolumeProfile, profile, label: t('estimatedProfile'),
                        startTime: bars[first].time, endTime: bars[last].time });
                } else {
                    setAnchor(undefined);
                    setRangeWithoutVolume(true);
                    console.debug('[StockChart] Selected candles have no usable volume.', {
                        interval, startTime: bars[first].time, endTime: bars[last].time,
                    });
                }
                return;
            }
            const drawing = draft(point);
            if (drawing) addDrawing(drawing);
            else if (!anchor || tool === DrawingTool.Note) {
                setRangeWithoutVolume(false);
                setAnchor(point);
            }
        };
        const cancel = (event: KeyboardEvent) => {
            if (event.key === 'Escape') stopDrawing();
        };
        if (tool !== DrawingTool.Cursor) {
            // The chart's click callback can swallow a second click within the double-click window.
            surface.addEventListener('pointerdown', start, true);
            surface.addEventListener('pointerup', place, true);
            surface.addEventListener('pointercancel', cancelPointer, true);
            if (tool === DrawingTool.Brush) surface.addEventListener('pointermove', trace, true);
            else api.subscribeCrosshairMove(move);
            window.addEventListener('keydown', cancel);
        }
        return () => {
            surface.removeEventListener('pointerdown', start, true);
            surface.removeEventListener('pointerup', place, true);
            surface.removeEventListener('pointercancel', cancelPointer, true);
            surface.removeEventListener('pointermove', trace, true);
            window.removeEventListener('keydown', cancel);
            if (chart.current !== api) return;
            series.detachPrimitive(primitive);
            if (tool === DrawingTool.Brush) api.applyOptions({ handleScroll: originalScroll });
            else if (tool !== DrawingTool.Cursor) api.unsubscribeCrosshairMove(move);
        };
    }, [chartType, addDrawing, anchor, barIndices, bars, drawings, drawingsHidden, hasVolume, interval, locale, percentChange,
        price, snap, stopDrawing, t, timeLabels, tool]);

    useEffect(() => {
        const api = chart.current;
        const series = priceSeries.current;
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
    }, [chartType, bars, hasVolume, locale, price, timeLabels, signalGroups, selectedGroup, selected, currency, eventGroups]);

    const hoveredIndex = hovered ? barIndices.get(hovered.time) : undefined;
    const active = hoveredIndex === undefined ? bars.at(-1) : bars[hoveredIndex];
    const tooltipColumns = studyLines.length > 8 && (hovered?.width ?? 0) >= 340 ? 2 : 1;
    const tooltipWidth = tooltipColumns === 2 ? 316 : 156;
    const tooltipHeight = 32 + Math.ceil(studyLines.length / tooltipColumns) * 20;
    const tooltipX = hovered && Math.max(4, Math.min(
        hovered.x + tooltipWidth + 16 <= hovered.width ? hovered.x + 12 : hovered.x - tooltipWidth - 12,
        hovered.width - tooltipWidth - 4,
    ));
    const tooltipY = hovered && Math.max(4, Math.min(
        hovered.y + tooltipHeight + 16 <= hovered.height ? hovered.y + 12 : hovered.y - tooltipHeight - 12,
        hovered.height - tooltipHeight - 4,
    ));
    const activeDate = typeof active?.time === 'number' ? new Date(active.time * 1000) : undefined;
    const dateLabel = typeof active?.time === 'string'
        ? active.time.slice(0, interval === '1y' ? 4 : interval === '1M' ? 7 : 10)
        : activeDate && (timeLabels?.full.format(activeDate) ?? activeDate.toISOString());
    useEffect(() => {
        if (!snapshotRef) return;
        const download = () => {
            const canvas = chart.current?.takeScreenshot(true, false);
            if (!canvas) return;
            const link = document.createElement('a');
            link.download = `${(symbolForSnapshot ?? 'chart').replace(/[^A-Za-z0-9._-]/g, '-')}-${interval}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
        };
        snapshotRef.current = download;
        return () => { if (snapshotRef.current === download) snapshotRef.current = null; };
    }, [interval, snapshotRef, symbolForSnapshot]);

    const editingNote = tool === DrawingTool.Note && !!anchor;
    const lastDrawing = drawings.at(-1);
    const measurement = !drawingsHidden && lastDrawing?.type === DrawingTool.Measure ? lastDrawing.label : undefined;
    let instruction;
    if (rangeWithoutVolume) instruction = t('noVolumeInRange');
    else if (tool === DrawingTool.HorizontalLine || tool === DrawingTool.VerticalLine) instruction = t('placeLine');
    else if (tool === DrawingTool.Brush) instruction = t('drawStroke');
    else if (tool === DrawingTool.Note && !anchor) instruction = t('placeNote');
    else if (tool === DrawingTool.VolumeProfile) instruction = t(anchor ? 'profileEnd' : 'profileStart');
    else if (tool !== DrawingTool.Cursor && !editingNote) instruction = t(anchor ? 'placeSecondPoint' : 'placeFirstPoint');
    const showSelected = selected && overlay.selectedId === selected.id;
    return (
        <div className="flex min-h-0 flex-col group-[:fullscreen]:flex-1">
            <div className="flex h-[560px] min-h-0 flex-col group-[:fullscreen]:flex-1">
                <div className="flex min-h-0 flex-1 flex-col sm:flex-row" dir="ltr">
                    <div role="group" aria-label={t('label')}
                        className="flex shrink-0 items-center gap-1 overflow-auto border-b border-line p-1 sm:flex-col sm:items-stretch sm:border-r sm:border-b-0">
                        <button type="button" className="icon-btn aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                            aria-pressed={tool === DrawingTool.Cursor} aria-label={t('cursor')} title={t('cursor')} onClick={stopDrawing}>
                            <MousePointer2 aria-hidden />
                        </button>
                        {drawingGroups.map(({ key, ids }) => {
                            const selected = lastTool[key] ?? ids[0];
                            const items = drawingTools.filter(({ id }) => ids.some((member) => member === id));
                            const current = items.find(({ id }) => id === selected) ?? items[0];
                            const { Icon, id, label } = current;
                            const disabled = (value: DrawingTool) => drawingsLocked || (value === DrawingTool.VolumeProfile && !canProfile);
                            return <div key={key} role="group" aria-label={toolbar(key)} className="relative flex shrink-0 items-center">
                                <button type="button" aria-pressed={tool === id} aria-label={t(label)} title={t(label)}
                                    className="icon-btn aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                                    disabled={disabled(id)} onClick={() => selectTool(id)}><Icon aria-hidden /></button>
                                {items.length > 1 && <DropdownMenu>
                                    <DropdownMenuTrigger aria-label={toolbar(key)} title={toolbar(key)}
                                        className="grid h-8 w-4 place-items-center rounded hover:bg-hover focus-visible:outline-2 sm:w-3">
                                        <ChevronRight aria-hidden className="size-3 max-sm:rotate-90" />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent side="right" align="start" container={toolbarContainer}>
                                        {items.map(({ Icon, id, label }) => <DropdownMenuItem key={id} disabled={disabled(id)} onSelect={() => {
                                            setLastTool((previous) => ({ ...previous, [key]: id }));
                                            if (id !== tool) selectTool(id);
                                        }}><Icon aria-hidden />{t(label)}</DropdownMenuItem>)}
                                    </DropdownMenuContent>
                                </DropdownMenu>}
                            </div>;
                        })}
                        <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-line sm:mx-auto sm:my-1 sm:h-px sm:w-5" />
                        <button type="button" className="icon-btn aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                            disabled={drawingsLocked} aria-pressed={tool === DrawingTool.Measure} aria-label={t('measure')} title={t('measure')}
                            onClick={() => selectTool(DrawingTool.Measure)}><Ruler aria-hidden /></button>
                        <button type="button" className="icon-btn" aria-label={t('fit')} title={t('fit')}
                            onClick={() => chart.current?.timeScale().fitContent()}>
                            <Scan aria-hidden />
                        </button>
                        <button type="button" aria-pressed={snap} aria-label={t('snap')} title={t('snap')}
                            className="icon-btn aria-pressed:bg-brand-soft aria-pressed:text-brand-ink" onClick={() => setSnap(!snap)}>
                            <Magnet aria-hidden="true" />
                        </button>
                        <button type="button" aria-pressed={keepDrawing} aria-label={toolbar('keepDrawing')} title={toolbar('keepDrawing')}
                            className="icon-btn aria-pressed:bg-brand-soft aria-pressed:text-brand-ink" onClick={() => setKeepDrawing((enabled) => !enabled)}>
                            <Repeat aria-hidden />
                        </button>
                        <button type="button" aria-pressed={drawingsLocked} aria-label={t('lockDrawings')}
                            title={t(drawingsLocked ? 'unlockDrawings' : 'lockDrawings')}
                            className="icon-btn aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                            onClick={() => { onDrawingsLockChange?.(!drawingsLocked); stopDrawing(); }}>
                            {drawingsLocked ? <Lock aria-hidden="true" /> : <LockOpen aria-hidden="true" />}
                        </button>
                        <button type="button" aria-pressed={drawingsHidden} aria-label={t('hideDrawings')}
                            title={t(drawingsHidden ? 'showDrawings' : 'hideDrawings')}
                            className="icon-btn aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                            disabled={!drawings.length}
                            onClick={() => { setDrawingsHidden(!drawingsHidden); stopDrawing(); }}>
                            {drawingsHidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                        </button>
                        <button type="button" className="icon-btn" disabled={drawingsLocked || !drawings.length} aria-label={t('clearDrawings')}
                            title={t('clearDrawings')}
                            onClick={() => { onDrawingsChange([]); setDrawingsHidden(false); stopDrawing(); }}>
                            <Trash2 aria-hidden="true" />
                        </button>
                    </div>
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                        {active && <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-xs text-faint">
                            <time dateTime={typeof active.time === 'string' ? active.time : activeDate?.toISOString()}>{dateLabel}</time>
                            <span>O {price.format(active.open)}</span><span>H {price.format(active.high)}</span>
                            <span>L {price.format(active.low)}</span><span>C {price.format(active.close)}</span>
                        </div>}
                        <div className="relative min-h-0 flex-1">
                            <div ref={host} data-stock-candles data-chart-pattern-active={patternDrawing?.id}
                                className={`absolute inset-0 z-0${tool === DrawingTool.Brush ? ' touch-none' : ''}`} />
                            {hovered && hoveredIndex !== undefined && tool === DrawingTool.Cursor && !!studyLines.length && (
                                <div role="tooltip" className="pointer-events-none absolute z-[2] max-h-[calc(100%-8px)] max-w-[calc(100%-8px)] overflow-hidden rounded-md border border-line bg-card/95 px-2 py-1.5 text-xs shadow-md"
                                    style={{ left: tooltipX, top: tooltipY, width: tooltipWidth }}>
                                    <div className="mb-1 text-faint">{dateLabel}</div>
                                    <dl className="grid gap-x-3" style={{ gridTemplateColumns: `repeat(${tooltipColumns}, minmax(0, 1fr))` }}>
                                        {studyLines.map(({ title, label, color, data }) => {
                                            const value = data[hoveredIndex - (bars.length - data.length)];
                                            return <div key={title} className="flex min-w-0 items-center justify-between gap-1 py-0.5 leading-4">
                                                <dt className="truncate" style={{ color }}>{label ?? title}</dt>
                                                <dd className="num shrink-0 text-foreground">
                                                    {value !== undefined && Number.isFinite(value) ? indicatorNumber.format(value) : '—'}
                                                </dd>
                                            </div>;
                                        })}
                                    </dl>
                                </div>
                            )}
                            {instruction && <div role="status" className="pointer-events-none absolute start-2 top-2 z-[3] rounded-md border border-line bg-card px-2 py-1 text-xs text-muted-foreground">
                                {instruction}
                            </div>}
                            {measurement && <p className="sr-only" role="status">{measurement}</p>}
                            {editingNote && (
                                <form onSubmit={saveNote} className="absolute inset-x-2 top-2 z-[3] flex max-w-sm flex-wrap items-center gap-1.5 rounded-md border border-line bg-card p-2">
                                    <input ref={noteInput} name="note" required maxLength={160} dir="auto" aria-label={t('note')}
                                        placeholder={t('notePlaceholder')} className="form-input h-8 min-w-24 flex-1 border px-2 py-1 text-sm" />
                                    <button type="submit" className="btn btn-primary h-8 px-2.5 text-xs">{common('save')}</button>
                                    <button type="button" onClick={stopDrawing} className="btn btn-ghost h-8 px-2.5 text-xs">{common('cancel')}</button>
                                </form>
                            )}
                            {(signalGroups.length > 0 || eventGroups.length > 0) && <div className="pointer-events-none absolute start-0 top-0 z-[1] overflow-hidden"
                                inert={tool !== DrawingTool.Cursor} style={{ width: overlay.width, height: overlay.height }}>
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
                    {historyNotice}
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
