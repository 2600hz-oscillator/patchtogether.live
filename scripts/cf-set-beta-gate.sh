#!/usr/bin/env bash
#
# scripts/cf-set-beta-gate.sh
#
# Set BETA_GATE_PASS (from a GitHub secret) and BETA_GATE_USER, as secret_text
# env vars, on one scope of one GATED Cloudflare Pages project. The deployed
# gate and the smoke job that has to get past it then use the same login, so a
# rotation, or an old value left in the dashboard, cannot set them apart.
#
# THE TARGETS
#   This is the whole list. Anything else is refused before any API call.
#
#   project                      scope       source variable
#   patchtogether-live-autotest  preview     PREVIEW_BETA_GATE_PASS   (PR previews)
#   patchtogether-live-autotest  production  AUTOTEST_BETA_GATE_PASS  (autotest site)
#   patchtogether-live-dev       production  DEV_BETA_GATE_PASS       (dev site)
#
#   The prod project (`patchtogether-live`) is NOT here and must never be: the
#   live site is public on purpose (BETA_GATE_OPEN_HOSTS in hooks.server.ts).
#   "production" above is Cloudflare's name for a project's main scope, not the
#   prod tier.
#
# THE SCOPE MODEL
#   PR previews deploy to branch `pr-<N>` on the autotest project. A
#   non-production branch reads its RUNTIME env from the project's PREVIEW
#   scope, not from the Production scope that serves autotest.patchtogether.live.
#   A deployment takes the values its scope held when it was created, so run
#   this BEFORE the deploy.
#
# WHY THE CF API (not `wrangler pages secret put`)
#   `wrangler pages secret put` has NO `--env preview` flag in wrangler 4.x, so
#   it cannot reliably set a Preview-scope secret. The CF Pages "edit project"
#   API (PATCH .../pages/projects/<project>) takes
#   `deployment_configs.<scope>.env_vars.<NAME> = {type:"secret_text", value}`,
#   which targets one scope precisely and stores it ENCRYPTED, so a later
#   `wrangler pages deploy` will NOT clear it (plain_text vars get wiped on
#   deploy; secret_text persists — the #742 bug).
#
# IDEMPOTENT + TOLERANT
#   PATCH is upsert. Missing creds / missing value / an API error → warn + exit
#   0, leaving the scope as it was, so a deploy is never blocked by this. The
#   post-deploy assert-beta-gate step is the real enforcement that the gate is
#   up. A target that is not in the list, or a password with no username, is a
#   mistake, not a hiccup: exit 2, nothing changed.
#
# Required env:
#   CLOUDFLARE_API_TOKEN     — token with Pages:Edit on the account
#   CLOUDFLARE_ACCOUNT_ID    — CF account id
#   <source variable>        — the password. Never write the value in the repo.
#                              If unset, this is a no-op (warn + exit 0): the
#                              username is not set either.
#   BETA_GATE_USER           — the username. Not a secret, but stored as
#                              secret_text so a deploy does not wipe it. If the
#                              password is set and this is not: exit 2.
# Optional env:
#   CF_API_BASE              — API base (default: https://api.cloudflare.com/client/v4)
#
# Usage:
#   bash scripts/cf-set-beta-gate.sh <project> <scope> <source variable NAME>
#   bash scripts/cf-set-beta-gate.sh        # no arguments: the PR-preview target

set -uo pipefail

if [[ $# -eq 0 ]]; then
  set -- patchtogether-live-autotest preview PREVIEW_BETA_GATE_PASS
fi
if [[ $# -ne 3 ]]; then
  echo "usage: $0 <project> <scope> <source variable name>" >&2
  exit 2
fi
PROJECT="$1"
SCOPE="$2"
SOURCE_VAR="$3"
API_BASE="${CF_API_BASE:-https://api.cloudflare.com/client/v4}"

# Whole-triple match: the prod project, a swapped scope and another tier's
# password are all refused. The arguments are not echoed back, in case a value
# was passed where the variable's name belongs.
case "$PROJECT/$SCOPE/$SOURCE_VAR" in
  patchtogether-live-autotest/preview/PREVIEW_BETA_GATE_PASS) ;;
  patchtogether-live-autotest/production/AUTOTEST_BETA_GATE_PASS) ;;
  patchtogether-live-dev/production/DEV_BETA_GATE_PASS) ;;
  *)
    echo "::error::cf-set-beta-gate: refused, not one of the gated targets listed in this script. Nothing was changed." >&2
    exit 2
    ;;
esac

VALUE="${!SOURCE_VAR:-}"
if [[ -z "$VALUE" ]]; then
  echo "::warning::cf-set-beta-gate: $SOURCE_VAR not set — leaving the $SCOPE scope of $PROJECT UNCHANGED (no-op). Set the repo secret to manage this gate."
  exit 0
fi
if [[ -z "${BETA_GATE_USER:-}" ]]; then
  echo "::error::cf-set-beta-gate: BETA_GATE_USER not set — refusing to set a password without its username. Nothing was changed." >&2
  exit 2
fi
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" || -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  echo "::warning::cf-set-beta-gate: CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID not set — skipping (no-op)."
  exit 0
fi
for tool in curl jq; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "::warning::cf-set-beta-gate: '$tool' not found — skipping (no-op)."
    exit 0
  fi
done

url="${API_BASE}/accounts/${CLOUDFLARE_ACCOUNT_ID}/pages/projects/${PROJECT}"

# Build the PATCH body with jq so the values are JSON-escaped safely. It names
# TWO variables in ONE scope — a partial PATCH merges, leaving the other scope
# and the other vars (INVITE_SECRET, DATABASE_URL, …) intact.
body=$(jq -n --arg scope "$SCOPE" --arg v "$VALUE" --arg user "$BETA_GATE_USER" \
  '{deployment_configs:{($scope):{env_vars:{
      BETA_GATE_PASS:{type:"secret_text",value:$v},
      BETA_GATE_USER:{type:"secret_text",value:$user}}}}}')

echo "cf-set-beta-gate: PATCH $SCOPE-scope BETA_GATE_PASS + BETA_GATE_USER (secret_text) on project=$PROJECT"

resp=$(curl -sS -m 30 -X PATCH \
  -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" \
  -H "Content-Type: application/json" \
  --data "$body" \
  "$url" 2>/dev/null || echo '')

ok=$(printf '%s' "$resp" | jq -r '.success // false' 2>/dev/null || echo "false")
if [[ "$ok" == "true" ]]; then
  echo "cf-set-beta-gate: OK — $SCOPE-scope BETA_GATE_PASS + BETA_GATE_USER are set (secret_text). The post-deploy assert will confirm HTTP 401."
  exit 0
fi

# Tolerant: surface the error but DON'T fail the deploy here (see the header).
errs=$(printf '%s' "$resp" | jq -rc '.errors // []' 2>/dev/null || echo '[]')
echo "::warning::cf-set-beta-gate: could not PATCH $SCOPE env on $PROJECT (tolerant): ${errs}"
echo "::warning::The scope keeps its old login. If the token lacks Pages:Edit, set BETA_GATE_PASS and BETA_GATE_USER by hand via Dashboard → ${PROJECT} → Settings → Variables and Secrets → ${SCOPE} scope → Encrypt."
exit 0
