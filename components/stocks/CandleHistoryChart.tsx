'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode, type RefObject } from 'react';
import {
    BarSeries, CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineStyle, CrosshairMode, HistogramSeries, LineSeries, PriceScaleMode, TickMarkType,
    type IChartApi, type ISeriesApi, type LogicalRange, type MouseEventParams, type Time,
} from 'lightweight-charts';
import { adx, atr, bollingerbands, ema, macd, rsi, sma, stochastic, vwap } from 'technicalindicators';
import { useLocale, useTranslations } from 'next-intl';
import ChartDrawingEditor from './ChartDrawingEditor';
import ChartDrawingToolbar, { DrawingFavoritesBar, useDrawingFavorites, isCursor, toolName, type Cursor, type MagnetMode, type Tool } from './ChartDrawingToolbar';
import { isExtendedTool, extendedTools, textTools } from './chart-drawing-tools';
import { adjustPosition, canAdjustPosition, defaultPosition, isPositionDrawing, isPositionTool, magneticPrice, type PositionHandle } from './chart-position';
import { prepareDrawingImage, type DrawingImage } from './chart-drawing-image';
import { anchoredVwapPath, regressionPaths } from './chart-drawing-data';
import type { PortfolioMarker } from "@/lib/portfolio-chart";
import type { ChartBar, ChartInterval, ChartTime } from '@/lib/chart-bars';
import { SIGNAL_STYLES, type ChartSignalGroup } from '@/lib/chart-signals';
import { displaySignalPlan } from './trade-plan-display';
import { createTradePlanPrimitive } from './trade-plan-primitive';
import {createAiOverlayPrimitive,type PatternFill} from './chart-ai-overlay-primitive';
import {createPatternStructurePrimitive,type StructureGroup} from './chart-pattern-structure-primitive';
import type {PatternDisplayMode} from '@/lib/chart-pattern-structure';
import {patternWithBands,type AiOverlaySegment} from '@/lib/chart-ai-overlays';
import { TradeSignalDetails } from '@/components/stocks/TradeSignalPanel';
import { FundamentalEventPreview, useFundamentals } from '@/components/stocks/FundamentalResearch';
import EarningsTimeline from './EarningsTimeline';
import CorporateActionTimeline from './CorporateActionTimeline';
import type { ChartCorporateActionGroup } from '@/lib/chart-corporate-actions';
import type { ChartEarningsGroup } from '@/lib/chart-earnings';
import type { ChartEventGroup } from '@/lib/chart-fundamentals';
import { historicalVolatility, onBalanceVolume, rateOfChange, volumeAverage } from '@/lib/chart-technical-studies';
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
const AVERAGE_COLORS = [GOLD, '#56d1ba', '#ed92bb', '#a5b4fc', '#ff9d68', '#86c8ff', '#b4d66a', '#d994fb', '#fa7777', '#c0b5a0'];
// Prefetch sooner when the user zooms out to see more candles at once.
const historyPrefetchBars = ({ from, to }: { from: number; to: number }) =>
    Math.max(15, Math.min(120, Math.ceil((to - from) / 5)));

function exhaustedHistoryRange(range: { from: number; to: number }, count: number) {
    const span = range.to - range.from;
    // Keep a small margin for the first/last candle, but never display empty pre-listing history.
    if (range.from >= -1 && !(range.from <= 0 && span > count + 3)) return;
    return { from: -1, to: Math.min(count + 2, -1 + span) };
}
const VOLUME_PANE_INDEX = 1;
// Keep K/M/B/T units consistent across the volume pane, OHLC readout and MAVOL tooltip.
const compactVolume = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const formatCompactVolume = (value: number) => compactVolume.format(value);
const VOLUME_PRICE_FORMAT = { type: 'custom', formatter: formatCompactVolume, minMove: 0.01 } as const;

type Props = {
    bars: ChartBar<ChartTime>[];
    interval: ChartInterval;
    timeZone?: string;
    studies: readonly string[];
    volumeVisible?: boolean;
    indicatorParameters: IndicatorParameters;
    logarithmicPriceScale: boolean;
    hollowCandles: boolean;
    signalGroups: ChartSignalGroup[];
    selectedId?: string;
    onSelectSignal: (id: string | null) => void;
    currency?: string;
    portfolioMarkers?: PortfolioMarker[];
    portfolioCost?: number;
    portfolioFocus?: {date:string;request:number};
    eventGroups: ChartEventGroup[];
    earningsGroups?: ChartEarningsGroup[];
    corporateActionGroups?: ChartCorporateActionGroup[];
    patternDrawing?: Pick<ChartPattern, 'id' | 'drawings'> & {label?:string};
    aiSegments?:readonly AiOverlaySegment[];
    showAiPatterns?:boolean;
    showAiLevels?:boolean;
    showAiSignals?:boolean;
    aiOpacity?:number;
    aiPatternDisplay?:PatternDisplayMode;
    aiPatternNodes?:boolean;
    aiPatternFocus?:string|null;
    onAiPatternFocus?:(key:string|null)=>void;
    drawings: readonly ManualChartDrawing[];
    onDrawingsChange: (drawings: ManualChartDrawing[]) => void;
    onLoadOlder?: () => void;
    historyComplete?: boolean;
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
    syncDrawings?: boolean;
    onSyncDrawings?: () => void;
    hasIndicators?: boolean;
    indicatorsHidden?: boolean;
    onHideIndicators?: () => void;
    onRemoveIndicators?: () => void;
};

type Overlay = {
    width: number;
    height: number;
    selectedId?: string;
    selectedX?: number;
    markers: { group: ChartSignalGroup; x: number; y: number; candleY: number }[];
    events: { group: ChartEventGroup; x: number }[];
    earnings: { group: ChartEarningsGroup; x: number }[];
    corporateActions: { group: ChartCorporateActionGroup; x: number }[];
};

const noOverlay: Overlay = { width: 0, height: 0, markers: [], events: [], earnings: [], corporateActions: [] };
const signalDirections = Object.keys(SIGNAL_STYLES) as (keyof typeof SIGNAL_STYLES)[];
function drawingFromPoints(tool: Tool, end: DrawingPoint, anchor?: DrawingPoint): ManualChartDrawing | undefined {
    if (tool === DrawingTool.HorizontalLine) return { type: 'horizontal_line', price: end.price };
    if (tool === DrawingTool.VerticalLine) return { type: DrawingTool.VerticalLine, time: end.time };
    if (!anchor || (anchor.time === end.time && (anchor.barOffset ?? 0) === (end.barOffset ?? 0) && anchor.price === end.price)) return;
    if (tool === DrawingTool.Fibonacci && anchor.price !== end.price) {
        return { type: DrawingTool.Fibonacci, start: anchor, end };
    }
    const [left, right] = anchor.time < end.time ? [anchor, end] : [end, anchor];
    if (tool === DrawingTool.Ray) return { type: DrawingTool.Ray, start: anchor, end };
    if (tool === DrawingTool.TrendLine) return { type: 'trend_line', start: left, end: right };
    if (tool === DrawingTool.PriceZone && anchor.price !== end.price && anchor.time !== end.time) {
        return {
            type: 'price_zone', startTime: left.time, endTime: right.time,
            low: Math.min(anchor.price, end.price), high: Math.max(anchor.price, end.price),
        };
    }
}

enum StudySeriesKind {
    Line,
    Histogram,
}

/** An indicator series. Shortened outputs align with the latest candles. */
type StudySeries = {
    kind: StudySeriesKind;
    title: string;
    color: string;
    data: (number | undefined)[];
    pane?: 'rsi' | 'macd' | 'stochastic' | 'atr' | 'adx' | 'roc' | 'hv' | 'obv' | 'volume';
    label?: string;
};

const histogramColor = (value: number) => value < 0 ? DOWN : UP;

