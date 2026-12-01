'use client';

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { SlidersHorizontal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import TradingViewWidget from "@/components/TradingViewWidget";
import Panel from "@/components/Panel";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CANDLE_CHART_WIDGET_CONFIG } from "@/lib/constants";
import { chartWeekStartsOn, weeklyChartBars, type ChartBar } from "@/lib/chart-bars";
import { groupChartSignals, type ChartSignalInterval, type ChartSignalGroup } from "@/lib/chart-signals";
import TradeSignalPanel from "@/components/stocks/TradeSignalPanel";
import { FundamentalEventPreview, useFundamentals } from "@/components/stocks/FundamentalResearch";
import { groupChartEvents, type ChartEventGroup } from "@/lib/chart-fundamentals";
import type { TradeSignal } from "@/lib/services/trade-signals";
import type { ChartPattern } from "@/lib/chart-patterns";
import ChartPatternPanel from "@/components/stocks/ChartPatternPanel";
const CandleHistoryChart = dynamic(() => import('@/components/stocks/CandleHistoryChart'), {
    ssr: false,
    loading: () => <div className="tv-frame h-[560px]" />,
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
const STORAGE_KEY = 'openstock:chart-indicators';
const CHART_HEIGHT = 560;
const noSignalGroups: ChartSignalGroup[] = [];
const noEventGroups: ChartEventGroup[] = [];

const readSaved = (): string[] => {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
        return Array.isArray(saved) ? INDICATORS.map((i) => i.id).filter((id) => saved.includes(id)) : [];
    } catch {
        return [];
    }
};

type Props = {
    tvSymbol: string;
    scriptUrl: string;
    history?: { bars: ChartBar[]; source: string; currency?: string };
    signals: TradeSignal[] | null;
    patterns: ChartPattern[] | null;
};

export default function StockChart({ tvSymbol, scriptUrl, history, signals, patterns }: Props) {
    const t = useTranslations('StockChart');
    const tw = useTranslations('TradingViewWidget');
    const signalText = useTranslations('TradeSignals');
    const fundamentalText = useTranslations('Fundamentals');
    const patternText = useTranslations('ChartPatterns');
    const { events, showEvents, setShowEvents } = useFundamentals();
    const locale = useLocale();
    // null until the browser's saved list is read, so the chart mounts once with the right indicators
    const [studies, setStudies] = useState<string[] | null>(null);
    useEffect(() => setStudies(readSaved()), []);
    const [interval, setInterval] = useState<ChartSignalInterval>('1d');
    const [showSignals, setShowSignals] = useState(true);
    const [showPatterns, setShowPatterns] = useState(true);
    const [patternId, setPatternId] = useState<string>();
    const [selected, setSelected] = useState<string | null>();
    const daily = history?.bars;
    const weekStart = chartWeekStartsOn(tvSymbol);
    const weekly = useMemo(() => daily && weeklyChartBars(daily, weekStart), [daily, weekStart]);
    const bars = interval === '1d' ? daily : weekly;
    const chartEvents = useMemo(() => daily && showEvents
        ? groupChartEvents(daily, events, interval === '1w', weekStart)
        : noEventGroups, [daily, events, interval, showEvents, weekStart]);
    const groups = useMemo(() => ({
        '1d': daily && signals ? groupChartSignals(daily, signals, '1d') : [],
        '1w': weekly && signals ? groupChartSignals(weekly, signals, '1w') : [],
    }), [daily, weekly, signals]);
    const plotted = [...groups['1d'], ...groups['1w']].flatMap((group) => group.signals);
    const unplotted = signals?.filter((signal) => !plotted.includes(signal)) ?? null;
    const activeGroups = groups[interval];
    const selectedId = selected === undefined ? activeGroups[0]?.signals[0]?.id : selected ?? undefined;
    const selectedPattern = patterns?.find((pattern) => pattern.timeframe === interval && pattern.id === patternId)
        ?? patterns?.find((pattern) => pattern.timeframe === interval);
    const chartCurrency = history?.currency;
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

    const selectPattern = (id: string) => {
        const pattern = patterns?.find((entry) => entry.id === id);
        if (!pattern) return;
        setPatternId(id);
        if (pattern.timeframe !== interval) {
            setInterval(pattern.timeframe);
            setSelected(undefined);
        }
    };

    const toggle = (id: string) => {
        const current = studies ?? [];
        const next = INDICATORS.map((i) => i.id).filter((i) => (i === id ? !current.includes(id) : current.includes(i)));
        setStudies(next);
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* private mode: still applies for this visit */ }
    };

    const menu = (
        <DropdownMenu>
            <DropdownMenuTrigger className="btn btn-ghost h-8 px-2.5 text-[13px]" disabled={!studies}>
                <SlidersHorizontal /> {t('indicatorsButton')}{studies?.length ? <span className="num text-faint">{studies.length}</span> : null}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="text-[12px] font-normal text-faint">{t('keptNote')}</DropdownMenuLabel>
                {INDICATORS.map(({ id, labelKey }) => (
                    <DropdownMenuCheckboxItem key={id} checked={studies?.includes(id) ?? false} onCheckedChange={() => toggle(id)} onSelect={(e) => e.preventDefault()}>
                        {t(`indicators.${labelKey}`)}
                    </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );

    const controls = <div className="flex flex-wrap items-center gap-1">
        {bars && (['1d', '1w'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={interval === value}
                className={`btn h-8 px-2.5 text-[13px] ${interval === value ? 'btn-secondary' : 'btn-ghost'}`}
                onClick={() => { if (interval !== value) { setInterval(value); setSelected(undefined); } }}>
                {t(value === '1d' ? 'daily' : 'weekly')}
            </button>
        ))}
        {plotted.length > 0 && <button type="button" aria-pressed={showSignals}
            className={`btn h-8 px-2.5 text-[13px] ${showSignals ? 'btn-secondary' : 'btn-ghost'}`}
            onClick={() => setShowSignals((enabled) => !enabled)}>{signalText('show')}</button>}
        {events.length > 0 && <button type="button" aria-pressed={showEvents}
            className={`btn h-8 px-2.5 text-[13px] ${showEvents ? 'btn-secondary' : 'btn-ghost'}`}
            onClick={() => setShowEvents((enabled) => !enabled)}>{fundamentalText('toggleEvents')}</button>}
        {bars && !!patterns?.length && <button type="button" aria-pressed={showPatterns}
            className={`btn h-8 px-2.5 text-[13px] ${showPatterns ? 'btn-secondary' : 'btn-ghost'}`}
            onClick={() => setShowPatterns((enabled) => !enabled)}>{patternText('toggle')}</button>}
        {menu}
    </div>;

    return (
        <>
            <Panel title={t('title')} sub={history
                ? t(tvSymbol.startsWith('BINANCE:') ? 'historyReference' : 'historySource', { source: history.source })
                : t('sub')} action={controls}>
                {bars && studies ? (
                    <CandleHistoryChart bars={bars} studies={studies} currency={history?.currency}
                        signalGroups={showSignals ? activeGroups : noSignalGroups}
                        selectedId={selectedId} onSelectSignal={setSelected} eventGroups={chartEvents}
                        patternDrawing={patternDrawing} />
                ) : studies ? (
                    <TradingViewWidget scriptUrl={scriptUrl} config={{ ...CANDLE_CHART_WIDGET_CONFIG(tvSymbol, locale), studies }} height={CHART_HEIGHT} allowExpand
                        labels={{ fullScreen: tw('fullScreen'), exitFullScreen: tw('exitFullScreen'), exitFullScreenHint: tw('exitFullScreenHint') }} />
                ) : (
                    <div className="tv-frame" style={{ height: CHART_HEIGHT }} />
                )}
                {!bars && <FundamentalEventPreview />}
            </Panel>
            {showPatterns && <ChartPatternPanel patterns={patterns} selection={bars ? {
                pattern: selectedPattern,
                onSelect: selectPattern,
                candlesAvailable: matchingDrawings.length === selectedPattern?.drawings.length,
                currencyMatches: currencyMatches || !selectedPattern?.drawings.some(({ type }) => type !== 'candle_range'),
            } : undefined} />}
            <TradeSignalPanel signals={unplotted} />
        </>
    );
}
