#!/usr/bin/env bash
# scripts/assert-site-open.sh <url>
#
# Post-deploy guard for a tier that is PUBLIC ON PURPOSE: assert the app is
# served WITHOUT a password. The mirror image of scripts/assert-beta-gate.sh,
# which the tiers that are still gated (dev, autotest, PR previews) keep using.
#
# WHY THIS EXISTS:
#   The live site went public in v1.5.0 (owner direction, 2026-12-19). The
#   beta gate (packages/web/src/hooks.server.ts → betaGate) lets the live
#   hostnames through whatever BETA_GATE_PASS says. If that ever regresses, the
#   site answers every visitor with a browser password prompt. This makes that
#   failure LOUD: it fails the deploy that shipped it.
#
# WHAT IT CHECKS:
#   curls an APP path (default /rack; override GATE_PROBE_PATH) WITHOUT
#   credentials and asserts HTTP 200. It must be a path the gate guards on a
#   gated tier, NOT `/`, /api/health or /docs/*: those three are exempt
#   everywhere and answer 200 with the gate fully up, so they cannot witness a
#   site that has started asking for a password again.
#
# Retries to ride out CF deploy + DNS propagation: ~10 attempts, 6s apart
# (~60s window). Until the new deployment is the one answering, the PREVIOUS
# one still is, so a 401 on the first attempts is expected on the deploy that
# first opens the site; only a full window without one 200 is a failure.
#
# Exit codes:
#   0 — saw HTTP 200 within the retry window (the site is open)
#   1 — never saw 200 (still gated, or the origin was unreachable throughout)
#   2 — invocation error (missing url / missing curl)
#
# Usage:
#   bash scripts/assert-site-open.sh https://www.patchtogether.live/
#   ATTEMPTS=10 SLEEP_SECS=6 bash scripts/assert-site-open.sh <url>

set -uo pipefail

URL="${1:-}"
if [[ -z "$URL" ]]; then
  echo "usage: $0 <url>" >&2
  exit 2
fi
if ! command -v curl >/dev/null 2>&1; then
  echo "missing required tool: curl" >&2
  exit 2
fi

GATE_PROBE_PATH="${GATE_PROBE_PATH:-/rack}"
PROBE_URL="${URL%/}${GATE_PROBE_PATH}"

# Tunable for tests; defaults give a ~60s window (10 × 6s).
ATTEMPTS="${ATTEMPTS:-10}"
SLEEP_SECS="${SLEEP_SECS:-6}"
CURL_MAX_TIME="${CURL_MAX_TIME:-10}"

echo "assert-site-open: expecting HTTP 200 with no credentials at $PROBE_URL"
echo "  window: ${ATTEMPTS} attempts × ${SLEEP_SECS}s sleep (per-request timeout ${CURL_MAX_TIME}s)"

last_status=""
for ((i = 1; i <= ATTEMPTS; i++)); do
  # NO credentials are sent. On a curl-level failure (DNS, connect, timeout)
  # curl exits non-zero and %{http_code} is "000"; that is "not reachable yet".
  status=$(curl -s -o /dev/null -m "$CURL_MAX_TIME" -w '%{http_code}' "$PROBE_URL" || echo "000")
  last_status="$status"

  if [[ "$status" == "200" ]]; then
    echo "  [$i/$ATTEMPTS] HTTP $status — the site is open. PASS"
    exit 0
  fi

  if [[ "$status" == "401" ]]; then
    echo "  [$i/$ATTEMPTS] HTTP 401 — still asking for a password. retrying to rule out propagation…"
  elif [[ "$status" == "000" ]]; then
    echo "  [$i/$ATTEMPTS] origin not reachable yet (curl error). retrying…"
  else
    echo "  [$i/$ATTEMPTS] HTTP $status (not 200). retrying…"
  fi

  if [[ "$i" -lt "$ATTEMPTS" ]]; then
    sleep "$SLEEP_SECS"
  fi
done

echo "::error::assert-site-open FAILED for $PROBE_URL — never observed HTTP 200 within the retry window (last status: HTTP ${last_status})."
if [[ "$last_status" == "401" ]]; then
  echo "::error::HTTP 401 means the site is asking visitors for a password. It is meant to be public."
  echo "::error::Check that this hostname is in BETA_GATE_OPEN_HOSTS in packages/web/src/hooks.server.ts, and that the deploy that just ran is the one answering."
fi
exit 1
