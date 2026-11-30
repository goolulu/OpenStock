import { Schema, model, models, type Model } from 'mongoose';
import { modelOn, type DbHandle } from '@/database/request-connection';
import { MCP_SCOPES, type McpScope } from '@/lib/mcp/contracts';

export interface McpTokenRecord {
    userId: string; name: string; prefix: string; digest: string; scopes: McpScope[];
    createdAt: Date; expiresAt: Date; revokedAt: Date | null;
}
const schema = new Schema<McpTokenRecord>({
    userId: { type: String, required: true, index: true },
    name: { type: String, required: true, maxlength: 60 },
    prefix: { type: String, required: true },
    digest: { type: String, required: true, select: false },
    scopes: [{ type: String, enum: MCP_SCOPES, required: true }],
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
}, { versionKey: false });
schema.index({ digest: 1 }, { unique: true });
const compiled = (models.McpToken as Model<McpTokenRecord>) || model<McpTokenRecord>('McpToken', schema);
export function mcpTokenModel(db: DbHandle) { return modelOn(db, 'McpToken', schema, compiled); }
