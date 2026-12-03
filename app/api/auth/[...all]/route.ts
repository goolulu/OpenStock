import { auth, getAuth, withoutSessionCache } from '@/lib/better-auth/auth';
import { getMcpOAuthConfig, McpOAuthStatus } from '@/lib/mcp/oauth-config';
import { oauthError } from '@/lib/mcp/oauth-discovery';

const oauthMethods = new Map([
    ['/api/auth/oauth2/authorize', 'GET'],
    ['/api/auth/oauth2/token', 'POST'],
    ['/api/auth/oauth2/revoke', 'POST'],
    ['/api/auth/oauth2/consent', 'POST'],
]);

async function handleAuthRequest(request: Request): Promise<Response> {
    let pathname: string;
    try {
        pathname = decodeURIComponent(new URL(request.url).pathname).replace(/\/+$/, '');
    } catch {
        return oauthError('invalid_request', 400);
    }
    if (!/^\/api\/auth\/(?:oauth2|admin\/oauth2|\.well-known)(?:\/|$)/.test(pathname)) {
        // Website login and inbound social callbacks continue through the original handler.
        return auth.handler(request);
    }

    // The provider also exposes general client/resource management. Keep those APIs server-only.
    const method = oauthMethods.get(pathname);
    const config = getMcpOAuthConfig();
    if (!method || config.status !== McpOAuthStatus.Enabled) return oauthError('oauth_unavailable', 404);
    if (request.method !== method) return oauthError('invalid_request', 405);

    try {
        const instance = await getAuth();
        if (!instance.api.oauth2Authorize) return oauthError('temporarily_unavailable', 503);
        if (pathname.endsWith('/authorize') || pathname.endsWith('/consent')) {
            // Authorize with the live database session, never the website's five-minute cache.
            const headers = await withoutSessionCache(request.headers);
            if (pathname.endsWith('/authorize') && config.tokenAuthMethod === 'none') {
                const url = new URL(request.url);
                // Some manually configured MCP clients do not send discovery hints.
                // There is exactly one authorized resource; explicit values are never replaced.
                if (url.searchParams.getAll('resource').length > 1) return oauthError('invalid_target', 400);
                if (url.searchParams.getAll('scope').length > 1) return oauthError('invalid_scope', 400);
                if (!url.searchParams.has('resource')) url.searchParams.set('resource', config.resource);
                if (!url.searchParams.has('scope')) url.searchParams.set('scope', config.scopes.join(' '));
                request = new Request(url, { method: request.method, headers });
            } else {
                request = new Request(request, { headers });
            }
        }
        const response = await instance.handler(request);
        const status = response.status;
        if (status >= 500) {
            console.error('MCP OAuth endpoint failed. Check provider configuration and MongoDB.', { pathname, status, clientId: config.clientId });
            return oauthError('temporarily_unavailable', 503);
        }
        if (pathname.endsWith('/token') || pathname.endsWith('/revoke')) {
            const details = { pathname, status, clientId: config.clientId };
            if (response.ok) console.info('MCP OAuth request completed', details);
            else console.warn('MCP OAuth request rejected. Check client registration and grant validity.', details);
        }
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'no-store');
        headers.set('Referrer-Policy', 'no-referrer');
        return new Response(response.body, { status: response.status, headers });
    } catch {
        console.error('MCP OAuth endpoint unavailable. Check the provider configuration and MongoDB.', { pathname, clientId: config.clientId });
        return oauthError('temporarily_unavailable', 503);
    }
}

export const GET = handleAuthRequest;
export const POST = handleAuthRequest;
