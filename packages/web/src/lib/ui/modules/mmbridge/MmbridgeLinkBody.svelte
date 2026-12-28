<script lang="ts">
  // The link strip at the head of the MetaModule bridge's full view: one plain
  // sentence, the output picker and two lamps. It shows the link and owns none of
  // it ($lib/metamodule/link does). Numbers stay in the lamps' labels.
  import { StatusLed } from '$lib/ui/controls';
  import { MM_LINK_OFF, mmLinkFor, subscribeMmLink, type MmLinkSnapshot } from '$lib/metamodule/link';
  import { BRIDGE_PATCH_FILE, SYNC_JACKS_PATCH_FILE, SYNC_PATCH_FILE } from '$lib/metamodule/patch-file';
  import {
    mmIsSending,
    mmLinkDetail,
    mmOffersPatch,
    mmPatchDetail,
    mmRampDetail,
    mmShowsRamp,
    mmStatusLine,
  } from './mmbridge-status-model';

  let { nodeId }: { nodeId: string } = $props();

  let snap = $state.raw<MmLinkSnapshot>(MM_LINK_OFF);
  $effect(() => subscribeMmLink(nodeId, (s) => (snap = s)));

  function onPick(event: Event): void {
    mmLinkFor(nodeId)?.choose((event.currentTarget as HTMLSelectElement).value || null);
  }
</script>

<div class="mm-link" data-testid="mmbridge-body-{nodeId}" data-state={snap.state}>
  <p role="status" data-testid="mmbridge-status-{nodeId}">{mmStatusLine(snap)}</p>
  {#if mmOffersPatch(snap)}
    <span class="files">
      <a href="/metamodule/{BRIDGE_PATCH_FILE}" download>Download PT Bridge 1</a>
      <a href="/metamodule/{SYNC_PATCH_FILE}" download>Download PT Sync 1 (video)</a>
      <a href="/metamodule/{SYNC_JACKS_PATCH_FILE}" download>Download PT Sync Jacks 1 (video and voltages)</a>
    </span>
  {/if}
  <div class="row">
    {#if snap.outputs.length > 0}
      <label>
        <span>Output</span>
        <select
          data-testid="mmbridge-port-{nodeId}"
          value={mmIsSending(snap) ? (snap.port?.id ?? '') : ''}
          onchange={onPick}
        >
          <option value="">none</option>
          {#each snap.outputs as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
        </select>
      </label>
    {/if}
    <span class="lamps">
      <StatusLed
        caption="SENDING"
        lit={mmIsSending(snap)}
        detail={mmLinkDetail(snap)}
        testid="mmbridge-led-sending-{nodeId}"
      />
      <StatusLed
        caption="PATCH"
        lit={snap.state === 'connected'}
        detail={mmPatchDetail(snap)}
        testid="mmbridge-led-patch-{nodeId}"
      />
      {#if mmShowsRamp(snap)}
        <StatusLed
          caption="RAMP"
          lit={snap.ramp === true}
          detail={mmRampDetail(snap)}
          testid="mmbridge-led-ramp-{nodeId}"
        />
      {/if}
    </span>
  </div>
</div>

<style>
  .mm-link {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 10px;
    border: 1px solid var(--border, #333);
    border-radius: 3px;
    background: var(--panel, #1b1b1b);
    font-size: 11px;
    line-height: 1.4;
  }
  p {
    margin: 0;
    /* Wraps to the width of the jack rows below; never makes the plate wider. */
    width: 0;
    min-width: 100%;
    color: var(--text);
  }
  a {
    color: inherit;
  }
  .row,
  .files,
  label,
  .lamps {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .files,
  .row {
    flex-wrap: wrap;
    row-gap: 6px;
  }
  label {
    gap: 6px;
    color: var(--text-dim);
  }
  select {
    max-width: 22ch;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border, #333);
    border-radius: 3px;
    font: inherit;
    padding: 2px 4px;
  }
</style>
