<script lang="ts">
  // DockFullView — ONE PANE of the bottom dock: a module's full faceplate.
  //
  // The owner-approved RACKLINE dock faceplate (fullcard-mocks kit §3/§4 +
  // ux-fullview.html Section B). Domain accent lip + glow, grip, title bar
  // (badge + name + "<label> · lane N" sub), a window-control trio (undock /
  // collapse-to-lane / close) with the zoom control under it, a tab-rail seam (real
  // per-section tabs above the dockTabPlan threshold, one MODULE chip below
  // it), and a .page > .editor that mounts <ModuleShell view="dock-full">
  // (effTier 'dock').
  //
  // ── ZOOM (owner request 2026-12-21: "apply that to ALL modules in the dock")
  // Every pane has the zoom the mixer's tray used to be alone in having. In a
  // pane it shows as a small `100%` under the window buttons; pointing at it,
  // reaching it with the keyboard or tapping it brings out − and + (owner
  // ruling 2026-12-21: a compact % button, so that no pane is wider than it
  // was before zoom existed). It scales the CONTENT — front and rear — and
  // never the title bar, through the same `DockZoomFrame` / `DockZoomControls`
  // a parked rail card uses. The one exclusion is by module type
  // (`isZoomablePaneType`, owner ruling 5): DOOM's pane has no zoom control
  // and ignores the wheel gesture.
  //
  // ── THE PANE IS THE DOCK FRAME (`data-dock-card` / `data-dock-card-frame`) ──
  // Those two anchors are how `Canvas.cardRectFor`, `PickupCable` and the patch
  // menu find the on-screen rectangle of a module whose canvas presence is a
  // stub — or nothing at all. They sit on THIS pane's own frame.
  //
  // ⚠ THEY USED TO SIT ON A WRAPPER THAT ONLY THE SECOND BRANCH EMITTED, and
  // that made them a property of the CONTENT rather than of the DOCK. When the
  // second branch went, `cardRectFor` lost its frame for every full-view
  // occupant and fell through to `.svelte-flow__node[data-id]` — which a
  // CANVAS-HIDDEN occupant does not have. The built-in clip player is exactly
  // that shape (`pinned-clipplayer`, `isCanvasHiddenNode`), so `c` → patch → to…
  // resolved NULL and the picker fell back to the raw cursor instead of the
  // pane edge: the owner-reported "patch to is a mess in terms of where the
  // menu spawns", returning by a different route. Anchoring the PANE is what
  // `cardRectFor`'s own comment always claimed the contract was.
  //
  // They are attributes on elements the frame already had, deliberately — no
  // wrapper element, so the dock's measured geometry is unchanged.
  //
  // Close / collapse-to-lane both call dockStore.closeFullView(node.id) —
  // closing THIS pane only (the module's lane tile stays in place — Option
  // #1). Any number of panes can be open side by side; Esc closes them all
  // (Canvas's dock-key handler). Transient: never a persisted dock ENTRY.
  //
  // The built-in CLIP PLAYER, MIXER and ELECTRA CONTROL (`pinned-*`) are
  // panes too (`c`, `m`, `e` = expand): real nodes with real defs, so each
  // gets the same faceplate as any other occupant, and the flip key (Tab)
  // flips it to its def-driven RearCard jack field.

  import './_dock-faceplate.css';
  import type { ModuleNode, ParamDef, PortDef } from '$lib/graph/types';
  import { getModuleDef } from '$lib/audio/module-registry';
  import { getVideoModuleDef } from '$lib/video/module-registry';
  import { getMetaModuleDef } from '$lib/meta/module-registry';
  import { domainClassForDef, type ShellDefLike } from '$lib/ui/workflow/module-shell-model';
  import { dockFacePlan, type FaceDefLike } from '$lib/ui/workflow/curated-face';
  import { activeDockTab, dockTabPlan, dockTabRailFit } from '$lib/ui/workflow/dock-tabs-model';
  import { faceTabRequest, requestFaceTab } from '$lib/ui/workflow/face-tab-request.svelte';
  import {
    faceHasAnnotations,
    heroFacePlan,
    type FaceplateDefLike,
  } from '$lib/ui/workflow/dock-faceplate-model';
  import { isAnnotating, toggleAnnotate } from '$lib/ui/annotate-mode.svelte';
  import ModuleShell from '$lib/ui/modules/ModuleShell.svelte';
  import RearCard from '$lib/ui/workflow/RearCard.svelte';
  import type { RearDefLike } from '$lib/ui/workflow/rear-card-model';
  import DockZoomControls from './DockZoomControls.svelte';
  import DockZoomFrame from './DockZoomFrame.svelte';
  import { effectivePaneScale, isZoomablePaneType } from './dock-zoom';

  interface Props {
    /** The full-view node (live snapshot entry — `data` is the live proxy). */
    node: ModuleNode;
    /** Header display name. */
    title: string;
    /** Close the full-view (✕ / ESC). */
    onClose: () => void;
    /** Collapse to lane (keeps the lane tile; same as close in P0.3b). */
    onCollapse: () => void;
    /** Undock → promote to a persisted entry. Omitted in P0.3b (the full-view
     *  was never a persisted entry); shown disabled-free when it lands. */
    onUndock?: () => void;
    /** REAR CARD (RearCard.svelte + rear-card-model.ts): TRUE flips this pane to the flip-side
     *  patch field. Canvas feeds dockStore.fullViewFlipped — the view-global
     *  flip-key (Tab) flip seam — so every open pane flips together; the
     *  per-pane surface is this prop + the `data-flipped` attr. */
    flipped?: boolean;
    /** This pane's content scale (dockStore.paneScaleOf; 0.5–1.5). */
    scale?: number;
    /** Step the scale one notch (dockStore.stepPaneScaleOf). */
    onStepScale?: (direction: 1 | -1) => void;
    /** Reset the scale to 100%. */
    onResetScale?: () => void;
  }
  let {
    node,
    title,
    onClose,
    onCollapse,
    onUndock,
    flipped = false,
    scale = 1,
    onStepScale,
    onResetScale,
  }: Props = $props();

  /** May this pane be zoomed at all? An exclusion BY MODULE TYPE, decided here
   *  in the dock host (owner ruling 5 — DOOM's pane has no zoom). */
  let zoomable = $derived(isZoomablePaneType(node.type) && !!onStepScale && !!onResetScale);
  /** The scale the content is DRAWN at — 100% for a type that cannot zoom,
   *  whatever is stored for it. */
  let drawnScale = $derived(zoomable ? effectivePaneScale(node.type, scale) : 1);

  function defLookup(type: string) {
    return getModuleDef(type) ?? getVideoModuleDef(type) ?? getMetaModuleDef(type);
  }
  let def = $derived(
    defLookup(node.type) as
      | (ShellDefLike & { label?: string; inputs?: readonly PortDef[]; params?: readonly ParamDef[] })
      | undefined,
  );

  /** Kit domain class (.audio/.cv/.gate/.video/.poly) — paints the whole face. */
  let domain = $derived(domainClassForDef(def));

  /** Badge initials from the type id (curated def.badge reads better; P1). */
  let badge = $derived(node.type.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '??');

  /**
   * Mono sub: "<def label> · lane N" (mock "FM synthesizer · lane 3").
   *
   * ⚠ THE TYPE CHECK IS LOAD-BEARING — THIS IS THE THIRD SITE OF ONE CRASH, and
   * the two that were already repaired name it in full: see `laneFlowLabel`
   * (`$lib/ui/workflow/module-shell-model`) and `ModuleShellPlaceholder`. Short
   * form: `node.data` is an open `Record<string, unknown>` that every module owns
   * its own shape of, so `{ channel?: number }` was a claim about a key, not a
   * fact about it. `tvLibrarian` writes `data.channel` as a `TvChannelMeta`
   * OBJECT, and the value read back through the Y-backed `patch` proxy is a
   * Y.Map proxy with no usable `toString` / `valueOf` / `Symbol.toPrimitive` — so
   * interpolating it raises `TypeError: Cannot convert object to primitive value`
   * INSIDE the `$derived` and takes the whole dock view down. A plain object
   * would have printed `· lane [object Object]`; this one throws.
   *
   * Found by `tv-librarian-face.spec.ts` as an unexpected `pageerror`: a tuned
   * tvLibrarian could not have its faceplate re-opened after the pane was closed.
   * ⚠ It is PRE-EXISTING and independent of that promotion — this `$derived`
   * runs for every dock occupant, whatever surface it paints, so any tuned
   * tvLibrarian reached the same line.
   *
   * The fix is the TYPE CHECK, not a try/catch: the label means "mixer lane N",
   * and a value that is not a number is not that. Deny by default — an unknown
   * shape falls through to the plain label rather than being coerced.
   */
  let sub = $derived.by(() => {
    const label = def?.label ?? node.type;
    const d = node.data as Readonly<Record<string, unknown>> | undefined;
    if (typeof d?.channel === 'number' && Number.isFinite(d.channel)) {
      return `${label} · lane ${d.channel}`;
    }
    if (typeof d?.sendSlot === 'number' && Number.isFinite(d.sendSlot)) {
      return `${label} · send ${d.sendSlot}`;
    }
    return label;
  });

  // ── PF-16: REAL PER-SECTION TABS ────────────────────────────────────────
  //
  // The rail used to be one hard-coded "MODULE" chip with a `real per-op tabs
  // are P1` comment. It becomes the module's own `face.pages`, but ONLY for a
  // face that genuinely cannot be read as one scrolling column — `dockTabPlan`
  // owns that threshold and its measured argument, and BOTH sides go through
  // it (this rail and ModuleShell's band hiding) so they can never disagree
  // about whether a face is tabbed.
  //
  // A def that declares no sections keeps the single MODULE chip and scrolls.
  // ⚠ THE RAIL IS COMPUTED FROM THE POST-HERO BANDS, and it MUST be. This used
  // to read `dockTabPlan(dockFacePlan(def))` — the bands BEFORE the hero split —
  // while ModuleShell hides bands using the bands AFTER it (`heroSplit.bands`).
  // The two agree only while no hero EMPTIES its band, and `heroFacePlan` drops
  // a band whose every control was promoted (a labelled void otherwise). The
  // first face to promote a lone control out of its own band would therefore
  // paint N tabs against N-1 hideable bands: one rail chip opening onto nothing,
  // which is exactly the "rail with no matching hide" this model's header calls
  // a blank faceplate. spirographs is that face (`count` is its whole hero), and
  // the fix is to ask the SAME question both consumers ask.
  let tabs = $derived(
    def
      ? dockTabPlan(
          heroFacePlan(def as FaceplateDefLike, dockFacePlan(def as FaceDefLike)).bands,
          'dock-full',
          def as FaceplateDefLike,
        )
      : null,
  );
  // ⚠ THE REQUESTED TAB IS NODE-KEYED, NOT COMPONENT STATE, and both halves of
  // that matter. It SURVIVES the pane closing and re-opening (this component
  // unmounts on every close, so a local `$state` snapped the face back to its
  // first band each time, where the legacy cards these faceplates replace keep
  // their view for as long as the node is on the canvas); and it is REACHABLE
  // from inside the faceplate, which is what lets a face NAVIGATE ITS OWN RAIL
  // — the clip player's double-click-a-pad-to-edit-it, the gesture its legacy
  // card has always had. See `face-tab-request.svelte.ts` for the argument.
  let activeTab = $derived(tabs ? activeDockTab(tabs, faceTabRequest(node.id)) : undefined);
  /** `face.tabRail: 'fit'` — one row of tabs sharing the faceplate's width. The
   *  rail markup is the same either way; this only adds `data-rail="fit"`, and
   *  only to a rail that `dockTabPlan` said to paint. An ATTRIBUTE rather than
   *  a `class:` directive on purpose: a directive makes Svelte write the class
   *  attribute at runtime, which reorders the attributes of every rail, and
   *  an undefined attribute is simply absent, so every other face's rail is
   *  the same markup byte for byte. */
  let railFit = $derived(dockTabRailFit(tabs, def as FaceplateDefLike | undefined));

  // ── PF-20: THE CONTEXT SIDEBAR — DELETED, 2026-08-19 ────────────────────
  //
  // There is no sidebar column, no `sidebarPlan`, and no `.page.has-sidebar`
  // grid. The owner refused the surface by name — "I DO NOT WANT THESE RIGHT
  // HAND TEXT AREAS I DO NOT WANT EXTRA TEXT. i explicitly already dictated
  // that several times" — and the editor now gets the full width of the page
  // unconditionally, which is what "we reclaim the vertical space" asked for:
  // a tall text column forced the whole `.page` row to its own height.
  //
  // ⚠ Do not re-introduce a second column here for context, presets or
  // measurements. `ModuleFaceHero` in graph/types.ts carries the ruling set and
  // `face-resting-text-source.test.ts` denies the SHAPE, not just this
  // mechanism.

  // ── ANNOTATIONS — the DOCK-LEVEL toggle ─────────────────────────────────
  //
  // Owner (2026-08-02): the section prose "belongs as annotation text but not
  // on the card unless annotation is turned on".
  //
  // WHY THE TOGGLE LIVES HERE, in the pane's title bar:
  //   * It is a PANE-LEVEL VIEW control, the same class of thing as the
  //     undock / collapse / close trio beside it — it changes how this
  //     faceplate is shown, not what the module is. A per-card toggle would
  //     repeat the same switch on every band; a global app-chrome switch would
  //     annotate modules you are not looking at.
  //   * The bar is PANE-FIXED CHROME above `.faceplate-scroll`, so it is
  //     reachable at any pane width and any scroll position. The obvious other
  //     home — the tab rail — is `overflow-x: auto`, so on an 8-band face
  //     (cloudseed) a right-aligned control there scrolls out of reach.
  //   * It is hidden on the REAR flip: the rear card is a patch field with no
  //     prose to annotate, and the bar already swaps its content there.
  //
  // STATE: the EXISTING per-node `annotate-mode.svelte.ts` set — per viewer,
  // keyed by nodeId, NOT `node.data` and NOT the Y.Doc (see the note on
  // ModuleShell's `annotations`, and the dx7-selection precedent). So a
  // rack-mate turning annotations on never touches this view.
  //
  // It renders ONLY for a face that HAS annotation prose. A toggle that
  // reveals nothing is a labelled void — and gating on the DECLARATION (never
  // on a module id) is what
  // makes the affordance appear for adopter #2 without an edit here.
  let annotatable = $derived(def ? faceHasAnnotations(def as FaceplateDefLike) : false);
  let annotationsOn = $derived(isAnnotating(node.id));
