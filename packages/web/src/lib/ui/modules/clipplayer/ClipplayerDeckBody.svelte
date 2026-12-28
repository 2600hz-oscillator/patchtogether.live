<script lang="ts">
  // ClipplayerDeckBody — the clip player's `fullViewBody`: THE HEADER that stays
  // on screen above all five tabs (play / edit / audio recorder / arrange /
  // setup).
  //
  // OWNER-ACCEPTED REDESIGN, 2026-12-19 ("i accept all your proposals on that we
  // can build it", on the design page for this face). Before it, this body
  // drew four rows above every tab: transport, two song recorders that both
  // read SES, and an automation status row. Now it is ONE transport row and ONE
  // lamp strip, and everything else moved to the tab it belongs to:
  //
  //   · RST and the monome GRID bind  → Setup › Devices
  //   · ■ ALL                         → Play, the corner of the stop row
  //   · SES/ARR, RPL/OVR, ARR ⤢       → Arrange
  //   · the printed-song row          → Arrange › Print
  //   · ASSIGNED / REC / MAX lamps and the override button
  //                                   → Audio Recorder › Automation recorder
  //
  // WHAT STAYS, AND WHY IT CANNOT BE A CELL: the TRANSPORT and the tempo nudge
  // write TIMELORDE's params (another node's, which no `face.order` key can
  // address); the clip-undo stack is a one-shot gesture with no ParamDef; and
  // the ARRANGEMENT RECORD button is `node.data` state that has to be reachable
  // while you are launching clips on the Play tab, so it cannot live only on
  // the Arrange tab (design decision 4).
  //
  // ⚠ THE TEMPO NUMBER IS PAINTED. This reverses the earlier "announced, not
  // painted" choice recorded here (the tempo belongs to the rack clock, so it
  // was a lamp with − and + either side and no number). The owner accepted
  // showing it (design decision 3): two buttons that change a number you
  // cannot see are not usable.
  //
  // ⚠ THE LAMP STRIP says, from any tab, what is driving playback and what is
  // armed: the arrangement record, how many lanes are armed for audio, how many
  // for automation. Each lamp is a button that opens the tab where that thing
  // is set. The two counts are painted for the same reason the tempo is.
  //
  // ⚠ ONE rAF LOOP FOR THE WHOLE SURFACE, and it is still here. It reads
  // transport state, which lanes are writing automation, the override set and
  // the track-cap flag once per frame. The lamps that show three of those now
  // sit on the Audio Recorder tab, so the loop PUBLISHES them through
  // `clipplayer-deck-live.svelte.ts` and the panel reads that; a panel must not
  // poll (the track-cap read consumes its flag, so a second reader would steal
  // it). It runs in the DOCK BODY, which exists only while the full view is
  // open, never in the lane tile (the #2314 rule).
  //
  // ── ⚠ AND THE CRASH-RECOVERY PROMPT, WHICH HAD NO FACE HOME AT ALL ─────────
  //
  // `clip-media-recovery.ts` was imported by `ClipplayerCard.svelte` AND BY
  // NOTHING ELSE, and clipplayer is not in `HEADLESS_MOUNT_LANE_TYPES`, so on
  // the default shell the scan for interrupted takes ran NOWHERE. The failure
  // that leaves is silent in both directions: an Arm-Endless take whose tab died
  // is permanently unrecoverable, while its manifest keeps `status: 'recording'`
  // so the media GC SPARES its bytes — a file nobody can reach and nothing will
  // ever collect. Every registry test stayed green, because this is exactly the
  // component-only behaviour the module-surfaces skill warns promotion deletes.
  //
  // ⚠ WHY THE DOCK BODY AND NOT THE TILE — recorderbox's answer, verbatim and
  // for the same two reasons. `RecorderboxCaptureBody` carries its recovery
  // prompt in the `fullViewBody` and `recorderbox-face-model.test.ts` states the
  // cost half outright ("the recovery scan is deliberately dock-only too, which
  // also keeps an IndexedDB read off every rack boot"). A clip player's scan is
  // strictly worse than recorderbox's on that axis: `scanClipRecoveries` walks
  // the manifests AND opens each candidate's OPFS file to measure it, and
  // `ClipplayerTileBody` mounts for EVERY clip player in EVERY rack boot — the
  // #2314 shape, which shipped a 60-scene VRT regression from one probe per
  // mount. The gesture half is the same too: a recovery question can wait for
  // the one Expand a player makes before doing anything else with the module.
  //
  // ⚠ NOT AN OVERLAY HERE, and the card's own note says why it had to be one
  // there: `.card` is `overflow: hidden` under a rack-tier-pinned height, so
  // appended flow content had its buttons clipped away — visible and
  // unanswerable. A dock pane carries no such pin, so this is ordinary flow
  // content at the TOP, where a blocking question belongs.

  import { untrack } from 'svelte';
  import { patch } from '$lib/graph/store';
  import { nodeVersion, nodesStructuralVersion } from '$lib/graph/node-versions.svelte';
  import { setNodeParam } from '$lib/graph/mutate';
  import { useEngine } from '$lib/audio/engine-context';
  import type { ModuleNode } from '$lib/graph/types';
  import { coerceAutoAssign, type ClipPlayerData } from '$lib/audio/modules/clip-types';
  import { getAutomationRender } from '$lib/audio/modules/clip-automation-render';
  import { consumeTrackCapHitFor, overriddenKeysFor } from '$lib/audio/automation-touch';
  import {
    clipCanRedo,
    clipCanUndo,
    clipRedo,
    clipUndo,
  } from '$lib/control/clip-undo';
  import {
    clipRecoveryLabel,
    discardClipTake,
    recoverClipTake,
    scanClipRecoveries,
    type ClipRecoveryCandidate,
  } from '../clip-media-recovery';
  import { setTransportRunning } from '$lib/graph/rack-transport';
  import { requestFaceTab } from '$lib/ui/workflow/face-tab-request.svelte';
  import { timelordeDef } from '$lib/audio/modules/timelorde';
  import { paramSpec } from '../card-kit';
  import { clipplayerLaneViews } from './clipplayer-face-model';
  import { writeClipplayerData } from './clipplayer-face-actions';
  import { clearClipplayerDeckLive, publishClipplayerDeckLive } from './clipplayer-deck-live.svelte';
  import './_clipplayer-face.css';

  interface Props {
    nodeId: string;
  }
  let { nodeId }: Props = $props();

  const engineCtx = useEngine();
  const BPM = paramSpec(timelordeDef, 'bpm');

  let live = $derived.by(() => ({
    v: nodeVersion(nodeId),
    n: patch.nodes[nodeId] as ModuleNode | undefined,
  }));
  let data = $derived(live.n?.data as ClipPlayerData | undefined);
  // ⚠ `live.v` IS READ HERE ON PURPOSE. `data` is a stable store proxy, `===`
  // to itself across every edit, so a `$derived` that reads only `data` never
  // recomputes: the lamp strip's armed counts would freeze at first render.
  let lanes = $derived((live.v, clipplayerLaneViews(data, (mid) => !!patch.nodes[mid])));

  // ── TRANSPORT (TIMELORDE's, not this module's) ───────────────────────────
  function timelordeId(): string | null {
    for (const [nid, n] of Object.entries(patch.nodes)) {
      if ((n as { type?: string } | undefined)?.type === 'timelorde') return nid;
    }
    return null;
  }
  let hasTimelorde = $derived((live.v, nodesStructuralVersion(), timelordeId() !== null));
  /** TIMELORDE's tempo, or null when the rack has no TIMELORDE.
   *
   *  ⚠ A PARAM STILL AT ITS DEFAULT IS NOT STORED, so `params.bpm` is absent on
   *  a fresh rack. Reading that as "no tempo" is what left the old BPM lamp
   *  dark on every new rack; the def's own default is the tempo then. */
  let tempoBpm = $derived.by(() => {
    void live.v;
    void nodesStructuralVersion();
    const tid = timelordeId();
    if (!tid) return null;
    const stored = patch.nodes[tid]?.params?.bpm;
    return Math.round(typeof stored === 'number' ? stored : BPM.defaultValue);
  });
  function toggleTransport() {
    const tid = timelordeId();
    if (!tid) return;
    setTransportRunning(tid, !transportRunning);
  }
  /** Nudge TIMELORDE bpm by ±delta, clamped to the param's own range (read
   *  from TIMELORDE's def, never re-typed here). No-op with no TIMELORDE. */
  function nudgeTempo(delta: number) {
    const tid = timelordeId();
    if (!tid) return;
    const stored = patch.nodes[tid]?.params?.bpm;
    const cur = typeof stored === 'number' ? stored : BPM.defaultValue;
    setNodeParam(tid, 'bpm', Math.max(BPM.min, Math.min(BPM.max, cur + delta)));
  }

  // ── THE ONE POLL ─────────────────────────────────────────────────────────
  let transportRunning = $state(false);
  let externallyClocked = $state(false);
  let capHitUntil = 0;

  let autoTrackKeys = $derived.by<Set<string>>(() => {
    void live.v;
    const keys = new Set<string>();
    const auto = (data as { auto?: Record<string, unknown> } | undefined)?.auto;
    if (auto && typeof auto === 'object') {
      for (const rec of Object.values(auto)) {
        const tracks = (rec as { tracks?: Record<string, unknown> } | null)?.tracks;
        if (tracks && typeof tracks === 'object') for (const k of Object.keys(tracks)) keys.add(k);
      }
    }
    return keys;
  });
  let assignedModuleIds = $derived.by<Set<string>>(() => {
    void live.v;
    return new Set(Object.keys(coerceAutoAssign(data?.autoAssign)));
  });

  $effect(() => {
    const node = live.n;
    let raf = 0;
    const frame = () => {
      const e = engineCtx.get();
      if (e && node) {
        const tr = e.read(node, 'transportRunning');
        if (typeof tr === 'number') transportRunning = tr >= 0.5;
        const ec = e.read(node, 'externallyClocked');
        if (typeof ec === 'number') externallyClocked = ec >= 0.5;
      }
      // Override: a param THIS player automates is suspended by a live grab.
      // Client-local touch state, so it is polled, never derived.
      const keys = overriddenKeysFor(nodeId);
      const overridden =
        keys.length > 0 &&
        keys.some((k) => autoTrackKeys.has(k) || assignedModuleIds.has(k.split('::')[0] ?? ''));
      // Which lanes are writing automation right now. The lamp that shows it
      // is lit for as long as a lane writes; it used to light only in the last
      // four beats before a clip wrapped, and was dark the rest of the time.
      const writingLanes: number[] = [];
      for (const l of getAutomationRender(nodeId)?.lanes ?? []) {
        if (l.recording) writingLanes.push(l.lane);
      }
      // ⚠ THIS READ CONSUMES THE FLAG, which is why there is one reader.
      if (consumeTrackCapHitFor(nodeId)) capHitUntil = performance.now() + 4000;
      publishClipplayerDeckLive(nodeId, {
        transportRunning,
        writingLanes,
        capFull: performance.now() < capHitUntil,
        overridden,
      });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      clearClipplayerDeckLive(nodeId);
    };
  });

  let showTransport = $derived(hasTimelorde && !externallyClocked);

  // ⚠ NO AUTO-PRUNE EFFECT HERE, AND THAT IS THE MEASURED ANSWER RATHER THAN AN
  // OMISSION. The card runs `pruneAutoAssignDangling(id)` in a `$effect`, which
  // is exactly the shape of component-only behaviour promotion deletes — but
  // this one is already redundant: `pruneAllAutoAssignDangling()` sweeps EVERY
  // clip player from the Canvas graph-change seam (`Canvas.svelte`), which its
  // own comment says exists so an assignment is dropped "even when no
  // clipplayer CARD is mounted (docked, off-screen, collapsed group)". The
  // ongoing behaviour already lives where the module-surfaces skill says it
  // must — outside the UI — so re-mounting it on a face surface would add a
  // second janitor for a job the platform finished.

  // ── UNDO / REDO ──────────────────────────────────────────────────────────
  let canUndo = $derived((live.v, clipCanUndo(nodeId)));
  let canRedo = $derived((live.v, clipCanRedo(nodeId)));

  // ── THE ARRANGEMENT RECORD, AND WHAT THE LAMP STRIP SAYS ─────────────────
  //
  // `recording` captures clip LAUNCHES onto the arrangement timeline. It is not
  // the per-lane audio arm or the automation arm; both of those are on the
  // Audio Recorder tab and show here only as counts.
  let recording = $derived((live.v, data?.recording === true));
  let recordMode = $derived((live.v, data?.recordMode === 'overdub' ? 'overdub' : 'replace'));
  const toggleRecord = () =>
    writeClipplayerData(nodeId, (d) => {
      d.recording = !d.recording;
    });
  /** What is driving playback: the live grid, the arrangement, or the print. */
  let drive = $derived.by<{ word: string; detail: string }>(() => {
    void live.v;
    if (data?.clipMode === 'arrangement') {
      return { word: 'ARRANGE', detail: 'the arrangement timeline is driving playback' };
    }
    if (data?.clipMode === 'song') {
      return { word: 'PRINT', detail: 'the printed song is driving playback' };
    }
    return { word: 'SESSION', detail: 'the launch grid is driving playback' };
  });
  let audioArmed = $derived(lanes.filter((l) => l.recArmed).length);
  let autoArmed = $derived(lanes.filter((l) => l.armed).length);

  let recoveries = $state<ClipRecoveryCandidate[]>([]);
  async function rescanRecoveries(): Promise<void> {
    try {
      recoveries = await scanClipRecoveries(nodeId);
    } catch {
      // Storage unavailable (a private window, a browser with no OPFS): offer
      // nothing, break nothing. The prompt is additive by construction.
      recoveries = [];
    }
  }
  $effect(() => {
    void nodeId;
    untrack(() => {
      void rescanRecoveries();
    });
  });
  async function onRecoverTake(c: ClipRecoveryCandidate): Promise<void> {
    await recoverClipTake(nodeId, c);
    await rescanRecoveries();
  }
  async function onDiscardTake(c: ClipRecoveryCandidate): Promise<void> {
    await discardClipTake(c);
    await rescanRecoveries();
  }
