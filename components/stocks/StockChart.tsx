'use client';

import type { StockPortfolio } from "@/lib/ibkr-flex-core";
import { portfolioMarkers } from "@/lib/portfolio-chart";
import { PORTFOLIO_FOCUS_EVENT } from "@/components/portfolio/StockPositionSummary";
import { groupCorporateActions } from '@/lib/chart-corporate-actions';
import { groupEarningsEvents, type ChartEarningsEvent } from '@/lib/chart-earnings';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Activity, Bell, Camera, CandlestickChart, ChevronDown, LayoutGrid, Maximize2, Minimize2, Plus, Redo2, Search, Settings, Star, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import TradingViewWidget from "@/components/TradingViewWidget";
import { openSearch } from "@/lib/open-stock-search";
import Panel from "@/components/Panel";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CANDLE_CHART_WIDGET_CONFIG } from "@/lib/constants";
import { CHART_INTERVALS, chartRelativeComparison, chartWeekStartsOn, isExtraChartInterval, weeklyChartBars, type ChartInterval, type ExtraChartInterval } from "@/lib/chart-bars";
import { groupChartSignals, type ChartSignalGroup } from "@/lib/chart-signals";
import type { ChartHistory } from "@/lib/services/chart-history";
import { isChartEmbeddable, tradingViewFullChartUrl, tradingViewSymbolUrl } from "@/lib/utils";
import TradeSignalPanel from "@/components/stocks/TradeSignalPanel";
import { FundamentalEventPreview, useFundamentals } from "@/components/stocks/FundamentalResearch";
import { groupChartEvents, type ChartEventGroup } from "@/lib/chart-fundamentals";
import { ChartHistoryStatus, useChartHistoryPages } from '@/hooks/useChartHistoryPages';
import type { TradeSignal } from "@/lib/services/trade-signals";
import { isDetailedSignalPlan } from '@/lib/trade-plan';
import type { ChartPattern } from "@/lib/chart-patterns";
import ChartCompare from "@/components/stocks/ChartCompare";
import CreateAlertModal from "@/components/watchlist/CreateAlertModal";
import { hasFmpCompanyData, hasFmpQuotes } from "@/lib/markets";
import IntradaySession, { intradayTitle } from "@/components/stocks/IntradaySession";
import IndicatorSettings, { type IndicatorSettingsName } from "@/components/stocks/IndicatorSettings";
import { DEFAULT_INDICATOR_PARAMETERS, normalizeIndicatorParameters, type IndicatorParameters } from "@/lib/chart-indicator-parameters";
import AnalystEpsPanel from "@/components/stocks/AnalystEpsPanel";
import ExternalStudyPanels from "@/components/stocks/ExternalStudyPanels";
import { EXTERNAL_STUDIES } from "@/lib/chart-external-studies";
import ChartAiAnalysisPanel from "@/components/stocks/ChartAiAnalysisPanel";
import {useChartAiHistory} from "@/components/stocks/use-chart-ai-history";
import {buildAiOverlaySegments} from "@/lib/chart-ai-overlays";
import {DEFAULT_PATTERN_DISPLAY,patternDisplayMode,type PatternDisplayMode} from "@/lib/chart-pattern-structure";
import type {ChartAiVersionMode} from "@/lib/chart-ai";
import ChartPatternPanel from "@/components/stocks/ChartPatternPanel";
import type { ManualChartDrawing } from "@/components/stocks/chart-drawing-primitive";
import { encodeSavedDrawings, parseSavedDrawings } from "@/components/stocks/chart-drawing-storage";

const CandleHistoryChart = dynamic(() => import('@/components/stocks/CandleHistoryChart'), {
    ssr: false,
    loading: () => <div className="h-[560px] group-[:fullscreen]:flex-1" />,
});

// The free embed can't save indicators added inside it, so the ones picked here are kept per browser and
// passed in as `studies` on every chart. Each id was checked on a live advanced-chart embed.
const EMBED_INDICATORS = [
    { id: 'STD;SMA', labelKey: 'sma' },
    { id: 'STD;EMA', labelKey: 'ema', aliases:'ema 指数移动平均线' },
    { id: 'STD;Bollinger_Bands', labelKey: 'bollingerBands', aliases:'boll bollinger 布林线' },
    { id: 'STD;VWAP', labelKey: 'vwap', aliases:'vwap 成交量加权平均价' },
    { id: 'STD;RSI', labelKey: 'rsi', aliases:'rsi 相对强弱指标' },
    { id: 'STD;MACD', labelKey: 'macd', aliases:'macd 指数平滑异同移动平均线' },
    { id: 'STD;Stochastic', labelKey: 'stochastic' },
    { id: 'STD;Average_True_Range', labelKey: 'atr', aliases:'atr 真实波幅' },
] as const;
const NATIVE_ADDITIONAL = [
    { id:'TECH_VOLUME', labelKey:'volume', aliases:'vol volume 成交量 柱状图' },
    { id:'TECH_OBV', labelKey:'obv', aliases:'obv on balance volume 累积能量线' },
    { id:'TECH_ADX', labelKey:'adx', aliases:'adx average directional index 平均趋向指数' },
    { id:'TECH_ROC', labelKey:'roc', aliases:'roc rate of change 变动速率' },
    { id:'TECH_HV', labelKey:'historicalVolatility', aliases:'volat hv historical volatility 历史波动率' },
    { id:'TECH_MAVOL', labelKey:'volumeMa', aliases:'mavol volume moving average 成交量均线' },
] as const;
const INDICATORS = [...EMBED_INDICATORS,...NATIVE_ADDITIONAL];
// These provider series already measure index constituents above their own daily SMA 200.
const BREADTH_INDICATORS = [
    { id: 'BREADTH_NDX', labelKey: 'nasdaqBreadth', symbol: 'INDEX:NDTH', aliases: 'ndx qqq nasdaq 100 breadth sma200 ma200 participation 納指 纳指 參與度 参与度' },
    { id: 'BREADTH_SPX', labelKey: 'sp500Breadth', symbol: 'INDEX:S5TH', aliases: 'spx spy s&p 500 sp500 breadth sma200 ma200 participation 標普 标普 參與度 参与度' },
] as const;
const ANALYST_EPS_STUDY = { id:'FUND_ANALYST_EPS', labelKey:'analystEps', group:'analyst',
    aliases:'eps analyst consensus forecast estimate revision 分析师 预测 共识 上修 下修 每股收益' } as const;
const STUDIES = [...INDICATORS, ...BREADTH_INDICATORS, ...EXTERNAL_STUDIES, ANALYST_EPS_STUDY] as const;
type StudyId = (typeof STUDIES)[number]['id'];
type ChartType = 'candles' | 'line' | 'bars';
type SavedLayout = {
    interval: ChartInterval; chartType: ChartType; candleStyle: 'solid' | 'hollow'; priceScale: 'linear' | 'logarithmic';
    studies: StudyId[]; parameters: IndicatorParameters; volumeVisible: boolean;
};
function readLayouts(): Partial<Record<LayoutSlot, SavedLayout>> {
    try {
        const saved: unknown = JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) ?? '{}');
        const next: Partial<Record<LayoutSlot, SavedLayout>> = {};
        if (!saved || typeof saved !== 'object') return next;
        for (const slot of LAYOUT_SLOTS) {
            const layout = (saved as Partial<Record<LayoutSlot, Partial<SavedLayout>>>)[slot];
            if (!layout || !layout.interval || !CHART_INTERVALS.includes(layout.interval)) continue;
            next[slot] = {
                interval: layout.interval, chartType: layout.chartType === 'bars' || layout.chartType === 'line' ? layout.chartType : 'candles',
                candleStyle: layout.candleStyle === 'solid' ? 'solid' : 'hollow',
                priceScale: layout.priceScale === 'logarithmic' ? 'logarithmic' : 'linear',
                studies: STUDIES.map(({ id }) => id).filter((id) => id !== 'TECH_VOLUME' && Array.isArray(layout.studies) && layout.studies.includes(id)),
                volumeVisible: layout.volumeVisible !== false,
                parameters: normalizeIndicatorParameters(layout.parameters),
            };
        }
        return next;
    } catch {
        return {};
    }
}
const STORAGE_KEY = 'openstock:chart-indicators';
const VOLUME_VISIBILITY_KEY = 'openstock:chart-volume-visible';
const LAYOUT_STORAGE_KEY = 'openstock:chart-layouts';
const LAYOUT_SLOTS = ['1', '2', '3'] as const;
type LayoutSlot = (typeof LAYOUT_SLOTS)[number];
const FAVORITE_INTERVALS_KEY = 'openstock:favorite-chart-intervals';
const FAVORITE_INTERVALS: ChartInterval[] = ['1d', '1w'];
const CANDLE_STYLE_STORAGE_KEY = 'openstock:chart-candle-style';
const PRICE_SCALE_STORAGE_KEY = 'openstock:chart-price-scale';
const PARAMETERS_STORAGE_KEY = 'openstock:chart-indicator-parameters';
const CHART_HEIGHT = 560;
const noSignalGroups: ChartSignalGroup[] = [];
const noEventGroups: ChartEventGroup[] = [];
const noDrawings: ManualChartDrawing[] = [];
type DrawingHistory = { past: ManualChartDrawing[][]; current: ManualChartDrawing[]; future: ManualChartDrawing[][] };
const emptyDrawingHistory: DrawingHistory = { past: [], current: noDrawings, future: [] };

