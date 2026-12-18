#!/usr/bin/env bash
# Uploads a package to Microsoft Edge Add-ons and submits it for publishing
# (Edge Add-ons REST API v1.1). Needs EDGE_PRODUCT_ID, EDGE_CLIENT_ID, EDGE_API_KEY.
set -euo pipefail
ZIP="$1"
[ -n "${EDGE_API_KEY:-}" ] && echo "::add-mask::${EDGE_API_KEY}"
trap 'rm -f upload.h publish.h' EXIT
API="https://api.addons.microsoftedge.microsoft.com/v1/products/${EDGE_PRODUCT_ID}"
H=(-H "Authorization: ApiKey ${EDGE_API_KEY}" -H "X-ClientID: ${EDGE_CLIENT_ID}")

op_from_headers() { grep -i '^location:' "$1" | tail -1 | tr -d '\r' | awk '{print $2}' | sed 's#.*/##'; }

wait_for() { # $1 = status URL, $2 = label
  for _ in $(seq 1 60); do
    body=$(curl -sS "${H[@]}" "$1")
    status=$(echo "$body" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).status)}catch{console.log("Unknown")}})')
    case "$status" in
      Succeeded) echo "$2: succeeded"; return 0 ;;
      InProgress) sleep 10 ;;
      *) echo "::error::$2 failed: $body"; return 1 ;;
    esac
  done
  echo "::error::$2 timed out"; return 1
}

echo "Uploading $ZIP"
code=$(curl -sS -D upload.h -o /dev/null -w '%{http_code}' "${H[@]}" -H "Content-Type: application/zip" -X POST -T "$ZIP" "$API/submissions/draft/package")
[ "$code" = "202" ] || { echo "::error::upload not accepted (HTTP $code)"; exit 1; }
wait_for "$API/submissions/draft/package/operations/$(op_from_headers upload.h)" "Package upload"

echo "Submitting for publication"
notes=$(node -e 'console.log(JSON.stringify({notes: process.env.RELEASE_NOTES || "Update"}))')
code=$(curl -sS -D publish.h -o /dev/null -w '%{http_code}' "${H[@]}" -H "Content-Type: application/json" -X POST -d "$notes" "$API/submissions")
[ "$code" = "202" ] || { echo "::error::publish not accepted (HTTP $code)"; exit 1; }
wait_for "$API/submissions/operations/$(op_from_headers publish.h)" "Submission"
echo "Submitted to Edge Add-ons; Microsoft's review usually takes a few days."
