import type { ChartBar } from '@/lib/chart-bars';
import type { TradeSignal } from '@/lib/services/trade-signals';

export type ChartSignalGroup = { bar: ChartBar; signals: TradeSignal[] };
export type ChartSignalInterval = '1d' | '1w';

export function groupChartSignals(bars: ChartBar[], signals: TradeSignal[], interval: ChartSignalInterval) {
    const byTime = new Map(bars.map((bar) => [bar.time, bar]));
    const groups = new Map<string, ChartSignalGroup>();
    for (const signal of signals) {
        if (signal.timeframe !== interval || !signal.barTime) continue;
        const bar = byTime.get(signal.barTime);
        if (!bar) continue;
        const group = groups.get(bar.time);
        if (group) group.signals.push(signal);
        else groups.set(bar.time, { bar, signals: [signal] });
    }
    return [...groups.values()];
}

export const SIGNAL_STYLES = {
    BUY: { icon: '▲', color: '#64dfbe', background: '#102824', border: '#308b78' },
    SELL: { icon: '▼', color: '#ff98a0', background: '#301d27', border: '#a14a59' },
    HOLD: { icon: '●', color: '#ced6e4', background: '#252e3d', border: '#68788f' },
} as const;

export const SIGNAL_LEVELS = [
    { field: 'entryPrice', color: '#8bb4fa' },
    { field: 'stopLoss', color: '#ff98a0' },
    { field: 'takeProfit', color: '#64dfbe' },
] as const;
