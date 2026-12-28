<script lang="ts">
  // Editable module-name label. Lives in every card's title chrome.
  //
  // Default (display) state: shows `node.data.name` (or the computed
  // default if missing). A DOUBLE-click (or Enter while it has focus) swaps in
  // an <input>; Enter / blur commits, Esc cancels.
  //
  // ⚠ NOT A SINGLE CLICK. Blur commits, so one stray click turned the next
  // hotkey into the module's name for everyone in the room, and live code that
  // used the old name stopped working.
  //
  // Uniqueness is enforced by validateRename in $lib/multiplayer/module-naming.
  // Rejection surfaces inline (red text under the input) and the input
  // re-focuses so the user can fix the value without losing keystrokes.
  //
  // Multiplayer: the name lives on `node.data.name` which Y.Doc syncs to
  // every collaborator. Two users editing the same name concurrently
  // resolve via Y.Map last-write-wins — the loser sees the value snap to
  // the winner on the next tick.

  import { isShortcut } from '$lib/graph/shortcuts';
  import { patch, ydoc, undoManager, LOCAL_ORIGIN } from '$lib/graph/store';
  import { nodeVersion } from '$lib/graph/node-versions.svelte';
  import {
    validateRename,
    readName,
    resolveDisplayName,
  } from '$lib/multiplayer/module-naming';
  import type { ModuleNode } from '$lib/graph/types';

  interface Props {
    node: ModuleNode;
    /** Test hook — appears in data-testid on the input/button so cards can
     *  disambiguate between multiple labels (rare; only relevant if a
     *  card later splits its title into multiple zones). Defaults to
     *  'name-label'. */
    testIdSuffix?: string;
    /** Optional display fallback when `node.data.name` is empty. Used by
     *  the in-card title (ModuleTitle.svelte) so an unedited card reads
     *  as the module-type slug (e.g. "WAVESCULPT") instead of the
     *  auto-numbered default (e.g. "WAVESCULPT1"). When omitted we fall
     *  back to `nextDefaultName` — the historical behavior. */
    defaultLabel?: string;
    /**
     * TYPOGRAPHY OWNERSHIP.
     *
     *   'card'    — this component sizes the text (the legacy card title,
     *               which has no type of its own to inherit).
     *   'inherit' — the HOST sizes it and this contributes none of its own.
     *
     * The shell tile's name is a 14.5px/800 row; the card's is 0.7rem
     * monospace. A single hardcoded size cannot serve both, and the shell
     * must keep looking exactly as it does — a rename affordance that
     * restyled every faceplate would be a redesign, not a repair.
     */
    variant?: 'card' | 'inherit';
  }

  let { node, testIdSuffix = 'name-label', defaultLabel, variant = 'card' }: Props = $props();

  // Read the current displayed name (see resolveDisplayName for the
  // precedence rules: node.data.name → defaultLabel → computed default).
  //
  // ⚠ THE READ MUST GO THROUGH nodeVersion(id) AND THE LIVE DOC ENTRY. The
  // syncedstore proxy is not runes-reactive, and the `node` prop keeps its
  // object identity across a rename (hosts hand us the live entry, or a
  // flowNodes entry that identity-reuse keeps stable) — so a plain
  // `$derived(resolveDisplayName(node, …))` re-runs NEVER: commit() wrote the
  // new name into the Y.Doc and the label re-rendered the stale one (#2247,
  // "when I hit enter I am not shown the string"). nodeVersion(id) is the
  // repo's per-node invalidation signal for exactly this; reading the live
  // patch entry (not the prop) is what makes the re-run see the new value —
  // and it is also what makes a PEER's rename re-render here.
  let displayName = $derived.by(() => {
    void nodeVersion(node.id);
    const live = (patch.nodes[node.id] as ModuleNode | undefined) ?? node;
    return resolveDisplayName(live, patch.nodes, defaultLabel);
  });

  let editing = $state(false);
  let draft = $state('');
  let error = $state<string | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);

  function startEdit(e?: Event) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    draft = displayName;
    error = null;
    editing = true;
    queueMicrotask(() => {
      inputEl?.focus();
      inputEl?.select();
    });
  }

  /** Enter only. Space is the button's other native key, and it plays and
   *  stops the rack. */
  function onNameKey(e: KeyboardEvent) {
    if (isShortcut('rename', e) && !e.repeat) startEdit(e);
  }

  function commit() {
    // Removing the focused field fires a last blur. After Esc that must not
    // write the name being thrown away.
    if (!editing) return;
    const result = validateRename(patch.nodes, node.id, draft);
    if (!result.ok) {
      error = result.error;
      // Stay in edit mode so the user can fix it.
      queueMicrotask(() => inputEl?.focus());
      return;
    }
    // Same value → no-op write (Y.Doc dedupes anyway, but skip cleanly).
    // Compare against the LIVE entry, not the prop — the prop can be a stale
    // snapshot, and a stale compare would skip a write the doc needs.
    if (result.name !== readName((patch.nodes[node.id] as ModuleNode | undefined) ?? node)) {
      undoManager.stopCapturing(); // its own undo step, whatever came just before
      ydoc.transact(() => {
        const target = patch.nodes[node.id];
        if (!target) return;
        if (!target.data) target.data = {};
        target.data.name = result.name;
      }, LOCAL_ORIGIN);
    }
    editing = false;
    error = null;
  }

  function cancel() {
    editing = false;
    error = null;
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    }
  }
