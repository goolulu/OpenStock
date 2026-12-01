import { createHash } from 'node:crypto';
import { connectToDatabase } from '@/database/mongoose';
import { chartPatternModel, type ChartPatternRecord } from '@/database/models/chart-pattern.model';
import { chartPatternTimeframes, type ChartDrawing, type ChartPattern, type ChartPatternInput } from '@/lib/chart-patterns';
import { DomainError, isDuplicateKey } from '@/lib/services/errors';
import { ensureIndexes } from '@/lib/services/indexes';

export type { ChartPattern } from '@/lib/chart-patterns';
const PATTERNS_PER_TIMEFRAME = 10;

function drawingDto(drawing: ChartDrawing): ChartDrawing {
    const { type } = drawing;
    if (type === 'trend_line') {
        const { start, end } = drawing;
        return { type, start: { time: start.time, price: start.price }, end: { time: end.time, price: end.price } };
    }
    const { startTime, endTime } = drawing;
    return type === 'price_zone'
        ? { type, startTime, endTime, low: drawing.low, high: drawing.high }
        : { type, startTime, endTime };
}

function patternDto(record: ChartPatternRecord & { _id: unknown }): ChartPattern {
    return {
        id: String(record._id),
        symbol: record.symbol,
        timeframe: record.timeframe,
        label: record.label,
        note: record.note,
        currency: record.currency,
        drawings: record.drawings.map(drawingDto),
        createdAt: record.createdAt.toISOString(),
    };
}

function replay(record: ChartPatternRecord & { _id: unknown }, requestHash: string) {
    if (record.requestHash !== requestHash) {
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'This key has already been used for a different chart pattern');
    }
    return { pattern: patternDto(record), replayed: true };
}

export async function saveChartPattern(
    userId: string,
    { idempotencyKey, ...pattern }: ChartPatternInput,
    validateAnchors: () => Promise<void>,
) {
    const Pattern = chartPatternModel(await connectToDatabase());
    await ensureIndexes(Pattern);
    const identity = { userId, idempotencyKey };
    const requestHash = createHash('sha256').update(JSON.stringify(pattern)).digest('hex');
    const previous = await Pattern.findOne(identity).lean();
    if (previous) return replay(previous, requestHash);

    // Retries use the stored result even if the market data needed for placement has aged out.
    await validateAnchors();
    try {
        const record = await Pattern.create({ ...identity, ...pattern, requestHash, createdAt: new Date() });
        return { pattern: patternDto(record), replayed: false };
    } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        const record = await Pattern.findOne(identity).lean();
        if (!record) throw error;
        return replay(record, requestHash);
    }
}

export async function readChartPatterns(userId: string, symbol: string) {
    const Pattern = chartPatternModel(await connectToDatabase());
    const records = await Promise.all(chartPatternTimeframes.map((timeframe) =>
        Pattern.find({ userId, symbol, timeframe }).sort({ createdAt: -1, _id: -1 })
            .limit(PATTERNS_PER_TIMEFRAME).lean(),
    ));
    return records.flatMap((list) => list.map(patternDto));
}
