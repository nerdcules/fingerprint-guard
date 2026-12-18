#!/usr/bin/env bash
# Tests updater/fpg-update.sh against throwaway local git repos.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
G() { git -c init.defaultBranch=main -c advice.detachedHead=false "$@"; }
ver() { grep -m1 '"version"' "$1/manifest.json" | sed -E 's/.*"([0-9.]+)".*/\1/'; }
bump() { sed -i.bak -E "s/\"version\": \"[0-9.]+\"/\"version\": \"$2\"/" "$1/manifest.json" && rm -f "$1/manifest.json.bak"; }
pass() { echo "  ✓ $1"; }

G init -q --bare "$T/origin.git"
mkdir "$T/dev" && cp -R "$ROOT/." "$T/dev/" && rm -rf "$T/dev/.git" "$T/dev/node_modules"
( cd "$T/dev" && G init -q && G add -A && G commit -qm base && bump . 1.0.0 && G commit -qam v1.0.0 && G tag v1.0.0 && G remote add origin "$T/origin.git" && G push -q origin main --tags )
G clone -q -b main "$T/origin.git" "$T/installed" 2>/dev/null
( cd "$T/installed" && G reset -q --hard HEAD~1 )   # start one release behind
UPD="$T/installed/updater/fpg-update.sh"

FPG_DIR="$T/installed" "$UPD" >/dev/null
[ "$(ver "$T/installed")" = "1.0.0" ] && pass "release channel updates to the newest tag"

( cd "$T/dev" && bump . 1.1.0 && G commit -qam "work in progress" && G push -q origin main )
FPG_DIR="$T/installed" "$UPD" >/dev/null
[ "$(ver "$T/installed")" = "1.0.0" ] && pass "release channel ignores untagged commits on main"

FPG_DIR="$T/installed" FPG_CHANNEL=main "$UPD" >/dev/null
[ "$(ver "$T/installed")" = "1.1.0" ] && pass "main channel follows every commit"

FPG_DIR="$T/installed" "$UPD" >/dev/null
[ "$(ver "$T/installed")" = "1.1.0" ] && pass "switching back to releases never downgrades"

( cd "$T/dev" && bump . 1.2.0 && G commit -qam v1.2.0 && G tag v1.2.0 && G push -q origin main --tags )
FPG_DIR="$T/installed" "$UPD" >/dev/null
[ "$(ver "$T/installed")" = "1.2.0" ] && pass "next release is picked up"

( cd "$T/dev" && bump . 1.3.0 && G commit -qam v1.3.0 && G tag v1.3.0 && G push -q origin main --tags )
if FPG_DIR="$T/installed" FPG_REQUIRE_SIGNED=1 "$UPD" 2>/dev/null; then echo "unsigned tag was accepted"; exit 1; fi
[ "$(ver "$T/installed")" = "1.2.0" ] && pass "unsigned release refused when signatures are required"

echo "  local edit" >> "$T/installed/README.md"; ( cd "$T/installed" && G commit -qam "local change" )
if FPG_DIR="$T/installed" "$UPD" 2>/dev/null; then echo "diverged clone was overwritten"; exit 1; fi
pass "never overwrites local commits"

# release.sh does a full release against a throwaway origin.
G init -q --bare "$T/rel-origin.git"
G clone -q "$T/origin.git" "$T/rel" 2>/dev/null
( cd "$T/rel" && G checkout -q -B main origin/main && G remote set-url origin "$T/rel-origin.git" && G push -q origin main --tags 2>/dev/null )
( cd "$T/rel" && ./release.sh patch >/dev/null 2>&1 )
REMOTE_TAG=$(G ls-remote --tags "$T/rel-origin.git" refs/tags/v1.3.1)
if [ "$(ver "$T/rel")" = "1.3.1" ] && [ -n "$REMOTE_TAG" ]; then pass "release.sh bumps, tags and pushes v1.3.1"; else echo "release.sh failed"; exit 1; fi
if ( cd "$T/rel" && ./release.sh 1.3.1 >/dev/null 2>&1 ); then echo "release.sh re-released an existing version"; exit 1; fi
pass "release.sh refuses an existing version"

echo "updater (bash): all checks passed"
