<script lang="ts">
  // ClipplayerArmPanel — the clip player's AUDIO RECORDER tab.
  //
  // It is the `clipplayer-auto-arm` family's cell, and that family's eight ◉
  // automation arms are still here. Around them sits everything else a player
  // arms per lane (owner-accepted design, 2026-12-19): the audio recorder comes
  // first, the automation recorder is a card underneath.
  //
  // TWO RECORDERS, AND THE TAB KEEPS THEM APART.
  //   AUDIO  (red ●)  records a lane's MIXMSTRS channel into a clip, as that
  //                    clip's audio take. One loop, or until you stop.
  //   AUTO   (teal ◉) records knob moves of the modules assigned to a lane into
  //                    whatever note clip is playing there, overdubbing each loop.
  // Each keeps its own field in `node.data`, its own colour and its own row.
  //
  // WHERE A TAKE LANDS is the CLIP row, and it shows the slot the recorder
  // will really use (`recorderLaneTargets`): the lane's selected slot, which a
  // pad click on the Play tab aims, frozen once the lane is armed.
  //
  // ARMING OVER A TAKE ASKS FIRST. This is the old "Replace take…" button,
  // merged into the lane's arm: the question names the take it is about, and
  // the answer is refused if that take changed in between.
  //
  // AN ARM IS NEVER DISABLED. Pressing one on a lane with no clip to record
  // into writes nothing and says why on the status line; a dead button would
  // say nothing. A refused arm (armed, and the recorder will not take it)
  // paints amber and carries its reason in its title and accessible name.
  //
  // NO POLL HERE. The three lamps read the header's one per-frame reading
  // through `clipplayerDeckLive`. Two of those engine reads consume a flag, so
  // a second reader would steal it from the first.
  //
  // The arms are single-writer per lane: arming stamps this client's id, so
  // two collaborators can record two different lanes and never the same one.

  import './_clipplayer-face.css';
  import { patch } from '$lib/graph/store';
  import { nodeVersion, nodesStructuralVersion } from '$lib/graph/node-versions.svelte';
  import type { ModuleNode } from '$lib/graph/types';
  import { CLIP_LANES, type ClipPlayerData } from '$lib/audio/modules/clip-types';
  import { reEnableAllFor } from '$lib/audio/automation-touch';
  import { nodeClipRecorder } from '../node-clip-recorder-registry.svelte';
  import { clipplayerLaneViews } from './clipplayer-face-model';
  import {
    toggleClipplayerLaneArm,
    toggleClipplayerLaneRecArm,
    toggleClipplayerLaneRecMode,
  } from './clipplayer-face-actions';
  import { clipplayerSelectedSlotForLane } from './clipplayer-face-selection.svelte';
  import {
    clipplayerAudioFeedback,
    setClipplayerAudioFeedback,
  } from './clipplayer-audio-feedback.svelte';
  import { clipplayerDeckLive } from './clipplayer-deck-live.svelte';
  import {
    recorderArmIntent,
    recorderAssignedDetail,
    recorderLaneTargets,
    recorderReplaceStillValid,
    recorderStatus,
    type RecorderPendingReplace,
  } from './clipplayer-recorder-model';

  interface Props {
    nodeId: string;
  }
  let { nodeId }: Props = $props();

  // The version rides in the result: `patch.nodes[id]` is a stable proxy, so a
  // derived that returned it bare would never look changed.
  let live = $derived.by(() => ({
    v: nodeVersion(nodeId),
    d: (patch.nodes[nodeId] as ModuleNode | undefined)?.data as ClipPlayerData | undefined,
  }));

  // The recorder hands back the same frozen array until a refusal is raised or
  // retired, so this re-projects on a change and not on every 50 ms pump.
  let recRefusals = $derived(nodeClipRecorder.laneRefusals(nodeId));
  let lanes = $derived.by(() => {
    // A deleted module must leave the assigned count at once, not on the next
    // write to this node.
    void nodesStructuralVersion();
    return clipplayerLaneViews(live.d, (mid) => !!patch.nodes[mid], recRefusals);
  });

  let selectedSlots = $derived(
    Array.from({ length: CLIP_LANES }, (_, lane) => clipplayerSelectedSlotForLane(nodeId, lane)),
  );
  let targets = $derived(recorderLaneTargets(live.d, selectedSlots));

  // What the last press was refused for. Shared with the Launchpad and Push,
  // which arm the same lanes and read the same sentence.
  let message = $derived(clipplayerAudioFeedback(nodeId));
  let status = $derived(recorderStatus(lanes, targets, live.d, message));

  // The open "replace this take?" question, if any. It closes by itself when
  // the take it asks about is no longer the lane's target.
  let asked = $state<RecorderPendingReplace | null>(null);
  let pending = $derived(
    asked && recorderReplaceStillValid(asked, targets[asked.lane]) ? asked : null,
  );

  function onArm(lane: number) {
    const target = targets[lane];
    if (target && target.takeMediaId !== null && recorderArmIntent(target) === 'ask-replace') {
      asked = { lane, index: target.index, mediaId: target.takeMediaId };
      setClipplayerAudioFeedback(nodeId, '');
      return;
    }
    asked = null;
    setClipplayerAudioFeedback(nodeId, toggleClipplayerLaneRecArm(nodeId, lane) ?? '');
  }

  function confirmReplace() {
    const q = asked;
    asked = null;
    if (!q) return;
    if (!recorderReplaceStillValid(q, targets[q.lane])) {
      setClipplayerAudioFeedback(nodeId, 'That take changed. Arm the lane again.');
      return;
    }
    setClipplayerAudioFeedback(nodeId, toggleClipplayerLaneRecArm(nodeId, q.lane, q.mediaId) ?? '');
  }

  let deck = $derived(clipplayerDeckLive(nodeId));
  let assignedTotal = $derived(lanes.reduce((n, l) => n + l.assigned, 0));
  let assignedDetail = $derived(recorderAssignedDetail(lanes.map((l) => l.assigned)));
  let writing = $derived(deck.writingLanes.length > 0);
  let writingDetail = $derived(
    writing
      ? `${deck.writingLanes.length === 1 ? 'lane' : 'lanes'} ${deck.writingLanes
          .map((l) => l + 1)
          .join(', ')} writing automation into the playing clip`
      : 'no lane is recording automation',
  );
