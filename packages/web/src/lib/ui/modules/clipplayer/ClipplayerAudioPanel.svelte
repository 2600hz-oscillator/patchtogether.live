<script lang="ts">
  // ClipplayerAudioPanel — the selected clip's AUDIO TAKE, on the EDIT tab.
  //
  // Mounted by `ClipplayerNotePanel` and by nothing else, and only when the
  // clip has a take. It paints three things (owner-accepted design, 2026-12-19):
  //
  //   · PLAYS: Notes | Audio take — which of the clip's two layers sounds. The
  //     switch is locked while the lane is armed or recording into this clip,
  //     because the recorder regenerates the notes for the capture.
  //   · a routing chip, "→ MIXMSTRS n": a lane's audio always leaves on the
  //     mixer channel with the lane's number. The longer explanation is the
  //     chip's tooltip.
  //   · the take's waveform.
  //
  // A sentence appears only when something is wrong: there is no mixer in the
  // rack, or this device cannot load the take.
  //
  // What used to sit here and does not any more: the LANE / SLOT dropdowns
  // (click a pad, or use ‹ › in the editor's clip bar), a second Now / Queue
  // pair (the clip bar has the face's only one), three sentences of routing
  // prose (the chip), and RECORD AUDIO / REPLACE TAKE with its confirm and its
  // status line — recording is the Audio Recorder tab's job, on the lane's arm
  // button. Nothing here arms, records or replaces a take.

  import './_clipplayer-face.css';
  import { untrack } from 'svelte';
  import { patch } from '$lib/graph/store';
  import { nodeVersion, nodesStructuralVersion } from '$lib/graph/node-versions.svelte';
  import { useEngine } from '$lib/audio/engine-context';
  import type { AudioEngine } from '$lib/audio/engine';
  import { getClipAudioBuffer } from '$lib/audio/clip-audio-cache';
  import {
    audioRecState,
    clipPlaybackIsRecorded,
    laneOf,
    laneRecArm,
    readClip,
    readClipAudio,
    type ClipPlayerData,
  } from '$lib/audio/modules/clip-types';
  import { clipplayerSelectedClip } from './clipplayer-face-selection.svelte';
  import { setClipplayerClipLive } from './clipplayer-face-actions';

  let { nodeId }: { nodeId: string } = $props();
  const engine = useEngine();
  let live = $derived.by(() => ({
    v: nodeVersion(nodeId),
    data: patch.nodes[nodeId]?.data as ClipPlayerData | undefined,
  }));
  let index = $derived(clipplayerSelectedClip(nodeId));
  let lane = $derived(laneOf(index));
  let clip = $derived((live.v, readClip(live.data, index)));
  let take = $derived((live.v, readClipAudio(live.data, index)));
  let recorded = $derived((live.v, clipPlaybackIsRecorded(live.data, index)));
  let rec = $derived((live.v, audioRecState(live.data, lane)));
  let armed = $derived((live.v, laneRecArm(live.data, lane)));
  /** The source switch is locked while the recorder owns this lane. */
  let locked = $derived(armed || !!rec);
  const LOCKED = 'Locked while this lane is armed or recording. Disarm it on the Audio Recorder tab.';
  let peaks = $state<number[]>([]);
  let mediaState = $state<'loading' | 'ready' | 'unavailable' | 'stopped'>('stopped');
  let mediaKey = $derived(take ? `${take.mediaId}:${take.takeAt}` : '');
  let mixer = $derived.by(() => {
    void nodesStructuralVersion();
    return Object.values(patch.nodes).find((n) => n?.type === 'mixmstrs');
  });

  $effect(() => {
    void mediaKey;
    const selected = untrack(() => take);
    const e = engine.get();
    peaks = [];
    if (!selected) return;
    if (!e?.hasDomain('audio')) {
      mediaState = 'stopped';
      return;
    }
    mediaState = 'loading';
    let cancelled = false;
    void getClipAudioBuffer(e.getDomain<AudioEngine>('audio').ctx, selected)
      .then((buffer) => {
        if (cancelled) return;
        if (!buffer) {
          mediaState = 'unavailable';
          return;
        }
        const left = buffer.getChannelData(0);
        const right = buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1));
        const bins = 96;
        peaks = Array.from({ length: bins }, (_, i) => {
          let peak = 0;
          const end = Math.floor(((i + 1) * left.length) / bins);
          for (let j = Math.floor((i * left.length) / bins); j < end; j++) {
            peak = Math.max(peak, Math.abs(left[j]!), Math.abs(right[j]!));
          }
          return Math.min(1, peak);
        });
        mediaState = 'ready';
      })
      .catch(() => {
        if (!cancelled) mediaState = 'unavailable';
      });
    return () => {
      cancelled = true;
    };
  });