</script>

{#snippet tabRail()}
          <div class="tabrail" role="tablist" data-testid="faceplate-tabrail" data-rail={railFit ? 'fit' : undefined}>
            {#if tabs}
              {#each tabs as t (t.id)}
                <!-- `id` + `aria-controls` are the half of the tabs pattern
                     that was missing: without them a screen reader announces
                     eight tabs that control NOTHING, because the band
                     (`role="tabpanel"` on ModuleShell's `.dock-page`) has no
                     way to point back. The band's `aria-labelledby` names this
                     button, so the pairing is stated in both directions. -->
                <button
                  type="button"
                  class="tab"
                  class:on={t.id === activeTab}
                  role="tab"
                  id={`faceplate-tab-${t.id}`}
                  aria-selected={t.id === activeTab}
                  aria-controls={`face-page-${t.id}`}
                  tabindex={t.id === activeTab ? 0 : -1}
                  data-testid={`faceplate-tab-${t.id}`}
                  data-face-tab={t.id}
                  onkeydown={(e) => {
                    // ROVING FOCUS. Arrow keys move between tabs (the pattern's
                    // required interaction); Home/End jump to the ends. Without
                    // this the rail is reachable but not navigable as a tablist.
                    const i = tabs!.findIndex((x) => x.id === activeTab);
                    const n = tabs!.length;
                    let j = -1;
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % n;
                    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + n) % n;
                    else if (e.key === 'Home') j = 0;
                    else if (e.key === 'End') j = n - 1;
                    if (j < 0) return;
                    e.preventDefault();
                    const next = tabs![j]!.id;
                    requestFaceTab(node.id, next);
                    (e.currentTarget as HTMLElement)
                      .parentElement?.querySelector<HTMLElement>(`[data-face-tab="${next}"]`)
                      ?.focus();
                  }}
                  onclick={() => requestFaceTab(node.id, t.id)}
                ><span class="t1">{t.label}</span></button>
              {/each}
            {:else}
              <div class="tab on" data-testid="faceplate-tab"><span class="t1">MODULE</span></div>
            {/if}
          </div>
{/snippet}

<div
  class="dock-faceplate"
  data-testid="dock-full-view"
  data-fullview-node={node.id}
  data-flipped={flipped && def ? 'true' : 'false'}
  data-dock-card={node.id}
  data-dock-type={node.type}
  data-dock-full="true"
  data-dock-scale={drawnScale}
  data-dock-zoomable={zoomable ? 'true' : 'false'}
>
  <!-- OCCUPANT SWAP = REMOUNT ({#key node.id}): opening module B while A is
       expanded must tear A's subtree down and mount B's fresh — never morph
       A's mounted card/shell in place with B's node. In-place morphing
       updated the OLD subtree's deriveds with the NEW node mid-flush
       (curated-face closures over the previous def) and, combined with a
       throwing legacy-card init, wedged the faceplate on the previous
       occupant (the "expand B switched nothing" bug). -->
  {#key node.id}
    <!-- CHROME-FIXED FRAME (owner: per-pane ✕ ALWAYS visible): the faceplate
         frame is a column — grip + title bar (with the .win-ctrls trio, incl.
         the pane ✕) are PANE-FIXED chrome, and ONLY the content region below
         them (.faceplate-scroll > .faceplate-body) scrolls, both axes.
         Pre-fix the WHOLE faceplate lived inside the scroll container, so in
         a pane narrower than its content (then: any 50/50 split pane, at
         ~half the old 900px kit width; now: a pane wider than the window) the
         bar scrolled sideways with the content and the ✕ sat past the pane's
         right edge — invisible in BOTH the front and the flipped rear state
         (the owner screenshot: clipped "REA…" chip, no close anywhere). -->
    <!-- `data-dock-card-frame` — THE MEASURED RECTANGLE. `Canvas.cardRectFor`
         and `PickupCable` edge-align the patch picker / cable pickup to this
         element, so it must be the frame the user sees as "the module", not
         the scroll region inside it. -->
    <div class={`faceplate ${domain}`} data-fullview-domain={domain} data-dock-card-frame>
      <span class="spine" aria-hidden="true"></span>

      <div class="faceplate-grip" data-testid="faceplate-grip" aria-hidden="true"></div>

      <div class="faceplate-bar">
        <div class="face-id">
          <span class="face-badge" aria-hidden="true">{badge}</span>
          <div class="face-who">
            <div class="face-name" title={title}>{title}</div>
            <div class="face-sub">{sub}</div>
          </div>
        </div>
        <div class="face-spacer"></div>
        {#if annotatable && !(flipped && def)}
          <!-- ANNOTATIONS. A real toggle button (`aria-pressed`), not a chip:
               it is the switch that puts the face's authored prose into the
               DOM, so AT must be able to find it and say what state it is in. -->
          <button
            type="button"
            class="annot-btn"
            class:on={annotationsOn}
            data-testid="faceplate-annotations"
            aria-pressed={annotationsOn}
            title="Annotations — show this faceplate's authored notes"
            onclick={() => toggleAnnotate(node.id)}
          >{node.type === 'clipplayer' ? 'HELP' : 'NOTES'}</button>
        {/if}
        {#if flipped && def}
          <!-- REAR state chip — the title bar's only swap on the flip side
               (the frame reads as the same object, turned around). -->
          <span class="rear-chip" data-testid="rear-chip">REAR · PATCH</span>
        {/if}
        <div class="win-ctrls" class:with-zoom={zoomable} data-testid="faceplate-win-ctrls">
          {#if zoomable && onStepScale && onResetScale}
            <!-- ZOOM. A small `100%` hung under the window buttons, in the
                 title bar — so it stays put while the content it scales grows
                 and shrinks under it. It is absolutely placed and takes no
                 room: a pane must be no wider for having it (owner ruling
                 2026-12-21; see DockZoomControls). First in the DOM here so
                 Tab reaches it before the window buttons. -->
            <DockZoomControls scale={drawnScale} {onStepScale} {onResetScale} tone="pane" />
          {/if}
          {#if onUndock}
            <button type="button" data-testid="faceplate-undock" title="Undock" aria-label="Undock" onclick={onUndock}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>
            </button>
          {/if}
          <button type="button" data-testid="faceplate-collapse" title="Collapse to lane" aria-label="Collapse to lane" onclick={onCollapse}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>
          </button>
          <button type="button" data-testid="faceplate-close" title="Close" aria-label="Close" onclick={onClose}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>

      {#if node.type === 'clipplayer'}
        <div class="fixed-tabs" class:fp-front-hidden={flipped && def}>{@render tabRail()}</div>
      {/if}

      <!-- CONTENT SCROLL REGION: everything BELOW the chrome — the rear patch
           field or the front tab-rail + control page — scrolls here, both
           axes (the kit's 900px min-width now lives on .faceplate-body, so a
           half-width split pane gets sideways travel WITHOUT taking the title
           bar / ✕ along for the ride). -->
      <div class="faceplate-scroll">
        <!-- ZOOM FRAME. Scales everything in the scroll region — the rear patch
             field and the front tabs + controls alike — and nothing above it.
             `passthrough`: at 100% it has no box at all, so an un-zoomed pane
             lays out exactly as it did before panes could zoom. -->
        <DockZoomFrame scale={drawnScale} onStepScale={zoomable ? onStepScale : undefined} passthrough>
        <div class="faceplate-body">
          {#if flipped && def}
            <!-- REAR CARD (flip key, Tab): the flip-side patch field replaces the
                 tab-rail + control page — patch points only, zero UI controls.
                 The front stays MOUNTED (hidden below) so flipping back never
                 reboots the occupant (scroll/knob state, video previews). -->
            <RearCard nodeId={node.id} def={def as unknown as RearDefLike} />
          {/if}

          <!-- FRONT face: hidden (not unmounted) while flipped. display:contents
               when visible keeps the layout byte-identical to pre-rear-card. -->
          <div class="fp-front" class:fp-front-hidden={flipped && def} data-testid="faceplate-front">
          <!-- Tab rail. A face whose section bands cannot fit one column
               (dockTabPlan) gets REAL per-section tabs; everything else keeps
               the single MODULE chip and scrolls, which is the better trade
               below the threshold. -->
          {#if node.type !== 'clipplayer'}{@render tabRail()}{/if}

          <div class="page">
            <div class="editor" data-testid="faceplate-editor">
              <ModuleShell id={node.id} data={{ node, view: 'dock-full', activePage: activeTab }} />
            </div>
          </div>
          </div>
        </div>
        </DockZoomFrame>
      </div>
      <!-- THE FOOT: a row a face wants in sight however far its page is
           scrolled (the clip player's stop buttons). The panel that owns the
           row moves it in here (`face-foot.ts`); with nothing in it the foot
           takes no room. It is inside the pane's height, so the pane is no
           taller for it: the scroll region above gives up the row. -->
      <div
        class="faceplate-foot"
        class:fp-front-hidden={flipped && def}
        data-face-foot
        style:zoom={drawnScale === 1 ? undefined : drawnScale}
      ></div>
    </div>
  {/key}
</div>

<style>
  .fixed-tabs { flex: 0 0 auto; min-width: 0; }
  .faceplate-foot { flex: 0 0 auto; min-width: 0; overflow-x: auto; }
  .faceplate-foot.fp-front-hidden { display: none; }
  /* The faceplate fills ONE pane of the pane dock (DockPanes.svelte owns the
     bottom overlay and the sideways-scrolling row). Each faceplate's
     .faceplate-scroll is its pane's OWN overflow container — both axes — so
     panes scroll independently, and a pane wider than the window scrolls
     inside itself instead of pushing the dock off-screen. The FRAME is a
     column: grip + title bar (with the zoom control and the pane ✕) are
     pane-fixed chrome ABOVE the scroll region, so they are visible +
     clickable at any pane width, any scroll position and any zoom, front
     AND flipped. The 4px root padding preserves the pre-fix breathing strip
     below the frame (the old .faceplate-scroll padding-bottom — keeps
     short-content scenes pixel-identical).

     HEIGHT. `--dock-pane-max-h` is the dock's S/M/L/XL step (DockPanes sets
     it for every pane at once). It is a CEILING: a pane shorter than the step
     keeps its own height, a taller one stops there and scrolls. Unset (XL,
     the default) the stylesheet's own ceiling applies, exactly as before. */
  .dock-faceplate {
    /* #1573: match the pane — size to content, never grow. */
    flex: 0 1 auto;
    min-width: 0;
    max-height: var(--dock-pane-max-h, min(60vh, 680px));
    display: flex;
    padding-bottom: 4px;
  }
  .faceplate {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .faceplate-scroll {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }
  /* PF-16 — the tabs are real <button role="tab"> elements now (keyboard +
     AT reachable). The kit's `.tab` rule already paints them; these three
     lines only undo the UA button defaults so a tab looks byte-identical to
     the div chip it replaced. */
  button.tab {
    font: inherit;
    appearance: none;
    -webkit-appearance: none;
  }
  /* FRONT face wrapper: layout-transparent when visible (display:contents —
     the pre-rear-card DOM shape is preserved pixel-for-pixel), display:none
     while the rear card is up (state kept, controls GONE). */
  .fp-front {
    display: contents;
  }
  .fp-front.fp-front-hidden {
    display: none;
  }
  /* THE ANNOTATIONS TOGGLE. Same kit `.state-chip.ghost` vocabulary as the
     REAR chip beside it — it sits in the same slot and must read as the same
     class of object — but DIM until pressed, so "off" is legible at a glance
     and "on" lights in the domain hue like every other engaged control. */
  .annot-btn {
    font: inherit;
    font-family: var(--f-mono, ui-monospace, 'SF Mono', Menlo, Consolas, monospace);
    font-size: 11px;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    font-weight: 700;
    color: var(--dim, #9aa3ad);
    background: transparent;
    border: 1px solid var(--line, #2c3037);
    border-radius: 5px;
    padding: 4px 10px;
    margin-right: 8px;
    cursor: pointer;
    flex: 0 0 auto;
    appearance: none;
    -webkit-appearance: none;
  }
  .annot-btn:hover {
    color: var(--text, #eef1f5);
  }
  .annot-btn.on {
    color: var(--domain);
    border-color: var(--domain-d);
  }
  /* REAR · PATCH state chip (kit .state-chip.ghost vocabulary). Shrinkable
     with ellipsis so at split width the CHIP truncates before the ✕ trio
     (flex:none in the kit) ever loses a pixel — the bar never wraps or
     clips its window controls. */
  .rear-chip {
    font-family: var(--f-mono, ui-monospace, 'SF Mono', Menlo, Consolas, monospace);
    font-size: 11px;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    font-weight: 700;
    color: var(--domain);
    background: transparent;
    border: 1px solid var(--domain-d);
    border-radius: 5px;
    padding: 4px 10px;
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
