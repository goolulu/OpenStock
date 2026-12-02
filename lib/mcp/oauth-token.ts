import { getAuth } from '@/lib/better-auth/auth';
import type { McpIdentity } from './contracts';
import { McpHttpError } from './tokens';
import { McpOAuthStatus, type McpOAuthConfig } from './oauth-config';
import { MCP_OAUTH_ACCESS_PREFIX } from './oauth-provider';

enum OAuthRejectionReason {
    Inactive = 'inactive',
    Claims = 'claims',
    Audience = 'audience',
    Scope = 'scope',
}

function rejectAccess(clientId: string, reason: OAuthRejectionReason): never {
    console.warn('MCP OAuth access token rejected', { clientId, reason });
    throw new McpHttpError(401, 'UNAUTHORIZED');
}

export function readMcpOAuthBearer(request: Request): string | undefined {
    const token = /^Bearer ([a-zA-Z0-9_-]{1,256})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    return token?.startsWith(MCP_OAUTH_ACCESS_PREFIX) ? token : undefined;
}

export async function authenticateMcpOAuth(token: string, config: McpOAuthConfig): Promise<McpIdentity> {
    if (config.status !== McpOAuthStatus.Enabled) throw new McpHttpError(401, 'UNAUTHORIZED');

    let record;
    try {
        const instance = await getAuth();
        if (!instance.api.oauth2Introspect) throw new Error('OAuth provider unavailable');
        record = await instance.api.oauth2Introspect({ body: {
            client_id: config.clientId,
            client_secret: config.clientSecret,
            token,
            token_type_hint: 'access_token',
        } });
    } catch {
        console.error('MCP OAuth token verification unavailable. Check the registered client credentials and MongoDB.', { clientId: config.clientId });
        throw new McpHttpError(503, 'SERVICE_UNAVAILABLE');
    }
    if (!record.active) rejectAccess(config.clientId, OAuthRejectionReason.Inactive);
    if (record.iss !== config.issuer || record.client_id !== config.clientId
        || typeof record.sub !== 'string' || !record.sub
        || typeof record.exp !== 'number' || record.exp <= Math.floor(Date.now() / 1_000)
        || typeof record.token_type !== 'string' || record.token_type.toLowerCase() !== 'bearer') {
        rejectAccess(config.clientId, OAuthRejectionReason.Claims);
    }
    const audiences = Array.isArray(record.aud) ? record.aud : [record.aud];
    if (audiences.length !== 1 || audiences[0] !== config.resource) rejectAccess(config.clientId, OAuthRejectionReason.Audience);

    // Introspection only supplies a subject for an existing user. Protocol scopes never grant tools.
    const granted = new Set(typeof record.scope === 'string' ? record.scope.split(' ') : []);
    const scopes = config.toolScopes.filter((scope) => granted.has(scope));
    if (!scopes.length) rejectAccess(config.clientId, OAuthRejectionReason.Scope);
    return { userId: record.sub, scopes };
}
