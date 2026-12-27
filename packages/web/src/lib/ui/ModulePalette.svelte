<script lang="ts">
  // Searchable popup palette for adding modules. Right-click an empty spot
  // on the canvas to open. Type to filter; click to spawn.
  //
  // Layout:
  //  - When the search box is EMPTY, render a 2-level nested menu:
  //      Audio modules ▸ (Full voices / Modular / complex / Utility / Effects / …)
  //      Video modules ▸ (Sources / Processors / Utilities)
  //      Hybrid        ▸ (flat list — SCOPE + viz-VCOs + meta tools)
  //    Click a top-level row to expand its sub-categories; click a sub-
  //    category row to expand its items. One top + one sub stay expanded
  //    at a time so the panel doesn't grow unboundedly.
  //  - When the user TYPES, the menu collapses to a flat filtered list so
  //    `Reverb` <Enter> still picks Reverb without drilling. Existing
  //    palette E2E tests rely on this search-mode flatness.
  //  - Every module row is two lines: the name, then the def's own `docs.blurb`.
  import { isShortcut } from '$lib/graph/shortcuts';
  import { listModuleDefs } from '$lib/audio/module-registry';
  import { listVideoModuleDefs } from '$lib/video/module-registry';
  import { listMetaModuleDefs } from '$lib/meta/module-registry';
  import { patch } from '$lib/graph/store';
  import { groupDefs, subSlug, TOP_ORDER, type TopCategory } from '$lib/ui/module-categories';
  import { searchModules, type SearchableModule } from '$lib/ui/module-search';
  import { canAddModule } from '$lib/doom/doom-gating';

  interface Props {
    open: boolean;
    /** Screen-space position to anchor the palette popup. */
    x: number;
    y: number;
    /** Whether the LOCAL user owns the rackspace. Owner-only modules (DOOM)
     *  are hidden from the palette for explicit non-owners. `undefined` =
     *  single-user / no-provider rack (sole de-facto owner — owner-only
     *  modules stay addable). */
    isRackOwner?: boolean;
    /** Called with the chosen module type when the user picks one. */
    onselect: (type: string) => void;
    /** Called when the palette wants to dismiss itself (Esc, click outside). */
    onclose: () => void;
    /** Optional: triggered by the Organize modules entry. When provided the
     *  entry is shown; the palette closes after invoking. */
    onorganize?: () => void;
  }

  let {
    open = $bindable(false),
    x,
    y,
    isRackOwner,
    onselect,
    onclose,
    onorganize,
  }: Props = $props();

  /** Count instances of a module type currently in the patch. */
  function instanceCount(type: string): number {
    let n = 0;
    for (const node of Object.values(patch.nodes)) {
      if (node && node.type === type) n++;
    }
    return n;
  }

  let search = $state('');
  let inputEl: HTMLInputElement | null = $state(null);

  // Which top + sub the user has drilled into. `null` means "show the
  // top-level list with all groups collapsed". Re-typed on every open
  // (and cleared when search is non-empty).
  let openTop: TopCategory | null = $state(null);
  let openSub: string | null = $state(null);

  // Viewport clamp: the shared clampMenu action keeps the WHOLE palette
  // in view (flip/clamp at the right/bottom edges, re-clamp when drilling
  // into a category resizes the box — the old one-shot effect missed that).
  import { clampMenu } from '$lib/ui/menu-viewport-action';

  // Re-read defs each open in case modules were registered after first
  // import. Also drop any module at its `maxInstances` cap — first-line UI
  // enforcement for singletons (engine.addNode is the defensive last line).
  let allDefs = $derived(
    open
      ? [
          ...listModuleDefs(),
          ...listVideoModuleDefs(),
          ...listMetaModuleDefs(),
        ].filter(
          (d) => d.maxInstances === undefined || instanceCount(d.type) < d.maxInstances,
        )
        // Owner-only modules (DOOM, round 5) are hidden from the palette for
        // explicit non-owners — they can't instantiate the widget.
        .filter((d) => canAddModule(d.type, isRackOwner))
      : [],
  );

  // Search mode: flat filtered list, RANKED so the most relevant match is
  // first (Enter picks filtered[0]). Name matches come before description
  // matches; see $lib/ui/module-search.ts.
  let filtered = $derived(searchModules(allDefs, search));

  // Nested mode: top → sub → defs. Unknown modules surface in an
  // Uncategorized bucket so newly-landed modules from parallel agents
  // (from parallel module PRs) stay addable even before they're classified.
  let grouped = $derived(groupDefs(allDefs));

  $effect(() => {
    if (open) {
      // Defer focus to next microtask so the input is mounted.
      queueMicrotask(() => inputEl?.focus());
      // Re-open with everything collapsed so the user always lands on
      // the top-level list.
      openTop = null;
      openSub = null;
    } else {
      search = '';
    }
  });

  // Typing into the search box implicitly clears the drill-down state
  // so search results aren't visually confused with nested-mode rows.
  $effect(() => {
    if (search) {
      openTop = null;
      openSub = null;
    }
  });

  function pick(type: string) {
    onselect(type);
    onclose();
  }

  function pickOrganize() {
    onorganize?.();
    onclose();
  }

  function toggleTop(t: TopCategory) {
    if (openTop === t) {
      openTop = null;
      openSub = null;
    } else {
      openTop = t;
      openSub = null;
    }
  }

  function toggleSub(name: string) {
    openSub = openSub === name ? null : name;
  }

  function onKeydown(e: KeyboardEvent) {
    if (isShortcut('close', e)) {
      e.preventDefault();
      onclose();
    } else if (isShortcut('add-first', e)) {
      // Pick the first filtered module (search-mode shortcut).
      const first = filtered[0];
      if (first) pick(first.type);
    }
  }
