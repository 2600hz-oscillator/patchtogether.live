<script lang="ts">
  // A small copy of one Maschine screen (owner ruling 2026-12-22, "Yes, add
  // it"): the exact picture last sent to the device, or a rough drawing of the
  // title and legends it shows (four, or all eight in two rows). Dark while not
  // connected, and says so.
  //
  // The session ($lib/ui/modules/maschine-cell-actions) keeps what each screen
  // was sent whether or not this is mounted; this only reads it. The picture is
  // an <img> of the sent JPEG bytes, not a drawing surface: it shows what went
  // out, byte for byte, and costs the face nothing while the box is dark.

  import { maschineScreenView } from '$lib/ui/modules/maschine-cell-actions';
  import { screenThumbName } from './maschine-board-model';

  let { screen }: { screen: number } = $props();

  let view = $derived(maschineScreenView(screen));
  const hex = (c: string | null | undefined) => (c ? (c.startsWith('#') ? c : `#${c}`) : undefined);

  // One object URL per sent frame, released when the next one replaces it.
  let url = $state<string | null>(null);
  $effect(() => {
    void view.frameNo;
    const jpeg = view.jpeg;
    if (!jpeg) {
      url = null;
      return;
    }
    const made = URL.createObjectURL(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }));
    url = made;
    return () => URL.revokeObjectURL(made);
  });
</script>

<div
  class="mc-thumb"
  data-testid={`maschine-control-screen-thumb-${screen}`}
  data-kind={view.kind}
  role="img"
  aria-label={screenThumbName(screen, view.kind, view.title)}
>
  {#if view.kind === 'frame' && url}
    <img class="mc-thumb-pic" src={url} alt="" draggable="false" />
  {:else if view.kind === 'legends'}
    <div class="mc-thumb-title" style:color={hex(view.accentHex)} aria-hidden="true">{view.title}</div>
    <div class="mc-thumb-legends" class:two={view.rows === 2} aria-hidden="true">
      {#each view.legends as l, i (i)}
        <div class="mc-thumb-lg" style:--c={hex(l?.colorHex)}>
          <b>{l?.label || '\u00a0'}</b>{l?.text || '\u00a0'}
        </div>
      {/each}
    </div>
  {:else if view.kind === 'dark'}
    <div class="mc-thumb-off" aria-hidden="true">Not connected</div>
  {/if}
  {#if view.overlay}
    <div class="mc-thumb-overlay" style:color={hex(view.accentHex)} data-testid={`maschine-control-screen-overlay-${screen}`}>
      {view.overlay}
    </div>
  {/if}
</div>

<style>
  .mc-thumb {
    width: 216px;
    height: 122px;
    border-radius: 3px;
    background: #000;
    border: 1px solid #2a3040;
    position: relative;
    overflow: hidden;
    pointer-events: none;
  }
  .mc-thumb-pic {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .mc-thumb-off {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 10px;
    color: #9aa3b2;
  }
  .mc-thumb-title {
    position: absolute;
    top: 3px;
    left: 6px;
    right: 6px;
    font-size: 10px;
    font-weight: 600;
    color: #e8eaed;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mc-thumb-legends {
    position: absolute;
    inset: 16px 0 0 0;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    align-items: end;
    padding: 6px;
    gap: 4px;
  }
  .mc-thumb-legends.two {
    align-items: center;
  }
  .mc-thumb-overlay {
    position: absolute;
    left: 10%;
    right: 10%;
    top: 38%;
    padding: 4px 0;
    text-align: center;
    font-size: 13px;
    font-weight: 700;
    background: #1c1c24;
    border-top: 2px solid currentColor;
    white-space: nowrap;
    overflow: hidden;
  }
  .mc-thumb-lg {
    min-width: 0;
    font-size: max(9px, var(--text-floor));
    color: #e8eaed;
    border-top: 3px solid var(--c, #555);
    padding-top: 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mc-thumb-lg b {
    display: block;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
