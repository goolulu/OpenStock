import { describe, expect, it } from 'vitest';
import { groupCorporateActions, mergeCorporateActions, normalizeYahooCorporateActions, type ChartCorporateAction } from '@/lib/chart-corporate-actions';
const stamp = (date: string) => Date.parse(date) / 1000;
const bar = (time: string) => ({ time, open: 1, high: 1, low: 1, close: 1 });
describe('Yahoo corporate actions', () => {
    it('uses exchange-local dates, rejects malformed actions, and preserves distinct event kinds', () => {
        const date = stamp('2026-12-07T23:00:00Z');
        const json = { chart: { result: [{ meta: { currency: 'AUD', exchangeTimezoneName: 'Australia/Sydney' }, events: {
            dividends: { a: { date, amount: 0.25 }, b: { date, amount: 0.25 }, c: { date, amount: -1 } },
            splits: { a: { date, numerator: 1, denominator: 10 }, b: { date, numerator: 2, denominator: 0 } },
            capitalGains: { a: { date, amount: 0.1 }, b: { date: 'bad', amount: 1 } },
        } }] } };
        expect(normalizeYahooCorporateActions(json)).toEqual([
            { date: '2026-12-08', kind: 'capitalGain', amount: 0.1, currency: 'AUD' },
            { date: '2026-12-08', kind: 'dividend', amount: 0.25, currency: 'AUD' },
            { date: '2026-12-08', kind: 'split', numerator: 1, denominator: 10 },
        ]);
        expect(normalizeYahooCorporateActions(null)).toEqual([]);
        expect(normalizeYahooCorporateActions({ chart: { result: [{ meta: { exchangeTimezoneName:'bad' }, events: {} }] } })).toEqual([]);
    });
    it('merges pages without duplicates and maps to the actual candle bucket', () => {
        const dividend: ChartCorporateAction = { date:'2026-12-08', kind:'dividend', amount:0.01, currency:'USD' };
        const split: ChartCorporateAction = { date:'2026-12-09', kind:'split', numerator:10, denominator:1 };
        const events = mergeCorporateActions([dividend], [split, dividend]);
        expect(events).toEqual([dividend, split]);
        expect(groupCorporateActions([bar('2026-12-09')], events, '1d', 1)).toEqual([{ time:'2026-12-09', events:[split] }]);
        expect(groupCorporateActions([bar('2026-12-07')], events, '1w', 1)).toEqual([{ time:'2026-12-07', events }]);
        expect(groupCorporateActions([bar('2026-12-01')], events, '1M', 1)).toEqual([{ time:'2026-12-01', events }]);
        expect(groupCorporateActions([bar('2026-01-01')], events, '1y', 1)).toEqual([{ time:'2026-01-01', events }]);
    });
});
