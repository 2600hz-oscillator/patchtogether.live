<script lang="ts">
  // A small copy of one Maschine screen (owner ruling 2026-12-22, "Yes, add
  // it"): the exact picture last sent to the device, or a rough drawing of the
  // four legends it shows. Dark while not connected.
  //
  // The session ($lib/ui/modules/maschine-cell-actions) keeps what each screen
  // was sent whether or not this is mounted; this only reads it. The picture is
  // an <img> of the sent JPEG bytes, not a drawing surface: it shows what went
  // out, byte for byte, and costs the face nothing while the box is dark.

  import { maschineScreenView } from '$lib/ui/modules/maschine-cell-actions';
  import { screenThumbName } from './maschine-board-model';

  let { screen }: { screen: number } = $props();

  let view = $derived(maschineScreenView(screen));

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
    <div class="mc-thumb-legends" aria-hidden="true">
      {#each view.legends as l, i (i)}
        <div class="mc-thumb-lg" style:--c={l ? `#${l.colorHex}` : undefined}>
          <b>{l?.label || '\u00a0'}</b>{l?.text || '\u00a0'}
        </div>
      {/each}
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
  .mc-thumb-legends {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    align-items: end;
    padding: 6px;
    gap: 4px;
  }
  .mc-thumb-lg {
    min-width: 0;
    font-size: 9px;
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
