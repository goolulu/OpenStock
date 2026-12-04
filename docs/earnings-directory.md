# Earnings calendar: U.S. equity directory

The earnings calendar fetches the requested week from FMP. Company symbols
and names come from the last validated MongoDB snapshot; opening the page does
not request NASDAQ, NYSE, or AMEX directories.

Run `node scripts/sync-us-stock-directory.mjs` once in the production app
container to seed the snapshot. It reads the app's existing FMP and MongoDB
configuration. Credentials are not accepted as command-line arguments or logged.
All three exchange responses must be valid and meet minimum row counts before
the single MongoDB document is replaced atomically. Failed requests or suspicious
drops retain the prior snapshot. During initial bootstrap or MongoDB trouble,
the built-in index directory is used and the calendar identifies coverage as partial.

For the self-hosted Compose deployment on 117, install the templates in
`deploy/systemd/` into the deploy user's `~/.config/systemd/user/` directory
and run `systemctl --user daemon-reload` and
`systemctl --user enable --now openstock-us-directory.timer`. The user manager
must remain available when logged out, and the app container name must be
`openstock-openstock-1` (adjust the unit for other installations).
The timer runs Monday through Friday at 18:30 New York time, including
daylight-saving changes. See the service journal for aggregate completion counts.
