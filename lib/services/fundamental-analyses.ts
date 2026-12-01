import { createHash } from 'node:crypto';
import { connectToDatabase } from '@/database/mongoose';
import { fundamentalAnalysisModel, type FundamentalAnalysisRecord } from '@/database/models/fundamental-analysis.model';
import type { FundamentalAnalysisInput } from '@/lib/mcp/contracts';
import { DomainError, isDuplicateKey } from '@/lib/services/errors';
import { ensureIndexes } from '@/lib/services/indexes';

const RECENT_ANALYSES_LIMIT = 20;

function analysisDto(record: FundamentalAnalysisRecord & { _id: unknown }) {
    return {
        id: String(record._id),
        symbol: record.symbol,
        analyzedAt: record.analyzedAt.toISOString(),
        thesis: record.thesis,
        metrics: record.metrics.map(({ label, value }) => ({ label, value })),
        risks: [...record.risks],
        watchNext: [...record.watchNext],
        sources: record.sources.map(({ label, url }) => ({ label, url })),
        event: record.event && {
            kind: record.event.kind, date: record.event.date, title: record.event.title, summary: record.event.summary,
        },
    };
}

export type FundamentalAnalysis = ReturnType<typeof analysisDto>;

export async function saveFundamentalAnalysis(userId: string, { idempotencyKey, ...analysis }: FundamentalAnalysisInput) {
    const Analysis = fundamentalAnalysisModel(await connectToDatabase());
    await ensureIndexes(Analysis);
    const identity = { userId, idempotencyKey };
    const requestHash = createHash('sha256').update(JSON.stringify(analysis)).digest('hex');
    try {
        const record = await Analysis.create({ ...identity, ...analysis, analyzedAt: new Date(analysis.analyzedAt), requestHash });
        return { analysis: analysisDto(record), replayed: false };
    } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        const record = await Analysis.findOne(identity).lean();
        if (!record) throw error;
        if (record.requestHash !== requestHash) {
            throw new DomainError('IDEMPOTENCY_CONFLICT', 'This key has already been used for a different fundamental analysis');
        }
        return { analysis: analysisDto(record), replayed: true };
    }
}

export async function readFundamentalAnalyses(userId: string, symbol: string) {
    const Analysis = fundamentalAnalysisModel(await connectToDatabase());
    const rows = await Analysis.find({ userId, symbol }).sort({ analyzedAt: -1, _id: -1 })
        .limit(RECENT_ANALYSES_LIMIT).lean();
    return rows.map(analysisDto);
}
