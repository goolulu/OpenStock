# FMP migration verification

Change: `replace-finnhub-with-fmp`. Verification date: 2026-11-29. Scope: native US stocks and supported Binance USDT identifiers, using FMP USD reference prices for crypto. Charts, Yahoo Saudi/Polish delayed quotes and Yahoo SMA history retain their existing responsibilities.

## Reproduce automated checks

Use Node 22 and the locked dependencies:

```bash
npm ci
npm test
npx tsc --noEmit --incremental false
npx eslint lib/fmp.ts lib/fmp-client.ts lib/actions/fmp.actions.ts scripts/mock-fmp.mjs scripts/verify-fmp.mjs __tests__/fmp*.ts __tests__/fmp*.tsx __tests__/quotes-route.test.ts __tests__/check-env.test.ts
npm run build
python3 __tests__/deploy-env.test.py
# Optional but required to reproduce the Compose parser assertions:
COMPOSE_TEST_BINARY=/path/to/docker-compose python3 __tests__/deploy-env.test.py
actionlint .github/workflows/docker-image.yml
bash -n scripts/deploy-compose.sh
openspec validate replace-finnhub-with-fmp --strict
```

The Python tests use only the standard library. `COMPOSE_TEST_BINARY` points to the standalone Compose executable, not the `docker` executable; no Docker daemon is needed for `config`. Without that setting, only the Compose-specific test is skipped. No deployment, SSH connection, database write or live provider call is performed by these tests.

This checkout was checked using Windows Node 22.15.0 from WSL because the installed native Linux Node requires a newer glibc. Equivalent direct commands used `node.exe node_modules/vitest/vitest.mjs run`, `node.exe node_modules/typescript/bin/tsc --noEmit --incremental false`, `node.exe node_modules/eslint/bin/eslint.js <changed JS/TS files>` and `node.exe node_modules/next/dist/bin/next build --turbopack`.

## Automated evidence

| Contract / scenario group | Evidence |
|---|---|
| Compact quote fields, positive finite prices, absent values, market cap converted once, valid zero vs missing TTM yield | `__tests__/fmp.test.ts`; `__tests__/fmp-actions.test.ts` |
| Share classes, supported crypto, ordinary stock ending USD, unsupported pairs, ETF and unknown exchange mapping | Same adapters/actions; `market-clock.test.ts`; `utils.test.ts`; `alert-actions.test.ts` |
| Real HTTP path/query authentication, two concurrent requests, five-second timeout and slot release | `fmp-client.test.ts`, listening on an ephemeral loopback port |
| In-flight merging, 15/3600-second quote caches, profile/ratio/search/news TTLs, original stale timestamps | `fmp-client.test.ts`; `fmp-actions.test.ts` |
| 401/402/403/429/5xx, invalid JSON, HTTP-200 error objects, network errors and timeout, resource/global cooldown | `fmp-client.test.ts`; no Finnhub fallback exists |
| Credential-bearing transport errors, error payloads and malformed configuration produce sanitized exceptions | `fmp-client.test.ts`; action diagnostics contain only these sanitized transport errors |
| Empty and anonymous searches make zero provider calls; partial success, canonical deduplication and maximum 15 | `fmp-actions.test.ts` |
| News round-robin, URL deduplication, six-story maximum, descending time, latest-news fallback and total unavailability | `fmp-actions.test.ts` |
| News URL/field validation, stable identity, summer/winter offsets, DST gaps/folds and separate UTC/Shanghai/Los Angeles server processes | `fmp.test.ts` |
| Crypto USD reference display, same stored ticker, missing price placeholders, original alert thresholds and no invalid-quote alerts | `fmp-display.test.tsx`; `alert-checker.test.ts`; `welcome-email.test.ts`; all quote consumers updated |
| Anonymous/rate-limited quote requests return 401/429 before fetching; private response caching | `quotes-route.test.ts`; `use-live-quotes.test.ts` |
| Existing Yahoo delayed quote and daily-history paths; market boundaries | `fmp-actions.test.ts`; `yahoo.test.ts`; `sma.test.ts`; `market-clock.test.ts` |
| English/Polish/Arabic source, USD-reference and TTM labels have matching keys and ICU arguments | `messages.test.ts`; consumer source review |
| Only server `FMP_API_KEY` counts, required settings remain 4/4; old/public/pool aliases fail | `check-env.test.ts`; `deploy-env.test.py` |
| Actions validates before SSH; generated config retains quotes, dollars, backslashes and embedded newlines; no SSH private key included | `deploy-env.test.py` and workflow review |
| Host MongoDB remains external; no API Key build argument; `.env*` excluded; generated file mode 0600 | Compose parser test, Dockerfile/ignore and workflow `umask 077` review |
| Runtime credentials do not enter browser assets; page build can use FMP data without live access | Production build against `scripts/mock-fmp.mjs` with a synthetic key; scan of `.next/static` |

