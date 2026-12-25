// Lightweight public metadata for the settings UI; no schema library or server dependencies.
export const MCP_SCOPES = [
    'watchlist:read', 'watchlist:create', 'alerts:read', 'alerts:create',
    'signals:create', 'fundamentals:create', 'market:read', 'patterns:create', 'portfolio:read',
] as const;
export type McpScope = typeof MCP_SCOPES[number];
export const MCP_SCOPE_LABELS = {
    'watchlist:read': 'readWatchlist', 'watchlist:create': 'createWatchlist',
    'alerts:read': 'readAlerts', 'alerts:create': 'createAlerts',
    'signals:create': 'saveSignals',
    'fundamentals:create': 'saveFundamentals',
    'market:read': 'readCandles',
    'patterns:create': 'saveChartPatterns',
    'portfolio:read': 'readPortfolio',
} as const satisfies Record<McpScope, string>;
export const DEFAULT_MCP_SCOPES: McpScope[] = ['watchlist:read', 'alerts:read'];
export type TokenMetadata = {
    id: string; name: string; prefix: string; scopes: McpScope[];
    createdAt: string; expiresAt: string; revokedAt: string | null;
};
