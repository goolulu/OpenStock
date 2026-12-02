import { verifyOAuthQueryParams } from '@better-auth/oauth-provider';
import { getAuth, readAuthoritativeSession, withoutSessionCache } from '@/lib/better-auth/auth';
import { getMcpOAuthConfig, McpOAuthStatus } from './oauth-config';
import { MCP_OAUTH_CONSENT_PATH, MCP_OAUTH_LOGIN_PATH } from './oauth-provider';

/** A short-lived provider-signed request verified against the deployment's client, resource and scope policy. */
export type McpOAuthRequest = {
    signedQuery: string;
    origin: string;
    redirectUri: string;
    scopes: string[];
};

export function oauthQueryFromSearchParams(params: Record<string, string | string[] | undefined>): string {
    const query = new URLSearchParams();
    for (const [name, values] of Object.entries(params)) {
        if (values !== undefined) {
            for (const value of [values].flat()) query.append(name, value);
        }
    }
    return query.toString();
}

export async function readMcpOAuthRequest(signedQuery: string): Promise<McpOAuthRequest | null> {
    const config = getMcpOAuthConfig();
    if (config.status !== McpOAuthStatus.Enabled || typeof signedQuery !== 'string' || signedQuery.length > 8192) return null;
    const query = new URLSearchParams(signedQuery);
    const resources = query.getAll('resource');
    const scopes = query.get('scope')?.split(/\s+/).filter(Boolean) ?? [];
    if (query.get('client_id') !== config.clientId || query.get('redirect_uri') !== config.redirectUri
        || resources.length !== 1 || resources[0] !== config.resource
        || !scopes.some((scope) => scope !== 'offline_access') || scopes.some((scope) => !config.scopes.includes(scope))) return null;

    const instance = await getAuth();
    if (!instance.api.oauth2Authorize) return null;
    const { secret } = await instance.$context;
    // Keep the original signed parameters, including repeated provider-generated fields.
    if (!await verifyOAuthQueryParams(signedQuery, secret)) return null;
    return { signedQuery, origin: config.origin, redirectUri: config.redirectUri, scopes };
}

export function mcpOAuthRedirect(value: unknown, request: McpOAuthRequest): string | undefined {
    if (typeof value !== 'string' || !value) return;
    try {
        const url = new URL(value, request.origin);
        if (url.username || url.password) return;
        if (url.origin === request.origin && [MCP_OAUTH_LOGIN_PATH, MCP_OAUTH_CONSENT_PATH].includes(url.pathname)) return url.href;
        const callback = new URL(request.redirectUri);
        if (url.origin === callback.origin && url.pathname === callback.pathname
            && [...callback.searchParams].every(([key, expected]) => url.searchParams.getAll(key).includes(expected))) return url.href;
    } catch {
        // A malformed provider response must not navigate the browser.
    }
}

export async function readMcpOAuthConsent(signedQuery: string, headers: Headers) {
    const request = await readMcpOAuthRequest(signedQuery);
    if (!request) return null;
    const session = await readAuthoritativeSession(headers);
    return { request, account: session?.user ?? null };
}

export async function submitMcpOAuthConsent(signedQuery: string, accountId: string, accept: boolean, headers: Headers) {
    const consent = await readMcpOAuthConsent(signedQuery, headers);
    // The session might have changed in another tab since this account was displayed.
    if (!consent?.account || consent.account.id !== accountId) return;
    const instance = await getAuth();
    const result = await instance.api.oauth2Consent({
        headers: await withoutSessionCache(headers), body: { accept, oauth_query: consent.request.signedQuery },
    });
    const destination = mcpOAuthRedirect(result.url, consent.request);
    if (destination) console.info('MCP OAuth consent processed', { userId: consent.account.id, accepted: accept });
    return destination;
}
