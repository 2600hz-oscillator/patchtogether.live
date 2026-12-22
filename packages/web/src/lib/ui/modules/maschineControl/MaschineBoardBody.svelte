<script lang="ts">
  // MASCHINE CONTROL — the board: two screens, four encoders under each.
  //
  // Each filled encoder is a proxied Knob onto the SOURCE module's live param
  // (pointers, not copies — see $lib/graph/maschine-control.ts). Each screen
  // has a picker: the legends for its four encoders, or a video module to
  // preview. Under the picker, a small copy of what that screen of the device
  // shows (./MaschineScreenThumb). An empty encoder is still a PLACE and is
  // drawn and named.

  import Knob from '$lib/ui/controls/Knob.svelte';
  import { patch } from '$lib/graph/store';
  import { nodeVersion, nodesStructuralVersion } from '$lib/graph/node-versions.svelte';
  import { setNodeParam } from '$lib/graph/mutate';
  import { useEngine } from '$lib/audio/engine-context';
  import type { ModuleNode, ParamDef } from '$lib/graph/types';
  import {
    MASCHINE_ENCODERS,
    MASCHINE_SCREENS,
    MASCHINE_SCREEN_LABELS,
    assignScreen,
    bindingAtEncoder,
    clearScreen,
    encodersOfScreen,
    maschineSlotLabel,
    pruneMaschineDangling,
    readMaschineData,
    sourceAtScreen,
  } from '$lib/graph/maschine-control';
  import { resolveSurfaceParam } from '$lib/graph/control-surface-params';
  import { resolveControlColor } from '$lib/graph/control-color';
  import { maschineScreenTitle } from '$lib/ui/modules/maschine-cell-actions';
  import { boardName, emptyEncoderName, screenPickerName } from './maschine-board-model';
  import MaschineScreenThumb from './MaschineScreenThumb.svelte';

  let { nodeId }: { nodeId: string } = $props();
  const engineCtx = useEngine();

  // Re-derive when this node, the node set, or any pointed-at source changes.
  let boardVersion = $derived.by(() => {
    let v = nodeVersion(nodeId) + nodesStructuralVersion();
    const d = readMaschineData(patch.nodes[nodeId]);
    const seen = new Set<string>();
    for (const b of [...Object.values(d.slots ?? {}), ...Object.values(d.screens ?? {})]) {
      if (!b || seen.has(b.moduleId)) continue;
      seen.add(b.moduleId);
      v += nodeVersion(b.moduleId);
    }
    return v;
  });

  $effect(() => {
    void boardVersion;
    pruneMaschineDangling(nodeId);
  });

  let data = $derived.by(() => {
    void boardVersion;
    return readMaschineData(patch.nodes[nodeId]);
  });

  interface EncoderView {
    slot: number;
    moduleId: string | null;
    paramId: string | null;
    label: string;
    def: ParamDef | null;
    color: string | null;
  }
  interface ScreenView {
    index: number;
    label: string;
    sourceId: string;
    encoders: EncoderView[];
  }

  let videoSources = $derived.by(() => {
    void boardVersion;
    const out: Array<{ id: string; name: string }> = [];
    for (const id of Object.keys(patch.nodes)) {
      const title = maschineScreenTitle(id);
      if (title !== null) out.push({ id, name: title });
    }
    out.sort((a, b) => a.id.localeCompare(b.id));
    return out;
  });

  let screens = $derived.by<ScreenView[]>(() => {
    void boardVersion;
    const d = data;
    return Array.from({ length: MASCHINE_SCREENS }, (_, index) => ({
      index,
      label: MASCHINE_SCREEN_LABELS[index] ?? '',
      sourceId: sourceAtScreen(d, index) ?? '',
      encoders: encodersOfScreen(index).map((slot): EncoderView => {
        const b = bindingAtEncoder(d, slot);
        const source = b ? (patch.nodes[b.moduleId] as ModuleNode | undefined) : undefined;
        const resolved = b && source ? resolveSurfaceParam(source, b.paramId) : null;
        if (!b || !resolved) {
          return { slot, moduleId: null, paramId: null, label: '', def: null, color: null };
        }
        return {
          slot,
          moduleId: b.moduleId,
          paramId: b.paramId,
          label: maschineSlotLabel(b, resolved.def.label ?? b.paramId),
          def: resolved.def,
          color: resolveControlColor(source),
        };
      }),
    }));
  });

  let assignedCount = $derived(
    screens.reduce((n, s) => n + s.encoders.filter((e) => e.def).length, 0),
  );

  function readParam(sourceId: string, paramId: string, def: ParamDef): number {
    void boardVersion;
    const live = patch.nodes[sourceId] as ModuleNode | undefined;
    const resolved = resolveSurfaceParam(live, paramId);
    if (resolved) return resolved.get();
    return (live?.params[paramId] ?? def.defaultValue ?? 0) as number;
  }
  function setParam(sourceId: string, paramId: string, value: number) {
    const live = patch.nodes[sourceId] as ModuleNode | undefined;
    const resolved = resolveSurfaceParam(live, paramId);
    if (resolved) { resolved.set(value); return; }
    setNodeParam(sourceId, paramId, value);
  }
  function liveReader(sourceId: string, paramId: string) {
    return () => {
      const live = patch.nodes[sourceId] as ModuleNode | undefined;
      if (!live) return undefined;
      const e = engineCtx.get();
      const fromEngine = e ? e.readParam(live, paramId) : undefined;
      if (typeof fromEngine === 'number') return fromEngine;
      return resolveSurfaceParam(live, paramId)?.get();
    };
  }

  function onScreenPick(screen: number, e: Event) {
    const id = (e.currentTarget as HTMLSelectElement).value;
    if (id) assignScreen(nodeId, screen, id);
    else clearScreen(nodeId, screen);
  }