const readSaved = (): StudyId[] => {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
        return Array.isArray(saved) ? STUDIES.map((i) => i.id).filter((id) => id !== 'TECH_VOLUME' && saved.includes(id)) : [];
    } catch {
        console.warn('[StockChart] Could not read saved indicators. Starting with an empty list.', { storageKey: STORAGE_KEY });
        return [];
    }
};

type Props = {
    symbol: string;
    tvSymbol: string;
    scriptUrl: string;
    history?: ChartHistory<string>;
    signals: TradeSignal[] | null;
    patterns: ChartPattern[] | null;
    portfolio?: StockPortfolio | null;
    aiEnabled?:boolean;
};

type HistoryResult = ChartHistory | 'unavailable' | 'failed';

export default function StockChart({ symbol, tvSymbol, scriptUrl, history, signals:initialSignals, patterns:initialPatterns, portfolio,aiEnabled=false }: Props) {
    const [aiOpen,setAiOpen]=useState(false);
    const [savedAiPatterns,setSavedAiPatterns]=useState<ChartPattern[]>([]);
    const [savedAiSignals,setSavedAiSignals]=useState<TradeSignal[]>([]);
    const patterns=useMemo(()=>initialPatterns===null&&!savedAiPatterns.some(p=>p.symbol===symbol)?null:[...savedAiPatterns.filter(p=>p.symbol===symbol),...(initialPatterns??[]).filter(p=>!savedAiPatterns.some(a=>a.id===p.id))],[savedAiPatterns,initialPatterns,symbol]);
    const signals=useMemo(()=>initialSignals===null&&!savedAiSignals.some(p=>p.symbol===symbol)?null:[...savedAiSignals.filter(p=>p.symbol===symbol),...(initialSignals??[]).filter(p=>!savedAiSignals.some(a=>a.id===p.id))],[savedAiSignals,initialSignals,symbol]);
    const t = useTranslations('StockChart');
    const toolbarText = useTranslations('StockChart.toolbar');
    const pageText = useTranslations('StockPage');
    const tw = useTranslations('TradingViewWidget');
    const signalText = useTranslations('TradeSignals');
    const fundamentalText = useTranslations('Fundamentals');
    const patternText = useTranslations('ChartPatterns');
    const { events, showEvents, setShowEvents } = useFundamentals();
    const locale = useLocale();
    // null until the browser's saved list is read, so the chart mounts once with the right indicators
    const [studies, setStudies] = useState<StudyId[] | null>(null);
    const [indicatorsHidden, setIndicatorsHidden] = useState(false);
    const [volumeVisible, setVolumeVisible] = useState(true);
    const [indicatorParameters, setIndicatorParameters] = useState(DEFAULT_INDICATOR_PARAMETERS);
    const [priceScale, setPriceScale] = useState<'linear' | 'logarithmic'>('linear');
    const [favorites, setFavorites] = useState<ChartInterval[]>(FAVORITE_INTERVALS);
    const chartSnapshot = useRef<(() => void) | null>(null);
    const [candleStyle, setCandleStyle] = useState<'solid' | 'hollow'>('hollow');
    const [chartType, setChartType] = useState<ChartType>('candles');
    const [layouts, setLayouts] = useState<Partial<Record<LayoutSlot, SavedLayout>>>({});
    const [comparisonOpen, setComparisonOpen] = useState(false);
    const [comparisonSymbol, setComparisonSymbol] = useState('');
    const [comparisonResponse, setComparisonResponse] = useState<{ request: string; result: HistoryResult }>();
    const [activeIndicatorSettings, setActiveIndicatorSettings] = useState<IndicatorSettingsName>();
    const indicatorTrigger = useRef<HTMLButtonElement>(null);
    const indicatorSearch = useRef<HTMLInputElement>(null);
    const setIndicatorSearchRef = useCallback((node: HTMLInputElement | null) => {
        indicatorSearch.current = node;
        if (!node) return;
        // Wait until the menu's own opening focus management has finished.
        const frame = requestAnimationFrame(() => node.focus({ preventScroll: true }));
        return () => {
            cancelAnimationFrame(frame);
            if (indicatorSearch.current === node) indicatorSearch.current = null;
        };
    }, []);
    const [indicatorQuery, setIndicatorQuery] = useState('');
    useEffect(() => {
        setStudies(readSaved());
        setLayouts(readLayouts());
        try {
            const stored: unknown = JSON.parse(localStorage.getItem(FAVORITE_INTERVALS_KEY) ?? 'null');
            if (Array.isArray(stored)) setFavorites(CHART_INTERVALS.filter((it) => stored.includes(it)));
        } catch {
            // Fall back to the initial favorites.
        }
        try {
            setVolumeVisible(localStorage.getItem(VOLUME_VISIBILITY_KEY) !== 'false');
            if (localStorage.getItem(PRICE_SCALE_STORAGE_KEY) === 'logarithmic') setPriceScale('logarithmic');
            if (localStorage.getItem(CANDLE_STYLE_STORAGE_KEY) === 'solid') setCandleStyle('solid');
        } catch {
            // Keep the linear default when browser storage is unavailable.
        }
        try {
            setIndicatorParameters(normalizeIndicatorParameters(JSON.parse(localStorage.getItem(PARAMETERS_STORAGE_KEY) ?? '{}')));
        } catch {
            // The original defaults remain in effect if storage is unavailable or corrupted.
        }
    }, []);
    const saveIndicatorParameters = (next: IndicatorParameters) => {
        setIndicatorParameters(next);
        setActiveIndicatorSettings(undefined);
        try {
            localStorage.setItem(PARAMETERS_STORAGE_KEY, JSON.stringify(next));
            if (activeIndicatorSettings === 'volumeMa') {
                console.debug('[StockChart] Saved MAVOL periods', { symbol: tvSymbol, periods: next.volumeMaPeriods });
            }
        } catch {
            console.warn('[StockChart] Could not save indicator parameters. Changes apply to the current chart.', {
                symbol: tvSymbol, indicator: activeIndicatorSettings, storageKey: PARAMETERS_STORAGE_KEY,
            });
        }
    };
    const [intradayDate, setIntradayDate] = useState<string | null>(null);
    const intradayTrigger = useRef<HTMLButtonElement>(null);
    const [interval, setInterval] = useState<ChartInterval>('1d');
    const [simulationChoice,setSimulationChoice]=useState<{symbol:string;enabled:boolean}>({symbol,enabled:false});
    const simulation=simulationChoice.symbol===symbol&&simulationChoice.enabled;
    const aiHistory=useChartAiHistory(symbol,interval,(aiEnabled||aiOpen)&&(interval==='1d'||interval==='1w'),simulation?'historical':undefined);
    const aiKey=symbol+':'+interval+(simulation?':historical':'');
    const [versionChoice,setVersionChoice]=useState<{key:string;mode:ChartAiVersionMode;id:string}>({key:aiKey,mode:'latest',id:''});
    const aiMode=versionChoice.key===aiKey?versionChoice.mode:'latest';
    const aiVersion=aiMode==='specified'?aiHistory.data.versions.find(v=>v.id===versionChoice.id)??aiHistory.data.versions[0]:aiHistory.data.versions[0];
    const [showAiLevels,setShowAiLevels]=useState(true);
    const [hiddenAiLevels,setHiddenAiLevels]=useState<string[]>([]);
    const [aiPatternVisibility,setAiPatternVisibility]=useState<Record<string,boolean>>({});
    const [aiPatternFilter,setAiPatternFilter]=useState({category:'all',status:'all'});
    const [aiOpacity,setAiOpacity]=useState(17);
    const [aiPatternDisplay,setAiPatternDisplay]=useState<PatternDisplayMode>(DEFAULT_PATTERN_DISPLAY);
    const [aiPatternNodes,setAiPatternNodes]=useState(true);
    const [aiPatternFocus,setAiPatternFocus]=useState<string|null>(null);
    const changeAiMode=(mode:ChartAiVersionMode,id?:string)=>{setAiPatternFocus(null);setVersionChoice({key:aiKey,mode,id:id??aiVersion?.id??''});};
    const changeSimulation=(enabled:boolean)=>{setAiPatternFocus(null);setSimulationChoice({symbol,enabled});};

    const [extraHistory, setExtraHistory] = useState<Partial<Record<ExtraChartInterval, HistoryResult>>>({});
    const [drawingHistory, setDrawingHistory] = useState<Partial<Record<ChartInterval, DrawingHistory>>>({});
    const drawingSyncKey = `openstock:chart-drawings:${tvSymbol}`;
    const [syncKey, setSyncKey] = useState<string>();
    const syncDrawings = syncKey === drawingSyncKey;
    useEffect(() => {
        const load = (raw: string | null) => {
            const remote = parseSavedDrawings(raw);
            setSyncKey(remote ? drawingSyncKey : undefined);
            if (!remote) return;
            setDrawingHistory(Object.fromEntries(Object.entries(remote).map(([id,current]) => [id,{...emptyDrawingHistory,current}])));
        };
        try { load(localStorage.getItem(drawingSyncKey)); } catch { /* optional storage */ }
        const onStorage = (event: StorageEvent) => {
            if (event.key === drawingSyncKey) load(event.newValue);
        };
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }, [drawingSyncKey]);
    useEffect(() => {
        if (!syncDrawings) return;
        try {
            const current = Object.fromEntries(Object.entries(drawingHistory).map(([id,h]) => [id,h.current]));
            const next = encodeSavedDrawings(current);
            if (next.length <= 4_000_000 && localStorage.getItem(drawingSyncKey) !== next) localStorage.setItem(drawingSyncKey,next);
        } catch { /* chart remains usable without persistence */ }
    }, [drawingHistory, drawingSyncKey, syncDrawings]);
    const toggleDrawingSync = () => {
        if (syncDrawings) {
            setSyncKey(undefined);
            try { localStorage.removeItem(drawingSyncKey); } catch { /* optional storage */ }
        } else setSyncKey(drawingSyncKey);
    };
    const [lockByInterval, setLockByInterval] = useState<Partial<Record<ChartInterval, boolean>>>({});
    const drawingsLocked = lockByInterval[interval] ?? false;
    const onDrawingsLockChange = useCallback((locked: boolean) => {
        setLockByInterval((previous) => ({ ...previous, [interval]: locked }));
    }, [interval]);
    const displayedDrawings = drawingHistory[interval] ?? emptyDrawingHistory;
    const frame = useRef<HTMLDivElement>(null);
    const [fullscreen, setFullscreen] = useState(false);
    const [showSignals, setShowSignals] = useState(true);
    const [showIbkrTrades, setShowIbkrTrades] = useState(false);
    const [showIbkrCost, setShowIbkrCost] = useState(false);
    const [focusTrade, setFocusTrade] = useState<{date:string;request:number}>();
    const [locateNotice, setLocateNotice] = useState<string>();
    const locatePages = useRef(0);
    useEffect(() => {
        const locate = (event: Event) => {
            const detail = (event as CustomEvent<{symbol:string;date:string}>).detail;
            if (detail?.symbol !== symbol || !/^\d{4}-\d{2}-\d{2}$/.test(detail.date)) return;
            setInterval('1d'); setShowIbkrTrades(true); setLocateNotice(undefined); locatePages.current=0;
            setFocusTrade({date:detail.date,request:Date.now()});
        };
        window.addEventListener(PORTFOLIO_FOCUS_EVENT,locate);
        return () => window.removeEventListener(PORTFOLIO_FOCUS_EVENT,locate);
    }, [symbol]);
    const [patternVisibility, setPatternVisibility] = useState<boolean>();
    const [patternId, setPatternId] = useState<string>();
    const [selected, setSelected] = useState<string | null>();
    const extraInterval = isExtraChartInterval(interval) ? interval : undefined;
    const result = extraInterval ? extraHistory[extraInterval] : undefined;
    const extraSeed = typeof result === 'object' ? result : undefined;
    const dailyPages = useChartHistoryPages(symbol, '1d', history);
    const extraPages = useChartHistoryPages(symbol, extraInterval, extraSeed);
    const daily = dailyPages.bars;
    const { status: dailyStatus, loadOlder: loadOlderDaily } = dailyPages;
    const weekStart = chartWeekStartsOn(tvSymbol);
    const weekly = useMemo(() => daily && weeklyChartBars(daily, weekStart), [daily, weekStart]);
    const activeHistory = extraInterval ? extraSeed : history;
    const bars = extraInterval ? extraPages.bars : interval === '1d' ? daily : weekly;
    const olderHistory = extraInterval ? extraPages : dailyPages;
    const supportsLogPrice = Boolean(bars?.length && bars.every(({ low }) => low > 0));
    const effectivePriceScale = supportsLogPrice ? priceScale : 'linear';
    const updateCandleStyle = (next: string) => {
        if (next !== 'hollow' && next !== 'solid') return;
        setCandleStyle(next);
        try {
            localStorage.setItem(CANDLE_STYLE_STORAGE_KEY, next);
        } catch {
            // Still apply the selected style for the current page.
        }
    };
    const updatePriceScale = (next: string) => {
        if (next !== 'linear' && (next !== 'logarithmic' || !supportsLogPrice)) return;
        setPriceScale(next);
        try {
            localStorage.setItem(PRICE_SCALE_STORAGE_KEY, next);
        } catch {
            // Still apply the selected mode for the current page.
        }
    };
    const useEmbed = !extraInterval && !bars && isChartEmbeddable(tvSymbol);

    const comparisonRequest = `${comparisonSymbol}:${interval}`;
    useEffect(() => {
        if (!comparisonSymbol) return;
        const controller = new AbortController();
        const params = new URLSearchParams({ symbol: comparisonSymbol, interval: interval === '1w' ? '1d' : interval });
        const load = async () => {
            let value: HistoryResult;
            try {
                const response = await fetch(`/api/chart-history?${params}`, { signal: controller.signal });
                value = response.ok ? await response.json() as ChartHistory : response.status === 404 ? 'unavailable' : 'failed';
            } catch {
                value = 'failed';
            }
            if (!controller.signal.aborted) setComparisonResponse({ request: comparisonRequest, result: value });
        };
        void load();
        return () => controller.abort();
    }, [comparisonRequest, comparisonSymbol, interval]);
    const matchingBenchmark = comparisonResponse?.request === comparisonRequest ? comparisonResponse.result : undefined;
    const comparisonPoints = useMemo(() => {
        if (!bars?.length || typeof matchingBenchmark !== 'object') return [];
        const benchmark = interval === '1w'
            ? weeklyChartBars(matchingBenchmark.bars.filter((bar): bar is typeof bar & { time: string } => typeof bar.time === 'string'), weekStart)
            : matchingBenchmark.bars;
        return chartRelativeComparison(bars, benchmark);
    }, [bars, interval, matchingBenchmark, weekStart]);

    useEffect(() => {
        if (!extraInterval || result) return;
        const controller = new AbortController();
        const params = new URLSearchParams({ symbol, interval: extraInterval });
        const load = async () => {
            let history: HistoryResult;
            try {
                const response = await fetch(`/api/chart-history?${params}`, { signal: controller.signal });
                if (response.status === 404) history = 'unavailable';
                else if (!response.ok) history = 'failed';
                else history = await response.json() as ChartHistory;
            } catch {
                history = 'failed';
            }
            if (!controller.signal.aborted) setExtraHistory((previous) => ({ ...previous, [extraInterval]: history }));
        };
        void load();
        return () => controller.abort();
    }, [extraInterval, result, symbol]);

    useEffect(() => {
        const update = () => setFullscreen(document.fullscreenElement === frame.current);
        document.addEventListener('fullscreenchange', update);
        return () => document.removeEventListener('fullscreenchange', update);
    }, []);

    const updateDrawings = useCallback((next: ManualChartDrawing[]) => {
        setDrawingHistory((previous) => {
            const { past, current } = previous[interval] ?? emptyDrawingHistory;
            return { ...previous, [interval]: { past: [...past, current].slice(-50), current: next, future: [] } };
        });
    }, [interval]);

    const reviseDrawing = (direction: 'undo' | 'redo') => {
        setDrawingHistory((previous) => {
            const { past, current, future } = previous[interval] ?? emptyDrawingHistory;
            const undo = direction === 'undo';
            const next = undo ? past.at(-1) : future[0];
            if (!next) return previous;
            return { ...previous, [interval]: { current: next,
                past: undo ? past.slice(0, -1) : [...past, current],
                future: undo ? [current, ...future] : future.slice(1) } };
        });
    };

    const toggleFavorite = (value: ChartInterval) => {
        const next = CHART_INTERVALS.filter((it) => it === value ? !favorites.includes(it) : favorites.includes(it));
        setFavorites(next);
        try { localStorage.setItem(FAVORITE_INTERVALS_KEY, JSON.stringify(next)); } catch { /* optional storage */ }
    };

    const [earnings, setEarnings] = useState<{ symbol: string; events: ChartEarningsEvent[] }>();
    const loadEarnings = (interval === '1d' || interval === '1w') && !!daily?.length;
    useEffect(() => {
        if (!loadEarnings) return;
        const controller = new AbortController();
        const params = new URLSearchParams({ symbol });
        void fetch(`/api/chart-earnings?${params}`, { signal: controller.signal })
            .then(async response => response.ok ? await response.json() as { events?: ChartEarningsEvent[] } : undefined)
            .then(data => {
                if (!controller.signal.aborted && Array.isArray(data?.events)) setEarnings({ symbol, events: data.events });
            })
            .catch(() => { /* optional markers never block prices */ });
        return () => controller.abort();
    }, [symbol, loadEarnings]);
    const earningsGroups = useMemo(() => daily && loadEarnings && earnings?.symbol === symbol
        ? groupEarningsEvents(daily, earnings.events, interval === '1w', weekStart)
        : undefined, [daily, earnings, interval, loadEarnings, symbol, weekStart]);
    const corporateActions = extraInterval ? extraPages.corporateActions : dailyPages.corporateActions;
    const corporateActionGroups = useMemo(() => bars && corporateActions?.length
        ? groupCorporateActions(bars, corporateActions, interval, weekStart)
        : undefined, [bars, corporateActions, interval, weekStart]);
    const chartEvents = useMemo(() => daily && showEvents && !extraInterval
        ? groupChartEvents(daily, events, interval === '1w', weekStart)
        : noEventGroups, [daily, events, extraInterval, interval, showEvents, weekStart]);
    const groups = useMemo(() => ({
        '1d': daily && signals ? groupChartSignals(daily, signals, '1d') : noSignalGroups,
        '1w': weekly && signals ? groupChartSignals(weekly, signals, '1w') : noSignalGroups,
    }), [daily, weekly, signals]);
    const plotted = [...groups['1d'], ...groups['1w']].flatMap((group) => group.signals);
    const unplotted = signals?.filter((signal) => !plotted.includes(signal)) ?? null;
    const activeGroups = interval === '1d' || interval === '1w' ? groups[interval] : noSignalGroups;
    const selectedId = selected === undefined ? activeGroups[0]?.signals[0]?.id : selected ?? undefined;
    const selectedSignal = activeGroups.flatMap(group => group.signals).find(signal => signal.id === selectedId);
    // Avoid covering a detailed plan with an older saved pattern unless the user explicitly enables patterns.
    const showPatterns = patternVisibility ?? !(showSignals && selectedSignal && selectedSignal.currency === activeHistory?.currency && isDetailedSignalPlan(selectedSignal));
    const selectedPattern = patterns?.find((pattern) => pattern.timeframe === interval && pattern.id === patternId)
        ?? patterns?.find((pattern) => pattern.timeframe === interval);
    const chartCurrency = activeHistory?.currency;
    const stockMarkers = useMemo(() => showIbkrTrades && portfolio && bars
        ? portfolioMarkers(bars, portfolio.trades, symbol, chartCurrency, interval, weekStart) : [],
    [showIbkrTrades, portfolio, bars, symbol, chartCurrency, interval, weekStart]);
    // A split after the broker report invalidates a current cost reference on the chart's scale.
    const splitAfterReport = !!portfolio?.reportDate && (corporateActions ?? []).some(a => a.kind === 'split' && a.date > portfolio.reportDate!);
    const ibkrCost = showIbkrCost && portfolio?.costLineAllowed && portfolio.currency === chartCurrency && !splitAfterReport
        ? portfolio.costPrice ?? undefined : undefined;
    useEffect(() => {
        if (!focusTrade || interval !== '1d') return;
        if (!daily?.length) { setLocateNotice('Historical candles are unavailable for this fill.'); return; }
        if (daily.some(bar => bar.time === focusTrade.date)) { setLocateNotice(undefined); return; }
        if (focusTrade.date < daily[0].time && dailyStatus === ChartHistoryStatus.Ready && locatePages.current < 12) {
            locatePages.current++; setLocateNotice('Loading candles for the selected fill…'); void loadOlderDaily();
        } else if (dailyStatus !== ChartHistoryStatus.Loading) setLocateNotice('This fill has no matching candle in available history.');
    }, [focusTrade, daily, interval, dailyStatus, loadOlderDaily]);

    const aiSegments=useMemo(()=>buildAiOverlaySegments(aiHistory.data.versions,aiMode,aiVersion?.id??'',bars??[],chartCurrency,simulation,aiPatternVisibility,aiPatternFilter).map(seg=>({...seg,levels:seg.levels.filter((_,i)=>!hiddenAiLevels.includes(seg.version.id+':'+seg.version.timeframe+':'+i))})),[aiHistory.data.versions,aiMode,aiVersion?.id,bars,chartCurrency,hiddenAiLevels,simulation,aiPatternVisibility,aiPatternFilter]);
    const currencyMatches = !!chartCurrency && selectedPattern?.currency === chartCurrency;
    const matchingDrawings = useMemo(() => {
        if (!selectedPattern || !bars) return [];
        const times = new Set(bars.map(({ time }) => time));
        return selectedPattern.drawings.filter((drawing) => drawing.type === 'trend_line'
            ? times.has(drawing.start.time) && times.has(drawing.end.time)
            : times.has(drawing.startTime) && times.has(drawing.endTime));
    }, [bars, selectedPattern]);
    const patternDrawing = useMemo(() => {
        if (!selectedPattern || !showPatterns || aiSegments.some(s=>s.version.savedPattern?.id===selectedPattern.id||(s.patternGroups??[]).some(g=>s.version.savedPatterns?.[g.id]?.id===selectedPattern.id))) return undefined;
        const drawings = matchingDrawings.filter(({ type }) => type === 'candle_range' || currencyMatches);
        return drawings.length ? { id: selectedPattern.id, drawings, label:selectedPattern.label } : undefined;
    }, [selectedPattern, showPatterns, matchingDrawings, currencyMatches, aiSegments]);

    const selectInterval = (value: ChartInterval) => {
        if (interval === value) return;
        setInterval(value);
        setSelected(undefined);
    };

    const saveLayout = (slot: LayoutSlot) => {
        const next = { ...layouts, [slot]: { interval, chartType, candleStyle, priceScale, studies: studies ?? [], parameters: indicatorParameters, volumeVisible } };
        setLayouts(next);
        try { localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next)); } catch { /* optional storage */ }
    };
    const loadLayout = (slot: LayoutSlot) => {
        const layout = layouts[slot];
        if (!layout) return;
        selectInterval(layout.interval);
        setChartType(layout.chartType);
        updateCandleStyle(layout.candleStyle);
        setPriceScale(layout.priceScale);
        setStudies(layout.studies);
        updateVolumeVisibility(layout.volumeVisible);
        setIndicatorsHidden(false);
        saveIndicatorParameters(layout.parameters);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(layout.studies));
            localStorage.setItem(PRICE_SCALE_STORAGE_KEY, layout.priceScale);
        } catch { /* optional storage */ }
    };

    const selectPattern = (id: string) => {
        const pattern = patterns?.find((entry) => entry.id === id);
        if (!pattern) return;
        setPatternId(id);
        selectInterval(pattern.timeframe);
    };

    const updateVolumeVisibility = (visible: boolean) => {
        setVolumeVisible(visible);
        try { localStorage.setItem(VOLUME_VISIBILITY_KEY, String(visible)); } catch { /* optional storage */ }
    };

    const toggle = (id: StudyId) => {
        setIndicatorsHidden(false);
        if (id === 'TECH_VOLUME') {
            updateVolumeVisibility(!volumeVisible);
            return;
        }
        // Selecting MAVOL opens its shared volume pane if it was hidden.
        if (id === 'TECH_MAVOL' && !studies?.includes(id)) updateVolumeVisibility(true);
        const current = studies ?? [];
        const next = STUDIES.map((i) => i.id).filter((i) => (i === id ? !current.includes(id) : current.includes(i)));
        setStudies(next);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
            console.debug('[StockChart] Saved chart indicator preferences.', { symbol: tvSymbol, count: next.length });
        } catch {
            console.warn('[StockChart] Could not save indicators. Changes apply to the current chart.', { symbol: tvSymbol, storageKey: STORAGE_KEY });
        }
    };

    const indicatorSettingsTitle = (key: IndicatorSettingsName) => `${t('settings.title')}: ${t(`indicators.${key}`)}`;

    const priceStudies = useMemo(() => INDICATORS.filter(({ id }) => studies?.includes(id)).map(({ id }) => id), [studies]);
    const widgetStudies = EMBED_INDICATORS.filter(({id})=>studies?.includes(id)).map(({id})=>id);
    const activeExternal = EXTERNAL_STUDIES.filter(({id})=>!indicatorsHidden && studies?.includes(id));
    const nativeOnly = new Set<StudyId>(NATIVE_ADDITIONAL.map(({id})=>id));
    const activeBreadth = BREADTH_INDICATORS.filter(({ id }) => !indicatorsHidden && studies?.includes(id));
    const searchTerms = indicatorQuery.toLocaleLowerCase(locale).trim().split(/\s+/).filter(Boolean);
    const exactIndicator = (entry: typeof STUDIES[number]) => {
        const query = searchTerms.join(' ');
        const exact = [entry.id, entry.id.replace(/^STD;/,'').replaceAll('_',' '), entry.labelKey,
            t(`indicators.${entry.labelKey}`), ...('aliases' in entry ? entry.aliases.split(/\s+/) : [])];
        return exact.some(key=>key.toLocaleLowerCase(locale)===query);
    };
    const filteredIndicators = STUDIES.filter((entry) => {
        const { id, labelKey } = entry;
        if (!bars && nativeOnly.has(id)) return false;
        if ('group' in entry && entry.group !== 'dow' && !hasFmpCompanyData(symbol)) return false;
        if (id === 'TECH_HV' && ['15m','1h','4h'].includes(interval)) return false;
        const names = 'aliases' in entry ? entry.aliases : id.slice(4).replaceAll('_', ' ');
        const searchable = `${t(`indicators.${labelKey}`)} ${labelKey} ${id} ${names}`.toLocaleLowerCase(locale);
        return searchTerms.every((term) => searchable.includes(term));
    }).sort((a,b)=>Number(exactIndicator(b))-Number(exactIndicator(a)));

    const renderIndicatorMenu = (portalContainer: HTMLDivElement | null) => (
        <DropdownMenu onOpenChange={(open) => { if (!open) setIndicatorQuery(''); }}>
            <DropdownMenuTrigger
                ref={!useEmbed ? indicatorTrigger : undefined}
                aria-label={t('indicatorsButton')}
                title={t('indicatorsButton')}
                className="btn btn-ghost h-8 px-2.5 text-[13px] focus-visible:outline-2 data-[state=open]:bg-hover"
                disabled={studies === null || (!bars && !useEmbed)}
            >
                <Activity aria-hidden />
                <span className="max-sm:sr-only">{t('indicatorsButton')}</span>
                {studies?.length ? <span aria-hidden className="num text-brand-ink">{studies.length}</span> : null}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56" container={portalContainer}
                onCloseAutoFocus={(event) => { if (activeIndicatorSettings) event.preventDefault(); }}
                onKeyDown={(event) => {
                    if (event.key === 'Tab' && event.shiftKey) {
                        event.preventDefault();
                        indicatorSearch.current?.focus();
                    }
                }}>
                <div role="presentation" className="relative m-1">
                    <Search aria-hidden className="pointer-events-none absolute start-2 top-1/2 size-4 -translate-y-1/2 text-faint" />
                    <input ref={setIndicatorSearchRef} type="search"
                        aria-label={t('searchIndicators')} placeholder={t('searchIndicators')} value={indicatorQuery}
                        className="h-8 w-full rounded-md border border-line bg-page ps-8 pe-2 text-sm"
                        onChange={(event) => setIndicatorQuery(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Escape') return;
                            event.stopPropagation(); // Don't let the menu's typeahead intercept input.
                            if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Tab') {
                                const items = event.currentTarget.closest('[role="menu"]')
                                    ?.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"], [role="menuitem"]');
                                if (!items?.length) return;
                                event.preventDefault();
                                (event.key === 'ArrowUp' ? items[items.length - 1] : items[0]).focus();
                            }
                        }} />
                </div>
                <DropdownMenuLabel className="text-[12px] font-normal text-faint">{t('keptNote')}</DropdownMenuLabel>
                {!filteredIndicators.length && <p role="status" className="px-2 py-1.5 text-sm text-faint">{t('noMatchingIndicators')}</p>}
                {filteredIndicators.map((entry) => (
                    <div key={entry.id} role="presentation" className="flex items-stretch gap-0.5">
                        <DropdownMenuCheckboxItem className="min-w-0 grow" checked={entry.id === 'TECH_VOLUME' ? volumeVisible : studies?.includes(entry.id) ?? false}
                            onCheckedChange={() => toggle(entry.id)} onSelect={(event) => event.preventDefault()}>
                            {t(`indicators.${entry.labelKey}`)}
                        </DropdownMenuCheckboxItem>
                        {!('symbol' in entry) && !('group' in entry) && entry.labelKey !== 'obv' && entry.labelKey !== 'volume' && !useEmbed && bars && (
                            <DropdownMenuItem className="w-8 shrink-0 justify-center px-0"
                                aria-label={indicatorSettingsTitle(entry.labelKey)} title={indicatorSettingsTitle(entry.labelKey)}
                                onSelect={() => setActiveIndicatorSettings(entry.labelKey)}>
                                <Settings aria-hidden className="size-4" />
                            </DropdownMenuItem>
                        )}
                    </div>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );

    const symbolToolbar = useTranslations('StockHeader');
    const startSymbolSearch = () => {
        if (fullscreen) void document.exitFullscreen().then(openSearch).catch(() => {});
        else openSearch();
    };
    const fullscreenLabel = tw(fullscreen ? 'exitFullScreen' : 'fullScreen');
    const intervalLabel = (value: ChartInterval) => {
        if (value === '1d') return t('daily');
        if (value === '1w') return t('weekly');
        return value === '1y' ? '1Y' : value;
    };
    const chartSource = useEmbed ? t('sub') : activeHistory && t(
        tvSymbol.startsWith('BINANCE:') ? 'historyReference' : 'historySource', { source: activeHistory.source },
    );
    const historyNotice = olderHistory.status === ChartHistoryStatus.Failed ? (
        <span role="status" className="inline-flex items-center gap-2">
            {t('olderHistoryFailed')}
            <button className="text-brand-ink underline" type="button" onClick={olderHistory.loadOlder}>{t('retryHistory')}</button>
        </span>
    ) : olderHistory.status === ChartHistoryStatus.Loading ? (
        <span role="status">{t('loadingOlderHistory')}</span>
    ) : olderHistory.status === ChartHistoryStatus.Complete ? (
        <span role="status">{t('olderHistoryComplete')}</span>
    ) : undefined;

    return (
        <>
            <Panel title={t('title')} sub={chartSource}>
                {locateNotice&&<p role="status" className="text-xs text-faint px-2 py-1">{locateNotice}</p>}
                <div ref={frame} className="tv-frame group flex flex-col [&:fullscreen]:h-dvh [&:fullscreen]:rounded-none">
                    <div role="toolbar" aria-label={t('toolbarActions')}
                        className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-b border-line px-1.5 py-1">
                        <button type="button" className="btn btn-ghost h-8 max-w-32 px-2 font-semibold"
                            aria-label={toolbarText('symbol', { symbol })} title={toolbarText('symbol', { symbol })} onClick={startSymbolSearch}>
                            <Search className="size-4" aria-hidden /><bdi className="truncate">{symbol}</bdi>
                        </button>
                        {bars && <button type="button" className="icon-btn aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                            aria-pressed={!!comparisonSymbol} aria-label={toolbarText('compare')} title={toolbarText('compare')}
                            onClick={() => setComparisonOpen(true)}><Plus className="size-4" aria-hidden /></button>}
                        <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-line" />
                        <div role="group" aria-label={t('intervals')} className="flex shrink-0 items-center gap-0.5">
                            {favorites.map((value) => (
                                <button key={value} type="button" aria-pressed={interval === value}
                                    className="btn btn-ghost h-8 px-1.5 text-[13px] aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                                    onClick={() => selectInterval(value)}><bdi>{intervalLabel(value)}</bdi></button>
                            ))}
                            <DropdownMenu>
                                <DropdownMenuTrigger className="btn btn-ghost h-8 gap-0.5 px-1.5 text-[13px]"
                                    aria-label={toolbarText('interval', { interval: intervalLabel(interval) })}>
                                    {!favorites.includes(interval) && <bdi>{intervalLabel(interval)}</bdi>}
                                    <ChevronDown className="size-4" aria-hidden />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="start" className="min-w-36" container={fullscreen ? frame.current : undefined}>
                                    <DropdownMenuLabel>{t('intervals')}</DropdownMenuLabel>
                                    {CHART_INTERVALS.map((value) => <div key={value} className="flex" role="presentation">
                                        <DropdownMenuItem className="flex-1" onSelect={() => selectInterval(value)}>
                                            <bdi>{intervalLabel(value)}</bdi>{interval === value && <span aria-hidden className="ms-auto">✓</span>}
                                        </DropdownMenuItem>
                                        <DropdownMenuCheckboxItem className="w-9 px-2 [&>span:first-child]:hidden" checked={favorites.includes(value)} aria-label={toolbarText('favorite', { interval: intervalLabel(value) })}
                                            onCheckedChange={() => toggleFavorite(value)} onSelect={(event) => event.preventDefault()}>
                                            <Star aria-hidden className={favorites.includes(value) ? 'fill-current text-brand-ink' : 'text-faint'} />
                                        </DropdownMenuCheckboxItem>
                                    </div>)}
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </div>
                        {bars && <DropdownMenu>
                            <DropdownMenuTrigger className="icon-btn" aria-label={toolbarText('chartType')} title={toolbarText('chartType')}>
                                <CandlestickChart className="size-4" aria-hidden />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start" container={fullscreen ? frame.current : undefined}>
                                <DropdownMenuLabel>{toolbarText('chartType')}</DropdownMenuLabel>
                                <DropdownMenuRadioGroup value={chartType === 'candles' ? candleStyle : chartType} onValueChange={(value) => {
                                    if (value === 'hollow' || value === 'solid') { setChartType('candles'); updateCandleStyle(value); }
                                    else if (value === 'line' || value === 'bars') setChartType(value);
                                }}>
                                    <DropdownMenuRadioItem value="solid">{t('candleStyle.solid')}</DropdownMenuRadioItem>
                                    <DropdownMenuRadioItem value="hollow">{t('candleStyle.hollow')}</DropdownMenuRadioItem>
                                    <DropdownMenuRadioItem value="bars">{toolbarText('bars')}</DropdownMenuRadioItem>
                                    <DropdownMenuRadioItem value="line">{toolbarText('line')}</DropdownMenuRadioItem>
                                </DropdownMenuRadioGroup>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={() => setIntradayDate('')}>{intradayTitle(locale)}</DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>}
                        <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-line" />
                        {!useEmbed && renderIndicatorMenu(fullscreen ? frame.current : null)}
                        <button ref={intradayTrigger} type="button" aria-haspopup="dialog"
                            className="btn btn-ghost h-8 shrink-0 px-2 text-[13px]" onClick={() => setIntradayDate('')}>
                            {intradayTitle(locale)}
                        </button>
                        {bars && hasFmpQuotes(symbol) && <CreateAlertModal symbol={symbol} currentPrice={bars.at(-1)?.close}
                            currency={chartCurrency} container={fullscreen ? frame.current : undefined}>
                            <button type="button" className="icon-btn" aria-label={symbolToolbar('setAlert')} title={symbolToolbar('setAlert')}>
                                <Bell aria-hidden className="size-4" />
                            </button>
                        </CreateAlertModal>}
                        {bars && <>
                            <button type="button" className="icon-btn" disabled={drawingsLocked || !displayedDrawings.past.length}
                                aria-label={toolbarText('undoDrawing')} title={toolbarText('undoDrawing')} onClick={() => reviseDrawing('undo')}>
                                <Undo2 aria-hidden className="size-4" />
                            </button>
                            <button type="button" className="icon-btn" disabled={drawingsLocked || !displayedDrawings.future.length}
                                aria-label={toolbarText('redoDrawing')} title={toolbarText('redoDrawing')} onClick={() => reviseDrawing('redo')}>
                                <Redo2 aria-hidden className="size-4" />
                            </button>
                        </>}
                        <div className="ms-auto flex flex-wrap items-center gap-0.5">
                            {bars && <button type="button" className="btn btn-ghost h-8 px-2.5 text-[13px]" disabled={interval!=='1d'&&interval!=='1w'}
                                title={interval==='1d'||interval==='1w'?'AI K-line analysis':'AI analysis supports daily and weekly candles'}
                                aria-pressed={aiOpen} onClick={()=>setAiOpen(v=>!v)}>AI ✦</button>}
                            {bars && <DropdownMenu>
                                <DropdownMenuTrigger className="icon-btn" aria-label={toolbarText('layouts')} title={toolbarText('layouts')}>
                                    <LayoutGrid className="size-4" aria-hidden />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" container={fullscreen ? frame.current : undefined}>
                                    <DropdownMenuLabel>{toolbarText('layouts')}</DropdownMenuLabel>
                                    {LAYOUT_SLOTS.map((slot) => (
                                        <DropdownMenuItem key={slot} onSelect={() => loadLayout(slot)} disabled={!layouts[slot]}>
                                            {toolbarText('loadLayout', { slot })}
                                        </DropdownMenuItem>
                                    ))}
                                    <DropdownMenuSeparator />
                                    {LAYOUT_SLOTS.map((slot) => (
                                        <DropdownMenuItem key={slot} onSelect={() => saveLayout(slot)}>
                                            {toolbarText('saveLayout', { slot })}
                                        </DropdownMenuItem>
                                    ))}
                                </DropdownMenuContent>
                            </DropdownMenu>}
                            {!extraInterval && (plotted.length > 0||aiSegments.some(s=>s.signal)) && <button type="button" aria-pressed={showSignals}
                                className={`btn btn-ghost h-8 px-2.5 text-[13px] ${showSignals ? 'is-on' : ''}`}
                                onClick={() => setShowSignals((enabled) => !enabled)}>{signalText('show')}</button>}
                            {!extraInterval && bars && events.length > 0 && <button type="button" aria-pressed={showEvents}
                                className={`btn btn-ghost h-8 px-2.5 text-[13px] ${showEvents ? 'is-on' : ''}`}
                                onClick={() => setShowEvents((enabled) => !enabled)}>{fundamentalText('toggleEvents')}</button>}
                            {!extraInterval && bars && (!!patterns?.length||aiHistory.data.enabled) && <DropdownMenu>
                                <DropdownMenuTrigger asChild><button type="button" className="btn btn-ghost h-8 px-2.5 text-[13px]">▧ Chart overlays {Number(showPatterns)+Number(showAiLevels&&aiHistory.data.enabled)} ▾</button></DropdownMenuTrigger>
                                <DropdownMenuContent align="end" container={fullscreen ? frame.current : undefined}>
                                    <DropdownMenuLabel>图表标注</DropdownMenuLabel>
                                    <DropdownMenuCheckboxItem checked={showPatterns} onCheckedChange={setPatternVisibility}>{patternText('toggle')} / K线形态</DropdownMenuCheckboxItem>
                                    {aiHistory.data.enabled&&<><DropdownMenuCheckboxItem checked={showAiLevels} onCheckedChange={setShowAiLevels}>AI 关键价位</DropdownMenuCheckboxItem>
                                    <DropdownMenuSeparator/><DropdownMenuLabel>形态显示样式</DropdownMenuLabel>
                                    <DropdownMenuRadioGroup value={aiPatternDisplay} onValueChange={v=>{setAiPatternDisplay(patternDisplayMode(v));setAiPatternFocus(null);}}>
                                        <DropdownMenuRadioItem value="structure-fill">结构轮廓 + 色块</DropdownMenuRadioItem>
                                        <DropdownMenuRadioItem value="structure">仅结构轮廓</DropdownMenuRadioItem>
                                        <DropdownMenuRadioItem value="bounds">仅上下界（旧版）</DropdownMenuRadioItem>
                                    </DropdownMenuRadioGroup>
                                    <DropdownMenuCheckboxItem checked={aiPatternNodes} onCheckedChange={setAiPatternNodes} disabled={aiPatternDisplay==='bounds'}>显示转折点</DropdownMenuCheckboxItem>
                                    <DropdownMenuSeparator/><div className="p-2 text-xs">色块透明度 <input aria-label="AI level opacity" type="range" min="10" max="35" value={aiOpacity} onChange={e=>setAiOpacity(Number(e.target.value))}/></div>
                                    <DropdownMenuItem onSelect={()=>{setHiddenAiLevels([]);setAiOpacity(17);setShowAiLevels(true);setPatternVisibility(true);setAiPatternDisplay(DEFAULT_PATTERN_DISPLAY);setAiPatternNodes(true);setAiPatternFocus(null);}}>重置图层</DropdownMenuItem></>}
                                </DropdownMenuContent>
                            </DropdownMenu>}
                            {bars && (
                                <DropdownMenu>
                                    <DropdownMenuTrigger className="icon-btn" aria-label={t('chartSettings')} title={t('chartSettings')}>
                                        <Settings aria-hidden className="size-4" />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" container={fullscreen ? frame.current : undefined}>
                                        <DropdownMenuLabel>{t('candleStyle.label')}</DropdownMenuLabel>
                                        <DropdownMenuRadioGroup value={chartType === 'candles' ? candleStyle : ''} onValueChange={(value) => { setChartType('candles'); updateCandleStyle(value); }}>
                                            <DropdownMenuRadioItem value="hollow">{t('candleStyle.hollow')}</DropdownMenuRadioItem>
                                            <DropdownMenuRadioItem value="solid">{t('candleStyle.solid')}</DropdownMenuRadioItem>
                                        </DropdownMenuRadioGroup>
                                        <DropdownMenuLabel>{t('priceScale.label')}</DropdownMenuLabel>
                                        <DropdownMenuRadioGroup value={effectivePriceScale} onValueChange={updatePriceScale}>
                                            <DropdownMenuRadioItem value="linear">{t('priceScale.linear')}</DropdownMenuRadioItem>
                                            <DropdownMenuRadioItem value="logarithmic" disabled={!supportsLogPrice}>
                                                {t('priceScale.logarithmic')}
                                            </DropdownMenuRadioItem>
                                        </DropdownMenuRadioGroup>
                                        {!supportsLogPrice && <p className="max-w-52 px-2 py-1 text-xs text-faint">{t('priceScale.positiveOnly')}</p>}
                                        {portfolio && <>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuLabel>{t('ibkrLayers.label')}</DropdownMenuLabel>
                                            <DropdownMenuCheckboxItem checked={showIbkrTrades}
                                                disabled={!['1d','1w','1M','1y'].includes(interval)}
                                                onCheckedChange={value => setShowIbkrTrades(value === true)}
                                                onSelect={event => event.preventDefault()}>
                                                {t('ibkrLayers.trades')}
                                            </DropdownMenuCheckboxItem>
                                            <DropdownMenuCheckboxItem checked={showIbkrCost}
                                                disabled={!portfolio.costLineAllowed || portfolio.currency !== chartCurrency || splitAfterReport}
                                                onCheckedChange={value => setShowIbkrCost(value === true)}
                                                onSelect={event => event.preventDefault()}
                                                title={t('ibkrLayers.costHint')}>
                                                {t('ibkrLayers.costLine')}
                                            </DropdownMenuCheckboxItem>
                                        </>}
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            )}
                            {bars && <button type="button" className="icon-btn" aria-label={toolbarText('snapshot')}
                                title={toolbarText('snapshot')} onClick={() => chartSnapshot.current?.()}>
                                <Camera aria-hidden className="size-4" />
                            </button>}
                            {(bars || fullscreen) && <button type="button" className="icon-btn"
                                aria-label={fullscreenLabel} title={fullscreenLabel}
                                onClick={() => {
                                    if (fullscreen) void document.exitFullscreen().catch(() => {});
                                    else void frame.current?.requestFullscreen?.().catch(() => {});
                                }}>
                                {fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
                            </button>}
                        </div>
                    </div>
                    {aiOpen&&bars&&(interval==='1d'||interval==='1w')&&<ChartAiAnalysisPanel key={aiKey} simulation={simulation} onSimulation={changeSimulation} symbol={symbol} timeframe={interval} history={aiHistory} version={aiVersion??null} mode={aiMode} onMode={changeAiMode} patternFilter={aiPatternFilter} onPatternFilter={setAiPatternFilter} patternVisibility={aiPatternVisibility} patternFocus={aiPatternFocus} onPatternFocus={setAiPatternFocus} onTogglePattern={(key,visible)=>setAiPatternVisibility(prev=>({...prev,[key]:visible}))} visibleLevels={hiddenAiLevels} onToggleLevel={key=>setHiddenAiLevels(prev=>prev.includes(key)?prev.filter(k=>k!==key):[...prev,key])}
                        onPattern={p=>{setSavedAiPatterns(prev=>[p,...prev.filter(x=>x.id!==p.id)]);setPatternId(p.id);setPatternVisibility(true);}}
                        onSignal={p=>{setSavedAiSignals(prev=>[p,...prev.filter(x=>x.id!==p.id)]);setShowSignals(true);setSelected(p.id);}}/>}
                    {comparisonOpen && <ChartCompare symbol={symbol} value={comparisonSymbol} container={fullscreen ? frame.current : undefined}
                        onClose={() => setComparisonOpen(false)} onApply={(value) => { setComparisonSymbol(value); setComparisonOpen(false); }} />}
                    {comparisonSymbol && <div role="status" className="shrink-0 px-2 py-1 text-xs text-faint">
                        {comparisonPoints.length > 1 ? toolbarText('compareLegend', { symbol, other: comparisonSymbol })
                            : matchingBenchmark === 'failed' ? toolbarText('compareFailed', { symbol: comparisonSymbol })
                                : matchingBenchmark ? toolbarText('compareUnavailable', { symbol: comparisonSymbol })
                            : toolbarText('compareLoading', { symbol: comparisonSymbol })}
                    </div>}
                    {intradayDate !== null && <IntradaySession key={intradayDate} symbol={symbol} initialDate={intradayDate}
                        container={fullscreen ? frame.current : undefined} onClose={() => setIntradayDate(null)}
                        onRestoreFocus={() => intradayTrigger.current?.focus()} />}
                    {activeIndicatorSettings && <IndicatorSettings key={activeIndicatorSettings}
                        indicator={activeIndicatorSettings} title={indicatorSettingsTitle(activeIndicatorSettings)}
                        parameters={indicatorParameters}
                        container={fullscreen ? frame.current : undefined}
                        onClose={() => setActiveIndicatorSettings(undefined)} onSave={saveIndicatorParameters}
                        onRestoreFocus={() => indicatorTrigger.current?.focus()} />}
                    {!studies || (extraInterval && !result) ? (
                        <div role="status" className="grid h-[560px] place-items-center text-sm text-faint group-[:fullscreen]:flex-1">
                            {t('loadingHistory')}
                        </div>
                    ) : bars ? (
                        <CandleHistoryChart key={interval} bars={bars} interval={interval} timeZone={activeHistory?.timeZone}
                            studies={indicatorsHidden ? [] : priceStudies} indicatorParameters={indicatorParameters} volumeVisible={volumeVisible}
                            hasIndicators={!!studies.length} indicatorsHidden={indicatorsHidden}
                            onHideIndicators={() => setIndicatorsHidden(!indicatorsHidden)}
                            onRemoveIndicators={() => {
                                setStudies([]);
                                setIndicatorsHidden(false);
                                try { localStorage.setItem(STORAGE_KEY, '[]'); } catch { /* optional storage */ }
                            }}
                            logarithmicPriceScale={effectivePriceScale === 'logarithmic'} hollowCandles={candleStyle === 'hollow'}
                            currency={chartCurrency} portfolioMarkers={stockMarkers} portfolioCost={ibkrCost} portfolioFocus={interval==='1d'?focusTrade:undefined} signalGroups={showSignals ? activeGroups : noSignalGroups}
                            selectedId={selectedId} onSelectSignal={setSelected} eventGroups={chartEvents} earningsGroups={earningsGroups} corporateActionGroups={corporateActionGroups} patternDrawing={patternDrawing} aiSegments={simulation&&aiVersion?.snapshot.source!==activeHistory?.source?[]:aiSegments} showAiPatterns={showPatterns} showAiLevels={showAiLevels} showAiSignals={showSignals} aiOpacity={aiOpacity/100} aiPatternDisplay={aiPatternDisplay} aiPatternNodes={aiPatternNodes} aiPatternFocus={aiPatternFocus} onAiPatternFocus={setAiPatternFocus}
                            drawings={displayedDrawings.current} onDrawingsChange={updateDrawings}
                            drawingsLocked={drawingsLocked} onDrawingsLockChange={onDrawingsLockChange}
                            syncDrawings={syncDrawings} onSyncDrawings={toggleDrawingSync}
                            chartType={chartType} comparisonPoints={comparisonPoints} comparisonSymbol={comparisonSymbol}
                            snapshotRef={chartSnapshot} symbolForSnapshot={symbol} toolbarContainer={fullscreen ? frame.current : undefined}
                            onLoadOlder={olderHistory.status === ChartHistoryStatus.Ready ? olderHistory.loadOlder : undefined}
                            historyComplete={olderHistory.status === ChartHistoryStatus.Complete}
                            onOpenIntraday={interval === '1d' ? setIntradayDate : undefined}
                            historyNotice={historyNotice} />
                    ) : useEmbed ? (
                        // The widget is a fallback for symbols without candle history. Only one chart is mounted.
                        <TradingViewWidget scriptUrl={scriptUrl}
                            config={{ ...CANDLE_CHART_WIDGET_CONFIG(tvSymbol, locale), interval: interval === '1w' ? 'W' : 'D', studies: indicatorsHidden ? [] : widgetStudies }}
                            height={CHART_HEIGHT} allowExpand={!fullscreen}
                            chartHeader={{
                                title: t('title'),
                                actionsLabel: t('toolbarActions'),
                                renderActions: (container) => renderIndicatorMenu(container ?? (fullscreen ? frame.current : null)),
                                workspace: { openLabel: t('drawingWorkspace'), closeLabel: t('exitDrawingWorkspace') },
                                fullChartLink: { href: tradingViewFullChartUrl(tvSymbol), label: t('fullDrawingTools') },
                            }} />
                    ) : (
                        <div className="empty-state min-h-[320px] py-14 text-center group-[:fullscreen]:flex-1">
                            <span className="empty-icon"><CandlestickChart className="size-5" /></span>
                            {extraInterval ? <>
                                <p role="status">{t(result === 'failed' ? 'historyFailed' : 'intervalUnavailable', { interval: intervalLabel(interval) })}</p>
                                <button type="button" className="btn btn-ghost mt-2"
                                    onClick={() => setExtraHistory((previous) => ({ ...previous, [extraInterval]: undefined }))}>
                                    {t('retryHistory')}
                                </button>
                            </> : <>
                                <h3>{pageText('chartUnavailableTitle')}</h3>
                                <p className="max-w-80 text-[13px]">{pageText('chartUnavailableBody', { exchange: tvSymbol.split(':')[0] })}</p>
                                <a href={tradingViewSymbolUrl(tvSymbol)} target="_blank" rel="noopener noreferrer" className="btn btn-ghost mt-2">
                                    {pageText('openOnTradingView')}
                                </a>
                            </>}
                        </div>
                    )}
                    {!bars && <FundamentalEventPreview />}
                </div>
            </Panel>
            {!indicatorsHidden && hasFmpCompanyData(symbol) && studies?.includes(ANALYST_EPS_STUDY.id)
                && <AnalystEpsPanel key={symbol} symbol={symbol} />}
            {[...new Set(activeExternal.map(study=>study.group))].map(group => (
                <ExternalStudyPanels key={group+':'+(group === 'dow' ? 'DJI' : symbol)} symbol={symbol} group={group}
                    studies={activeExternal.filter(study=>study.group === group)} />
            ))}
            {activeBreadth.length > 0 && <div className={`grid min-w-0 gap-3 ${activeBreadth.length > 1 ? 'xl:grid-cols-2' : ''}`}>
                {activeBreadth.map(({ id, labelKey, symbol: breadthSymbol }) => (
                    <Panel key={id} title={t(`indicators.${labelKey}`)} sub={t('breadthExplanation')}
                        action={<a href={tradingViewSymbolUrl(breadthSymbol)} target="_blank" rel="noopener noreferrer"
                            className="btn btn-ghost shrink-0 text-xs">{pageText('openOnTradingView')}</a>}>
                        <TradingViewWidget scriptUrl={scriptUrl} height={280} config={{
                            ...CANDLE_CHART_WIDGET_CONFIG(breadthSymbol, locale),
                            interval: '1D', style: 3, range: '6M', details: false,
                            disabled_features: ['use_localstorage_for_settings'],
                            hide_side_toolbar: true, hide_volume: true,
                        }} />
                    </Panel>
                ))}
            </div>}
            {showPatterns && <ChartPatternPanel patterns={patterns} selection={daily ? {
                pattern: selectedPattern,
                onSelect: selectPattern,
                candlesAvailable: matchingDrawings.length === selectedPattern?.drawings.length,
                currencyMatches: currencyMatches || !selectedPattern?.drawings.some(({ type }) => type !== 'candle_range'),
            } : undefined} />}
            <TradeSignalPanel signals={unplotted} />
        </>
    );
}
