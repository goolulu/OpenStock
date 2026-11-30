import { z } from 'zod';
import { normalizeListName, normalizeSymbol } from '@/lib/watchlist-lists';

import { MCP_SCOPES, type McpScope } from '@/lib/mcp/scopes';
export { MCP_SCOPES, DEFAULT_MCP_SCOPES, type McpScope, type TokenMetadata } from '@/lib/mcp/scopes';
export type McpIdentity = { userId: string; tokenId: string; scopes: McpScope[] };

const symbol = z.string().transform((value, ctx) => {
    const clean = normalizeSymbol(value);
    if (clean) return clean;
    ctx.addIssue({ code: 'custom', message: 'Invalid symbol' });
    return z.NEVER;
});
const company = z.string().transform((value) => value.trim().slice(0, 120)).optional();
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
};
export type McpTool = keyof typeof TOOL_SCHEMAS;
export const TOOL_SCOPES: Record<McpTool, McpScope> = {
    get_watchlist: 'watchlist:read', add_to_watchlist: 'watchlist:create',
    list_watchlist_groups: 'watchlist:read', create_watchlist_group: 'watchlist:create',
    add_to_watchlist_group: 'watchlist:create', list_price_alerts: 'alerts:read', create_price_alert: 'alerts:create',
};
export const tokenInputSchema = z.strictObject({
    name: z.string().trim().min(1).max(60),
    scopes: z.array(z.enum(MCP_SCOPES)).min(1).max(4).transform((values) => [...new Set(values)]),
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
