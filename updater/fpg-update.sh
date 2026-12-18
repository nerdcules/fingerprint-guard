#!/usr/bin/env bash
# Updates the folder the browser loads Fingerprint Guard from. The extension
# notices the new version on disk within ~15 minutes and reloads itself.
#
#   FPG_DIR=/path/to/fingerprint-guard   (default: the folder above this script)
#   FPG_CHANNEL=release                   release: newest v* tag (CI-tested); main: latest commit
#   FPG_BRANCH=main                       branch used by the main channel
#   FPG_REQUIRE_SIGNED=1                  refuse tags/commits without a trusted GPG/SSH signature
set -euo pipefail

DIR="${FPG_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
CHANNEL="${FPG_CHANNEL:-release}"
BRANCH="${FPG_BRANCH:-main}"
cd "$DIR"

if [ ! -d .git ]; then
  echo "fpg-update: $DIR is not a git clone — clone your repo there first" >&2
  exit 1
fi

git fetch --quiet --tags --force origin "$BRANCH"

if [ "$CHANNEL" = "release" ]; then
  TARGET=$(git tag -l 'v[0-9]*' --sort=-v:refname | head -n1)
  if [ -z "$TARGET" ]; then echo "fpg-update: no releases yet"; exit 0; fi
  REF="refs/tags/$TARGET"
else
  TARGET="origin/$BRANCH"
  REF="origin/$BRANCH"
fi

TARGET_COMMIT=$(git rev-parse "$REF^{commit}")
[ "$(git rev-parse HEAD)" = "$TARGET_COMMIT" ] && exit 0
# Already past the target (e.g. switched from main back to releases): nothing to do.
if git merge-base --is-ancestor "$TARGET_COMMIT" HEAD; then exit 0; fi

if [ "${FPG_REQUIRE_SIGNED:-0}" = "1" ]; then
  if [ "$CHANNEL" = "release" ]; then
    git verify-tag "$TARGET" >/dev/null 2>&1 || { echo "fpg-update: tag $TARGET is not signed by a trusted key — not updating" >&2; exit 1; }
  else
    git verify-commit "$TARGET_COMMIT" >/dev/null 2>&1 || { echo "fpg-update: $TARGET is not signed by a trusted key — not updating" >&2; exit 1; }
  fi
fi

# Fast-forward only: never merges, never overwrites local commits.
git merge --ff-only --quiet "$TARGET_COMMIT"
echo "fpg-update: updated to $TARGET ($(git rev-parse --short HEAD), v$(grep -m1 '"version"' manifest.json | sed -E 's/.*"([0-9.]+)".*/\1/'))"
