# MCP implementation verification

Verified locally on 2026-11-30 for `add-mcp-server`. This records implementation evidence, not a production deployment.

## Environment

- Windows Node 22.15.0, invoked from WSL because the installed Linux Node requires a newer glibc than this WSL distribution provides.
- Next.js 15.5.28, official MCP server/client packages 2.4.0, protocol 2025-11-25.
- A real isolated MongoDB 8.2.6 process, started and cleaned up by `mongodb-memory-server-core`. The tests use a separate temporary database, never application credentials or production data.
- Native HTTP loopback with the official MCP client calling the application's Route Handler. Web authentication and Next cache refresh are mocked in that integration harness; persistence, indexes, token checks, tool execution and HTTP transport are real. Saved data is also checked through website read Actions.
- The Token panel is tested with React Testing Library and jsdom, including its default permissions, input selection, one-time disclosure, clipboard, refresh/remount, revocation and failures. Narrow/RTL checks cover DOM wrapping/direction and translation keys; this is not a pixel-level browser screenshot audit.

`mongodb-memory-server-core` downloads a MongoDB test binary on first test startup when one is not cached, or accepts `MONGOMS_SYSTEM_BINARY`. Using the core package avoids downloading a test database during `npm ci` in the application Docker build. CI needs access to a supported test binary; an unavailable database must fail these tests rather than silently skip uniqueness verification.

## Results

| Check | Result |
| --- | --- |
| Full `npm test` / Vitest run | 362 passed, 4 existing credential-dependent AI provider tests skipped; 31 files passed, 1 skipped |
| Standalone `tsc --noEmit --incremental false` | Passed; run separately because this checkout's Next build skips type validation |
| ESLint on every changed/new TypeScript file | Passed, no errors or warnings |
| Full project ESLint | 4 existing errors and 39 warnings; errors in unchanged `lib/kit.ts:91` and `scripts/check_db_name.cjs:2–4` |
| Next production build with Turbopack | Passed with MongoDB/auth/FMP/AI credentials removed from the build environment; `/api/mcp` is a dynamic route |
| OpenSpec strict validation | Passed for `add-mcp-server` |

The existing lint failures are `no-explicit-any` in `lib/kit.ts` and three `no-require-imports` errors in `scripts/check_db_name.cjs`. Those files were not changed. Full project lint is therefore not green; the MCP changes introduce no lint errors. No unrelated lint cleanup was included.

## Requirement coverage

| Contract | Evidence |
| --- | --- |
| Seven tools, strict inputs, no caller-selected user, numeric positive prices, cursor validation | `__tests__/mcp-contracts.test.ts`; public documentation examples validated against the same schemas |
| Official Web HTTP adapter and protocol negotiation | `__tests__/mcp-sdk.test.ts` plus real HTTP integration tests |
| Token randomness, digest-only persistence, metadata-only lists and one-time disclosure | Real MongoDB token tests and Token panel tests |
| Index creation failure prevents Token issuance and retries safely | `__tests__/mcp-indexes.test.ts` |
| Authoritative webpage identity for Token management | Token Actions reject the mocked revoked-session provider; existing auth regression tests verify authoritative session behavior |
| Missing, expired, revoked, orphaned, unknown, Cookie-only and URL-only Token rejection | Real token persistence and HTTP tests |
| Permission-filtered discovery, direct hidden-call denial, creation-only permissions | Official-client/HTTP tests |
| User isolation, group ownership and webpage data visibility | Real MongoDB services, website read Actions and concurrent official-client calls |
| Default/group limits and symbol normalization; duplicate records preserve metadata | Real MongoDB tests and existing named-list regression tests |
| Same-symbol races, group atomic insertion, alert-key uniqueness and last-slot retries | Real unique indexes and concurrent database operations; no mock-only claim of database uniqueness |
| Fixed-price defaults, feature switch, supported markets, USD thresholds and no quote/mail side effects | Service/HTTP tests; fetch spy confirms no market fetch for creation/reads; fixed creation path has no mail call |
| Alert same-key replay, cross-Token replay, conflicts, cap/disabled-feature replay and deletion boundary | Real MongoDB and concurrent HTTP tests |
| Stable alert pagination, equal timestamps, old SMA/expired records, invalid/cross-user cursors | Real MongoDB page tests |
| Origin allowlist, native clients, preflight, no-store, unsupported method/version, invalid JSON/batches and streaming body size | HTTP and direct Route Handler tests, including misleading Content-Length |
| Shared user budgets, simultaneous initial counters, Retry-After and storage failures | Real MongoDB counter/HTTP tests |
| Stable business errors, no fake empty success, no sensitive DTO fields | Contract and HTTP storage-failure tests |
| English/Polish/Arabic keys and ICU arguments; Token management UI | Existing message tests and `__tests__/mcp-token-panel.test.tsx` |
| Existing website and SMA behavior | Full suite includes alert Actions, named-list Actions, SMA and notification-checker regression tests |

## Deployment and rollback

Use a deployment database account permitted to create the new Token digest, partial alert idempotency and counter TTL indexes, alongside the existing watchlist/group indexes. New Token/default-watchlist/fixed-alert creation explicitly initializes required indexes and fails when initialization fails; named-group creation retains the existing model initialization behavior. No data backfill or replica-set transaction is needed.

Configure the canonical `BETTER_AUTH_URL`; optionally configure exact browser origins with `MCP_ALLOWED_ORIGINS`. Users create their own Tokens in Profile and configure Authorization headers in their MCP clients. There is no shared deployment MCP secret. See [connection and tool examples](mcp.md).

New alert creation preserves the existing build-time `NEXT_PUBLIC_OPENSTOCK_DATA_MODE=realtime` gate. Inngest, FMP entitlements and mail delivery remain prerequisites for actual notifications. A saved alert is not a delivered message.

Reverting the application version removes the entry point and management UI. Existing watchlists and alerts remain compatible; retain new collections/indexes and optional alert fields rather than deleting user data. Full Tokens cannot be recovered from digests.

## Unverified boundaries

- No production deployment, real user account browser sign-in, real external desktop-client setup, production FMP/Inngest run or email delivery was performed.
- The runtime baseline is local Node/Next. A container runtime, Vercel and vinext/Workers were not exercised end to end, so no compatibility claim is made for them here.
- Only protocol 2025-11-25 is enabled and verified. OAuth-only clients and newer protocol versions are not advertised as supported.
- Default-watchlist and active-alert capacity checks retain the documented pre-existing count-before-create limitation for different simultaneous creations. Duplicate-symbol and same-key retry guarantees are tested separately.
