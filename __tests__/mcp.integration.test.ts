import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { ObjectId } from 'mongodb';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const flags = vi.hoisted(() => ({ alertsEnabled: true, userId: '', unauthorized: false, chartHistoryAvailable: true }));
const chartBars = vi.hoisted(() => [
    { time: '2026-11-23', open: 100, high: 103, low: 99, close: 102, volume: 10 },
    { time: '2026-11-24', open: 102, high: 104, low: 96, close: 101, volume: 20 },
    { time: '2026-11-27', open: 101, high: 110, low: 100, close: 108, volume: 30 },
    { time: '2026-11-30', open: 108, high: 112, low: 106, close: 110, volume: 25 },
]);
vi.mock('@/database/mongoose', async () => {
    const { default: mongo } = await import('mongoose');
    return { connectToDatabase: async () => mongo, isWorkersRuntime: () => false };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/better-auth/auth', () => ({
    requireUserId: async () => { if (flags.unauthorized) throw new Error('Unauthorized'); return flags.userId; },
    requireUserIdForRead: async () => flags.userId,
}));
vi.mock('@/lib/market-data', () => ({ get alertsEnabled() { return flags.alertsEnabled; } }));
vi.mock('@/lib/services/chart-history', () => ({
    getChartHistory: async (symbol: string) => flags.chartHistoryAvailable && symbol === 'AAPL'
        ? { bars: chartBars, source: 'FMP', currency: 'USD' } : null,
}));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/i18n/errors', () => ({ getErrorTranslator: async () => (key: string) => key }));

import { issueToken, listTokens, revokeToken, tokenDigest, authenticateMcp } from '@/lib/mcp/tokens';
import { MCP_SCOPES } from '@/lib/mcp/scopes';
import { mcpTokenModel } from '@/database/models/mcp-token.model';
import { createMcpToken, getMcpTokens, revokeMcpToken } from '@/lib/actions/mcp-tokens.actions';
import { ensureWatchlistItem, readWatchlist, createGroup, readGroups, ensureGroupItem } from '@/lib/services/watchlist';
import { createFixedAlert, listAlertPage } from '@/lib/services/alerts';
import { alertModel } from '@/database/models/alert.model';
import { watchlistModel } from '@/database/models/watchlist.model';
import { watchlistListModel } from '@/database/models/watchlist-list.model';
import { getUserWatchlist } from '@/lib/actions/watchlist.actions';
import { getUserAlerts } from '@/lib/actions/alert.actions';
import { POST, GET, OPTIONS } from '@/app/api/mcp/route';
import { consumeMcpBudget } from '@/lib/mcp/rate-limit';
import { readTradeSignals } from '@/lib/services/trade-signals';
import { readFundamentalAnalyses } from '@/lib/services/fundamental-analyses';
import { readChartPatterns } from '@/lib/services/chart-patterns';

let instance: MongoMemoryServer;
let http: Server;
let endpoint: string;
const alice = new ObjectId();
const bob = new ObjectId();
const request = (token?: string, extras: Record<string, string> = {}) => new Request('http://localhost/api/mcp', {
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extras },
});
const config = { name: 'Bot', scopes: ['watchlist:read', 'alerts:create'] };
const alertInput = { symbol: 'AAPL', targetPrice: 200, condition: 'ABOVE' as const, idempotencyKey: 'request-1' };

beforeAll(async () => {
    instance = await MongoMemoryServer.create();
    await mongoose.connect(instance.getUri(), { dbName: 'openstock-mcp-test' });
    await Promise.all([mcpTokenModel(mongoose).init(), alertModel(mongoose).init(), watchlistModel(mongoose).init(), watchlistListModel(mongoose).init()]);
    http = createServer(async (req, res) => {
        try {
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(Buffer.from(chunk));
            const response = await (req.method === 'POST' ? POST : req.method === 'OPTIONS' ? OPTIONS : GET)(new Request(`${endpoint}${req.url}`, {
                method: req.method, headers: req.headers as Record<string, string>,
                ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}),
            }));
            res.writeHead(response.status, Object.fromEntries(response.headers));
            res.end(Buffer.from(await response.arrayBuffer()));
        } catch { res.writeHead(500); res.end(); }
    });
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    endpoint = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
}, 90_000);
afterAll(async () => { http?.close(); if (http?.listening) await once(http, 'close'); await mongoose.disconnect(); await instance?.stop(); });
beforeEach(async () => {
    vi.restoreAllMocks();
    flags.alertsEnabled = true; flags.userId = alice.toHexString(); flags.unauthorized = false;
    flags.chartHistoryAvailable = true;
    process.env.BETTER_AUTH_URL = 'https://openstock.example';
    delete process.env.MCP_ALLOWED_ORIGINS;
    for (const collection of await mongoose.connection.db!.listCollections().toArray()) {
        await mongoose.connection.db!.collection(collection.name).deleteMany({});
    }
    await mongoose.connection.db!.collection('user').insertMany([{ _id: alice }, { _id: bob }]);
});

