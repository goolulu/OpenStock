import { normalizeChartDate } from '@/lib/chart-bars';

type Row = Record<string, unknown>;
export type EarningsCalendarEvent = {
    symbol: string;
    company: string;
    date: string;
    session?: 'beforeOpen' | 'afterClose' | 'duringMarket';
    epsEstimated?: number;
    epsActual?: number;
    revenueActual?: number;
    confirmed?: boolean;
};

export const EARNINGS_CALENDAR_PAST_WEEKS = 51;
export const EARNINGS_CALENDAR_FUTURE_WEEKS = 12;
const dayMs = 86_400_000;
const easternCalendar = new Intl.DateTimeFormat('en-US', { timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit' });
const tickerPattern = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;

export function easternCalendarDate(now = new Date()): string {
    const parts = Object.fromEntries(easternCalendar.formatToParts(now).map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
}

export function addCalendarDays(date: string, count: number): string {
    return new Date(Date.parse(date) + count * dayMs).toISOString().slice(0, 10);
}

export const calendarWeek = (date: string) => addCalendarDays(date, -((new Date(date).getUTCDay() + 6) % 7));
export const calendarDays = (week: string) => Array.from({ length:5 }, (_, i) => addCalendarDays(week, i));
export const selectedWeekday = (date: string) => Math.min(4, (new Date(date).getUTCDay() + 6) % 7);
export const weekInRange = (week: string, current: string) =>
    week >= addCalendarDays(current, -7 * EARNINGS_CALENDAR_PAST_WEEKS)
    && week <= addCalendarDays(current, 7 * EARNINGS_CALENDAR_FUTURE_WEEKS);
export const earningsTickerKey = (ticker: string) => ticker.trim().toUpperCase().replaceAll('.', '-');

const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const sessionKey = (raw: unknown): EarningsCalendarEvent['session'] => {
    if (typeof raw !== 'string') return;
    if (/^(bmo|before market open|before open)$/i.test(raw.trim())) return 'beforeOpen';
    if (/^(amc|after market close|after close)$/i.test(raw.trim())) return 'afterClose';
    if (/^(dmh|during market hours|during market)$/i.test(raw.trim())) return 'duringMarket';
};
const rowScore = (event: EarningsCalendarEvent) =>
    4 * Number(event.epsActual !== undefined) + 2 * Number(event.revenueActual !== undefined) + Number(event.epsEstimated !== undefined);

export function normalizeEarningsWeek(rows: unknown[], companies: ReadonlyMap<string, string>, week: string): EarningsCalendarEvent[] {
    const days = new Set(calendarDays(week));
    const dates = new Map<string, EarningsCalendarEvent>();
    for (const input of rows) {
        if (!input || typeof input !== 'object') continue;
        const row = input as Row;
        const date = normalizeChartDate(row.date);
        if (!date || !days.has(date) || typeof row.symbol !== 'string') continue;
        const symbol = row.symbol.trim().toUpperCase();
        if (!tickerPattern.test(symbol)) continue;
        const ticker = earningsTickerKey(symbol);
        const company = companies.get(ticker);
        if (!company) continue;
        const candidate: EarningsCalendarEvent = {
            symbol, company, date, session:sessionKey(row.time ?? row.session),
            epsEstimated:number(row.epsEstimated), epsActual:number(row.epsActual), revenueActual:number(row.revenueActual),
            confirmed: row.confirmed === true ? true : undefined,
        };
        const key = `${date}:${ticker}`;
        const previous = dates.get(key);
        if (!previous || rowScore(candidate) > rowScore(previous)) dates.set(key, candidate);
    }
    return [...dates.values()].sort((a,b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
}
