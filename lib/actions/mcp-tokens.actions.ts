'use server';

import { revalidatePath } from 'next/cache';
import { requireUserId } from '@/lib/better-auth/auth';
import { issueToken, listTokens, revokeToken, McpHttpError } from '@/lib/mcp/tokens';
import type { TokenInput } from '@/lib/mcp/contracts';

export async function createMcpToken(input: TokenInput) {
    const userId = await requireUserId();
    try {
        const result = await issueToken(userId, input);
        revalidatePath('/profile');
        return { success: true as const, ...result };
    } catch (error) {
        return { success: false as const, error: error instanceof McpHttpError ? error.code : 'INTERNAL_ERROR' };
    }
}
export async function getMcpTokens() {
    const userId = await requireUserId();
    return listTokens(userId);
}
export async function revokeMcpToken(id: string) {
    const userId = await requireUserId();
    try {
        await revokeToken(userId, id);
        revalidatePath('/profile');
        return { success: true as const };
    } catch {
        return { success: false as const, error: 'INTERNAL_ERROR' };
    }
}
