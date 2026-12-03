import { describe, expect, it } from 'vitest';
import { DEFAULT_INDICATOR_PARAMETERS, normalizeIndicatorParameters, parseEmaPeriods, rollingVwap } from '@/lib/chart-indicator-parameters';

describe('indicator parameters', () => {
    it('defaults missing or invalid preferences without losing valid settings', () => {
        expect(normalizeIndicatorParameters(null)).toEqual(DEFAULT_INDICATOR_PARAMETERS);
        expect(normalizeIndicatorParameters({
            smaPeriod: 50, emaPeriods: [9, -20, 21, 9], atrPeriod: 0, rsiPeriod: 2.5, macdFast: 30,
        })).toMatchObject({ smaPeriod: 50, emaPeriods: [9, 21], atrPeriod: 14, rsiPeriod: 14, macdFast: 12, macdSlow: 26 });
    });

    it('parses distinct integer EMA periods including Chinese commas', () => {
        expect(parseEmaPeriods('9,20，50 9')).toEqual([9, 20, 50]);
        for (const invalid of ['', '0', '1001', '3.5', '9,-1', '1,2,3,4,5,6,7,8,9,10,11']) {
            expect(parseEmaPeriods(invalid)).toBeUndefined();
        }
    });

    it('computes VWAP over only the configured number of candles', () => {
        expect(rollingVwap([10, 20, 30, 100, 200], [1, 3, 1, 0, 0], 2)).toEqual([undefined, 17.5, 22.5, 30, undefined]);
    });
});
