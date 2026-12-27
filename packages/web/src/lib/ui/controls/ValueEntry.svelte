<script lang="ts">
  // The small field that takes a typed value for a knob or a fader. Opened by
  // Enter on a focused control and by "Set value…" in its right-click menu.
  //
  // Enter commits, Esc or a click elsewhere cancels, out of range clamps. Text
  // that cannot be read keeps the field open and writes nothing.
  import { tick } from 'svelte';
  import { clampMenu, portal } from '$lib/ui/menu-viewport-action';
  import {
    parseTypedValue,
    typedValueRange,
    typedValueSeed,
    type TypedValueSpec,
  } from './typed-value';

  interface Props {
    /** What the control means, read once when the field opens. */
    spec: TypedValueSpec;
    /** The control's name, shown above the field. */
    label: string;
    /** Anchor in client coordinates. */
    x: number;
    y: number;
    oncommit: (value: number) => void;
    onclose: () => void;
  }

  let { spec: liveSpec, label, x, y, oncommit, onclose }: Props = $props();

  // ⚠ A SNAPSHOT. A peer or a CC may move the value while someone is typing;
  // the text under their cursor must not change with it.
  // svelte-ignore state_referenced_locally — reading the prop once is the point: the field must not change under someone typing
  const spec: TypedValueSpec = { ...liveSpec };
  const seed = typedValueSeed(spec);
  const range = typedValueRange(spec);
  // The unit stands beside a bare number; a formatted value carries its own.
  const units = !spec.format && Number.isFinite(Number(seed)) ? (spec.units ?? '') : '';

  let text = $state(seed);
  let rejected = $state(false);
  let inputEl = $state<HTMLInputElement | null>(null);

  $effect(() => {
    // After the portal has moved the field: moving a focused element drops focus.
    void tick().then(() => {
      inputEl?.focus({ preventScroll: true });
      inputEl?.select();
    });
  });

  // CAPTURE, so the dock's own Escape does not close the pane on the same
  // press. The ControlContextMenu recipe.
  $effect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onclose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  function commit(): void {
    // Untouched text is not an edit: the shown value is rounded, and writing it
    // back would move the control by the rounding.
    if (text.trim() === seed) {
      onclose();
      return;
    }
    const v = parseTypedValue(text, spec);
    if (v === null) {
      rejected = true;
      inputEl?.select();
      return;
    }
    oncommit(v);
    onclose();
  }

  function onKeydown(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      // The Enter that opened the field may still be held down.
      if (!e.repeat) commit();
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  }
</script>

<!-- `data-selector-menu` marks a portaled piece of a control, so a topbar menu
     that hosts the control does not read a click here as a click away. -->
<div use:portal data-selector-menu>
  <div
    class="value-entry-overlay"
    onclick={onclose}
    oncontextmenu={(e) => { e.preventDefault(); onclose(); }}
    role="presentation"
  ></div>
  <div
    class="value-entry"
    use:clampMenu={{ x, y, flip: false }}
    role="dialog"
    aria-label={`Set ${label}`}
    data-testid="value-entry"
  >
    <div class="name">{label}</div>
    <div class="row">
      <input
        bind:this={inputEl}
        bind:value={text}
        type="text"
        autocomplete="off"
        spellcheck="false"
        aria-label={label}
        aria-invalid={rejected}
        aria-describedby="value-entry-hint"
        data-testid="value-entry-input"
        onkeydown={onKeydown}
        oninput={() => (rejected = false)}
      />
      {#if units}<span class="units">{units}</span>{/if}
    </div>
    <div class="hint" class:rejected id="value-entry-hint" data-testid="value-entry-hint">
      {rejected ? `Try ${range}` : range}
    </div>
  </div>
</div>

<style>
  /* The band ControlContextMenu uses: above an open patch panel, below modals. */
  .value-entry-overlay {
    position: fixed;
    inset: 0;
    z-index: 2000;
  }
  .value-entry {
    position: fixed;
    z-index: 2001;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    background: var(--module-bg);
    border: 1px solid #404652;
    border-radius: 6px;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
    font-size: 0.85rem;
    color: var(--text);
  }
  .name {
    font-size: max(0.65rem, var(--text-floor));
    text-transform: uppercase;
    letter-spacing: 0;
    color: var(--text-dim);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  input {
    width: 8rem;
    padding: 4px 6px;
    font: inherit;
    font-family: ui-monospace, monospace;
    color: var(--text);
    background: var(--module-bg-deep, #14171c);
    border: 1px solid var(--accent);
    border-radius: 3px;
    outline: none;
  }
  input[aria-invalid='true'] {
    border-color: #fca5a5;
  }
  .units,
  .hint {
    font-size: 0.78rem;
    color: var(--text-dim);
  }
  .hint.rejected {
    color: #fca5a5;
  }
</style>