</script>

<div
  class="mc-board nodrag"
  data-testid="maschine-control-board"
  role="group"
  aria-label={boardName(assignedCount, MASCHINE_ENCODERS)}
>
  {#each screens as s (s.index)}
    <div class="mc-screen" data-testid={`maschine-control-screen-${s.index}`}>
      <div class="mc-screen-head">
        <span class="mc-screen-label">{s.label}</span>
        <select
          class="mc-screen-pick nodrag"
          data-testid={`maschine-control-screen-pick-${s.index}`}
          aria-label={screenPickerName(s.index)}
          value={s.sourceId}
          onpointerdown={(e) => e.stopPropagation()}
          onchange={(e) => onScreenPick(s.index, e)}
        >
          <option value="">Legends</option>
          {#each videoSources as v (v.id)}
            <option value={v.id}>{v.name}</option>
          {/each}
        </select>
      </div>
      <MaschineScreenThumb screen={s.index} />
      <div class="mc-row">
        {#each s.encoders as c (c.slot)}
          <!-- svelte-ignore a11y_no_static_element_interactions — pointer plumbing only: stops the
               surrounding drag so the control inside receives the gesture. -->
          <div
            class="mc-slot"
            data-testid={`maschine-control-slot-${c.slot}`}
            data-filled={c.def ? 'true' : 'false'}
            onpointerdown={(e) => e.stopPropagation()}
          >
            {#if c.def && c.moduleId && c.paramId}
              <div class="mc-slot-stripe" style:background={`#${c.color}`} aria-hidden="true"></div>
              <!-- The explicit `testid` is load-bearing: Knob emits
                   `control-<paramId>` when given a paramId, and faces-parity
                   asserts the dock's `control-*` set equals THIS def's params,
                   which is empty. Keep the MIDI key, give up only the claim. -->
              <Knob
                value={readParam(c.moduleId, c.paramId, c.def)}
                min={c.def.min}
                max={c.def.max}
                defaultValue={c.def.defaultValue}
                label={c.label}
                units={c.def.units}
                curve={c.def.curve}
                onchange={(v) => setParam(c.moduleId!, c.paramId!, v)}
                readLive={liveReader(c.moduleId, c.paramId)}
                moduleId={c.moduleId}
                paramId={c.paramId}
                testid={`maschine-slot-dial-${c.slot}`}
              />
            {:else}
              <!-- An svg, not a bordered div: the dock width gate measures ink,
                   and a dashed border on a plain div is invisible to it. -->
              <div class="mc-empty" role="img" aria-label={emptyEncoderName(c.slot)}>
                <svg width="48" height="30" viewBox="0 0 48 30" aria-hidden="true">
                  <circle
                    cx="24"
                    cy="15"
                    r="14.5"
                    fill="#14171c"
                    stroke="#404652"
                    stroke-width="1"
                    stroke-dasharray="3 3"
                  />
                </svg>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  {/each}
</div>

<style>
  .mc-board {
    display: flex;
    gap: 6px;
    box-sizing: border-box;
    width: max-content;
    max-width: 100%;
  }
  .mc-screen {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px;
    border: 1px dashed #3a4150;
    border-radius: 5px;
    background: rgba(20, 24, 32, 0.5);
  }
  .mc-screen-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .mc-screen-label {
    font-size: 0.58rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-dim, #97a3bd);
    pointer-events: none;
  }
  .mc-screen-pick {
    flex: 1;
    min-width: 0;
    font-size: 0.62rem;
    padding: 1px 3px;
    border-radius: 3px;
    border: 1px solid #404652;
    background: #0e1015;
    color: var(--text, #e8eaed);
  }
  .mc-row {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
  }
  .mc-slot {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    min-width: 48px;
    min-height: 62px;
    touch-action: none;
  }
  .mc-slot-stripe {
    width: 80%;
    height: 4px;
    border-radius: 2px;
    margin-bottom: 2px;
  }
  .mc-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    opacity: 0.4;
  }
  .mc-slot :global(.label) {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
