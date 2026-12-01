export type ChartBar = {
    time: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
};

type ProviderBar = Partial<Record<keyof ChartBar, unknown>>;

function normalizeBars(rows: ProviderBar[]): ChartBar[] {
    const bars = new Map<string, ChartBar>();
    for (const { time, open, high, low, close, volume } of rows) {
        if (typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(time)) continue;
        const date = new Date(time);
        if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== time) continue;
        if (typeof open !== 'number' || typeof high !== 'number' || typeof low !== 'number' || typeof close !== 'number'
            || ![open, high, low, close].every((price) => Number.isFinite(price) && price > 0)
            || low > Math.min(open, close) || high < Math.max(open, close)) continue;
        const bar: ChartBar = { time, open, high, low, close };
        if (typeof volume === 'number' && Number.isFinite(volume) && volume >= 0) bar.volume = volume;
        bars.set(time, bar);
    }
    return [...bars.values()].sort((a, b) => a.time.localeCompare(b.time)).slice(-366);
}

export function fmpChartBars(rows: unknown[]): ChartBar[] {
    return normalizeBars(rows.flatMap((value) => {
        if (!value || typeof value !== 'object') return [];
        const row = value as ProviderBar & { date?: unknown };
        return [{ ...row, time: row.date }];
    }));
}

type YahooHistory = {
    chart?: { result?: Array<{
        timestamp?: unknown[];
        meta?: { exchangeTimezoneName?: string; currency?: string };
        indicators?: { quote?: Array<Partial<Record<'open' | 'high' | 'low' | 'close' | 'volume', unknown[]>>> };
    }> };
};

export function yahooChartCurrency(json: unknown): string | undefined {
    const currency = (json as YahooHistory | null)?.chart?.result?.[0]?.meta?.currency;
    return typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : undefined;
}

export function yahooChartBars(json: unknown): ChartBar[] {
    const result = (json as YahooHistory | null)?.chart?.result?.[0];
    const quote = result?.indicators?.quote?.[0];
    if (!Array.isArray(result?.timestamp) || !quote) return [];

    // Daily feed timestamps identify the session in the exchange timezone, including Asia-Pacific exchanges.
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: result.meta?.exchangeTimezoneName || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
    });

    return normalizeBars(result.timestamp.flatMap((timestamp, index) => {
        if (typeof timestamp !== 'number') return [];
        const date = new Date(timestamp * 1000);
        if (!Number.isFinite(date.getTime())) return [];
        const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
        return [{
            time: `${parts.year}-${parts.month}-${parts.day}`,
            open: quote.open?.[index], high: quote.high?.[index], low: quote.low?.[index],
            close: quote.close?.[index], volume: quote.volume?.[index],
        }];
    }));
}

export function chartWeekStart(time: string, startDay: 0 | 1): string {
    const date = new Date(time);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() - startDay + 7) % 7);
    return date.toISOString().slice(0, 10);
}

export const chartWeekStartsOn = (tvSymbol: string): 0 | 1 => tvSymbol.startsWith('TADAWUL:') ? 0 : 1;

export function weeklyChartBars(bars: ChartBar[], startDay: 0 | 1 = 1): ChartBar[] {
    const weeks = new Map<string, ChartBar>();
    for (const bar of bars) {
        const time = chartWeekStart(bar.time, startDay);
        const week = weeks.get(time);
        if (!week) {
            weeks.set(time, { ...bar, time });
            continue;
        }
        week.high = Math.max(week.high, bar.high);
        week.low = Math.min(week.low, bar.low);
        week.close = bar.close;
        week.volume = week.volume !== undefined && bar.volume !== undefined ? week.volume + bar.volume : undefined;
    }
    return [...weeks.values()];
}
