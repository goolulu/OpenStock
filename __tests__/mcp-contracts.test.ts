import { describe, expect, it } from 'vitest';
import { TOOL_SCHEMAS, decodeAlertCursor, tokenInputSchema } from '@/lib/mcp/contracts';
import { toolFailure } from '@/lib/services/errors';
import { readFileSync } from 'node:fs';

describe('MCP input contracts', () => {
    it('never accepts a caller-selected user or unknown fields', () => {
        for (const schema of Object.values(TOOL_SCHEMAS)) {
            expect(schema.safeParse({ userId: 'victim' }).success).toBe(false);
        }
        expect(TOOL_SCHEMAS.add_to_watchlist.safeParse({ symbol: 'AAPL', company: 1 }).success).toBe(false);
    });
    it('normalizes symbols and group names without market lookup', () => {
        expect(TOOL_SCHEMAS.add_to_watchlist.parse({ symbol: ' aapl ' })).toEqual({ symbol: 'AAPL' });
        expect(TOOL_SCHEMAS.create_watchlist_group.parse({ name: ' My   stocks ' })).toEqual({ name: 'My stocks' });
        expect(TOOL_SCHEMAS.add_to_watchlist.safeParse({ symbol: '<script>' }).success).toBe(false);
    });
    it('requires an idempotency key and a positive numeric fixed price', () => {
        const input = { symbol: 'AAPL', condition: 'ABOVE', idempotencyKey: 'key' };
        for (const targetPrice of [0, -1, NaN, Infinity, '200', null]) {
            expect(TOOL_SCHEMAS.create_price_alert.safeParse({ ...input, targetPrice }).success).toBe(false);
        }
        expect(TOOL_SCHEMAS.create_price_alert.safeParse({ ...input, targetPrice: 200, target: 'SMA' }).success).toBe(false);
        expect(TOOL_SCHEMAS.create_price_alert.safeParse({ symbol: 'AAPL', condition: 'ABOVE', targetPrice: 200 }).success).toBe(false);
    });
    it('validates page boundaries and opaque cursor contents', () => {
        expect(TOOL_SCHEMAS.list_price_alerts.parse({})).toEqual({ limit: 50 });
        for (const input of [{ limit: 101 }, { limit: 0 }, { limit: '1' }, { cursor: 'garbage' }]) {
            expect(TOOL_SCHEMAS.list_price_alerts.safeParse(input).success).toBe(false);
        }
        const data = { createdAt: '2026-11-30T00:00:00.000Z', id: '507f1f77bcf86cd799439011' };
        expect(decodeAlertCursor(Buffer.from(JSON.stringify(data)).toString('base64url'))).toEqual(data);
        expect(() => decodeAlertCursor(Buffer.from(JSON.stringify({ ...data, userId: 'victim' })).toString('base64url'))).toThrow();
    });
    it('normalizes trade analysis time and requires an explicit currency for price levels', () => {
        const signal = { symbol: ' aapl ', direction: 'BUY', timeframe: '1d', analyzedAt: '2026-11-30T15:00:00+08:00',
            rationale: ' Breakout setup ', idempotencyKey: 'analysis-1' };
        const schema = TOOL_SCHEMAS.save_trade_signal;
        expect(schema.parse({ ...signal, stopLoss: 195, currency: 'usd' })).toMatchObject({
            symbol: 'AAPL', analyzedAt: '2026-11-30T07:00:00.000Z', rationale: 'Breakout setup', stopLoss: 195, currency: 'USD',
        });
        for (const change of [{ entryPrice: 200 }, { timeframe: 'daily' }, { rationale: ' ' }, { barTime: '2026-11-31' },
            { analyzedAt: '2026-11-30T15:00:00' }, { analyzedAt: '2026-11-30T15:00:00+99:00' },
            { direction: 'SHORT' }, { takeProfit: -1, currency: 'USD' }, { userId: 'other-user' }]) {
            expect(schema.safeParse({ ...signal, ...change }).success).toBe(false);
        }
    });
    it('does not expose internal exception details', () => {
        expect(JSON.stringify(toolFailure(new Error('mongodb://secret')))).not.toContain('secret');
    });
    it('requires explicit known scopes and bounded token configuration', () => {
        expect(tokenInputSchema.parse({ name: ' Bot ', scopes: ['alerts:read', 'alerts:read'] })).toEqual({
            name: 'Bot', scopes: ['alerts:read'], expiresInDays: 90,
        });
        for (const change of [{ scopes: [] }, { scopes: ['admin'] }, { name: '' }, { expiresInDays: 1 }, { userId: 'victim' }]) {
            expect(tokenInputSchema.safeParse({ name: 'Bot', scopes: ['alerts:read'], ...change }).success).toBe(false);
        }
    });
    it('keeps the documented tool examples valid against their public schemas', () => {
        const guide = readFileSync(new URL('../docs/mcp.md', import.meta.url), 'utf8');
        for (const [name, schema] of Object.entries(TOOL_SCHEMAS)) {
            const row = guide.split('\n').find((line) => line.startsWith(`| \`${name}\` |`));
            expect(row, name).toBeTruthy();
            const examples = [...row!.matchAll(/`(\{[^`]*\})`/g)];
            expect(examples.length).toBeGreaterThan(0);
            for (const example of examples) {
                const cursor = Buffer.from(JSON.stringify({ createdAt: '2026-11-30T00:00:00.000Z', id: '507f1f77bcf86cd799439011' })).toString('base64url');
                const parsed = JSON.parse(example[1].replace('GROUP_ID', '507f1f77bcf86cd799439011').replace('CURSOR', cursor));
                expect(schema.safeParse(parsed).success, `${name}: ${example[1]}`).toBe(true);
            }
        }
    });
});
