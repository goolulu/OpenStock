# Optional Yahoo Finance-only proxy

Set the server-side `YAHOO_FINANCE_PROXY_URL` to an HTTP CONNECT proxy.
With the Actions Compose deployment, put the endpoint (for example
`http://172.19.0.1:17892`) as the only line in
`$DEPLOY_PATH/yahoo-finance-proxy-url` on the deploy host, then deploy.
The release script reads this local setting without copying it into an image
or storing proxy configuration in GitHub. Remove the file and redeploy to
revert to direct Yahoo access.

Only OpenStock's Yahoo Finance chart, quote and SMA requests use this
dispatcher. FMP and other dependencies retain their normal connections.
Pin the inbound to the private Docker bridge and restrict the routing policy
to the OpenStock network and `query1.finance.yahoo.com:443`; do not publish the
proxy port. For host startup, Docker must recreate that bridge before the
proxy listener binds; restart the proxy if the bridge is moved or recreated.
Yahoo errors are still handled by the existing per-feature fallback logic.

The default price source is Yahoo Finance for native overview and watchlist
quotes, stock/crypto quotes, native OHLCV charts, and intraday sessions.
History pages keep the source of the loaded chart. Chart availability,
price timestamps and extended-history depth are limited by Yahoo; a provider
error does not silently mix FMP bars into a Yahoo chart. Embedded TradingView
widgets remain unchanged. FMP is still used for fundamentals, search,
reference data and some specialized indicators. Self-hosters can opt back
into FMP for native prices with `OPENSTOCK_MARKET_PRICE_SOURCE=fmp`.
