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
