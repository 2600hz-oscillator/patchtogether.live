# Architecture

patchtogether.live is a browser-first collaborative modular synthesizer. The
heavy lifting (audio DSP via Faust/WebAudio worklets, video via WebGL, retro
emulator modules via WASM) all runs **in the user's browser**. The server side is
deliberately thin: a static web bundle and a small rendezvous service that
introduces browsers to each other. There is no login, no database behind any
supported route, and no server that holds a rack (ADR-021, 2026-12-18).

## Shared racks

```
   browser A  ◀══════ WebRTC data channel (Yjs sync + awareness) ══════▶  browser B
       │                                                                    │
       └──── wss ────▶  rendezvous Worker (packages/signal)  ◀──── wss ────┘
                        seats in join order · forwards sealed handshakes
                        holds no rack data
```

- **The link** is `/r/<room>#<key>`, minted in the sharer's browser by
  File → Share rack…. The key is in the URL fragment and never reaches a server.
- **Seats**: the first four people edit; everyone after that watches, queued in
  join order; a freed seat goes to the head of the queue.
- **Transport**: `RtcProvider` (`packages/web/src/lib/multiplayer/`) — one data
  channel per linked pair. Collaborators mesh; observers link to collaborators
  only. View-only is enforced by the receiving collaborator.
- **Persistence**: each browser's IndexedDB replica. A rack exists while
  someone holding a copy is present.
- **No TURN**: two people who cannot connect directly cannot share a rack.
- **Build var**: `VITE_SIGNAL_URL` (baked at build; default `ws://localhost:1236`).
  Each web deploy job deploys its tier's Worker first and bakes the URL it
  reports (`.github/scripts/deploy-signal.sh`).

The rest of this page predates that change. Sections about the relay, Clerk and
Neon describe **retired** systems, kept as history. The relay's code
(`packages/server`) and its Fly configs (`fly.*.toml`) were deleted from the
repo on 2026-12-21, so file paths into them below no longer resolve.

## Components

| Component | Tech | Where it runs |
| --- | --- | --- |
| Web app | SvelteKit + Vite, `@sveltejs/adapter-cloudflare` | Cloudflare Pages (Workers runtime) |
| Rendezvous service | Cloudflare Worker + one Durable Object per room (`packages/signal`) | Cloudflare Workers, one Worker per tier |
| ~~Real-time relay~~ (retired) | Hocuspocus (Yjs CRDT over WebSocket) | was Fly.io; not deployed, code deleted 2026-12-21 |
| ~~Database~~ (retired) | Postgres | was Neon — **one database**; web uses the pooled endpoint over the HTTP driver, relay uses the direct (non-pooled) endpoint over `pg`/TCP |
| ~~Auth~~ (removed in v1.5.2) | Clerk (session JWTs) | was Clerk-hosted; the web app's handler, the `/dashboard`, `/sign-in` and `/sign-up` pages and the user-scoped API routes are deleted |
| DSP | Faust `.dsp` → WASM + TS AudioWorklets | client browser |
| Emulator modules | Emscripten-compiled C (DOOM, …) → WASM | client browser |
| Present shell | Electron kiosk wrapper (`packages/present-shell/`) — loads the hosted web app, no runtime bridge | operator's machine, hand-run at a venue |

> **`packages/present-shell/` is deliberately NOT an npm workspace** — its
> `electron` devDependency postinstalls a ~107 MB platform binary that CI's npm
> cache does not cover, and root install runs in every CI job. Its tests are
> dependency-free `node:test` and DO run in the required unit lane via
> `task test:present-shell`; `scripts/package-workspace-membership.test.ts`
> holds that wiring in place and forbids any *other* package from being outside
> both the workspace graph and CI.

## Data-flow diagram

```
                        ┌──────────────────────────────────────────────┐
                        │                  BROWSER                       │
                        │  SvelteKit SPA  ·  WebAudio worklets (Faust    │
                        │  WASM)  ·  WebGL video  ·  emulator WASM        │
                        │  Yjs doc (local CRDT replica of the rackspace) │
                        └───────┬───────────────────────┬───────────────┘
                                │ HTTPS                  │ WSS (Yjs sync)
                                │ (page + /api/*)        │ token: clerk:<JWT>
                                │                        │   or anon:<16hex>
                                ▼                        ▼
        ┌─────────────────────────────────┐   ┌────────────────────────────────┐
        │   CLOUDFLARE PAGES (web tier)    │   │   FLY.IO  (Hocuspocus relay)    │
        │   SvelteKit on Workers runtime   │   │   ONE machine per tier          │
        │   · hooks.server.ts:             │   │   · onAuthenticate (Clerk/HMAC) │
        │       beta-gate, conditional     │   │   · per-rack slot cap (max 4)   │
        │       Clerk, COOP/COEP headers   │   │   · in-memory live Yjs doc      │
        │   · /api/health, /api/rackspaces │   │   · /health, /metrics           │
        └───────┬─────────────────┬────────┘   └─────────────────┬──────────────┘
                │ verifyToken      │ Neon HTTP                    │ snapshot persist
                │ (local, no       │ (@neondatabase/serverless)   │ (pg over TCP /
                │  network call)   ▼                              │  direct endpoint)
                │          ┌───────────────┐                      │
                │          │     NEON      │◄─────────────────────┘
                │          │   Postgres    │   rack_snapshots (Yjs bytea),
                │          │ (per-tier     │   racks, rack_members, feedback,
                │          │   branches)   │   rack_update_journal
                │          │               │
                │          └───────────────┘
                ▼
        ┌───────────────┐
        │     CLERK     │   session JWT issuance + verification keys
        │ (auth/identity)│  (verified via @clerk/backend, mostly offline)
        └───────────────┘
```

