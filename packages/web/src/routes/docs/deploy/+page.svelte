<script lang="ts">
  // Live-build stamp — baked at build/prerender time (see $lib/build-info).
  // Shows which build actually serves this page (version · SHA · deploy time),
  // so "is prod current?" is answerable at a glance. Local builds render the
  // "local dev build" fallback.
  import { formatBuildInfo } from '$lib/build-info';
</script>

<svelte:head>
  <title>deploy · patchtogether.live</title>
  <meta name="description" content="The three deploy tiers, and what ships to each one when." />
</svelte:head>

<section class="hero">
  <h1>deploy + ops</h1>
  <div class="sub">3 tiers · Cloudflare Pages · a rendezvous Worker per tier</div>
  <div class="sub build-stamp"><span class="tag">live build</span>{formatBuildInfo()}</div>
</section>

<style>
  .build-stamp {
    margin-top: 0.5rem;
  }
  .build-stamp .tag {
    margin-right: 0.5rem;
  }
</style>

<h2>Tier topology</h2>
<table>
  <thead>
    <tr>
      <th>tier</th>
      <th>web URL</th>
      <th>CF Pages project</th>
      <th>beta gate</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>prod</td>
      <td><code>patchtogether.live</code></td>
      <td><code>patchtogether-live</code></td>
      <td>off</td>
    </tr>
    <tr>
      <td>autotest</td>
      <td><code>autotest.patchtogether.live</code></td>
      <td><code>patchtogether-live-autotest</code></td>
      <td>on</td>
    </tr>
    <tr>
      <td>dev</td>
      <td><code>dev.patchtogether.live</code></td>
      <td><code>patchtogether-live-dev</code></td>
      <td>on</td>
    </tr>
  </tbody>
</table>
<p>
  Each tier also has its own rendezvous Worker (see below). PR previews use the autotest project
  and the autotest Worker.
</p>

<h2>What deploys when</h2>
<ul>
  <li>
    <strong>PR open / push</strong> → preview at
    <code>pr-N.patchtogether-live-autotest.pages.dev</code>.
  </li>
  <li>
    <strong>merge to main</strong> → autotest + dev, in parallel. Both stay in sync.
  </li>
  <li>
    <strong>version bump on main</strong> → prod deploy. The workflow compares
    <code>package.json:.version</code> with <code>HEAD~1</code>. The prod deploy starts as soon as
    the commit lands and does not wait for that commit's CI run on main; a PR has to pass its
    required checks before it can merge, and that is the gate.
  </li>
  <li>
    <strong>workflow_dispatch</strong> → manual deploy to a chosen tier, prod included. It needs
    the CI run for that exact commit to be green.
  </li>
</ul>
<p>
  There is no nightly prod deploy. <code>daily-prod-deploy.yml</code> is still in the repo, but it
  is turned off in GitHub, so it ships nothing.
</p>

<h2>Rendezvous Worker</h2>
<p>
  Every web deploy first deploys its tier's rendezvous Worker (<code>packages/signal</code>), then
  builds the pages with that Worker's address baked in (<code>VITE_SIGNAL_URL</code>). The Worker
  introduces the browsers in a shared rack to each other and hands out the seats. It never sees
  the rack itself: once two browsers are connected, they talk directly over WebRTC.
</p>

<h2>Beta gate</h2>
<p>
  Basic-auth wrapper enforced in <code>hooks.server.ts</code>. It is off on
  <code>patchtogether.live</code> and <code>www.patchtogether.live</code>, and on in autotest, dev
  and PR previews. Three things are public on every tier: the landing page (<code>/</code>),
  <code>/api/health</code> (for uptime checks) and these docs (<code>/docs/*</code>).
  The sites behind the gate need a login; ask the owner for it. Each deploy sets
  the password from a GitHub secret, so the secret is the one place to change it. Playwright
  gets past the gate by sending the credentials with <code>use.httpCredentials</code>.
</p>

<h2>What was retired</h2>
<p>
  Login (Clerk), the Hocuspocus relay on Fly.io and the Neon Postgres database were retired in
  December 2026 (ADR-021; the last of the login pages went in v1.5.2). Nobody signs in, and no
  server keeps a copy of a rack. The login pages and the relay's code have been deleted. Some of the
  database code is still in the repo, but the live site does not save racks with it.
</p>

<h2>Local dev shortcut</h2>
<pre><code>flox activate -- task setup      # install + Playwright Chromium
flox activate -- task dev        # SvelteKit + DSP one-shot build
flox activate -- task signal:dev # rendezvous Worker on ws://localhost:1236 (to share a rack locally)</code></pre>
