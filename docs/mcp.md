# OpenStock MCP

OpenStock provides a Streamable HTTP MCP server at `https://YOUR_OPENSTOCK_HOST/api/mcp`. The tools below cover watchlists, price alerts, trade signals, fundamental analyses, stock chart candles and private chart patterns.

## Create a personal API Token

Sign in to OpenStock and open **Profile → MCP API tokens**. Enter a name, select permissions and choose 30, 90 or 365 days of validity (default: 90). The default permissions are read-only; select creation permissions explicitly when needed.

Copy the token immediately: its full value is displayed only in the creation response and the current page. Refreshing or leaving the page removes that display. OpenStock stores a SHA-256 digest, never the full token. The list shows only metadata and a masked prefix. Use **Revoke** to disable a token; requests started after revocation fail immediately. Requests already executing may finish. Expiry is checked on every request regardless of database cleanup.

Token management requires a current web login. MCP tokens cannot create or revoke other tokens. Deleting the owning user invalidates their tokens.

## Configure an MCP client

Use a client that supports **Streamable HTTP with custom request headers**:

```text
URL: https://YOUR_OPENSTOCK_HOST/api/mcp
Authorization: Bearer YOUR_PERSONAL_TOKEN
```

Set the header in the client's credential settings and keep the token out of URLs and version control. Client configuration field names vary. For ChatGPT's OAuth option, use a deployment configured as described below.

The server uses official TypeScript SDK packages pinned to **2.4.0**, validated with protocol **2025-11-25**. It has no persistent server session. The official HTTP client handles protocol initialization. Only POST and CORS OPTIONS are supported; GET/DELETE return 405. Responses are JSON over Streamable HTTP and are marked `Cache-Control: no-store`.

## Register a ChatGPT OAuth client

Serve OpenStock at a publicly reachable HTTPS origin and set `BETTER_AUTH_URL` to that origin. The reverse proxy must forward `/api/auth`, `/api/mcp`, `/.well-known/oauth-protected-resource/api/mcp`, and `/.well-known/oauth-authorization-server/api/auth` to the app. Pass the following runtime settings through the deployment environment. In GitHub Actions, `MCP_OAUTH_CLIENT_SECRET` is a Secret and the other `MCP_OAUTH_*` settings are Variables.

| Setting | Value |
| --- | --- |
| `MCP_OAUTH_ENABLED` | `true` to enable the provider. The default is `false`. |
| `MCP_OAUTH_CLIENT_ID` | An operator-chosen ID, for example `openstock-chatgpt`. |
| `MCP_OAUTH_CLIENT_SECRET` | Generate a high-entropy secret with `openssl rand -hex 32`. |
| `MCP_OAUTH_REDIRECT_URI` | The exact redirect URI in ChatGPT's configuration. The default is `https://chatgpt.com/connector_platform_oauth_redirect`. |
| `MCP_OAUTH_SCOPES` | Space-separated tool scopes. The default is `watchlist:read alerts:read`. |
| `MCP_OAUTH_SETUP_USER_ID` | The OpenStock database user ID for the deployment operator who will register the client. |

After deployment, open **Profile → ChatGPT OAuth setup** as the configured operator and select **Register ChatGPT client**. A successful registration also binds the client to this deployment's MCP resource. Repeat the action after an interrupted registration and remove `MCP_OAUTH_SETUP_USER_ID` once setup succeeds.

For a different callback, scope set, or secret, set a new client ID and secret, register it using the same process, and update the ChatGPT connection. Users approve the new grant. The MCP endpoint uses the active client ID for OAuth, so switching IDs stops OAuth calls from the previous registration.

### Connect from ChatGPT

