import { describe, expect, it } from 'vitest';
import { groupChartEvents, type DatedAnalysis } from '@/lib/chart-fundamentals';

const row = (date: string): DatedAnalysis => ({
    id: date, symbol: 'AAPL', analyzedAt: '2026-11-30T00:00:00Z', thesis: 'Example',
    metrics: [], risks: [], watchNext: [], sources: [],
    event: { date, kind: 'EARNINGS', title: 'Release', summary: 'Example release' },
});
const bar = (time: string) => ({ time, open: 1, high: 2, low: 1, close: 2 });

describe('fundamental event placement', () => {
    it('uses exact or next trading sessions and groups events by market week', () => {
        const bars = [bar('2026-11-27'), bar('2026-11-30'), bar('2026-12-01')];
        const events = [row('2026-11-27'), row('2026-11-28'), row('2026-11-30'), row('2026-12-02'), row('2026-11-25')];
        expect(groupChartEvents(bars, events, false, 1)).toEqual([
            { time: '2026-11-27', analyses: [events[0]] },
            { time: '2026-11-30', analyses: [events[1], events[2]] },
        ]);
        expect(groupChartEvents(bars, events, true, 0).map(({ time }) => time)).toEqual(['2026-11-22', '2026-11-29']);
        expect(groupChartEvents([bar('2026-10-01'), bars[0]], [events[4]], false, 1)).toHaveLength(1);
        expect(groupChartEvents([bar('2026-10-01'), bars[0]], [row('2026-11-01')], false, 1)).toHaveLength(0);
    });
});
