<script lang="ts">
  // DockPanes — THE PANE DOCK: every open pane, in a row along the bottom of
  // the canvas.
  //
  // Owner request, 2026-12-21: the mixer "should just open as a dock module
  // like anything else does -- and we should keep the scaling option for
  // mixmisters -- but could we also apply that to ALL modules in the dock, and
  // also get rid of our limit of 2 modules open in dock at once?" The owner's
  // rulings on the design page are quoted where each one lands below.
  //
  // ── ANY NUMBER OF PANES, EACH AT ITS OWN SIZE (ruling 1: "scroll sideways")
  // A pane is as wide as its content (× its zoom) and is never squeezed to
  // make room for another. When the row is wider than the window the ROW
  // scrolls sideways. Opening a pane appends it on the right, never closes
  // one, and scrolls the new pane into view.
  //
  // ⚠ ONE PANE WIDER THAN THE WINDOW does not scroll the row — there is
  // nothing else to scroll to. A pane is capped at the dock's visible width
  // (`max-width: 100%`) and scrolls INSIDE ITSELF, which is what a wide pane
  // has always done; its title bar and ✕ stay put.
  //
  // ── THE ROW ONLY BECOMES A SCROLL BOX WHEN IT HAS TO ─────────────────────
  // `overflow-x: auto` forces `overflow-y` to clip, which would cut the glow
  // above every pane, and a scroll box needs `pointer-events: auto` over its
  // whole width for its scrollbar to be draggable, which would make the
  // canvas beside a lone narrow pane un-clickable. So the row measures
  // itself (ResizeObserver) and takes those two properties only while its
  // panes genuinely do not fit. While they fit, the dock is exactly the
  // shrink-wrapped, click-through strip it was before.
  //
  // ── ONE HEIGHT BUTTON FOR THE WHOLE DOCK (ruling 2) ──────────────────────
  // The same S/M/L/XL ladder and the same stored value as the parked-cards
  // rail (`railSize('bottom')`), so there is one number. It sits ABOVE the
  // row's top-right corner, outside every pane, so it can never cover a
  // pane's own buttons. A step is a CEILING: a pane shorter than the step
  // keeps its own height (see `paneMaxHeightPx`).
  //
  // Nothing here is persisted except through dockStore (localStorage, never
  // the Y.Doc).
  import { tick } from 'svelte';
  import type { ModuleNode } from '$lib/graph/types';
  import { dockStore } from './dock-store.svelte';
  import {
    drawerHeightPx,
    drawerStepFor,
    isFullDrawerStep,
    nextDrawerStep,
    paneMaxHeightPx,
  } from './dock-entries';
  import DockFullView from './DockFullView.svelte';

  interface DockPane {
    node: ModuleNode;
    title: string;
  }
  interface Props {
    /** The open panes, in open order (left → right). */
    panes: DockPane[];
  }
  let { panes }: Props = $props();

  // ── height ────────────────────────────────────────────────────────────────
  let viewportH = $state(typeof window === 'undefined' ? 900 : window.innerHeight);
  $effect(() => {
    if (typeof window === 'undefined') return;
    const onResize = (): void => {
      viewportH = window.innerHeight;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });
  let storedHeight = $derived(dockStore.railSize('bottom'));
  /** The step read off the stored height, so this button and the rail's own
   *  always name the same step. */
  let heightStep = $derived(drawerStepFor(storedHeight, viewportH));
  /** The ceiling every pane gets, or null for the stylesheet's own (XL). */
  let paneMaxH = $derived(
    isFullDrawerStep(heightStep) ? null : paneMaxHeightPx(heightStep, viewportH),
  );
  function cycleHeight(): void {
    dockStore.setRailSize('bottom', drawerHeightPx(nextDrawerStep(storedHeight, viewportH), viewportH));
  }

  // ── sideways scroll ───────────────────────────────────────────────────────
  let scrollEl: HTMLDivElement | null = $state(null);
  let overflowing = $state(false);

  /** The pane to keep in view: the one most recently opened, until the player
   *  touches the dock. A plain variable — nothing renders from it. */
  let revealId: string | null = null;

  function measure(): void {
    const el = scrollEl;
    if (!el) return;
    // +1: sub-pixel pane widths round differently in scrollWidth/clientWidth.
    overflowing = el.scrollWidth > el.clientWidth + 1;
  }

  function reveal(): void {
    const el = scrollEl;
    if (!el || revealId === null) return;
    const pane = el.querySelector<HTMLElement>(`[data-pane-node="${CSS.escape(revealId)}"]`);
    if (!pane) return;
    const box = el.getBoundingClientRect();
    const p = pane.getBoundingClientRect();
    if (p.right > box.right) el.scrollLeft += p.right - box.right;
    else if (p.left < box.left) el.scrollLeft -= box.left - p.left;
  }

  /** Re-measure, then (once the scroll box exists in the DOM) reveal. */
  function settle(): void {
    measure();
    if (revealId !== null) void tick().then(reveal);
  }

  // One observer for the row and every pane in it: a pane opening, closing,
  // zooming or finishing its own layout all arrive here.
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(settle);
  $effect(() => () => ro?.disconnect());
  $effect(() => {
    const el = scrollEl;
    if (!el || !ro) return;
    ro.observe(el);
    return () => ro.unobserve(el);
  });
  function observePane(node: HTMLElement) {
    ro?.observe(node);
    return {
      destroy() {
        ro?.unobserve(node);
        // A pane leaving does not resize the ones that stay, so nothing else
        // would re-measure the row.
        void tick().then(measure);
      },
    };
  }

  // A newly opened pane is scrolled into view. "New" = an id that was not in
  // the row on the previous run.
  let knownIds: string[] = [];
  $effect(() => {
    const ids = panes.map((p) => p.node.id);
    const opened = ids.filter((id) => !knownIds.includes(id));
    knownIds = ids;
    if (opened.length === 0) return;
    revealId = opened[opened.length - 1]!;
    void tick().then(settle);
  });

  // The moment the player scrolls or clicks in the dock, the view is theirs:
  // stop steering it back to the last pane opened.
  $effect(() => {
    const el = scrollEl;
    if (!el) return;
    const release = (): void => {
      revealId = null;
    };
    el.addEventListener('wheel', release, { passive: true });
    el.addEventListener('pointerdown', release, { passive: true });
    el.addEventListener('keydown', release);
    return () => {
      el.removeEventListener('wheel', release);
      el.removeEventListener('pointerdown', release);
      el.removeEventListener('keydown', release);
    };
  });
</script>

<!-- data-fullview-flipped is the flip-key rear-card seam: ONE dock-wide flag,
     so every open pane flips together — each renders its RearCard (the
     flip-side patch field) while flipped. -->
<div
  class="dock-fullview-drawer"
  data-testid="dock-fullview-drawer"
  data-pane-count={panes.length}
  data-fullview-flipped={dockStore.fullViewFlipped}
  data-height-step={heightStep}
  data-overflowing={overflowing ? 'true' : 'false'}
  style:--dock-pane-max-h={paneMaxH === null ? null : `${paneMaxH}px`}
>
  <div class="dock-panes-strip">
    <!-- ONE control for every open pane, above the row's top-right corner. -->
    <button
      type="button"
      class="dock-height"
      data-testid="dock-height"
      data-height-step={heightStep}
      onclick={cycleHeight}
      title="Dock height — click to change (every open pane gets the same limit)"
      aria-label={`Dock height: ${heightStep}. Click to change.`}
    >⇕ {heightStep}</button>
    <div
      bind:this={scrollEl}
      class="dock-panes-scroll"
      class:overflowing
      data-testid="dock-panes-scroll"
    >
      {#each panes as fv (fv.node.id)}
        <div
          class="dock-fullview-pane"
          data-testid="dock-fullview-pane"
          data-pane-node={fv.node.id}
          use:observePane
        >
          <DockFullView
            node={fv.node}
            title={fv.title}
            onClose={() => dockStore.closeFullView(fv.node.id)}
            onCollapse={() => dockStore.closeFullView(fv.node.id)}
            flipped={dockStore.fullViewFlipped}
            scale={dockStore.paneScaleOf(fv.node.id)}
            onStepScale={(dir) => dockStore.stepPaneScaleOf(fv.node.id, dir)}
            onResetScale={() => dockStore.setPaneScaleOf(fv.node.id, 1)}
          />
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  /* The ONE bottom overlay while any pane is open (Canvas renders the parked
     cards' DockRail instead when none is). */
  .dock-fullview-drawer {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    /* Panes re-enable this. Without it the full-width drawer keeps eating
       pointer events over the area it no longer paints, so the canvas would
       LOOK exposed and not be clickable — visually fixed, functionally not. */
    pointer-events: none;
    z-index: 31;
    display: flex;
    flex-direction: row;
    padding: 0 8px 8px;
    max-height: var(--dock-pane-max-h, min(60vh, 680px));
  }
  /* SHRINK-WRAPS the row, so the height button's `right: 0` is the right edge
     of the last pane — or of the window, once the row scrolls. */
  .dock-panes-strip {
    position: relative;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 100%;
    min-height: 0;
    display: flex;
  }
  .dock-panes-scroll {
    flex: 0 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: row;
    gap: 8px;
  }
  /* Only while the panes do not fit (measured — see the header). The soft
     glow each pane casts upward is cut off in this state: keeping it would
     need the scroll box to reach above the panes, and that strip would then
     swallow clicks meant for the canvas. */
  .dock-panes-scroll.overflowing {
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    pointer-events: auto;
  }
  .dock-fullview-pane {
    /* SHRINK-WRAP (#1573) AND NEVER SQUEEZED (owner ruling 1): a pane is its
       content's width — `0 0 auto`, so a neighbour cannot shrink it — and at
       most the dock's visible width, past which it scrolls inside itself
       (`.faceplate-scroll`). */
    flex: 0 0 auto;
    min-width: 0;
    max-width: 100%;
    display: flex;
    pointer-events: auto;
  }
  /* THE DOCK HEIGHT CONTROL — above the row's top-right corner, in the
     `.dock-btn` vocabulary the parked-cards rail uses for the same control.
     Absolutely positioned: it costs the row no layout and sits outside every
     pane, so it cannot cover a pane's own buttons. */
  .dock-height {
    position: absolute;
    right: 0;
    bottom: 100%;
    margin-bottom: 4px;
    z-index: 2;
    pointer-events: auto;
    background: #14171c;
    color: var(--text-dim);
    border: 1px solid #404652;
    border-radius: 3px;
    padding: 1px 7px;
    cursor: pointer;
    font-family: ui-monospace, monospace;
    font-size: max(0.65rem, var(--text-floor));
    line-height: 1.5;
    white-space: nowrap;
  }
  .dock-height:hover {
    background: #2a2f3a;
    color: var(--text);
  }
</style>
