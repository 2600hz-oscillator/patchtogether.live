<script lang="ts">
  // The VIRTUAL CRT dock full-view body: the live picture, the SCREEN ON/OFF
  // switch the 2026-08-18 owner ruling requires of every video module, and the
  // display affordances a virtual television needs:
  //
  //   1. fullscreen / full-frame / present-on-second-display + the canvas
  //      context menu that reaches all three;
  //   2. the render LEASE that keeps the node evaluating while a surface
  //      outlives this component's viewport rect;
  //   3. the RESIZE handle writing `data.width` / `data.height`;
  //   4. `data.fullFrame`.
  //
  // Template: `bentbox/BentboxOutputBody.svelte`, one of the modules VIRTUAL
  // CRT replaces. Copying it is the point: a second spelling of
  // `previewCollapsed`, of the lease, or of the menu wiring is how these fork.
  // A 2-D canvas (never a WebGL context), so this body stays out of the attest
  // basis.
  //
  // The LANE tile is untouched: `dockFullViewHeadPlan` renders this slot at the
  // dock only, because a 192 px lane tile cannot carry a module surface.
  import { visualScaleOf } from '$lib/ui/dock/dock-zoom';
  import { patch } from '$lib/graph/store';
  import { mutateNode } from '$lib/graph/mutate';
  import { useEngine } from '$lib/audio/engine-context';
  import type { VideoEngine } from '$lib/video/engine';
  import { VIDEO_RES } from '$lib/video/engine';
  import { drawPreviewDownscaled } from '../preview-downscale';
  import { createFullscreen } from '../use-fullscreen.svelte';
  import { createFullFrame } from '../use-full-frame.svelte';
  import { attachRenderLease } from '../use-render-lease.svelte';
  import { createPresent } from '../use-present.svelte';
  import VideoCanvasContextMenu from '../VideoCanvasContextMenu.svelte';

  interface Props {
    /** The graph node this faceplate is showing — the ONLY prop the slot gets
     *  (`ShellExtensionFullViewBodyProps`). */
    nodeId: string;
  }
  let { nodeId }: Props = $props();

  const engineCtx = useEngine();
  const ENGINE_W = VIDEO_RES.width;
  const ENGINE_H = VIDEO_RES.height;

  let canvasEl: HTMLCanvasElement | null = $state(null);
  let wrapEl: HTMLDivElement | null = $state(null);
  let rootEl: HTMLDivElement | null = $state(null);
  let rafId: number | null = null;

  // ── SCREEN ON/OFF ─────────────────────────────────────────────────────────
  //
  // ⚠ STATE ON THE NODE, NOT IN THE COMPONENT. This component unmounts on dock
  // collapse / LRU eviction — the card-unmount-kills-node-lifetime-state class
  // (#1531 / #1574 / #1583) — and `node.data` is what survives a tab switch
  // (the owner's stated floor), a remount, a reload, and collab sync.
  //
  // The same `previewCollapsed` key every video module uses. Absent ⇒ false ⇒ ON.
  let previewCollapsed = $derived<boolean>(
    (patch.nodes[nodeId]?.data?.previewCollapsed as boolean | undefined) ?? false,
  );
  function togglePreview(): void {
    const next = !previewCollapsed;
    mutateNode(nodeId, (live) => {
      if (!live.data) live.data = {};
      live.data.previewCollapsed = next;
    });
  }

  // ── the display affordances, all four NODE-keyed ─────────────────────────
  const fs = createFullscreen();
  $effect(() => { fs.setTarget(wrapEl); });
  $effect(() => fs.attach());

  // NODE-keyed (node-present-registry), which is why the projector survives
  // this component unmounting when the dock closes: PRESENT is fed from the
  // node's engine output, not from this canvas.
  const present = createPresent({
    nodeId: () => nodeId,
    engine: () => engineCtx.get(),
    fullscreen: fs,
  });

  // `node.data.fullFrame`, synced over Y.Doc rather than component-local, so a
  // wall-of-TVs layout survives reload and is shareable. Here it means "fill
  // the dock body", the meaning `videoOut`'s body documents for the same key.
  let fullFrame = $derived<boolean>(
    (patch.nodes[nodeId]?.data?.fullFrame as boolean | undefined) ?? false,
  );
  const ff = createFullFrame({
    setFullFrame: (on) => {
      mutateNode(nodeId, (live) => {
        if (!live.data) live.data = {};
        live.data.fullFrame = on;
      });
    },
    exitFullscreen: () => void fs.exit(),
  });
  $effect(() => ff.attach(rootEl, () => fullFrame));

  /** The surface is LARGER than its resting size in exactly these modes. */
  let expanded = $derived(fs.isFullscreen || present.isPresenting || fullFrame);

  // Presenting = a surface that outlives this component's viewport rect.
  // Without the hard lease, pull-eval can freeze the node — and the projector
  // with it.
  attachRenderLease({
    engine: () => engineCtx.get(),
    nodeId: () => nodeId,
    presenting: () => expanded,
  });

  // ── the RESIZE handle ────────────────────────────────────────────────────
  //
  // Sizes the PREVIEW inside the dock pane through `data.width` / `data.height`,
  // so a rack reopens at the size its author chose. BENTBOX's floors and
  // resting size, so a patch moved across looks the same.
  const MIN_W = 360;
  const MIN_H = 360;
  const DEF_W = 540;
  const DEF_H = 540;
  let boxW = $derived<number>(
    Math.max(MIN_W, (patch.nodes[nodeId]?.data?.width as number | undefined) ?? DEF_W),
  );
  let resizing = $state(false);
  function onResizeStart(ev: PointerEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    const startX = ev.clientX;
    const startY = ev.clientY;
    // ZOOM. The pointer moves in SCREEN px; the box is sized in LAYOUT px. In a
    // zoomed dock pane those differ by the pane's scale, so the distance is
    // divided by it — otherwise the corner outruns the pointer at 125% and lags
    // it at 75%. Read once, off the handle itself (`visualScaleOf`).
    const zoom = visualScaleOf(ev.currentTarget as HTMLElement | null);
    const w0 = boxW;
    const h0 = Math.max(MIN_H, (patch.nodes[nodeId]?.data?.height as number | undefined) ?? DEF_H);
    resizing = true;
    const ac = new AbortController();
    const move = (e: PointerEvent) => {
      const w = Math.max(MIN_W, Math.round(w0 + (e.clientX - startX) / zoom.x));
      const h = Math.max(MIN_H, Math.round(h0 + (e.clientY - startY) / zoom.y));
      // guard:allow-raw-write — fires per pointermove during a drag; a tracked
      // write per frame would storm the doc and flood the undo stack.
      const target = patch.nodes[nodeId];
      if (target) {
        if (!target.data) target.data = {};
        target.data.width = w;
        target.data.height = h;
      }
    };
    const end = () => { resizing = false; ac.abort(); };
    window.addEventListener('pointermove', move, { signal: ac.signal });
    window.addEventListener('pointerup', end, { signal: ac.signal });
    window.addEventListener('pointercancel', end, { signal: ac.signal });
  }

  // ── the display menu ─────────────────────────────────────────────────────
  let ctxOpen = $state(false);
  let ctxX = $state(0);
  let ctxY = $state(0);
  function onPictureContextMenu(e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation();
    ctxX = e.clientX;
    ctxY = e.clientY;
    ctxOpen = true;
  }

  // ⚠ SCREEN OFF STOPS THE COPY AND KEEPS THE WATCH MARK (#1937 / #2015).
  // `blitOutputForPreview` IS the engine's "someone is watching" signal — it
  // calls `markWatched` itself (`video/engine.ts:1679`) — and a node is a pull
  // root only while that mark is younger than `WATCH_TTL_MS = 1500`. A collapsed
  // state that merely stopped blitting would stop renewing the mark, and the
  // toggle would become a PRODUCER KILL SWITCH wherever nothing downstream is
  // watching. That is the #1720/#1721 class the ruling names when it says the
  // module KEEPS RENDERING, and it is the live defect #2015 reports against
  // `spirographs`.
  //
  // ⚠ ON THIS MODULE THE COST IS A DROPPED FRAME HISTORY, NOT JUST A STALE
  // FRAME. The receiver's lock, the tape's dropouts and the phosphor's glow are
  // each carried from the previous frame, so dropping out of the pull set does
  // not pause a picture that resumes: it empties the history it was built from.
  function draw() {
    rafId = null;
    const e = engineCtx.get();
    if (!e) { rafId = requestAnimationFrame(draw); return; }
    let videoEngine: VideoEngine | undefined;
    try { videoEngine = e.getDomain<VideoEngine>('video'); }
    catch { videoEngine = undefined; }
    if (!videoEngine) { rafId = requestAnimationFrame(draw); return; }

    if (previewCollapsed) {
      try { videoEngine.markWatched(nodeId); } catch { /* never nuke the rAF loop */ }
      rafId = requestAnimationFrame(draw);
      return;
    }

    if (!canvasEl) { rafId = requestAnimationFrame(draw); return; }
    const ctx2d = canvasEl.getContext('2d', { alpha: false });
    if (ctx2d) {
      // #1802 — gated preview blit (see VideoEngine.blitOutputForPreview).
      let blitted = false;
      try { blitted = videoEngine.blitOutputForPreview(nodeId); }
      catch { /* never nuke the rAF loop */ }
      if (!blitted) { rafId = requestAnimationFrame(draw); return; }
      const src = videoEngine.canvas as CanvasImageSource;
      const cw = canvasEl.width;
      const ch = canvasEl.height;
      ctx2d.fillStyle = '#050608';
      ctx2d.fillRect(0, 0, cw, ch);
      const srcAspect = ENGINE_W / ENGINE_H;
      const dstAspect = cw / ch;
      let w = cw, h = ch, x = 0, y = 0;
      if (dstAspect > srcAspect) { h = ch; w = Math.round(h * srcAspect); x = Math.round((cw - w) / 2); }
      else { w = cw; h = Math.round(w / srcAspect); y = Math.round((ch - h) / 2); }
      drawPreviewDownscaled(ctx2d, src, x, y, w, h);
    }
    rafId = requestAnimationFrame(draw);
  }

  // ONE place owns the loop, and it runs in BOTH screen states (see above), so
  // nothing has to restart it on toggle — which removes the "switched back on
  // and the picture never came back" failure mode by construction.
  $effect(() => {
    if (rafId === null) rafId = requestAnimationFrame(draw);
    return () => {
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    };
  });