> ### ⚠ There is exactly ONE database
>
> Web and relay reach the **same Neon Postgres**. They differ only in *driver*,
> and therefore in which Neon **endpoint** they use:
>
> | tier | driver | endpoint | source key in `cf.env` |
> |---|---|---|---|
> | web (CF Workers) | `neon()` HTTP (`@neondatabase/serverless`) | **pooled** (`…-pooler.…`) | `NEON_{TIER}_URL` |
> | relay (Fly, Node) | `pg` `Pool` over TCP | **direct** (non-pooled) | `NEON_{TIER}_DIRECT_URL` |
>
> Two endpoints are not two databases. Structural proof: `rack_snapshots.rack_id`
> and `rack_update_journal.rack_id` are FOREIGN KEYS to `racks(id)`
> (`db/schema/001_init.sql`, `004_rack_update_journal.sql`), and a Postgres
> foreign key cannot span databases.
>
> This is called out because the opposite belief — that the relay has its own
> "Fly Postgres" — was written down in several places and **sent a real
> investigation looking for a second database that does not exist**. The Fly
> Managed Postgres stack was decommissioned when Neon landed (`db/README.md`).
> The dead `FLY_PG_{DEV,AUTOTEST,PROD}_URL` keys still linger in `cf.env` holding
> unreachable `*.flycast` DSNs. `scripts/sync-secrets.sh`, which pushed the
> relay's and the web app's secrets, was deleted with the relay on 2026-12-21.

### Key flows

> **Retired 2026-12-18 (ADR-021).** Login, the Fly relay and the Neon database are
> shut down and unsupported. What follows in this section describes how the
> retired system worked; nothing here is deployed. The relay's code was
> deleted on 2026-12-21. The web-side pieces it names (`invites.ts`,
> `lib/server/db.ts`) are still in the tree.

- **Loading a rackspace** (`/r/<id>`): the SvelteKit route loader checks Clerk
  membership *or* an HMAC-verified anonymous invite code, then the browser opens a
  WebSocket to the relay tier baked into the bundle (`VITE_SERVER_WS_URL`).
- **Collaboration**: the relay holds the **canonical live Yjs document in process
  memory** and fans out CRDT updates to all connected clients in that rackspace.
  It debounces snapshots to Postgres (`rack_snapshots`).
- **Auth**: Clerk issues a session JWT. Both web (`hooks.server.ts`) and relay
  (`packages/server/src/auth.ts`) verify it locally with `@clerk/backend`
  `verifyToken` — typically no round-trip to Clerk per request.
- **Anonymous invites**: a deterministic `HMAC-SHA256(INVITE_SECRET, rackspaceId)`
  (first 16 hex chars). Minted by web (`src/lib/server/invites.ts`), verified by
  both web and relay. The secret **must be identical** across web and relay tiers
  or every anon guest is silently rejected.

## Why these constraints exist

- **Single-machine relay (critical):** the live Yjs doc and the connection-slot
  tracker live in process memory. Two machines = two divergent copies of the same
  rackspace = users never see each other ("split-brain"). Each tier's Fly config
  enforces exactly one warm machine. See [integrations/fly.md](integrations/fly.md).
- **Neon HTTP-only on Cloudflare Workers:** raw `pg` TCP sockets don't work on the
  Workers runtime, and Neon's WebSocket Pool gets 403'd by the CF egress proxy.
  Only Neon's HTTP `neon` template tag works, so multi-statement operations are
  rewritten as single CTE statements. See
  [integrations/neon-postgres.md](integrations/neon-postgres.md).
- **COOP/COEP isolation:** the audio engine needs `SharedArrayBuffer`, which
  requires `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy:
  require-corp`. Clerk's cross-origin client scripts break COEP, so `ClerkProvider`
  is mounted **only on auth routes**, never on the synth canvas routes.

## Tier domains (summary)

| Tier | Web domain | Rendezvous Worker |
| --- | --- | --- |
| prod | `patchtogether.live` | the prod Worker |
| dev | `dev.patchtogether.live` | the dev Worker |
| autotest | `autotest.patchtogether.live` | the autotest Worker |
| PR preview | `pr-<N>.patchtogether-live-autotest.pages.dev` | shares the autotest Worker |

(Each tier used to have a Fly relay host as well. Those apps are retired.)

Per-tier behavior and triggers: [deployment.md](deployment.md).

## Source-of-truth files

| Concern | File |
| --- | --- |
| Web server hooks (beta gate, headers, access log) | `packages/web/src/hooks.server.ts` |
| Web DB (Neon HTTP) | `packages/web/src/lib/server/db.ts` |
| Anon invite HMAC | `packages/web/src/lib/server/invites.ts` |
| Rendezvous Worker | `packages/signal/src/worker.ts`, `packages/signal/src/room.ts` |
| Rendezvous deploy | `.github/scripts/deploy-signal.sh`, `packages/signal/wrangler.toml` |
| Shared-rack transport | `packages/web/src/lib/multiplayer/rtc-provider.ts` |
| CF Pages config | `packages/web/wrangler.toml` |
| DB schema | `db/schema/001_init.sql` … `008_snapshot_authority.sql` (008 adds authoritative snapshot generations, immutable object references, and deferred cleanup; append-only apart from 007, which DROPS `saved_groups` by owner decision; see `db/schema/`) |
