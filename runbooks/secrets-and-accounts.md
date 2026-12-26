# Secrets & Accounts Inventory

**Names and purposes only — NO values.** This document never contains a real
secret, username, email, token, account ID, or connection string. Substitute real
values from the relevant provider dashboard or the operator's local secrets file.

## Source of truth

The operator maintains a local, gitignored secrets file at
`~/.config/patchtogether/cf.env` (override with `PATCHTOGETHER_ENV_FILE`).
`scripts/sync-secrets.sh` (`task sync-secrets`) used to read it and push the
lockstep secrets to both Fly (relay) and Cloudflare Pages (web). Login (v1.5.2)
and the relay (2026-12-18, ADR-021) are retired, so nothing needs to be kept in
step any more, and the script was deleted with the relay's code on 2026-12-21.
To set a Cloudflare Pages secret by hand, use `wrangler pages secret put`
(always `secret_text`).

There is **no** fallback to a cloud secrets manager — back up `cf.env` before
changing it.

## Secret / env-var table

"Where it lives" abbreviations: **GH** = GitHub Actions secret (workflow-only),
**CF** = Cloudflare Pages Variables/Secrets (per project), **Fly** = Fly app
secret, **build** = baked into the web bundle at build time, **runtime** = read on
the server at request time, **local** = operator's `cf.env` / `.env.local`.

