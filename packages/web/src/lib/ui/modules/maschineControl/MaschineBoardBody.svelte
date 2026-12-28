<script lang="ts">
  // MASCHINE CONTROL — what the Maschine+ is doing: one line naming the mode,
  // the pad view and the lane, how fast its video screens are going, a way to
  // disconnect, a small copy of each screen (./MaschineScreenThumb), and the
  // download for the Maschine+'s USB stick (./MaschineStickFiles). The knobs, pads and screens follow the modes
  // ($lib/control/maschine/maschine-modes.ts); nothing on the device is
  // assigned by hand any more (owner ruling 2026-12-23).

  import { onMount } from 'svelte';
  import { MASCHINE_SCREENS } from '$lib/graph/maschine-control';
  import {
    maschineCanDisconnect,
    maschineDisconnect,
    maschineFrameRate,
    maschineModeLine,
  } from '$lib/ui/modules/maschine-cell-actions';
  import MaschineScreenThumb from './MaschineScreenThumb.svelte';
  import MaschineStickFiles from './MaschineStickFiles.svelte';
  import { fetchStickManifest, type StickManifest } from './maschine-stick';
  import type { ShellExtensionFullViewBodyProps } from '$lib/ui/workflow/shell-extensions';

  // The shell hands every body its node; this one shows the device, which
  // there is one of, so it does not need it.
  let _props: ShellExtensionFullViewBodyProps = $props();

  const screens = Array.from({ length: MASCHINE_SCREENS }, (_, i) => i);
  let line = $derived(maschineModeLine());
  let fps = $derived(maschineFrameRate());
  let canDisconnect = $derived(maschineCanDisconnect());

  let stick = $state<StickManifest | null | undefined>(undefined);
  onMount(() => {
    void fetchStickManifest().then((m) => (stick = m));
  });
</script>

<div class="mc-board nodrag" data-testid="maschine-control-board" role="group" aria-label="Maschine screens">
  {#if line || canDisconnect}
    <div class="mc-line">
      {#if line}<span data-testid="maschine-control-mode-line">{line}</span>{/if}
      {#if fps !== null}
        <span class="mc-fps" title="Pictures a second on the Maschine screens" data-testid="maschine-control-fps">{fps} fps</span>
      {/if}
      {#if canDisconnect}
        <button
          class="mc-off nodrag"
          type="button"
          data-testid="maschine-control-disconnect"
          onpointerdown={(e) => e.stopPropagation()}
          onclick={maschineDisconnect}>Disconnect</button
        >
      {/if}
    </div>
  {/if}
  <div class="mc-screens">
    {#each screens as s (s)}
      <MaschineScreenThumb screen={s} />
    {/each}
  </div>
  <MaschineStickFiles found={stick} />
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
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: max(0.66rem, var(--text-floor));
    color: var(--text, #e8eaed);
    letter-spacing: 0;
  }
  .mc-fps {
    color: #9aa3b2;
  }
  .mc-off {
    margin-left: auto;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: #9aa3b2;
    text-decoration: underline;
    cursor: pointer;
  }
  .mc-off:hover {
    color: var(--text, #e8eaed);
  }
  .mc-screens {
    display: flex;
    gap: 6px;
  }
</style>