</script>

<!-- One module: its name, and under it the def's own `docs.blurb`. The name alone
     stays the button's accessible name; the blurb is its description. -->
{#snippet moduleRow(def: SearchableModule, indent: string)}
  {@const blurb = def.docs?.blurb}
  <button
    class="item {indent}"
    onclick={() => pick(def.type)}
    data-testid="palette-item-{def.type}"
    aria-label={def.label}
    aria-describedby={blurb ? `palette-blurb-${def.type}` : undefined}
  >
    <span class="name">{def.label}</span>
    {#if blurb}
      <span class="blurb" id="palette-blurb-{def.type}">{blurb}</span>
    {/if}
  </button>
{/snippet}

{#if open}
  <div class="palette-overlay" onclick={onclose} role="presentation"></div>
  <div
    class="module-palette"
    use:clampMenu={{ x, y }}
    onkeydown={onKeydown}
    role="dialog"
          tabindex="-1"
    aria-label="Add module"
  >
    <input
      bind:this={inputEl}
      bind:value={search}
      placeholder="Add module… (type to filter, Enter to add)"
      autocomplete="off"
      spellcheck="false"
    />
    <div class="palette-body">
      <!-- ⚠ TWO TOOL ENTRIES ARE GONE WITH THE GROUP! MODULE: "Create
           instrument" (which armed the lasso) and "Insert saved instrument…"
           (which opened the saved-groups library picker). `onorganize` is the
           only tool left, so it gates the section header on its own. -->
      {#if onorganize}
        <div class="category">tools</div>
        <button class="item tool" onclick={pickOrganize} data-testid="palette-organize">
          Organize modules
        </button>
      {/if}

      {#if search}
        <!-- Search mode: flat filtered results. -->
        {#if filtered.length === 0}
          <div class="empty">no matches</div>
        {/if}
        {#each filtered as def (def.type)}
          {@render moduleRow(def, '')}
        {/each}
      {:else}
        <!-- Nested mode: Audio / Video / Hybrid / (Uncategorized). -->
        {#if grouped.length === 0}
          <div class="empty">no modules registered</div>
        {/if}
        {#each grouped as g (g.top)}
          {@const expanded = openTop === g.top}
          <button
            type="button"
            class="top-row"
            class:expanded
            onclick={() => toggleTop(g.top)}
            data-testid="palette-top-{g.top.toLowerCase().replace(/\s+/g, '-')}"
            aria-expanded={expanded}
          >
            <span class="caret">{expanded ? '▾' : '▸'}</span>
            <span>{g.top}</span>
          </button>
          {#if expanded}
            {#each g.subs as sub (g.top + ':' + sub.name)}
              <!-- A sub whose name matches its top renders flat — items
                   live directly under the top-level row, no sub-category
                   indirection. Used by Hybrid (one sub named Hybrid) and
                   by Ports (mixed: Ports/Ports renders flat with dx7,
                   cloudseed; Ports/Mutable renders as a
                   labelled sub-expander below them). -->
              {@const flat = sub.name === g.top}
              {#if flat}
                {#each sub.defs as def (def.type)}
                  {@render moduleRow(def, 'indented')}
                {/each}
              {:else}
                {@const subExpanded = openSub === sub.name}
                <button
                  type="button"
                  class="sub-row"
                  class:expanded={subExpanded}
                  onclick={() => toggleSub(sub.name)}
                  data-testid="palette-sub-{subSlug(sub.name)}"
                  aria-expanded={subExpanded}
                >
                  <span class="caret">{subExpanded ? '▾' : '▸'}</span>
                  <span>{sub.name}</span>
                </button>
                {#if subExpanded}
                  {#each sub.defs as def (def.type)}
                    {@render moduleRow(def, 'indented-2')}
                  {/each}
                {/if}
              {/if}
            {/each}
          {/if}
        {/each}
      {/if}
    </div>
  </div>
{/if}

<style>
  .palette-overlay {
    position: fixed;
    inset: 0;
    z-index: 100;
  }
  .module-palette {
    position: fixed;
    z-index: 101;
    width: 380px;
    max-width: calc(100vw - 12px);
    max-height: 60vh;
    display: flex;
    flex-direction: column;
    background: var(--module-bg);
    border: 1px solid #404652;
    border-radius: 6px;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
    overflow: hidden;
    font-size: 0.85rem;
  }
  .module-palette input {
    background: #14171c;
    color: var(--text);
    border: none;
    border-bottom: 1px solid #2a2f3a;
    padding: 0.6rem 0.8rem;
    outline: none;
    font-family: inherit;
    font-size: 0.85rem;
  }
  .module-palette input::placeholder {
    color: var(--text-dim);
  }
  .palette-body {
    overflow-y: auto;
    padding: 4px 0;
  }
  .top-row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    background: rgba(96, 165, 250, 0.08);
    border: none;
    border-top: 1px solid #2a2f3a;
    border-bottom: 1px solid #2a2f3a;
    color: var(--text);
    text-align: left;
    padding: 8px 12px;
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    font-weight: 600;
    font-family: inherit;
    cursor: pointer;
  }
  .top-row:first-child {
    border-top: none;
  }
  .top-row:hover,
  .top-row:focus-visible {
    background: rgba(96, 165, 250, 0.16);
    outline: none;
  }
  .sub-row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    background: transparent;
    border: none;
    color: var(--text-dim);
    text-align: left;
    padding: 6px 12px 6px 22px;
    font-size: max(0.7rem, var(--text-floor));
    text-transform: uppercase;
    letter-spacing: 0;
    font-family: inherit;
    cursor: pointer;
  }
  .sub-row:hover,
  .sub-row:focus-visible {
    background: rgba(96, 165, 250, 0.1);
    color: var(--text);
    outline: none;
  }
  .caret {
    display: inline-block;
    width: 0.8em;
    color: var(--text-dim);
  }
  .category {
    font-size: max(0.65rem, var(--text-floor));
    text-transform: uppercase;
    letter-spacing: 0;
    color: var(--text-dim);
    padding: 8px 12px 4px;
    pointer-events: none;
  }
  .item {
    display: block;
    width: 100%;
    background: transparent;
    border: none;
    color: var(--text);
    text-align: left;
    padding: 4px 12px;
    font-size: 0.85rem;
    font-family: inherit;
    cursor: pointer;
  }
  .item .name,
  .item .blurb {
    display: block;
    line-height: 1.25;
  }
  .item .blurb {
    color: var(--text-dim);
    font-size: max(0.7rem, var(--text-floor));
  }
  .item.indented {
    padding-left: 24px;
  }
  .item.indented-2 {
    padding-left: 36px;
  }
  .item:hover,
  .item:focus-visible {
    background: rgba(96, 165, 250, 0.1);
    outline: none;
  }
  .item.tool {
    padding: 6px 12px;
    color: var(--text);
  }
  .empty {
    color: var(--text-dim);
    padding: 12px;
    text-align: center;
    font-size: 0.8rem;
  }
</style>
