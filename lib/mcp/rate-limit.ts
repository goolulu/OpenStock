import type { Db } from 'mongodb';
import { connectToDatabase } from '@/database/mongoose';
import { McpHttpError } from '@/lib/mcp/tokens';
import { isDuplicateKey } from '@/lib/services/errors';

const indexes = new WeakMap<Db, Promise<unknown>>();
export async function consumeMcpBudget(userId: string, bucket: 'requests' | 'creates') {
    try {
        const db = (await connectToDatabase()).connection.db;
        if (!db) throw new Error('Database unavailable');
        const collection = db.collection<{ _id: string; count: number; expiresAt: Date }>('mcp_rate_limits');
        let index = indexes.get(db);
        if (!index) {
            index = collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch((error) => { indexes.delete(db); throw error; });
            indexes.set(db, index);
        }
        await index;
        const now = Date.now();
        const start = Math.floor(now / 60_000) * 60_000;
        const _id = JSON.stringify([userId, bucket, start]);
        let counter;
        try {
            counter = await collection.findOneAndUpdate({ _id }, {
                $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(start + 120_000) },
            }, { upsert: true, returnDocument: 'after' });
        } catch (error) {
            if (!isDuplicateKey(error)) throw error;
            counter = await collection.findOneAndUpdate({ _id }, { $inc: { count: 1 } }, { returnDocument: 'after' });
        }
        if (!counter) throw new Error('Counter unavailable');
        if (counter.count > (bucket === 'requests' ? 120 : 30)) {
            throw new McpHttpError(429, 'RATE_LIMITED', Math.max(1, Math.ceil((start + 60_000 - now) / 1000)));
        }
    } catch (error) {
        if (error instanceof McpHttpError) throw error;
        throw new McpHttpError(503, 'SERVICE_UNAVAILABLE');
    }
}