</script>

<div class="vc-output" bind:this={rootEl} data-testid="virtualcrt-output-body">
  <!-- `.fullscreen` + the fs-wrap testid: the state-machine surface its
       videoOut / backdraft siblings' wraps already carry (`class:fullscreen`
       on the fullscreen TARGET, which this wrap is — fs.setTarget(wrapEl)).
       Parity, not a new idea: the class is how the state stays observable
       whether or not the OS actually granted fullscreen. -->
  <div
    class="preview-wrap"
    class:fullscreen={fs.isFullscreen}
    bind:this={wrapEl}
    data-testid="virtualcrt-face-fs-wrap"
    data-preview-collapsed={previewCollapsed ? 'true' : 'false'}
    style={previewCollapsed ? undefined : `width:${boxW}px;max-width:100%;`}
  >
    {#if !previewCollapsed}
      <!-- svelte-ignore a11y_no_static_element_interactions — the only handler
           here is `oncontextmenu`, which opens the display menu. -->
      <canvas
        bind:this={canvasEl}
        width={480}
        height={360}
        class="vc-canvas"
        data-testid="virtualcrt-face-canvas"
        oncontextmenu={onPictureContextMenu}
      ></canvas>
      <div
        class="resize-handle nodrag"
        class:resizing
        role="separator"
        aria-label="Resize VIRTUAL CRT preview"
        data-testid="virtualcrt-face-resize-handle"
        onpointerdown={onResizeStart}
      ></div>
    {/if}
    <button
      type="button"
      class="screen-btn nodrag"
      class:on={!previewCollapsed}
      onclick={togglePreview}
      data-testid="virtualcrt-face-screen-toggle"
      aria-pressed={!previewCollapsed}
      title={previewCollapsed
        ? 'SCREEN is OFF — the preview is collapsed and its space reclaimed. VIRTUAL CRT keeps rendering: switching it back on shows the LIVE picture, not a stale frame.'
        : 'SCREEN — turn the preview off to collapse it and reclaim the vertical space. The module goes on rendering either way.'}
    >{previewCollapsed ? 'SCREEN OFF' : 'SCREEN ON'}</button>
  </div>
</div>

<VideoCanvasContextMenu
  bind:open={ctxOpen}
  x={ctxX}
  y={ctxY}
  title="VIRTUAL CRT"
  availableScreens={fs.availableScreens}
  onrequestscreens={() => void fs.loadScreens()}
  onfullscreen={(screenId) => { ff.exit(); void fs.enter(screenId); }}
  onfullframe={() => ff.toggle(fullFrame)}
  isFullFrame={fullFrame}
  onpresent={(screenId) => present.present(screenId)}
  onpresentall={() => present.presentAll(fs.availableScreens.filter((s) => !s.isPrimary).map((s) => s.id))}
  onstoppresent={() => present.stop()}
  isPresenting={present.isPresenting}
  onclose={() => { ctxOpen = false; }}
/>

<style>
  .vc-output {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .preview-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }
  .vc-canvas {
    display: block;
    width: 100%;
    height: auto;
    background: #050608;
    border: 1px solid var(--border);
    border-radius: 2px;
  }
  .resize-handle {
    position: absolute;
    right: 0;
    bottom: 26px;
    width: 14px;
    height: 14px;
    cursor: nwse-resize;
    opacity: 0.5;
    background: linear-gradient(135deg, transparent 50%, var(--border) 50%);
  }
  .resize-handle:hover,
  .resize-handle.resizing { opacity: 1; }
  .screen-btn {
    align-self: flex-start;
    font: inherit;
    font-size: max(0.62rem, var(--text-floor));
    letter-spacing: 0;
    padding: 2px 8px;
    background: transparent;
    color: var(--text-dim);
    border: 1px solid var(--border);
    border-radius: 2px;
    cursor: pointer;
  }
  .screen-btn.on { color: var(--text); border-color: var(--accent-dim); }
  .screen-btn:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
</style>
