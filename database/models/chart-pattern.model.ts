import { Schema, model, models, type Model } from 'mongoose';
import { modelOn, type DbHandle } from '@/database/request-connection';
import { chartPatternTimeframes, type ChartPatternInput } from '@/lib/chart-patterns';

export type ChartPatternRecord = ChartPatternInput & {
    userId: string;
    requestHash: string;
    createdAt: Date;
};

const point = new Schema({
    time: String,
    price: Number,
}, { _id: false });

const drawing = new Schema({
    type: { type: String, required: true, enum: ['trend_line', 'price_zone', 'candle_range'] },
    start: point,
    end: point,
    startTime: String,
    endTime: String,
    low: Number,
    high: Number,
}, { _id: false });

const schema = new Schema<ChartPatternRecord>({
    userId: { type: String, required: true },
    symbol: { type: String, required: true },
    timeframe: { type: String, required: true, enum: chartPatternTimeframes },
    label: { type: String, required: true },
    note: String,
    currency: String,
    drawings: [drawing],
    idempotencyKey: { type: String, required: true },
    requestHash: { type: String, required: true },
    createdAt: { type: Date, required: true },
}, { versionKey: false });

schema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ userId: 1, symbol: 1, timeframe: 1, createdAt: -1, _id: -1 });

const compiled = (models.ChartPattern as Model<ChartPatternRecord>)
    || model<ChartPatternRecord>('ChartPattern', schema);

export function chartPatternModel(db: DbHandle) {
    return modelOn(db, 'ChartPattern', schema, compiled);
}
