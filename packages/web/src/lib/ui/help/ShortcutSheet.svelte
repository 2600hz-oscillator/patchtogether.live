<script lang="ts">
  // EVERY KEYBOARD SHORTCUT, AS A LIST (`?`). It draws the shortcut table
  // (graph/shortcuts.ts), so it cannot say something the keys do not do.
  //
  // A native modal dialog, like RackDialog: the rack underneath cannot be
  // clicked or focused while it is up, and its shortcuts are off.
  import {
    DOOM_KEYS,
    SHORTCUTS,
    SHORTCUT_GROUPS,
    SHORTCUT_OFF_NOTES,
    isShortcut,
    shortcutLabel,
    shortcutLabels,
  } from '$lib/graph/shortcuts';
  import { helpOverlay } from './help-overlay.svelte';

  const groups = SHORTCUT_GROUPS.map((g) => ({
    ...g,
    rows: SHORTCUTS.filter((s) => s.group === g.id).map((s) => ({
      id: s.id as string,
      keys: shortcutLabels(s.id) as readonly string[],
      does: s.does,
    })),
  }));
  const doom = {
    id: 'doom',
    title: 'While you play Doom',
    rows: DOOM_KEYS.map((k) => ({ id: k.does, keys: k.keys, does: k.does })),
  };

  let el = $state<HTMLDialogElement | null>(null);
  let list = $state<HTMLElement | null>(null);

  $effect(() => {
    const dialog = el;
    if (!dialog) return;
    dialog.showModal();
    // Focus on the list, so the arrows and Page Down scroll it.
    list?.focus();
    // The browser's own handling (Esc closes, the arrows scroll) is not
    // stopped by this; every shortcut of the rack is.
    const keep = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (isShortcut('sheet', e)) {
        e.preventDefault();
        helpOverlay.closeSheet();
      }
    };
    window.addEventListener('keydown', keep, true);
    return () => {
      window.removeEventListener('keydown', keep, true);
      dialog.close();
    };
  });
</script>

{#snippet section(id: string, title: string, rows: readonly { id: string; keys: readonly string[]; does: string }[])}
  <section data-group={id}>
    <h3>{title}</h3>
    <dl>
      {#each rows as r (r.id)}
        <div data-shortcut={r.id}>
          <dt>
            {#each r.keys as k, i (k)}{#if i > 0}<span class="or">or</span>{/if}<kbd>{k}</kbd>{/each}
          </dt>
          <dd>{r.does}</dd>
        </div>
      {/each}
    </dl>
  </section>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -- the click is only for the dimmed area around the sheet; Esc and the button close it from the keyboard -->
<dialog
  bind:this={el}
  data-testid="shortcut-sheet"
  aria-labelledby="shortcut-sheet-title"
  onclick={(e) => {
    if (e.target === e.currentTarget) helpOverlay.closeSheet();
  }}
  oncancel={(e) => {
    e.preventDefault();
    helpOverlay.closeSheet();
  }}
>
  <div class="sheet">
    <header>
      <h2 id="shortcut-sheet-title">Keyboard shortcuts</h2>
      <button type="button" class="x" data-testid="shortcut-sheet-close" onclick={() => helpOverlay.closeSheet()}>
        <kbd>{shortcutLabel('sheet')}</kbd> or <kbd>{shortcutLabel('close')}</kbd> to close
      </button>
    </header>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -- a scrolling list needs focus for the arrow keys to scroll it -->
    <div class="list" bind:this={list} tabindex="0" role="region" aria-label="All shortcuts">
      <div class="cols">
        {#each groups as g (g.id)}
          {@render section(g.id, g.title, g.rows)}
        {/each}
        {@render section(doom.id, doom.title, doom.rows)}
      </div>
      <section class="off" data-testid="shortcut-sheet-off">
        <h3>When a key does nothing</h3>
        <ul>
          {#each SHORTCUT_OFF_NOTES as note (note)}<li>{note}</li>{/each}
        </ul>
      </section>
    </div>
  </div>
</dialog>

<style>
  dialog {
    width: min(1000px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    margin: auto;
    padding: 0;
    overflow: hidden;
    border: 1px solid #363c46;
    border-radius: 10px;
    background: #14171c;
    color: #eef1f5;
    font-family: system-ui, sans-serif;
    font-size: 13px;
    line-height: 1.4;
    box-shadow: 0 30px 90px rgb(0 0 0 / 70%);
  }
  dialog::backdrop {
    background: rgb(6 8 12 / 60%);
  }
  .sheet {
    display: flex;
    flex-direction: column;
    max-height: calc(100vh - 34px);
  }
  header {
    display: flex;
    align-items: baseline;
    gap: 14px;
    padding: 16px 22px 10px;
    border-bottom: 1px solid #262b33;
  }
  h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
  }
  .x {
    margin-left: auto;
    padding: 2px 4px;
    border: 0;
    background: none;
    color: #9aa2ad;
    font: inherit;
    cursor: pointer;
  }
  .list {
    min-height: 0;
    padding: 6px 22px 18px;
    overflow: auto;
  }
  .list:focus {
    outline: none;
  }
  .cols {
    columns: 2;
    column-gap: 36px;
  }
  @media (max-width: 760px) {
    .cols {
      columns: 1;
    }
  }
  section {
    padding-top: 14px;
    break-inside: avoid;
  }
  h3 {
    margin: 0 0 4px;
    color: #9aa2ad;
    font-size: 12px;
    font-weight: 600;
  }
  dl,
  ul {
    margin: 0;
  }
  dl > div {
    display: grid;
    grid-template-columns: 150px 1fr;
    gap: 12px;
    padding: 4px 0;
  }
  dd {
    margin: 0;
    color: #c3c9d3;
  }
  .or {
    margin: 0 5px;
    color: #9aa2ad;
    font-size: 11px;
  }
  kbd {
    display: inline-block;
    padding: 1px 6px;
    border: 1px solid #454c58;
    border-bottom-width: 2px;
    border-radius: 4px;
    background: #262b33;
    color: #eef1f5;
    font:
      600 11px ui-monospace,
      Menlo,
      monospace;
    white-space: nowrap;
  }
  .off {
    margin-top: 6px;
    border-top: 1px solid #262b33;
    color: #c3c9d3;
  }
  ul {
    padding-left: 18px;
  }
</style>
