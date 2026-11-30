import { connectToDatabase } from '@/database/mongoose';
import { watchlistModel } from '@/database/models/watchlist.model';
import { watchlistListModel } from '@/database/models/watchlist-list.model';
import { MAX_LISTS, MAX_LIST_SYMBOLS, normalizeCompany, normalizeListName, normalizeSymbol } from '@/lib/watchlist-lists';
import { DomainError, isDuplicateKey, isObjectId } from '@/lib/services/errors';
import { ensureIndexes } from '@/lib/services/indexes';
import type { GroupDto, WatchlistItemDto } from '@/lib/mcp/contracts';

export const MAX_WATCHLIST = 50;
export function checkedSymbol(raw: unknown) {
    const symbol = normalizeSymbol(raw);
    if (!symbol) throw new DomainError('INVALID_ARGUMENT', 'Invalid symbol');
    return symbol;
}
export async function readWatchlist(userId: string) {
    return watchlistModel(await connectToDatabase()).find({ userId }).sort({ addedAt: -1 });
}
export async function readGroups(userId: string) {
    return watchlistListModel(await connectToDatabase()).find({ userId }).sort({ createdAt: -1 });
}
export const watchlistDto = (doc: { _id: unknown; symbol: string; company: string; addedAt: Date }): WatchlistItemDto => ({
    id: String(doc._id), symbol: doc.symbol, company: doc.company, addedAt: doc.addedAt.toISOString(),
});
export const groupDto = (doc: { _id: unknown; name: string; symbols: { symbol: string; company: string; addedAt: Date }[] }): GroupDto => ({
    id: String(doc._id), name: doc.name, count: doc.symbols.length,
    symbols: doc.symbols.map(({ symbol, company, addedAt }) => ({ symbol, company, addedAt: addedAt.toISOString() })),
});

export async function ensureWatchlistItem(userId: string, rawSymbol: string, company?: string) {
    const symbol = checkedSymbol(rawSymbol);
    const Model = watchlistModel(await connectToDatabase());
    await ensureIndexes(Model);
    const existing = await Model.findOne({ userId, symbol });
    if (existing) return existing;
    if (await Model.countDocuments({ userId }) >= MAX_WATCHLIST) {
        // Another attempt of this same add may have filled the last slot after our first read.
        const saved = await Model.findOne({ userId, symbol });
        if (saved) return saved;
        throw new DomainError('LIMIT_EXCEEDED', 'The watchlist holds up to 50 symbols');
    }
    try {
        return (await Model.findOneAndUpdate({ userId, symbol }, {
            $setOnInsert: { userId, symbol, company: normalizeCompany(company) || symbol, addedAt: new Date() },
        }, { upsert: true, new: true }))!;
    } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        const saved = await Model.findOne({ userId, symbol });
        if (!saved) throw error;
        return saved;
    }
}

export async function createGroup(userId: string, rawName: string) {
    const name = normalizeListName(rawName);
    if (!name) throw new DomainError('INVALID_ARGUMENT', 'Invalid group name');
    const Model = watchlistListModel(await connectToDatabase());
    await Model.init();
    if (await Model.countDocuments({ userId }) >= MAX_LISTS) throw new DomainError('LIMIT_EXCEEDED', 'You can keep up to 10 groups');
    if (await Model.exists({ userId, name })) throw new DomainError('ALREADY_EXISTS', 'A group with this name already exists');
    try {
        const created = await Model.create({ userId, name, symbols: [] });
        try {
            if (await Model.countDocuments({ userId }) > MAX_LISTS) {
                const ids = await Model.find({ userId }).sort({ _id: 1 }).select('_id');
                if (ids.findIndex((doc) => String(doc._id) === String(created._id)) >= MAX_LISTS) {
                    throw new DomainError('LIMIT_EXCEEDED', 'You can keep up to 10 groups');
                }
            }
        } catch (error) {
            try { await Model.deleteOne({ _id: created._id, userId }); } catch { /* Preserve the original failure. */ }
            throw error;
        }
        return created;
    } catch (error) {
        if (isDuplicateKey(error)) throw new DomainError('ALREADY_EXISTS', 'A group with this name already exists');
        throw error;
    }
}

export async function ensureGroupItem(userId: string, groupId: string, rawSymbol: string, company?: string) {
    if (!isObjectId(groupId)) throw new DomainError('NOT_FOUND', 'Group not found');
    const symbol = checkedSymbol(rawSymbol);
    const Model = watchlistListModel(await connectToDatabase());
    const entry = { symbol, company: normalizeCompany(company) || symbol, addedAt: new Date() };
    const updated = await Model.findOneAndUpdate({
        _id: groupId, userId, 'symbols.symbol': { $ne: symbol },
        $expr: { $lt: [{ $size: '$symbols' }, MAX_LIST_SYMBOLS] },
    }, { $push: { symbols: entry } }, { new: true });
    const doc = updated ?? await Model.findOne({ _id: groupId, userId });
    if (!doc) throw new DomainError('NOT_FOUND', 'Group not found');
    const item = doc.symbols.find((row) => row.symbol === symbol);
    if (!item) throw new DomainError('LIMIT_EXCEEDED', 'A group holds up to 50 symbols');
    return { groupId: String(doc._id), item: { symbol: item.symbol, company: item.company, addedAt: item.addedAt.toISOString() } };
}
