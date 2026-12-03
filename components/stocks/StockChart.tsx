'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { CandlestickChart, Maximize2, Minimize2, Search, Settings, SlidersHorizontal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import TradingViewWidget from "@/components/TradingViewWidget";
import Panel from "@/components/Panel";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CANDLE_CHART_WIDGET_CONFIG } from "@/lib/constants";
import { CHART_INTERVALS, chartWeekStartsOn, isExtraChartInterval, weeklyChartBars, type ChartInterval, type ExtraChartInterval } from "@/lib/chart-bars";
import { groupChartSignals, type ChartSignalGroup } from "@/lib/chart-signals";
import type { ChartHistory } from "@/lib/services/chart-history";
import { isChartEmbeddable, tradingViewFullChartUrl, tradingViewSymbolUrl } from "@/lib/utils";
import TradeSignalPanel from "@/components/stocks/TradeSignalPanel";
import { FundamentalEventPreview, useFundamentals } from "@/components/stocks/FundamentalResearch";
import { groupChartEvents, type ChartEventGroup } from "@/lib/chart-fundamentals";
import { ChartHistoryStatus, useChartHistoryPages } from '@/hooks/useChartHistoryPages';
import type { TradeSignal } from "@/lib/services/trade-signals";
import type { ChartPattern } from "@/lib/chart-patterns";
import IntradaySession, { intradayTitle } from "@/components/stocks/IntradaySession";
import IndicatorSettings, { type IndicatorSettingsName } from "@/components/stocks/IndicatorSettings";
import { DEFAULT_INDICATOR_PARAMETERS, normalizeIndicatorParameters, type IndicatorParameters } from "@/lib/chart-indicator-parameters";
import ChartPatternPanel from "@/components/stocks/ChartPatternPanel";
import type { ManualChartDrawing } from "@/components/stocks/chart-drawing-primitive";

const CandleHistoryChart = dynamic(() => import('@/components/stocks/CandleHistoryChart'), {
    ssr: false,
    loading: () => <div className="h-[560px] group-[:fullscreen]:flex-1" />,
});

// The free embed can't save indicators added inside it, so the ones picked here are kept per browser and
// passed in as `studies` on every chart. Each id was checked on a live advanced-chart embed.
const INDICATORS = [
    { id: 'STD;SMA', labelKey: 'sma' },
    { id: 'STD;EMA', labelKey: 'ema' },
    { id: 'STD;Bollinger_Bands', labelKey: 'bollingerBands' },
    { id: 'STD;VWAP', labelKey: 'vwap' },
    { id: 'STD;RSI', labelKey: 'rsi' },
    { id: 'STD;MACD', labelKey: 'macd' },
    { id: 'STD;Stochastic', labelKey: 'stochastic' },
    { id: 'STD;Average_True_Range', labelKey: 'atr' },
] as const;
// These provider series already measure index constituents above their own daily SMA 200.
const BREADTH_INDICATORS = [
    { id: 'BREADTH_NDX', labelKey: 'nasdaqBreadth', symbol: 'INDEX:NDTH', aliases: 'ndx qqq nasdaq 100 breadth sma200 ma200 participation 納指 纳指 參與度 参与度' },
    { id: 'BREADTH_SPX', labelKey: 'sp500Breadth', symbol: 'INDEX:S5TH', aliases: 'spx spy s&p 500 sp500 breadth sma200 ma200 participation 標普 标普 參與度 参与度' },
] as const;
const STUDIES = [...INDICATORS, ...BREADTH_INDICATORS] as const;
type StudyId = (typeof STUDIES)[number]['id'];
const STORAGE_KEY = 'openstock:chart-indicators';
const CANDLE_STYLE_STORAGE_KEY = 'openstock:chart-candle-style';
const PRICE_SCALE_STORAGE_KEY = 'openstock:chart-price-scale';
const PARAMETERS_STORAGE_KEY = 'openstock:chart-indicator-parameters';
const CHART_HEIGHT = 560;
const noSignalGroups: ChartSignalGroup[] = [];
const noEventGroups: ChartEventGroup[] = [];
const noDrawings: ManualChartDrawing[] = [];

const readSaved = (): StudyId[] => {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
        return Array.isArray(saved) ? STUDIES.map((i) => i.id).filter((id) => saved.includes(id)) : [];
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
};

type HistoryResult = ChartHistory | 'unavailable' | 'failed';

