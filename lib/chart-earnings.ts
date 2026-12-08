import { chartWeekStart, normalizeChartDate, type ChartBar } from '@/lib/chart-bars';

export type ChartEarningsEvent = {
    date: string;
    fiscalQuarter?: string;
    secFilingUrl?: string;
    epsActual?: number;
    epsEstimated?: number;
    revenueActual?: number;
};
export type ChartEarningsGroup = { time: string; events: ChartEarningsEvent[] };
type Row = Record<string, unknown>;
const dayMs = 86_400_000;
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

export function normalizeEarningsReports(rows: Row[], statements: Row[], symbol: string, today: string): ChartEarningsEvent[] {
    const byDate = new Map<string, ChartEarningsEvent>();
    for (const row of rows) {
        if (row?.symbol !== symbol) continue;
        const date = normalizeChartDate(row.date);
        const epsActual = finite(row.epsActual);
        const revenueActual = finite(row.revenueActual);
        if (!date || date > today || (epsActual === undefined && revenueActual === undefined)) continue;
        const quarters = new Set(statements.flatMap(statement => {
            const filed = normalizeChartDate(statement?.filingDate);
            const periodEnd = normalizeChartDate(statement?.date);
            const lag = filed ? (Date.parse(filed) - Date.parse(date)) / dayMs : -1;
            const year = String(statement?.fiscalYear ?? statement?.calendarYear ?? '');
            const period = statement?.period;
            if (statement?.symbol !== symbol || !periodEnd || periodEnd >= date || lag < 0 || lag > 3
                || !/^\d{4}$/.test(year) || typeof period !== 'string' || !/^Q[1-4]$/.test(period)) return [];
            return [`FY${year} ${period}`];
        }));
        const fiscalQuarter = quarters.size === 1 ? [...quarters][0] : undefined;
        const event = { date, fiscalQuarter, epsActual, epsEstimated: finite(row.epsEstimated), revenueActual };
        const previous = byDate.get(date);
        if (!previous || (previous.epsActual === undefined && epsActual !== undefined)) byDate.set(date, event);
    }
    return [...byDate.values()].sort((a,b) => a.date.localeCompare(b.date));
}

export function groupEarningsEvents(daily: readonly ChartBar[], events: readonly ChartEarningsEvent[], weekly: boolean, weekStart: 0 | 1): ChartEarningsGroup[] {
    const groups = new Map<string, ChartEarningsGroup>();
    if (!daily.length) return [];
    for (const event of events) {
        if (event.date < daily[0].time) continue;
        const next = daily.find(({ time }) => time >= event.date);
        if (!next || Date.parse(next.time) - Date.parse(event.date) > 7 * dayMs) continue;
        const time = weekly ? chartWeekStart(next.time, weekStart) : next.time;
        const group = groups.get(time) ?? { time, events: [] };
        group.events.push(event);
        groups.set(time, group);
    }
    return [...groups.values()];
}
