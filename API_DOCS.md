<div align="center">
  <img src="public/assets/images/logo.png" alt="OpenStock Logo" width="120" />
  <h1>OpenStock API & Architecture</h1>
  
  <p>
    <b>Modern. Open. Resilient.</b>
  </p>

  <p>
    <img src="https://img.shields.io/badge/status-active-success?style=for-the-badge" alt="Status" />
    <img src="https://img.shields.io/badge/AI-Gemini%20%2B%20MiniMax-blueviolet?style=for-the-badge" alt="AI Stack" />
    <img src="https://img.shields.io/badge/license-AGPL--3.0-blue?style=for-the-badge" alt="License" />
  </p>
</div>

---

## 🏗️ Architecture Overview

OpenStock leverages a resilient event-driven architecture powered by **Inngest**. We prioritize uptime for our generative features by utilizing a multi-provider AI strategy.

### 🧠 Intelligent Model Routing

We don't rely on a single point of failure. Our AI infrastructure automatically routes around outages.

```mermaid
graph LR
    A[User Action / Cron] -->|Trigger| B(Inngest Function);
    B --> C{Primary Provider};
    C -->|Gemini 2.5 Flash Lite| D[Generate Content];
    C -.->|Error / Rate Limit| E{Fallback Provider};
    E -->|MiniMax-M3.1-Flash, or Siray| D;
    D --> F[Email / Notification];
    
    style C fill:#20c997,stroke:#333,stroke-width:2px,color:black
    style E fill:#3b82f6,stroke:#333,stroke-width:2px,color:white
    style D fill:#fff,stroke:#333,stroke-width:2px,color:black
```

---

## 🤝 AI Providers

Set `AI_PROVIDER` to `gemini` (the default), `minimax` or `siray`. The code is in `lib/ai-provider.ts`.

### Primary: Google Gemini
Writes the welcome emails and the weekly news summary with `gemini-2.5-flash-lite` (override with `GEMINI_MODEL`).

### Fallback: MiniMax or Siray
If the primary call fails, the same prompt is retried once on the fallback: MiniMax (`MiniMax-M3.1-Flash`, or `MINIMAX_MODEL`) when `MINIMAX_API_KEY` is set, otherwise Siray (`SIRAY_API_KEY`). If MiniMax or Siray is the primary, Gemini is the fallback. If every provider fails, the welcome email uses a standard intro and the digest a short placeholder line.

---

## ⚡ Serverless Functions (Inngest)

Our background jobs are defined in `lib/inngest/functions.ts`.

| ID | Type | Schedule/Trigger | Purpose |
| :--- | :--- | :--- | :--- |
| `sign-up-email` | 🔔 Event | `app/user.created` | **Personalized Onboarding.** Generates a custom welcome message based on user quiz results. |
| `weekly-news-summary` | ⏱️ Cron | `0 9 * * 1` (Mon 9AM) | **Market Intelligence.** Summarizes top financial news and broadcasts to all users via Kit. |
| `check-stock-alerts` | ⏱️ Cron | `*/5 * * * *` | **Real-time Monitoring.** Checks user price targets against live market data (realtime mode only; US stocks and crypto). |
| `check-inactive-users` | ⏱️ Cron | `0 10 * * *` | **Re-engagement.** Identifies dormant users (>30 days) and sends a "We miss you" nudge. |

---

## 🔌 API Integrations

<details>
<summary><b>📈 Stock Data: FMP</b></summary>
<br/>

*   **Base URL:** `https://financialmodelingprep.com/stable`
*   **Key Features:** Quotes, search, company profiles, dividend data, market news.
*   **Auth:** `FMP_API_KEY` only, supplied as the server-side `apikey` query parameter. No key pools or public aliases. `FMP_API_BASE_URL` optionally overrides the Stable root. Data access, licensing, quotas and real-time coverage depend on the subscribed plan.

</details>

<details>
<summary><b>🌍 Saudi and Polish quotes: Yahoo Finance</b></summary>
<br/>

*   **Role:** Delayed quotes for Tadawul (`.SR`) and GPW Warsaw (`.WA`) on the dashboard, stock pages and watchlist, because TradingView embeds block Tadawul and show Warsaw only end of day.
*   **Auth:** None.

</details>

<details>
<summary><b>📊 Charts and widgets: TradingView</b></summary>
<br/>

