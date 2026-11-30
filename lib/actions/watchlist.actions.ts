'use server';

import { connectToDatabase } from '@/database/mongoose';
import { watchlistModel } from '@/database/models/watchlist.model';
import { revalidatePath } from 'next/cache';
import { requireUserId, requireUserIdForRead } from '@/lib/better-auth/auth';
import { getTranslations } from 'next-intl/server';
import { checkedSymbol, readWatchlist, MAX_WATCHLIST } from '@/lib/services/watchlist';

// Tickers stored by the app (AAPL, BRK.B, RELIANCE.NS, M&M.NS, 0700.HK, BINANCE:BTCUSDT). Server actions take
// untrusted input, and every symbol here becomes FMP calls on /watchlist and in the news digest.


// -- CRUD Operations --

export async function addToWatchlist(symbol: string, company: string) {
    const userId = await requireUserId();
    const ticker = checkedSymbol(String(symbol ?? ''));
    const name = String(company ?? '').trim().slice(0, 120);
    try {
        const Watchlist = watchlistModel(await connectToDatabase());

        if (!(await Watchlist.exists({ userId, symbol: ticker })) && (await Watchlist.countDocuments({ userId })) >= MAX_WATCHLIST) {
            const t = await getTranslations('Errors');
            return { error: t('watchlistFull', { max: MAX_WATCHLIST }) };
        }

        // Upsert to avoid duplicates/errors if it already exists
        const newItem = await Watchlist.findOneAndUpdate(
            { userId, symbol: ticker },
            {
                userId,
                symbol: ticker,
                company: name,
                addedAt: new Date()
            },
            { upsert: true, new: true }
        );

        revalidatePath('/', 'layout'); // sidebar lists the watchlist on every page
        return JSON.parse(JSON.stringify(newItem));
    } catch (error) {
        console.error('Error adding to watchlist:', error);
        throw new Error('Failed to add to watchlist');
    }
}

export async function removeFromWatchlist(symbol: string) {
    const userId = await requireUserId();
    try {
        await watchlistModel(await connectToDatabase()).findOneAndDelete({ userId, symbol: symbol.toUpperCase() });
        revalidatePath('/', 'layout'); // sidebar lists the watchlist on every page
        return { success: true };
    } catch (error) {
        console.error('Error removing from watchlist:', error);
        throw new Error('Failed to remove from watchlist');
    }
}

export async function getUserWatchlist() {
    const userId = await requireUserIdForRead();
    try {
        const watchlist = await readWatchlist(userId);
        return JSON.parse(JSON.stringify(watchlist));
    } catch (error) {
        console.error('Error fetching watchlist:', error);
        return [];
    }
}

// Check if a symbol is in the user's watchlist
export async function isStockInWatchlist(symbol: string) {
    const userId = await requireUserIdForRead();
    try {
        const item = await watchlistModel(await connectToDatabase()).findOne({ userId, symbol: symbol.toUpperCase() });
        return !!item;
    } catch (error) {
        console.error('Error checking watchlist status:', error);
        return false;
    }
}
