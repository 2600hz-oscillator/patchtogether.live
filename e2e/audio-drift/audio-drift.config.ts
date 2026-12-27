// Standalone Playwright config for the audio-drift research harness.
// Runs all scenarios serially (one at a time) to avoid CPU contention biasing
// the AudioContext scheduling — multiple AudioContexts on a single browser
// machine starve each other under load and produce false drift signals.

import { defineConfig, devices } from '@playwright/test';
// #1597: default to this WORKTREE'S OWN derived port (E2E_PORT/E2E_BASE_URL
// win) — never the shared 5173/4173 that reuseExistingServer adopted blindly.
import { localBaseUrl } from '../worktree-port';

const USE_PREVIEW = process.env.E2E_USE_PREVIEW === '1';
const { baseUrl: BASE_URL, port: APP_PORT } = localBaseUrl(USE_PREVIEW ? 'preview' : 'dev');
const IS_LOCAL_TARGET =
  (BASE_URL.startsWith('http://localhost') || BASE_URL.startsWith('http://127.0.0.1')) &&
  APP_PORT !== null;

export default defineConfig({
  testDir: '.',
  testMatch: /audio-drift\.spec\.ts$/,
  // Single worker, full file: each scenario opens 2 browser contexts and
  // captures real audio; running concurrently distorts the metric.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // Each scenario does N runs of (warmup + RECORD_SECONDS + sync wait), default
  // 3 × ~10s = ~30s. Bump to 3 minutes so a 5-run × 10s recording also fits.
  timeout: 180_000,
  reporter: [['list']],
  outputDir: '../test-results-audio-drift',

  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    httpCredentials: process.env.BETA_GATE_PASS
      ? {
          username: process.env.BETA_GATE_USER || 'alpha',
          password: process.env.BETA_GATE_PASS,
        }
      : undefined,
  },

  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          args: ['--autoplay-policy=no-user-gesture-required'],
        },
      },
    },
  ],

  // For local-target runs, boot the SvelteKit app + the rendezvous Worker
  // (packages/signal) just like the main playwright.config.ts does. The
  // audio-drift harness needs both to do its multi-context Yjs sync: the two
  // contexts find each other through the Worker and then sync over WebRTC.
  // (This used to boot the Hocuspocus relay on :1235; the relay was retired
  // 2026-12-18 and its package deleted.)
  //
  // DATABASE_URL: passed to the web dev server only. We default to the
  // Flox-provided local Postgres on port 54320. Override via env to point at
  // a different DB.
  webServer: IS_LOCAL_TARGET
    ? [
        {
          // Boot on EXACTLY the port `url:` waits on (see vrt.config.ts, #1597).
          command: USE_PREVIEW
            ? `npm run preview -w packages/web -- --port ${APP_PORT} --strictPort`
            : `npm run dev -w packages/web -- --port ${APP_PORT} --strictPort`,
          // Config file is at e2e/audio-drift/audio-drift.config.ts, so '../..'
          // resolves to the workspace root where npm workspaces are anchored.
          cwd: '../..',
          url: BASE_URL,
          // Reuse if up: avoids needless restart between local runs. The
          // task wrapper passes DATABASE_URL down to the started servers
          // (see Taskfile.yml). If a previously-started server is missing
          // DATABASE_URL, kill it manually and re-run.
          reuseExistingServer: !process.env.CI,
          stdout: 'pipe',
          stderr: 'pipe',
          timeout: 120_000,
          env: {
            DATABASE_URL:
              process.env.DATABASE_URL ??
              'postgresql://postgres:dev@localhost:54320/patchtogether_dev',
          },
        },
        {
          // ws://localhost:1236 — the web app's default VITE_SIGNAL_URL.
          command: 'npm run dev -w packages/signal',
          // Config file is at e2e/audio-drift/audio-drift.config.ts, so '../..'
          // resolves to the workspace root where npm workspaces are anchored.
          cwd: '../..',
          url: 'http://127.0.0.1:1236/health',
          reuseExistingServer: !process.env.CI,
          stdout: 'pipe',
          stderr: 'pipe',
          timeout: 120_000,
        },
      ]
    : undefined,
});
