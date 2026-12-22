# Deployment

Two parts per tier, deployed together by the same job:

- **Rendezvous Worker** (`packages/signal`) → Cloudflare Workers
  (`.github/scripts/deploy-signal.sh <tier>`), deployed first
- **Web** → Cloudflare Pages (`wrangler pages deploy`)

The Fly relay was retired 2026-12-18 (ADR-021); its section below is a record.

Deploys are normally automatic via `.github/workflows/deploy.yml`.
`.github/workflows/daily-prod-deploy.yml` is still in the repo but is
**disabled in GitHub** (`gh workflow list --all` shows it as
`disabled_manually`; its last run was on 2026-11-09), so it ships nothing. This
doc covers the triggers and the **exact by-hand commands** for a manual takeover.

## Tier map

| Tier | Web project | Web domain | Rendezvous Worker (`packages/signal`, wrangler env) |
| --- | --- | --- | --- |
| **prod** | `patchtogether-live` | `patchtogether.live` | `patchtogether-signal` (`prod`) |
| **dev** | `patchtogether-live-dev` | `dev.patchtogether.live` | `patchtogether-signal-dev` (`dev`) |
| **autotest** | `patchtogether-live-autotest` | `autotest.patchtogether.live` | `patchtogether-signal-autotest` (`autotest`) |
| **PR preview** | `patchtogether-live-autotest` (branch `pr-<N>`) | `pr-<N>.patchtogether-live-autotest.pages.dev` | shares the autotest Worker |

The Fly relay apps that used to sit in this table were retired 2026-12-18 (ADR-021).

## Triggers (automatic)

Every web deploy first deploys that tier's rendezvous Worker, in the same job.

| Event | Result |
| --- | --- |
| **PR opened / synced** | deploy the **autotest** Worker, then the PR preview (autotest project, branch `pr-<N>`) |
| **push to `main`** | deploy **autotest + dev** (Worker, then web, each) |
| **version bump on `main`** (package.json `.version` differs vs `HEAD~1`) | deploy **prod** (as well as autotest + dev) |
| **`workflow_dispatch`** | deploy chosen tier(s) — escape hatch |
| ~~nightly production cron~~ (`daily-prod-deploy.yml`) | **disabled in GitHub**: does nothing today |

A PR that changes `packages/signal` therefore redeploys the **autotest** Worker
that `autotest.patchtogether.live` and every other open preview are using.

Notes:

- **Prod is public; every other tier asks for a password.** Since v1.5.0 the
  beta gate lets the live hostnames through in code (`BETA_GATE_OPEN_HOSTS` in
  `packages/web/src/hooks.server.ts`), and both prod deploy paths end by
  asserting the app answers HTTP 200 with no credentials
  (`scripts/assert-site-open.sh`). Dev, autotest and PR previews are gated by
  their project's `BETA_GATE_PASS` and assert HTTP 401
  (`scripts/assert-beta-gate.sh`). The prod project's own `*.pages.dev`
  addresses are not the live site and stay gated while its secret is set.
- **Routine merges deploy autotest+dev. Only a version bump ships prod on its
  own.** To release, merge a PR that changes `version` in the root
  `package.json`.
- **The version-bump prod deploy does not wait for CI on `main`.** It starts as
  soon as the commit lands, alongside that commit's own CI run. What keeps a red
  build out is the repository rule that a PR's required checks must pass before
  it can merge.
- **`workflow_dispatch` requires that exact commit's CI to be green** (the
  `verify-ci` job, `scripts/verify-deploy-sha.mjs`). It looks up the CI run for
  the commit being deployed, not the newest run on the branch.
- **The Worker is deployed before the pages that use it**, and the job stops if
  that deploy fails (most likely cause: `CLOUDFLARE_API_TOKEN` without Workers
  Scripts: Edit). `scripts/deploy-signal-order.test.ts` holds this in place.
- **A Worker deploy does not disturb racks in progress**: peers are connected to
  each other, not through the Worker. People mid-handshake may need to retry.

Dispatch a deploy via the CLI:

```sh
flox activate -- gh workflow run deploy.yml --ref <branch> -f target=autotest    # or dev / prod / autotest+dev
```

## By-hand deploy — WEB (Cloudflare Pages)

Requires `wrangler` authenticated (`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`
in env; the token needs Pages: Edit **and** Workers Scripts: Edit). Deploy the
tier's rendezvous Worker first and build with the URL it reports — it's baked
into the bundle (see [build.md](build.md)).