*   **Role:** Candle charts, heatmaps, financials, technicals and company profiles, as free embeds loaded in the browser.
*   **Auth:** None.

</details>

<details>
<summary><b>🧭 Optional cards: Adanos and AlphAI</b></summary>
<br/>

*   **Adanos:** the sentiment card (Reddit, X, news, Polymarket). Auth: `ADANOS_API_KEY`.
*   **AlphAI:** the scored news card. Auth: `ALPHAI_API_KEY`.

</details>

<details>
<summary><b>📧 Email & Marketing: Kit (ConvertKit)</b></summary>
<br/>

*   **Role:** High-volume user broadcasts and tag management.
*   **Key Endpoints:**
    *   `POST /v3/forms/{form_id}/subscribe` (adds a new user to the newsletter, `KIT_WELCOME_FORM_ID`)
    *   `POST /v3/broadcasts` (the weekly digest)
*   **Auth:** `KIT_API_KEY` • `KIT_API_SECRET`

</details>

<details>
<summary><b>🗄️ Database: MongoDB Atlas</b></summary>
<br/>

*   **Connection:** Standard URI. Node, Docker and Vercel share one connection; on Cloudflare Workers each request opens its own.
*   **Collections:** `user`, `session` and `account` (Better Auth), `watchlists`, `watchlistlists` (named lists), `alerts`, `rate_limits`.

</details>

---

<div align="center">
  <sub>Documentation © Open Dev Society. Built with ❤️ for the Open Source Community.</sub>
</div>

## FMP Stable provider contract

All paths below are relative to `https://financialmodelingprep.com/stable` and return arrays. Authentication uses one server-only `FMP_API_KEY` in the `apikey` query parameter. Never log the authenticated URL or upstream response body. The synthetic examples below document only fields consumed by this app; they are not live observations or permission guarantees.

| Path and parameters | Consumed fields / app contract | Cache TTL |
|---|---|---|
| `quote?symbol=AAPL` (or `BTCUSD`) | `price/change/changePercentage/dayHigh/dayLow/open/previousClose/timestamp` → `c/d/dp/h/l/o/pc/t`. Percent is already percentage points; timestamp is Unix seconds. Match `symbol` exactly; invalid/nonpositive price → unavailable. | 3600 s cached / 15 s realtime |
| `profile?symbol=AAPL` | `companyName/currency/exchange/image/industry/website`. Absolute `marketCap` divided by 1,000,000 for existing formatters. | 86400 s |
| `ratios-ttm?symbol=AAPL` | `dividendYieldTTM` fraction × 100; `.025` → `2.50%`. Valid zero stays zero; missing/negative/nonfinite → unavailable. This is TTM, not the previous indicated annual yield. | 3600 s |
| `search-symbol?query=AAPL&limit=15`, `search-name?query=Apple&limit=15` | `symbol/name/currency/exchange/exchangeFullName`; combine independent successes, deduplicate, cap 15. Empty query uses a static list without API access; other queries require login. | 1800 s |
| `news/stock?symbols=AAPL,MSFT&from=YYYY-MM-DD&to=YYYY-MM-DD&limit=50` | `symbol/publishedDate/publisher/title/image/site/text/url`; up to six stories round-robin across tickers, deduplicated by URL, then newest first. | 300 s |
| `news/stock-latest?limit=30` | Same news shape; fallback when ticker news yields nothing. News failure yields an empty section. | 300 s |

Synthetic minimal responses (one row shown for each endpoint family):

```json
{
  "quote": [{"symbol":"AAPL","price":100,"change":0,"changePercentage":0,"timestamp":1790000000,"exchange":"NASDAQ"}],
  "profile": [{"symbol":"AAPL","companyName":"Example","currency":"USD","exchange":"NASDAQ","marketCap":3000000000000,"industry":"Technology","website":"https://example.test","image":""}],
  "ratios-ttm": [{"symbol":"AAPL","dividendYieldTTM":0.025}],
  "search": [{"symbol":"BRK-B","name":"Example Class B","currency":"USD","exchange":"NYSE","exchangeFullName":"New York Stock Exchange"}],
  "news": [{"symbol":"AAPL","publishedDate":"2026-07-15 10:00:00","publisher":"Example","title":"Example headline","url":"https://example.test/story"}]
}
```

