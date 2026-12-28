import { z } from 'zod';
import { normalizeListName, normalizeSymbol } from '@/lib/watchlist-lists';
import { chartPatternCurrencyIsValid, chartPatternFields } from '@/lib/chart-patterns';
import { tradePlanZonesSchema } from '@/lib/trade-plan';

import { MCP_SCOPES, type McpScope } from '@/lib/mcp/scopes';
export { MCP_SCOPES, DEFAULT_MCP_SCOPES, type McpScope, type TokenMetadata } from '@/lib/mcp/scopes';
/** Server-verified identity shared by MCP tools and per-user quotas. */
export type McpIdentity = {
    userId: string;
    /** Record ID for personal tokens. OAuth access tokens are identified by the provider. */
    tokenId?: string;
    scopes: McpScope[];
};

const symbol = z.string().transform((value, ctx) => {
    const clean = normalizeSymbol(value);
    if (clean) return clean;
    ctx.addIssue({ code: 'custom', message: 'Invalid symbol' });
    return z.NEVER;
});
const company = z.string().transform((value) => value.trim().slice(0, 120)).optional();
export const SIGNAL_DIRECTIONS = ['BUY', 'SELL', 'HOLD'] as const;
export const SIGNAL_TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1mo'] as const;
const signalPrice = z.number().finite().positive().optional();
const analysisTime = z.iso.datetime({ offset: true })
    .refine((value) => Number.isFinite(Date.parse(value)), 'Invalid analysis time')
    .transform((value) => new Date(value).toISOString());
