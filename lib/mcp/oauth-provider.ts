import { getOAuthProviderApi, oauthProvider, type OAuthOptions } from '@better-auth/oauth-provider';
import { APIError, createAuthEndpoint, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { z } from 'zod';
import type { EnabledMcpOAuthConfig } from './oauth-config';

export const MCP_OAUTH_ACCESS_PREFIX = 'ost_oauth_at_';
const MCP_OAUTH_REFRESH_PREFIX = 'ost_oauth_rt_';
export const MCP_OAUTH_GRANT_TYPES = ['authorization_code', 'refresh_token'] as const;
export const MCP_OAUTH_CONSENT_PATH = '/mcp/consent';
export const MCP_OAUTH_LOGIN_PATH = '/mcp/sign-in';

function isMcpResource(value: unknown, resource: string): boolean {
    return value === resource || (Array.isArray(value) && value.length === 1 && value[0] === resource);
}

export function createMcpOAuthPolicy(config: EnabledMcpOAuthConfig) {
    return createAuthMiddleware(async (context) => {
        const path = context.path;
        if (path !== '/oauth2/authorize' && path !== '/oauth2/token' && path !== '/oauth2/revoke') return;
        const data = path === '/oauth2/authorize' ? context.query : context.body;
        if (data?.client_id !== config.clientId) throw new APIError('UNAUTHORIZED', { error: 'invalid_client' });
        if (config.tokenAuthMethod === 'none' && path !== '/oauth2/authorize'
            && (data.client_secret !== undefined || context.headers?.has('authorization'))) {
            throw new APIError('UNAUTHORIZED', { error: 'invalid_client' });
        }
        if (path === '/oauth2/revoke') return;
        if (data.scope !== undefined && (typeof data.scope !== 'string'
            || data.scope.split(' ').some((scope: string) => !config.scopes.includes(scope)))) {
            throw new APIError('BAD_REQUEST', { error: 'invalid_scope' });
        }

        if (path === '/oauth2/authorize') {
            if (data.redirect_uri !== config.redirectUri || data.response_type !== 'code' || data.request_uri || data.request) {
                throw new APIError('BAD_REQUEST', { error: 'invalid_request' });
            }
            if (data.code_challenge_method !== 'S256' || typeof data.code_challenge !== 'string'
                || !/^[A-Za-z0-9_-]{43}$/.test(data.code_challenge)) {
                throw new APIError('BAD_REQUEST', { error: 'invalid_request' });
            }
        } else {
            const grant = data.grant_type;
            if (grant !== 'authorization_code' && grant !== 'refresh_token') {
                throw new APIError('BAD_REQUEST', { error: 'unsupported_grant_type' });
            }
            if (grant === 'authorization_code' && data.redirect_uri !== config.redirectUri) {
                throw new APIError('BAD_REQUEST', { error: 'invalid_grant' });
            }
            // The provider reuses the resource bound to the refresh grant or authorization code.
            // An explicitly supplied value still has to match the single MCP resource.
            if (data.resource === undefined && (grant === 'refresh_token' || config.tokenAuthMethod === 'none')) return;
        }
        if (!isMcpResource(data.resource, config.resource)) throw new APIError('BAD_REQUEST', { error: 'invalid_target' });
    });
}

export function createMcpOAuthProvider(config: EnabledMcpOAuthConfig) {
    const { clientSecret } = config;
    const options: OAuthOptions<string[]> = {
        loginPage: MCP_OAUTH_LOGIN_PATH,
        consentPage: MCP_OAUTH_CONSENT_PATH,
        disableJwtPlugin: true,
        storeTokens: 'hashed',
        scopes: config.scopes,
        resources: [config.resource],
        enforcePerClientResources: true,
        grantTypes: [...MCP_OAUTH_GRANT_TYPES],
        allowDynamicClientRegistration: false,
        allowUnauthenticatedClientRegistration: false,
        allowPublicClientPrelogin: true,
        refreshTokenReuseInterval: 0,
        generateClientId: () => config.clientId,
        ...(clientSecret ? { generateClientSecret: () => clientSecret } : {}),
        prefix: { opaqueAccessToken: MCP_OAUTH_ACCESS_PREFIX, refreshToken: MCP_OAUTH_REFRESH_PREFIX },
    };
    const provider = oauthProvider(options);
    return {
        ...provider,
        endpoints: {
            ...provider.endpoints,
            // In-process verification must not need a public client's nonexistent secret.
            // This has no HTTP route and uses the same opaque-token validation as the provider.
            verifyOpenStockMcpAccessToken: createAuthEndpoint.serverOnly({
                method: 'POST',
                body: z.object({ token: z.string().regex(/^ost_oauth_at_[A-Za-z0-9_-]{1,243}$/) }),
            }, async (ctx) => {
                try {
                    return await getOAuthProviderApi(ctx, options).validateAccessToken(ctx.body.token, config.clientId);
                } catch (error) {
                    if (isAPIError(error) && error.body?.error === 'invalid_token') return { active: false };
                    throw error;
                }
            }),
        },
    };
}
