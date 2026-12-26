# Observability

The live tiers are the web app on Cloudflare Pages and the rendezvous Worker
(`packages/signal`) on Cloudflare Workers. The web app's `/api/health` reports
on both. The Hocuspocus relay this page used to centre on was retired on
2026-12-18 (ADR-021) and its code (`packages/server`) deleted on 2026-12-21; the
relay endpoints, memory alarm and error guards it described went with it.

## Endpoints

### Web tier — `GET /api/health`

Public (no auth — carved out of the beta gate). Reports **boolean presence** of
config plus an `INVITE_SECRET` fingerprint for drift detection. **Never returns
secret values.**

```sh
curl https://dev.patchtogether.live/api/health
```

Reports (shape; verify current fields in `packages/web/src/routes/api/health/+server.ts`):

- `deps.signal` — the web app's probe of its tier's rendezvous Worker
- `INVITE_SECRET` fingerprint (length + short SHA-256 prefix). It was used to
  confirm web and relay shared the same secret; with the relay gone nothing
  compares it today.

### Relay tier — retired

The relay's `/health` and `/metrics` endpoints, its RSS memory alarm
(`RELAY_MEM_WARN_MB` / `RELAY_MEM_CRIT_MB`) and its process error guards lived
in `packages/server`, which was deleted on 2026-12-21. There is no relay tier to
probe.

## Live-smoke-alert workflow

> **Disabled.** The workflow is `disabled_manually` in GitHub (last run
> 2026-11-09). Its probe script still curls the retired relay (`[2/3]` `/health`
> and `[3/3]` `/metrics`), so turning it back on as-is would open relay alerts
> for a service that no longer exists. Remove those two probes from
> `scripts/live-smoke-alert.sh`, and their ids from `KNOWN_CHECK_IDS` in
> `scripts/alert-issues.mjs`, before re-enabling it.

`.github/workflows/live-smoke-alert.yml` runs on a cron (~every 10 min) and probes
the dev web `/api/health` + relay `/health` and `/metrics`. It keeps **exactly one
open GitHub issue per distinct alert**, reconciled on every run by
`scripts/alert-issues.mjs`:

| probe says | open issue for the key? | action |
| --- | --- | --- |
| check failing | no | **open** an issue (emails watchers) |
| check failing | yes | **edit** its stats block — last-seen + consecutive count. No notification. |
| check passing | yes | **comment** "recovered" + **close** |

The dedup key is `live-smoke/<web-url-host>/<check-id>` — e.g.
`live-smoke/dev.patchtogether.live/web-db-unreachable`. It is built only from the
environment and the probe's own branch identifier, never from the error text
(which embeds upstream HTTP bodies that vary per run), and it is carried in an
HTML-comment marker in the issue body so a human can retitle the issue freely.

Three properties worth knowing before you touch it, all unit-tested in
`scripts/alert-issues.test.ts`:

- **Dedup, not suppression.** There is no cooldown/backoff anywhere. A different
  check failing is a different key, so a genuinely new outage opens its own issue
  and notifies immediately, even in the middle of an existing incident.
- **An issue with no key marker is never touched** — human-filed issues cannot be
  edited, commented on, or auto-closed by the workflow.
- **A probe that produced no usable result closes nothing** and raises its own
  `probe-harness` alert. A monitor that cannot measure never reads as green.

Alert state lives in the issues themselves (first-seen / last-seen / consecutive
count), not in an artifact — artifacts expire and silently reset the state machine.

```sh
# Print the reconcile plan without writing any issue:
flox activate -- gh workflow run live-smoke-alert.yml -f dry_run=true

# Same, locally, against a captured probe log:
flox activate -- bash scripts/live-smoke-alert.sh > /tmp/smoke.out 2>&1
SMOKE_LOG=/tmp/smoke.out ALERT_DRY_RUN=1 flox activate -- node scripts/alert-issues.mjs reconcile
```

Adding a probe branch to `scripts/live-smoke-alert.sh` means adding its
`failures+=("id")` literal to `KNOWN_CHECK_IDS` (and a `CHECK_TITLES` phrase) in
`scripts/alert-issues.mjs` — the `unit` lane pins the two lists to each other.

Local dry-run (no GH issue):

```sh
flox activate -- bash scripts/live-smoke-alert.sh --dry-run     # honors WEB_URL / RELAY_URL / MEM_CRIT_MB overrides
```

Configurable via repo **Variables** (not secrets): `LIVE_SMOKE_WEB_URL`,
`LIVE_SMOKE_RELAY_URL`, `LIVE_SMOKE_CRIT_MB`. Beta-gate basic-auth creds for the
probe come from repo secrets (`DEV_BETA_GATE_PASS`, etc.) — see
[secrets-and-accounts.md](secrets-and-accounts.md).

## Deploy-time smoke

After an autotest deploy, `deploy.yml`'s `smoke-live` job runs the `@smoke`-tagged
e2e (`task ci:smoke:live`) against the live URL. (It used to run
`scripts/anon-handshake-smoke.mjs` too, to catch `INVITE_SECRET` drift between
web and relay; that script was deleted with the relay.) See
[deployment.md](deployment.md).

To run it by hand, set `BETA_GATE_PASS` (ask the owner); the task fills in the
username. Any other Playwright run against a gated site needs
`BETA_GATE_USER=alpha` as well, because `e2e/playwright.config.ts` still defaults
to the old username. That file is in the WebGL attest basis, so change its default
the next time the attestation is re-run for another reason.

## Chaos fuzzing

> **Disabled.** The workflow is `disabled_manually` in GitHub (last run
> 2026-05-26).

When enabled, `chaos-24-7.yml` runs hourly against autotest via an invite link (log-only
invariants mode — findings are uploaded as artifacts, the job doesn't fail).
Review the `chaos-findings-<run-id>` artifact for invariant violations.

## BetterStack — LIVE (set up 2026-06-10, verified 2026-08-11)

Better Stack is **not optional and not pending** — it is the primary alerting
path for both dev and prod, on top of the GitHub Actions backstop. As of
2026-08-11 there are **8 uptime monitors** (4 per tier: web `/api/health`, relay
`/health`, relay `/metrics`, and a `/metrics` keyword monitor on
`alert_state":"ok`) plus **2 heartbeats** (relay dev + relay prod, 60 s period /
240 s grace). All were `up` at last check.

> **Relay monitors are stale.** Six of those monitors and both heartbeats
> watched the relay, which was retired on 2026-12-18. This repo cannot see
> Better Stack, so whether they have been removed is not known from here; if
> they still exist they watch a service that is gone. Removing them is a manual
> step for the owner.

Cadence is **180 s** for the six relay monitors and **1800 s** for the two
`/api/health` monitors — the latter deliberately slow so the poll does not keep
the Neon compute permanently awake. Notification is **email only**: no
escalation policy, no SMS, no phone.

The standing-up *procedure* is documented at:

> **[`docs/observability/setup-betterstack.md`](../docs/observability/setup-betterstack.md)**
> — but read the warning at the top of that file: it is a plan, and several of
> its numbers were never executed as written.

**The live inventory — monitor IDs, heartbeat IDs, on-call, dashboards — is not
in this repo.** It lives in the private infra-docs repo
(`runbooks/observability.md`), because it is operational detail tied to account
resources. Use a team-owned contact email; do not hard-code a personal address
into this repo.