```sh
cd packages/web
flox activate -- npm install
# 1. Deploy the tier's rendezvous Worker; it prints the wss:// URL to bake in.
#    (prod | dev | autotest — PR previews use autotest)
SIGNAL_URL="$(flox activate -- bash ../../.github/scripts/deploy-signal.sh <tier>)"
# 2. Build with it (and VITE_E2E_HOOKS=1 for non-prod):
flox activate -- VITE_SIGNAL_URL="$SIGNAL_URL" VITE_E2E_HOOKS=<0|1> npm run build

# Deploy (the build output dir is .svelte-kit/cloudflare):
flox activate -- wrangler pages deploy .svelte-kit/cloudflare --project-name=patchtogether-live          --branch=main   # prod
flox activate -- wrangler pages deploy .svelte-kit/cloudflare --project-name=patchtogether-live-dev      --branch=dev    # dev
flox activate -- wrangler pages deploy .svelte-kit/cloudflare --project-name=patchtogether-live-autotest --branch=main   # autotest
flox activate -- wrangler pages deploy .svelte-kit/cloudflare --project-name=patchtogether-live-autotest --branch=pr-<N> # PR preview
```

> The `--project-name` overrides the placeholder `name` in `wrangler.toml`. Each
> deploy re-bundles `_worker.js` with esbuild, so it needs both the
> `.svelte-kit/` output **and** `node_modules` present.

## By-hand deploy — RELAY (Fly) — RETIRED

> The relay was retired 2026-12-18 (ADR-021) and its Fly apps shut down. This
> section is kept as a record of the vestigial setup; do not run it.

Requires `flyctl` authenticated (`FLY_API_TOKEN`). Run from the **workspace root**:

```sh
flox activate -- flyctl deploy --config fly.prod.toml     --remote-only   # prod
flox activate -- flyctl deploy --config fly.dev.toml      --remote-only   # dev
flox activate -- flyctl deploy --config fly.autotest.toml --remote-only   # autotest
```

### ALWAYS verify the single-machine invariant after a relay deploy

The relay holds the **live Yjs doc + connection-slot tracker in process memory**.
Two machines for one app = split-brain: users in the same rackspace land on
different machines and never sync. After every deploy:

```sh
flox activate -- flyctl machines list -a patchtogether-server          # must show exactly 1
flox activate -- flyctl machines list -a patchtogether-server-dev      # must show exactly 1
flox activate -- flyctl machines list -a patchtogether-server-autotest # exactly 1 (may be stopped)
```

If any app has more than one machine, destroy the extras immediately:

```sh
flox activate -- flyctl machines destroy <machine-id> --app patchtogether-server-<tier>
```

Config per tier (from `fly.<tier>.toml`):

| Tier | `auto_stop_machines` | `min_machines_running` | memory |
| --- | --- | --- | --- |
| prod | off | 1 (stays warm) | 256 MB |
| dev | off | 1 (stays warm, dogfooding) | 1024 MB |
| autotest | stop (scales to zero) | 0 (cold-start ok) | 256 MB |

See [integrations/fly.md](integrations/fly.md) for full relay details.

## Post-deploy validation

```sh
# Web health (no auth on /api/health):
curl https://dev.patchtogether.live/api/health

# `deps.signal.ok` in that response is the rendezvous Worker's reachability.
```

The `deploy.yml` `smoke-live` job runs the `@smoke`-tagged e2e against autotest
right after deploy, including a real two-tab share over WebRTC through the
deployed Worker. See [observability.md](observability.md).

## Secrets lockstep (retired)

This step used to come before every deploy: `INVITE_SECRET`, `CLERK_SECRET_KEY`
and `DATABASE_URL` had to match between the web tier and the Fly relay, or guest
invites and sign-in broke. Login and the relay are gone (v1.5.2, ADR-021), so
there is no second tier to keep in step and a deploy no longer needs it.
`task sync-secrets` (`scripts/sync-secrets.sh`) still exists and still targets
the retired Fly apps and the Clerk key; it is not part of a deploy. See
[secrets-and-accounts.md](secrets-and-accounts.md).

## Rollback

There is no one-button rollback wired in the repo; rollback means redeploying a
known-good version.

- **Web (CF Pages):** the Cloudflare Pages dashboard keeps a deployment history
  per project; you can "Rollback to this deployment" from the dashboard, or
  re-run the by-hand deploy from a known-good commit/branch. *Verify the exact
  rollback affordance in the Cloudflare Pages dashboard.*
- **Rendezvous Worker:** redeploy it from the known-good commit with
  `.github/scripts/deploy-signal.sh <tier>`.
- **Prod gating:** only a version bump (or a manual dispatch) ships prod. A bad
  prod deploy is rolled back by deploying a known good build.

## Long-lived video branch

`feat/video-domain` has its own workflow (`deploy-video-branch.yml`) that deploys
to the **dev tier only** on push, giving a stable URL without touching prod. It
is disabled in GitHub too.
