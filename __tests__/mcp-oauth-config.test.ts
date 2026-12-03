import { describe, expect, it } from 'vitest';
import { getMcpOAuthConfig, McpOAuthStatus } from '@/lib/mcp/oauth-config';

const enabled = {
    MCP_OAUTH_ENABLED: 'true',
    BETTER_AUTH_URL: 'https://stocks.example.test/',
    MCP_OAUTH_CLIENT_ID: 'openstock-chatgpt',
    MCP_OAUTH_CLIENT_SECRET: 'fixture_oauth_client_secret_000000000000',
};

describe('OpenStock MCP OAuth configuration', () => {
    it('keeps the original HTTP deployment in personal-token mode by default', () => {
        expect(getMcpOAuthConfig({ BETTER_AUTH_URL: 'http://localhost:3000' }))
            .toEqual({ status: McpOAuthStatus.Disabled });
        expect(getMcpOAuthConfig({ ...enabled, MCP_OAUTH_ENABLED: 'false' }))
            .toEqual({ status: McpOAuthStatus.Disabled });
    });

    it('derives canonical endpoints and read-only defaults from the HTTPS origin', () => {
        expect(getMcpOAuthConfig(enabled)).toMatchObject({
            status: McpOAuthStatus.Enabled,
            origin: 'https://stocks.example.test',
            resource: 'https://stocks.example.test/api/mcp',
            issuer: 'https://stocks.example.test/api/auth',
            resourceMetadataUrl: 'https://stocks.example.test/.well-known/oauth-protected-resource/api/mcp',
            redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
            toolScopes: ['watchlist:read', 'alerts:read'],
            scopes: ['watchlist:read', 'alerts:read', 'offline_access'],
        });
        expect(getMcpOAuthConfig({ ...enabled, MCP_OAUTH_SCOPES: 'market:read signals:create market:read' }))
            .toMatchObject({ toolScopes: ['signals:create', 'market:read'] });
    });

    it('defaults to a public PKCE client and preserves explicit legacy secrets', () => {
        const env = { MCP_OAUTH_ENABLED: 'true', BETTER_AUTH_URL: enabled.BETTER_AUTH_URL };
        expect(getMcpOAuthConfig(env)).toMatchObject({
            status: McpOAuthStatus.Enabled, clientId: 'openstock-chatgpt-pkce', tokenAuthMethod: 'none',
            clientSecret: undefined,
        });
        expect(getMcpOAuthConfig(enabled)).toMatchObject({
            status: McpOAuthStatus.Enabled, clientId: enabled.MCP_OAUTH_CLIENT_ID,
            tokenAuthMethod: 'client_secret_post', clientSecret: enabled.MCP_OAUTH_CLIENT_SECRET,
        });
    });

    it('only grants the read-write preset when explicitly configured', () => {
        expect(getMcpOAuthConfig({ ...enabled, MCP_OAUTH_SCOPES: 'read-write' }))
            .toMatchObject({ toolScopes: expect.arrayContaining(['watchlist:read', 'watchlist:create', 'signals:create']) });
        expect(getMcpOAuthConfig({ ...enabled, MCP_OAUTH_SCOPES: 'read-write watchlist:read' }))
            .toEqual({ status: McpOAuthStatus.Invalid, setting: 'MCP_OAUTH_SCOPES' });
    });

    it.each([
        ['BETTER_AUTH_URL', 'http://stocks.example.test'],
        ['BETTER_AUTH_URL', 'https://stocks.example.test/private'],
        ['BETTER_AUTH_URL', 'https://user:password@stocks.example.test'],
        ['MCP_OAUTH_CLIENT_ID', 'invalid client id'],
        ['MCP_OAUTH_CLIENT_SECRET', 'incorrect-format'],
        ['MCP_OAUTH_REDIRECT_URI', 'https://chatgpt.com/callback#fragment'],
        ['MCP_OAUTH_SCOPES', 'watchlist:read unknown'],
        ['MCP_OAUTH_SCOPES', 'offline_access'],
        ['MCP_OAUTH_ENABLED', 'yes'],
    ])('reports only the invalid setting %s', (setting, value) => {
        expect(getMcpOAuthConfig({ ...enabled, [setting]: value }))
            .toEqual({ status: McpOAuthStatus.Invalid, setting });
    });
});
