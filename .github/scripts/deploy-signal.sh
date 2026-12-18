#!/usr/bin/env bash
# Deploy the WebRTC rendezvous Worker (packages/signal) for one tier and print
# the wss:// URL the web build must bake in as VITE_SIGNAL_URL.
#
#   deploy-signal.sh <prod|dev|autotest>
#
# The web bundle and the Worker ship together so a tier's pages always point at
# a rendezvous service that speaks their protocol version. PR previews use the
# autotest Worker.
#
# Needs CLOUDFLARE_API_TOKEN (with Workers Scripts:Edit — the Pages-only token
# is not enough) and CLOUDFLARE_ACCOUNT_ID in the environment. With
# GITHUB_OUTPUT set, also writes `url=<wss url>` to it.
set -euo pipefail

TIER="${1:?usage: deploy-signal.sh <prod|dev|autotest>}"
case "$TIER" in prod|dev|autotest) ;; *) echo "::error::unknown tier '$TIER'" >&2; exit 2 ;; esac

cd "$(dirname "$0")/../../packages/signal"

LOG="$(mktemp)"
if ! WRANGLER_SEND_METRICS=false npx wrangler deploy --env "$TIER" 2>&1 | tee "$LOG" >&2; then
  if grep -qiE 'authentication error|not authorized|no access to the specified resource|code: 10000|permission' "$LOG"; then
    echo "::error::The rendezvous Worker could not be deployed: CLOUDFLARE_API_TOKEN lacks permission. It needs 'Workers Scripts: Edit' on the account (the original token was scoped to Pages only)." >&2
  else
    echo "::error::The rendezvous Worker deploy failed; see the wrangler output above." >&2
  fi
  exit 1
fi

HOST="$(grep -oE 'https://[A-Za-z0-9.-]+\.workers\.dev' "$LOG" | head -n 1 | sed 's#^https://##')"
if [ -z "$HOST" ]; then
  echo "::error::wrangler deployed but printed no workers.dev URL; cannot tell the web build where the rendezvous service is." >&2
  exit 1
fi

# The deploy is not done until the new Worker answers.
for attempt in 1 2 3 4 5 6; do
  if curl -fsS --max-time 10 "https://$HOST/health" | grep -q '"service":"signal"'; then
    echo "wss://$HOST"
    if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "url=wss://$HOST" >> "$GITHUB_OUTPUT"; fi
    exit 0
  fi
  sleep $((attempt * 5))
done
echo "::error::https://$HOST/health did not answer as the rendezvous service after deploy." >&2
exit 1