export default function StockChart({ symbol, tvSymbol, scriptUrl, history, signals, patterns }: Props) {
    const t = useTranslations('StockChart');
    const pageText = useTranslations('StockPage');
    const tw = useTranslations('TradingViewWidget');
    const signalText = useTranslations('TradeSignals');
    const fundamentalText = useTranslations('Fundamentals');
    const patternText = useTranslations('ChartPatterns');
    const { events, showEvents, setShowEvents } = useFundamentals();
    const locale = useLocale();
    // null until the browser's saved list is read, so the chart mounts once with the right indicators
    const [studies, setStudies] = useState<StudyId[] | null>(null);
    const [indicatorParameters, setIndicatorParameters] = useState(DEFAULT_INDICATOR_PARAMETERS);
    const [priceScale, setPriceScale] = useState<'linear' | 'logarithmic'>('linear');
    const [candleStyle, setCandleStyle] = useState<'solid' | 'hollow'>('hollow');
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
        try {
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
        } catch {
            // Keep the settings active for the current chart even if they cannot be saved.
        }
    };
    const [intradayDate, setIntradayDate] = useState<string | null>(null);
    const intradayTrigger = useRef<HTMLButtonElement>(null);
    const [interval, setInterval] = useState<ChartInterval>('1d');
    const [extraHistory, setExtraHistory] = useState<Partial<Record<ExtraChartInterval, HistoryResult>>>({});
    const [drawings, setDrawings] = useState<Partial<Record<ChartInterval, ManualChartDrawing[]>>>({});
    const frame = useRef<HTMLDivElement>(null);
    const [fullscreen, setFullscreen] = useState(false);
    const [showSignals, setShowSignals] = useState(true);
    const [showPatterns, setShowPatterns] = useState(true);
    const [patternId, setPatternId] = useState<string>();
    const [selected, setSelected] = useState<string | null>();
    const extraInterval = isExtraChartInterval(interval) ? interval : undefined;
    const result = extraInterval ? extraHistory[extraInterval] : undefined;
    const extraSeed = typeof result === 'object' ? result : undefined;
    const dailyPages = useChartHistoryPages(symbol, '1d', history);
    const extraPages = useChartHistoryPages(symbol, extraInterval, extraSeed);
    const daily = dailyPages.bars;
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
        setDrawings((previous) => ({ ...previous, [interval]: next }));
        console.debug('[StockChart] Updated drawings.', { symbol, interval, count: next.length });
    }, [interval, symbol]);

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
    const selectedPattern = patterns?.find((pattern) => pattern.timeframe === interval && pattern.id === patternId)
        ?? patterns?.find((pattern) => pattern.timeframe === interval);
    const chartCurrency = activeHistory?.currency;
    const currencyMatches = !!chartCurrency && selectedPattern?.currency === chartCurrency;
    const matchingDrawings = useMemo(() => {
        if (!selectedPattern || !bars) return [];
        const times = new Set(bars.map(({ time }) => time));
        return selectedPattern.drawings.filter((drawing) => drawing.type === 'trend_line'
            ? times.has(drawing.start.time) && times.has(drawing.end.time)
            : times.has(drawing.startTime) && times.has(drawing.endTime));
    }, [bars, selectedPattern]);
    const patternDrawing = useMemo(() => {
        if (!selectedPattern || !showPatterns) return undefined;
        const drawings = matchingDrawings.filter(({ type }) => type === 'candle_range' || currencyMatches);
        return drawings.length ? { id: selectedPattern.id, drawings } : undefined;
    }, [selectedPattern, showPatterns, matchingDrawings, currencyMatches]);

    const selectInterval = (value: ChartInterval) => {
        if (interval === value) return;
        setInterval(value);
        setSelected(undefined);
    };

    const selectPattern = (id: string) => {
        const pattern = patterns?.find((entry) => entry.id === id);
        if (!pattern) return;
        setPatternId(id);
        selectInterval(pattern.timeframe);
    };

    const toggle = (id: StudyId) => {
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
    const activeBreadth = BREADTH_INDICATORS.filter(({ id }) => studies?.includes(id));
    const searchTerms = indicatorQuery.toLocaleLowerCase(locale).trim().split(/\s+/).filter(Boolean);
    const filteredIndicators = STUDIES.filter((entry) => {
        const { id, labelKey } = entry;
        const names = 'aliases' in entry ? entry.aliases : id.slice(4).replaceAll('_', ' ');
        const searchable = `${t(`indicators.${labelKey}`)} ${labelKey} ${names}`.toLocaleLowerCase(locale);
        return searchTerms.every((term) => searchable.includes(term));
    });

    const renderIndicatorMenu = (portalContainer: HTMLDivElement | null) => (
        <DropdownMenu onOpenChange={(open) => { if (!open) setIndicatorQuery(''); }}>
            <DropdownMenuTrigger
                ref={!useEmbed ? indicatorTrigger : undefined}
                aria-label={t('indicatorsButton')}
                title={t('indicatorsButton')}
                className="btn btn-ghost h-8 px-2.5 text-[13px] focus-visible:outline-2 data-[state=open]:bg-hover"
                disabled={studies === null || (!bars && !useEmbed)}
            >
                <SlidersHorizontal aria-hidden />
                <span className="max-sm:sr-only">{t('indicatorsButton')}</span>
                {studies?.length ? <span aria-hidden className="num text-brand-ink">{studies.length}</span> : null}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56" container={portalContainer}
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
                        <DropdownMenuCheckboxItem className="min-w-0 grow" checked={studies?.includes(entry.id) ?? false}
                            onCheckedChange={() => toggle(entry.id)} onSelect={(event) => event.preventDefault()}>
                            {t(`indicators.${entry.labelKey}`)}
                        </DropdownMenuCheckboxItem>
                        {!('symbol' in entry) && !useEmbed && bars && (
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
                <div ref={frame} className="tv-frame group flex flex-col [&:fullscreen]:h-dvh [&:fullscreen]:rounded-none">
                    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-2 py-1.5">
                        <div role="group" aria-label={t('intervals')} className="flex flex-wrap items-center gap-1">
                            <button ref={intradayTrigger} type="button" aria-haspopup="dialog"
                                className="btn h-8 px-2 text-[13px] text-muted-foreground hover:bg-hover hover:text-foreground"
                                onClick={() => setIntradayDate('')}>{intradayTitle(locale)}</button>
                            {CHART_INTERVALS.map((value) => (
                                <button key={value} type="button" aria-pressed={interval === value}
                                    className="btn h-8 min-w-9 px-1.5 text-[13px] text-muted-foreground hover:bg-hover hover:text-foreground aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                                    onClick={() => selectInterval(value)}>
                                    <bdi>{intervalLabel(value)}</bdi>
                                </button>
                            ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                            {!extraInterval && plotted.length > 0 && <button type="button" aria-pressed={showSignals}
                                className={`btn btn-ghost h-8 px-2.5 text-[13px] ${showSignals ? 'is-on' : ''}`}
                                onClick={() => setShowSignals((enabled) => !enabled)}>{signalText('show')}</button>}
                            {!extraInterval && bars && events.length > 0 && <button type="button" aria-pressed={showEvents}
                                className={`btn btn-ghost h-8 px-2.5 text-[13px] ${showEvents ? 'is-on' : ''}`}
                                onClick={() => setShowEvents((enabled) => !enabled)}>{fundamentalText('toggleEvents')}</button>}
                            {!extraInterval && bars && !!patterns?.length && <button type="button" aria-pressed={showPatterns}
                                className={`btn btn-ghost h-8 px-2.5 text-[13px] ${showPatterns ? 'is-on' : ''}`}
                                onClick={() => setShowPatterns((enabled) => !enabled)}>{patternText('toggle')}</button>}
                            {!useEmbed && renderIndicatorMenu(fullscreen ? frame.current : null)}
                            {bars && (
                                <DropdownMenu>
                                    <DropdownMenuTrigger className="icon-btn" aria-label={t('chartSettings')} title={t('chartSettings')}>
                                        <Settings aria-hidden className="size-4" />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" container={fullscreen ? frame.current : undefined}>
                                        <DropdownMenuLabel>{t('candleStyle.label')}</DropdownMenuLabel>
                                        <DropdownMenuRadioGroup value={candleStyle} onValueChange={updateCandleStyle}>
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
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            )}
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
                            studies={priceStudies} indicatorParameters={indicatorParameters}
                            logarithmicPriceScale={effectivePriceScale === 'logarithmic'} hollowCandles={candleStyle === 'hollow'}
                            currency={chartCurrency} signalGroups={showSignals ? activeGroups : noSignalGroups}
                            selectedId={selectedId} onSelectSignal={setSelected} eventGroups={chartEvents} patternDrawing={patternDrawing}
                            drawings={drawings[interval] ?? noDrawings} onDrawingsChange={updateDrawings}
                            onLoadOlder={olderHistory.status === ChartHistoryStatus.Ready ? olderHistory.loadOlder : undefined}
                            onOpenIntraday={interval === '1d' ? setIntradayDate : undefined}
                            historyNotice={historyNotice} />
                    ) : useEmbed ? (
                        // The widget is a fallback for symbols without candle history. Only one chart is mounted.
                        <TradingViewWidget scriptUrl={scriptUrl}
                            config={{ ...CANDLE_CHART_WIDGET_CONFIG(tvSymbol, locale), interval: interval === '1w' ? 'W' : 'D', studies: priceStudies }}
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
