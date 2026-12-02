'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { registerMcpOAuthClient } from '@/lib/mcp/oauth-registration';
import { submitMcpOAuthConsent } from '@/lib/mcp/oauth-flow';

export async function configureMcpOAuthClient() {
    return registerMcpOAuthClient(await headers());
}

export async function chooseMcpOAuthConsent(_previousError: boolean, form: FormData): Promise<boolean> {
    const signedQuery = form.get('signedQuery');
    const accountId = form.get('accountId');
    const choice = form.get('choice');
    if (typeof signedQuery !== 'string' || typeof accountId !== 'string' || (choice !== 'allow' && choice !== 'deny')) return true;

    let destination: string | undefined;
    try {
        destination = await submitMcpOAuthConsent(signedQuery, accountId, choice === 'allow', await headers());
    } catch {
        console.error('MCP OAuth consent failed. Check the session, provider and MongoDB.');
        return true;
    }
    if (!destination) return true;
    redirect(destination);
}
