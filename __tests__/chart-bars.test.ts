import { describe, expect, it } from 'vitest';
import { fmpChartBars, weeklyChartBars, yahooChartBars } from '@/lib/chart-bars';

describe('historical candles', () => {
    it('sorts and deduplicates provider bars while dropping inconsistent values', () => {
        const data = { open: 100, high: 110, low: 90, close: 105, volume: 1000 };
        const bars = fmpChartBars([
            { ...data, date: '2026-11-30' },
            { ...data, date: '2026-11-28', low: 108 },
            { ...data, date: '2026-11-27' },
            { ...data, date: '2026-11-30', volume: 1500 },
            { ...data, date: '2026-02-31' },
        ]);
        expect(bars.map(({ time, volume }) => [time, volume])).toEqual([['2026-11-27', 1000], ['2026-11-30', 1500]]);
    });

    it('uses the exchange date when a Yahoo daily timestamp falls on a different UTC date', () => {
        const timestamp = Date.parse('2026-11-29T23:00:00Z') / 1000;
        const bars = yahooChartBars({ chart: { result: [{
            timestamp: [timestamp],
            meta: { exchangeTimezoneName: 'Australia/Sydney' },
            indicators: { quote: [{ open: [100], high: [110], low: [99], close: [109] }] },
        }] } });
        expect(bars).toEqual([{ time: '2026-11-30', open: 100, high: 110, low: 99, close: 109 }]);
    });

    it('combines OHLCV in Monday-aligned weeks and preserves missing volume', () => {
        const friday = { time: '2026-11-27', open: 100, high: 110, low: 90, close: 105, volume: 1000 };
        const monday = { time: '2026-11-30', open: 105, high: 115, low: 103, close: 111, volume: 2000 };
        const tuesday = { time: '2026-12-01', open: 111, high: 113, low: 101, close: 106, volume: 1500 };
        const [lastWeek, thisWeek] = weeklyChartBars([friday, monday, tuesday]);
        expect(lastWeek.time).toBe('2026-11-23');
        expect(thisWeek).toEqual({ time: monday.time, open: 105, high: 115, low: 101, close: 106, volume: 3500 });
        expect(weeklyChartBars([monday, { ...tuesday, volume: undefined }])[0].volume).toBeUndefined();
        expect(weeklyChartBars([monday, tuesday], 0)[0].time).toBe('2026-11-29');
    });
});
