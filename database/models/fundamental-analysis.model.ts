import { Schema, model, models, type Model } from 'mongoose';
import { modelOn, type DbHandle } from '@/database/request-connection';
import { FUNDAMENTAL_EVENT_KINDS, type FundamentalAnalysisInput } from '@/lib/mcp/contracts';

export type FundamentalAnalysisRecord = Omit<FundamentalAnalysisInput, 'analyzedAt'> & {
    userId: string;
    analyzedAt: Date;
    requestHash: string;
};

const metric = new Schema({ label: String, value: String }, { _id: false });
const source = new Schema({ label: String, url: String }, { _id: false });
const event = new Schema({
    kind: { type: String, enum: FUNDAMENTAL_EVENT_KINDS },
    date: String,
    title: String,
    summary: String,
}, { _id: false });

const schema = new Schema<FundamentalAnalysisRecord>({
    userId: { type: String, required: true },
    symbol: { type: String, required: true },
    analyzedAt: { type: Date, required: true },
    thesis: { type: String, required: true },
    metrics: [metric],
    risks: [String],
    watchNext: [String],
    sources: [source],
    event,
    idempotencyKey: { type: String, required: true },
    requestHash: { type: String, required: true },
}, { versionKey: false });

schema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ userId: 1, symbol: 1, analyzedAt: -1, _id: -1 });

const compiled = (models.FundamentalAnalysis as Model<FundamentalAnalysisRecord>)
    || model<FundamentalAnalysisRecord>('FundamentalAnalysis', schema);
export function fundamentalAnalysisModel(db: DbHandle) {
    return modelOn(db, 'FundamentalAnalysis', schema, compiled);
}
