<script lang="ts">
  // MASCHINE CONTROL — what the Maschine+ is doing: one line naming the mode,
  // the pad view and the lane, and a small copy of each screen
  // (./MaschineScreenThumb). The knobs, pads and screens follow the modes
  // ($lib/control/maschine/maschine-modes.ts); nothing on the device is
  // assigned by hand any more (owner ruling 2026-12-23).

  import { MASCHINE_SCREENS } from '$lib/graph/maschine-control';
  import { maschineModeLine } from '$lib/ui/modules/maschine-cell-actions';
  import MaschineScreenThumb from './MaschineScreenThumb.svelte';
  import type { ShellExtensionFullViewBodyProps } from '$lib/ui/workflow/shell-extensions';

  // The shell hands every body its node; this one shows the device, which
  // there is one of, so it does not need it.
  let _props: ShellExtensionFullViewBodyProps = $props();

  const screens = Array.from({ length: MASCHINE_SCREENS }, (_, i) => i);
  let line = $derived(maschineModeLine());
</script>

<div class="mc-board nodrag" data-testid="maschine-control-board" role="group" aria-label="Maschine screens">
  {#if line}
    <div class="mc-line" data-testid="maschine-control-mode-line">{line}</div>
  {/if}
  <div class="mc-screens">
    {#each screens as s (s)}
      <MaschineScreenThumb screen={s} />
    {/each}
  </div>
</div>

<style>
  .mc-board {
    display: flex;
    flex-direction: column;
    gap: 4px;
    box-sizing: border-box;
    width: max-content;
    max-width: 100%;
  }
  .mc-line {
    font-size: 0.66rem;
    color: var(--text, #e8eaed);
    letter-spacing: 0.02em;
    pointer-events: none;
  }
  .mc-screens {
    display: flex;
    gap: 6px;
  }
</style>