</script>

<div class="deck" data-testid="clipplayer-face-deck">
  <!-- THE BLOCKING QUESTION, FIRST — and ABSENT AT REST, which is what keeps
       every dock baseline unmoved: no scene seeds a clip-media manifest, so
       nothing here renders in a VRT capture.

       The label is a count of LOOPS (`clipRecoveryLabel`), never a byte size:
       recovery truncates to the last WHOLE loop, and loops are the unit the
       take was recorded in and the only one that says what is coming back.
       ⚠ NO `aria-label` REPEATS IT — the sentence is painted once, which is
       also what keeps the `control-grid` speakable-not-painted leg green. -->
  {#if recoveries.length > 0}
    <div class="recover" data-testid="clipplayer-face-recover">
      <p class="recover-title">Recover interrupted take?</p>
      {#each recoveries as c (c.manifest.mediaId)}
        <div class="recover-row">
          <span class="recover-name">{clipRecoveryLabel(c)}</span>
          <button
            type="button"
            class="recover-save nodrag"
            title="Restore this take into its slot, truncated to the last whole loop"
            data-testid="clipplayer-face-recover-save"
            onclick={() => onRecoverTake(c)}>Recover</button
          >
          <button
            type="button"
            class="recover-discard nodrag"
            title="Delete this take and free its storage"
            data-testid="clipplayer-face-recover-discard"
            onclick={() => onDiscardTake(c)}>Discard</button
          >
        </div>
      {/each}
    </div>
  {/if}

  <!-- THE ONE TRANSPORT ROW: clock, arrangement record, tempo, and the clip
       undo stack pushed to the right. The transport button is absent, not
       disabled, when there is no TIMELORDE or an external clock is driving. -->
  <div class="cpf-row bar" role="toolbar" aria-label="clip player transport">
    {#if showTransport}
      <button
        class="cpf-btn sq"
        class:on={transportRunning}
        title={transportRunning ? 'Stop transport (TIMELORDE)' : 'Start transport (TIMELORDE)'}
        aria-label="transport"
        data-testid={`clipplayer-transport-${nodeId}`}
        onclick={toggleTransport}>{transportRunning ? '■' : '▶'}</button
      >
    {/if}
    <button
      class="cpf-btn sq rec"
      class:on={recording}
      aria-pressed={recording}
      aria-label="record arrangement"
      title={recording
        ? 'Recording: every clip you launch lands on the Arrange timeline. Click to stop. (Audio and automation are armed on the Audio Recorder tab.)'
        : `Record this performance into the arrangement (${recordMode === 'overdub' ? 'overdub' : 'replace'}; change it on the Arrange tab). Audio and automation are armed on the Audio Recorder tab.`}
      data-testid={`clipplayer-record-${nodeId}`}
      onclick={toggleRecord}>●</button
    >
    <span class="cpf-step" role="group" aria-label="tempo" title="TIMELORDE tempo (±2 bpm)">
      <button
        aria-label="tempo down"
        data-testid={`clipplayer-tempo-down-${nodeId}`}
        onclick={() => nudgeTempo(-2)}>−</button
      >
      <!-- The number, painted (design decision 3). -->
      <output
        aria-label={tempoBpm !== null ? `${tempoBpm} beats per minute` : 'no TIMELORDE in this rack'}
        data-testid={`clipplayer-tempo-${nodeId}`}>{tempoBpm ?? '–'}</output
      >
      <button
        aria-label="tempo up"
        data-testid={`clipplayer-tempo-up-${nodeId}`}
        onclick={() => nudgeTempo(2)}>+</button
      >
    </span>
    <span class="cpf-sp"></span>
    <button
      class="cpf-btn sq"
      disabled={!canUndo}
      title="Undo the last clip edit"
      aria-label="undo"
      data-testid={`clipplayer-strip-6-${nodeId}`}
      onclick={() => clipUndo(nodeId)}>↶</button
    >
    <button
      class="cpf-btn sq"
      disabled={!canRedo}
      title="Redo the last undone clip edit"
      aria-label="redo"
      data-testid={`clipplayer-strip-7-${nodeId}`}
      onclick={() => clipRedo(nodeId)}>↷</button
    >
  </div>

  <!-- THE LAMP STRIP: what is driving playback and what is armed, readable
       from any tab. Each lamp opens the tab where that thing is set. -->
  <div class="strip" role="group" aria-label="what is playing and what is armed">
    <button
      class="lit"
      aria-label={`${drive.detail}; open the Arrange tab`}
      title={`${drive.detail}. Click for the Arrange tab.`}
      data-drive={drive.word.toLowerCase()}
      data-testid={`clipplayer-lamp-drive-${nodeId}`}
      onclick={() => requestFaceTab(nodeId, 'arrange')}
      ><span class="cpf-led g" aria-hidden="true"></span>{drive.word}</button
    >
    <button
      class:lit={recording}
      aria-label={recording
        ? 'the arrangement is recording; open the Arrange tab'
        : 'the arrangement is not recording; open the Arrange tab'}
      title={recording ? 'Recording into the arrangement' : 'Not recording into the arrangement'}
      data-lit={recording ? '1' : '0'}
      data-testid={`clipplayer-lamp-arrrec-${nodeId}`}
      onclick={() => requestFaceTab(nodeId, 'arrange')}
      ><span class="cpf-led" class:r={recording} class:blink={recording} aria-hidden="true"></span>ARR REC</button
    >
    <button
      class:lit={audioArmed > 0}
      aria-label={`${audioArmed} lane${audioArmed === 1 ? '' : 's'} armed for audio; open the Audio Recorder tab`}
      title={`${audioArmed} lane${audioArmed === 1 ? '' : 's'} armed to record audio`}
      data-count={audioArmed}
      data-testid={`clipplayer-lamp-audio-${nodeId}`}
      onclick={() => requestFaceTab(nodeId, 'rec')}
      ><span class="cpf-led" class:r={audioArmed > 0} aria-hidden="true"></span>AUDIO{audioArmed > 0
        ? ` ${audioArmed}`
        : ''}</button
    >
    <button
      class:lit={autoArmed > 0}
      aria-label={`${autoArmed} lane${autoArmed === 1 ? '' : 's'} armed for automation; open the Audio Recorder tab`}
      title={`${autoArmed} lane${autoArmed === 1 ? '' : 's'} armed to record automation`}
      data-count={autoArmed}
      data-testid={`clipplayer-lamp-auto-${nodeId}`}
      onclick={() => requestFaceTab(nodeId, 'rec')}
      ><span class="cpf-led" class:t={autoArmed > 0} aria-hidden="true"></span>AUTO{autoArmed > 0
        ? ` ${autoArmed}`
        : ''}</button
    >
  </div>
</div>

<style>
  .deck {
    display: grid;
    gap: 5px;
    width: 100%;
  }
  .bar {
    margin-bottom: 0;
  }
  .strip {
    display: flex;
    gap: 10px;
    align-items: center;
    min-height: 16px;
    font: 700 max(8.5px, var(--text-floor)) var(--mono);
    letter-spacing: 0;
    color: var(--ink-faint);
  }
  .strip button {
    appearance: none;
    background: none;
    border: 0;
    padding: 0;
    font: inherit;
    letter-spacing: inherit;
    color: inherit;
    display: inline-flex;
    gap: 4px;
    align-items: center;
    cursor: pointer;
    white-space: nowrap;
  }
  .strip button.lit {
    color: #d9dee6;
  }
  .strip button:hover {
    color: var(--text);
  }
  @media (prefers-reduced-motion: no-preference) {
    .strip :global(.cpf-led.blink) {
      animation: cp-rec-blink 1s steps(2, start) infinite;
    }
  }
  @keyframes cp-rec-blink {
    to {
      opacity: 0.35;
    }
  }
  /* THE RECOVERY PROMPT. Ordinary flow content, not an overlay: the card had to
     float this over its grid because `.card` is `overflow: hidden` under a
     rack-pinned height and its buttons were clipped away unreachable. A dock
     pane has no pin, so it sits at the top of the deck where a blocking
     question belongs. The dashed accent border is recorderbox's — the two
     prompts ask the same question about the same kind of loss, and a player who
     has answered one should recognise the other. */
  .recover {
    padding: 8px;
    border: 1px dashed var(--accent-dim);
    border-radius: 4px;
    background: var(--module-bg);
  }
  .recover-title {
    margin: 0 0 6px;
    font-size: max(0.66rem, var(--text-floor));
    color: var(--accent);
  }
  .recover-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
  }
  .recover-name {
    flex: 1;
    min-width: 0;
    font-size: max(0.64rem, var(--text-floor));
    font-family: ui-monospace, monospace;
    color: var(--text-dim);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .recover-save,
  .recover-discard {
    font-size: max(0.6rem, var(--text-floor));
    padding: 3px 7px;
    border-radius: 3px;
    cursor: pointer;
    border: 1px solid var(--border);
    background: var(--input-bg, #111);
    color: var(--text);
  }
  .recover-save:hover {
    border-color: var(--accent);
  }
  .recover-discard:hover {
    border-color: #ff3b30;
  }
</style>
