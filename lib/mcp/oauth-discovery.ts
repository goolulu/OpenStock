import { getMcpOAuthConfig, McpOAuthStatus } from './oauth-config';
import { MCP_OAUTH_CLIENT_AUTH_METHOD, MCP_OAUTH_GRANT_TYPES } from './oauth-provider';

export function oauthError(error: string, status: number): Response {
    return Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

export function getMcpResourceMetadata(): Response {
    const config = getMcpOAuthConfig();
    if (config.status !== McpOAuthStatus.Enabled) return oauthError('oauth_unavailable', 404);
    return Response.json({
        resource: config.resource,
        authorization_servers: [config.issuer],
        scopes_supported: config.scopes,
        bearer_methods_supported: ['header'],
    }, { headers: { 'Cache-Control': 'no-store' } });
}

export function getMcpAuthorizationMetadata(): Response {
    const config = getMcpOAuthConfig();
    if (config.status !== McpOAuthStatus.Enabled) return oauthError('oauth_unavailable', 404);
    const { issuer } = config;
    return Response.json({
        issuer,
        authorization_endpoint: `${issuer}/oauth2/authorize`,
        token_endpoint: `${issuer}/oauth2/token`,
        revocation_endpoint: `${issuer}/oauth2/revoke`,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: MCP_OAUTH_GRANT_TYPES,
        token_endpoint_auth_methods_supported: [MCP_OAUTH_CLIENT_AUTH_METHOD],
        revocation_endpoint_auth_methods_supported: [MCP_OAUTH_CLIENT_AUTH_METHOD],
        code_challenge_methods_supported: ['S256'],
        authorization_response_iss_parameter_supported: true,
        scopes_supported: config.scopes,
    }, { headers: { 'Cache-Control': 'no-store' } });
}
