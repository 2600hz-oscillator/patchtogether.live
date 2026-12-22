# patchtogether.live — Operational Runbooks

Operator-facing documentation for running, building, testing, deploying, and
maintaining **patchtogether.live** — a browser-based collaborative modular synth
(30+ audio modules + 15+ video modules) with real-time multi-user sync.

> **Public-safety note:** This folder lives in a public repo. It contains **no
> secret values, no credentials, no account IDs, no connection strings, no
> usernames/emails**. Every secret is referred to by name only, with placeholders
> like `<CLOUDFLARE_API_TOKEN>`. Where a real value is needed, look it up in the
> relevant provider dashboard or the operator's local secrets file (see
> [secrets-and-accounts.md](secrets-and-accounts.md)).

---

## EMERGENCY TAKEOVER QUICKSTART

If you are taking over operations cold, here are the five things to know.

### 1. Where the app runs (tier map)

| Tier | Web (Cloudflare Pages) | Rendezvous Worker (`packages/signal`) |
| --- | --- | --- |
| **prod** | `patchtogether.live` (project `patchtogether-live`) | the prod Worker |
| **dev** | `dev.patchtogether.live` (project `patchtogether-live-dev`) | the dev Worker |
| **autotest** | `autotest.patchtogether.live` (project `patchtogether-live-autotest`) | the autotest Worker |
| **PR preview** | `pr-<N>.patchtogether-live-autotest.pages.dev` | shares the autotest Worker |

The browser does **all** the audio/video DSP locally (WebAudio + WASM). The
server side is thin: static SvelteKit on Cloudflare + a small rendezvous Worker
that introduces browsers to each other; shared racks then sync browser to
browser over WebRTC. The Fly relay and the Neon database were retired on
2026-12-18 (ADR-021), and the relay's code was deleted on 2026-12-21. See
[architecture.md](architecture.md).

### 2. How to deploy each tier by hand

Deploys are normally automatic (see [deployment.md](deployment.md)), but to do it
manually you need `wrangler` authenticated, plus the per-tier build-time vars.
Every command runs inside Flox: `flox activate -- …`.

```sh
# RENDEZVOUS WORKER first — prints the wss URL the web build must bake:
bash .github/scripts/deploy-signal.sh <prod|dev|autotest>

# WEB (Cloudflare Pages) — from packages/web, after npm install + build with
#   VITE_SIGNAL_URL set to the URL the Worker deploy printed:
wrangler pages deploy .svelte-kit/cloudflare --project-name=patchtogether-live          --branch=main   # prod
wrangler pages deploy .svelte-kit/cloudflare --project-name=patchtogether-live-dev      --branch=dev    # dev
wrangler pages deploy .svelte-kit/cloudflare --project-name=patchtogether-live-autotest --branch=main   # autotest
```

Full step-by-step, including the version-bump-gates-prod rule and rollback, is in
[deployment.md](deployment.md).

### 3. How to check health

```sh
# Web tier (no auth needed on /api/health):
curl https://dev.patchtogether.live/api/health         # version, status, deps.signal
```

`deps.signal` in that response is the web app's probe of its tier's rendezvous
Worker. There is no relay tier any more.

The cron workflow `live-smoke-alert.yml` is **disabled** in GitHub (last run
2026-11-09). Its script still probes the retired relay, so it needs those probes
removed before it is turned back on. See [observability.md](observability.md).

### 4. Who the external providers are

| Provider | Role | Dashboard |
| --- | --- | --- |
| **Cloudflare Pages** | hosts the static web app (4 projects) | <https://dash.cloudflare.com> |
| **Cloudflare Workers** | hosts the rendezvous Worker per tier (`packages/signal`) | <https://dash.cloudflare.com> |
| ~~Fly.io~~ | retired 2026-12-18 (ADR-021); used to host the Hocuspocus relay | <https://fly.io/dashboard> |
| ~~Neon~~ | retired 2026-12-18 (ADR-021); used to store saved racks | <https://console.neon.tech> |
| ~~Clerk~~ | retired in v1.5.2; used to handle sign-in | <https://dashboard.clerk.com> |
| **GitHub Actions** | CI/CD | <https://github.com> repo → Actions |

Details and what we use each for: [secrets-and-accounts.md](secrets-and-accounts.md)
and the per-provider docs under [integrations/](integrations/).

### 5. Where secrets live

There is **no secret value in this repo.** Secrets live in two places:

- **GitHub Actions secrets** (deploy tokens) — repo → Settings → Secrets and variables → Actions.
- **Cloudflare Pages** project Variables + Secrets (per project, production/preview scope).

(Fly.io per-app secrets also exist, but the relay apps are retired.)

The operator's local **source of truth** is `~/.config/patchtogether/cf.env`
(gitignored, never committed). `scripts/sync-secrets.sh`, which pushed the
secrets the relay and the web app had to share to both Fly and Cloudflare, was
deleted with the relay on 2026-12-21. Set a Cloudflare Pages secret with
`wrangler pages secret put` (always `secret_text`). Full inventory:
[secrets-and-accounts.md](secrets-and-accounts.md).

---

## Index

| Doc | What it covers |
| --- | --- |
| [architecture.md](architecture.md) | System overview + data-flow diagram, tier domains |
| [local-development.md](local-development.md) | Flox, Taskfile, running locally, DSP/Faust + WASM artifacts |
| [build.md](build.md) | Full build pipeline: SvelteKit/Vite, adapter-cloudflare, DSP dist, DOOM WASM |
| [testing.md](testing.md) | Unit / E2E / VRT / ART / behavioral / collab layers, running, sharding, flake discipline |
| [ci.md](ci.md) | Every GitHub Actions workflow, required checks, **how to read a failure** |
| [deployment.md](deployment.md) | Tier map + triggers (what ships prod today) + exact by-hand deploy commands, rollback |
| [observability.md](observability.md) | `/health` + `/metrics`, memory alarm, live-smoke-alert, BetterStack pointer |
| [native-shell.md](native-shell.md) | Electron desktop shell + native helpers: install, build, run, harness, Electron pin bumps |
| [secrets-and-accounts.md](secrets-and-accounts.md) | Table of every secret/env var (values redacted) + every external account |
| [integrations/cloudflare.md](integrations/cloudflare.md) | Cloudflare Pages deep dive |
| [integrations/clerk.md](integrations/clerk.md) | Clerk sign-in (retired in v1.5.2; kept as history) |
| [integrations/fly.md](integrations/fly.md) | Fly relay (Hocuspocus), retired 2026-12-18, code deleted 2026-12-21; kept as history |
| [integrations/neon-postgres.md](integrations/neon-postgres.md) | Neon Postgres, retired 2026-12-18; kept as history |

---

## Conventions used in these docs

- **Every command runs through Flox:** prefix with `flox activate -- …`. Running
  git outside Flox can make git-LFS operations hang.
- **`task` = go-task**, configured by `Taskfile.yml` at the repo root.
- Placeholders in angle brackets (`<CLOUDFLARE_API_TOKEN>`) mean "substitute the
  real value from the dashboard / your local secrets file."
- When a detail can't be confirmed from the repo, the doc says "verify in the
  `<provider>` dashboard" rather than guessing.
