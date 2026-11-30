import { McpServer } from '@modelcontextprotocol/server';
import { revalidatePath } from 'next/cache';
import { TOOL_SCHEMAS, TOOL_SCOPES, type McpIdentity, type McpTool } from '@/lib/mcp/contracts';
import { ensureWatchlistItem, watchlistDto, readWatchlist, readGroups, groupDto, createGroup, ensureGroupItem } from '@/lib/services/watchlist';
import { createFixedAlert, listAlertPage } from '@/lib/services/alerts';
import { DomainError, toolFailure } from '@/lib/services/errors';

export const MCP_PROTOCOL_VERSION = '2025-11-25';
const descriptions: Record<McpTool, string> = {
    get_watchlist: 'Read your saved default watchlist. Does not fetch quotes.',
    add_to_watchlist: 'Add a symbol to your default watchlist. Existing records are preserved.',
    list_watchlist_groups: 'Read your named watchlist groups and their saved members.',
    create_watchlist_group: 'Create an empty named watchlist group.',
    add_to_watchlist_group: 'Add a symbol to one of your groups. Existing members are preserved.',
    list_price_alerts: 'Read your fixed-price and SMA alerts, including triggered and expired records. Does not fetch quotes.',
    create_price_alert: 'Create a fixed-price alert in USD. Requires realtime data mode and a unique idempotencyKey; reuse that key with the same parameters when retrying. Saving does not mean a notification has been sent.',
};
export const isTool = (value: string): value is McpTool => Object.hasOwn(TOOL_SCOPES, value);
export const canCall = (identity: McpIdentity, name: McpTool) => identity.scopes.includes(TOOL_SCOPES[name]);

async function execute(identity: McpIdentity, name: McpTool, input: unknown) {
    if (!canCall(identity, name)) throw new DomainError('FORBIDDEN', 'This token does not grant the required permission');
    const userId = identity.userId;
    switch (name) {
        case 'get_watchlist':
            return { items: (await readWatchlist(userId)).map(watchlistDto) };
        case 'add_to_watchlist': {
            const args = TOOL_SCHEMAS.add_to_watchlist.parse(input);
            const item = watchlistDto(await ensureWatchlistItem(userId, args.symbol, args.company));
            revalidatePath('/', 'layout');
            return { item };
        }
        case 'list_watchlist_groups':
            return { groups: (await readGroups(userId)).map(groupDto) };
        case 'create_watchlist_group': {
            const { name: groupName } = TOOL_SCHEMAS.create_watchlist_group.parse(input);
            const group = groupDto(await createGroup(userId, groupName));
            revalidatePath('/watchlist');
            return { group };
        }
        case 'add_to_watchlist_group': {
            const args = TOOL_SCHEMAS.add_to_watchlist_group.parse(input);
            const result = await ensureGroupItem(userId, args.groupId, args.symbol, args.company);
            revalidatePath('/watchlist');
            return result;
        }
        case 'list_price_alerts': {
            const args = TOOL_SCHEMAS.list_price_alerts.parse(input);
            return listAlertPage(userId, args.limit, args.cursor);
        }
        case 'create_price_alert': {
            const result = await createFixedAlert(userId, TOOL_SCHEMAS.create_price_alert.parse(input));
            revalidatePath('/watchlist');
            return result;
        }
    }
}

export function createMcpServer(identity: McpIdentity) {
    const server = new McpServer({ name: 'openstock', version: '0.1.0' }, { supportedProtocolVersions: [MCP_PROTOCOL_VERSION] });
    for (const name of Object.keys(TOOL_SCHEMAS) as McpTool[]) {
        if (!canCall(identity, name)) continue;
        const readOnly = TOOL_SCOPES[name].endsWith(':read');
        server.registerTool(name, {
            description: descriptions[name], inputSchema: TOOL_SCHEMAS[name],
            annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
        }, async (input: unknown) => {
            try {
                const result = await execute(identity, name, input);
                return { structuredContent: result, content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
            } catch (error) { return toolFailure(error); }
        });
    }
    return server;
}
