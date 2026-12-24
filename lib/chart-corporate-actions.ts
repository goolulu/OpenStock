import { chartWeekStart, exchangeDateFormatter, normalizeChartDate, type ChartBar, type ChartInterval, type ChartTime } from '@/lib/chart-bars';

export type ChartCorporateAction =
    | { date: string; kind: 'dividend' | 'capitalGain'; amount: number; currency?: string }
    | { date: string; kind: 'split'; numerator: number; denominator: number };
export type ChartCorporateActionGroup = { time: string; events: ChartCorporateAction[] };
type Row = Record<string, unknown>;
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const record = (value: unknown): Row | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined;
function eventKey(event: ChartCorporateAction) {
    return event.kind === 'split'
        ? [event.date, event.kind, event.numerator, event.denominator].join(':')
        : [event.date, event.kind, event.amount, event.currency ?? ''].join(':');
}
export function normalizeYahooCorporateActions(json: unknown): ChartCorporateAction[] {
    const chart = record(record(json)?.chart);
    const result = Array.isArray(chart?.result) ? record(chart.result[0]) : undefined;
    const meta = record(result?.meta);
    const events = record(result?.events);
    if (!events || typeof meta?.exchangeTimezoneName !== 'string') return [];
    let sessionDate: ReturnType<typeof exchangeDateFormatter>;
    try { sessionDate = exchangeDateFormatter(meta.exchangeTimezoneName); } catch { return []; }
    const currency = typeof meta.currency === 'string' && /^[A-Z]{3}$/.test(meta.currency) ? meta.currency : undefined;
    const out: ChartCorporateAction[] = [];
    for (const [kind, providerKey] of [['dividend', 'dividends'], ['split', 'splits'], ['capitalGain', 'capitalGains']] as const) {
        for (const raw of Object.values(record(events[providerKey]) ?? {})) {
            const event = record(raw);
            if (!event || typeof event.date !== 'number' || !Number.isSafeInteger(event.date) || Math.abs(event.date) > 8_640_000_000_000) continue;
            const date = normalizeChartDate(sessionDate(event.date));
            if (!date) continue;
            if (kind === 'split') {
                if (positive(event.numerator) && positive(event.denominator) && event.numerator !== event.denominator)
                    out.push({ date, kind, numerator: event.numerator, denominator: event.denominator });
            } else if (positive(event.amount)) {
                out.push({ date, kind, amount: event.amount, currency });
            }
        }
    }
    return mergeCorporateActions([], out);
}
/** Padded Yahoo pagination can include boundary events twice. Keep distinct same-day actions. */
export function mergeCorporateActions(a: readonly ChartCorporateAction[], b: readonly ChartCorporateAction[]) {
    return [...new Map([...a, ...b].map(event => [eventKey(event), event])).values()]
        .sort((left, right) => left.date.localeCompare(right.date) || left.kind.localeCompare(right.kind));
}
export function groupCorporateActions(bars: readonly ChartBar<ChartTime>[], events: readonly ChartCorporateAction[], interval: ChartInterval, weekStart: 0 | 1): ChartCorporateActionGroup[] {
    if (!['1d','1w','1M','1y'].includes(interval)) return [];
    const keys = new Set(bars.map(bar => bar.time));
    const groups = new Map<string, ChartCorporateActionGroup>();
    for (const event of events) {
        const time = interval === '1w' ? chartWeekStart(event.date, weekStart)
            : interval === '1M' ? `${event.date.slice(0,7)}-01`
            : interval === '1y' ? `${event.date.slice(0,4)}-01-01` : event.date;
        if (!keys.has(time)) continue;
        const group = groups.get(time) ?? { time, events: [] };
        group.events.push(event);
        groups.set(time, group);
    }
    return [...groups.values()].sort((a,b) => a.time.localeCompare(b.time));
}