Market-cap example: `3_000_000_000_000 → 3_000_000` app units → `3.00T`. Zero is preserved in the adapter; absent values are never invented as zero. Quote timestamps remain the provider's timestamps, including when stale data is served after a failed refresh.

Code boundaries: `BRK.B`/`BF.B` map to `BRK-B`/`BF-B`; supported `BINANCE:<asset>USDT` identifiers map to `<asset>USD` for FMP only. Reverse conversion to Binance requires an explicit `CRYPTO` exchange marker; an ordinary stock ending in `USD` stays a stock. `BINANCE:ETHBTC` is unsupported. Saved identifiers and TradingView chart IDs remain unchanged. Known exchange labels map to TradingView prefixes; unknown exchanges remain unknown. ETF quote exchange is used when the profile has none. This does not expand native quotes beyond the existing US/crypto scope.

News date policy: explicit UTC/offset dates retain their instant. For zoneless US-stock news, use `America/New_York`, including DST, following FMP's [official ingestion example](https://site.financialmodelingprep.com/insights/data/how-we-built-a-tickerlinked-corporate-news-and-event-ingestion). This article is supporting evidence, **not a universal endpoint guarantee**; confirm the deployed news feed's convention with FMP before rollout. Invalid dates and spring DST gaps are rejected; a repeated autumn time selects the earlier instant. Server local timezone is never used. Articles require a valid HTTP(S) URL, title and date; missing body uses the headline, missing image uses an empty string. Stable article identity is derived from URL and publication date.

The client merges in-flight requests by a key without credentials, limits concurrency to two, times out each HTTP request after five seconds, and caches failures for 60 seconds. HTTP 429 additionally starts a shared cooldown. HTTP 401/402/403/5xx, malformed JSON and HTTP-200 error objects are unavailable data, with sanitized diagnostics and no provider fallback. An expired successful cache entry can remain visible during refresh or cooldown with its original timestamp.

Official contracts: [quote](https://site.financialmodelingprep.com/developer/docs/stable/quote), [profile](https://site.financialmodelingprep.com/developer/docs/stable/profile-symbol), [TTM ratios](https://site.financialmodelingprep.com/developer/docs/stable/metrics-ratios-ttm), [symbol search](https://site.financialmodelingprep.com/developer/docs/stable/search-symbol), [name search](https://site.financialmodelingprep.com/developer/docs/stable/search-name), [stock news](https://site.financialmodelingprep.com/developer/docs/stable/news-stock), [latest stock news](https://site.financialmodelingprep.com/developer/docs/stable/news-stock-latest). Check the current provider dashboard and plan for entitlement, crypto support and licensing. See [verification steps and limitations](docs/fmp-validation.md).

## MCP integration

The Streamable HTTP MCP endpoint is `/api/mcp`, authenticated with a user-owned API Token created in Profile. It supports reading and creating watchlists/groups and fixed-price alerts. See the [MCP connection guide](docs/mcp.md) for permissions, client headers, tool arguments, idempotency and the existing realtime-mode/Inngest/mail requirements for notifications.

Trade signals support optional structured `priceZones` (confirmation, entry, retest, multiple target ranges, and directional stop) alongside the existing scalar fields. The OpenStock chart renders these zones as native color-filled historical plan annotations; see [MCP documentation](docs/mcp.md#trade-signals) for the schema and example.

### Chart history: corporate actions

The existing authenticated `GET /api/chart-history?symbol=NVDA&interval=1d` response can include optional `corporateActions` for supported Yahoo daily/calendar histories (including earlier-page requests). This is additive: OHLCV, source and status codes are unchanged. Weekly charts reuse daily history.

```json
[
  {"date":"2026-12-08","kind":"dividend","amount":0.01,"currency":"USD"},
  {"date":"2024-06-10","kind":"split","numerator":10,"denominator":1},
  {"date":"2026-12-18","kind":"capitalGain","amount":0.1,"currency":"USD"}
]
```

Dates are exchange-local ex-dates for distributions and effective dates for splits. Amounts are provider-reported per-share distributions, not payment amounts on payment date. Split ratio is new shares : old shares (including reverse splits). Results are bounded by the candle page/date range, deduplicated on the client, and placed only on matching candle buckets. Missing actions are not inferred from price gaps. Yahoo does not provide complete merger, rights issue, spin-off or tender-offer coverage. FMP-only and intraday histories are unchanged.
