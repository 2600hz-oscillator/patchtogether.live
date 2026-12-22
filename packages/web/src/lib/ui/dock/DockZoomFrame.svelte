<script lang="ts">
  // DockZoomFrame — the ONE scaled box behind dock zoom. A card parked in a
  // rail (DockCardHost) and a pane (DockFullView) both wrap their content in
  // this, so there is one zoom mechanism to get right.
  //
  // HOW IT SCALES. The inner wrap is `transform: scale()`d from its top-left
  // corner; the frame's layout box is the content's MEASURED natural size ×
  // scale (ResizeObserver, no per-frame work). So everything around the frame
  // — a rail's flex row, a pane's scroll region — lays out in plain CSS px and
  // never has to know a zoom exists.
  //
  // ⚠ ONE CHILD, AND IT MUST STAY THE SAME ELEMENT. The natural size is read
  // off the wrap's first element child, which the caller supplies sized to its
  // content (`width: max-content`). Put a `{#key}` AROUND the frame, never
  // inside it.
  //
  // ⚠ `passthrough` — WHY A PANE AT 100% HAS NO BOX OF ITS OWN. A transformed
  // element becomes the containing block of every `position: fixed` descendant
  // and a new stacking context, even at `scale(1)`. A pane never had one, and
  // a pane at 100% must keep laying out exactly as it did before zoom existed.
  // So with `passthrough` the frame and wrap are `display: contents` at 100% —
  // no box, no transform, no inline size — and only become real boxes once the
  // scale leaves 100%. A parked card has always had the transformed box, so it
  // does not pass through.
  //
  // THE GESTURE. Cmd/Ctrl+wheel over the frame steps the zoom, EXCEPT over a
  // control that uses the wheel itself (`zoomWheelStep`). Leave `onStepScale`
  // out and the frame ignores the gesture entirely.
  import type { Snippet } from 'svelte';
  import { ZOOM_WHEEL_CONTROL_SELECTOR, zoomWheelStep } from './dock-zoom';

  interface Props {
    /** Discrete content scale (a ZOOM_STEPS member). */
    scale: number;
    /** Cmd/Ctrl+wheel steps the zoom through this. Omit = gesture ignored. */
    onStepScale?: (direction: 1 | -1) => void;
    /** No box of its own at 100% (see above). */
    passthrough?: boolean;
    /** Mark the frame as the dock card's measured rectangle
     *  (`data-dock-card-frame` — cardRectFor / PickupCable / PatchPanel). */
    anchor?: boolean;
    children: Snippet;
  }
  let { scale, onStepScale, passthrough = false, anchor = false, children }: Props = $props();

  // Natural (unscaled) content size, measured once + on content-driven changes.
  // `offsetWidth/Height` are LAYOUT sizes, so the transform never feeds back.
  let natW = $state(0);
  let natH = $state(0);
  let wrapEl: HTMLDivElement | null = $state(null);
  $effect(() => {
    const el = wrapEl?.firstElementChild as HTMLElement | null;
    if (!el) return;
    const read = (): void => {
      natW = el.offsetWidth;
      natH = el.offsetHeight;
    };
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  });

  let bare = $derived(passthrough && scale === 1);

  function onFrameWheel(e: WheelEvent): void {
    if (!onStepScale) return;
    const t = e.target as Element | null;
    const dir = zoomWheelStep(e, !!t?.closest(ZOOM_WHEEL_CONTROL_SELECTOR));
    if (dir === 0) return;
    e.preventDefault();
    onStepScale(dir);
  }
</script>

<!-- The FRAME is the layout box (natural size × scale). Before the first
     measurement it falls back to content flow for one frame. -->
<div
  class="dock-zoom-frame"
  class:bare
  data-dock-zoom-frame
  data-dock-card-frame={anchor ? '' : undefined}
  onwheel={onFrameWheel}
  style:width={!bare && natW > 0 ? `${natW * scale}px` : undefined}
  style:height={!bare && natH > 0 ? `${natH * scale}px` : undefined}
>
  <div
    bind:this={wrapEl}
    class="dock-scale-wrap"
    style:transform={bare ? undefined : `scale(${scale})`}
  >
    {@render children()}
  </div>
</div>

<style>
  /* ⚠ `overflow: hidden` IS ON THE REAL BOX ONLY, NEVER ON THE BARE FRAME.
     A `display: contents` element has no box, so `overflow` does nothing on
     it — but it still COMPUTES to `hidden`, and its bounding rect is 0×0. Any
     code that asks "which ancestor clips this control?" by walking computed
     styles then names the bare frame as a clipper of everything inside it.
     `e2e/tests/camera-input.spec.ts` asks exactly that and went red on it.
     A frame that draws no box must not claim to clip. */
  .dock-zoom-frame:not(.bare) {
    position: relative;
    overflow: hidden;
  }
  .dock-scale-wrap {
    transform-origin: top left;
    width: max-content;
  }
  .dock-zoom-frame.bare,
  .dock-zoom-frame.bare > .dock-scale-wrap {
    display: contents;
  }
</style>