1. In [ChatGPT Plugins](https://chatgpt.com/plugins), choose **Add custom MCP server**.
2. Select **Server URL** and enter the full HTTPS URL ending in `/api/mcp`. Select **OAuth** and enter the registered client ID and client secret.
3. Create the plugin and open its authorization flow. Sign in to the OpenStock account you want to connect, then review and approve the requested scopes.
4. In a new chat, select the plugin and request a `get_watchlist` call. The result belongs to the account that approved access.

The OpenStock authorization server advertises S256 PKCE and authorization-code and refresh-token grants. Access tokens are bound to the full MCP URL. The configured tool scopes also limit discovery and execution. The `offline_access` scope allows refresh and grants no tools. Access tokens expire after one hour at most. Refresh tokens rotate and are subject to both the provider's 30-day limit and the underlying session state.

An unauthenticated MCP POST returns HTTP 401 with a `resource_metadata` URL in the `WWW-Authenticate` header. An OAuth tool call without its required permission returns HTTP 403 with `insufficient_scope`. An existing personal API Token keeps the corresponding MCP tool error and shares the account's quota with OAuth.

### Roll back OAuth

Set `MCP_OAUTH_ENABLED` to `false` and redeploy. The OAuth discovery and authorization routes then return HTTP 404, and OAuth access tokens return HTTP 401 from the MCP route. Use an existing personal API Token to verify MCP access. The deployment removes the OAuth secret from the new runtime environment. If disabling OAuth is part of responding to an exposed secret, change the registered client ID and secret before enabling it again.

Keep the application's internal HTTP port behind the HTTPS proxy. Configure proxy logging to omit query strings and credentials on the sign-in, consent and authorization paths. OAuth logs report operation, status and safe identifiers. A token endpoint failure can be traced by client ID and route without comparing token values.

## Permissions and tools

| Tool | Scope | Arguments |
| --- | --- | --- |
| `get_watchlist` | `watchlist:read` | `{}` |
| `add_to_watchlist` | `watchlist:create` | `{"symbol":"AAPL","company":"Apple"}` |
| `list_watchlist_groups` | `watchlist:read` | `{}` |
| `create_watchlist_group` | `watchlist:create` | `{"name":"Long term"}` |
| `add_to_watchlist_group` | `watchlist:create` | `{"groupId":"GROUP_ID","symbol":"AAPL"}` |
| `list_price_alerts` | `alerts:read` | `{"limit":50}` or `{"limit":50,"cursor":"CURSOR"}` |
| `create_price_alert` | `alerts:create` | `{"symbol":"AAPL","targetPrice":200,"condition":"ABOVE","idempotencyKey":"UNIQUE_REQUEST_KEY"}` |
| `save_trade_signal` | `signals:create` | `{"symbol":"AAPL","direction":"BUY","timeframe":"1d","barTime":"2026-11-27","analyzedAt":"2026-11-30T15:00:00+08:00","rationale":"Illustrative breakout setup with a close above resistance.","entryPrice":200,"stopLoss":195,"takeProfit":210,"currency":"USD","idempotencyKey":"UNIQUE_SIGNAL_KEY"}` |
| `save_fundamental_analysis` | `fundamentals:create` | `{"symbol":"AAPL","analyzedAt":"2026-11-30T15:00:00+08:00","thesis":"Illustrative analysis of service revenue growth.","metrics":[{"label":"Services revenue YoY","value":"+12%"}],"risks":["Hardware demand slows"],"watchNext":["Next quarter operating cash flow"],"event":{"kind":"EARNINGS","date":"2026-10-29","title":"Quarterly earnings","summary":"Service growth supported the quarter."},"idempotencyKey":"UNIQUE_ANALYSIS_KEY"}` |
| `get_portfolio_snapshot` | `portfolio:read` | `{}` |
| `get_portfolio_position` | `portfolio:read` | `{"symbol":"AMAT"}` |
| `get_company_research_data` | `market:read` | `{"symbol":"AAPL"}` |
| `get_candles` | `market:read` | `{"symbol":"AAPL","timeframe":"1d","limit":120,"from":"2026-10-01","to":"2026-11-30"}` |
| `save_chart_pattern` | `patterns:create` | `{"symbol":"AAPL","timeframe":"1d","label":"Rising support","note":"Illustrative trend line along two session lows.","currency":"USD","drawings":[{"type":"trend_line","start":{"time":"2026-11-23","price":200},"end":{"time":"2026-11-27","price":203}}],"idempotencyKey":"UNIQUE_PATTERN_KEY"}` |

All schemas reject unknown fields. Never supply `userId`: the server derives ownership from the token, and all operations remain scoped to that user. Tools unavailable to a token are hidden from discovery and denied if called directly.

Results include `structuredContent` and an equivalent JSON text content block. Dates are ISO 8601. Watchlist results use `items`; adding a default symbol returns `item`. Groups use `groups` or `group`, with ID, name, count and saved members; group additions return `groupId` and `item`. Alert reads return `alerts` and `nextCursor`; creation returns `alert` and `replayed`. Internal user IDs, token digests and idempotency hashes are excluded.

### Watchlists

The default starred watchlist and named groups are separate. Adding to a group does not add to the default list. Symbols are normalized to uppercase using the application's existing symbol rules; an omitted/empty company name falls back to the symbol, and company names are capped at 120 characters. No market-data lookup occurs.

Default lists hold 50 symbols; users can keep 10 named groups, each with 50 symbols. Names are normalized, nonempty, at most 60 characters and unique per user. Creating an existing group returns `ALREADY_EXISTS`. Adding an existing symbol returns the original saved entry without changing its company name or added time, including when the list is full.

The pre-existing default-watchlist and active-alert count-before-create checks retain their existing concurrency limitation: different simultaneous additions can exceed a capacity check. Duplicate symbols, group member updates and same-key alert retries have database uniqueness/atomicity guarantees. No MongoDB replica set or multi-document transaction is required.

### Price alerts

Reading alerts includes old fixed-price and SMA records, triggered/expired records and state fields; it does not fetch prices or compute moving averages. Alert reads work even if new alert creation is disabled. Pages are sorted by creation time and record ID, descending; the default limit is 50 and maximum 100. Pass `nextCursor` back unchanged. A null cursor means no further page.

Creation accepts only fixed positive finite numeric prices and `ABOVE`/`BELOW`. Supported symbols follow the existing US-stock/crypto alert rules. Thresholds are **USD**, including FMP USD reference prices for stored `BINANCE:...USDT` symbols. You cannot set expiry, triggered/active state or SMA parameters; new alerts are active, untriggered and expire after 90 days. Active alerts are capped at 50 per user.

Each alert creation requires a 1–128 character `idempotencyKey`. Generate one for a logical create request and reuse it with the same normalized symbol, price and condition on network retries. Concurrent requests from different tokens owned by the same user return the same alert ID. Changing the payload with an existing key produces `IDEMPOTENCY_CONFLICT`. Successful retries preserve the original expiry and can replay after the active-alert cap is reached or creation is later disabled. The guarantee lasts while the original alert exists; deleting that alert through the website removes that key's guarantee.

New creation requires `NEXT_PUBLIC_OPENSTOCK_DATA_MODE=realtime` (a build-time setting). A successful result means the record was saved. It does not mean the threshold has been met or an email was delivered. The existing Inngest alert-checking jobs, FMP credentials/entitlements, and mail configuration must be operational for notifications; MCP does not send immediate email or fetch the current price when saving.

### Trade signals

Create a token with **Save trade signals** enabled. After completing a K-line analysis in a compatible assistant, ask it to save the result to OpenStock using `save_trade_signal`. Refresh the signed-in stock page (for example, `/stocks/AAPL`) to see the ten latest signals for that symbol and account. Click a chart marker to see the analysis and available price lines for that signal.

Use `barTime` to select the candle. Supply the exchange session date in `YYYY-MM-DD` for `1d`, or the chart's week start for `1w` (Monday by default, Sunday for Tadawul). This date can be earlier than `analyzedAt`. Signals without a matching candle, including legacy signals without `barTime`, remain under **Other saved trade signals**. Price lines appear only when the signal currency matches the chart currency.

Use the ticker as it appears in OpenStock, an analysis timestamp with timezone, and a short rationale (up to 3,000 characters). Directions are `BUY`, `SELL` and `HOLD`. Intervals are `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`, `1w` and `1mo`. Entry, stop-loss and take-profit are optional positive prices. Include a three-letter currency whenever you provide any price. The saved record can contain conditional levels or invalidation criteria in the rationale.

For multi-level plans use the optional `priceZones` array (1–8 objects). Each zone has `kind` (`confirmation`, `entry`, `retest`, `target`, or `stop`), positive `low`, optional `high` for a genuine range (`high > low`, only for entry/retest/target), optional `label` (up to 48 characters), and optional `invalidates: "below" | "above"` for the stop only. Submit targets in intended order. Confirmation and stop are exact price lines; there can be at most one of each. Never estimate a missing upper boundary or invalidation side. For example:

```json
{"symbol":"HOOD","direction":"HOLD","timeframe":"1d","barTime":"2026-12-04","analyzedAt":"2026-12-04T21:00:00Z","rationale":"Illustrative historical conditional plan.","currency":"USD","priceZones":[{"kind":"confirmation","low":70.24},{"kind":"retest","low":69.5,"high":70},{"kind":"target","low":72,"high":73.25},{"kind":"target","low":75.87,"high":76.61},{"kind":"stop","low":66.6,"invalidates":"below"}],"idempotencyKey":"EXAMPLE-ONLY"}
```

`priceZones` is authoritative when supplied. Legacy numeric fields continue to display as exact price lines; old notes with explicitly named breakout, retest, target and stop prices are displayed as historical plans without changing their saved data. Colored bands begin at the matched signal candle and extend rightward, with labels linked to their true price coordinates; stop shading requires an identifiable invalidation side. The existing **Show signals** toggle hides the plan. When a detailed plan is active, saved chart patterns start hidden to reduce clutter; **Show chart patterns** restores them independently. The plan is historical: displaying it does not assert that any trade executed or remains valid.

The tool returns `signal`, `replayed` and the `stockPath` within OpenStock. Reuse the same idempotency key and content for a retry. A different analysis, including a revision, needs a new key. Saving works in either market data mode and records the assistant's analysis for later viewing. It places no order and creates no price alert.

For an OpenAI API integration, the [remote MCP tool](https://platform.openai.com/docs/guides/tools-remote-mcp) can pass the personal token through its `authorization` option.

### Fundamental analyses

Create a token with **Save fundamental analyses** enabled. Ask a compatible assistant to save its fundamental analysis using `save_fundamental_analysis`. The stock page sidebar defaults to the latest saved analysis by `analyzedAt` and displays its thesis, metrics, risks, follow-up checks and source labels or HTTPS links. Only the owning account can view its analyses.

Supply `event` for a dated earnings release, guidance update or other event (`EARNINGS`, `GUIDANCE` or `OTHER`). Its date is the actual exchange-local event date. The marker uses that session or the next available session within seven days, and the corresponding week in weekly view. Picking a marker previews the event below the chart. **View historical analysis** opens its original snapshot in the sidebar. A dated event without an available candle can still be selected in the event preview. Omit `event` to save a general analysis without a marker.

The page shows the latest 20 snapshots. The tool returns `analysis`, `replayed` and `stockPath`. Reuse the same idempotency key and content for retries. Save a revised analysis with a new key to preserve the earlier snapshot.

### Candles and chart patterns

Enable **Read public market and company data** to call `get_candles`. Use the same symbol as the stock page and select `1d` (daily) or `1w` (weekly). This tool shares the chart's historical series and aggregation. Daily candle times are exchange session keys. Weekly keys are the start of the chart week, Monday by default and Sunday for Tadawul.

Optional `from` and `to` are inclusive `YYYY-MM-DD` candle-key filters. The result includes `symbol`, `timeframe`, `source`, `currency`, `bars` and `hasMore`. Each bar has `time`, `open`, `high`, `low`, `close`, and `volume` when available. Currency can be null if the chart's price currency is unknown. The tool returns the most recent matching bars, ordered oldest to newest. The default limit is 120 and the maximum is 366. `hasMore` indicates older matching bars within the available history. To page backward, set `to` before the first returned key. The latest candle can still be in progress. A date filter with no matches returns an empty array. Unavailable chart history returns `NOT_FOUND`.

Enable **Save chart patterns** to call `save_chart_pattern` after analyzing the candle series. Supply a label, an optional note, and one to twelve drawings. Use the exact candle keys returned for the same symbol and timeframe:

| Drawing type | Required fields |
| --- | --- |
| `trend_line` | `start` and `end`, each with a `time` and a positive numeric `price`. The end must be later than the start. |
| `price_zone` | `startTime`, `endTime`, and positive numeric `low` and `high`. The high must exceed the low. |
| `candle_range` | `startTime` and `endTime` |

Price-based drawings require the same `currency` as the candle response. A candle range can be saved without a currency. The result includes `pattern`, `replayed` and `stockPath`. Reuse the same idempotency key and content when retrying. The signed-in owner can choose from their ten most recent saved patterns per timeframe on that stock chart and see each pattern's label and note.

## HTTP controls and errors

Configure `BETTER_AUTH_URL` with the canonical public site URL. Native clients without an Origin header are allowed. Browser clients must use that origin or an exact entry from optional `MCP_ALLOWED_ORIGINS` (comma-separated HTTP(S) origins). Do not configure `*`. Browser preflights allow only the required MCP headers; cross-origin cookies are not used.

The body limit is 64 KiB, including bodies with absent or misleading Content-Length. Per-user fixed-minute budgets are 120 authenticated POST requests and 30 creation-tool calls, shared across all that user's tokens. JSON-RPC batches are rejected. Exceeding a budget returns HTTP 429 with Retry-After. Failed attempts count against their applicable budgets.

| Error | Meaning |
| --- | --- |
| HTTP 401 / `UNAUTHORIZED` | Missing, invalid, expired, revoked or orphaned token; cookies/URL parameters do not substitute for a token |
| HTTP 403 / `ORIGIN_NOT_ALLOWED` | Browser origin not allowed |
| HTTP 413 / `PAYLOAD_TOO_LARGE` | Body exceeds 64 KiB |
| HTTP 429 / `RATE_LIMITED` | Shared user budget exceeded |
| HTTP 503 / `SERVICE_UNAVAILABLE` | Authentication or rate-limit storage unavailable; request fails closed |
| `INVALID_ARGUMENT` or protocol parameter error | Invalid input, extra field, price or cursor |
| `FORBIDDEN` | Token lacks the required scope |
| `NOT_FOUND` | Invalid, absent or other-user group ID, or unavailable chart history |
| `ALREADY_EXISTS` | Duplicate group name |
| `LIMIT_EXCEEDED` | Watchlist, group or active-alert capacity reached |
| `FEATURE_DISABLED` | New price-alert creation is disabled |
| `UNSUPPORTED_SYMBOL` | Symbol is not supported by the existing alert checker |
| `IDEMPOTENCY_CONFLICT` | A create key was reused with different parameters |
| `INTERNAL_ERROR` | Business operation failed; does not imply an empty list |

Tool business errors use `isError: true` and a stable error code. Credentials and internal database details are excluded from errors and application logs.

## Persistence and rollout

Token creation initializes its unique digest index. MCP watchlist creation initializes the existing per-user/symbol unique index; group creation initializes the per-user/name index. Fixed-alert creation initializes a partial unique `(userId, mcpIdempotencyKey)` index that excludes old and website-created unkeyed alerts. Index failures block creation; they are not silently ignored. MongoDB users need index-creation permission during initialization. Rate-limit TTL indexes only clean counters and do not determine token validity.

No existing records need backfilling. Reverting the application removes the MCP entry and token UI while old watchlists and alerts remain compatible; keep the new collections and optional fields to avoid deleting user data. Rollout/verification evidence is recorded in [mcp-validation.md](mcp-validation.md).

**Private portfolio access**: Portfolio read is explicitly opt-in on a separate scoped token. Never add it to an anonymous/testing relay; existing tokens and default grants do not acquire this scope. Returned data is an IBKR Flex report snapshot, not trading permissions.