</script>

{#if take}
  <div class="take" data-testid="clipplayer-audio-panel" data-clip-kind={clip?.kind ?? 'empty'}>
    <div class="cpf-row" role="group" aria-label="Clip playback source">
      <span class="cpf-cap dim">PLAYS</span>
      <span class="cpf-seg">
        <button
          class:on={!recorded}
          aria-pressed={!recorded}
          disabled={clip?.kind !== 'note' || locked}
          title={clip?.kind !== 'note'
            ? 'This clip is an audio take only; it has no notes to play'
            : locked
              ? LOCKED
              : 'Play this clip’s notes through the lane’s instrument. The take is kept.'}
          data-testid="clipplayer-source-notes"
          onclick={() => setClipplayerClipLive(nodeId, index, true)}>NOTES</button
        >
        <button
          class:on={recorded}
          aria-pressed={recorded}
          disabled={locked}
          title={locked ? LOCKED : 'Play this clip’s recorded audio take instead of its notes'}
          data-testid="clipplayer-source-recorded"
          onclick={() => setClipplayerClipLive(nodeId, index, false)}>AUDIO TAKE</button
        >
      </span>
      <span class="cpf-sp"></span>
      {#if mixer}
        <span
          class="route"
          title={`Lane ${lane + 1} records from and plays back on MIXMSTRS channel ${lane + 1}. Keep the instrument patched: Notes / Audio take only picks which of the two this clip plays.`}
          data-testid="clipplayer-take-route">→ MIXMSTRS {lane + 1}</span
        >
      {/if}
    </div>
    <div
      class="waveform"
      role="img"
      aria-label={mediaState === 'ready' ? 'Recorded stereo waveform' : `Audio preview ${mediaState}`}
      data-media-state={mediaState}
    >
      {#if mediaState === 'ready'}
        {#each peaks as peak}<span style:height={`${Math.max(1, peak * 100)}%`}></span>{/each}
      {:else}
        <span class="media-message"
          >{mediaState === 'loading'
            ? 'Loading take…'
            : mediaState === 'unavailable'
              ? 'Audio unavailable on this device'
              : 'Enable audio to preview this take'}</span
        >
      {/if}
    </div>
    {#if !mixer}
      <div class="cpf-msg live" role="status" data-testid="clipplayer-take-problem">
        No MIXMSTRS in this rack, so this take has no mixer channel. Add one to hear it there. Until
        then it still plays from the clip player’s audio L/R outputs.
      </div>
    {/if}
  </div>
{/if}

<style>
  /* The take sits under the piano roll at the roll's own width. `contain`
     keeps a long sentence from widening the faceplate: it wraps instead. */
  .take {
    display: grid;
    gap: 5px;
    width: 100%;
    min-width: 0;
    contain: inline-size;
    padding-top: 6px;
    border-top: 1px solid var(--border, #2c3037);
  }
  .take > :global(.cpf-row) {
    margin-bottom: 0;
  }
  .route {
    font: 600 max(9.5px, var(--text-floor)) var(--mono);
    letter-spacing: 0;
    color: var(--ink-faint);
    white-space: nowrap;
  }
  .waveform {
    height: 44px;
    display: flex;
    align-items: center;
    gap: 1px;
    padding: 4px;
    border: 1px solid var(--border, #2c3037);
    border-radius: 4px;
    background: var(--module-bg-deep, #0a0c0f);
  }
  .waveform > span {
    flex: 1;
    min-width: 1px;
    background: #9a6ce0;
  }
  .waveform > .media-message {
    background: none;
    text-align: center;
    font: 500 10.5px var(--font);
    color: #9aa2ad;
  }
</style>
