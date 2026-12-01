import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('@/database/mongoose', async () => {
    const { default: mongoose } = await import('mongoose');
    return {
        connectToDatabase: async () => mongoose,
        isWorkersRuntime: () => false,
    };
});

import { chartPatternCurrencyIsValid, chartPatternFields } from '@/lib/chart-patterns';
import { DomainError } from '@/lib/services/errors';
import { readChartPatterns, saveChartPattern } from '@/lib/services/chart-patterns';

const schema = z.strictObject({ symbol: z.string(), ...chartPatternFields }).refine(chartPatternCurrencyIsValid);
const start = '2026-11-23';
const end = '2026-11-27';
const base = { symbol: 'AAPL', timeframe: '1d', label: 'Breakout region', idempotencyKey: 'chart-pattern-1' };
const drawings = [
    { type: 'trend_line', start: { time: start, price: 100 }, end: { time: end, price: 104 } },
    { type: 'price_zone', startTime: start, endTime: end, low: 100, high: 104 },
    { type: 'candle_range', startTime: start, endTime: end },
];

describe('chart pattern contract', () => {
    it('requires a price unit for price-based drawings and validates ordered anchors and prices', () => {
        expect(schema.parse({ ...base, currency: 'usd', drawings }).currency).toBe('USD');
        expect(schema.safeParse({ ...base, drawings }).success).toBe(false);
        expect(schema.safeParse({ ...base, drawings: [drawings[2]] }).success).toBe(true);
        for (const drawing of [
            { type: 'trend_line', start: { time: end, price: 100 }, end: { time: start, price: 104 } },
            { type: 'trend_line', start: { time: start, price: 100 }, end: { time: start, price: 104 } },
            { type: 'price_zone', startTime: start, endTime: end, low: 104, high: 100 },
            { type: 'candle_range', startTime: end, endTime: start },
            { type: 'candle_range', startTime: '2026-11-31', endTime: end },
        ]) {
            expect(schema.safeParse({ ...base, currency: 'USD', drawings: [drawing] }).success).toBe(false);
        }
    });
});

describe('chart pattern persistence', () => {
    let database: MongoMemoryServer;

    beforeAll(async () => {
        database = await MongoMemoryServer.create();
        await mongoose.connect(database.getUri());
    }, 30_000);

    afterAll(async () => {
        await mongoose.disconnect();
        await database?.stop();
    });

    it('stores retry-safe private drawings and bypasses expired history checks only for exact retries', async () => {
        const input = schema.parse({ ...base, currency: 'USD', drawings });
        const validate = vi.fn(async () => {});
        const results = await Promise.all([
            saveChartPattern('alice', input, validate),
            saveChartPattern('alice', input, validate),
        ]);
        expect(results.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
        expect(results[0].pattern).toEqual(results[1].pattern);
        expect(results[0].pattern.drawings).toEqual(drawings);
        expect(results[0].pattern).not.toHaveProperty('idempotencyKey');

        const historyUnavailable = vi.fn(async () => {
            throw new DomainError('NOT_FOUND', 'History unavailable');
        });
        expect(await saveChartPattern('alice', input, historyUnavailable)).toEqual({
            pattern: results[0].pattern, replayed: true,
        });
        await expect(saveChartPattern('alice', { ...input, label: 'New content' }, historyUnavailable))
            .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
        expect(historyUnavailable).not.toHaveBeenCalled();

        await expect(saveChartPattern('bob', input, historyUnavailable)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(await readChartPatterns('bob', 'AAPL')).toEqual([]);
        expect(await readChartPatterns('alice', 'MSFT')).toEqual([]);
        expect(await readChartPatterns('alice', 'AAPL')).toEqual([results[0].pattern]);
    });
});
