import { createHash } from 'node:crypto';
import { connectToDatabase } from '@/database/mongoose';
import { alertModel, type IAlert } from '@/database/models/alert.model';
import { hasFmpQuotes } from '@/lib/markets';
import { alertsEnabled } from '@/lib/market-data';
import { decodeAlertCursor } from '@/lib/mcp/contracts';
import type { AlertDto } from '@/lib/mcp/contracts';
import { DomainError, isDuplicateKey } from '@/lib/services/errors';
import { ensureIndexes } from '@/lib/services/indexes';

export const MAX_ACTIVE_ALERTS = 50;
export const ALERT_SYMBOL_PATTERN = /^(BINANCE:[A-Z0-9]{2,20}|[A-Z0-9][A-Z0-9.-]{0,14})$/;
export function validateAlertSymbol(symbol: string) {
    if (!ALERT_SYMBOL_PATTERN.test(symbol)) throw new DomainError('INVALID_ARGUMENT', 'Invalid symbol');
    if (!hasFmpQuotes(symbol)) throw new DomainError('UNSUPPORTED_SYMBOL', 'Alerts are available for US stocks and crypto');
}
export async function readAlerts(userId: string) {
    return alertModel(await connectToDatabase()).find({ userId }).sort({ createdAt: -1 });
}
export const alertDto = (doc: IAlert): AlertDto => ({
    id: String(doc._id), symbol: doc.symbol, target: doc.target ?? 'PRICE', targetPrice: doc.targetPrice,
    condition: doc.condition, ...(doc.target === 'SMA' ? { smaPeriod: doc.smaPeriod } : {}),
    active: doc.active, triggered: doc.triggered, expiresAt: doc.expiresAt.toISOString(), createdAt: doc.createdAt.toISOString(), currency: 'USD',
});
export async function listAlertPage(userId: string, limit = 50, cursor?: string) {
    const after = cursor ? decodeAlertCursor(cursor) : undefined;
    const Model = alertModel(await connectToDatabase());
    const rows = await Model.find({ userId, ...(after ? { $or: [
        { createdAt: { $lt: new Date(after.createdAt) } },
        { createdAt: new Date(after.createdAt), _id: { $lt: after.id } },
    ] } : {}) }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { alerts: page.map(alertDto), nextCursor: rows.length > limit && last
        ? Buffer.from(JSON.stringify({ createdAt: last.createdAt.toISOString(), id: String(last._id) })).toString('base64url') : null };
}
type FixedAlertInput = { symbol: string; targetPrice: number; condition: 'ABOVE' | 'BELOW'; idempotencyKey: string };
export async function createFixedAlert(userId: string, input: FixedAlertInput) {
    const symbol = input.symbol.trim().toUpperCase();
    validateAlertSymbol(symbol);
    if (typeof input.targetPrice !== 'number' || !Number.isFinite(input.targetPrice) || input.targetPrice <= 0
        || !['ABOVE', 'BELOW'].includes(input.condition) || !input.idempotencyKey || input.idempotencyKey.length > 128) {
        throw new DomainError('INVALID_ARGUMENT', 'Invalid alert parameters');
    }
    const Model = alertModel(await connectToDatabase());
    await ensureIndexes(Model);
    const key = { userId, mcpIdempotencyKey: input.idempotencyKey };
    const hash = createHash('sha256').update(JSON.stringify([symbol, input.targetPrice, input.condition])).digest('hex');
    const replay = (doc: IAlert) => {
        if (doc.mcpRequestHash !== hash) throw new DomainError('IDEMPOTENCY_CONFLICT', 'The key was already used with different parameters');
        return { alert: alertDto(doc), replayed: true };
    };
    const existing = await Model.findOne(key).select('+mcpRequestHash');
    if (existing) return replay(existing);
    if (!alertsEnabled) throw new DomainError('FEATURE_DISABLED', 'Price alert creation requires realtime data mode');
    if (await Model.countDocuments({ userId, active: true }) >= MAX_ACTIVE_ALERTS) {
        const saved = await Model.findOne(key).select('+mcpRequestHash');
        if (saved) return replay(saved);
        throw new DomainError('LIMIT_EXCEEDED', 'You can have up to 50 active alerts');
    }
    try {
        const doc = await Model.create({ ...key, mcpRequestHash: hash, symbol, targetPrice: input.targetPrice,
            condition: input.condition, target: 'PRICE', active: true });
        return { alert: alertDto(doc), replayed: false };
    } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        const saved = await Model.findOne(key).select('+mcpRequestHash');
        if (!saved) throw error;
        return replay(saved);
    }
}
