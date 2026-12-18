#!/usr/bin/env bash
# One-command release:  ./release.sh [patch|minor|major|x.y.z]
# Bumps manifest.json, runs the checks, commits, tags vX.Y.Z and pushes.
# GitHub Actions then tests it again, builds the zip and publishes the release.
# Tags are signed automatically if you've set `git config tag.gpgSign true`.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
BUMP="${1:-patch}"

[ "$(git rev-parse --abbrev-ref HEAD)" = "main" ] || { echo "Release from main (you're on $(git rev-parse --abbrev-ref HEAD))"; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit or stash your changes first"; git status --short; exit 1; }
git fetch --quiet origin main --tags
[ "$(git rev-list --count HEAD..origin/main)" = "0" ] || { echo "origin/main has commits you don't have — pull first"; exit 1; }

CUR=$(node -p "require('./manifest.json').version")
NEW=$(node -e '
  const [cur, bump] = process.argv.slice(1);
  if (/^\d+\.\d+\.\d+$/.test(bump)) { console.log(bump); process.exit(0); }
  let [a, b, c] = cur.split(".").map(Number);
  if (bump === "major") { a++; b = 0; c = 0; } else if (bump === "minor") { b++; c = 0; } else if (bump === "patch") { c++; }
  else { console.error("usage: release.sh [patch|minor|major|x.y.z]"); process.exit(1); }
  console.log([a, b, c].join("."));' "$CUR" "$BUMP")
git rev-parse -q --verify "refs/tags/v$NEW" >/dev/null && { echo "v$NEW already exists"; exit 1; }

echo "Releasing v$CUR → v$NEW"
node -e '
  const fs = require("fs"); const p = "manifest.json";
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/"version":\s*"[^"]+"/, `"version": "${process.argv[1]}"`));' "$NEW"

npm run --silent check
npm test --silent

git commit -qam "Release v$NEW"
git tag -a "v$NEW" -m "Fingerprint Guard v$NEW"
git push --quiet origin main "v$NEW"
REPO=$(git remote get-url origin | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')
echo "Pushed v$NEW. Pipeline: https://github.com/$REPO/actions"
