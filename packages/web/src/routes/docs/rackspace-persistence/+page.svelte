<script lang="ts">
  // Static doc page — explains where a rack lives (the tab, the browser's
  // IndexedDB copy, the other browsers in a shared rack) and the .imp.json
  // export/import format. No data dependencies; everything ships
  // at build time via the docs subtree's prerender + ssr config.
</script>

<svelte:head>
  <title>persistence · patchtogether.live · docs</title>
  <meta
    name="description"
    content="How rackspaces, patches, and assets persist across reloads, disconnects, and exports."
  />
</svelte:head>

<section class="hero">
  <h1>rackspace persistence</h1>
  <div class="sub">
    Where your patch lives, when it gets written, and how to take it with you.
  </div>
</section>

<h2>tl;dr</h2>
<p>
  You don't need to save by hand. Your browser keeps a copy of the rack in its
  own storage (IndexedDB) and writes every change there as you make it. Reload
  the page, close the tab, come back tomorrow — the rack is as you left it, as
  long as you use the same browser and don't clear its site data.
</p>
<p>
  No server keeps a copy. In a shared rack, every person's browser holds the
  rack and its own IndexedDB copy, and changes travel browser to browser. If
  everyone leaves, the share link works again when someone who has a copy
  opens it.
</p>
<p>
  If you leave before your last changes are written, your browser sets them
  aside and puts them back when you return. In a shared rack they go back once
  the rack has arrived, and the others get them too. If someone has changed the
  same control since, their value stays. Changes set aside for a shared rack
  you don't open for 30 days are dropped.
</p>
<p>
  To take a rack <em>with you</em>, use <strong>File → Save performance</strong>.
  It writes a single portable
  <code>.ptperf.zip</code> that carries the WHOLE show — the patch graph +
  positions, INLINE assets (PICTUREBOX images, TOYBOX layer images/shaders/OBJs,
  SAMSLOOP samples), the actual VIDEOBOX video bytes, CV routes, control-surface
  bindings, and MIDI/gamepad maps. Use it for: snapshot-before-an-experiment,
  send-this-rack-to-a-friend, version-control the patch alongside your code, or
  move a rack between machines. <strong>File → Load performance</strong> reads one of
  those files back into a fresh rack — no re-pick of assets needed, on any
  machine.
</p>
<p>
  (Before December 2026, racks were also saved on a server for signed-in
  users. Login, the collaboration server and its database were retired; see
  ADR-021.)
</p>

<h2>the three tiers</h2>
<pre><code>  The tab you have open
    +- Y.Doc (graph/store.ts, syncedStore-wrapped)
         +- ydoc.getMap('nodes')   &lt;- node.id -&gt; ModuleNode (incl. node.data)
         +- ydoc.getMap('edges')   &lt;- edge.id -&gt; Edge
         +- ydoc.getMap('layouts') &lt;- per-user position overrides
  ----------------------------------------------------------
  Your browser's IndexedDB copy (lib/multiplayer/local-replica.ts)
    +- every change is written here as it happens
    +- a reload reads it back in milliseconds
  ----------------------------------------------------------
  The other browsers in a shared rack (/r/&lt;room&gt;#&lt;key&gt;)
    +- each holds the same Y.Doc and its own IndexedDB copy
    +- changes travel browser to browser over WebRTC
         (lib/multiplayer/rtc-provider.ts)
    +- the rendezvous Worker (packages/signal) introduces the
       browsers and hands out seats; it never sees the rack</code></pre>

<h2>what's persisted</h2>
<p>
  Anything stored under <code>node.data</code> or <code>node.params</code> rides the
  Y.Doc and is therefore part of the snapshot. That includes:
</p>
<ul>
  <li>Patch graph: nodes, edges, knob positions.</li>
  <li>Per-user node positions (multiplayer doesn't make you fight over layout).</li>
  <li>Sequencer step data (notes, midi, chord mode).</li>
  <li>SCORE pages, ties, dynamics.</li>
  <li>DRUMSEQZ track grids + per-track Euclidean settings.</li>
  <li>POLYSEQZ chord steps (root, quality, inversion, voicing, humanize).</li>
  <li>Sequencer / DRUMSEQZ / SCORE / POLYSEQZ quicksave slots
    (4 per module, accessible via the transport card).</li>
  <li>PICTUREBOX images — uploaded files are downscaled to 640x480 JPEG and
    base64-stored in <code>node.data.imageBytes</code>, so the image is part of
    the rack and shows up for everyone.</li>
  <li>DX7 user banks — uploaded <code>.syx</code> cartridges are parsed into
    <code>node.data.userPatches</code>; the selected preset name is in
    <code>node.data.preset</code>.</li>
</ul>
<p>
  Things that are intentionally <em>not</em> persisted in the rack:
</p>
<ul>
  <li>The webcam feed from a CAMERA module — local-only by design; only its presence
    is broadcast as awareness.</li>
  <li>Skin preference — per-browser localStorage (so you can pick a different skin on
    each device).</li>
</ul>

<h2>the .imp.json envelope</h2>
<p>
  The portable <code>.ptperf.zip</code> wraps a single JSON patch envelope,
  format <code>envelopeVersion: 2</code> — the lean format (the same envelope the
  auto-sync path and the dev tooling round-trip):
</p>
<pre><code>{`{
  "envelopeVersion": 2,
  "savedAt":         "2026-05-09T12:34:56.000Z",
  "update":          "<base64 of Y.encodeStateAsUpdate(ydoc)>"
}`}</code></pre>
<p>
  The <code>update</code> field is the actual source of truth — the whole rack's
  Yjs document, the same state your browser keeps in IndexedDB. Loading an
  envelope decodes that update into a fresh Y.Doc and atomically swaps the live
  rack contents for the loaded ones. A patch stores only TOPOLOGY (which modules,
  where, how wired) plus authored/sequenced values — never a moment-in-time live
  sample. The format is <em>nimble write, tolerant read</em>: a new save stamps
  <code>envelopeVersion 2</code>, and the loader still ACCEPTS an older
  <code>v1</code> envelope (the legacy per-module <code>moduleSchemas</code>
  migration map, if present, is simply ignored).
</p>

<h2>limits</h2>
<p>
  A maxed-out rack (8 PICTUREBOX with images, 32 DX7 SYX user banks, ~50 modules,
  4 active users with their own layouts) is roughly 1.5 MB. Loaded video files and
  recorded audio takes are not part of the rack's document; Save performance packs
  them into the <code>.zip</code> so another machine gets them too.
</p>

<h2>see also</h2>
<ul>
  <li><a href="/docs/deploy">Deploy</a> — where the site runs, and the rendezvous Worker.</li>
  <li><a href="/docs/modules">Module catalog</a> — every module's I/O + which fields
    live under <code>node.data</code>.</li>
</ul>
