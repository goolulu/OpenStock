import { z } from 'zod';

const chartTime = z.iso.date().describe('Exact candle time returned by get_candles, in YYYY-MM-DD format.');
const chartPrice = z.number().finite().positive();
const point = z.strictObject({ time: chartTime, price: chartPrice });

const trendLine = z.strictObject({
    type: z.literal('trend_line'),
    start: point,
    end: point,
}).refine(({ start, end }) => start.time < end.time, {
    path: ['end', 'time'], message: 'End time must be after start time',
});

const priceZone = z.strictObject({
    type: z.literal('price_zone'),
    startTime: chartTime,
    endTime: chartTime,
    low: chartPrice,
    high: chartPrice,
}).refine(({ startTime, endTime }) => startTime <= endTime, {
    path: ['endTime'], message: 'End time must be on or after start time',
}).refine(({ low, high }) => low < high, {
    path: ['high'], message: 'High must be greater than low',
});

const candleRange = z.strictObject({
    type: z.literal('candle_range'),
    startTime: chartTime,
    endTime: chartTime,
}).refine(({ startTime, endTime }) => startTime <= endTime, {
    path: ['endTime'], message: 'End time must be on or after start time',
});

export const chartPatternTimeframes = ['1d', '1w'] as const;
const chartPatternFrame = z.enum(chartPatternTimeframes);
const chartDrawing = z.discriminatedUnion('type', [trendLine, priceZone, candleRange]);

export const chartPatternFields = {
    timeframe: chartPatternFrame,
    label: z.string().trim().min(1).max(80),
    note: z.string().trim().min(1).max(1000).optional(),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
    drawings: z.array(chartDrawing).min(1).max(12),
    idempotencyKey: z.string().trim().min(1).max(128),
};

export type ChartPatternTimeframe = z.output<typeof chartPatternFrame>;
export type ChartDrawing = z.output<typeof chartDrawing>;
export type ChartPatternInput = z.output<z.ZodObject<typeof chartPatternFields>> & { symbol: string };
export type ChartPattern = Omit<ChartPatternInput, 'idempotencyKey'> & { id: string; createdAt: string };

export function chartPatternCurrencyIsValid({ currency, drawings }: Pick<ChartPatternInput, 'currency' | 'drawings'>) {
    return currency !== undefined || drawings.every(({ type }) => type === 'candle_range');
}
