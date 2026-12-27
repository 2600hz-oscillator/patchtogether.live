<script lang="ts">
  // Selector — the RACKLINE `.selector` / `.preset-pick` dropdown. Replaces the
  // raw `<select>` cards hand-roll (filter modes, clock sources) AND the
  // non-param named list (DX7's preset roster). Same card-kit plumbing as
  // Knob/Fader: `{ value, onchange, moduleId, paramId, readLive }`. When the
  // option values are all NUMERIC and a paramId is set, the chip is
  // MIDI-assignable (a learned CC sweeps the roster) + right-click opens the
  // ControlContextMenu; a NON-numeric preset roster is selection-only.
  import type { KnobCurve } from '$lib/graph/types';
  import type { HTMLAttributes } from 'svelte/elements';
  import { onDestroy, onMount, untrack } from 'svelte';
  import ControlContextMenu from './ControlContextMenu.svelte';
  import { isRackKey, takeControlWheel } from './control-gestures';
  import { makeMidiAssignable } from './midi-assignable.svelte';
  import { clampMenu, portal } from '$lib/ui/menu-viewport-action';
  import {
    currentOption,
    selectorLabel,
    cycleOptionValue,
    numericOptionRange,
    type SelectorOption,
  } from './selector-model';

  type Val = number | string;

  /**
   * ⚠ THE REST OF THE ATTRIBUTES LAND ON THE CHIP. A host that has a STATE to
   * name which this primitive has no vocabulary for — audioOut's device roster
   * is dead for one of TWO reasons, and its specs read `data-block` and
   * `aria-valuetext` off the picker to tell them apart — stamps it here rather
   * than the primitive learning every host's states. Spread FIRST, so nothing
   * a host passes can shadow the chip's own role, class, handlers or label.
   * `onchange` is omitted because this component's `onchange` is the roster
   * commit, not the DOM form event of the same name.
   */
  interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'onchange'> {
    /** Current selected value (a param number, or a preset key). */
    value: Val;
    /** The option roster shown in the dropdown. */
    options: readonly SelectorOption<Val>[];
    /** Commit a new selection. For a numeric param pass `set('filterMode')`. */
    onchange: (value: Val) => void;
    /** Small uppercase tag shown left of the value (e.g. "preset", "mode"). */
    label?: string;
    /** Optional live reader (motorized discrete param — a CV-driven select). */
    readLive?: () => number | undefined;
    /** MIDI-Learn addressing (numeric rosters only). */
    moduleId?: string;
    paramId?: string;
    /** Hero-sized preset chip (DX7). */
    hero?: boolean;
    /** LANE-TILE chip: shrinks to its host knob column (the 46px `--kcol-max`
     *  cap), drops the tag row and ellipsizes the value. The dropdown itself is
     *  portaled + viewport-clamped, so the full roster stays readable even when
     *  the chip is only a few characters wide. */
    compact?: boolean;
    /** Explicit test id (a NON-param roster has no paramId to derive one
     *  from — e.g. the shell's family cells). */
    testid?: string;
    disabled?: boolean;
    /** Step the roster on a plain wheel over the chip while it has focus (the
     *  default, and what every param roster wants: a filter mode is cheap to
     *  flick through).
     *  `false` for a roster whose entry has SIDE EFFECTS outside the patch —
     *  audioOut's output DEVICE re-routes the AudioContext on every step, and a
     *  stray scroll over the 🎧 tray must not hop the sound between speakers
     *  and headphones. The native `<select>` it replaced never cycled either. */
    wheelCycles?: boolean;
  }

  let {
    value,
    options,
    onchange,
    label,
    readLive,
    moduleId,
    paramId,
    hero = false,
    compact = false,
    testid,
    disabled = false,
    wheelCycles = true,
    ...rest
  }: Props = $props();

  // MIDI applies only to a numeric roster addressed by a param.
  let midiRange = $derived(numericOptionRange(options));
  let midiEnabled = $derived(!!(moduleId && paramId && midiRange));

  // Snap an inbound scaled CC value to the nearest numeric option value.
  function nearestOptionValue(v: number): Val {
    let best: Val = options[0]?.value ?? v;
    let bestD = Infinity;
    for (const o of options) {
      if (typeof o.value !== 'number') continue;
      const d = Math.abs(o.value - v);
      if (d < bestD) { bestD = d; best = o.value; }
    }
    return best;
  }

  const midi = makeMidiAssignable({
    kind: 'cc',
    get moduleId() { return moduleId; },
    get paramId() { return paramId; },
    get min() { return midiRange?.min ?? 0; },
    get max() { return midiRange?.max ?? 1; },
    get onchange() { return (v: number) => onchange(nearestOptionValue(v)); },
    onTransient: (v) => { liveValue = nearestOptionValue(v); },
  });

  // Motorized live value (readLive for a CV-driven discrete param), else prop.
  let liveValue = $state<Val>(untrack(() => value));
  let raf: number | null = null;
  let currentValue = $derived(value);
  $effect(() => {
    if (midi.ccActive) return;
    if (!readLive) { liveValue = currentValue; return; }
    const reader = readLive;
    function tick() {
      const v = reader();
      liveValue = v ?? currentValue;
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => { if (raf !== null) cancelAnimationFrame(raf); raf = null; };
  });
  $effect(() => { if (!readLive && !midi.ccActive) liveValue = currentValue; });

  let shownLabel = $derived(selectorLabel(liveValue, options));
  let shownTitle = $derived(currentOption(liveValue, options)?.title);

  onMount(() => { if (midiEnabled) midi.register(); });
  onDestroy(() => { if (raf !== null) cancelAnimationFrame(raf); midi.unregister(); });

  // ── dropdown open/close ──
  //
  // The menu is PORTALED to <body> and viewport-clamped (the shared
  // ControlContextMenu recipe). It used to be `position: absolute` inside the
  // chip, which is fine on a wide card but is CLIPPED to nothing inside a
  // RACKLINE tile (`.rl-tile { overflow: hidden }`) and mis-positions under
  // SvelteFlow's transformed pane. Portaling makes the roster reachable from a
  // lane tile, the dock faceplate and a plain card alike.
  let open = $state(false);
  let chipEl = $state<HTMLElement | null>(null);
  let menuX = $state(0);
  let menuY = $state(0);
  function anchorMenu(): void {
    const r = chipEl?.getBoundingClientRect();
    menuX = r ? r.left : 0;
    menuY = r ? r.bottom + 4 : 0;
  }
  function toggleOpen() {
    if (disabled) return;
    if (!open) anchorMenu();
    open = !open;
  }
  /** Closing the list gives focus back to the chip, so its keys and wheel work
   *  on the value just picked. */
  function closeMenu() { open = false; chipEl?.focus({ preventScroll: true }); }
  function choose(v: Val) { closeMenu(); if (v !== value) onchange(v); }
  function onKeydown(e: KeyboardEvent) {
    if (disabled) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleOpen(); }
    else if (e.key === 'Escape') { if (open) e.preventDefault(); open = false; }
    else if (e.key === 'ArrowDown') { e.preventDefault(); onchange(cycleOptionValue(value, options, +1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); onchange(cycleOptionValue(value, options, -1)); }
    else if (isRackKey(e)) chipEl?.blur();
  }
  function onWheel(e: WheelEvent) {
    // Cmd/Ctrl+wheel is the pane's zoom: a list has no fine step to give it.
    if (!wheelCycles || disabled || open || e.ctrlKey || e.metaKey) return;
    const dir = takeControlWheel(e);
    if (dir !== 0) onchange(cycleOptionValue(value, options, dir));
  }

  // ── MIDI context menu ──
  let ctxOpen = $state(false);
  let ctxX = $state(0);
  let ctxY = $state(0);
  function openContextMenu(e: MouseEvent) {
    if (!midiEnabled) return;
    midi.refresh();
    e.preventDefault();
    e.stopPropagation();
    ctxX = e.clientX; ctxY = e.clientY; ctxOpen = true;
  }
</script>

<div class="selector-wrap" class:midi-learning={midi.learning} class:midi-bound={!!midi.binding}>
  <div
    {...rest}
    bind:this={chipEl}
    class="selector nodrag"
    class:hero
    class:compact
    class:disabled
    role="button"
    tabindex={disabled ? -1 : 0}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-disabled={disabled ? 'true' : undefined}
    aria-label={label ? `${label}: ${shownLabel}` : shownLabel}
    data-testid={testid ?? (paramId ? `control-${paramId}` : undefined)}
    title={shownTitle ?? (compact && label ? `${label}: ${shownLabel}` : shownTitle)}
    onclick={toggleOpen}
    onkeydown={onKeydown}
    onwheel={onWheel}
    oncontextmenu={openContextMenu}
  >
    {#if label && !compact}<span class="lab">{label}</span>{/if}
    <span class="val">{shownLabel}</span>
    <span class="chev" class:up={open}>▾</span>
  </div>

  {#if open}
    <!-- `data-selector-menu` marks the PORTALED subtree — list and backdrop —
         so an outside-pointerdown closer that hosts this chip (the workflow
         topbar's menus) can tell "working the roster" from "clicked away". -->
    <div use:portal data-selector-menu>
      <!-- transparent backdrop closes the menu on any outside click -->
      <button class="backdrop" type="button" aria-label="close" onclick={closeMenu}></button>
      <ul class="menu" use:clampMenu={{ x: menuX, y: menuY, flip: false }} role="listbox">
        {#each options as opt (opt.value)}
          <li>
            <button
              class="item"
              type="button"
              class:on={opt.value === value}
              role="option"
              aria-selected={opt.value === value}
              data-value={opt.value}
              title={opt.title}
              onclick={() => choose(opt.value)}
            >{opt.label}</button>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if midi.binding}
    <span class="midi-badge" title={`Bound to MIDI ${midi.bindingLabel}`}>{midi.badge}</span>
  {/if}
</div>

{#if midiEnabled}
  <ControlContextMenu
    open={ctxOpen}
    x={ctxX}
    y={ctxY}
    title={`${midi.moduleName} · ${label ?? shownLabel}`}
    hasBinding={!!midi.binding}
    bindingLabel={midi.bindingLabel}
    onlearn={midi.learn}
    onforget={midi.forget}
    onclose={() => (ctxOpen = false)}
    surfaces={midi.surfaces}
    onsendtosurface={midi.sendToSurface}
    onremovefromsurface={midi.removeFromSurface}
    electras={midi.electras}
    onassignelectra={midi.assignElectra}
    onclearelectra={midi.clearElectra}
    automationRecorded={midi.automationRecorded}
    onclearautomation={midi.clearAutomation}
  />
{/if}

<style>
  .selector-wrap { position: relative; display: inline-flex; }
  .selector {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    justify-content: space-between;
    background: var(--module-bg-deep, #0a0c0f);
    border: 1px solid var(--border-strong, #333b48);
    border-radius: 6px;
    padding: 6px 10px;
    font-family: var(--mono, ui-monospace, monospace);
    font-size: 12px;
    color: var(--text);
    cursor: pointer;
    min-width: 120px;
    outline: none;
  }
  .selector.hero { padding: 8px 12px; min-width: 168px; font-size: 13px; }
  /* LANE chip: fits the 46px `--kcol-max` knob column (the no-clip rule) —
     the value ellipsizes and the portaled dropdown carries the full names. */
  .selector.compact {
    min-width: 0;
    width: 100%;
    gap: 2px;
    padding: 4px 4px;
    font-size: max(9px, var(--text-floor));
    border-radius: 4px;
  }
  .selector.compact .val { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .selector.compact .chev { margin-left: 0; font-size: max(8px, var(--text-floor)); }
  .selector:hover { border-color: var(--domain, var(--accent)); }
  .selector:focus-visible { outline: 2px solid var(--domain, var(--accent)); outline-offset: 2px; }
  .selector.disabled { opacity: 0.5; cursor: default; }
  .lab {
    font-size: max(9px, var(--text-floor));
    letter-spacing: 0;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  .val { color: var(--domain, var(--accent)); }
  .chev { color: var(--text-dim); margin-left: auto; transition: transform 0.12s ease; }
  .chev.up { transform: rotate(180deg); }

  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 2001;
    background: transparent;
    border: none;
    cursor: default;
  }
  .menu {
    /* PORTALED to <body> + `use:clampMenu` (see the open/close block): fixed
       so it escapes `.rl-tile { overflow: hidden }` and SvelteFlow's
       transformed pane. Above the context-menu chrome's 2000/2001 band. */
    position: fixed;
    top: 0;
    left: 0;
    z-index: 2002;
    min-width: 120px;
    max-height: 240px;
    overflow-y: auto;
    margin: 0;
    padding: 4px;
    list-style: none;
    background: var(--surface-3, #262a31);
    border: 1px solid var(--border-strong, #333b48);
    border-radius: 6px;
    box-shadow: 0 12px 28px -12px rgba(0, 0, 0, 0.7);
  }
  .menu li { display: block; }
  .item {
    display: block;
    width: 100%;
    text-align: left;
    padding: 6px 9px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--text-dim);
    font-family: var(--mono, ui-monospace, monospace);
    font-size: 12px;
    letter-spacing: 0.02em;
    cursor: pointer;
    white-space: nowrap;
  }
  .item:hover { color: var(--text); background: rgba(255, 255, 255, 0.04); }
  .item.on {
    color: var(--domain, var(--accent));
    border-color: color-mix(in srgb, var(--domain, var(--accent)) 34%, transparent);
    background: color-mix(in srgb, var(--domain, var(--accent)) 10%, transparent);
  }

  .selector-wrap.midi-learning .selector {
    outline: 2px solid #f5c248;
    outline-offset: 2px;
    animation: selector-midi-learn-pulse 1.1s ease-in-out infinite;
  }
  @keyframes selector-midi-learn-pulse {
    0%, 100% { outline-color: rgba(245, 194, 72, 1); }
    50%      { outline-color: rgba(245, 194, 72, 0.3); }
  }
  .midi-badge {
    position: absolute;
    bottom: -6px;
    right: -4px;
    font-family: ui-monospace, monospace;
    font-size: max(0.5rem, var(--text-floor));
    line-height: 1;
    padding: 1px 3px;
    background: rgba(96, 165, 250, 0.18);
    color: #a8d3ff;
    border-radius: 2px;
    pointer-events: none;
    letter-spacing: 0;
  }
</style>
