# Earnings calendar: MongoDB data and scheduling

The Overview earnings calendar reads a weekly event snapshot and a U.S. equity
directory from MongoDB, with no FMP requests on the page load. Seed the event
store with `node scripts/sync-earnings-calendar.mjs` inside the app container
before switching traffic. It backfills the visible calendar window (51 full past
weeks through 12 future weeks), then refreshes the previous two weeks through
12 weeks ahead every two hours. It also retries any missing past weeks.
Weeks are written independently and only after a successful provider response.
Unsynced weeks are distinguished from confirmed empty weeks. Failed batches
retain the prior snapshot. The event collection uses a TTL so old weeks are
removed after 400 days. Install and enable `openstock-earnings-calendar.timer`
using the same systemd procedure below. Its service runs Docker with the
deploy user's existing docker-group membership (it does not add privileges).

## Equity directory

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
