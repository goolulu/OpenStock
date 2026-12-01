// FMP Stable API adapters. App quotes retain their compact shape; market caps are in millions.
export type MarketQuote = {
    c?: number; d?: number; dp?: number; h?: number; l?: number; o?: number; pc?: number; t?: number;
    exchange?: string;
};

export type CompanyProfile = {
    currency?: string; exchange?: string; logo?: string; marketCapitalization?: number;
    name?: string; ticker?: string; industry?: string; weburl?: string;
};

export type FmpQuote = {
    symbol?: string; price?: number; change?: number; changePercentage?: number;
    dayHigh?: number; dayLow?: number; open?: number; previousClose?: number;
    timestamp?: number; exchange?: string;
};

export type FmpProfile = {
    symbol?: string; companyName?: string; currency?: string; exchange?: string;
    image?: string; marketCap?: number; industry?: string; website?: string;
};

export type FmpSearchResult = {
    symbol?: string; name?: string; currency?: string; exchange?: string; exchangeFullName?: string;
};

export type FmpNews = {
    symbol?: string; publishedDate?: string; publisher?: string; title?: string;
    image?: string; site?: string; text?: string; url?: string;
};

const finite = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined;

// Keep stored Binance symbols and share classes compatible with existing watchlists and chart URLs.
// FMP crypto prices are USD reference prices, not exchange-specific USDT executions.
export function toFmpSymbol(symbol: string): string | null {
    const upper = symbol.trim().toUpperCase();
    const pair = /^BINANCE:([A-Z0-9]{2,15})USDT$/.exec(upper);
    if (pair) return `${pair[1]}USD`;
    if (!/^[A-Z0-9][A-Z0-9.&-]{0,24}$/.test(upper)) return null;
    return /^(BRK|BF)\.[AB]$/.test(upper) ? upper.replace('.', '-') : upper;
}

export function fromFmpSymbol(symbol: string, exchange?: string): string {
    const upper = symbol.trim().toUpperCase();
    if (exchange?.toUpperCase() === 'CRYPTO') {
        const pair = /^([A-Z0-9]{2,15})USD$/.exec(upper);
        if (pair) return `BINANCE:${pair[1]}USDT`;
    }
    return /^(BRK|BF)-[AB]$/.test(upper) ? upper.replace('-', '.') : upper;
}

export function normalizeFmpQuote(row?: FmpQuote): MarketQuote | null {
    if (!row || finite(row.price) === undefined || row.price! <= 0) return null;
    return {
        c: row.price, d: finite(row.change), dp: finite(row.changePercentage),
        h: finite(row.dayHigh), l: finite(row.dayLow), o: finite(row.open),
        pc: finite(row.previousClose), t: finite(row.timestamp) && row.timestamp! > 0 ? row.timestamp : undefined, exchange: row.exchange,
    };
}

export function normalizeFmpProfile(row?: FmpProfile): CompanyProfile | null {
    if (typeof row?.symbol !== 'string' || !row.symbol) return null;
    const marketCap = finite(row.marketCap);
    return {
        ticker: fromFmpSymbol(row.symbol, row.exchange), name: row.companyName,
        currency: row.currency, exchange: row.exchange, logo: row.image,
        // formatNumber and existing watchlist/header consumers expect millions.
        marketCapitalization: marketCap === undefined || marketCap < 0 ? undefined : marketCap / 1_000_000,
        industry: row.industry, weburl: row.website,
    };
}

export function normalizeFmpDividendYield(row?: { dividendYieldTTM?: number }): number | null {
    const value = finite(row?.dividendYieldTTM);
    return value === undefined || value < 0 ? null : value * 100;
}

export function tradingViewExchangeForFmp(exchange?: string | null): string | null {
    const exchanges: Record<string, string> = {
        NASDAQ: 'NASDAQ', NYSE: 'NYSE', AMEX: 'AMEX', ARCA: 'AMEX',
        NYSEARCA: 'AMEX', 'NYSE ARCA': 'AMEX', 'NYSE AMERICAN': 'AMEX',
        CBOE: 'CBOE', BATS: 'CBOE', OTC: 'OTC', OTCQX: 'OTC', OTCQB: 'OTC', PNK: 'OTC',
    };
    return exchanges[exchange?.trim().toUpperCase() ?? ''] ?? null;
}

const easternTime = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function fmpTimestamp(value: string, timeZone: 'America/New_York' | 'UTC'): number | null {
    const date = value.trim().replace(' ', 'T');
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}:?\d{2})?$/i.exec(date);
    if (!match) return null;
    const parts = match.slice(1, 7).map(Number);
    const wall = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]);
    const canonical = new Date(wall).toISOString().slice(0, 19);
    if (canonical !== date.slice(0, 19)) return null; // Reject rolled-over dates and clock times.
    if (match[7]) {
        const instant = Date.parse(date);
        return Number.isFinite(instant) ? instant / 1000 : null;
    }
    if (timeZone === 'UTC') return wall / 1000;
    // NY uses UTC-4/-5. Test both, including DST boundaries; choose the earlier instant on a fold.
    for (const offset of [4, 5]) {
        const instant = wall + offset * 3600_000;
        const fields = Object.fromEntries(easternTime.formatToParts(instant).map((p) => [p.type, p.value]));
        const actual = ['year', 'month', 'day', 'hour', 'minute', 'second'].map((key) => Number(fields[key]));
        if (actual.every((part, i) => part === parts[i])) return instant / 1000;
    }
    return null; // Nonexistent local time during the spring DST transition.
}

// See API_DOCS.md for the zone used in FMP's US-stock news ingestion example.
export const fmpNewsTimestamp = (value: string) => fmpTimestamp(value, 'America/New_York');

export function normalizeFmpNews(row?: FmpNews | null): MarketNewsArticle | null {
    if (typeof row?.title !== 'string' || !row.title.trim() || typeof row.url !== 'string' || typeof row.publishedDate !== 'string') return null;
    try {
        const url = new URL(row.url);
        if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    } catch { return null; }
    const datetime = fmpNewsTimestamp(row.publishedDate);
    if (datetime === null) return null;
    let id = 2166136261;
    for (const char of `${row.url}|${row.publishedDate}`) id = Math.imul(id ^ char.charCodeAt(0), 16777619);
    return {
        id: id >>> 0, headline: row.title.trim(), summary: (typeof row.text === 'string' && row.text.trim() ? row.text : row.title).trim().slice(0, 200),
        source: (typeof row.publisher === 'string' && row.publisher) || (typeof row.site === 'string' && row.site) || 'FMP', url: row.url, datetime,
        image: typeof row.image === 'string' ? row.image : '', category: row.symbol ? 'company' : 'general', related: typeof row.symbol === 'string' ? row.symbol : '',
    };
}
