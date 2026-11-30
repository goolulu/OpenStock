import { createHash, randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { connectToDatabase } from '@/database/mongoose';
import { mcpTokenModel, type McpTokenRecord } from '@/database/models/mcp-token.model';
import { tokenInputSchema, MCP_SCOPES, type McpIdentity, type TokenMetadata } from '@/lib/mcp/contracts';
import { ensureIndexes } from '@/lib/services/indexes';
import { isObjectId } from '@/lib/services/errors';

export class McpHttpError extends Error {
    constructor(public readonly status: number, public readonly code: string, public readonly retryAfter?: number) {
        super(code);
    }
}
export const tokenDigest = (raw: string) => createHash('sha256').update(raw).digest('hex');
const metadata = (doc: Omit<McpTokenRecord, 'digest'> & { _id: unknown }): TokenMetadata => ({
    id: String(doc._id), name: doc.name, prefix: doc.prefix, scopes: [...doc.scopes],
    createdAt: doc.createdAt.toISOString(), expiresAt: doc.expiresAt.toISOString(), revokedAt: doc.revokedAt?.toISOString() ?? null,
});

// These functions accept server-authenticated identity only; they are not Server Actions.
export async function issueToken(userId: string, input: unknown) {
    const parsed = tokenInputSchema.safeParse(input);
    if (!parsed.success) throw new McpHttpError(400, 'INVALID_ARGUMENT');
    const Token = mcpTokenModel(await connectToDatabase());
    await ensureIndexes(Token);
    const secret = `ost_mcp_${randomBytes(32).toString('base64url')}`;
    const doc = await Token.create({
        userId, name: parsed.data.name, scopes: parsed.data.scopes,
        digest: tokenDigest(secret), prefix: `${secret.slice(0, 16)}…`,
        expiresAt: new Date(Date.now() + parsed.data.expiresInDays * 86_400_000),
    });
    return { token: secret, metadata: metadata(doc) };
}
export async function listTokens(userId: string) {
    const Token = mcpTokenModel(await connectToDatabase());
    return (await Token.find({ userId }).sort({ createdAt: -1 })).map(metadata);
}
export async function revokeToken(userId: string, id: string) {
    if (!isObjectId(id)) return;
    const Token = mcpTokenModel(await connectToDatabase());
    await Token.updateOne({ _id: id, userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
}
export async function authenticateMcp(request: Request): Promise<McpIdentity> {
    const value = request.headers.get('authorization');
    const match = value?.match(/^Bearer (ost_mcp_[A-Za-z0-9_-]{43})$/i);
    if (!match) throw new McpHttpError(401, 'UNAUTHORIZED');
    try {
        const db = await connectToDatabase();
        const doc = await mcpTokenModel(db).findOne({ digest: tokenDigest(match[1]) });
        if (!doc || doc.revokedAt || doc.expiresAt.getTime() <= Date.now()
            || !doc.scopes.length || doc.scopes.some((scope) => !MCP_SCOPES.includes(scope))) {
            throw new McpHttpError(401, 'UNAUTHORIZED');
        }
        const mongo = db.connection.db;
        if (!mongo) throw new Error('Database unavailable');
        // Better Auth's Mongo adapter maps ObjectId user IDs to strings in sessions.
        const user = await mongo.collection<{ _id: ObjectId | string }>('user').findOne({
            _id: isObjectId(doc.userId) ? new ObjectId(doc.userId) : doc.userId,
        }, { projection: { _id: 1 } });
        if (!user) throw new McpHttpError(401, 'UNAUTHORIZED');
        return { userId: doc.userId, tokenId: String(doc._id), scopes: [...doc.scopes] };
    } catch (error) {
        if (error instanceof McpHttpError) throw error;
        throw new McpHttpError(503, 'SERVICE_UNAVAILABLE');
    }
}