function studySeriesFor(bars: ChartBar<ChartTime>[], studies: readonly string[], params: IndicatorParameters, interval: ChartInterval) {
    const openHighLow = {
        high: bars.map((bar) => bar.high),
        low: bars.map((bar) => bar.low),
        close: bars.map((bar) => bar.close),
    };
    const values = openHighLow.close;
    const series: StudySeries[] = [];
    const line = (title: string, color: string, data: StudySeries['data'], pane?: StudySeries['pane'], label?: string) =>
        series.push({ kind: StudySeriesKind.Line, title, color, data, pane, label });

    if (studies.includes('STD;SMA')) line(`SMA ${params.smaPeriod}`, BLUE, sma({ period: params.smaPeriod, values }));
    if (studies.includes('STD;EMA')) params.emaPeriods.forEach((period, index) =>
        line(`EMA ${period}`, AVERAGE_COLORS[index % AVERAGE_COLORS.length], ema({ period, values })));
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
        // Add the bars first so both lines remain in front of them in the same pane.
        series.push({
            kind: StudySeriesKind.Histogram, title: 'Histogram', color: UP, label: 'MACD Histogram',
            data: data.map(({ histogram }) => histogram), pane: 'macd',
        });
        line('MACD', BLUE, data.map((bar) => bar.MACD), 'macd');
        // The library omits a zero signal from its output even when the histogram is ready.
        const signal = data.map(({ signal, histogram }) => signal ?? (Number.isFinite(histogram) ? 0 : undefined));
        line('Signal', GOLD, signal, 'macd', 'MACD Signal');
    }
    if (studies.includes('STD;Stochastic')) {
        const data = stochastic({ ...openHighLow, period: params.stochasticPeriod, signalPeriod: params.stochasticSignal });
        line('%K', BLUE, data.map((bar) => bar.k), 'stochastic', 'Stoch %K');
        line('%D', GOLD, data.map((bar) => bar.d), 'stochastic', 'Stoch %D');
    }
    if (studies.includes('STD;Average_True_Range')) line(`ATR ${params.atrPeriod}`, GOLD, atr({ ...openHighLow, period: params.atrPeriod }), 'atr');

    const volumes = bars.map(({ volume }) => volume);
    if (studies.includes('TECH_OBV')) line('OBV', '#78a9ff', onBalanceVolume(values, volumes), 'obv');
    if (studies.includes('TECH_ADX')) {
        const data = adx({ ...openHighLow, period: params.adxPeriod });
        line(`ADX ${params.adxPeriod}`, GOLD, data.map((row) => row.adx), 'adx');
        line('+DI', UP, data.map((row) => row.pdi), 'adx', 'ADX +DI');
        line('−DI', DOWN, data.map((row) => row.mdi), 'adx', 'ADX −DI');
    }
    if (studies.includes('TECH_ROC')) line(`ROC ${params.rocPeriod} (%)`, BLUE, rateOfChange(values, params.rocPeriod), 'roc');
    if (studies.includes('TECH_HV')) {
        const annualBars: Partial<Record<ChartInterval, number>> = { '1d': 252, '1w': 52, '1M': 12, '1y': 1 };
        const periods = annualBars[interval];
        if (periods) line(`HV ${params.volatilityPeriod} (%)`, '#c99af1', historicalVolatility(values, params.volatilityPeriod, periods), 'hv');
    }
    if (studies.includes('TECH_MAVOL')) params.volumeMaPeriods.forEach((period, index) =>
        line(`MAVOL ${period}`, AVERAGE_COLORS[index % AVERAGE_COLORS.length], volumeAverage(volumes, period), 'volume'));

    return series;
}

function addStudies(chart: IChartApi, bars: ChartBar<ChartTime>[], studies: StudySeries[], hasVolume: boolean) {
    const series: (ISeriesApi<'Line'> | ISeriesApi<'Histogram'>)[] = [];
    const panes = new Map<NonNullable<StudySeries['pane']>, number>();
    // Overlay MAVOL on the existing volume bars so both use the same pane and scale.
    if (hasVolume) panes.set('volume', VOLUME_PANE_INDEX);
    for (const { kind, title, color, data, pane } of studies) {
        const isHistogram = kind === StudySeriesKind.Histogram;
        const offset = bars.length - data.length;
        const points = data.flatMap((value, index) => {
            if (value === undefined || !Number.isFinite(value)) return [];
            const point = { time: toSeriesTime(bars[offset + index].time), value };
            return [isHistogram ? { ...point, color: `${histogramColor(value)}b3` } : point];
        });
        if (!points.length) {
            if (isHistogram) console.debug('[CandleHistoryChart] MACD histogram has no signal values yet', { candleCount: bars.length });
            if (pane === 'volume') console.debug('[CandleHistoryChart] MAVOL has no complete volume window', { title, candleCount: bars.length, hasVolume });
            continue;
        }
        const paneIndex = pane ? panes.get(pane) ?? chart.panes().length : 0;
        const options = { title, color, priceLineVisible: false, ...(pane === 'volume' ? { priceFormat: VOLUME_PRICE_FORMAT } : {}) };
        const indicator = isHistogram
            ? chart.addSeries(HistogramSeries, { ...options, base: 0 }, paneIndex)
            : chart.addSeries(LineSeries, { ...options, lineWidth: 1 }, paneIndex);
        if (pane) panes.set(pane, paneIndex);
        indicator.setData(points);
        series.push(indicator);
    }
    chart.panes().forEach((entry, index) => entry.setStretchFactor(index === 0 ? 4 : 1));
    return series;
}