</script>

<div class="recorder" data-testid="clipplayer-face-recorder">
  <!-- The heading is as wide as the grid under it, not as wide as the card
       further down, so its right-hand caption ends where lane 8 ends. -->
  <div class="audio">
  <div class="cpf-row heading">
    <span class="cpf-cap">Audio recorder</span>
    <span class="cpf-sp"></span>
    <span class="cpf-cap dim">Mixer channel → clip</span>
  </div>

  <div class="cpf-grid" role="group" aria-label="audio recorder, one column per lane">
    <span></span>
    {#each lanes as l (l.lane)}
      <span class="cpf-chip" style={`--lane-color:${l.color}`}>{l.lane + 1}</span>
    {/each}

    <span class="cpf-lab">Clip</span>
    {#each targets as t (t.lane)}
      <span
        class="cpf-cell ghost target"
        class:has={t.hasClip}
        role="img"
        aria-label={t.hasClip
          ? `lane ${t.lane + 1} records into slot ${t.slot + 1}${
              t.takeMediaId !== null ? ', which already holds a take' : ''
            }`
          : `lane ${t.lane + 1} has no clip in slot ${t.slot + 1} to record into`}
        title={t.hasClip
          ? `Lane ${t.lane + 1} records into slot ${t.slot + 1}${
              t.takeMediaId !== null ? ' — it already holds a take, so arming asks before replacing it' : ''
            }. Click a pad on the Play tab to aim the lane at another clip.`
          : `Lane ${t.lane + 1}, slot ${t.slot + 1} is empty. Click a pad that holds a clip on the Play tab to aim the lane at it.`}
        data-lane={t.lane}
        data-slot={t.slot}
        data-has-clip={t.hasClip ? '1' : '0'}
        data-has-take={t.takeMediaId !== null ? '1' : '0'}
        data-testid={`clipplayer-rec-target-${t.lane}`}
        >{#if t.hasClip}S{t.slot + 1}{#if t.takeMediaId !== null}<span class="take" aria-hidden="true">A</span
            >{/if}{:else}–{/if}</span
      >
    {/each}

    <span class="cpf-lab">Audio</span>
    {#each lanes as l (l.lane)}
      <button
        class="cpf-cell rec rec-arm"
        class:on={l.recArmed}
        class:live={l.recPhase === 'recording' || l.recPhase === 'stopping'}
        class:refused={l.recRefusal !== null}
        class:empty={!l.recArmed && l.recPhase === 'idle' && !targets[l.lane]?.hasClip}
        aria-pressed={l.recArmed}
        title={l.recRefusal !== null
          ? `NOT recording — ${l.recRefusal}. Tap to disarm.`
          : `Record into channel ${l.lane + 1}'s SELECTED clip — ${
              l.recMode === 'endless'
                ? 'ENDLESS: tap again to finish at the current loop end; stopping transport keeps only completed whole loops'
                : 'CLIP: records exactly one loop, then stops'
            }. Can be armed while stopped — recording starts when the transport plays.`}
        aria-label={`channel ${l.lane + 1} audio record${
          l.recRefusal !== null ? ` — refused: ${l.recRefusal}` : ''
        }`}
        data-lane={l.lane}
        data-rec-phase={l.recPhase}
        data-rec-refusal={l.recRefusal ?? undefined}
        data-testid={`clipplayer-rec-arm-${l.lane}`}
        onclick={() => onArm(l.lane)}
      ></button>
    {/each}

    <span class="cpf-lab">Length</span>
    {#each lanes as l (l.lane)}
      <button
        class="cpf-cell rec-mode"
        class:endless={l.recMode === 'endless'}
        title={`Channel ${l.lane + 1} record length — CLIP records exactly one loop; ENDLESS records whole loops until you tap record again or the transport stops`}
        aria-label={`channel ${l.lane + 1} record mode ${l.recMode === 'endless' ? 'endless' : 'clip'}`}
        data-lane={l.lane}
        data-rec-mode={l.recMode}
        data-testid={`clipplayer-rec-mode-${l.lane}`}
        disabled={l.recArmed || l.recPhase !== 'idle'}
        onclick={() => toggleClipplayerLaneRecMode(nodeId, l.lane)}
        >{l.recMode === 'endless' ? '∞' : '1'}</button
      >
    {/each}
  </div>
  </div>

  {#if pending}
    <div class="replace" role="group" aria-label="Confirm audio replacement" data-lane={pending.lane}>
      <span
        >Lane {pending.lane + 1} already has a take in this clip. Replace it? Notes and automation
        stay, and the old take stays until the new one is saved.</span
      >
      <span class="cpf-row answers">
        <button class="cpf-btn rec on" data-testid="clipplayer-confirm-replace" onclick={confirmReplace}
          >REPLACE AND ARM</button
        >
        <button class="cpf-btn" data-testid="clipplayer-cancel-replace" onclick={() => (asked = null)}
          >CANCEL</button
        >
      </span>
    </div>
  {/if}

  <div
    class="cpf-msg status"
    class:live={status.tone === 'live'}
    class:warn={status.tone === 'warn'}
    role="status"
    aria-live="polite"
    data-tone={status.tone}
    data-testid="clipplayer-record-status"
  >
    {status.text}
  </div>

  <div class="cpf-card flush" role="group" aria-label="automation recorder">
    <h4>Automation recorder</h4>
    <div
      class="cpf-grid"
      data-testid="clipplayer-face-arm-row"
      role="group"
      aria-label="channel automation arm"
    >
      <span></span>
      {#each lanes as l (l.lane)}
        <span class="cpf-chip" style={`--lane-color:${l.color}`}>{l.lane + 1}</span>
      {/each}
      <span class="cpf-lab auto">Auto</span>
      {#each lanes as l (l.lane)}
        <button
          class="cpf-cell auto lane-arm"
          class:on={l.armed}
          aria-pressed={l.armed}
          aria-label={`lane ${l.lane + 1} automation arm`}
          title={l.armed
            ? `Lane ${l.lane + 1} automation ARMED (continuous overdub) — records assigned controls from screen / MIDI / Electra and supported active CV bridges into the playing note clip; human touch takes over a param until re-enabled. Click to disarm.`
            : `Arm lane ${l.lane + 1} automation (CLIP RECORD) — punches in at its playing clip's next loop start; assign modules via the module menu → Assign to automation lane.`}
          data-lane={l.lane}
          data-armed={l.armed ? '1' : '0'}
          data-testid={`clipplayer-auto-arm-${l.lane}`}
          onclick={() => toggleClipplayerLaneArm(nodeId, l.lane)}>◉</button
        >
      {/each}
    </div>

    <div class="cpf-row lamps" role="group" aria-label="automation status">
      <span
        class="lamp"
        role="img"
        aria-label={`assigned: ${assignedDetail}`}
        title={assignedDetail}
        data-lit={assignedTotal > 0 ? '1' : '0'}
        data-count={assignedTotal}
        data-testid={`clipplayer-auto-assigned-${nodeId}`}
      >
        <span class="cpf-led" class:g={assignedTotal > 0} aria-hidden="true"></span>
        <span class="cpf-cap" class:dim={assignedTotal === 0}>{assignedTotal} assigned</span>
      </span>
      <span
        class="lamp"
        role="img"
        aria-label={`writing: ${writingDetail}`}
        title={writingDetail}
        data-lit={writing ? '1' : '0'}
        data-testid={`clipplayer-auto-writing-${nodeId}`}
      >
        <span class="cpf-led" class:t={writing} aria-hidden="true"></span>
        <span class="cpf-cap" class:dim={!writing}>Writing</span>
      </span>
      <span
        class="lamp"
        role="img"
        aria-label={deck.capFull
          ? 'full: track cap reached — this clip already automates the maximum number of controls; the existing tracks keep recording, the over-cap control is not captured'
          : 'full: the recording clip is under its automation track cap'}
        title={deck.capFull
          ? 'Track cap reached — this clip already automates the maximum number of controls; the existing tracks keep recording, the over-cap control is not captured'
          : 'The recording clip is under its automation track cap'}
        data-lit={deck.capFull ? '1' : '0'}
        data-testid={`clipplayer-auto-cap-${nodeId}`}
      >
        <span class="cpf-led" class:warn={deck.capFull} aria-hidden="true"></span>
        <span class="cpf-cap" class:dim={!deck.capFull}>Full</span>
      </span>
      <span class="cpf-sp"></span>
      <button
        class="cpf-btn auto"
        class:on={deck.overridden}
        disabled={!deck.overridden}
        aria-label="re-enable automation"
        title={deck.overridden
          ? 'A grabbed control is overriding automation playback (live wins) — click to re-enable all'
          : 'Nothing is overriding automation playback'}
        data-testid={`clipplayer-auto-override-${nodeId}`}
        onclick={() => reEnableAllFor(nodeId)}>RESUME</button
      >
    </div>
  </div>
</div>

<style>
  /* The whole tab is as wide as the lane grid, so its rows line up with the
     launch grid's columns on the Play tab. The sentences below the grid wrap
     to that width instead of widening it. */
  .recorder {
    display: grid;
    width: max-content;
    max-width: 100%;
  }
  .audio {
    display: grid;
    width: max-content;
  }
  .heading {
    margin-bottom: 6px;
  }
  .status,
  .replace {
    width: 0;
    min-width: 100%;
    box-sizing: border-box;
  }

  /* WHERE THE TAKE LANDS. Solid when there is a clip to record into, the
     shared dashed ghost when there is not. */
  .target {
    position: relative;
    font: 600 max(9px, var(--text-floor)) var(--mono);
    font-variant-numeric: tabular-nums;
  }
  .target.has {
    border-style: solid;
    color: #c9cfd8;
  }
  /* The clip already holds a take: the same purple the pad's border uses. */
  .target .take {
    margin-left: 1px;
    font-size: max(6.5px, var(--text-floor));
    font-weight: 800;
    line-height: 1;
    align-self: flex-start;
    padding-top: 3px;
    color: #c59af5;
  }

  /* THE RECORD GLYPH is a drawn dot, not a font ●, so it is the same size on
     every capture host. Dim red at rest, so the button reads as RECORD before
     it is pressed. */
  .rec-arm.cpf-cell {
    color: rgb(226 83 108 / 0.7);
  }
  .rec-arm::before {
    content: '';
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
  }
  /* Nothing to record into yet. Still pressable: the press says why. */
  .rec-arm.cpf-cell.empty {
    opacity: 0.35;
  }
  /* ARMED is a steady red, RECORDING pulses. A different red from the teal
     automation arm on purpose: two recorders that looked alike and are not is
     the confusion the separate rows exist to prevent. */
  .rec-arm.cpf-cell.on {
    background: #c0304a;
    border-color: #e2536c;
    color: #fff;
  }
  .rec-arm.cpf-cell.live {
    background: #ff3b30;
    border-color: #fff;
    color: #fff;
    animation: cpf-rec-blink 0.5s steps(2, end) infinite;
  }
  /* REFUSED — armed, asked, not accepted. Amber, a third colour: armed red
     says "will record when it plays", pulsing red says "recording", and
     neither is true here. Declared last so it wins over both. Steady, because
     it is a warning and not an activity light. */
  .rec-arm.cpf-cell.refused {
    background: #b8730f;
    border-color: #ffb547;
    color: #1a1200;
    animation: none;
  }
  @keyframes cpf-rec-blink {
    50% {
      opacity: 0.45;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .rec-arm.cpf-cell.live {
      animation: none;
    }
  }

  .rec-mode {
    font-variant-numeric: tabular-nums;
  }
  .rec-mode.cpf-cell.endless {
    color: #fff;
    border-color: rgb(255 255 255 / 0.45);
  }

  .lane-arm {
    font-size: 11px;
    line-height: 1;
  }

  /* The replace question: a bordered block, so it cannot be read as part of
     the status line under it. */
  .replace {
    display: grid;
    gap: 6px;
    margin-top: 6px;
    padding: 7px 8px;
    border: 1px solid #ba6a7d;
    border-radius: 5px;
    font: 500 10.5px var(--font);
    line-height: 1.35;
    color: #ffd9da;
    white-space: normal;
  }
  .answers {
    margin: 0;
  }

  .status.warn {
    color: #ffb547;
  }

  .lamps {
    margin: 7px 0 0;
    gap: 9px;
  }
  .lamp {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  /* FULL is a fault, so its lamp is amber rather than green or teal. */
  .cpf-led.warn {
    background: #ffb347;
    border-color: #ffb347;
    box-shadow: 0 0 6px rgb(255 179 71 / 0.6);
  }
</style>
