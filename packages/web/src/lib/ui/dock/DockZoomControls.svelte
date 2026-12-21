<script lang="ts">
  // DockZoomControls — the `− 100% +` trio, ONE component for both places it
  // appears: a parked card's header (DockCardHost) and a pane's title bar
  // (DockFullView). Same buttons, same testids, same limits; `tone` only picks
  // which of the two headers the buttons are dressed to sit in.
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
</script>

<span class="dock-card-zoom" class:pane={tone === 'pane'} role="group" aria-label="Zoom">
  <button
    type="button"
    class="dock-btn"
    data-testid="dock-zoom-out"
    onclick={() => onStepScale(-1)}
    disabled={scale <= ZOOM_MIN}
    title="Zoom out (Cmd/Ctrl+wheel)"
    aria-label="Zoom out"
  >−</button>
  <button
    type="button"
    class="dock-btn dock-zoom-pct"
    data-testid="dock-zoom-reset"
    onclick={onResetScale}
    title="Reset zoom to 100%"
    aria-label="Reset zoom"
  >{Math.round(scale * 100)}%</button>
  <button
    type="button"
    class="dock-btn"
    data-testid="dock-zoom-in"
    onclick={() => onStepScale(1)}
    disabled={scale >= ZOOM_MAX}
    title="Zoom in (Cmd/Ctrl+wheel)"
    aria-label="Zoom in"
  >+</button>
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
    font-size: 0.65rem;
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

  /* PANE TONE — dressed like the title bar's own window buttons (26 px tall,
     the kit's raised fill) so the trio reads as part of that row. */
  .pane {
    gap: 3px;
  }
  .pane .dock-btn {
    height: 26px;
    min-width: 26px;
    padding: 0 6px;
    border-radius: 6px;
    background: var(--raised2);
    border-color: var(--line2);
    color: var(--dim);
    font-family: var(--f-mono, ui-monospace, 'SF Mono', Menlo, Consolas, monospace);
    font-size: 11px;
    line-height: 1;
  }
  .pane .dock-btn:hover:not(:disabled) {
    background: var(--raised2);
    color: var(--text);
    border-color: var(--domain);
  }
  .pane .dock-zoom-pct {
    min-width: 46px;
  }
</style>
