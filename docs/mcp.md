# OpenStock MCP

OpenStock provides a Streamable HTTP MCP server at `https://YOUR_OPENSTOCK_HOST/api/mcp`. It reads and creates the authenticated user's watchlists and fixed-price alerts. There are no quote, search, news, editing, deletion or stdio tools.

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

Configure the header in the client's credential settings; do not put tokens into URLs or commit them to a configuration file. Client configuration field names vary, so this is a connection example, not a universal JSON configuration. This personal-token integration does not provide OAuth discovery, client registration or a browser authorization flow. OAuth-only clients are not supported.

The server uses official TypeScript SDK packages pinned to **2.4.0**, validated with protocol **2025-11-25**. It has no persistent server session. The official HTTP client handles protocol initialization. Only POST and CORS OPTIONS are supported; GET/DELETE return 405. Responses are JSON over Streamable HTTP and are marked `Cache-Control: no-store`.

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
| `NOT_FOUND` | Invalid, absent or other-user group ID |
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
