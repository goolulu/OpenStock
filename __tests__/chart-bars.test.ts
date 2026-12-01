import { describe, expect, it } from 'vitest';
import {
    calendarChartBars, fmpChartBars, fmpIntradayChartBars, weeklyChartBars, yahooChartBars, yahooIntradayChartBars,
} from '@/lib/chart-bars';

const timestamp = (value: string) => Date.parse(value) / 1000;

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

    it('preserves distinct FMP intraday times and applies the New York summer and winter offsets', () => {
        const data = { open: 100, high: 110, low: 90, close: 105, volume: 1000 };
        const bars = fmpIntradayChartBars([
            { ...data, date: '2026-11-30 09:45:00' },
            { ...data, date: '2026-08-20 09:30:00' },
            { ...data, date: '2026-11-30 09:30:00' },
            { ...data, date: '2026-11-31 09:30:00' },
        ], 'America/New_York');
        expect(bars.map(({ time }) => time)).toEqual([
            timestamp('2026-08-20T13:30:00Z'), timestamp('2026-11-30T14:30:00Z'), timestamp('2026-11-30T14:45:00Z'),
        ]);
    });

    it('groups Yahoo hourly candles by session start and drops the extra quote row', () => {
        const firstSession = timestamp('2026-11-27T14:30:00Z');
        const secondSession = timestamp('2026-11-30T14:30:00Z');
        const latestQuote = secondSession + 15_000;
        const stamps = [firstSession, firstSession + 7200, secondSession + 3600, secondSession + 10_800,
            secondSession + 14_400, latestQuote];
        const json = { chart: { result: [{
            timestamp: stamps,
            meta: {
                exchangeTimezoneName: 'America/New_York', dataGranularity: '1h', regularMarketTime: latestQuote,
                tradingPeriods: [[{ start: firstSession }], [{ start: secondSession }]],
            },
            indicators: { quote: [{
                open: [100, 105, 103, 108, 101, 110], high: [108, 109, 115, 111, 105, 110],
                low: [95, 101, 100, 99, 96, 110], close: [105, 102, 108, 101, 102, 110],
                volume: [10, 20, 30, 40, 50, 0],
            }] },
        }] } };
        expect(yahooIntradayChartBars(json, '1h').bars.map(({ time }) => time)).toEqual(stamps.slice(0, -1));
        expect(yahooIntradayChartBars(json, '4h')).toEqual({
            timeZone: 'America/New_York',
            bars: [
                { time: firstSession, open: 100, high: 109, low: 95, close: 102, volume: 30 },
                { time: secondSession, open: 103, high: 115, low: 99, close: 101, volume: 70 },
                { time: secondSession + 14_400, open: 101, high: 105, low: 96, close: 102, volume: 50 },
            ],
        });
        expect(yahooIntradayChartBars(json, '15m').bars).toEqual([]);
    });

    it('aggregates month and year candles at calendar boundaries', () => {
        const november = { time: '2025-11-28', open: 95, high: 125, low: 90, close: 100, volume: 500 };
        const decemberStart = { time: '2025-12-01', open: 100, high: 110, low: 99, close: 105, volume: 1000 };
        const decemberEnd = { time: '2025-12-31', open: 108, high: 115, low: 105, close: 112, volume: 1500 };
        const january = { time: '2026-01-02', open: 115, high: 118, low: 110, close: 115 };
        const bars = [november, decemberStart, decemberEnd, january];
        expect(calendarChartBars(bars, '1M')).toEqual([
            { ...november, time: '2025-11-01' },
            { time: '2025-12-01', open: 100, high: 115, low: 99, close: 112, volume: 2500 },
            { ...january, time: '2026-01-01' },
        ]);
        expect(calendarChartBars(bars, '1y')).toEqual([
            { time: '2025-01-01', open: 95, high: 125, low: 90, close: 112, volume: 3000 },
            { ...january, time: '2026-01-01' },
        ]);
    });
});
