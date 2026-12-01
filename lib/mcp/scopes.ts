// Lightweight public metadata for the settings UI; no schema library or server dependencies.
export const MCP_SCOPES = [
    'watchlist:read', 'watchlist:create', 'alerts:read', 'alerts:create',
    'signals:create', 'fundamentals:create', 'market:read', 'patterns:create',
] as const;
export type McpScope = typeof MCP_SCOPES[number];
export const DEFAULT_MCP_SCOPES: McpScope[] = ['watchlist:read', 'alerts:read'];
export type TokenMetadata = {
    id: string; name: string; prefix: string; scopes: McpScope[];
    createdAt: string; expiresAt: string; revokedAt: string | null;
};
