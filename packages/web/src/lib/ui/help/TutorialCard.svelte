<script lang="ts">
  // THE TUTORIAL CARD (hotkey T). It sits in the bottom right corner and does
  // not block the rack: every step is done in the rack while the card is up.
  // The strip along its top is a handle, for when it is over the thing the
  // step asks you to click.
  import { TUTORIAL_HOTKEY } from '$lib/graph/workflow-pins';
  import HelpSvg from './HelpSvg.svelte';
  import { helpOverlay } from './help-overlay.svelte';
  import { TUTORIAL_PICTURE_SIZE, TUTORIAL_SLIDES } from './tutorial';

  /**
   * COMPACT: words only, narrow, in the bottom LEFT corner. Used while the
   * drop-to-patch bay is open.
   *
   * The patch bay is a wide panel in the middle of the window and its "patch"
   * button is at its bottom right, which is exactly where this card sits. Two
   * slides tell the reader to press that button, so the full card made its own
   * step impossible. (Found by walking the tutorial in the app,
   * tutorial-walkthrough.spec.ts, not by reading it.) The picture goes, since
   * the real thing is now on screen; the words stay, since they are the steps.
   *
   * A card the reader has dragged stays where they put it.
   */
  let { compact = false }: { compact?: boolean } = $props();

  const count = TUTORIAL_SLIDES.length;
  const key = TUTORIAL_HOTKEY.toUpperCase();

  let index = $derived(helpOverlay.slide);
  let current = $derived(TUTORIAL_SLIDES[index]!);
  let picture = $derived(current.picture());
  let last = $derived(index === count - 1);

  // ── moving the card ──────────────────────────────────────────────────────
  // null = the corner it starts in. Once dragged, a left/top in px.
  let pos = $state<{ x: number; y: number } | null>(null);
  let card = $state<HTMLElement | null>(null);
  let grab: { dx: number; dy: number } | null = null;

  function onGrab(e: PointerEvent) {
    if (e.button !== 0 || !card) return;
    if ((e.target as Element).closest('button')) return;
    const r = card.getBoundingClientRect();
    grab = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onDrag(e: PointerEvent) {
    if (!grab || !card) return;
    const r = card.getBoundingClientRect();
    pos = {
      x: Math.max(0, Math.min(window.innerWidth - r.width, e.clientX - grab.dx)),
      y: Math.max(0, Math.min(window.innerHeight - r.height, e.clientY - grab.dy)),
    };
  }
  function onDrop() {
    grab = null;
  }
</script>

<section
  class="tut"
  class:moved={pos !== null}
  class:compact
  data-compact={compact ? 'true' : undefined}
  bind:this={card}
  style:left={pos ? `${pos.x}px` : undefined}
  style:top={pos ? `${pos.y}px` : undefined}
  aria-label="Tutorial"
  data-help-overlay="tutorial"
  data-testid="tutorial-card"
  data-slide={current.id}
>
  <!-- svelte-ignore a11y_no_static_element_interactions — the strip is a drag
       handle for moving the card with a pointer, and nothing else. Moving the
       card is a convenience for mouse users whose view it blocks; nothing is
       reachable only by dragging it, so there is no keyboard action to give it
       a role for. The keyboard has T and Esc to put the card away. -->
  <div
    class="top"
    data-testid="tutorial-handle"
    onpointerdown={onGrab}
    onpointermove={onDrag}
    onpointerup={onDrop}
    onpointercancel={onDrop}
  >
    <span>Tutorial</span>
    <span class="n" data-testid="tutorial-count">{index + 1} / {count}</span>
    <button
      type="button"
      class="x"
      onclick={() => helpOverlay.hideTutorial()}
      data-testid="tutorial-close"
      aria-label="Hide the tutorial">✕</button
    >
  </div>

  {#if !compact}
    <div class="ill">
      <HelpSvg nodes={picture} width={TUTORIAL_PICTURE_SIZE.width} height={TUTORIAL_PICTURE_SIZE.height} />
    </div>
  {/if}

  <div class="words" aria-live="polite">
    <h4 data-testid="tutorial-title">{current.title}</h4>
    {#each current.text as line, i (i)}
      <p>{line}</p>
    {/each}
  </div>

  <div class="nav">
    <button type="button" disabled={index === 0} onclick={() => helpOverlay.step(-1)} data-testid="tutorial-back"
      >Back</button
    >
    <div class="dots" aria-hidden="true">
      {#each TUTORIAL_SLIDES as s, i (s.id)}
        <i class:on={i === index}></i>
      {/each}
    </div>
    {#if last}
      <button type="button" class="go" onclick={() => helpOverlay.hideTutorial()} data-testid="tutorial-next"
        >Done</button
      >
    {:else}
      <button type="button" class="go" onclick={() => helpOverlay.step(1)} data-testid="tutorial-next">Next</button>
    {/if}
  </div>
  <div class="hint">← → to move · {key} to hide</div>
</section>

<style>
  .tut {
    position: fixed;
    right: 26px;
    bottom: 26px;
    z-index: 3900;
    width: min(440px, calc(100vw - 24px));
    max-height: calc(100vh - 24px);
    overflow: auto;
    border: 1px solid #3a414c;
    border-radius: 14px;
    background: linear-gradient(180deg, #191c22, #12151a);
    box-shadow: 0 24px 70px rgba(0, 0, 0, 0.75);
    color: #eef1f5;
    font-family:
      -apple-system,
      BlinkMacSystemFont,
      'Segoe UI',
      Roboto,
      sans-serif;
  }
  /* The patch bay is at most 880px wide and centred (Canvas.svelte,
     `.patch-drop-shell`), so half of what is left over is the strip beside it.
     The card takes that strip and no more, down to a width that can still hold
     a sentence. Measured clear of the patch bay from 1280px wide upward
     (workflow-help-overlays.spec.ts); in a narrower window it overlaps the
     patch bay's left edge and can be dragged. */
  .tut.compact {
    right: auto;
    left: 12px;
    bottom: 12px;
    width: clamp(190px, calc((100vw - 880px) / 2), 280px);
  }
  .tut.moved {
    right: auto;
    bottom: auto;
  }
  .compact h4 {
    margin-top: 8px;
    font-size: 15px;
  }
  .compact p {
    font-size: 13px;
    line-height: 1.4;
  }
  .compact .dots,
  .compact .hint {
    display: none;
  }
  .compact .nav {
    justify-content: space-between;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px 0;
    color: #5d6672;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    cursor: grab;
    user-select: none;
    touch-action: none;
  }
  .top:active {
    cursor: grabbing;
  }
  .n {
    margin-left: auto;
    font-family: ui-monospace, Menlo, monospace;
    letter-spacing: 0;
  }
  .x {
    padding: 0 2px;
    border: 0;
    background: none;
    color: #9aa2ad;
    font: inherit;
    cursor: pointer;
  }
  .ill {
    margin: 10px 14px 0;
    overflow: hidden;
    border: 1px solid #23272e;
    border-radius: 9px;
    background: #0d0f12;
  }
  h4 {
    margin: 14px 18px 4px;
    font-size: 19px;
    letter-spacing: -0.01em;
  }
  p {
    margin: 0 18px 7px;
    color: #cdd3db;
    font-size: 14.5px;
    line-height: 1.45;
  }
  .nav {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 4px;
    padding: 10px 14px 14px;
  }
  .nav button {
    appearance: none;
    padding: 7px 14px;
    border: 1px solid #454c58;
    border-radius: 7px;
    background: #262b33;
    color: #eef1f5;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .nav button.go {
    border-color: #f97316;
    background: #f97316;
    color: #170b02;
  }
  .nav button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .dots {
    display: flex;
    flex: 1;
    justify-content: center;
    gap: 5px;
  }
  .dots i {
    width: 6px;
    height: 6px;
    border-radius: 99px;
    background: #3a414c;
  }
  .dots i.on {
    background: #f97316;
  }
  .hint {
    padding: 0 18px 12px;
    color: #5d6672;
    font-size: 11.5px;
  }
</style>
