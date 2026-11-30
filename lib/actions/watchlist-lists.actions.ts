'use server';

import { connectToDatabase } from '@/database/mongoose';
import { watchlistListModel } from '@/database/models/watchlist-list.model';
import { revalidatePath } from 'next/cache';
import { requireUserId, requireUserIdForRead } from '@/lib/better-auth/auth';
import {
    MAX_LISTS,
    MAX_LIST_SYMBOLS,
    normalizeCompany,
    normalizeListName,
    normalizeSymbol,
} from '@/lib/watchlist-lists';
import { getErrorTranslator } from '@/i18n/errors';
import { createGroup, readGroups } from '@/lib/services/watchlist';
import { DomainError } from '@/lib/services/errors';

export type WatchlistListSummary = {
    id: string;
    name: string;
    count: number;
    symbols: { symbol: string; company: string }[];
};

// Named lists are only shown on /watchlist, unlike the starred watchlist which the sidebar reads
// on every page — so there is no reason to revalidate the whole layout after a write here.
const revalidate = () => revalidatePath('/watchlist');

// A malformed id would make Mongoose throw a CastError; treating it as "not found" keeps a guessed
// id indistinguishable from a list the user does not own.
const isObjectId = (id: unknown): boolean => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);

const toSummary = (doc: {
    _id: unknown;
    name: string;
    symbols: readonly { symbol: string; company: string }[];
}): WatchlistListSummary => ({
    id: String(doc._id),
    name: doc.name,
    count: doc.symbols.length,
    symbols: doc.symbols.map(({ symbol, company }) => ({ symbol, company })),
});


const notFound = async () => ({ error: (await getErrorTranslator())('listNotFound') });

export async function getWatchlistLists(): Promise<WatchlistListSummary[]> {
    const userId = await requireUserIdForRead();
    try {
        const lists = await readGroups(userId);
        return lists.map(toSummary);
    } catch (error) {
        console.error('Error fetching named lists:', error);
        return [];
    }
}

export async function createWatchlistList(name: string): Promise<{ error: string } | WatchlistListSummary> {
    const userId = await requireUserId();
    const clean = normalizeListName(name);
    if (!clean) return { error: (await getErrorTranslator())('listNameInvalid') };
    try {
        const created = await createGroup(userId, clean);
        revalidate();
        return toSummary(created);
    } catch (error) {
        // Two tabs creating the same name at once still land on the unique index.
        if (error instanceof DomainError) {
            if (error.code === 'ALREADY_EXISTS') return { error: (await getErrorTranslator())('listExists', { name: clean }) };
            if (error.code === 'LIMIT_EXCEEDED') return { error: (await getErrorTranslator())('listLimit', { max: MAX_LISTS }) };
        }
        console.error('Error creating a named list:', error);
        throw new Error('Failed to create the list');
    }
}

export async function addSymbolToList(
    listId: string,
    symbol: string,
    company: string
): Promise<{ error: string } | { success: true }> {
    const userId = await requireUserId();
    const ticker = normalizeSymbol(symbol);
    if (!ticker) return { error: (await getErrorTranslator())('symbolInvalid') };
    try {
        const WatchlistList = watchlistListModel(await connectToDatabase());
        if (!isObjectId(listId)) return notFound();

        const entry = {
            symbol: ticker,
            company: normalizeCompany(company) || ticker,
            addedAt: new Date(),
        };

        // One atomic update, filtered by owner. The cap and the duplicate rule travel in the
        // same filter: two adds landing at once can never both pass, and a stale read can never
        // rewrite an array that already grew.
        const pushed = await WatchlistList.findOneAndUpdate(
            {
                _id: listId,
                userId,
                'symbols.symbol': { $ne: ticker },
                symbols: { $not: { $size: MAX_LIST_SYMBOLS } },
            },
            { $push: { symbols: entry } },
            { new: true }
        );
        if (pushed) {
            revalidate();
            return { success: true };
        }

        // The push missed: either the symbol is already there (replace it in place, keeping one
        // row) or the list is full or gone, which the owner-scoped read below tells apart.
        const replaced = await WatchlistList.findOneAndUpdate(
            { _id: listId, userId, 'symbols.symbol': ticker },
            { $set: { 'symbols.$.company': entry.company } },
            { new: true }
        );
        if (replaced) {
            revalidate();
            return { success: true };
        }

        const exists = await WatchlistList.findOne({ _id: listId, userId });
        if (!exists) return notFound();
        return { error: (await getErrorTranslator())('listFull', { max: MAX_LIST_SYMBOLS }) };
    } catch (error) {
        console.error('Error adding a symbol to a named list:', error);
        throw new Error('Failed to add the symbol');
    }
}

export async function removeSymbolFromList(
    listId: string,
    symbol: string
): Promise<{ error: string } | { success: true }> {
    const userId = await requireUserId();
    const ticker = normalizeSymbol(symbol);
    if (!ticker) return { error: (await getErrorTranslator())('symbolInvalid') };
    try {
        const WatchlistList = watchlistListModel(await connectToDatabase());
        if (!isObjectId(listId)) return notFound();

        // $pull is idempotent and atomic; removing a symbol that is already gone is not an error.
        const updated = await WatchlistList.findOneAndUpdate(
            { _id: listId, userId },
            { $pull: { symbols: { symbol: ticker } } },
            { new: true }
        );
        if (!updated) return notFound();
        revalidate();
        return { success: true };
    } catch (error) {
        console.error('Error removing a symbol from a named list:', error);
        throw new Error('Failed to remove the symbol');
    }
}

export async function deleteWatchlistList(listId: string): Promise<{ error: string } | { success: true }> {
    const userId = await requireUserId();
    try {
        const WatchlistList = watchlistListModel(await connectToDatabase());
        if (!isObjectId(listId)) return notFound();
        const deleted = await WatchlistList.findOneAndDelete({ _id: listId, userId });
        if (!deleted) return notFound();
        revalidate();
        return { success: true };
    } catch (error) {
        console.error('Error deleting a named list:', error);
        throw new Error('Failed to delete the list');
    }
}