Results: full Vitest suite **320 passed, 4 skipped**. The four pre-existing AI-provider live integration cases were skipped for unavailable external credentials; the FMP tests ran. Standalone TypeScript check passed independently of Next.js. Changed-file ESLint passed with existing warnings (image elements and unused declarations). The existing `next.config.ts` skips type/lint during builds, so the build itself is not used as evidence for either check. Three Python deployment tests, actionlint, shell syntax and strict OpenSpec validation passed. Production builds succeeded both without credentials and against the local fixture with a synthetic key; that key was absent from `.next/static`.

The old formatting test's `any` cast was removed by expressing the formatter's existing null handling in its TypeScript signature. No runtime behavior changed. Existing image/unused-variable warnings and the Vitest `__dirname` configuration warning are unrelated to the migration.

## Page-build simulation and credential canary

In one terminal:

```bash
node scripts/mock-fmp.mjs
```

In another terminal (synthetic key only):

```bash
FMP_API_BASE_URL=http://127.0.0.1:4010/stable \
FMP_API_KEY=fixture-build-canary-OPENSTOCK-fmp-only npm run build
# Must produce no matches:
rg -l --fixed-strings 'fixture-build-canary-OPENSTOCK-fmp-only' .next/static
```

The mock is bound only to loopback and supplies synthetic data, not market prices. Do not deploy it or retain its base URL in production. Request/error scenarios in Vitest use their own isolated servers and real HTTP transport. These results establish app behavior and configuration handling, not FMP's actual endpoint entitlement, exchange licensing, price accuracy, latency or service uptime. No Postman CLI simulation or live FMP test was run.

Compose's `config` command re-escapes dollars in serialized output. The deployment test checks both this output and `config --environment`'s actual decoded value; the secret is not printed. Do not publish generated config output containing real secrets.

## Live checks still required before rollout

No actual FMP Key was available during development. **Live verification is pending**, and the following steps must be run in a controlled environment using the intended deployment subscription:

1. Configure GitHub Secret `FMP_API_KEY`; leave optional Variable `FMP_API_BASE_URL` unset for the official `https://financialmodelingprep.com/stable` endpoint. The current workflow reads repository settings. Remove old Finnhub credentials only after retaining any needed for rollback. MongoDB host settings stay unchanged; Actions continues generating release `.env` automatically.
2. Run `node scripts/verify-fmp.mjs` with `FMP_API_KEY` supplied securely in the process environment or a private local `.env`. It makes at most eight sequential calls, no retries, and reports only check names/statuses. Missing Key exits 2 without access; HTTP/data failures exit 1. It checks AAPL/BTCUSD quotes, profile, TTM ratios, both searches, company news and latest news. A 429 stops remaining calls. Record endpoint availability and subscription restrictions without saving credentials or full authenticated URLs.
3. Confirm exchange coverage, freshness and display/commercial licensing with FMP. Fifteen-second application refresh is not a real-time exchange guarantee. Confirm zoneless US news `publishedDate` timezone with FMP: our New York interpretation follows the official ingestion example, which is not an endpoint-wide promise. Check one timestamp with a known publication time.
4. Review every existing crypto alert threshold before enabling production jobs. Numeric thresholds and `BINANCE:...USDT` identifiers stay intact; quotes now come from FMP `...USD`. Graphs can differ because they still show Binance USDT trades. Check an ETF's TradingView exchange and a saved `BRK.B` item as well.
5. After deployment, verify authenticated stock/crypto headers, watchlists, a search, news and the TTM card. Verify Saudi/Polish delayed prices and SMA history, then run a controlled email alert. Never treat the local fixture's success as a live check.
6. Record the previous successful release path before deploying. To roll back, run `bash <previous-release>/scripts/deploy-compose.sh /opt/openstock`. That release needs its own compatible private `.env`; a pre-migration release needs its Finnhub credentials. The command rebuilds on the target server and runs the existing Compose service; no database/threshold conversion is required.

OpenSpec tracking is not a production launch approval. Commit, push, deployment and archival follow the user's release instructions.