export default function CandleHistoryChart({
    bars, interval, timeZone, studies, indicatorParameters, volumeVisible = true, logarithmicPriceScale, hollowCandles, signalGroups, selectedId, onSelectSignal, currency, portfolioMarkers, portfolioCost, portfolioFocus, eventGroups, earningsGroups, corporateActionGroups,
    patternDrawing, aiSegments, showAiPatterns, showAiLevels, showAiSignals, aiOpacity=.17, aiPatternDisplay='structure-fill', aiPatternNodes=true, aiPatternFocus=null, onAiPatternFocus, drawings, onDrawingsChange, onLoadOlder, historyComplete = false, historyNotice, onOpenIntraday, snapshotRef, symbolForSnapshot, toolbarContainer, chartType = 'candles', comparisonPoints, comparisonSymbol, drawingsLocked = false, onDrawingsLockChange,
    syncDrawings = false, onSyncDrawings, hasIndicators = false, indicatorsHidden = false, onHideIndicators, onRemoveIndicators,
}: Props) {
    const locale = useLocale();
    const t = useTranslations('StockChart.tools');
    const common = useTranslations('Common');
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
    const lastRenderedBars = useRef<typeof bars>(undefined);
    const loadOlderRef = useRef(onLoadOlder);
    useEffect(() => { loadOlderRef.current = onLoadOlder; }, [onLoadOlder]);
    const [hovered, setHovered] = useState<{ time: ChartTime; x: number; y: number; width: number; height: number }>();
    const [overlay, setOverlay] = useState<Overlay>(noOverlay);
    const [tool, setTool] = useState<Tool>(DrawingTool.Cursor);
    const [cursor, setCursor] = useState<Cursor>(DrawingTool.Cursor);
    const [vertices, setVertices] = useState<DrawingPoint[]>([]);
    const [sticker, setSticker] = useState('★');
    const [magnet, setMagnet] = useState<MagnetMode>('off');
    const [snapIndicators, setSnapIndicators] = useState(false);
    const [cursorMark, setCursorMark] = useState<{x:number;y:number}>();
    const [toolMessage, setToolMessage] = useState<string>();
    const favoriteDrawings = useDrawingFavorites();
    const [drawingImage, setDrawingImage] = useState<DrawingImage>();
    const [loadingDrawingImage, setLoadingDrawingImage] = useState(false);
    const imageRequest = useRef(0);
    const resetImage = useCallback(() => {
        imageRequest.current++;
        setDrawingImage(undefined);
        setLoadingDrawingImage(false);
    }, []);
    const freehand = tool === DrawingTool.Brush || tool === DrawingTool.Highlighter;
    const [anchor, setAnchor] = useState<DrawingPoint>();
    const [keepDrawing, setKeepDrawing] = useState(false);
    const [drawingsHidden, setDrawingsHidden] = useState(false);
    const selectionSequence=useRef(0);
    const [drawingSelection,setDrawingSelection]=useState<{drawing:ManualChartDrawing;interval:ChartInterval;symbol?:string;version:number}>();
    const selectedDrawingIndex=!drawingsHidden&&!drawingsLocked&&isCursor(tool)&&drawingSelection?.interval===interval&&drawingSelection.symbol===symbolForSnapshot?drawings.indexOf(drawingSelection.drawing):-1;
    const selectedDrawing=selectedDrawingIndex<0?undefined:drawings[selectedDrawingIndex];
    const chooseDrawing=useCallback((drawing:ManualChartDrawing|undefined)=>setDrawingSelection(drawing?{drawing,interval,symbol:symbolForSnapshot,version:++selectionSequence.current}:undefined),[interval,symbolForSnapshot]);
    useEffect(()=>{if(drawingSelection&&selectedDrawingIndex<0)setDrawingSelection(undefined);},[drawingSelection,selectedDrawingIndex]);
    const drawingTimes=useMemo(()=>bars.map(b=>b.time),[bars]);
    const [rangeWithoutVolume, setRangeWithoutVolume] = useState(false);
    const price = useMemo(() => new Intl.NumberFormat(locale, { maximumSignificantDigits: 8 }), [locale]);
    const fullVolumeNumber = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }), [locale]);
    const percentChange = useMemo(() => new Intl.NumberFormat(locale, {
        style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero',
    }), [locale]);
    const studySeries = useMemo(() => studySeriesFor(bars, studies, indicatorParameters, interval).filter(({ pane }) => volumeVisible || pane !== 'volume'), [bars, studies, indicatorParameters, interval, volumeVisible]);
    const indicatorNumber = useMemo(() => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), [locale]);
    const barPercent = useMemo(() => new Intl.NumberFormat(locale, {
        style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero',
    }), [locale]);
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
    const hasVolume = volumeVisible && bars.some((bar) => bar.volume !== undefined);
    const canProfile = bars.some((bar) => (bar.volume ?? 0) > 0);
    const selectedGroup = signalGroups.find(({ signals }) => signals.some(({ id }) => id === selectedId));
    const selected = selectedGroup?.signals.find(({ id }) => id === selectedId);
    const planZones = useMemo(() => selected ? displaySignalPlan(selected, locale, signalsText) : [], [selected, locale, signalsText]);
    const planActive = !!currency && selected?.currency === currency && planZones.length > 0;


    const stopDrawing = useCallback(() => {
        resetImage();
        setTool(cursor);
        setAnchor(undefined);
        setVertices([]);
        setRangeWithoutVolume(false);
        setToolMessage(undefined);
    }, [cursor, resetImage]);

    const addDrawing = useCallback((drawing: ManualChartDrawing) => {
        onDrawingsChange([...drawings, drawing]);
        if (keepDrawing) { setAnchor(undefined); setVertices([]); setRangeWithoutVolume(false); setToolMessage(undefined); }
        else stopDrawing();
    }, [drawings, keepDrawing, onDrawingsChange, stopDrawing]);

    const selectTool = useCallback((next: Tool) => {
        if (drawingsLocked && !isCursor(next) && next !== 'zoom') return;
        setDrawingSelection(undefined);
        resetImage();
        setAnchor(undefined);
        setVertices([]);
        setRangeWithoutVolume(false);
        setToolMessage(undefined);
        if (isCursor(next)) setCursor(next);
        setTool(next);
        if (!isCursor(next) && next !== 'zoom') setDrawingsHidden(false);
    }, [drawingsLocked, resetImage]);

    const loadDrawingImage = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        const request = ++imageRequest.current;
        setLoadingDrawingImage(true);
        setDrawingImage(undefined);
        setVertices([]);
        setToolMessage(undefined);
        try {
            const image = await prepareDrawingImage(file);
            if (request === imageRequest.current) setDrawingImage(image);
        } catch (error) {
            if (request === imageRequest.current) setToolMessage(error instanceof Error ? error.message : 'Could not read this image.');
        } finally {
            if (request === imageRequest.current) setLoadingDrawingImage(false);
        }
    };

    const saveNote = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const text = String(new FormData(event.currentTarget).get('note') ?? '').trim();
        if (!text || !anchor) return;
        if (tool === DrawingTool.Note) addDrawing({ type: DrawingTool.Note, point: anchor, text });
        else if (isExtendedTool(tool) && textTools.has(tool)) addDrawing({type:'extended',tool,points:[anchor],text,
            coordinates:tool === 'anchoredText' || tool === 'anchoredNote' ? 'screen' : undefined});
    };

    const editText = tool === DrawingTool.Note || (isExtendedTool(tool) && textTools.has(tool));
    const finishPath = useCallback(() => {
        if ((tool === 'path' || tool === 'polyline' || tool === 'ghostFeed') && vertices.length >= (tool === 'polyline' ? 3 : 2)) {
            addDrawing({type:'extended',tool,points:vertices});
        }
    }, [addDrawing, tool, vertices]);

    useEffect(() => {
        if (editText && anchor) noteInput.current?.focus({ preventScroll: true });
    }, [editText, anchor]);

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
            volume.current = api.addSeries(HistogramSeries, { priceFormat: VOLUME_PRICE_FORMAT, priceLineVisible: false }, VOLUME_PANE_INDEX);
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
        const historyChanged = lastRenderedBars.current !== undefined && lastRenderedBars.current !== bars;
        lastRenderedBars.current = bars;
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
            frame = requestAnimationFrame(() => {
                const settled = scale.getVisibleLogicalRange() ?? range;
                visibleStart.current = settled.from;
                // A single page may not cover a large drag or zoom-out. Continue from the
                // next exclusive cursor without requiring another gesture.
                if (historyChanged && previous && added !== undefined && settled.from < -1) {
                    loadOlderRef.current?.();
                }
            });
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
        const series=priceSeries.current;
        if (!series || !portfolioMarkers?.length) return;
        const layer=createSeriesMarkers(series,portfolioMarkers.map(m=>({
            time:toSeriesTime(m.time),position:m.side==='BUY'?'belowBar' as const:'aboveBar' as const,
            shape:'circle' as const,color:m.side==='BUY'?'#79dac8':'#ffbb83',
            text:'IBKR '+(m.side==='BUY'?'B ':'S ')+Number(m.qty.toFixed(4))+(m.count===1&&m.price!==null?' @'+m.price:''),
        })),{autoScale:false});
        return ()=>{try{layer.detach();}catch{/* chart may already have been removed */}};
    }, [portfolioMarkers,chartType,bars,hasVolume,locale,price,timeLabels]);

    useEffect(() => {
        const series=priceSeries.current;
        if (!series || portfolioCost===undefined || !Number.isFinite(portfolioCost) || portfolioCost<=0) return;
        const line=series.createPriceLine({price:portfolioCost,color:'#9eb9ff',lineWidth:1,lineStyle:LineStyle.Dashed,axisLabelVisible:true,title:'IBKR cost'});
        return ()=>{try{series.removePriceLine(line);}catch{/* disposed chart */}};
    },[portfolioCost,chartType,hasVolume,locale,price,timeLabels]);

    const locatedRequest=useRef(0);
    useEffect(()=>{
        if(!portfolioFocus||locatedRequest.current===portfolioFocus.request)return;
        const index=bars.findIndex(b=>b.time===portfolioFocus.date),scale=chart.current?.timeScale();
        if(index<0||!scale)return;
        const frame=requestAnimationFrame(()=>{locatedRequest.current=portfolioFocus.request;scale.setVisibleLogicalRange({from:Math.max(-1,index-32),to:Math.min(bars.length+2,index+32)});});
        return ()=>cancelAnimationFrame(frame);
    },[portfolioFocus,bars,chartType,hasVolume,locale,price,timeLabels]);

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
            if (range.from < previous - 0.01 && range.from <= historyPrefetchBars(range)) onLoadOlder();
        };
        scale.subscribeVisibleLogicalRangeChange(loadOnScroll);
        return () => {
            if (chart.current?.timeScale() === scale) scale.unsubscribeVisibleLogicalRangeChange(loadOnScroll);
        };
    }, [chartType, onLoadOlder, hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        const scale = chart.current?.timeScale();
        if (!scale || !historyComplete || !bars.length) return;
        let frame: number | undefined;
        let correcting = false;
        const clamp = () => {
            if (correcting || frame !== undefined) return;
            frame = requestAnimationFrame(() => {
                frame = undefined;
                const current = scale.getVisibleLogicalRange();
                if (!current) return;
                const next = exhaustedHistoryRange(current, bars.length);
                if (!next) return;
                correcting = true;
                scale.setVisibleLogicalRange(next);
                visibleStart.current = scale.getVisibleLogicalRange()?.from ?? next.from;
                correcting = false;
            });
        };
        // The last page can be empty: clamp immediately when exhaustion is confirmed,
        // then constrain further drags/zoom-outs even when there is no request callback.
        scale.subscribeVisibleLogicalRangeChange(clamp);
        clamp();
        return () => {
            if (frame !== undefined) cancelAnimationFrame(frame);
            if (chart.current?.timeScale() === scale) scale.unsubscribeVisibleLogicalRangeChange(clamp);
        };
    }, [chartType, historyComplete, bars.length, hasVolume, locale, price, timeLabels]);

    useEffect(() => {
        const api = chart.current;
        if (!api || !onOpenIntraday || !isCursor(tool) || !api.subscribeDblClick) return;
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
        const overlays = addStudies(api, bars, studySeries, hasVolume);
        return () => {
            if (chart.current === api) overlays.forEach((series) => api.removeSeries(series));
        };
    }, [chartType, bars, hasVolume, studySeries, locale, price, timeLabels]);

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
        if (!api || !series || !selectedGroup || !planActive) return;
        const primitive = createTradePlanPrimitive(api, series, selectedGroup.bar.time, planZones);
        series.attachPrimitive(primitive);
        return () => { if (chart.current === api) series.detachPrimitive(primitive); };
    }, [chartType, hasVolume, locale, price, timeLabels, selectedGroup, planActive, planZones]);

    useEffect(() => {
        const api = chart.current;
        const series = priceSeries.current;
        if (!api || !series || !patternDrawing) return;
        const primitive = createChartDrawingPrimitive(api, series, patternWithBands(patternDrawing.drawings),false,patternDrawing.label);
        series.attachPrimitive(primitive);
        return () => {
            if (chart.current === api) series.detachPrimitive(primitive);
        };
    }, [chartType, patternDrawing, bars, hasVolume, locale, price, timeLabels]);

    const aiRoomFor=useRef('');
    useEffect(()=>{
        const latest=aiSegments?.find(s=>s.end===null&&s.start>=bars.length-1);
        if(!latest||!(showAiLevels&&latest.levels.length||showAiSignals&&latest.signal))return;
        if(aiRoomFor.current===latest.version.id)return;
        const frame=requestAnimationFrame(()=>{
            const scale=chart.current?.timeScale(),range=scale?.getVisibleLogicalRange();
            if(!scale||!range||range.to<bars.length-3)return;
            aiRoomFor.current=latest.version.id;
            const space=Math.max(14,Math.ceil((range.to-range.from)*.30));
            if(range.to<bars.length+space)scale.setVisibleLogicalRange({from:range.from,to:bars.length+space});
        });
        return()=>cancelAnimationFrame(frame);
    },[aiSegments,bars.length,showAiLevels,showAiSignals,chartType]);
    useEffect(()=>{
        const api=chart.current,series=priceSeries.current;
        if(!api||!series||!aiSegments?.length)return;
        const primitives:import("lightweight-charts").ISeriesPrimitive[]=[];
        const patternFills:PatternFill[]=[];
        const rememberFills=(drawings:readonly ChartPattern['drawings'][number][])=>{
            for(const d of drawings)if(d.type==='price_zone'){
                const start=barIndices.get(d.startTime),end=barIndices.get(d.endTime);
                if(start!==undefined&&end!==undefined)patternFills.push({start:start-.5,end:end+.5,low:d.low,high:d.high});
            }
        };
        if(patternDrawing)rememberFills(patternWithBands(patternDrawing.drawings));
        const structures:StructureGroup[]=[];
        if(showAiPatterns)for(const seg of aiSegments){
            if(!seg.drawings.length)continue;
            const seen=new Set((patternDrawing?.drawings??[]).map(d=>JSON.stringify(d)));
            const groups=seg.patternGroups??[{id:'legacy',label:seg.version.result?.pattern?.label??'形态',color:undefined,drawings:seg.drawings,structure:null}];
            for(const group of groups){
                const drawings=group.drawings.filter(d=>!seen.has(JSON.stringify(d)));if(!drawings.length)continue;
                const label=(seg.version.mode==='historical'?'历史模拟 '+seg.version.asOf:'AI '+(seg.version.finishedAt??seg.version.createdAt).slice(0,10))+' · '+group.label;
                if(aiPatternDisplay!=='bounds'&&group.structure&&group.color&&drawings.length===group.drawings.length){
                    structures.push({key:seg.version.id+':'+seg.version.timeframe+':'+group.id,label,color:group.color,structure:group.structure});
                }else{
                    const shaded=patternWithBands(drawings);rememberFills(shaded);
                    const fallback=aiPatternDisplay!=='bounds'&&group.id!=='legacy'&&!group.structure?label+' · 原始边界':label;
                    primitives.push(createChartDrawingPrimitive(api,series,shaded,false,fallback,-1,group.color));
                }
            }
        }
        if(showAiLevels||showAiSignals)primitives.push(createAiOverlayPrimitive(api,series,aiSegments,!!showAiLevels,!!showAiSignals,aiOpacity,planActive?planZones:[],patternFills));
        const structurePrimitive=structures.length?createPatternStructurePrimitive(api,series,structures,{mode:aiPatternDisplay,nodes:aiPatternNodes,opacity:aiOpacity,focus:aiPatternFocus}):null;
        if(structurePrimitive)primitives.push(structurePrimitive);
        primitives.forEach(p=>series.attachPrimitive(p));
        const click=({point,paneIndex}:import('lightweight-charts').MouseEventParams)=>{if(!point||paneIndex!==0||!isCursor(tool)||selectedDrawingIndex>=0)return;const hit=structurePrimitive?.hitAt(point);if(hit)onAiPatternFocus?.(aiPatternFocus===hit.key?null:hit.key);};
        const hover=({point,paneIndex}:import('lightweight-charts').MouseEventParams)=>structurePrimitive?.hover(isCursor(tool)&&paneIndex===0?point:undefined);
        if(structurePrimitive){api.subscribeClick(click);api.subscribeCrosshairMove(hover);}
        return ()=>{if(chart.current===api){if(structurePrimitive){api.unsubscribeClick(click);api.unsubscribeCrosshairMove(hover);}primitives.forEach(p=>series.detachPrimitive(p));}};
    },[chartType,hasVolume,locale,price,timeLabels,aiSegments,showAiPatterns,showAiLevels,showAiSignals,aiOpacity,patternDrawing,planActive,planZones,barIndices,aiPatternDisplay,aiPatternNodes,aiPatternFocus,onAiPatternFocus,tool,selectedDrawingIndex]);

    useEffect(() => {
        const api = chart.current;
        if (!api) return;
        const altCursor = tool === 'dot' || tool === 'demo' || tool === 'magic';
        const showLines = !isCursor(tool) || tool === DrawingTool.Cursor;
        api.applyOptions({crosshair:{
            mode:CrosshairMode.Normal,
            vertLine:{visible:showLines,labelVisible:showLines},
            horzLine:{visible:showLines,labelVisible:showLines},
        }});
        if (!altCursor) return;
        const move = ({point,paneIndex}: MouseEventParams) => setCursorMark(point && paneIndex === 0 ? point : undefined);
        api.subscribeCrosshairMove(move);
        return () => api.unsubscribeCrosshairMove(move);
    }, [chartType, timeLabels, tool]);

    useEffect(() => {
        const api = chart.current;
        const series = priceSeries.current;
        const surface = host.current;
        if (!api || !series || !surface) return;
        if (isCursor(tool) && (drawingsHidden || !drawings.length)) return;

        const visibleDrawings = drawingsHidden ? [] : drawings.map(drawing => {
            if (drawing.type === 'computed' && drawing.tool === 'anchoredVwap') {
                const i = barIndices.get(drawing.point.time);
                if (i !== undefined) return {...drawing,paths:[anchoredVwapPath(bars.slice(i))]};
            }
            if (drawing.type === DrawingTool.VolumeProfile && drawing.anchored) {
                const i = barIndices.get(drawing.startTime);
                const profile = i === undefined ? undefined : calculateVolumeProfile(bars.slice(i));
                const endTime = bars.at(-1)?.time;
                if (profile && endTime !== undefined) return {...drawing,endTime,profile};
            }
            return drawing;
        });
        const hasAnchoredNotes = visibleDrawings.some(d => d.type === 'extended' && d.tool === 'anchoredNote');
        const primitive = createChartDrawingPrimitive(api, series, visibleDrawings, true,undefined,selectedDrawingIndex);
        series.attachPrimitive(primitive);
        primitive.setPreview({ anchor: vertices.at(-1) ?? anchor });
        const scale = api.timeScale();
        const rangeTool = tool === 'zoom' || tool === DrawingTool.Measure;
        let dragStart: DrawingPoint | undefined;
        let down: PointerEvent | undefined;
        let blankDown: {pointer:number;x:number;y:number}|undefined;
        let dragging: { index:number; start:{x:number;y:number}; pointer:number; handle?:PositionHandle; next?:ManualChartDrawing } | undefined;
        let stroke: { points: DrawingPoint[]; lastX: number; lastY: number } | undefined;
        const scrollOptions = api.options().handleScroll;
        const originalScroll = typeof scrollOptions === 'object' ? { ...scrollOptions } : scrollOptions;
        if (freehand) api.applyOptions({ handleScroll: { pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false } });
        const pane = () => ({width:scale.width(),height:api.panes()[0].getHeight()});

        const pointAt = (x: number, y: number, accept?: (price:number)=>boolean): DrawingPoint | undefined => {
            const {width,height} = pane();
            if (x < 0 || x >= width || y < 0 || y >= height) return;
            const logical = scale.coordinateToLogical(x);
            const nearest = logical === null ? undefined : bars[Math.max(0,Math.min(Math.round(logical),bars.length-1))]?.time;
            const barTime = fromSeriesTime(scale.coordinateToTime(x) ?? undefined) ?? nearest;
            if (barTime === undefined) return;
            if (tool === 'anchoredText' || tool === 'anchoredNote') return {time:barTime,price:y/height,barOffset:x/width};
            const value = series.coordinateToPrice(y);
            if (value === null || !Number.isFinite(value)) return;
            const index = barIndices.get(barTime);
            const center = scale.timeToCoordinate(toSeriesTime(barTime));
            const spacing = chartBarSpacing(scale);
            if (!freehand && magnet !== 'off' && index !== undefined && center !== null && Math.abs(center-x) < spacing*.52) {
                const {open,high,low,close} = bars[index];
                const values = [open,high,low,close];
                if (snapIndicators) studySeries.forEach(({ data, pane }) => {
                    const level = data[index - (bars.length - data.length)];
                    if (!pane && level !== undefined && Number.isFinite(level)) values.push(level);
                });
                const target=magneticPrice({mode:magnet,y,levels:values,priceToY:level=>series.priceToCoordinate(level),accept});
                if (target !== undefined) return {time:barTime,price:target};
            }
            if (accept && !accept(value)) return;
            const barOffset = center===null || spacing<=0 ? 0 : (x-center)/spacing;
            return {time:barTime,price:value,barOffset};
        };

        const position = (e:PointerEvent) => {
            const bounds = surface.getBoundingClientRect();
            return {x:e.clientX-bounds.left,y:e.clientY-bounds.top};
        };
        const pointerPoint = (event: PointerEvent) => { const p = position(event); return pointAt(p.x,p.y); };

        const stats = (a:DrawingPoint,b:DrawingPoint) => {
            const i = barIndices.get(a.time), j = barIndices.get(b.time);
            const n = i === undefined || j === undefined ? 0 : Math.abs(j-i);
            const delta = b.price-a.price;
            const percent = a.price ? percentChange.format(delta/Math.abs(a.price)) : '—';
            const change = `${delta > 0 ? '+' : ''}${price.format(delta)}`;
            const ms = (v:ChartTime) => typeof v === 'number' ? v*1000 : Date.parse(v);
            const mins = Math.floor(Math.abs(ms(b.time)-ms(a.time))/60000);
            const elapsed = mins >= 1440 ? `${Math.floor(mins/1440)}d ${Math.floor(mins%1440/60)}h` : `${Math.floor(mins/60)}h ${mins%60}m`;
            return {price:`${change} (${percent})`,date:`${n} bars · ${elapsed}`,combined:t('measurement',{change,percent,count:n})+` · ${elapsed}`};
        };
        const createPosition = (point:DrawingPoint) => {
            if (!isPositionTool(tool)) return;
            const {width,height}=pane();
            const spacing=chartBarSpacing(scale);
            const timeX=scale.timeToCoordinate(toSeriesTime(point.time));
            const entryY=series.priceToCoordinate(point.price);
            if (timeX===null || entryY===null || !Number.isFinite(spacing) || spacing<=0) return;
            const entryX=timeX+(point.barOffset ?? 0)*spacing;
            const span=Math.max(54,Math.min(144,spacing*12));
            const roomRight=width-entryX-5;
            const offset=(roomRight>=span || roomRight>=entryX ? Math.min(span,roomRight) : -Math.min(span,entryX-5))/spacing;
            const above=series.coordinateToPrice(Math.max(1,entryY-42));
            const below=series.coordinateToPrice(Math.min(height-1,entryY+42));
            const profitPrice=(tool==='longPosition' ? above : below) ?? point.price;
            const lossPrice=(tool==='longPosition' ? below : above) ?? point.price;
            const visibleRisk=Math.min(Math.abs(profitPrice-point.price)/2,Math.abs(lossPrice-point.price));
            const risk=visibleRisk>point.price*.0001 ? visibleRisk : point.price*.01;
            return defaultPosition(tool,point,offset,risk);
        };

        const draft = (point:DrawingPoint): ManualChartDrawing | undefined => {
            if (isPositionTool(tool)) return createPosition(point);
            if (isExtendedTool(tool)) {
                if (tool === 'image') {
                    const origin = vertices[0];
                    return drawingImage && origin && (origin.time !== point.time || origin.barOffset !== point.barOffset) && origin.price !== point.price
                        ? {type:'extended',tool,points:[origin,point],image:drawingImage} : undefined;
                }
                if (textTools.has(tool) || tool === 'anchoredVwap' || tool === 'regression' || tool === 'sticker') return;
                const a = vertices[0];
                const text = a && tool === 'priceRange' ? stats(a,point).price
                    : a && tool === 'dateRange' ? stats(a,point).date
                    : a && tool === 'datePriceRange' ? stats(a,point).combined : undefined;
                return {type:'extended',tool,points:[...vertices,point],text};
            }
            const origin = anchor ?? dragStart;
            if (tool === 'zoom' && origin) return {type:'extended',tool:'priceRange',points:[origin,point]};
            if (tool !== DrawingTool.Measure) return drawingFromPoints(tool,point,anchor);
            if (origin) return {type:DrawingTool.Measure,start:origin,end:point,label:stats(origin,point).combined};
        };
        const move = ({ point, paneIndex }: MouseEventParams) => {
            const next = point && paneIndex === 0 ? pointAt(point.x,point.y) : undefined;
            primitive.setPreview({anchor:vertices.at(-1) ?? anchor,drawing:next && draft(next),snap:next?.barOffset === undefined && magnet!=='off' ? next : undefined});
        };
        const translateDrawing = (drawing:ManualChartDrawing, dx:number, dy:number): ManualChartDrawing | undefined => {
            const shiftPrice = (v:number) => {
                const y = series.priceToCoordinate(v);
                const out = y === null ? null : series.coordinateToPrice(y+dy);
                return out !== null && Number.isFinite(out) && (!logarithmicPriceScale || out>0) ? out : v;
            };
            const shiftTime = (time:ChartTime, amount:number) => {
                const i=barIndices.get(time);
                return i === undefined ? time : bars[Math.min(bars.length-1,Math.max(0,i+amount))]?.time ?? time;
            };
            const spacing=chartBarSpacing(scale), shift=dx/spacing;
            const movePoint = (p:DrawingPoint):DrawingPoint => {
                const t=barIndices.get(p.time);
                if (t === undefined) return p;
                const target=t+(p.barOffset ?? 0)+shift;
                const index=Math.min(bars.length-1,Math.max(0,Math.round(target)));
                return {time:bars[index].time,price:shiftPrice(p.price),barOffset:target-index};
            };
            if (drawing.type === 'extended') return {...drawing,points:drawing.points.map(p => drawing.coordinates === 'screen'
                ? {...p,barOffset:(p.barOffset ?? 0)+dx/pane().width,price:p.price+dy/pane().height}
                : movePoint(p))};
            if (drawing.type === 'computed') {
                const point=movePoint(drawing.point);
                if (drawing.tool === 'anchoredVwap') {
                    const i=barIndices.get(point.time);
                    if (i === undefined) return;
                    const path=anchoredVwapPath(bars.slice(i));
                    return path.length > 1 ? {...drawing,point,paths:[path]} : undefined;
                }
                if (drawing.tool === 'regression') {
                    const start=drawing.paths[0]?.[0], end=drawing.paths[0]?.at(-1);
                    const i=start && barIndices.get(shiftTime(start.time,Math.round(shift)));
                    const j=end && barIndices.get(shiftTime(end.time,Math.round(shift)));
                    return i !== undefined && j !== undefined && i < j ? {...drawing,point,paths:regressionPaths(bars.slice(i,j+1))} : undefined;
                }
                return {...drawing,point,paths:drawing.paths.map(path => path.map(movePoint))};
            }
            if (drawing.type === DrawingTool.Brush || drawing.type === DrawingTool.Highlighter) return {...drawing,points:drawing.points.map(movePoint)};
            if (drawing.type === DrawingTool.Note) return {...drawing,point:movePoint(drawing.point)};
            if (drawing.type === 'horizontal_line') return {...drawing,price:shiftPrice(drawing.price)};
            if (drawing.type === DrawingTool.VerticalLine) return {...drawing,time:shiftTime(drawing.time,Math.round(shift))};
            if (drawing.type === 'price_zone' || drawing.type === DrawingTool.VolumeProfile) {
                const startTime=shiftTime(drawing.startTime,Math.round(shift));
                const endTime=drawing.type === DrawingTool.VolumeProfile && drawing.anchored ? bars.at(-1)!.time : shiftTime(drawing.endTime,Math.round(shift));
                if (drawing.type === 'price_zone') return {...drawing,startTime,endTime,low:shiftPrice(drawing.low),high:shiftPrice(drawing.high)};
                const i=barIndices.get(startTime), j=barIndices.get(endTime);
                const profile=i === undefined || j === undefined ? undefined : calculateVolumeProfile(bars.slice(i,j+1));
                return profile && {...drawing,startTime,endTime,profile};
            }
            if (drawing.type === DrawingTool.Measure) {
                const start=movePoint(drawing.start),end=movePoint(drawing.end);
                return {...drawing,start,end,label:stats(start,end).combined};
            }
            return {...drawing,start:movePoint(drawing.start),end:movePoint(drawing.end)};
        };
        const start = (event:PointerEvent) => {
            if (!event.isPrimary || event.button !== 0) return;
            if (isCursor(tool)) {
                const start=position(event);
                if (start.x < 0 || start.x >= pane().width || start.y < 0 || start.y >= pane().height) return;
                const handle=drawingsLocked ? undefined : primitive.positionHandleAt(start);
                const index=handle?.index ?? primitive.drawingIndexAt(start,pane());
                if (index < 0) { blankDown={pointer:event.pointerId,x:event.clientX,y:event.clientY}; if (hasAnchoredNotes) primitive.targetNote(start,pane(),true); return; }
                if (drawingsLocked) { chooseDrawing(undefined); if (hasAnchoredNotes) primitive.targetNote(start,pane(),true); return; }
                dragging={index,start,pointer:event.pointerId,handle:handle?.handle};
                surface.setPointerCapture?.(event.pointerId);
                surface.focus({preventScroll:true});
                event.stopPropagation();
                return;
            }
            if (freehand) {
                const point = pointerPoint(event);
                if (!point) return;
                stroke = { points:[point], lastX:event.clientX,lastY:event.clientY };
                surface.setPointerCapture(event.pointerId);
            }
            if (rangeTool && !anchor) {
                dragStart=pointerPoint(event);
                if (dragStart) {
                    surface.setPointerCapture(event.pointerId);
                    event.stopPropagation();
                }
            }
            down = event;
        };
        const trace = (event: PointerEvent) => {
            if (dragging?.pointer === event.pointerId) {
                const {x,y}=position(event);
                const dx=x-dragging.start.x, dy=y-dragging.start.y;
                const drawing=visibleDrawings[dragging.index];
                const handle=dragging.handle;
                if (handle!==undefined && isPositionDrawing(drawing)) {
                    if (Math.abs(dy)>2) {
                        const next=pointAt(x,y,value=>value>0 && canAdjustPosition(drawing,handle,value));
                        if (next) dragging.next=adjustPosition(drawing,handle,next.price);
                        primitive.setPreview(dragging.next ? {drawing:dragging.next,replace:dragging.index,
                            snap:next && next.barOffset===undefined && magnet!=='off' ? next : undefined} : {});
                    }
                    event.stopPropagation();
                    return;
                }
                if (Math.hypot(dx,dy)>3) dragging.next=translateDrawing(drawing,dx,dy);
                else dragging.next=undefined;
                primitive.setPreview(dragging.next ? {drawing:dragging.next,replace:dragging.index} : {});
                event.stopPropagation();
                return;
            }
            if (hasAnchoredNotes && isCursor(tool) && event.pointerType === 'mouse') {
                primitive.targetNote(position(event),pane());
            }
            if (rangeTool && dragStart && down?.pointerId === event.pointerId) {
                const next=pointerPoint(event);
                if (next) primitive.setPreview({drawing:draft(next)});
                event.stopPropagation();
                return;
            }
            if (!stroke || down?.pointerId !== event.pointerId || Math.hypot(event.clientX-stroke.lastX,event.clientY-stroke.lastY)<2) return;
            const point = pointerPoint(event);
            if (!point) return;
            stroke.points.push(point);
            stroke.lastX=event.clientX;
            stroke.lastY=event.clientY;
            primitive.setPreview({drawing:{type:tool === DrawingTool.Highlighter ? DrawingTool.Highlighter : DrawingTool.Brush,points:stroke.points}});
        };
        const cancelPointer = () => {
            down=undefined;
            stroke=undefined;
            dragging=undefined;
            blankDown=undefined;
            dragStart=undefined;
            primitive.setPreview({anchor:vertices.at(-1) ?? anchor});
        };
        const zoom = (origin:DrawingPoint, end:DrawingPoint) => {
            if (origin.time === end.time) return;
            const [from,to]=[origin.time,end.time].sort((a,b) => a < b ? -1 : a > b ? 1 : 0);
            scale.setVisibleRange({from:toSeriesTime(from),to:toSeriesTime(to)});
            if (!logarithmicPriceScale && Math.abs(end.price-origin.price) > .001) {
                api.priceScale('right',0).setVisibleRange({from:Math.min(origin.price,end.price),to:Math.max(origin.price,end.price)});
            }
            stopDrawing();
        };
        const place = (event:PointerEvent) => {
            if (dragging?.pointer === event.pointerId) {
                trace(event);
                const {index,next}=dragging;
                cancelPointer();
                if (next) {onDrawingsChange(drawings.map((drawing,i) => i === index ? next : drawing));chooseDrawing(next);}
                else {chooseDrawing(drawings[index]);if (hasAnchoredNotes) primitive.targetNote(position(event),pane(),true);}
                event.stopPropagation();
                return;
            }
            if(blankDown?.pointer===event.pointerId){
                if(Math.hypot(event.clientX-blankDown.x,event.clientY-blankDown.y)<=6)chooseDrawing(undefined);
                blankDown=undefined;
                return;
            }
            if (!down || down.pointerId !== event.pointerId) return;
            if (freehand) {
                trace(event);
                const points=stroke?.points;
                cancelPointer();
                if (points && points.length > 1) addDrawing({type:tool === DrawingTool.Highlighter ? DrawingTool.Highlighter : DrawingTool.Brush,points});
                return;
            }
            const distance=Math.hypot(event.clientX-down.clientX,event.clientY-down.clientY);
            down=undefined;
            const origin=dragStart;
            dragStart=undefined;
            const point=pointerPoint(event);
            if (distance>6) {
                if (origin && point && tool === 'zoom') zoom(origin,point);
                else if (origin && point && tool === DrawingTool.Measure) {
                    addDrawing({type:DrawingTool.Measure,start:origin,end:point,label:stats(origin,point).combined});
                }
                primitive.setPreview({anchor});
                return;
            }
            if (!point) return;
            if (tool === 'eraser') {
                const i = primitive.drawingIndexAt(position(event),pane());
                if (i >= 0) {onDrawingsChange(drawings.filter((_,j) => j !== i));chooseDrawing(undefined);}
                return;
            }
            if (tool === 'zoom') {
                if (!anchor) setAnchor(point);
                else zoom(anchor,point);
                return;
            }
            setRangeWithoutVolume(false);
            setToolMessage(undefined);
            if (editText) { if (!anchor) setAnchor(point); return; }
            if (tool === 'image' && !drawingImage) return;
            if (tool === 'sticker') { addDrawing({type:'extended',tool,points:[point],text:sticker}); return; }
            if (tool === 'barsPattern') {
                if (vertices.length<2) { setVertices([...vertices,point]); return; }
                const a=barIndices.get(vertices[0].time), b=barIndices.get(vertices[1].time);
                if (a === undefined || b === undefined) return;
                const selectedBars=bars.slice(Math.min(a,b),Math.max(a,b)+1);
                const shift=point.price-selectedBars[0].close;
                const paths=selectedBars.flatMap((bar,i) => {
                    const at = (value:number,dx=0) => ({...point,price:value+shift,barOffset:(point.barOffset ?? 0)+i+dx});
                    return [[at(bar.high),at(bar.low)],[at(bar.open,-.3),at(bar.open)],[at(bar.close),at(bar.close,.3)]];
                });
                addDrawing({type:'computed',tool,paths,point});
                return;
            }
            if ((tool === DrawingTool.VolumeProfile && anchor) || tool === 'anchoredProfile' || tool === 'anchoredVwap') {
                const current = barIndices.get(point.time);
                const initial = anchor && barIndices.get(anchor.time);
                if (current === undefined) return;
                const first = tool === DrawingTool.VolumeProfile && initial !== undefined ? Math.min(initial,current) : current;
                const last = tool === DrawingTool.VolumeProfile && initial !== undefined ? Math.max(initial,current) : bars.length-1;
                const selectedBars = bars.slice(first,last+1);
                if (tool === 'anchoredVwap') {
                    const path = anchoredVwapPath(selectedBars);
                    if (path.length > 1) addDrawing({type:'computed',tool,paths:[path],point});
                    else setToolMessage('Select a point with at least two bars of volume data to its right.');
                    return;
                }
                const profile = calculateVolumeProfile(selectedBars);
                if (profile) addDrawing({type:DrawingTool.VolumeProfile,profile,label:t('estimatedProfile'),
                    startTime:bars[first].time,endTime:bars[last].time,anchored:tool === 'anchoredProfile'});
                else { setAnchor(undefined); setRangeWithoutVolume(true); }
                return;
            }
            if (isExtendedTool(tool)) {
                const a = vertices[0];
                if (a && tool === 'regression') {
                    const i = barIndices.get(a.time), j = barIndices.get(point.time);
                    if (i === undefined || j === undefined || i === j) { setToolMessage('Select a different bar.'); return; }
                    addDrawing({type:'computed',tool,point:a,paths:regressionPaths(bars.slice(Math.min(i,j),Math.max(i,j)+1))});
                    return;
                }
                if (isPositionTool(tool)) {
                    const drawing=createPosition(point);
                    if (drawing) addDrawing(drawing);
                    else setToolMessage('Select a visible entry price above zero.');
                    return;
                }
                if (vertices.length+1 >= extendedTools[tool]) {
                    const drawing = draft(point);
                    if (drawing) addDrawing(drawing);
                } else if (vertices.length < 200) setVertices([...vertices,point]);
                return;
            }
            const drawing = draft(point);
            if (drawing) addDrawing(drawing);
            else if (!anchor) setAnchor(point);
        };
        const cancel = (event: KeyboardEvent) => {
            if (event.key === 'Escape') stopDrawing();
            else if (event.key === 'Enter' && (tool === 'path' || tool === 'polyline' || tool === 'ghostFeed') && event.target === surface) finishPath();
        };
        const leave = () => primitive.targetNote(undefined,pane());
        surface.addEventListener('pointerleave', leave);
        surface.addEventListener('pointerdown', start, true);
        surface.addEventListener('pointerup', place, true);
        surface.addEventListener('pointercancel', cancelPointer, true);
        if (freehand || isCursor(tool) || rangeTool) surface.addEventListener('pointermove', trace, true);
        if (!freehand && !isCursor(tool)) api.subscribeCrosshairMove(move);
        if (!isCursor(tool)) window.addEventListener('keydown', cancel);
        return () => {
            surface.removeEventListener('pointerleave', leave);
            surface.removeEventListener('pointerdown', start, true);
            surface.removeEventListener('pointerup', place, true);
            surface.removeEventListener('pointercancel', cancelPointer, true);
            surface.removeEventListener('pointermove', trace, true);
            window.removeEventListener('keydown', cancel);
            if (chart.current !== api) return;
            series.detachPrimitive(primitive);
            if (freehand) api.applyOptions({handleScroll:originalScroll});
            else if (!isCursor(tool)) api.unsubscribeCrosshairMove(move);
        };
    }, [chartType, addDrawing, anchor, barIndices, bars, drawingImage, drawings, drawingsHidden, drawingsLocked, editText, finishPath, freehand, interval, logarithmicPriceScale, magnet,
        onDrawingsChange, percentChange, price, snapIndicators, sticker, stopDrawing, studySeries, t, timeLabels, tool, vertices,selectedDrawingIndex,chooseDrawing]);

    useEffect(() => {
        const api = chart.current;
        const series = priceSeries.current;
        if (!api || !series || (!signalGroups.length && !eventGroups.length && !earningsGroups?.length && !corporateActionGroups?.length)) {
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
            const earnings = (earningsGroups ?? []).flatMap(group => {
                const x = scale.timeToCoordinate(group.time);
                return x !== null && x >= 0 && x <= width ? [{ group, x: Math.round(x) }] : [];
            });
            const corporateActions = (corporateActionGroups ?? []).flatMap(group => {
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
            setOverlay((previous) => {
                const sameMarkers = previous.markers.length === markers.length && previous.markers.every(
                    (marker, i) => marker.group === markers[i].group && marker.x === markers[i].x
                        && marker.y === markers[i].y && marker.candleY === markers[i].candleY,
                );
                const sameEvents = previous.events.length === events.length && previous.events.every(
                    (event, i) => event.group === events[i].group && event.x === events[i].x,
                );
                const sameEarnings = previous.earnings.length === earnings.length && previous.earnings.every(
                    (event, i) => event.group === earnings[i].group && event.x === earnings[i].x,
                );
                const sameCorporateActions = previous.corporateActions.length === corporateActions.length && previous.corporateActions.every(
                    (event, i) => event.group === corporateActions[i].group && event.x === corporateActions[i].x,
                );
                return previous.width === width && previous.height === height && previous.selectedId === selected?.id
                    && previous.selectedX === selectedX && sameMarkers && sameEvents && sameEarnings && sameCorporateActions
                    ? previous
                    : { width, height, markers, events, earnings, corporateActions, selectedX, selectedId: selected?.id };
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
    }, [chartType, bars, hasVolume, locale, price, timeLabels, signalGroups, selectedGroup, selected, eventGroups, earningsGroups, corporateActionGroups]);

    const hoveredIndex = hovered ? barIndices.get(hovered.time) : undefined;
    const activeIndex = hoveredIndex ?? bars.length - 1;
    const active = bars[activeIndex];
    const previousClose = activeIndex > 0 ? bars[activeIndex - 1].close : undefined;
    // Compare like periods: the previous trading day on 1D, previous week on 1W, etc.
    const returnFromPrevious = active && previousClose !== undefined && previousClose > 0
        ? (active.close - previousClose) / previousClose : undefined;
    const barReturn = returnFromPrevious !== undefined && Number.isFinite(returnFromPrevious) ? returnFromPrevious : undefined;
    const tooltipColumns = studySeries.length > 8 && (hovered?.width ?? 0) >= 340 ? 2 : 1;
    const tooltipWidth = tooltipColumns === 2 ? 316 : 156;
    const tooltipHeight = 32 + Math.ceil(studySeries.length / tooltipColumns) * 20;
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

    const editingNote = editText && !!anchor;
    const lastDrawing = drawings.at(-1);
    const measurement = !drawingsHidden && lastDrawing?.type === DrawingTool.Measure ? lastDrawing.label : undefined;
    let instruction;
    if (rangeWithoutVolume) instruction = t('noVolumeInRange');
    else if (toolMessage) instruction = toolMessage;
    else if (tool === 'eraser') instruction = 'Click a drawing to erase it.';
    else if (tool === 'zoom') instruction = anchor ? 'Click the other end of the range.' : 'Drag to zoom, or click the start of the range.';
    else if (tool === DrawingTool.Measure && !anchor) instruction = 'Drag to measure, or select the first point.';
    else if (tool === DrawingTool.HorizontalLine || tool === DrawingTool.VerticalLine) instruction = t('placeLine');
    else if (freehand) instruction = t('drawStroke');
    else if (editText && !anchor) instruction = t('placeNote');
    else if (tool === DrawingTool.VolumeProfile) instruction = t(anchor ? 'profileEnd' : 'profileStart');
    else if (tool === 'image') instruction = drawingImage
        ? vertices.length ? 'Select the opposite corner.' : 'Select the first corner for the image.' : undefined;
    else if (tool === 'barsPattern') instruction = ['Select the first bar to copy.','Select the last bar to copy.','Select where to place the copy.'][vertices.length];
    else if (tool === 'path' || tool === 'polyline' || tool === 'ghostFeed') instruction = 'Click to add points, then choose Done.';
    else if (isExtendedTool(tool) && !editingNote) {
        instruction = isPositionTool(tool)
            ? `${toolName(tool)}: click to place, then drag the price handles to adjust.`
            : `${toolName(tool)}: select point ${vertices.length+1} of ${extendedTools[tool]}.`;
    } else if (!isCursor(tool) && !editingNote) instruction = t(anchor ? 'placeSecondPoint' : 'placeFirstPoint');
    const showSelected = selected && overlay.selectedId === selected.id;
    const activePaneCount = new Set(studySeries
        .filter(({ pane, data }) => pane && pane !== 'volume' && data.some(Number.isFinite))
        .map(({ pane }) => pane)).size;
    const chartHeight = 560 + Math.max(0,activePaneCount-3)*72 + (earningsGroups?.length ? 26 : 0) + (corporateActionGroups?.length ? 26 : 0);
    return (
        <div className="flex min-h-0 flex-col group-[:fullscreen]:flex-1">
            <div className="flex min-h-0 flex-col group-[:fullscreen]:flex-1" style={{height:chartHeight}}>
                <div className="flex min-h-0 flex-1 flex-col sm:flex-row" dir="ltr">
                    <ChartDrawingToolbar tool={tool} onTool={selectTool} sticker={sticker}
                        favorites={favoriteDrawings.favorites} onFavorite={favoriteDrawings.toggle} onToggleFavorites={favoriteDrawings.toggleVisible}
                        onSticker={value => { setSticker(value); selectTool('sticker'); }}
                        locked={drawingsLocked} onLock={() => { chooseDrawing(undefined);onDrawingsLockChange?.(!drawingsLocked); stopDrawing(); }}
                        hidden={drawingsHidden} onHide={() => { chooseDrawing(undefined);setDrawingsHidden(!drawingsHidden); stopDrawing(); }}
                        hasDrawings={!!drawings.length} sync={syncDrawings} onSync={onSyncDrawings}
                        hasIndicators={hasIndicators} indicatorsHidden={indicatorsHidden}
                        onHideIndicators={onHideIndicators} onRemoveIndicators={onRemoveIndicators}
                        onClear={() => { chooseDrawing(undefined);if (!drawingsLocked) onDrawingsChange([]); setDrawingsHidden(false); stopDrawing(); }}
                        magnet={magnet} onMagnet={setMagnet} snapIndicators={snapIndicators} onSnapIndicators={setSnapIndicators}
                        stay={keepDrawing} onStay={() => setKeepDrawing(enabled => !enabled)}
                        canVolume={canProfile} onFit={() => { chart.current?.priceScale('right',0).setAutoScale(true); chart.current?.timeScale().fitContent(); }} container={toolbarContainer} />
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                        <DrawingFavoritesBar favorites={favoriteDrawings.favorites} tool={tool} onTool={selectTool}
                            locked={drawingsLocked} canVolume={canProfile} />
                        {planActive && selected && <div data-trade-plan-header className="flex flex-wrap items-center gap-2 border-b border-line/50 px-3 py-1.5 text-xs">
                            <strong>{signalsText('planTitle')} · {selected.barTime}</strong>
                            <span className="rounded border px-1.5 py-0.5" style={{color: SIGNAL_STYLES[selected.direction].color, borderColor: SIGNAL_STYLES[selected.direction].border}}>{signalsText(selected.direction)}</span>
                            <span className="text-faint">{signalsText('historicalPlan')}</span>
                        </div>}
                        {active && <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-xs text-faint">
                            <time dateTime={typeof active.time === 'string' ? active.time : activeDate?.toISOString()}>{dateLabel}</time>
                            <span>O {price.format(active.open)}</span><span>H {price.format(active.high)}</span>
                            <span>L {price.format(active.low)}</span><span>C {price.format(active.close)}</span>
                            <span className="num whitespace-nowrap" title={t('barChange')}
                                style={{ color: barReturn === undefined || barReturn === 0 ? undefined : barReturn > 0 ? UP : DOWN }}>
                                <span className="sr-only">{t('barChange')}: </span>
                                {barReturn === undefined ? '—' : <bdi>{barPercent.format(barReturn)}</bdi>}
                            </span>
                            <span className="num whitespace-nowrap" title={active.volume === undefined ? t('barVolume') : `${t('barVolume')}: ${fullVolumeNumber.format(active.volume)}`}>
                                {t('barVolume')} {active.volume === undefined ? '—' : <bdi>{formatCompactVolume(active.volume)}</bdi>}
                            </span>
                        </div>}
                        <div className="relative min-h-0 flex-1">
                            <div ref={host} data-stock-candles data-ai-version-count={aiSegments?.length??0} data-ai-levels-active={showAiLevels?"true":"false"} data-ai-pattern-display={aiPatternDisplay} data-ai-pattern-nodes={aiPatternNodes?"true":"false"} data-ai-structure-count={showAiPatterns&&aiPatternDisplay!=='bounds'?(aiSegments??[]).flatMap(s=>s.patternGroups??[]).filter(g=>!!g.structure).length:0} data-ai-pattern-focus={aiPatternFocus??''} data-chart-pattern-active={patternDrawing?.id} data-trade-plan-active={planActive ? selectedId : undefined}
                                tabIndex={0} aria-label="Chart canvas"
                                onKeyDown={event => {
                                    if(event.key==='Escape'){chooseDrawing(undefined);return;}
                                    if(selectedDrawing&&(event.key==='Delete'||event.key==='Backspace')&&!event.altKey&&!event.ctrlKey&&!event.metaKey){event.preventDefault();onDrawingsChange(drawings.filter((_,i)=>i!==selectedDrawingIndex));chooseDrawing(undefined);return;}
                                    if (!event.altKey || event.ctrlKey || event.metaKey) return;
                                    const shortcuts: Record<string,Tool> = {t:DrawingTool.TrendLine,h:DrawingTool.HorizontalLine,v:DrawingTool.VerticalLine};
                                    const next = shortcuts[event.key.toLowerCase()];
                                    if (next) { event.preventDefault(); selectTool(next); }
                                }}
                                className={`absolute inset-0 z-0${freehand ? ' touch-none' : ''}${tool === 'zoom' ? ' cursor-zoom-in' : tool === 'arrowCursor' ? ' cursor-default' : ' cursor-crosshair'}`} />
                            {selectedDrawing&&<ChartDrawingEditor key={drawingSelection?.version} drawing={selectedDrawing} times={drawingTimes} logarithmic={logarithmicPriceScale}
                                onSave={next=>{onDrawingsChange(drawings.map((d,i)=>i===selectedDrawingIndex?next:d));chooseDrawing(next);}}
                                onDelete={()=>{onDrawingsChange(drawings.filter((_,i)=>i!==selectedDrawingIndex));chooseDrawing(undefined);}}
                                onClose={()=>chooseDrawing(undefined)}/>}
                            {cursorMark && (tool === 'dot' || tool === 'demo' || tool === 'magic') && (
                                <span aria-hidden className={`pointer-events-none absolute z-[2] -translate-1/2 ${tool === 'dot' ? 'size-2 rounded-full bg-white' : tool === 'demo' ? 'size-7 rounded-full border-2 border-sky-400 bg-sky-400/20' : 'text-sky-300'}`}
                                    style={{left:cursorMark.x,top:cursorMark.y}}>{tool === 'magic' ? '✦' : ''}</span>
                            )}
                            {hovered && hoveredIndex !== undefined && isCursor(tool) && !!studySeries.length && (
                                <div role="tooltip" className="pointer-events-none absolute z-[2] max-h-[calc(100%-8px)] max-w-[calc(100%-8px)] overflow-hidden rounded-md border border-line bg-card/95 px-2 py-1.5 text-xs shadow-md"
                                    style={{ left: tooltipX, top: tooltipY, width: tooltipWidth }}>
                                    <div className="mb-1 text-faint">{dateLabel}</div>
                                    <dl className="grid gap-x-3" style={{ gridTemplateColumns: `repeat(${tooltipColumns}, minmax(0, 1fr))` }}>
                                        {studySeries.map(({ kind, title, label, color, data, pane }) => {
                                            const value = data[hoveredIndex - (bars.length - data.length)];
                                            const labelColor = kind === StudySeriesKind.Histogram && value !== undefined ? histogramColor(value) : color;
                                            return <div key={title} className="flex min-w-0 items-center justify-between gap-1 py-0.5 leading-4">
                                                <dt className="truncate" style={{ color: labelColor }}>{label ?? title}</dt>
                                                <dd className="num shrink-0 text-foreground">
                                                    {value !== undefined && Number.isFinite(value) ? (pane === 'volume' ? formatCompactVolume(value) : indicatorNumber.format(value)) : '—'}
                                                </dd>
                                            </div>;
                                        })}
                                    </dl>
                                </div>
                            )}
                            {instruction && <div role="status" className="pointer-events-none absolute start-2 top-2 z-[3] rounded-md border border-line bg-card px-2 py-1 text-xs text-muted-foreground">
                                {instruction}
                                {(tool === 'path' || tool === 'polyline' || tool === 'ghostFeed') && vertices.length >= (tool === 'polyline' ? 3 : 2)
                                    && <button type="button" className="pointer-events-auto ml-2 underline" onClick={finishPath}>Done</button>}
                            </div>}
                            {measurement && <p className="sr-only" role="status">{measurement}</p>}
                            {tool === 'image' && !drawingImage && (
                                <div className="absolute inset-x-2 top-10 z-[3] flex max-w-sm flex-wrap items-center gap-1.5 rounded-md border border-line bg-card p-2 text-xs">
                                    <label className="flex min-w-0 flex-1 flex-col gap-1">
                                        Local image (PNG, JPEG or WebP)
                                        <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Local image"
                                            onChange={loadDrawingImage} disabled={loadingDrawingImage} className="max-w-full" />
                                    </label>
                                    <button type="button" onClick={stopDrawing} className="btn btn-ghost h-8 px-2.5 text-xs">{common('cancel')}</button>
                                </div>
                            )}
                            {editingNote && (
                                <form onSubmit={saveNote} className="absolute inset-x-2 top-2 z-[3] flex max-w-sm flex-wrap items-center gap-1.5 rounded-md border border-line bg-card p-2">
                                    <input ref={noteInput} name="note" required maxLength={160} dir="auto" aria-label={t('note')}
                                        placeholder={tool === 'table' ? 'Header|Value;Row|42' : t('notePlaceholder')} className="form-input h-8 min-w-24 flex-1 border px-2 py-1 text-sm" />
                                    <button type="submit" className="btn btn-primary h-8 px-2.5 text-xs">{common('save')}</button>
                                    <button type="button" onClick={stopDrawing} className="btn btn-ghost h-8 px-2.5 text-xs">{common('cancel')}</button>
                                </form>
                            )}
                            {(signalGroups.length > 0 || eventGroups.length > 0) && <div className="pointer-events-none absolute start-0 top-0 z-[1] overflow-hidden"
                                inert={!isCursor(tool)} style={{ width: overlay.width, height: overlay.height }}>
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
                                {showSelected && !planActive && overlay.selectedX !== undefined && <div className="absolute inset-y-0 border-l border-dashed border-white/35"
                                    style={{ left: overlay.selectedX }} />}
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
                        {!!earningsGroups?.length && <EarningsTimeline key={`earnings:${symbolForSnapshot ?? ""}`}
                            positions={overlay.earnings.filter(({ group }) => earningsGroups.includes(group))} width={overlay.width} />}
                        {!!corporateActionGroups?.length && <CorporateActionTimeline key={`corporate-actions:${symbolForSnapshot ?? ""}`}
                            positions={overlay.corporateActions.filter(({ group }) => corporateActionGroups.includes(group))} width={overlay.width} />}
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
                {selected.currency && selected.currency !== currency && planZones.length > 0
                    && <p className="mt-2 text-xs text-faint">{signalsText('currencyMismatch')}</p>}
            </aside>}
            <FundamentalEventPreview />
        </div>
    );
}
