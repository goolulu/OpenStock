import { DEFAULT_MCP_SCOPES, MCP_SCOPES, type McpScope } from './scopes';

export enum McpOAuthStatus {
    Disabled = 'disabled',
    Invalid = 'invalid',
    Enabled = 'enabled',
}

/** Canonical public addresses and server-only credentials for the registered MCP client. */
export type EnabledMcpOAuthConfig = {
    status: McpOAuthStatus.Enabled;
    origin: string;
    issuer: string;
    resource: string;
    resourceMetadataUrl: string;
    clientId: string;
    clientSecret?: string;
    tokenAuthMethod: 'none' | 'client_secret_post';
    redirectUri: string;
    setupUserId?: string;
    toolScopes: McpScope[];
    /** Requested OAuth scopes, including the protocol-only refresh scope. */
    scopes: string[];
};

export type McpOAuthConfig = EnabledMcpOAuthConfig
    | { status: McpOAuthStatus.Disabled }
    | { status: McpOAuthStatus.Invalid; setting: string };

export const DEFAULT_PUBLIC_CHATGPT_CLIENT_ID = 'openstock-chatgpt-pkce';
const DEFAULT_CONFIDENTIAL_CHATGPT_CLIENT_ID = 'openstock-chatgpt-native';
const DEFAULT_CHATGPT_REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
// Deliberately enumerate the currently supported tools. A future scope is not granted by this preset automatically.
const READ_WRITE_PRESET = [
    'watchlist:read', 'watchlist:create', 'alerts:read', 'alerts:create',
    'signals:create', 'fundamentals:create', 'market:read', 'patterns:create',
] as const satisfies readonly McpScope[];
const identifier = /^[a-zA-Z0-9._~-]{1,128}$/;

function parseHttpsUrl(value: string | undefined): URL | undefined {
    if (!value || !value.startsWith('https://') || /[\s\\#]/.test(value)) return;
    try {
        const url = new URL(value);
        if (url.protocol === 'https:' && !url.username && !url.password) return url;
    } catch {
        // Report the configuration key, without including a potentially sensitive URL.
    }
}

export function getMcpOAuthConfig(env: Readonly<Record<string, string | undefined>> = process.env): McpOAuthConfig {
    const enabled = env.MCP_OAUTH_ENABLED?.trim();
    if (!enabled || enabled === 'false') return { status: McpOAuthStatus.Disabled };
    const invalid = (setting: string) => ({ status: McpOAuthStatus.Invalid as const, setting });
    if (enabled !== 'true') return invalid('MCP_OAUTH_ENABLED');

    const site = parseHttpsUrl(env.BETTER_AUTH_URL);
    if (!site || site.pathname !== '/' || env.BETTER_AUTH_URL?.includes('?')) return invalid('BETTER_AUTH_URL');

    const { origin } = site;
    const clientSecret = env.MCP_OAUTH_CLIENT_SECRET;
    if (clientSecret !== undefined && !/^[a-zA-Z0-9_-]{32,128}$/.test(clientSecret)) {
        return invalid('MCP_OAUTH_CLIENT_SECRET');
    }
    const tokenAuthMethod = clientSecret ? 'client_secret_post' : 'none';
    const clientId = env.MCP_OAUTH_CLIENT_ID || (
        clientSecret ? DEFAULT_CONFIDENTIAL_CHATGPT_CLIENT_ID : DEFAULT_PUBLIC_CHATGPT_CLIENT_ID
    );
    if (!identifier.test(clientId)) return invalid('MCP_OAUTH_CLIENT_ID');
    const redirectUri = env.MCP_OAUTH_REDIRECT_URI || DEFAULT_CHATGPT_REDIRECT;
    if (!parseHttpsUrl(redirectUri) || redirectUri.length > 512) return invalid('MCP_OAUTH_REDIRECT_URI');
    const setupUserId = env.MCP_OAUTH_SETUP_USER_ID || undefined;
    if (setupUserId && !identifier.test(setupUserId)) return invalid('MCP_OAUTH_SETUP_USER_ID');

    const scopeSetting = env.MCP_OAUTH_SCOPES?.trim();
    const requested = scopeSetting === 'read-write' ? [...READ_WRITE_PRESET] : scopeSetting?.split(/\s+/).filter(Boolean) ?? [];
    const toolScopes = requested.length
        ? MCP_SCOPES.filter((scope) => requested.includes(scope))
        : [...DEFAULT_MCP_SCOPES];
    if (requested.some((scope) => !toolScopes.includes(scope as McpScope))) return invalid('MCP_OAUTH_SCOPES');

    return {
        status: McpOAuthStatus.Enabled,
        origin,
        issuer: `${origin}/api/auth`,
        resource: `${origin}/api/mcp`,
        resourceMetadataUrl: `${origin}/.well-known/oauth-protected-resource/api/mcp`,
        clientId,
        clientSecret,
        tokenAuthMethod,
        redirectUri,
        setupUserId,
        toolScopes,
        scopes: [...toolScopes, 'offline_access'],
    };
}
