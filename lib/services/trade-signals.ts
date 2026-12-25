import { createHash } from 'node:crypto';
import { connectToDatabase } from '@/database/mongoose';
import { tradeSignalModel, type TradeSignalRecord } from '@/database/models/trade-signal.model';
import { type TradeSignalInput } from '@/lib/mcp/contracts';
import { DomainError, isDuplicateKey } from '@/lib/services/errors';
import { ensureIndexes } from '@/lib/services/indexes';

export const RECENT_TRADE_SIGNAL_LIMIT = 10;

function signalDto(record: TradeSignalRecord & { _id: unknown }) {
    return {
        id: String(record._id),
        symbol: record.symbol,
        direction: record.direction,
        timeframe: record.timeframe,
        barTime: record.barTime,
        analyzedAt: record.analyzedAt.toISOString(),
        rationale: record.rationale,
        entryPrice: record.entryPrice,
        stopLoss: record.stopLoss,
        takeProfit: record.takeProfit,
        ...(record.priceZones?.length ? { priceZones: record.priceZones.map(({kind, low, high, invalidates, label}) => ({ kind, low, ...(high === undefined ? {} : {high}), ...(invalidates === undefined ? {} : {invalidates}), ...(label === undefined ? {} : {label}) })) } : {}),
        currency: record.currency,
        createdAt: record.createdAt.toISOString(),
    };
}

export type TradeSignal = ReturnType<typeof signalDto>;

export async function saveTradeSignal(userId: string, { idempotencyKey, ...signal }: TradeSignalInput) {
    const Signal = tradeSignalModel(await connectToDatabase());
    await ensureIndexes(Signal);
    const identity = { userId, idempotencyKey };
    const requestHash = createHash('sha256').update(JSON.stringify(signal)).digest('hex');
    try {
        const record = await Signal.create({
            ...identity, ...signal, analyzedAt: new Date(signal.analyzedAt), createdAt: new Date(), requestHash,
        });
        return { signal: signalDto(record), replayed: false };
    } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        const record = await Signal.findOne(identity).lean();
        if (!record) throw error;
        if (record.requestHash !== requestHash) {
            throw new DomainError('IDEMPOTENCY_CONFLICT', 'This key has already been used for a different trade signal');
        }
        return { signal: signalDto(record), replayed: true };
    }
}

export async function readTradeSignals(userId: string, symbol: string) {
    const Signal = tradeSignalModel(await connectToDatabase());
    const records = await Signal.find({ userId, symbol }).sort({ analyzedAt: -1, _id: -1 })
        .limit(RECENT_TRADE_SIGNAL_LIMIT).lean();
    return records.map(signalDto);
}
