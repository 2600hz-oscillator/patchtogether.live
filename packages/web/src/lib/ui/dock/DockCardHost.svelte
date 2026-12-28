<script lang="ts">
  // DockCardHost — mounts ONE module faceplate in a dock rail, OUTSIDE the
  // SvelteFlow provider (P2.5a). This is the spike-proven plain-mount host:
  //
  //  * The occupant is the SAME `<ModuleShell>` the canvas mounts in a lane,
  //    fed the same `{ id, data: { node } }` shape. No second implementation.
  //  * PatchPanel self-gates outside the provider (guarded useStore): no
  //    <Handle> stack mounts here, so the node's ONLY handles + only
  //    `.svelte-flow__node[data-id]` element live on its canvas
  //    DockStubCard — PickupCable + sweep selector contracts stay
  //    unambiguous. The patch MENU still works from the rail (port rows
  //    dispatch document-level events Canvas owns).
  //  * INDEPENDENT ZOOM: discrete 50–150% in 25% steps, through the SAME two
  //    pieces a pane uses — `DockZoomFrame` (the transform-scaled box whose
  //    layout size is the measured natural size × scale, plus Cmd/Ctrl+wheel
  //    with the control guard) and `DockZoomControls` (the header − / % / +).
  //    One implementation, so a parked card and a pane cannot zoom differently.
  //
  //  * ⚠ THE MOUNT IS UNCONDITIONAL, and it did not used to be. This host took
  //    a `face` boolean and an injected component map, and fell through to
  //    `nodeTypes[node.type]` when the flag was false. That map holds exactly
  //    two entries — `dockStub` and `moduleShell` — and a node's `type` is
  //    neither, so the fall-through could only ever have reached the
  //    "unknown module type" plate. Both callers passed the flag TRUE
  //    unconditionally (DockRail, and AudioIoSurface for its two singletons),
  //    so the branch was unreachable in both directions: dead if the flag was
  //    true, broken if it ever went false. It is one mount now.
  //
  //    `view='drawer'` is the shell view that renders the full faceplate AND
  //    keeps the lane `PatchPanel`, because this host has no title bar and
  //    therefore no flip-to-rear: that PatchPanel is a parked card's only
  //    patch surface, front and rear. The anchors are unchanged — the same
  //    `<section data-dock-card>` and `[data-dock-card-frame]` (cardRectFor /
  //    PickupCable / PatchPanel.cardRectOf all resolve through them).
  //
  //  * THERE IS NO ✕ HERE ANY MORE. It closed the pinned mixer / Electra tray,
  //    the only occupant that ever passed `onClose`. Those two open as panes
  //    now (owner request 2026-12-21) and a parked card leaves through
  //    "undock", so the prop had no caller left.

  import type { ModuleNode } from '$lib/graph/types';
  import ModuleShell from '$lib/ui/modules/ModuleShell.svelte';
  import DockZoomControls from './DockZoomControls.svelte';
  import DockZoomFrame from './DockZoomFrame.svelte';

  interface Props {
    /** The docked node (live snapshot entry — `data` is the live proxy). */
    node: ModuleNode;
    /** Discrete content scale (dockStore.scaleOf; 0.5–1.5). */
    scale: number;
    /** Header label (display name). */
    title: string;
    /** Step the scale (dockStore.stepScaleOf). */
    onStepScale: (direction: 1 | -1) => void;
    /** Reset scale to 100%. */
    onResetScale: () => void;
    /** Undock → return to canvas. Omitted by hosts whose card cannot leave
     *  (the AUDIO IN / AUDIO OUT panel). */
    onUndock?: () => void;
  }
  let { node, scale, title, onStepScale, onResetScale, onUndock }: Props = $props();

  // ⚠ NO RACK SIZING HERE, and that is not an omission. The rack tier was a
  // per-TYPE height mirrored onto a wrapper class, and the rules it fed select
  // roots a `.module-shell` deliberately is not — so the tier reached this host
  // as `--rack-u/--rack-hp` that nothing read. The face sizes itself, which is
  // why DockZoomFrame's ResizeObserver can measure it.
</script>

<section
  class="dock-card"
  data-dock-card={node.id}
  data-dock-type={node.type}
  data-dock-scale={scale}
  aria-label={`${title} (docked)`}
>
  <header class="dock-card-header">
    <span class="dock-card-title" title={title}>{title}</span>
    <DockZoomControls {scale} {onStepScale} {onResetScale} />
    {#if onUndock}
      <button
        class="dock-btn dock-undock"
        data-testid="dock-undock"
        onclick={onUndock}
        title="Undock — return the module to the canvas"
        aria-label="Undock"
      >⇲ undock</button>
    {/if}
  </header>
  <!-- The FRAME is the layout box (natural size × scale) and the anchor
       PatchPanel's chrome edge-aligns to in a rail (data-dock-card-frame —
       see cardRectOf). -->
  <DockZoomFrame {scale} {onStepScale} anchor>
      <!-- THE FACE'S BOX, and why it needs no explicit one (#1739).
           `.module-shell.rl-tile` is `width:100%; height:100%` and the 192×180
           lane pin is scoped to a `.svelte-flow__node` ancestor, so the fear was
           that DockZoomFrame's ResizeObserver would measure a collapsed box here. It
           does not, and the reason is the same CSS the dock full view already
           relies on: `.dock-natural-sized` is `width: max-content`, and a
           percentage width resolves as `auto` for its parent's intrinsic sizing,
           so the wrapper takes the face's own max-content width and the face
           then fills it — exactly what `.faceplate-body { min-width: 0;
           width: max-content }` does for mixmstrs in `_dock-faceplate.css`.
           MEASURED at 1440×900: the frame stamps 805 × 1450 and the shell
           renders 805.1 × 1450.3, against the SAME face at 805.1 × 1427.3 in a
           full-view pane — identical width, +23 px for the jack rail the full
           view drops. So the two hosts agree by construction rather than by a
           re-typed width, and there is no number here to go stale. -->
      <div class="dock-natural-sized">
        <ModuleShell id={node.id} data={{ node, view: 'drawer' }} />
      </div>
  </DockZoomFrame>
</section>

<style>
  .dock-card {
    display: flex;
    flex-direction: column;
    flex: 0 0 auto;
    background: #14171c;
    border: 1px solid #2a2f3a;
    border-radius: 3px;
    max-width: 100%;
  }
  .dock-card-header {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 8px;
    border-bottom: 1px solid #2a2f3a;
    font-size: max(0.7rem, var(--text-floor));
    font-family: ui-monospace, monospace;
  }
  .dock-card-title {
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text);
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dock-btn {
    background: transparent;
    color: var(--text-dim);
    border: 1px solid #404652;
    border-radius: 3px;
    padding: 1px 6px;
    cursor: pointer;
    font-family: inherit;
    font-size: max(0.65rem, var(--text-floor));
    white-space: nowrap;
  }
  .dock-btn:hover:not(:disabled) {
    background: #2a2f3a;
    color: var(--text);
  }
  .dock-undock {
    color: var(--accent, #00f0ff);
    border-color: var(--accent-dim, #1d5f66);
  }
  /* The inner box positions the faceplate the way a .svelte-flow__node wrapper
     does: absolutely-positioned children (patch triggers etc.) resolve against
     a root that is position:static inside a plain div — same as inside
     xyflow's wrapper. */
  .dock-natural-sized {
    position: relative;
    width: max-content;
  }
</style>
