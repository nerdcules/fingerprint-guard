#!/usr/bin/env bash
# Installs an hourly systemd *user* timer that runs fpg-update.sh. No root needed.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="$(cd "$HERE/.." && pwd)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
mkdir -p "$UNIT_DIR"
chmod +x "$HERE/fpg-update.sh"

cat > "$UNIT_DIR/fingerprint-guard-update.service" <<UNIT
[Unit]
Description=Update Fingerprint Guard browser extension from GitHub

[Service]
Type=oneshot
Environment=FPG_DIR=$DIR
ExecStart=$HERE/fpg-update.sh
UNIT

cat > "$UNIT_DIR/fingerprint-guard-update.timer" <<UNIT
[Unit]
Description=Hourly Fingerprint Guard update check

[Timer]
OnBootSec=3min
OnUnitActiveSec=1h
Persistent=true

[Install]
WantedBy=timers.target
UNIT

systemctl --user daemon-reload
systemctl --user enable --now fingerprint-guard-update.timer
echo "Installed. Check with: systemctl --user list-timers fingerprint-guard-update.timer"
echo "Run now:               systemctl --user start fingerprint-guard-update.service"
echo "Logs:                  journalctl --user -u fingerprint-guard-update.service"
