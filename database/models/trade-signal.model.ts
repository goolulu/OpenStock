import { Schema, model, models, type Model } from 'mongoose';
import { modelOn, type DbHandle } from '@/database/request-connection';
import { PLAN_ZONE_KINDS, PLAN_INVALIDATIONS } from '@/lib/trade-plan';
import { SIGNAL_DIRECTIONS, SIGNAL_TIMEFRAMES, type TradeSignalInput } from '@/lib/mcp/contracts';

export type TradeSignalRecord = Omit<TradeSignalInput, 'analyzedAt'> & {
    userId: string;
    analyzedAt: Date;
    createdAt: Date;
    requestHash: string;
};

const zoneSchema = new Schema({
    kind: { type: String, required: true, enum: PLAN_ZONE_KINDS },
    low: { type: Number, required: true },
    high: Number,
    invalidates: { type: String, enum: PLAN_INVALIDATIONS },
    label: String,
}, { _id: false });

const schema = new Schema<TradeSignalRecord>({
    userId: { type: String, required: true },
    symbol: { type: String, required: true },
    direction: { type: String, required: true, enum: SIGNAL_DIRECTIONS },
    timeframe: { type: String, required: true, enum: SIGNAL_TIMEFRAMES },
    barTime: String,
    analyzedAt: { type: Date, required: true },
    rationale: { type: String, required: true },
    entryPrice: Number,
    stopLoss: Number,
    takeProfit: Number,
    priceZones: { type: [zoneSchema], default: undefined },
    currency: String,
    idempotencyKey: { type: String, required: true },
    createdAt: { type: Date, required: true },
    requestHash: { type: String, required: true },
}, { versionKey: false });

schema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ userId: 1, symbol: 1, analyzedAt: -1, _id: -1 });

const compiled = (models.TradeSignal as Model<TradeSignalRecord>)
    || model<TradeSignalRecord>('TradeSignal', schema);
export function tradeSignalModel(db: DbHandle) { return modelOn(db, 'TradeSignal', schema, compiled); }
