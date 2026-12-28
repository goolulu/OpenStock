import { McpServer } from '@modelcontextprotocol/server';
import { revalidatePath } from 'next/cache';
import { TOOL_SCHEMAS, TOOL_SCOPES, type McpIdentity, type McpTool } from '@/lib/mcp/contracts';
import { ensureWatchlistItem, watchlistDto, readWatchlist, readGroups, groupDto, createGroup, ensureGroupItem } from '@/lib/services/watchlist';
import { createFixedAlert, listAlertPage } from '@/lib/services/alerts';
import { saveTradeSignal } from '@/lib/services/trade-signals';
import { saveFundamentalAnalysis } from '@/lib/services/fundamental-analyses';
import { getCandles, validateChartAnchors } from '@/lib/services/mcp-chart-history';
import { saveChartPattern } from '@/lib/services/chart-patterns';
import { getCompanyResearchData } from '@/lib/services/mcp-company-research';
import { getFlexService } from '@/lib/services/ibkr-flex';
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
    save_trade_signal: 'Save a K-line analysis signal to your private OpenStock stock page. Call when the user asks to save or publish a signal to OpenStock. Use the OpenStock symbol, analysis time with timezone, direction, timeframe and rationale. Supply barTime for chart placement on daily or weekly candles and a currency with any price levels. For a structured plan use priceZones with exact prices/ranges, kinds, and a stop invalidation side when known; do not invent missing levels. Reuse the same idempotencyKey and arguments on retry. This tool only saves a record.',
    save_fundamental_analysis: 'Save a fundamental analysis to your private OpenStock stock page when the user asks. Include the analysis time with timezone, thesis, material metrics with units and periods in the labels or values, risks, what to verify next, and available sources. Supply event only for an analysis tied to an actual dated event; it anchors a chart marker. Reuse the same idempotencyKey and content on retry.',
    get_portfolio_snapshot: 'Read the authorized owner’s latest IBKR Flex portfolio snapshot, report date, positions and up to 90 daily P&L observations. Read only; not live and not trading. No credentials or raw broker data.',
    get_portfolio_position: 'Read the authorized owner’s report-date position and recent activity for a stock symbol. Read only; never places orders.',
    get_company_research_data: 'Read public company profile, up to four fiscal-year FMP statements (currency, report period, filing date and selected metrics), and cached public news. No account, private notes, credentials, trading or writes. Missing values are not zero.',
    get_candles: 'Read the historical OHLCV shown on the OpenStock stock chart in daily or weekly resolution. Dates are inclusive candle keys in YYYY-MM-DD, with the latest matching bars returned oldest to newest. Volume can be absent. Use the exact returned candle dates and chart currency when drawing a pattern.',
    save_chart_pattern: 'Draw a K-line pattern on your private OpenStock stock chart when the user asks. Read the relevant candles first with get_candles. Use exact candle dates for all drawing anchors, and supply the chart currency for trend lines or price zones. Use candle ranges to highlight bars. Reuse the same idempotencyKey and arguments on retry.',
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
        case 'save_trade_signal': {
            const args = TOOL_SCHEMAS.save_trade_signal.parse(input);
            const result = await saveTradeSignal(userId, args);
            const stockPath = `/stocks/${encodeURIComponent(args.symbol)}`;
            revalidatePath(stockPath);
            return { ...result, stockPath };
        }
        case 'save_fundamental_analysis': {
            const args = TOOL_SCHEMAS.save_fundamental_analysis.parse(input);
            const result = await saveFundamentalAnalysis(userId, args);
            const stockPath = `/stocks/${encodeURIComponent(args.symbol)}`;
            revalidatePath(stockPath);
            return { ...result, stockPath };
        }
        case 'get_portfolio_snapshot': {
            TOOL_SCHEMAS.get_portfolio_snapshot.parse(input);
            const snapshot=await (await getFlexService()).snapshot(userId);
            return { currency:snapshot.currency, reportDate:snapshot.lastSuccessDate, positionDate:snapshot.positionDate, coverage:snapshot.coverage, positions:snapshot.positions?.slice(0,200)??null, positionsTruncated:(snapshot.positions?.length??0)>200, days:snapshot.days.slice(-90), contributions:snapshot.contributions.slice(0,100), contributionComplete:snapshot.contributionComplete };
        }
        case 'get_portfolio_position': {
            const args=TOOL_SCHEMAS.get_portfolio_position.parse(input);
            const stock=await (await getFlexService()).stock(userId,args.symbol);
            return { position:stock?{...stock,trades:stock.trades.slice(0,100)}:null };
        }
        case 'get_company_research_data':
            return getCompanyResearchData(TOOL_SCHEMAS.get_company_research_data.parse(input).symbol);
        case 'get_candles':
            return getCandles(TOOL_SCHEMAS.get_candles.parse(input));
        case 'save_chart_pattern': {
            const args = TOOL_SCHEMAS.save_chart_pattern.parse(input);
            const result = await saveChartPattern(userId, args, () => validateChartAnchors(args));
            const stockPath = `/stocks/${encodeURIComponent(args.symbol)}`;
            revalidatePath(stockPath);
            return { ...result, stockPath };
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
            annotations: {
                readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false,
                ...(name === 'save_trade_signal' || name === 'save_fundamental_analysis' || name === 'save_chart_pattern'
                    ? { idempotentHint: true } : {}),
            },
        }, async (input: unknown) => {
            try {
                const result = await execute(identity, name, input);
                return { structuredContent: result, content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
            } catch (error) { return toolFailure(error); }
        });
    }
    return server;
}
