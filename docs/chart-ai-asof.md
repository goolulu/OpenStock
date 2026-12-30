# Historical as-of K-line simulation

The chart AI panel has two distinct datasets: real analyses (manual and scheduled) and historical simulations. A historical simulation is generated **now**, using candles through a selected previous New York regular trading session. Its actual `createdAt` and `finishedAt` never masquerade as the cutoff `asOf`. The simulation can be selected by version and viewed in Backtest, but it cannot publish native patterns or trade signals. Simulation overlays are reference-only, never merged into the actual analysis timeline. To avoid comparing different provider price scales, historical overlays are suppressed if the visible chart provider differs, or its candles do not yet include the historical cutoff.

## Data and isolation

- Supported instruments: verified Yahoo US-listed, USD equity/ETF daily history. No intraday, overseas listing, or arbitrary externally supplied candle payloads.
- The provider request ends at the UTC day following the selected New York date (the session's regular candles are in that interval), and the server discards any returned dates strictly after the cutoff. Exact selected trading session and continuous expected-session coverage are required; missing bars fail closed. At least twenty valid bars per timeframe are required.
- Daily and weekly are from the same source. **Cut daily history first**, then derive weekly OHLCV, including any partial last week. Only up to 120 daily and 120 weekly observations are retained; the provider receives a 130-week lookback request. The existing chart history endpoints are unchanged.
- The real ticker, observed calendar dates, capture time, source, currency and absolute price/volume scales are not included in the closed, ephemeral CodeX turn. Date anchors are shifted to synthetic dates relative to the cutoff; close at cutoff is indexed to 100; volumes are relative to the daily average. The previous USD schema marker is a placeholder, not evidence. Returned structural price and time fields are validated on the masked snapshot, reversed locally and revalidated against real candles. Text is instructed to use relative descriptions; the UI cautions not to interpret any synthetic numbers in prose as real prices.
- The existing deny-by-default model transport disables web search, network, commands, plugins and MCP inventory, and rejects unexpected tool items. It does not erase model training memory or guarantee historical provider data was identical at that date. Retrospective corrections, split adjustments and recognizable price patterns remain caveats. This is exploratory and separate from prospective results.

## HTTP contract

- `POST /api/chart-ai`: existing `generate` unchanged. New `{action:"generate-historical",symbol:"V",timeframe:"1d",asOf:"2026-11-10"}` returns 202 with owner-scoped persistent joint job (same ID in 1d and 1w projections).
- `GET /api/chart-ai?symbol=V&timeframe=1d&history=1&mode=historical`: historical only. Omit mode for real analyses (including scheduled). Pagination cursor must be within the same account, symbol, period and dataset. When no completed result is available, job can be queued/running/failed.
- The server rejects today/future/non-session dates, non-US instruments, missing history, unsupported timeframe, arbitrary candles, cross-origin requests, and any save-pattern/save-signal action for historical results. A single owner active-job lock is retained.
- Scheduled jobs can call internal `start(owner,snapshot,companion,{mode:'scheduled',asOf,scheduleId})`; same schedule ID and symbol/session are unique and idempotent; unrelated active jobs are not reused.
- No daily analysis cap. Request-rate and active-job resource protection still apply.

Saved Postman contract: `postman/chart-ai-asof.postman_collection.json`; authenticated local test owner only. The final publication-denial request requires the generated job to finish first. Local Vitest suite exercises route authorization and scopes, historical cutoff, provider metadata, weekly aggregation, job workers, blinding, inverse mapping, display, and publication rejection. No production requests or Codex quota consumption in these tests.
