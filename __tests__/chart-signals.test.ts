import { describe, expect, it } from 'vitest';
import { groupChartSignals } from '@/lib/chart-signals';
import type { TradeSignal } from '@/lib/services/trade-signals';

const signal = {
    symbol: 'AAPL', direction: 'BUY', timeframe: '1d', analyzedAt: '2026-11-30T20:00:00.000Z',
    createdAt: '2026-11-30T20:30:00.000Z', barTime: '2026-11-27',
    rationale: 'Fixture', entryPrice: undefined, stopLoss: undefined, takeProfit: undefined, currency: undefined,
} as const;

describe('chart signal placement', () => {
    it('groups exact candle dates and keeps legacy, missing and other-period signals out of the group', () => {
        const bar = { time: '2026-11-27', open: 10, close: 12, high: 13, low: 9 };
        const rows: TradeSignal[] = [
            { ...signal, id: 'first' },
            { ...signal, id: 'other-period', timeframe: '1w' },
            { ...signal, id: 'legacy', barTime: undefined },
            { ...signal, id: 'no-candle', barTime: '2026-11-30' },
            { ...signal, id: 'same-bar', direction: 'SELL' },
        ];
        expect(groupChartSignals([bar], rows, '1d')).toEqual([{ bar, signals: [rows[0], rows[4]] }]);
        expect(groupChartSignals([bar], rows, '1w')).toEqual([{ bar, signals: [rows[1]] }]);
    });
});
