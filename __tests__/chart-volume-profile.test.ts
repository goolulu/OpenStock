import { describe, expect, it } from 'vitest';
import { calculateVolumeProfile } from '@/lib/chart-volume-profile';

describe('calculateVolumeProfile', () => {
    it('allocates each candle once and derives levels from the combined volume', () => {
        const profile = calculateVolumeProfile([
            { time: '2026-11-02', open: 10, high: 34, low: 10, close: 34, volume: 240 },
            { time: '2026-11-03', open: 19.75, high: 20, low: 19, close: 19.25, volume: 80 },
        ])!;
        const rowVolume = ({ upVolume, downVolume }: (typeof profile.rows)[number]) => upVolume + downVolume;
        expect(profile.rows.reduce((sum, row) => sum + rowVolume(row), 0)).toBeCloseTo(320);
        expect(profile.rows[9]).toEqual({ low: 19, high: 20, upVolume: 10, downVolume: 80 });
        expect(profile.pointOfControl).toBe(19.5);
        expect(profile.peakVolume).toBe(90);
        const included = profile.rows.filter(({ low, high }) => low >= profile.valueAreaLow && high <= profile.valueAreaHigh);
        expect(included.reduce((sum, row) => sum + rowVolume(row), 0)).toBeGreaterThanOrEqual(320 * 0.7);
    });

    it('keeps a flat candle in one row and skips candles without usable volume', () => {
        const flat = { time: '2026-11-02', open: 20, high: 20, low: 20, close: 20 };
        const missing = { time: '2026-11-03', open: 39, high: 40, low: 35, close: 37 };
        expect(calculateVolumeProfile([{ ...flat, volume: 0 }, missing])).toBeUndefined();
        expect(calculateVolumeProfile([{ ...flat, volume: 120 }, missing])).toMatchObject({
            rows: [{ low: 20, high: 20, upVolume: 120, downVolume: 0 }],
            pointOfControl: 20,
            valueAreaLow: 20,
            valueAreaHigh: 20,
        });
    });
});