</script>

<span class="name-label" class:inherit={variant === 'inherit'} data-testid={testIdSuffix}>
  {#if editing}
    <input
      bind:this={inputEl}
      bind:value={draft}
      onkeydown={onKey}
      onblur={commit}
      class="name-input nodrag"
      class:inherit={variant === 'inherit'}
      data-testid="{testIdSuffix}-input"
      maxlength="32"
      autocomplete="off"
      spellcheck="false"
      aria-label="Edit module name"
    />
    {#if error}
      <span class="name-error" data-testid="{testIdSuffix}-error">{error}</span>
    {/if}
  {:else}
    <!-- `.nodrag` keeps SvelteFlow's card-drag from starting on the name
         button, which would fight with the double-click that renames. The card
         is still draggable from any other part of its title bar / chrome
         (the button is a small inline element centered inside the wider
         `.title` block). -->
    <button
      type="button"
      class="name-button nodrag"
      class:inherit={variant === 'inherit'}
      data-testid="{testIdSuffix}-button"
      title="Double-click to rename"
      ondblclick={startEdit}
      onkeydown={onNameKey}
    >{displayName}</button>
  {/if}
</span>

<style>
  /* ── variant: inherit ──────────────────────────────────────────────────
     The host owns the type. Everything here is a RESET plus the ellipsis
     behaviour a one-line name row needs, so the button reads as the text it
     replaced rather than as a control sitting inside it. */
  .name-label.inherit {
    display: block;
    flex: 1 1 auto;
    min-width: 0;
    max-width: 100%;
  }
  .name-button.inherit,
  .name-input.inherit {
    font: inherit;
    letter-spacing: inherit;
    color: inherit;
    text-align: inherit;
    padding: 0;
    width: 100%;
    min-width: 0;
  }
  .name-button.inherit {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: default;
  }

  .name-label {
    /* Hosted inside the card .title — tight inline display, no extra box.
     * The card already centers + sizes the title; we just style the
     * interactive bit. `max-width: 100%` caps the label at the title
     * header's content box (which now reserves the corner patch-icon zones,
     * see ModuleTitle) so a long name can't spill past it. */
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    line-height: 1.1;
    max-width: 100%;
  }
  .name-button {
    background: transparent;
    border: 1px solid transparent;
    color: inherit;
    font: inherit;
    font-family: ui-monospace, monospace;
    font-size: max(0.7rem, var(--text-floor));
    letter-spacing: 0;
    padding: 1px 6px;
    border-radius: 2px;
    cursor: default;
    transition: border-color 80ms ease-out, background 80ms ease-out;
    /* Reset button look so it sits inline like static text. */
    appearance: none;
    -webkit-appearance: none;
    /* Keep a too-long name on ONE line and ellipsize it rather than wrapping
     * (which would grow the card height) or running under the corner icons.
     * No effect on names that already fit — display is byte-identical. */
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name-button:hover,
  .name-button:focus-visible {
    border-color: var(--accent-dim);
    background: rgba(0, 240, 255, 0.06);
    outline: none;
  }
  .name-input {
    background: var(--module-bg-deep, rgba(20, 23, 28, 0.85));
    color: var(--text);
    border: 1px solid var(--accent);
    border-radius: 2px;
    padding: 1px 6px;
    font: inherit;
    font-family: ui-monospace, monospace;
    font-size: max(0.7rem, var(--text-floor));
    letter-spacing: 0;
    text-align: center;
    /* Wide enough to comfortably show 12+ chars at this font size. */
    width: 8.5rem;
    outline: none;
  }
  .name-error {
    font-size: max(0.55rem, var(--text-floor));
    color: #fca5a5;
    background: rgba(248, 113, 113, 0.08);
    padding: 1px 6px;
    border-radius: 2px;
    max-width: 12rem;
  }
</style>
