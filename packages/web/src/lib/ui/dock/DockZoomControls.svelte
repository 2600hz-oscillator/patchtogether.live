<script lang="ts">
  // DockZoomControls — the zoom buttons, ONE component for both places they
  // appear: a parked card's header (DockCardHost) and a pane's title bar
  // (DockFullView). Same three buttons, same testids, same limits. `tone`
  // picks how they are laid out:
  //
  //   `rail` — a parked card's header: `− 100% +`, all three always showing.
  //
  //   `pane` — a pane's title bar: ONLY a small `100%` shows. Pointing at it,
  //            reaching it with the keyboard, or tapping it brings out − and +
  //            on either side. Clicking the number goes back to 100%.
  //
  // ⚠ WHY THE PANE TONE TAKES NO ROOM AT ALL. A pane is as wide as the wider of
  // its content and its title bar. The first cut put all three buttons in the
  // title bar's row, and that made the title bar the widest thing on 89 of 194
  // panes (measured by CI against the committed baselines): they grew by up to
  // 120 px of empty plate. Owner ruling 2026-12-21: a compact % button, and no
  // pane wider than it was before zoom existed. So in the pane tone the whole
  // control is `position: absolute` — DockFullView hangs it under the window
  // buttons, in the title bar's own bottom padding — and it adds NOTHING to
  // the bar's width or height. `e2e/tests/dock-pane-zoom.spec.ts` holds it to
  // that: a pane measures the same with the control and without it.
  //
  // ⚠ − AND + ARE HIDDEN WITH `visibility`, AND PLACED OUT OF THE NUMBER'S FLOW.
  // A hidden button must not be clickable or focusable (`visibility: hidden`),
  // and bringing the two out must not move the number under the pointer (so
  // both are absolutely placed beside it). They touch the number with no gap,
  // and hiding waits a moment: a pointer travelling from the number to + must
  // never cross a strip where nothing is hovered.
  import { shortcutLabel } from '$lib/graph/shortcuts';
  import { ZOOM_MAX, ZOOM_MIN } from './dock-entries';

  interface Props {
    /** Current scale (a ZOOM_STEPS member). */
    scale: number;
    /** Step one notch in (+1) or out (−1). */
    onStepScale: (direction: 1 | -1) => void;
    /** Back to 100%. */
    onResetScale: () => void;
    /** `rail` = a parked card's compact header; `pane` = a pane's title bar. */
    tone?: 'rail' | 'pane';
  }
  let { scale, onStepScale, onResetScale, tone = 'rail' }: Props = $props();
  const wheel = shortcutLabel('pane-zoom');

  let compact = $derived(tone === 'pane');

  // `open` = − AND + ARE HELD OUT, whatever the pointer is doing. Two things
  // set it:
  //
  // TOUCH. A touch screen has no hover, so a tap on the number is the way in:
  // the FIRST tap brings out − and + and changes nothing; with them out, a tap
  // on the number resets, the same as a click. A mouse always hovers before it
  // clicks and a keyboard always focuses before it presses, so for both of
  // those the two are already out and a click on the number just resets.
  //
  // ⚠ A STEP. Pressing − or + resizes the pane, and the title bar — this
  // control with it — moves out from under a pointer that has not moved. On a
  // hover-only reveal the two buttons would then vanish after every step and
  // have to be found again for the next one. (That is not a guess: the first
  // CI run of this control went red on exactly it — click +, the pane grew,
  // the next click found no −.) So a step holds them out. They are put away by
  // a press anywhere else, or by the keyboard focus leaving the control.
  let open = $state(false);
  let lastPointer = '';
  let groupEl: HTMLSpanElement | null = $state(null);

  function onResetClick(): void {
    // Read once and forget: a press from the keyboard has no pointer event in
    // front of it, and must not inherit the last finger's.
    const byTouch = lastPointer === 'touch';
    lastPointer = '';
    if (compact && byTouch && !open) {
      open = true;
      return;
    }
    onResetScale();
  }

  function onStep(direction: 1 | -1): void {
    if (compact) open = true;
    onStepScale(direction);
  }

  /** Keyboard focus walked out of the control: put them away. A press
   *  elsewhere is the pointer's version of this, below. */
  function onFocusOut(e: FocusEvent): void {
    if (!open) return;
    const to = e.relatedTarget;
    if (to instanceof Node && groupEl?.contains(to)) return;
    open = false;
  }

  // Put them away again on a press anywhere else. Listening only while they
  // are out, so an idle pane holds no document listener.
  $effect(() => {
    if (!open) return;
    const away = (e: PointerEvent): void => {
      if (groupEl && e.target instanceof Node && groupEl.contains(e.target)) return;
      open = false;
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  });
</script>

<!-- ⚠ IN THE PANE TONE THE DOM ORDER IS − + %, AND THAT IS FOR THE KEYBOARD.
     Bare Tab is the rack-flip key in this app (owner ruling #1629), so the
     only way to walk focus is Shift-Tab, which goes BACKWARDS. Coming back
     from the window buttons it skips the two hidden buttons and lands on the
     number, which brings them out; the next Shift-Tab is then +, and the one
     after is −. With the number first in the DOM neither could be reached.
     They are PLACED − % +, the same as a parked card shows them. -->
{#snippet stepOut()}
  <button
    type="button"
    class="dock-btn"
    class:dock-zoom-step={compact}
    class:dock-zoom-step-out={compact}
    data-testid="dock-zoom-out"
    onclick={() => onStep(-1)}
    disabled={scale <= ZOOM_MIN}
    title={`Zoom out (${wheel})`}
    aria-label="Zoom out"
  >−</button>
{/snippet}
{#snippet stepIn()}
  <button
    type="button"
    class="dock-btn"
    class:dock-zoom-step={compact}
    class:dock-zoom-step-in={compact}
    data-testid="dock-zoom-in"
    onclick={() => onStep(1)}
    disabled={scale >= ZOOM_MAX}
    title={`Zoom in (${wheel})`}
    aria-label="Zoom in"
  >+</button>
{/snippet}
<span
  bind:this={groupEl}
  class="dock-card-zoom"
  class:pane={compact}
  class:open
  class:zoomed={scale !== 1}
  role="group"
  aria-label="Zoom"
  data-testid="dock-zoom"
  data-zoom-open={compact ? (open ? 'true' : 'false') : undefined}
  onpointerdown={(e) => (lastPointer = e.pointerType)}
  onfocusout={onFocusOut}
>
  {@render stepOut()}
  {#if compact}{@render stepIn()}{/if}
  <button
    type="button"
    class="dock-btn dock-zoom-pct"
    data-testid="dock-zoom-reset"
    onclick={onResetClick}
    title={compact ? `Zoom. Click to go back to 100%. ${wheel} zooms too.` : 'Reset zoom to 100%'}
    aria-label="Reset zoom"
  >{Math.round(scale * 100)}%</button>
  {#if !compact}{@render stepIn()}{/if}
</span>

<style>
  .dock-card-zoom {
    display: inline-flex;
    gap: 2px;
    flex: none;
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
  .dock-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .dock-zoom-pct {
    min-width: 40px;
    font-variant-numeric: tabular-nums;
  }

  /* ── PANE TONE ──────────────────────────────────────────────────────────
     Hung under the window buttons (its positioned parent is `.win-ctrls`),
     centred on them, inside the title bar's bottom padding. `position:
     absolute` is the whole point: no width, no height, not a flex item. */
  .pane {
    position: absolute;
    top: calc(100% + 3px);
    left: 50%;
    transform: translateX(-50%);
    gap: 0;
    z-index: 2;
  }
  .pane .dock-btn {
    box-sizing: border-box;
    height: 14px;
    padding: 0 4px;
    border-radius: 4px;
    background: var(--raised2);
    border-color: var(--line2);
    color: var(--faint);
    font-family: var(--f-mono, ui-monospace, 'SF Mono', Menlo, Consolas, monospace);
    font-size: 10px;
    line-height: 12px;
  }
  .pane .dock-zoom-pct {
    position: relative;
    min-width: 36px;
    text-align: center;
  }
  /* A slightly bigger place to press than the 14 px it draws: up to the window
     buttons above and down to the bar's edge below. Drawn nothing. */
  .pane .dock-zoom-pct::after {
    content: '';
    position: absolute;
    /* Up and down only. The number is LAST in the DOM, so anything it spread
       sideways would lie on top of − and + and take their presses. */
    inset: -3px 0;
  }
  /* A pane that is not at 100% says so without being pointed at. */
  .pane.zoomed .dock-zoom-pct {
    color: var(--text);
    border-color: var(--domain);
  }
  .pane .dock-btn:hover:not(:disabled) {
    background: var(--raised2);
    color: var(--text);
    border-color: var(--domain);
  }
  .pane .dock-btn:focus-visible {
    color: var(--text);
    outline: 1px solid var(--domain);
    outline-offset: 0;
  }

  /* − and +: beside the number, touching it, out of its flow. */
  .pane .dock-zoom-step {
    position: absolute;
    top: 0;
    width: 18px;
    padding: 0;
    /* Brighter than the number at rest: these two only show when asked for,
       and a faint − is one thin line. */
    color: var(--text);
    font-size: 11px;
    visibility: hidden;
    opacity: 0;
    /* Hiding waits 160 ms, so a pointer cutting the corner between the number
       and a step button does not lose them. Showing is immediate. */
    transition:
      visibility 0s linear 160ms,
      opacity 80ms linear 80ms;
  }
  .pane .dock-zoom-step-out {
    right: 100%;
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
  }
  .pane .dock-zoom-step-in {
    left: 100%;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }
  /* The ways in: pointing, the keyboard, and `open` (a tap, or a step — see the
     script). `:focus-visible` and not `:focus-within`: a mouse click on the
     NUMBER must not leave the two out after the pointer has gone. */
  .pane:hover .dock-zoom-step,
  .pane:has(:focus-visible) .dock-zoom-step,
  .pane.open .dock-zoom-step {
    visibility: visible;
    opacity: 1;
    transition:
      visibility 0s,
      opacity 60ms linear;
  }
  .pane:hover .dock-zoom-step:disabled,
  .pane:has(:focus-visible) .dock-zoom-step:disabled,
  .pane.open .dock-zoom-step:disabled {
    opacity: 0.35;
  }
  .pane:hover .dock-zoom-pct,
  .pane:has(:focus-visible) .dock-zoom-pct,
  .pane.open .dock-zoom-pct {
    border-radius: 0;
  }
  /* A finger needs more to aim at than a pointer does. */
  @media (pointer: coarse) {
    .pane .dock-zoom-step {
      width: 26px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .pane .dock-zoom-step {
      transition: visibility 0s linear 160ms;
    }
  }
</style>
