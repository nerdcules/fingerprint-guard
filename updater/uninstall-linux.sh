#!/usr/bin/env bash
set -euo pipefail
systemctl --user disable --now fingerprint-guard-update.timer 2>/dev/null || true
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
rm -f "$UNIT_DIR/fingerprint-guard-update.service" "$UNIT_DIR/fingerprint-guard-update.timer"
systemctl --user daemon-reload
echo "Removed the Fingerprint Guard update timer."