async function clientFor(token: string) {
    const client = new Client({ name: 'openstock-integration-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${endpoint}/api/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    return client;
}
const allScopes = [...MCP_SCOPES];
function rpc(token: string, body: unknown, headers: Record<string, string> = {}) {
    return fetch(`${endpoint}/api/mcp`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });
}

describe('Streamable HTTP route with official client and real MongoDB', () => {
    it('exposes portfolio reads only with new explicit scope and never another owner’s snapshot', async () => {
        const mongo=mongoose.connection.db!;
        await mongo.collection<{_id:string}>('ibkr_flex_configs').insertOne({_id:String(alice),accountId:'UPRIVATE',currency:'USD',sealedToken:'opaque-secret',lastSuccessDate:'2026-12-23',updatedAt:new Date()} as never);
        await mongo.collection<{_id:string}>('ibkr_flex_daily').insertOne({_id:String(alice)+':2026-12-23',owner:String(alice),accountId:'UPRIVATE',date:'2026-12-23',nav:1000,startingNav:900,externalFlow:0} as never);
        const [a,b,old]=await Promise.all([issueToken(String(alice),{name:'Portfolio',scopes:['portfolio:read']}),issueToken(String(bob),{name:'Portfolio',scopes:['portfolio:read']}),issueToken(String(alice),{name:'Old read',scopes:['market:read']})]);
        const [ca,cb,co]=await Promise.all([clientFor(a.token),clientFor(b.token),clientFor(old.token)]);
        try {
            expect((await ca.listTools()).tools.map(x=>x.name).sort()).toEqual(['get_portfolio_position','get_portfolio_snapshot']);
            expect((await co.listTools()).tools.map(x=>x.name)).toEqual(['get_candles','get_company_research_data']);
            const result=await ca.callTool({name:'get_portfolio_snapshot',arguments:{}});
            expect(result.structuredContent).toMatchObject({currency:'USD',days:[{nav:1000,pnl:100}]});
            expect(JSON.stringify(result)).not.toMatch(/UPRIVATE|opaque-secret|sealedToken|activityQueryId/);
            expect((await cb.callTool({name:'get_portfolio_snapshot',arguments:{}})).structuredContent).toMatchObject({days:[],positions:null});
            expect((await co.callTool({name:'get_portfolio_snapshot',arguments:{}})).isError).toBe(true);
        } finally {await Promise.all([ca.close(),cb.close(),co.close()]);}
    });
    it('reads the stock chart candles with inclusive filters, chronological results and weekly aggregation', async () => {
        const readOnly = await issueToken(String(alice), { name: 'Candles', scopes: ['market:read'] });
        const client = await clientFor(readOnly.token);
        try {
            expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['get_candles','get_company_research_data']);
            const read = (input: Record<string, unknown>) => client.callTool({ name: 'get_candles', arguments: input });
            expect((await read({ symbol: ' aapl ', timeframe: '1d', from: '2026-11-23', to: '2026-11-27', limit: 2 }))
                .structuredContent).toMatchObject({
                symbol: 'AAPL', timeframe: '1d', source: 'FMP', currency: 'USD',
                bars: chartBars.slice(1, 3), hasMore: true,
            });
            expect((await read({ symbol: 'AAPL', timeframe: '1w' })).structuredContent).toMatchObject({
                symbol: 'AAPL', timeframe: '1w', source: 'FMP', currency: 'USD', hasMore: false,
                bars: [
                    { time: '2026-11-23', open: 100, high: 110, low: 96, close: 108, volume: 60 },
                    chartBars[3],
                ],
            });
            expect((await read({ symbol: 'AAPL', timeframe: '1d', from: '2026-11-30', to: '2026-11-23' })).isError)
                .toBe(true);
            expect((await read({ symbol: 'AAPL', timeframe: '1d', from: '2026-11-28', to: '2026-11-29' }))
                .structuredContent).toMatchObject({ bars: [], hasMore: false });
            expect((await read({ symbol: 'MSFT', timeframe: '1d' })).structuredContent)
                .toMatchObject({ error: { code: 'NOT_FOUND' } });
            const denied = await rpc(readOnly.token, {
                jsonrpc: '2.0', id: 1, method: 'tools/call',
                params: { name: 'save_chart_pattern', arguments: { symbol: 'AAPL' } },
            });
            expect((await denied.json()).result.structuredContent.error.code).toBe('FORBIDDEN');
        } finally { await client.close(); }
    });

    it('validates candle anchors and currency, and saves chart patterns privately with idempotent retries', async () => {
        const writer = await issueToken(String(alice), { name: 'Patterns', scopes: ['patterns:create'] });
        const client = await clientFor(writer.token);
        try {
            expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['save_chart_pattern']);
            const input = {
                symbol: ' aapl ', timeframe: '1d', label: 'Rising support', note: 'Watch the next close', currency: 'USD',
                drawings: [
                    { type: 'trend_line', start: { time: '2026-11-23', price: 99 }, end: { time: '2026-11-27', price: 100 } },
                    { type: 'price_zone', startTime: '2026-11-23', endTime: '2026-11-30', low: 109, high: 110 },
                    { type: 'candle_range', startTime: '2026-11-24', endTime: '2026-11-27' },
                ],
                idempotencyKey: 'pattern-1',
            };
            const save = (args: Record<string, unknown>) => client.callTool({ name: 'save_chart_pattern', arguments: args });
            const missingAnchor = { type: 'candle_range', startTime: '2026-11-25', endTime: '2026-11-27' };
            expect((await save({ ...input, drawings: [missingAnchor] })).isError).toBe(true);
            expect((await save({ ...input, currency: 'EUR' })).isError).toBe(true);
            expect((await save({ ...input, userId: String(bob) })).isError).toBe(true);
            expect(await readChartPatterns(String(alice), 'AAPL')).toEqual([]);
            const [first, retry] = await Promise.all([save(input), save(input)]);
            expect(first.isError).not.toBe(true);
            expect(retry.isError).not.toBe(true);
            const saved = await readChartPatterns(String(alice), 'AAPL');
            expect(saved).toHaveLength(1);
            expect(saved[0]).toMatchObject({ symbol: 'AAPL', label: input.label, drawings: input.drawings, currency: 'USD' });
            expect([first.structuredContent, retry.structuredContent]).toEqual(expect.arrayContaining([
                expect.objectContaining({ pattern: expect.objectContaining({ id: saved[0].id }), replayed: false, stockPath: '/stocks/AAPL' }),
                expect.objectContaining({ pattern: expect.objectContaining({ id: saved[0].id }), replayed: true, stockPath: '/stocks/AAPL' }),
            ]));
            expect(JSON.stringify(first.structuredContent)).not.toMatch(/userId|idempotencyKey|requestHash/);
            expect(await readChartPatterns(String(bob), 'AAPL')).toEqual([]);
            expect(await readChartPatterns(String(alice), 'MSFT')).toEqual([]);
            flags.chartHistoryAvailable = false;
            expect((await save(input)).structuredContent).toMatchObject({ replayed: true });
            expect((await save({ ...input, label: 'A different drawing' })).structuredContent)
                .toMatchObject({ error: { code: 'IDEMPOTENCY_CONFLICT' } });
            flags.chartHistoryAvailable = true;
            const weekly = await save({
                ...input, timeframe: '1w', currency: undefined, idempotencyKey: 'pattern-2',
                drawings: [{ type: 'candle_range', startTime: '2026-11-23', endTime: '2026-11-30' }],
            });
            expect(weekly.isError).not.toBe(true);
            expect(weekly.structuredContent).toMatchObject({ pattern: { timeframe: '1w' }, replayed: false });
        } finally { await client.close(); }
    });

    it('saves independent, private fundamental snapshots and replays concurrent retries', async () => {
        const [writer, oldToken] = await Promise.all([
            issueToken(String(alice), { name: 'Fundamentals', scopes: ['fundamentals:create'] }),
            issueToken(String(alice), { name: 'Existing token', scopes: ['signals:create'] }),
        ]);
        const body = {
            symbol: ' aapl ', analyzedAt: '2026-11-29T12:00:00+08:00', thesis: 'Initial analysis',
            event: { kind: 'EARNINGS', date: '2026-10-29', title: 'Earnings', summary: 'Event summary' },
            sources: [{ label: 'Filing', url: 'https://www.sec.gov/example' }],
            idempotencyKey: 'analysis-1',
        };
        const deny = await rpc(oldToken.token, {
            jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_fundamental_analysis', arguments: body },
        });
        expect((await deny.json()).result.structuredContent.error.code).toBe('FORBIDDEN');
        const client = await clientFor(writer.token);
        try {
            expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['save_fundamental_analysis']);
            const save = (args: Record<string, unknown>) => client.callTool({
                name: 'save_fundamental_analysis', arguments: args,
            });
            const outcomes = await Promise.all([save(body), save(body)]);
            expect(outcomes.map(({ structuredContent }) =>
                (structuredContent as { replayed: boolean } | undefined)?.replayed).sort()).toEqual([false, true]);
            expect(outcomes[0].structuredContent).toMatchObject({
                stockPath: '/stocks/AAPL', analysis: { symbol: 'AAPL', event: { date: '2026-10-29' } },
            });
            expect((await save({ ...body, thesis: 'Different content' })).structuredContent)
                .toMatchObject({ error: { code: 'IDEMPOTENCY_CONFLICT' } });
            const latest = await save({ ...body, event: undefined, analyzedAt: '2026-11-30T00:00:00Z',
                thesis: 'Latest review', idempotencyKey: 'analysis-2' });
            expect(latest.isError).not.toBe(true);
            const analyses = await readFundamentalAnalyses(String(alice), 'AAPL');
            expect(analyses.map((row) => row.thesis)).toEqual(['Latest review', 'Initial analysis']);
            expect(analyses[0].event).toBeUndefined();
            expect(analyses[1].sources).toEqual(body.sources);
            expect(await readFundamentalAnalyses(String(bob), 'AAPL')).toEqual([]);
            expect(await readFundamentalAnalyses(String(alice), 'MSFT')).toEqual([]);
        } finally { await client.close(); }
    });
    it('discovers all thirteen authorized tools and creates data visible on the website', async () => {
        const issued = await createMcpToken({ name: 'AI', scopes: allScopes });
        if (!issued.success) throw new Error(issued.error);
        const client = await clientFor(issued.token);
        try {
            expect((await client.listTools()).tools).toHaveLength(14);
            const added = await client.callTool({ name: 'add_to_watchlist', arguments: { symbol: 'AAPL', company: 'Apple' } });
            expect(added.isError).not.toBe(true);
            expect((await getUserWatchlist())[0].company).toBe('Apple');
            const groupResult = await client.callTool({ name: 'create_watchlist_group', arguments: { name: 'Long term' } });
            const group = (groupResult.structuredContent as { group: { id: string } }).group;
            expect((await client.callTool({ name: 'add_to_watchlist_group', arguments: { groupId: group.id, symbol: 'MSFT' } })).isError).not.toBe(true);
            expect((await client.callTool({ name: 'list_watchlist_groups', arguments: {} })).structuredContent).toMatchObject({ groups: [{ name: 'Long term', count: 1 }] });
            const alert = await client.callTool({ name: 'create_price_alert', arguments: alertInput });
            expect(alert.isError).not.toBe(true);
            expect((await getUserAlerts())[0].symbol).toBe('AAPL');
            const read = await client.callTool({ name: 'list_price_alerts', arguments: {} });
            expect(read.structuredContent).toMatchObject({ alerts: [{ symbol: 'AAPL', currency: 'USD' }], nextCursor: null });
            expect(JSON.stringify([added, alert, read])).not.toMatch(/userId|mcpRequestHash|mcpIdempotencyKey|digest/);
            await revokeMcpToken(issued.metadata.id);
            const response = await rpc(issued.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
            expect(response.status).toBe(401);
            expect(response.headers.get('www-authenticate')).toContain('Bearer');
            expect(response.headers.get('cache-control')).toBe('no-store');
        } finally { await client.close(); }
    });
    it('saves private signals through MCP in cached mode and deduplicates retries', async () => {
        flags.alertsEnabled = false;
        const [writer, retryWriter, reader] = await Promise.all([
            issueToken(String(alice), { name: 'Signals', scopes: ['signals:create'] }),
            issueToken(String(alice), { name: 'Signals retry', scopes: ['signals:create'] }),
            issueToken(String(alice), { name: 'Read', scopes: ['watchlist:read'] }),
        ]);
        const clients = await Promise.all([clientFor(writer.token), clientFor(retryWriter.token)]);
        try {
            expect((await clients[0].listTools()).tools.map((tool) => tool.name)).toEqual(['save_trade_signal']);
            const args = {
                symbol: ' aapl ', direction: 'BUY', timeframe: '1d', barTime: '2026-11-27', analyzedAt: '2026-11-30T15:00:00+08:00',
                rationale: 'Daily close above resistance', entryPrice: 200, currency: 'USD', idempotencyKey: 'signal-1',
                priceZones: [{kind: 'confirmation', low: 200}, {kind: 'retest', low: 198, high: 200}, {kind: 'target', low: 210, high: 214}, {kind: 'stop', low: 195, invalidates: 'below'}],
            };
            const denied = await rpc(reader.token, {
                jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_trade_signal', arguments: args },
            });
            expect((await denied.json()).result.structuredContent.error.code).toBe('FORBIDDEN');
            const results = await Promise.all(clients.map((client) =>
                client.callTool({ name: 'save_trade_signal', arguments: args })));
            for (const result of results) {
                expect(result.isError).not.toBe(true);
                expect(result.structuredContent).toMatchObject({ stockPath: '/stocks/AAPL' });
            }
            const signals = await readTradeSignals(String(alice), 'AAPL');
            expect(signals).toHaveLength(1);
            expect(signals[0]).toMatchObject({ direction: 'BUY', barTime: '2026-11-27', analyzedAt: '2026-11-30T07:00:00.000Z', entryPrice: 200, priceZones: args.priceZones });
            expect(results.map((result) => result.structuredContent)).toEqual(expect.arrayContaining([
                expect.objectContaining({ signal: expect.objectContaining({ id: signals[0].id }), replayed: true }),
                expect.objectContaining({ signal: expect.objectContaining({ id: signals[0].id }), replayed: false }),
            ]));
            expect(JSON.stringify(results)).not.toMatch(/userId|requestHash|idempotencyKey/);
            expect(await readTradeSignals(String(bob), 'AAPL')).toEqual([]);
            expect(await readTradeSignals(String(alice), 'MSFT')).toEqual([]);
            const older = await clients[0].callTool({ name: 'save_trade_signal', arguments: {
                ...args, idempotencyKey: 'older-signal', analyzedAt: '2026-11-29T15:00:00+08:00', direction: 'HOLD',
            } });
            expect(older.isError).not.toBe(true);
            expect((await readTradeSignals(String(alice), 'AAPL')).map((signal) => signal.direction)).toEqual(['BUY', 'HOLD']);
            const conflict = await clients[0].callTool({ name: 'save_trade_signal', arguments: { ...args, direction: 'SELL' } });
            expect(conflict.structuredContent).toMatchObject({ error: { code: 'IDEMPOTENCY_CONFLICT' } });
        } finally { await Promise.all(clients.map((client) => client.close())); }
    });
    it('filters read-only scopes, denies direct hidden calls and permits creation-only tokens', async () => {
        const token = await issueToken(String(alice), { name: 'Read', scopes: ['watchlist:read'] });
        const client = await clientFor(token.token);
        try {
            expect((await client.listTools()).tools.map((tool) => tool.name).sort()).toEqual(['get_watchlist', 'list_watchlist_groups']);
            const denied = await rpc(token.token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_to_watchlist', arguments: { symbol: 'AAPL' } } });
            expect((await denied.json()).result.structuredContent.error.code).toBe('FORBIDDEN');
            expect(await watchlistModel(mongoose).countDocuments()).toBe(0);
        } finally { await client.close(); }
        const createOnly = await issueToken(String(alice), { name: 'Create', scopes: ['alerts:create'] });
        const writer = await clientFor(createOnly.token);
        try {
            expect((await writer.listTools()).tools.map((tool) => tool.name)).toEqual(['create_price_alert']);
            expect((await writer.callTool({ name: 'create_price_alert', arguments: alertInput })).isError).not.toBe(true);
        } finally { await writer.close(); }
    });
    it('isolates concurrent users and deduplicates concurrent cross-token alert retries', async () => {
        const a = await issueToken(String(alice), { name: 'A', scopes: allScopes });
        const a2 = await issueToken(String(alice), { name: 'A2', scopes: allScopes });
        const b = await issueToken(String(bob), { name: 'B', scopes: allScopes });
        const clients = await Promise.all([clientFor(a.token), clientFor(a2.token), clientFor(b.token)]);
        try {
            await Promise.all([
                clients[0].callTool({ name: 'add_to_watchlist', arguments: { symbol: 'AAPL' } }),
                clients[2].callTool({ name: 'add_to_watchlist', arguments: { symbol: 'MSFT' } }),
            ]);
            expect((await clients[0].callTool({ name: 'get_watchlist', arguments: {} })).structuredContent).toMatchObject({ items: [{ symbol: 'AAPL' }] });
            expect((await clients[2].callTool({ name: 'get_watchlist', arguments: {} })).structuredContent).toMatchObject({ items: [{ symbol: 'MSFT' }] });
            const [first, retry] = await Promise.all(clients.slice(0, 2).map((client) => client.callTool({ name: 'create_price_alert', arguments: alertInput })));
            expect((first.structuredContent as { alert: { id: string } }).alert.id).toBe((retry.structuredContent as { alert: { id: string } }).alert.id);
            expect(await alertModel(mongoose).countDocuments()).toBe(1);
        } finally { await Promise.all(clients.map((client) => client.close())); }
    });
    it('rejects attacker-selected owners and returns explicit errors on business storage failure', async () => {
        const issued = await issueToken(String(alice), { name: 'AI', scopes: allScopes });
        const client = await clientFor(issued.token);
        try {
            const bad = await client.callTool({ name: 'add_to_watchlist', arguments: { symbol: 'AAPL', userId: String(bob) } });
            expect(bad.isError).toBe(true);
            expect(await watchlistModel(mongoose).countDocuments()).toBe(0);
            vi.spyOn(watchlistModel(mongoose), 'find').mockImplementationOnce(() => { throw new Error('mongodb secret'); });
            const failed = await client.callTool({ name: 'get_watchlist', arguments: {} });
            expect(failed).toMatchObject({ isError: true, structuredContent: { error: { code: 'INTERNAL_ERROR' } } });
            expect(JSON.stringify(failed)).not.toContain('mongodb secret');
        } finally { await client.close(); }
    });
    it('enforces origins and browser preflight without relying on request Host', async () => {
        const issued = await issueToken(String(alice), config);
        const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
        expect((await rpc(issued.token, body, { origin: 'https://evil.example' })).status).toBe(403);
        const allowed = await rpc(issued.token, body, { origin: 'https://openstock.example' });
        expect(allowed.status).toBe(200);
        expect(allowed.headers.get('access-control-allow-origin')).toBe('https://openstock.example');
        process.env.MCP_ALLOWED_ORIGINS = 'https://ai.example';
        expect((await rpc(issued.token, body, { origin: 'https://ai.example' })).status).toBe(200);
        const preflight = await fetch(`${endpoint}/api/mcp`, { method: 'OPTIONS', headers: {
            origin: 'https://ai.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type,mcp-protocol-version',
        } });
        expect(preflight.status).toBe(204);
        expect(preflight.headers.get('access-control-allow-credentials')).toBeNull();
        expect((await OPTIONS(new Request('http://localhost/api/mcp', { headers: { origin: 'https://ai.example', 'access-control-request-headers': 'x-unsafe' } }))).status).toBe(403);
    });
    it('enforces streamed size even with a misleading length and rejects batches and parse errors', async () => {
        const issued = await issueToken(String(alice), config);
        const oversized = new Request('http://localhost/api/mcp', { method: 'POST', headers: { authorization: `Bearer ${issued.token}`, 'content-length': '1' }, body: 'x'.repeat(65537) });
        expect((await POST(oversized)).status).toBe(413);
        expect((await rpc(issued.token, 'x'.repeat(65537))).status).toBe(413);
        expect((await rpc(issued.token, '{')).status).toBe(400);
        expect((await rpc(issued.token, [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }])).status).toBe(400);
        const unsupported = await rpc(issued.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { 'mcp-protocol-version': '1900-01-01' });
        expect(unsupported.status).toBe(400);
        const method = await fetch(`${endpoint}/api/mcp`);
        expect(method.status).toBe(405);
        expect(method.headers.get('cache-control')).toBe('no-store');
        expect((await fetch(`${endpoint}/api/mcp`, { method: 'POST', headers: { cookie: 'better-auth.session_token=anything' }, body: '{}' })).status).toBe(401);
    });
    it('shares request and creation budgets across tokens and returns Retry-After', async () => {
        const a = await issueToken(String(alice), { name: 'A', scopes: allScopes });
        const b = await issueToken(String(alice), { name: 'B', scopes: allScopes });
        const window = Math.floor(Date.now() / 60000) * 60000;
        await mongoose.connection.db!.collection('mcp_rate_limits').insertOne({ _id: JSON.stringify([String(alice), 'creates', window]) as never, count: 29, expiresAt: new Date(window + 120000) });
        const create = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_to_watchlist', arguments: { symbol: 'AAPL' } } };
        expect((await rpc(a.token, create)).status).toBe(200);
        const denied = await rpc(b.token, create);
        expect(denied.status).toBe(429);
        expect(Number(denied.headers.get('retry-after'))).toBeGreaterThan(0);
        await mongoose.connection.db!.collection('mcp_rate_limits').updateOne({ _id: JSON.stringify([String(alice), 'requests', window]) as never }, { $set: { count: 120 } });
        expect((await rpc(a.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(429);
    });
    it('atomically counts concurrent first hits and fails closed if counter storage fails', async () => {
        await Promise.all(Array.from({ length: 40 }, () => consumeMcpBudget(String(alice), 'requests')));
        const counter = await mongoose.connection.db!.collection('mcp_rate_limits').findOne({});
        expect(counter!.count).toBe(40);
        const issued = await issueToken(String(alice), config);
        const db = mongoose.connection.db!;
        const original = db.collection.bind(db);
        vi.spyOn(db, 'collection').mockImplementation((...args: Parameters<typeof db.collection>) => {
            if (args[0] === 'mcp_rate_limits') throw new Error('private storage details');
            return original(...args);
        });
        const failed = await rpc(issued.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
        expect(failed.status).toBe(503);
        expect(await failed.text()).not.toContain('private');
    });
});

describe('personal token persistence and management with real MongoDB', () => {
    it('stores only a digest, generates 32-byte unique secrets, and never lists secrets', async () => {
        const first = await issueToken(String(alice), config);
        const second = await issueToken(String(alice), config);
        expect(first.token).not.toEqual(second.token);
        expect(Buffer.from(first.token.slice(8), 'base64url')).toHaveLength(32);
        const stored = await mongoose.connection.db!.collection('mcptokens').findOne({ userId: String(alice) });
        expect(stored!.digest).toBe(tokenDigest(first.token));
        expect(JSON.stringify(stored)).not.toContain(first.token);
        const listed = await listTokens(String(alice));
        expect(listed).toHaveLength(2);
        expect(JSON.stringify(listed)).not.toContain(first.token);
        expect(JSON.stringify(listed)).not.toContain(stored!.digest);
        expect(await listTokens(String(bob))).toEqual([]);
    });
    it('uses the authoritative web user and exposes a new secret only in the create response', async () => {
        const result = await createMcpToken({ name: 'Bot', scopes: ['alerts:read'] });
        expect(result.success).toBe(true);
        if (!result.success) throw new Error(result.error);
        expect((await getMcpTokens())[0].id).toBe(result.metadata.id);
        expect(JSON.stringify(await getMcpTokens())).not.toContain(result.token);
        expect(await mcpTokenModel(mongoose).exists({ _id: result.metadata.id, userId: String(alice) })).toBeTruthy();
        flags.unauthorized = true;
        await expect(createMcpToken({ name: 'Bot', scopes: ['alerts:read'] })).rejects.toThrow('Unauthorized');
        await expect(revokeMcpToken(result.metadata.id)).rejects.toThrow('Unauthorized');
        await expect(getMcpTokens()).rejects.toThrow('Unauthorized');
    });
    it('validates configuration before persisting any token', async () => {
        for (const input of [{ name: '', scopes: ['alerts:read'] }, { name: 'x', scopes: [] }, { ...config, expiresInDays: 1 }]) {
            await expect(issueToken(String(alice), input)).rejects.toMatchObject({ status: 400 });
        }
        expect(await mcpTokenModel(mongoose).countDocuments()).toBe(0);
    });
    it('cannot revoke another user token and own revocation is idempotent', async () => {
        const issued = await issueToken(String(alice), config);
        await revokeToken(String(bob), issued.metadata.id);
        await expect(authenticateMcp(request(issued.token))).resolves.toMatchObject({ userId: String(alice) });
        await revokeMcpToken(issued.metadata.id);
        const once = await listTokens(String(alice));
        await revokeMcpToken(issued.metadata.id);
        expect(await listTokens(String(alice))).toEqual(once);
        await expect(authenticateMcp(request(issued.token))).rejects.toMatchObject({ status: 401 });
    });
    it('authenticates every request and rejects expired or orphaned tokens', async () => {
        const issued = await issueToken(String(alice), config);
        expect(await authenticateMcp(request(issued.token))).toEqual({ userId: String(alice), tokenId: issued.metadata.id, scopes: config.scopes });
        await mcpTokenModel(mongoose).updateOne({ _id: issued.metadata.id }, { $set: { expiresAt: new Date(0) } });
        await expect(authenticateMcp(request(issued.token))).rejects.toMatchObject({ status: 401 });
        await mcpTokenModel(mongoose).updateOne({ _id: issued.metadata.id }, { $set: { expiresAt: new Date(Date.now() + 100_000) } });
        await mongoose.connection.db!.collection('user').deleteOne({ _id: alice });
        await expect(authenticateMcp(request(issued.token))).rejects.toMatchObject({ status: 401 });
    });
    it('rejects missing, malformed, unknown, Cookie-only and URL-only tokens', async () => {
        for (const req of [request(), request('wrong'), request(`ost_mcp_${'a'.repeat(43)}`), request(undefined, { cookie: 'better-auth.session_token=value' }), new Request('http://localhost/api/mcp?token=secret')]) {
            await expect(authenticateMcp(req)).rejects.toMatchObject({ status: 401 });
        }
    });
    it('fails closed on authentication storage errors without leaking details', async () => {
        const issued = await issueToken(String(alice), config);
        vi.spyOn(mcpTokenModel(mongoose), 'findOne').mockImplementationOnce(() => { throw new Error('secret database details'); });
        await expect(authenticateMcp(request(issued.token))).rejects.toMatchObject({ status: 503, message: 'SERVICE_UNAVAILABLE' });
    });
});

describe('watchlists using actual unique indexes and atomic updates', () => {
    it('normalizes and isolates default watchlists and shares them with website reads', async () => {
        const doc = await ensureWatchlistItem(String(alice), ' aapl ');
        expect(doc.company).toBe('AAPL');
        expect(await readWatchlist(String(bob))).toEqual([]);
        expect((await getUserWatchlist())[0].symbol).toBe('AAPL');
        const replay = await ensureWatchlistItem(String(alice), 'AAPL', 'Changed');
        expect(String(replay._id)).toBe(String(doc._id));
        expect(replay.company).toBe(doc.company);
        expect(replay.addedAt).toEqual(doc.addedAt);
    });
    it('creates at most one record for concurrent additions of the same symbol', async () => {
        const results = await Promise.all(Array.from({ length: 8 }, () => ensureWatchlistItem(String(alice), 'AAPL')));
        expect(new Set(results.map((doc) => String(doc._id))).size).toBe(1);
        expect(await watchlistModel(mongoose).countDocuments({ userId: String(alice) })).toBe(1);
    });
    it('enforces the default list cap but permits duplicates at capacity', async () => {
        await watchlistModel(mongoose).insertMany(Array.from({ length: 50 }, (_, i) => ({ userId: String(alice), symbol: `S${i}`, company: 'Company' })));
        await expect(ensureWatchlistItem(String(alice), 'AAPL')).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
        await expect(ensureWatchlistItem(String(alice), 'S0')).resolves.toHaveProperty('symbol', 'S0');
    });
    it('returns the same record for concurrent additions taking the last available slot', async () => {
        await watchlistModel(mongoose).insertMany(Array.from({ length: 49 }, (_, i) => ({ userId: String(alice), symbol: `S${i}`, company: 'Company' })));
        const added = await Promise.all(Array.from({ length: 12 }, () => ensureWatchlistItem(String(alice), 'AAPL')));
        expect(new Set(added.map((doc) => String(doc._id))).size).toBe(1);
        expect(await watchlistModel(mongoose).countDocuments()).toBe(50);
    });
    it('enforces group ownership, normalized names, unique names and ten-group cap', async () => {
        const group = await createGroup(String(alice), ' My   list ');
        expect(group.name).toBe('My list');
        expect(await readGroups(String(bob))).toEqual([]);
        await expect(createGroup(String(alice), 'My list')).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
        for (const id of [String(group._id), 'invalid', new ObjectId().toHexString()]) {
            await expect(ensureGroupItem(String(bob), id, 'AAPL')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        }
        await Promise.all(Array.from({ length: 9 }, (_, i) => createGroup(String(alice), `Group ${i}`)));
        await expect(createGroup(String(alice), 'Extra')).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
    });
    it('does not lose concurrent members or overwrite duplicates, including at capacity', async () => {
        const group = await createGroup(String(alice), 'Group');
        await Promise.all(Array.from({ length: 50 }, (_, i) => ensureGroupItem(String(alice), String(group._id), `S${i}`)));
        expect((await readGroups(String(alice)))[0].symbols).toHaveLength(50);
        const result = await ensureGroupItem(String(alice), String(group._id), 'S0', 'Changed');
        expect(result.item.company).toBe('S0');
        await expect(ensureGroupItem(String(alice), String(group._id), 'EXTRA')).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
        expect(await readWatchlist(String(alice))).toHaveLength(0);
    });
});

describe('fixed alert persistence, replay and paginated reads', () => {
    it('creates server-owned defaults and shares saved data with website reads', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        const result = await createFixedAlert(String(alice), alertInput);
        expect(result.alert).toMatchObject({ symbol: 'AAPL', currency: 'USD', target: 'PRICE', active: true, triggered: false });
        expect(new Date(result.alert.expiresAt).getTime() - Date.now()).toBeGreaterThan(89 * 86_400_000);
        expect((await getUserAlerts())[0]._id).toBe(result.alert.id);
        expect((await listAlertPage(String(bob))).alerts).toEqual([]);
        expect(JSON.stringify(result)).not.toMatch(/userId|mcpRequestHash|mcpIdempotencyKey/);
        expect(fetchSpy).not.toHaveBeenCalled();
    });
    it('replays across concurrent calls and rejects payload changes', async () => {
        const results = await Promise.all(Array.from({ length: 8 }, () => createFixedAlert(String(alice), alertInput)));
        expect(new Set(results.map((result) => result.alert.id)).size).toBe(1);
        expect(await alertModel(mongoose).countDocuments()).toBe(1);
        await expect(createFixedAlert(String(alice), { ...alertInput, targetPrice: 201 })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
        expect((await createFixedAlert(String(bob), alertInput)).replayed).toBe(false);
    });
    it('replays at capacity and after the feature is disabled without extending expiry', async () => {
        const original = await createFixedAlert(String(alice), alertInput);
        await alertModel(mongoose).insertMany(Array.from({ length: 49 }, () => ({ userId: String(alice), symbol: 'AAPL', targetPrice: 100, condition: 'ABOVE' })));
        await expect(createFixedAlert(String(alice), { ...alertInput, idempotencyKey: 'new' })).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
        flags.alertsEnabled = false;
        expect((await createFixedAlert(String(alice), alertInput)).alert).toEqual(original.alert);
        await expect(createFixedAlert(String(alice), { ...alertInput, idempotencyKey: 'other' })).rejects.toMatchObject({ code: 'FEATURE_DISABLED' });
        expect((await listAlertPage(String(alice))).alerts).toHaveLength(50);
    });
    it('deduplicates concurrent retries while filling the last active alert slot', async () => {
        await alertModel(mongoose).insertMany(Array.from({ length: 49 }, () => ({ userId: String(alice), symbol: 'AAPL', targetPrice: 100, condition: 'ABOVE' })));
        const created = await Promise.all(Array.from({ length: 12 }, () => createFixedAlert(String(alice), alertInput)));
        expect(new Set(created.map((result) => result.alert.id)).size).toBe(1);
        expect(await alertModel(mongoose).countDocuments()).toBe(50);
    });
    it('rejects unsupported codes and invalid target prices', async () => {
        await expect(createFixedAlert(String(alice), { ...alertInput, symbol: 'RELIANCE.NS' })).rejects.toMatchObject({ code: 'UNSUPPORTED_SYMBOL' });
        for (const targetPrice of [0, -1, Infinity, NaN]) {
            await expect(createFixedAlert(String(alice), { ...alertInput, targetPrice })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
        }
        expect(await alertModel(mongoose).countDocuments()).toBe(0);
    });
    it('paginates equal timestamps without duplicates and includes old SMA/expired records', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        const date = new Date('2026-01-01T00:00:00Z');
        await alertModel(mongoose).insertMany(Array.from({ length: 5 }, (_, i) => ({ userId: String(alice), symbol: 'AAPL', targetPrice: i + 1, condition: 'ABOVE', createdAt: date, expiresAt: date, ...(i === 0 ? { target: 'SMA', smaPeriod: 50 } : {}) })));
        const first = await listAlertPage(String(alice), 2);
        const second = await listAlertPage(String(alice), 2, first.nextCursor!);
        const last = await listAlertPage(String(alice), 2, second.nextCursor!);
        expect(new Set([...first.alerts, ...second.alerts, ...last.alerts].map((row) => row.id)).size).toBe(5);
        expect(last.nextCursor).toBeNull();
        expect(last.alerts[0]).toMatchObject({ target: 'SMA', smaPeriod: 50 });
        expect((await listAlertPage(String(bob), 2, first.nextCursor!)).alerts).toEqual([]);
        await expect(listAlertPage(String(alice), 2, 'bad')).rejects.toThrow();
        expect(fetchSpy).not.toHaveBeenCalled();
    });
    it('permits a new request using a key after its original alert was deleted', async () => {
        const first = await createFixedAlert(String(alice), alertInput);
        await alertModel(mongoose).deleteOne({ _id: first.alert.id });
        const second = await createFixedAlert(String(alice), alertInput);
        expect(second.alert.id).not.toBe(first.alert.id);
        expect(second.replayed).toBe(false);
    });
});