| Name | Where it lives | Purpose | Notes |
| --- | --- | --- | --- |
| `INVITE_SECRET` | CF (runtime) + local (Fly: retired) | HMAC-SHA256 key for anonymous invite codes | Invites went with the relay; today only `/api/health` reads it (for its fingerprint). Was: **≥ 32 chars**, must match web ↔ relay. |
| `CLERK_SECRET_KEY` | CF (runtime) + Fly + GH (smoke) + local | Clerk backend key for JWT verification | **retired in v1.5.2** — nothing deployed reads it. |
| `PUBLIC_CLERK_PUBLISHABLE_KEY` | CF (Variable, public) | Clerk frontend key | **retired in v1.5.2** — nothing deployed reads it. |
| `DATABASE_URL` | CF (runtime, Neon HTTP) + local (Fly: retired) | Postgres connection string | Neon is retired; only `/api/health` and the test-only seeding route read it. Was: different strings for web (HTTP) and relay (TCP). |
| `BETA_GATE_PASS` | CF (runtime) + local | basic-auth password for the pre-release tiers | unset = gate disabled (local dev). On dev, autotest and PR previews each deploy sets it from the three `*_BETA_GATE_PASS` GitHub secrets below (`scripts/cf-set-beta-gate.sh`), so change it there, not in the dashboard. Ask the owner for the value. |
| `BETA_GATE_USER` | CF (runtime) + `deploy.yml` + local | basic-auth username | not a secret. Each dev, autotest and PR-preview deploy sets it with the password, from the one `BETA_GATE_USER` at the top of `deploy.yml`; `smoke-live` uses the same value. Without it the default in `packages/web/src/hooks.server.ts` applies. |
| `VITE_SIGNAL_URL` | build | WebRTC rendezvous Worker URL per tier | baked at build by the deploy job from `deploy-signal.sh`'s output; not a stored secret. |
| `VITE_E2E_HOOKS` | build | exposes in-page test globals (`__patch`/`__ydoc`/…) | `1` on autotest/dev/preview; **never prod**. |
| `VITE_VIDEO_WORKER` | build | enable WebGL video worker | build-time toggle. |
| `RACKSPACE_SEED_ENABLED` | CF (runtime) | enable `POST /api/test/seed-rackspace` | **autotest only** (or local dev). Security risk elsewhere. |
| `RELAY_MEM_WARN_MB` | Fly (optional) | relay memory warn threshold | **retired with the relay**; its code was deleted 2026-12-21. |
| `RELAY_MEM_CRIT_MB` | Fly (optional) | relay memory crit threshold | **retired with the relay**; its code was deleted 2026-12-21. |
| `ALLOW_MEMORY_STORE` | Fly (optional) | allow an ephemeral in-memory relay | **retired with the relay**; its code was deleted 2026-12-21. |
| `ALLOW_LOCALHOST_DB` | CF (optional) | use localhost DB on a deployed worker | rare debugging only. |
| `NODE_ENV` | Fly `[env]` / process | `production` on all relay tiers | **retired with the relay** (it set the relay's prod fail-fast checks). |
| `PORT` / `HOST` | Fly `[env]` | relay listen port/bind | **retired with the relay**; was 8080 on Fly, 1235 locally. |
| `CLOUDFLARE_API_TOKEN` | GH | wrangler deploy token | workflow-only. Needs **Pages: Edit** and **Workers Scripts: Edit** — every web deploy also deploys the rendezvous Worker and fails without the second. |
| `CLOUDFLARE_ACCOUNT_ID` | GH | Cloudflare account id | workflow-only. |
| `FLY_API_TOKEN` | GH | (retired 2026-12-18 with the relay; no workflow reads it) | safe to delete. |
| `GITHUB_TOKEN` | GH (auto-injected) | `gh` CLI / branch checks in CI | provided by Actions. |
| `AUTOTEST_BETA_GATE_PASS` | GH | the autotest gate password | `deploy-autotest` sets it on the site; `smoke-live` and chaos-24-7 log in with it. |
| `AUTOTEST_INVITE_SECRET` | GH | canonical autotest `INVITE_SECRET` for the anon-handshake cross-check | **unused**: no workflow reads it, and the anon-handshake smoke was deleted with the relay on 2026-12-21. Safe to delete if it still exists. |
| `DEV_BETA_GATE_PASS` | GH | the dev gate password | `deploy-dev` sets it on the site; live-smoke-alert (disabled) logs in with it. |
| `PREVIEW_BETA_GATE_PASS` | GH | the PR-preview gate password | `deploy-preview` sets it on the autotest project's Preview scope. |
| `CHAOS_RACKSPACE_URL` | GH | invite-link URL for chaos bot | chaos-24-7. |
| `LIVE_SMOKE_WEB_URL` / `LIVE_SMOKE_RELAY_URL` / `LIVE_SMOKE_CRIT_MB` | GH Variables (optional) | live-smoke probe targets/threshold | non-secret config. The workflow is disabled; the relay ones point at a retired service. |

### Local-only source keys in `cf.env`

These exist in the operator's local secrets file as the source the sync script
used to read (it was deleted on 2026-12-21); they are **not** stored in the repo:

`INVITE_SECRET_{DEV,AUTOTEST,PROD}`, `CLERK_SECRET_KEY` / `CLERK_SECRET_KEY_LIVE`,
`NEON_{DEV,AUTOTEST,PROD}_URL` (web — Neon **pooled**, HTTP driver),
`NEON_{DEV,AUTOTEST,PROD}_DIRECT_URL` (relay — Neon **direct**/non-pooled, `pg` over TCP),
`NEON_API_KEY` + `NEON_PROJECT_ID` (Neon control-plane API),
`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`, `SENTRY_AUTH_TOKEN`.

> ⚠ **`FLY_PG_{DEV,AUTOTEST,PROD}_URL` is DEAD — do not use it.** It predates
> Neon and still holds a `postgres://…@patchtogether-pg*.flycast:5432` DSN whose
> host was decommissioned with the Fly Managed Postgres stack (`db/README.md`).
> `scripts/sync-secrets.sh` read it for the relay's `DATABASE_URL` until
> 2026-08-11 — pushing it would have pointed the relay at a dead host and
> silently stopped Yjs snapshot persistence. The script was deleted with the
> relay on 2026-12-21, so nothing in the repo reads these keys. Delete the
> `FLY_PG_*` keys from `cf.env` once you have confirmed nothing else reads them.
> There is only ONE database — see `runbooks/architecture.md`.

## Inspect what's set (names only — values are redacted by the providers)

```sh
flox activate -- wrangler pages secret list --project-name=patchtogether-live
flox activate -- wrangler pages secret list --project-name=patchtogether-live-dev
flox activate -- wrangler pages secret list --project-name=patchtogether-live-autotest
flox activate -- gh secret list                          # GitHub Actions secrets (names only)
```

## External accounts / services

| Provider | What it does | Dashboard |
| --- | --- | --- |
| **Cloudflare Pages** | hosts the static web app (3 projects: prod / dev / autotest; PR previews share the autotest project) | <https://dash.cloudflare.com> |
| **Cloudflare Workers** | hosts the rendezvous Worker per tier (`packages/signal`) | <https://dash.cloudflare.com> |
| ~~Fly.io~~ | retired 2026-12-18 (ADR-021); hosted the Hocuspocus relay | <https://fly.io/dashboard> |
| ~~Neon~~ | retired 2026-12-18 (ADR-021); stored saved racks | <https://console.neon.tech> |
| ~~Clerk~~ | retired in v1.5.2; handled sign-in | <https://dashboard.clerk.com> |
| **GitHub Actions** | CI/CD pipeline + repo secrets | repo → Settings → Secrets and variables → Actions |
| **BetterStack** (optional) | uptime/heartbeat monitoring + paging | <https://betterstack.com> (see [observability.md](observability.md)) |
| **AWS ECR Public** | Docker image mirror for CI Postgres (avoids Docker Hub rate limits) | public read, no secret |
| **git-LFS** | tracks `.f32` ART baselines, `.png` VRT screenshots, `.wasm` assets, Blood shareware data, the shareware `DOOM1.WAD` | no separate account; uses GitHub |
| **Apple Developer** | code-signing + notarization for the native shell (not yet wired) | <https://developer.apple.com/account> |

**Apple signing topology** (no values, and nothing to copy into this repo): the
`Developer ID Application` identity lives in the operator's macOS **login
keychain** — list identities with `security find-identity -v -p codesigning`. The
App Store Connect API key used by `notarytool` is a `.p8` file kept **outside
every repo**, under the operator's home (`~/.appstoreconnect/private_keys/`); only
its key id and issuer id are ever passed, as CLI flags or the electron-builder
`APPLE_API_KEY*` environment triple, at build time on that machine. There is no
Apple credential in GitHub Actions, Cloudflare or Fly, and signing releases is
owner-gated.

## Critical lockstep + safety rules

The first three rules below applied while login and the relay existed; they
are kept as history.

- ~~**`INVITE_SECRET` must match web ↔ relay per tier.**~~ Drift = every anon guest
  silently rejected at the WS handshake. Always push via `sync-secrets.sh` and
  verify with `task smoke:anon-handshake` (both deleted with the relay on
  2026-12-21).
- ~~**`CLERK_SECRET_KEY` differs by tier**~~ (test vs live). Wrong-tier key silently
  breaks JWT verification.
- ~~**`DATABASE_URL` is two different strings**~~ (Neon HTTP for web, Postgres TCP for
  relay) — not interchangeable.
- **GitHub Actions secrets are workflow-only** — they never reach app code.
- **`VITE_E2E_HOOKS` and `RACKSPACE_SEED_ENABLED` must never be enabled on prod.**
- **`cf.env` is gitignored and never committed.** Back it up before edits.
- **CF / Fly redact secret values** on read-back — keep the source-of-truth local;
  you can't recover an old value from the provider before rotating.

## Public-safety reminder

This repo is public. If you ever need to show a real value in a runbook, **don't**
— use a placeholder (`<CLOUDFLARE_API_TOKEN>`, `<beta-user>`, `<owner-email>`) and
point to the dashboard. The PR that adds these runbooks was self-scrubbed for
leaked credentials (see the PR description).