export const FUNDAMENTAL_EVENT_KINDS = ['EARNINGS', 'GUIDANCE', 'OTHER'] as const;
const shortText = z.string().trim().min(1).max(160);
const cursorData = z.strictObject({ createdAt: z.iso.datetime(), id: z.string().regex(/^[a-f\d]{24}$/i) });
export function decodeAlertCursor(value: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length > 512) throw new Error('Invalid cursor');
    const decoded = Buffer.from(value, 'base64url');
    if (decoded.toString('base64url') !== value) throw new Error('Invalid cursor');
    return cursorData.parse(JSON.parse(decoded.toString('utf8')));
}
export const TOOL_SCHEMAS = {
    get_watchlist: z.strictObject({}),
    add_to_watchlist: z.strictObject({ symbol, company }),
    list_watchlist_groups: z.strictObject({}),
    create_watchlist_group: z.strictObject({ name: z.string().transform((value, ctx) => {
        const clean = normalizeListName(value);
        if (clean) return clean;
        ctx.addIssue({ code: 'custom', message: 'Invalid group name' });
        return z.NEVER;
    }) }),
    add_to_watchlist_group: z.strictObject({ groupId: z.string().max(128), symbol, company }),
    list_price_alerts: z.strictObject({
        limit: z.number().int().min(1).max(100).default(50),
        cursor: z.string().max(512).refine((value) => {
            try { decodeAlertCursor(value); return true; } catch { return false; }
        }, 'Invalid cursor').optional(),
    }),
    create_price_alert: z.strictObject({
        symbol, targetPrice: z.number().finite().positive(), condition: z.enum(['ABOVE', 'BELOW']),
        idempotencyKey: z.string().min(1).max(128),
    }),
    save_trade_signal: z.strictObject({
        symbol,
        direction: z.enum(SIGNAL_DIRECTIONS),
        timeframe: z.enum(SIGNAL_TIMEFRAMES),
        barTime: z.iso.date().describe('For chart placement, use the exact exchange date of the daily candle or the starting date of the weekly candle, as YYYY-MM-DD.').optional(),
        analyzedAt: analysisTime,
        rationale: z.string().trim().min(1).max(3000),
        entryPrice: signalPrice,
        stopLoss: signalPrice,
        takeProfit: signalPrice,
        priceZones: tradePlanZonesSchema.optional().describe('Structured trade plan zones drawn from the signal date. Use this instead of prose for ranges, multiple targets, breakout confirmation and directional stops.'),
        currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
        idempotencyKey: z.string().trim().min(1).max(128),
    }).refine(
        ({ currency, entryPrice, stopLoss, takeProfit, priceZones }) =>
            currency !== undefined || [entryPrice, stopLoss, takeProfit, priceZones].every((value) => value === undefined),
        { path: ['currency'], message: 'Supply a currency for price levels' },
    ),
    save_fundamental_analysis: z.strictObject({
        symbol,
        analyzedAt: analysisTime,
        thesis: z.string().trim().min(1).max(2000),
        metrics: z.array(z.strictObject({ label: shortText, value: z.string().trim().min(1).max(48) })).max(6).default([]),
        risks: z.array(shortText).max(5).default([]),
        watchNext: z.array(shortText).max(5).default([]),
        sources: z.array(z.strictObject({
            label: shortText,
            url: z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(2048).optional(),
        })).max(6).default([]),
        event: z.strictObject({
            kind: z.enum(FUNDAMENTAL_EVENT_KINDS),
            date: z.iso.date().describe('The actual event date in the exchange timezone, not the analysis date.'),
            title: shortText,
            summary: z.string().trim().min(1).max(600),
        }).optional(),
        idempotencyKey: z.string().trim().min(1).max(128),
    }),
    get_candles: z.strictObject({
        symbol,
        timeframe: chartPatternFields.timeframe,
        limit: z.number().int().min(1).max(366).default(120),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
    }).refine(({ from, to }) => !from || !to || from <= to, {
        path: ['to'], message: 'The end date must be on or after the start date',
    }),
    get_company_research_data: z.strictObject({symbol}),
    get_portfolio_snapshot: z.strictObject({}),
    get_portfolio_position: z.strictObject({ symbol }),
    save_chart_pattern: z.strictObject({ symbol, ...chartPatternFields }).refine(chartPatternCurrencyIsValid, {
        path: ['currency'], message: 'Supply the chart currency for price-based drawings',
    }),
};
export type TradeSignalInput = z.output<typeof TOOL_SCHEMAS.save_trade_signal>;
export type FundamentalAnalysisInput = z.output<typeof TOOL_SCHEMAS.save_fundamental_analysis>;
export type McpTool = keyof typeof TOOL_SCHEMAS;
export const TOOL_SCOPES: Record<McpTool, McpScope> = {
    get_watchlist: 'watchlist:read', add_to_watchlist: 'watchlist:create',
    list_watchlist_groups: 'watchlist:read', create_watchlist_group: 'watchlist:create',
    add_to_watchlist_group: 'watchlist:create', list_price_alerts: 'alerts:read', create_price_alert: 'alerts:create',
    save_trade_signal: 'signals:create',
    save_fundamental_analysis: 'fundamentals:create',
    get_candles: 'market:read',
    get_company_research_data: 'market:read',
    save_chart_pattern: 'patterns:create',
    get_portfolio_snapshot: 'portfolio:read',
    get_portfolio_position: 'portfolio:read',
};
export const tokenInputSchema = z.strictObject({
    name: z.string().trim().min(1).max(60),
    scopes: z.array(z.enum(MCP_SCOPES)).min(1).max(MCP_SCOPES.length).transform((values) => [...new Set(values)]),
    expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365)]).default(90),
});
export type TokenInput = z.input<typeof tokenInputSchema>;
export type WatchlistItemDto = { id: string; symbol: string; company: string; addedAt: string };
export type GroupDto = {
    id: string; name: string; count: number;
    symbols: { symbol: string; company: string; addedAt: string }[];
};
export type AlertDto = {
    id: string; symbol: string; target: 'PRICE' | 'SMA'; targetPrice: number;
    condition: 'ABOVE' | 'BELOW'; smaPeriod?: number; active: boolean; triggered: boolean;
    expiresAt: string; createdAt: string; currency: 'USD';
};
