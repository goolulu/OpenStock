#!/usr/bin/env bash
# Run on the deployment host as its normal deploy user, after the release is active.
set -euo pipefail
name="openstock-ibkr-flex"
dir="${HOME}/.config/systemd/user"
mkdir -p "$dir"
umask 077
cat >"$dir/$name.service" <<'UNIT'
[Unit]
Description=OpenStock IBKR Flex report synchronizer
[Service]
Type=oneshot
ExecStart=/usr/bin/sg docker -c "/usr/bin/docker exec openstock-openstock-1 sh -c 'if test -f scripts/sync-ibkr-flex.mjs; then exec node --experimental-strip-types scripts/sync-ibkr-flex.mjs; fi'"
TimeoutStartSec=300
UNIT
cat >"$dir/$name.timer" <<'UNIT'
[Unit]
Description=Check OpenStock IBKR Flex report synchronization
[Timer]
OnCalendar=*-*-* *:00/15:00
Persistent=true
Unit=openstock-ibkr-flex.service
[Install]
WantedBy=timers.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now "$name.timer"
systemctl --user list-timers "$name.timer" --no-pager
