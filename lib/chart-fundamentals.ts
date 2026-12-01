import type { ChartBar } from '@/lib/chart-bars';
import { chartWeekStart } from '@/lib/chart-bars';
import type { FundamentalAnalysis } from '@/lib/services/fundamental-analyses';

export type DatedAnalysis = FundamentalAnalysis & { event: NonNullable<FundamentalAnalysis['event']> };
export type ChartEventGroup = { time: string; analyses: DatedAnalysis[] };

export function groupChartEvents(
    daily: ChartBar[], analyses: DatedAnalysis[], weekly: boolean, weekStart: 0 | 1,
): ChartEventGroup[] {
    const groups = new Map<string, ChartEventGroup>();
    for (const analysis of analyses) {
        const date = analysis.event.date;
        if (!daily.length || date < daily[0].time) continue;
        const bar = daily.find(({ time }) => time >= date);
        // Use the next trading session for a non-trading day, never a candle across a long data gap.
        if (!bar || Date.parse(bar.time) - Date.parse(date) > 7 * 86_400_000) continue;
        const time = weekly ? chartWeekStart(bar.time, weekStart) : bar.time;
        const existing = groups.get(time);
        if (existing) existing.analyses.push(analysis);
        else groups.set(time, { time, analyses: [analysis] });
    }
    return [...groups.values()];
}
