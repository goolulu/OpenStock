import { expect, it, vi } from 'vitest';
const model = vi.hoisted(() => ({ createIndexes: vi.fn(), create: vi.fn() }));
vi.mock('@/database/mongoose', () => ({ connectToDatabase: async () => ({}) }));
vi.mock('@/database/models/mcp-token.model', () => ({ mcpTokenModel: () => model }));
import { issueToken } from '@/lib/mcp/tokens';

it('blocks token persistence if unique index initialization fails and retries initialization', async () => {
    model.createIndexes.mockRejectedValueOnce(new Error('index unavailable')).mockResolvedValueOnce([]);
    model.create.mockImplementation(async (value) => ({ ...value, _id: 'id', createdAt: new Date(), revokedAt: null }));
    await expect(issueToken('alice', { name: 'Bot', scopes: ['alerts:read'] })).rejects.toThrow('index unavailable');
    expect(model.create).not.toHaveBeenCalled();
    await expect(issueToken('alice', { name: 'Bot', scopes: ['alerts:read'] })).resolves.toHaveProperty('metadata.id', 'id');
    expect(model.createIndexes).toHaveBeenCalledTimes(2);
    expect(model.create).toHaveBeenCalledTimes(1);
});
