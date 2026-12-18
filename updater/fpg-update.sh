#!/usr/bin/env bash
# Pulls the latest Fingerprint Guard from your GitHub repo into the folder the
# browser loads the extension from. The extension notices the new version on
# disk within ~15 minutes and reloads itself.
#
#   FPG_DIR=/path/to/fingerprint-guard   (default: the folder above this script)
#   FPG_BRANCH=main
#   FPG_REQUIRE_SIGNED=1                  refuse commits without a valid GPG/SSH signature
set -euo pipefail

DIR="${FPG_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BRANCH="${FPG_BRANCH:-main}"
cd "$DIR"

if [ ! -d .git ]; then
  echo "fpg-update: $DIR is not a git clone — clone your repo there first" >&2
  exit 1
fi

git fetch --quiet origin "$BRANCH"
LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse "origin/$BRANCH")
[ "$LOCAL" = "$REMOTE" ] && exit 0

if [ "${FPG_REQUIRE_SIGNED:-0}" = "1" ]; then
  git verify-commit "origin/$BRANCH" >/dev/null 2>&1 || { echo "fpg-update: origin/$BRANCH is not signed by a trusted key — not updating" >&2; exit 1; }
fi

# Fast-forward only: never merges, never overwrites local commits.
git merge --ff-only --quiet "origin/$BRANCH"
echo "fpg-update: updated to $(git rev-parse --short HEAD) (v$(grep -m1 '"version"' manifest.json | sed -E 's/.*"([0-9.]+)".*/\1/'))"
