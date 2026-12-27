# Portfolio Risk

OpenStock Risk is a separate, read-only portfolio-risk workspace alongside Portfolio and Decision. It never executes orders, changes broker records, or sends external notifications. Only per-owner risk limits and in-app acknowledgement/history are writable. The app uses the authoritative session and owner/account-filtered Flex data.

## Data and constraints
- Risk exposures use the latest imported position report and **same-report-date positive account NAV**. Values must already be in the account base currency, from Flex. Unknown conversion or inconsistent short/long sign is not zero.
- Report dates older than seven calendar days, future dates, or mismatched position/NAV dates cannot activate limits or a current stress / purchase preview. Historical values can still be inspected with the stale warning.
- Flex STK may contain both equities and ETFs, so direct stock classification requires verified provider metadata (Yahoo instrument type or explicit FMP profile flags). Conflicting or unknown metadata remains unclassified. ETF/fund constituents are **not** inferred; issuer sector is the direct equity's FMP sector. Sector limits exclude ETF lookthrough.
- Long and short exposure are absolute positive magnitudes; net = long − short, gross = long + short. Gross option/future market value does not represent delta, notional risk, leverage or broker margin. Negative net cash is not a broker borrowing estimate.
- History uses Flex broker daily return or no-flow NAV return, not changes in equity that include external flows. The volatility sample includes valid weekday intervals; annualized standard deviation multiplies by sqrt(252). Beta matches exact beginning/ending daily intervals against SPY/QQQ adjusted closes. A non-USD account is not compared to USD benchmark returns without FX conversion. Pearson correlation uses pairs of exact observed intervals and at least 30 samples; absent/constant data is unknown. Charts use the reconciled chain and show missing segments; max/current drawdown require continuity within the observed period, and actual coverage is shown.
- Market requests use bounded symbols (20 holdings, top 12 matrix rows), a shared 11-second analysis deadline, short failure retry caching, adjusted close only, and quote currency (same-currency returns), with no user-supplied provider URL.
- Stress estimates direct-stock market-value change at a fixed FX rate. Equity + sector factors combine multiplicatively, negative positions have signed P&L. Unknown sector in a nonzero sector shock, ETF/fund, bond, derivative and missing market values are uncovered (null); output is **partial** stock-only P&L and corresponding NAV perturbation, not portfolio worst-case loss.
- Risk limits and alerts evaluate on Risk refresh. The drawdown limit is a fixed 90-day window with SPY as continuity reference, independent of displayed chart options. Alert episodes persist per owner/current linked account, repeated observations deduplicate, severity changes reset acknowledgement, normal resolves, unknown does not resolve. No schedule or notifications outside OpenStock are installed.

## Authenticated endpoint

`GET /api/portfolio-risk?benchmark=SPY&window=90`
- benchmark SPY or QQQ; window 90/180/365; private no-store; returns computed current exposure, history, matrix, limits, in-app alert history and explicit coverage. Does not return account IDs, raw executions or Flex credentials.

Same-origin JSON `POST /api/portfolio-risk`:
- `{action:"save-limits",limits:{singleStock:20,topThree:60,industry:30,cash:10,gross:120,drawdown:15}}`
- `{action:"acknowledge",id:"<alert id from caller’s account>"}`
- `{action:"preview",symbol:"V",currency:"USD",amount:5000}` — same-base-currency direct-stock BUY cash outlay, verified equity metadata and existing positive NAV/freshness/cash coverage required. No short-cover, FX conversion, leveraged purchase, derivatives, or broker order placement. Returns `{preview:{symbol,amount,stockWeightBefore,stockWeightAfter,cashBefore,cashAfter,before,after}}` or null preview and a reason. Cash and stock weights are percent of NAV. The before/after rules use the same validated account snapshot and do not change limits, portfolio, or approved Decision. Historical drawdown is not forecast by this simulation.

Read-only future internal callers can use `createPortfolioRiskService(db).readDashboard(owner,benchmark,window)` without writing alert state. The normal dashboard refresh reconciles state. Both require verified owner from authorization, not an arbitrary client-provided owner.

## Verification

Risk unit tests exercise signed exposures, uncertain assets, price intervals, independently verified market data, sample coverage, cash-flow adjustment, market stress, alert lifecycle, strict limits, and hypothetical purchases. Route tests enforce authentication, ownership, origin and input bounds; isolated local Mongo tests exercise owner/account isolation and persisted alerts. React UI tests render the actual `/risk` entry point with synthetic data and exercise the view selector, benchmark, deterministic stress scenarios and explicit threshold save. No live account data was used in these tests.
