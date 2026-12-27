# Local Development

This repo uses **Flox** to provide a reproducible toolchain and **go-task**
(`Taskfile.yml`) to orchestrate everything. Every command runs inside the Flox
environment: `flox activate -- <cmd>`.

## Toolchain (provided by Flox)

`.flox/env/manifest.toml` pins the toolchain, including (verify exact versions in
the manifest):

- Node 22.x
- Faust (DSP compiler) — used by the DSP build
- esbuild, go-task, git-lfs, emscripten (for the WASM emulator builds)

> **Why Flox:** running git/npm/task outside Flox can make git-LFS operations
> hang and may use a wrong Node version. Always wrap in `flox activate --`.

## One-time setup

```sh
flox activate -- task setup              # npm install (workspaces) + Playwright Chromium
flox activate -- task setup:standalone   # offline prep: npm warmup + dsp:build + DOOM WAD fetch
```

Optional ROM-backed modules (user supplies their own ROM; gitignored):

```sh
```

## Running locally

```sh
flox activate -- task dev          # SvelteKit dev server on :5173 (builds DSP once up front)
flox activate -- task dev:full     # dev server + Faust DSP file-watcher in parallel
flox activate -- task signal:dev   # WebRTC rendezvous service on :1236 (needed to share a rack)
```

To share a rack locally you need both `task dev` and `task signal:dev` running,
then File → Share rack… and open the link in a second browser profile. The
rendezvous service listens on **1236** (1234 is reserved on this machine for a
DAW; 1235 was the retired relay).

### Single-test dev loop (fast)

A long-lived server lets you iterate e2e/VRT specs without rebooting per run:

```sh
flox activate -- task e2e:serve                 # boot dev server (:5173) + leave it up
flox activate -- task e2e:one  -- tests/foo.spec.ts   # one spec against the warm server
flox activate -- task vrt:one  -- adsr          # one VRT card by grep
flox activate -- task e2e:status                # is the server up?
flox activate -- task e2e:stop                  # tear down (don't leak dev servers)

# Target the production preview build instead of dev:
flox activate -- E2E_PREVIEW=1 task e2e:serve   # vite preview on :4173
```

`dev-server.sh` (`scripts/dev-server.sh`) tracks a PID file + port lockfile and
does belt-and-suspenders cleanup to avoid orphan servers. `e2e:stop` also stops a
`workerd` left behind by a site build of this checkout, and names anything else of
this checkout that is still listening. Builds run through
`scripts/leaves-nothing-running.mjs`, which fails a build that leaves a process
running.

## The DSP / Faust artifact story

The audio modules are written in **Faust** (`packages/dsp/src/*.dsp`) plus
TypeScript AudioWorklet glue (`packages/dsp/src/*.ts`). The build produces a
`packages/dsp/dist/` bundle that the web app consumes.

```sh
flox activate -- task dsp:build    # compile Faust + TS worklets → packages/dsp/dist/
```

What happens (`packages/dsp/scripts/build.mjs` + `build-worklet.mjs`):

1. **Per `.dsp` file:** the `faust2wasm` CLI emits `.wasm` + `.json` metadata +
   a `.sha` content hash.
2. **Per `.ts` worklet:** esbuild bundles to `.js` + sourcemap + `.sha`.
3. **`build-worklet.mjs`** pre-bundles the AudioWorklet processors in Node so
   Vite's downstream minifier never touches them. (Faust stitches processor
   classes at runtime via `.toString()`; minifier renaming breaks that, so the
   worklet bundles are pre-baked and excluded from downstream minification.)

### Rebuild guard

`scripts/dsp-src-hash.sh` fingerprints all DSP sources + toolchain versions and
writes `packages/dsp/dist/.dsp-srchash`. If nothing changed, `task dsp:build`
no-ops. To force a clean rebuild:

```sh
rm -rf packages/dsp/dist                 # nuke the dist (forces full recompile)
flox activate -- task dsp:build
```

> Run a clean `rm -rf packages/dsp/dist && task dsp:build` when you specifically
> want to catch a stale-artifact / SHA mismatch (the kind of failure that only
> shows up on a fresh CI checkout). Do NOT use `dsp:fetch-dist` for that — it
> copies a prebuilt dist instead of compiling this worktree's sources.

### Faust-less worktrees

Agent worktrees often lack a Faust install. `task dsp:ensure` handles this:

```sh
flox activate -- task dsp:ensure       # reuse current dist if up to date;
                                       # else compile with Faust if available;
                                       # else copy a prebuilt dist from the primary checkout
flox activate -- task dsp:fetch-dist   # explicitly copy prebuilt dist (local dev only)
```

The `*:one` audio targets depend on `dsp:ensure`, so single-test runs work even
before Faust is set up. **CI is unaffected** — it always compiles via the
dedicated `dsp-build` job.

## WASM emulator modules

The DOOM module is Emscripten-compiled C → static assets. It requires
`emcc` on `PATH` (provided by Flox's emscripten, or your own emsdk):

```sh
flox activate -- bash packages/web/native/build-doom-wasm.sh    # → static/doom/doom.{js,wasm}
```

DOOM loads `DOOM1.WAD` (shareware) from `/doom/DOOM1.WAD` at runtime. It is
**committed via Git LFS** (ADR-007); `task setup:standalone` pulls it if your clone
skipped LFS. If the path holds only an LFS pointer stub, DOOM cannot start. See
`packages/web/static/doom/DOWNLOAD_INSTRUCTIONS.md`. ROMs follow
the user-supplied + gitignored pattern (never committed).

## Local Postgres (optional)

Most local work doesn't need a DB — shared racks sync browser to browser, and
web falls back to a localhost dev DB when `DATABASE_URL` is unset. To stand up a
local Postgres on the non-standard port **54320** (avoids 5432 collisions), see
[integrations/neon-postgres.md](integrations/neon-postgres.md) ("Local dev").

## Common Taskfile targets

| Target | Purpose |
| --- | --- |
| `task setup` | npm install + Playwright |
| `task dev` / `task dev:full` | dev server (+ DSP watcher) |
| `task signal:dev` | WebRTC rendezvous service on :1236 (the real Worker, in wrangler's local runtime) |
| `task dsp:build` / `dsp:ensure` / `dsp:fetch-dist` | DSP bundle |
| `task build` / `task build:web` | production build (see [build.md](build.md)) |
| `task typecheck` | svelte-check across all workspaces |
| `task test` / `art` / `e2e` / `vrt` / `vrt:strict` | test layers (see [testing.md](testing.md)) |
| `task clean` | remove build artifacts (`dist/`, `.svelte-kit/`, `build/`) |
| `task clean:deep` | nuke `node_modules` + `package-lock.json` |

## Worktree hygiene

Hard cap of **10** git worktrees (abandoned agent checkouts accumulate fast).
Before creating one, run `flox activate -- task worktree:guard` — it prunes
abandoned worktrees and exits non-zero (listing what needs a human) if still over
the cap. See the repo `CLAUDE.md` for the full policy.
