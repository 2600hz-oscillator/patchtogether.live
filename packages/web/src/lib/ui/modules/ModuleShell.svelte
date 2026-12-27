<script lang="ts" module>
  // THE SHELL LAYER's test-hook publish (PF-14). The panel operability probes
  // are SHELL metadata — how the shell renders + how to poke a bespoke panel —
  // so they ride their own `window.__shellPanelProbes` global rather than
  // `__moduleSpecs`: `$lib/dev/module-specs` projects the MODULE REGISTRY and
  // is imported by the registration barrels, so publishing from there would
  // create a live cycle (audio/modules/index → dev/module-specs →
  // workflow/shell-cells → ui/modules/dx7-patch-actions → audio/modules/dx7).
  // Module scope: runs ONCE, when the shell itself is first imported.
  import { exposeShellPanelProbesForTests } from '$lib/ui/workflow/shell-cells';
  exposeShellPanelProbesForTests();
</script>

<script lang="ts">
  // ModuleShell — the RACKLINE shared skeleton (P0.3b re-spec). ONE frame every
  // MIGRATED module fills, built from the SHARED `.rl-tile` vocabulary
  // (_rackline-tile.css) so it is IDENTICAL BY CONSTRUCTION to the un-migrated
  // <ModuleShellPlaceholder>: a domain-colour spine, a bold-800 title + faint
  // type badge, one inline `.body` row (tier-curated knob columns LEFT + a live
  // glyph filling RIGHT), and the styled `.jacks` drill-down rail rendered by
  // PatchPanel's lane-rail variant. The module never touches the frame — it
  // declares a co-located `face` ranking (see ModuleFace) and the shell paints
  // the top-N controls for the current LOD tier.
  //
  // SEMANTIC ZOOM: it reads the current LOD tier from the shared getLodTier()
  // context (P0.2) and swaps only the INNER content across tiers — mini (hero
  // knob + glyph) → compact (row) → full-in-lane (row or plate grid). The
  // rendered cell count per tier is fit-PLANNED (laneBodyPlan): only WHOLE
  // cells ever render inside the fixed tile — never a clipped one. The OUTER box stays
  // pinned to the UNIFORM RACKLINE tile height (_module-card.css forces
  // --shell-tile-h); a tier swap NEVER resizes the measured node box, so the
  // channel-column stack math never recomputes / thrashes (plan §3.1 / §9).
  //
  // In P0.3b NO real module carries a `face` yet (STRICT_FACES is empty), so the
  // curated-control path is exercised by a fixture, not a shipped module — the
  // whole shell is inert in production until the first P1 reskin. Rendered as a
  // flow node (type 'moduleShell') for migrated modules; the un-migrated tile is
  // ModuleShellPlaceholder.

  import { getModuleDef } from '$lib/audio/module-registry';
  import { getVideoModuleDef } from '$lib/video/module-registry';
  import { getMetaModuleDef } from '$lib/meta/module-registry';
  import { patch } from '$lib/graph/store';
  import { edgesVersion, nodeVersion, nodesStructuralVersion } from '$lib/graph/node-versions.svelte';
  import { paramOverrideBadge } from '$lib/ui/workflow/param-override-badges';
  import { canonicalClipPlayerId, canonicalLaneColors } from '$lib/graph/lane-colors';
  import { resolveDisplayName } from '$lib/multiplayer/module-naming';
  import { getLodTier } from '$lib/ui/canvas/workflow-zoom';
  import { dockStore } from '$lib/ui/dock/dock-store.svelte';
  import { cardParams, portsFromDef } from './card-kit';
  import PatchPanel from '$lib/ui/PatchPanel.svelte';
  import VideoTileThumb from './VideoTileThumb.svelte';
  import { Button, ColorField, HueWheel, KnobConic, NeonFader, ParamGrid, ScopeScreen, Segmented, Selector, TextEntry, Toggle, VuMeter, XyPad } from '$lib/ui/controls';
  import SignalLamp from '$lib/ui/controls/SignalLamp.svelte';
  import {
    curatedFace,
    dockFacePlan,
    type DockFaceBand,
    type FaceControl,
    type FaceTier,
  } from '$lib/ui/workflow/curated-face';
  import {
    bandHeaderPlan,
    facePageHeader,
    heroFacePlan,
    panelCaptionPlan,
    type FaceplateDefLike,
  } from '$lib/ui/workflow/dock-faceplate-model';
  import { isAnnotating } from '$lib/ui/annotate-mode.svelte';
  import { shellCellFor, type ShellCellEnv } from '$lib/ui/workflow/shell-cells';
  import { shellParamWrite } from '$lib/ui/workflow/shell-param-writes';
  import { dockBandVisible, dockTabPlan } from '$lib/ui/workflow/dock-tabs-model';
  import { consoleGridCols, faceConsoleGridCols } from '$lib/ui/workflow/console-grid';
  import { dockRowPlan, type RowPlanDefLike } from '$lib/ui/workflow/dock-row-plan';
  // BAND FOCUS — the pure predicate; the shell never re-derives it.
  import { visibleBandIds } from '$lib/ui/workflow/band-focus-model';
  import { rackStatusPlan } from '$lib/ui/workflow/rack-status-model';
  import {
    declaredParamCells,
    momentaryParamIds,
    momentaryValue,
    paramCellKind,
    xyPadsByAnchor,
    bareCaptionParamIds,
    type DeclaringDefLike,
  } from '$lib/ui/workflow/shell-control-kind';
  import type { MomentaryDefLike } from '$lib/audio/momentary-params';
  import { clearStuckMomentaryParams, setMomentaryParam } from './manual-strike-actions';
  import OssAttribution from '$lib/ui/modules/OssAttribution.svelte';
  import {
    spineCableVar,
    laneFaceTier,
    laneBodyPlan,
    dockFullViewHeadPlan,
    faceMonitorPlan,
    isFaceplateView,
    roleLineForDef,
    DOCK_HERO_GLYPH_W,
    PLATE_ROW_H,
    laneGlyphFor,
    laneFlowLabel,
    type ShellDefLike,
    type ShellView,
  } from '$lib/ui/workflow/module-shell-model';
  import {
    glyphBinding,
    createShellGlyphTap,
    createLiveWaveSource,
    waveMorphGlyphAmp,
    type ShellGlyphTap,
  } from '$lib/ui/workflow/shell-glyph-live';
  import { loadShellExtension, type ShellExtension } from '$lib/ui/workflow/shell-extensions';
  import ModuleNameLabel from '$lib/ui/ModuleNameLabel.svelte';
  import ErrorNotice from '$lib/ui/ErrorNotice.svelte';
  import {
    canRemoveFailedModule,
    canRetry,
    failureText,
    moduleFailure,
    removeFailedModule,
    retryModule,
  } from '$lib/audio/module-failures.svelte';
  import {
    sineWaveSamples,
    burstWaveSamples,
    triMorphWaveSamples,
    sawPulseMixWaveSamples,
  } from '$lib/ui/controls/scope-screen-model';
  import type { ModuleNode, ParamDef, PortDef } from '$lib/graph/types';
  import type { Tier } from '$lib/ui/canvas/lod';

  // Static FALLBACK glyph traces — only for a face whose glyph has no live
  // seam yet (glyphBinding 'static'): 'waveform' draws a generic single-cycle
  // sine, 'scope' a decaying burst. The P1 batch-1 faces all bind LIVE (an
  // analyser tap on the primary audio output, or a param-reactive curve).
  const SINE_TRACE = sineWaveSamples();
  const BURST_TRACE = burstWaveSamples();

  interface Props {
    id: string;
    data: {
      node: ModuleNode;
      /** Which SURFACE this shell is mounted on — 'lane' (default),
       *  'dock-full' (a DockFullView pane) or 'drawer' (a DockCardHost card:
       *  a module parked in a dock rail, or the AUDIO IN / OUT panel). See
       *  `ShellView`; the drawer is the full faceplate PLUS the lane
       *  PatchPanel, because its host has no flip-to-RearCard of its own
       *  (#1739). */
      view?: ShellView;
      /** Test/dock override of the LOD tier; else the getLodTier() context. */
      tier?: Tier;
      /**
       * PF-16 — the ACTIVE dock tab (a `face.pages` page id), owned by the
       * faceplate that paints the rail (DockFullView). Ignored unless the face
       * is tabbed at all (`dockTabPlan`), and a stale id falls back to the
       * first tab rather than hiding every band.
       */
      activePage?: string;
    };
  }
  let { id, data }: Props = $props();

  let node = $derived(data.node);
  let view: ShellView = $derived(data.view ?? 'lane');

  /**
   * Is this the FULL FACEPLATE (every control, every page, dock cell sizes)?
   *
   * ⚠ THE ONE PLACE THE VIEW UNION IS COLLAPSED TO THAT QUESTION, and it is
   * `view !== 'lane'` — never `view === 'dock-full'` (#1739). Every band, tier,
   * hero and cell-size decision below is really asking "faceplate or tile?",
   * and BOTH dock hosts answer "faceplate". A re-typed `=== 'dock-full'` at any
   * of those ~30 sites is a silent default: a parked card would take the LANE
   * branch and paint six of mixmstrs' ninety-one controls. `module-face-lint`
   * anchors that to this file's source in both directions.
   */
  let faceplateView = $derived(isFaceplateView(view));

  /**
   * Does the JACK RAIL (`PatchPanel`, lane-rail variant) render?
   *
   * LANE **and** DRAWER, but not the full view — and the asymmetry is about
   * what the HOST provides, not about how big the face is. `DockFullView` owns
   * a better patch surface (the flip-to-`RearCard` jack field on its title
   * bar), so down there the rail was a duplicate. `DockCardHost` has no title
   * bar and no RearCard, so for a card parked in a rail this rail — and the
   * `.card-back-panel` PatchPanel puts in the tile, which the canvas-wide rear
   * view reveals — is the ONLY patch surface there is.
   */
  let jackRail = $derived(view !== 'dock-full');

  // LOD tier: the shared context store (falls back to the singleton when no
  // provider — e.g. a fixture/VRT mount), or an explicit override on `data`.
  const lodTierStore = getLodTier();
  let effTier: FaceTier = $derived(
    faceplateView ? 'dock' : laneFaceTier(data.tier ?? $lodTierStore),
  );

  function defLookup(type: string) {
    return getModuleDef(type) ?? getVideoModuleDef(type) ?? getMetaModuleDef(type);
  }
  let def = $derived(
    defLookup(node.type) as
      | (ShellDefLike & { label?: string; params?: readonly ParamDef[]; inputs?: readonly PortDef[]; outputs?: readonly PortDef[] })
      | undefined,
  );

  let displayName = $derived.by(() => {
    void nodeVersion(id);
    const live = patch.nodes[id] as ModuleNode | undefined;
    return resolveDisplayName(live ?? node, patch.nodes as Record<string, ModuleNode | undefined>);
  });

  /** The node the rename label edits. Same resolution `displayName` uses — the
   *  LIVE Y.Doc entry when it exists, so an edit writes through to the doc and
   *  a peer's rename re-renders here. */
  let liveNode = $derived.by(() => {
    void nodeVersion(id);
    return (patch.nodes[id] as ModuleNode | undefined) ?? node;
  });

  let spine = $derived(spineCableVar(def));

  // ── PER-CHANNEL LANE ACCENT (#1825) ────────────────────────────────────────
  //
  // A def that declares `face.channelAccent` says "control X belongs to channel
  // N", and channel N's colour is the rack's LANE N colour — the same value the
  // node menu's channel buttons, the assigned-card border and the workflow
  // column badges paint, derived ONCE in `$lib/graph/lane-colors`.
  //
  // ⚠ THE SHELL NEVER NAMES A MODULE. It reads a declaration and a shared
  // graph seam; `mixmstrs` appears nowhere here (module-shell-import-guard).
  //
  // ⚠ NO SIGNAL IS TOUCHED FOR A FACE THAT DOES NOT DECLARE IT. The early
  // return happens before any reactive read, so ~200 other modules subscribe to
  // nothing and re-derive never.
  let channelOfParam = $derived.by<Map<string, number> | null>(() => {
    const decl = (def as FaceplateDefLike | undefined)?.face?.channelAccent;
    if (!decl?.length) return null;
    const m = new Map<string, number>();
    decl.forEach((ids, ch) => ids.forEach((pid) => m.set(pid, ch)));
    return m;
  });
  /** The rack's lane colours, or `[]` — the declared no-lane case. */
  let laneColors = $derived.by<readonly string[]>(() => {
    if (!channelOfParam) return [];
    // Two SIGNALS, both per-key rather than whole-doc: a clip player being
    // added or removed, and the canonical player's own data (its lane colour
    // array lives in `node.data.laneColor`). A `docVersion()` pump here would
    // re-derive every mounted faceplate on every transaction in the rack.
    void nodesStructuralVersion();
    const player = canonicalClipPlayerId(patch.nodes);
    if (!player) return [];
    void nodeVersion(player);
    return canonicalLaneColors(patch.nodes);
  });
  /**
   * The explicit accent for ONE cell, or `undefined` to leave the chain alone.
   *
   * `undefined` is the answer for every cell of every other module, for every
   * BUS-scoped cell of a declaring module, and — the stated fallback — for
   * EVERY cell when the rack has no clip player to hold lane colours. In all
   * three the control resolves `var(--ka, var(--domain, var(--accent)))` down
   * to the domain accent exactly as it does today.
   */
  function cellAccent(ctl: FaceControl): string | undefined {
    if (!channelOfParam) return undefined;
    const ch = channelOfParam.get(ctl.paramId ?? ctl.key);
    return ch === undefined ? undefined : laneColors[ch];
  }

  // Param plumbing (card-kit): identical closures every card carries, so the
  // shell's KnobConic cells are MIDI-assignable + live-motorized + right-click-
  // menu'd exactly like a hand-built card.
  // `params` is a GETTER for the same reason `getId`/`getNode` are thunks:
  // cardParams is built ONCE at init but its closures run for the life of the
  // shell, and `def` is a prop that changes when the shell is re-used for a
  // different node. A plain `{ params: def?.params }` would pin defaultFor()
  // to the def this instance happened to mount with.
  const params = cardParams(
    {
      get params() {
        return (def?.params ?? []) as readonly ParamDef[];
      },
    },
    () => id,
    () => node,
  );

  // The tier-curated controls (top-N: mini=1 / compact=2 with a glyph, 3
  // without / full=8 / dock=all — faceTierCap, reconciled with laneBodyPlan).
  let face = $derived(def ? curatedFace(def, effTier) : null);
  let controls = $derived<FaceControl[]>(face?.controls ?? []);
  let glyphKind = $derived(face?.glyph ?? 'none');

  // ── LIVE glyph binding (owner P1 feedback: "LIVE, not static") ──
  // Resolved PURELY from the def: an analyser tap on the primary audio output
  // (tidyVco/kickdrum trace, vca/cloudseed RMS), a param-reactive envelope
  // (adsr) or wave-morph (lfo) curve, else the deterministic static fallback.
  let binding = $derived(glyphBinding(def));

  /** Set while this module is not running on this computer. */
  let failure = $derived(moduleFailure(id));

  // ── THE EXTENSION SEAM (#1512) — def-declared bespoke components ──
  // A def may declare `face.extension: '<id>'`; the registry resolves it to a
  // LAZILY-loaded slot map (glyph today — see WIRED_SHELL_EXTENSION_SLOTS).
  // This is the shell's ONLY route to module-specific components: no module
  // name appears in this file's imports, and module-shell-import-guard keeps
  // it that way. While the chunk loads the slot is empty. A failed download
  // gets a recovery control instead of an unhandled rejection and a blank
  // panel. An undeclared/unknown id stays null; the lint catches that case.
  let ext = $state<ShellExtension | null>(null);
  let extFailed = $state(false);
  let extAttempt = $state(0);
  $effect(() => {
    const extId = (def as FaceplateDefLike | undefined)?.face?.extension;
    void extAttempt;
    ext = null;
    extFailed = false;
    if (!extId) {
      return;
    }
    let cancelled = false;
    void loadShellExtension(extId).then(
      (resolved) => { if (!cancelled) ext = resolved; },
      () => { if (!cancelled) extFailed = true; },
    );
    return () => {
      cancelled = true;
    };
  });

  // ── WHAT IS IN THE GLYPH SLOT — ONE derivation, three consumers (#1785) ──
  //
  // VIDEO-domain module → the slot shows a LIVE THUMBNAIL of its actual output
  // (the legacy preview seam via VideoTileThumb), never a static trace: a
  // migrated video face gets the same live picture the placeholder tiles do.
  //
  // ⚠ THIS USED TO BE TWO PREDICATES AND A VIDEO FACE WAS WHERE THEY DIVERGED.
  // The shell asked `glyphKind !== 'none' || hasVideoSurface(def)`; the
  // SELECTOR asked `face.glyph !== 'none'`, which is false for every video def
  // (a trace on a def with no audio output is a dead glyph the lint refuses).
  // So the selector sized the tile as glyph-less and the shell rendered it
  // glyph-bearing — measured on backdraft's compact tile as three controls
  // selected and two painted. `laneGlyphFor` is now the ONLY place the question
  // is answered, and it answers with a KIND, because the fit plan needs to know
  // whether the glyph is decoration that yields to ranked cells ('trace') or
  // the module's identity, which outranks them ('picture').
  let laneGlyph = $derived(laneGlyphFor(def));
  let videoThumb = $derived(laneGlyph === 'picture');
  let hasGlyph = $derived(laneGlyph !== 'none');

  // The LANE body plan — the no-clip guarantee (fixed 192×180 tile ⇒ fit is a
  // design-time constant): which layout (row/plate), how many WHOLE cells, and
  // whether the glyph fits. Lane views only — the dock faceplate wraps freely
  // and always shows everything.
  // `face.cellHeights` — the height of EVERY lane cell this face paints, in
  // rank order. Passed rather than assumed: the plate's grid tracks are FIXED,
  // so a cell taller than its track paints OVER the row below instead of being
  // clipped (marbles, 2026-08-11: 50.0 CSS px per column, three columns; the
  // earned-readout knob, 2026-08-12: 9.0 px on seven faces). A LIST rather than
  // a max, because only a cell with a row BENEATH it can collide — see
  // `plateRowTracks`.
  let lanePlan = $derived(
    view === 'lane'
      ? laneBodyPlan(face?.cellHeights ?? [], laneGlyph, effTier, undefined, face?.tileBodyHeight)
      : null,
  );

  // Whether the glyph cell RENDERS in the current view/tier — the dock hero
  // always shows it; the lane obeys the fit plan. Mirrors the render branches
  // below; the live tap's lifecycle is keyed to this (mount face → mount tap).
  let glyphShown = $derived(glyphKind !== 'none' && (faceplateView || (lanePlan?.glyph ?? true)));

  // DUAL glyph (owner spec — tidyVco): the param-derived STATIC CORE WAVEFORM
  // is the identity and renders EVERYWHERE the glyph fits; the live analyser
  // trace rides ALONGSIDE it only where BOTH panes fit WHOLE — the dock hero
  // band (split inside the 4-knob-column cap) and the full-in-lane plate's
  // full-width strip. A lane ROW cell shows just the morph (the compact tile
  // prefers the identity; two 40px-floor wells can't both fit next to the
  // knob columns — the no-clip rule).
  let dualShowsTrace = $derived(
    binding.kind === 'dual' && (faceplateView || lanePlan?.layout === 'plate'),
  );

  // The live-audio tap: created when a live-trace glyph cell mounts, disposed
  // when it unmounts (tier drop / dock close / dual tile without the trace
  // pane). While mounted, actual analyser ATTACH is lazy + visibility-driven
  // (reads arrive via the IO-gated shared meter frame) and the tap
  // self-releases after an idle window off-screen — see shell-glyph-live.ts
  // (the stated perf policy).
  let tapWanted = $derived(
    glyphShown && (binding.kind === 'live-audio' || dualShowsTrace),
  );
  let tap = $state<ShellGlyphTap | null>(null);
  $effect(() => {
    const b = binding;
    if (!tapWanted || (b.kind !== 'live-audio' && b.kind !== 'dual')) return;
    const t = createShellGlyphTap(() => params.engineCtx.get(), id, b.portId);
    tap = t;
    return () => {
      t.dispose();
      tap = null;
    };
  });

  // Param-REACTIVE glyph data (adsr envelope): recomputed on the node's
  // version tick, so a knob move or remote param change redraws.
  let envParams = $derived.by(() => {
    if (binding.kind !== 'env-params') return null;
    void nodeVersion(id);
    return {
      attack: params.paramVal(binding.attack),
      decay: params.paramVal(binding.decay),
      sustain: params.paramVal(binding.sustain),
      release: params.paramVal(binding.release),
    };
  });

  // ── LIVE-WHILE-TWISTING param waves (dual + lfo wave-morph) ──
  // Knob gestures write TRANSIENT-FIRST (the durable node.params commit
  // coalesces behind the gesture), so a display derived from COMMITTED params
  // looks dead mid-drag. These read the SAME live seam the motorized knobs
  // read — cardParams.live → engine.readParam (committed paramVal fallback
  // while the engine isn't booted, keeping the ungated VRT scenes at the
  // deterministic defaults) — and are POLLED by ScopeScreen's shared-frame
  // wave mode. createLiveWaveSource memoizes on the tuple: identity only
  // changes when a value moved, so idle frames repaint nothing.
  const liveParam = (pid: string): number => params.live(pid)() ?? params.paramVal(pid);
  let liveWave = $derived.by<(() => Float32Array) | null>(() => {
    const b = binding;
    if (b.kind === 'dual') {
      const w = b.wave;
      return createLiveWaveSource(
        () => [
          liveParam(w.shape1),
          w.shape2 ? liveParam(w.shape2) : 0,
          w.pw ? liveParam(w.pw) : 0.5,
          w.mix ? liveParam(w.mix) : 0,
        ],
        (v) => sawPulseMixWaveSamples(v[0] ?? 0, v[1], v[2], v[3]),
      );
    }
    if (b.kind === 'wave-morph') {
      return createLiveWaveSource(
        () => [
          liveParam(b.shapeParamId),
          // The module's own DEPTH → gain law, carried on the binding
          // (`depthGain`, declared by the def's `face.glyphDepthGain`) rather
          // than re-typed here — the shell has no business knowing a particular
          // worklet's multiplier. The ±1 screen clamp is `waveMorphGlyphAmp`,
          // NOT an inline Math.min: the module-side `lfoGlyphAmp` resolves
          // through the SAME function, so the test that pins the saturation
          // (the whole DEPTH-outranks-SHAPE argument) pins what renders here.
          b.depthParamId ? waveMorphGlyphAmp(liveParam(b.depthParamId), b.depthGain) : 1,
        ],
        (v) => triMorphWaveSamples(v[0] ?? 0, v[1]),
      );
    }
    return null;
  });

  // TOPOLOGY glyph caption (PF-15): the bound param's CURRENT state, read
  // through the same live/transient seam the motorized knobs use so it tracks a
  // gesture rather than waiting for the durable commit. Named by the def's own
  // vocabulary when it declares one (`format` / `options`), else the raw step.
  // The topology glyph's VALUE — the ONE reader the diagram and its caption
  // both go through, so they cannot drift apart.
  //
  // ⚠ READS THE DURABLE PARAM, **NOT** `liveParam`, and that is a FIX, not an
  // oversight. `liveParam` is `params.live(id)() ?? params.paramVal(id)`, and
  // `params.live` asks the ENGINE. For dx7, `algorithm` is not an AudioParam,
  // so `readParam` hands back the host's `currentAlgo` shadow — which only
  // moves once an audio engine is actually running. With no engine started the
  // shadow sits at its construction value forever, the `??` fallback never
  // fires because a number is not nullish, and the plate renders a topology
  // the patch abandoned. Measured: the picker committed algorithm 22, the chip
  // read "ALGORITHM 22", and BOTH the diagram and the caption still said 5.
  //
  // That was a PRE-EXISTING defect in the caption (shipped in PR 2, which had
  // no test opening the control); PR 4 only made it visible by giving the
  // plate a second, bigger thing to render wrong. Reading durable state is
  // also simply correct here: `algorithm` is discrete, has no CV input on this
  // module, and MIDI-learn commits through `setNodeParam` like everything
  // else — so there is no live-only value for the engine to know about.
  // Regression-locked by dx7-algorithm-picker.spec.ts.
  let topologyValue = $derived.by(() => {
    const b = binding;
    if (b.kind !== 'algorithm') return 0;
    // ⚠ NULLABLE SINCE THE LAYOUT-SOURCE WIDENING: an extension-fed topology has
    // no param behind it, so there is no value to read and 0 is the honest
    // answer rather than a lookup of undefined.
    if (b.paramId === null) return 0;
    void nodeVersion(id);
    return params.paramVal(b.paramId);
  });

  let topologyLabel = $derived.by(() => {
    const b = binding;
    if (b.kind !== 'algorithm') return '';
    // ⚠ NO PARAM, NO CAPTION. The caption exists because an FM patch is named
    // by its algorithm NUMBER; a layout-fed glyph has no such number, and
    // printing one would be inventing a value. The diagram is the whole glyph.
    if (b.paramId === null) return '';
    void nodeVersion(id);
    const pd = paramDef(b.paramId);
    const v = topologyValue;
    if (pd?.format) return pd.format(v);
    const named = pd?.options?.find((o) => o.value === v)?.label;
    return named ?? String(Math.round(v));
  });

  // Header row 2 — the ROLE line for a migrated face (the def's own concise
  // category metadata), not a repeat of the type the name row already shows.
  let roleLine = $derived(roleLineForDef(def) ?? node.type);

  // Dock faceplate SECTION BANDS (P1): the PURE dockFacePlan seam — one band
  // per declared `face.pages` page + the '__unpaged' defensive tail (or the
  // single '__all' band for a page-less face), so the dock still shows EVERY
  // control (dock = all). The render-parity gates (module-face-lint unit +
  // the faces-parity e2e) pin this plan to the def's full control surface —
  // the tidyVco tune-cluster loss class can't silently recur at this seam.
  let allDockBands = $derived(faceplateView && def ? dockFacePlan(def) : null);

  // PF-20 — THE HERO SPLIT. `face.hero` PROMOTES a ranked key out of its band
  // into the hero rail; it never copies it (a duplicated key would emit a
  // second `control-<paramId>` and fail faces-parity's exact param multiset).
  // The move is arithmetic, so it lives in the pure model and its TOTALITY —
  // hero + bands === the plan that went in, exactly once each — is asserted on
  // every faced module by module-face-lint, not discovered in a browser.
  let heroSplit = $derived(heroFacePlan(def as FaceplateDefLike | undefined, allDockBands));
  // ── BAND FOCUS (owner ruling, 2026-08-20) ────────────────────────────────
  //
  // A param's VALUE decides which control bands render, so the picture and the
  // controls steering it share the plate instead of the plate carrying every
  // block's knobs at once. Read as a PREDICATE — never `why`, which is a
  // reviewer-facing argument and is asserted unreachable from this file.
  //
  // ⚠ FILTERED HERE, BEFORE `dockRowPlan`, NOT AFTER IT. The row plan PACKS
  // bands into rows; filtering its output would leave rows sized for bands that
  // are no longer there (a packed pair rendering as a lone band inside a
  // `.dock-row` wrapper). Filtering the input means the visible set is packed on
  // its own merits, and a face showing one band gets the plain solo layout.
  //
  // ⚠ AND IT UNMOUNTS, like MONITOR MODE and unlike a TAB RAIL. A rail hides
  // with CSS because faces-parity matches hidden elements and would read an
  // unmount as a face that lost its controls; the point HERE is to reclaim the
  // space, which only unmounting does. That is safe for the parity sweep for a
  // different reason than monitor mode's: monitor mode is a per-node runtime
  // state no gate ever observes, whereas band focus reads a PARAM whose DEFAULT
  // is focused — so the sweep explicitly drives the face to a declared
  // `showAllOn` value first (`showAllBands`), and a companion leg proves the
  // hiding is real.
  let bandFocusDecl = $derived((def as FaceplateDefLike | undefined)?.face?.bandFocus);
  let focusedBandIds = $derived(
    visibleBandIds(bandFocusDecl, bandFocusDecl ? params.paramVal(bandFocusDecl.param) : undefined),
  );
  // `dockBands` — the band set after BOTH filters — is declared further down,
  // beside `rackStatus`: the rack-global filter needs `headPlan.extBody` (the
  // never-a-blank-plate precondition), and that plan is resolved after the hero
  // split it depends on.
  let hero = $derived(heroSplit.hero);

  /**
   * ANNOTATIONS ON for this node? (owner, 2026-08-02: the section prose
   * "belongs as annotation text but not on the card unless annotation is
   * turned on".)
   *
   * ⚠ IT IS THE EXISTING PER-NODE ANNOTATE MODE, deliberately — not a second
   * switch. `annotate-mode.svelte.ts` already is a personal lens onto ONE
   * user's view of ONE module: a reactive `SvelteSet` of node ids, keyed by
   * nodeId, NOT in `node.data` and NOT in the Y.Doc, for the reason it states
   * and the dx7 operator-selection precedent repeats — a rack-mate turning it
   * on must not change what you see, and it is not worth a collab message.
   * Inventing a `faceAnnotations` singleton beside it would have shipped TWO
   * personal annotation switches for one concept, so the faceplate's authored
   * prose is simply more of what that one switch reveals (the on-card
   * AnnotateLayer hover popover is the other). `clearAnnotate` on node delete
   * already stops the set leaking an entry per spawned-and-deleted node.
   *
   * DOCK-ONLY, like every other `face` structure field: a 192×180 lane tile has
   * no room for a sentence, so annotating a node changes nothing in the lane.
   */
  let annotations = $derived(faceplateView && isAnnotating(id));

  /** PF-20 — the faceplate's TITLE + HINT rows, and BOTH are annotation prose
   *  (owner, 2026-08-02): at rest the faceplate carries NO section title and no
   *  description — the module's name is the dock TITLE BAR's job and it is
   *  untouched. `null` for a face that declares neither, and `null` for every
   *  face while annotations are off, so the resting card is clean. */
  let pageHeader = $derived(
    faceplateView ? facePageHeader(def as FaceplateDefLike | undefined, annotations) : null,
  );

  /**
   * PF-20 — does the DOCK hero band paint the shell's `glyph`?
   *
   * ⚠ NOT when the face brought its own picture. The glyph is a LIVE trace of
   * the output; a `hero.cell` is a picture of the PATCH. Both together is what
   * the owner rejected: the kick's `scope` glyph flatlines with no audio, so a
   * faceplate opened on a silent rack painted an EMPTY BLACK RECTANGLE in the
   * exact place the mock puts the envelope graph — beside the graph itself.
   * The glyph is untouched at every other tier (the compact lane tile genuinely
   * wants a live trace, and that is the only place it has room to be one), so
   * this suppresses nothing a lane baseline can see.
   *
   * #1726 — the extension's `fullViewBody` claims the head the same way and for
   * the same reason: a module that mounts its own full-width surface does not
   * also want the shell's four-column thumbnail of the identical picture. The
   * precedence lives in `dockFullViewHeadPlan` (pure, unit-tested both ways);
   * with no extension body it returns EXACTLY the expression above.
   */
  let headPlan = $derived(
    dockFullViewHeadPlan({
      view,
      hasGlyph,
      heroCell: !!hero?.cell,
      hasExtensionBody: !!ext?.fullViewBody,
    }),
  );
  let heroGlyph = $derived(headPlan.heroGlyph);
  /** The resolved bespoke body component, or null. Read through the plan so
   *  the "dock only" half of the policy cannot be forgotten at the call site. */
  let extBody = $derived(headPlan.extBody ? (ext?.fullViewBody ?? null) : null);

  // ── RACK-GLOBAL STATUS (#2024) ───────────────────────────────────────────
  //
  // A THIRD axis, and the only one whose input is not this node: which OTHER
  // nodes exist. `cvBuddy`'s RUN + CLOCK are single-source — the id-smallest
  // instance of either kind drives ES-9 jacks 7/8 — so on every other instance
  // the clock band is dials wired to nothing, and it has always been hidden.
  // Read as a PREDICATE, never `why`, which is a reviewer-facing
  // argument asserted unreachable from this file.
  //
  // ⚠ IT SITS HERE, AFTER `headPlan`, BECAUSE THE PRECONDITION IS THE POINT.
  // `rackStatusPlan` may only suppress a band while the module's own body is
  // painting (`headPlan.extBody`) — the `faceMonitorPlan` never-a-blank-plate
  // rule, and sharper here, since cvBuddy's suppressed band holds BOTH of its
  // params. Declaring it above the plan it depends on is not merely a TDZ
  // error, it is the wrong reading order.
  //
  // ⚠ `nodesStructuralVersion()` IS THE DEPENDENCY, not `patch.nodes` alone.
  // The answer changes when a SIBLING is added or deleted, which is a
  // structural edit to a map this component otherwise only reads by key — the
  // same subscription `CvBuddyBody` has always used for the identical read.
  let rackStatus = $derived(
    rackStatusPlan({
      view,
      declared: (def as FaceplateDefLike | undefined)?.face?.rackStatus,
      extBody: headPlan.extBody,
      nodeId: id,
      nodes: (void nodesStructuralVersion(), patch.nodes) as Record<
        string,
        { type?: string } | undefined
      >,
    }),
  );

  /**
   * The bands the dock actually renders, after BOTH visibility filters.
   *
   * ⚠ FILTERED HERE, BEFORE `dockRowPlan`, NOT AFTER IT — the reason band focus
   * states at its own declaration: the row plan PACKS bands into rows, so
   * filtering its OUTPUT leaves rows sized for bands that are no longer there.
   * Both filters therefore operate on the same input, in one place.
   */
  let dockBands = $derived(
    allDockBands
      ? (focusedBandIds
          ? heroSplit.bands.filter((b) => focusedBandIds!.has(b.id))
          : heroSplit.bands
        ).filter((b) => !rackStatus.hiddenBands.has(b.id))
      : null,
  );

  /**
   * MONITOR MODE (#2009) — "hide the controls and watch the picture", the
   * `node.data.hideControls` affordance five modules carried before their
   * faces, and that promotion would otherwise DELETE.
   *
   * ⚠ THE FLAG IS READ, NEVER TRUSTED ALONE. `hideControls` is persisted and
   * collab-synced, so a rack saved before the promotion hands it to this
   * faceplate on the very first render of a module that may not have declared
   * `monitor` at all. `faceMonitorPlan` requires the DECLARATION and a painting
   * `extBody` alongside it, which is what stops an old patch blanking a face
   * that has no picture to fall back on. The whole policy is in that one pure
   * function, unit-tested both ways; nothing here re-decides it.
   *
   * ⚠ THE TOGGLE ITSELF IS NOT HERE. It lives on the module's own
   * `fullViewBody`, beside SCREEN ON/OFF — the same seam, the same
   * `mutateNode` idiom, and the same reason (`ModuleShell` may not import
   * module-owned code). Keeping it there is also what removes the LEGACY
   * CARD'S POINTER TRAP: on the card the `–` button was inside the region it
   * hid, so the only way back was an undiscoverable double-click on the body.
   * Here the body always paints, so the button that turned monitor mode on is
   * the button that turns it off.
   */
  let monitorPlan = $derived(
    faceMonitorPlan({
      view,
      declared: !!(def as FaceplateDefLike | undefined)?.face?.monitor,
      extBody: headPlan.extBody,
      hidden: !!node?.data?.hideControls,
    }),
  );

  /** PF-16 — the tab roster (null for a face that renders as one column), and
   *  the SAME pure answer DockFullView's rail computes. A rail without the
   *  matching hide (or a hide without the rail) is a blank faceplate.
   *
   *  ⚠ `view` GOES IN (#1739). A parked card's host paints NO rail, so a
   *  `'drawer'` face is never tabbed — the plan answers that, this file does not
   *  re-test it. Passing the view rather than `null`-ing the result here is what
   *  keeps ONE authority for "is this face tabbed". */
  let dockTabs = $derived(dockTabPlan(dockBands, view, def as FaceplateDefLike | undefined));

  /**
   * PF-21 — the ROW PLAN: which section bands share a horizontal row.
   *
   * ⚠ THE DOM IS UNCHANGED FOR AN UNPACKED FACE. A row holding ONE band renders
   * the `<section>` as a direct child of `.dock-pages`, exactly as it always
   * has — no wrapper element, no extra class. So every faceplate the rule does
   * not pack (a single-band face, a face of solo bands, and every TABBED face)
   * is byte-identical to before this landed, and its VRT baseline does not move.
   * Only a genuinely packed row gets the `.dock-row` flex wrapper.
   */
  let rowPlanDef: RowPlanDefLike = $derived({
    type: node.type,
    params: def?.params,
    face: (def as FaceplateDefLike | undefined)?.face,
  });
  let dockRows = $derived(dockRowPlan(dockBands, rowPlanDef));

  /**
   * #1825 — the FACE-WIDE CONSOLE RULER. When two or more bands are console
   * grids, `.dock-pages` owns the columns and each of those bands is a SUBGRID
   * of it, so column N has ONE x on the whole faceplate instead of one per
   * band (measured before/after in console-grid.ts's header).
   *
   * ⚠ ONLY BANDS THAT RENDER AS A SOLO ROW ARE ELIGIBLE, because only they are
   * grid ITEMS of `.dock-pages` — a PACKED row (PF-21) puts its bands inside a
   * `.dock-row` flex wrapper, which no `subgrid` can reach through. Those bands
   * keep the band-level ruler they have today. Stated as the filter rather than
   * left implicit: a face that starts packing console bands silently loses the
   * shared ruler otherwise, and `console-grid.test.ts` asserts the eligible set
   * off the live roster.
   */
  let faceConsoleCols = $derived(
    faceConsoleGridCols(dockRows.flatMap((r) => (r.bands.length === 1 ? r.bands : []))),
  );

  function paramDef(pid: string): ParamDef | undefined {
    return (def?.params ?? []).find((p) => p.id === pid);
  }

  /**
   * The durable commit for a param cell: the module's declared OVERRIDE
   * (PF-13 — a MACRO param whose write means more than its own key) or the
   * ordinary `setNodeParam`. Only the COMMIT is redirected — the primitive,
   * MIDI-learn, the motorized readback and the parity drive are untouched.
   */
  function paramWrite(pid: string): (v: number) => void {
    const override = shellParamWrite(node.type, pid);
    return override ? (v: number) => override(id, v) : params.set(pid);
  }

  /** What a family/static ACTION cell can reach beyond the graph. */
  function cellEnv(): ShellCellEnv {
    return { engine: params.engineCtx.get(), node: (patch.nodes[id] as ModuleNode | undefined) ?? node };
  }

  // ── CELL PLUMBING (the P1 batch-2 INERT-CELL fix) ───────────────────────
  //
  // Three cell kinds, all REAL controls. `param` is generic (KnobConic, or a
  // momentary Button for a DECLARED press-pad); `family`/`static` resolve to a
  // declarative spec in shell-cells.ts and paint with the shared primitive
  // library. A family/static key with NO registered spec renders an explicitly
  // INERT cell — which module-face-lint and the faces-parity e2e both FAIL on,
  // so a dead label can never quietly ship again.

  /** Declared momentary (press-pad) params — see ModuleFace.momentary. */
  let momentary = $derived(momentaryParamIds(def as { face?: { momentary?: readonly string[] } } | undefined));

  /** Declared param cells (`'grid'` / `'color'`) — see ModuleFace.paramCells. */
  let declaredCells = $derived(declaredParamCells(def as DeclaringDefLike | undefined));
  /**
   * The params whose DOCK cell paints NO caption (`face.bareCells`).
   *
   * ⚠ `faceplateView &&` IS PART OF THE RULE, NOT AN OPTIMISATION. The
   * declaration means "a section heading already says this" (owner, 2026-08-17:
   * *"the low/mid/high labels above the knob rows convey that fine"*), and a
   * LANE TILE HAS NO SECTION HEADINGS — the cluster caption that makes `1LO`
   * redundant is a dock band header. Hiding it in the lane would remove the
   * label and leave nothing in its place, which is the opposite of the ruling.
   */
  let bareCaptions = $derived(
    faceplateView
      ? bareCaptionParamIds(def as { face?: { bareCells?: readonly string[] } } | undefined)
      : new Set<string>(),
  );
  /** Fader param id → channel index, for a face that declares `signalLamps`.
   *  Dock only: the lane tile has no room for a lamp per channel. */
  let lampChannels = $derived.by<Map<string, number>>(() => {
    const decl = (def as { face?: { signalLamps?: readonly string[] } } | undefined)?.face?.signalLamps;
    return new Map(faceplateView ? (decl ?? []).map((pid, ch) => [pid, ch]) : []);
  });
  /** The declared 2-D pads, keyed by their ANCHOR (x) param id. */
  let xyPads = $derived(xyPadsByAnchor(def as DeclaringDefLike | undefined));

  /**
   * The LIVE node (the Y.Doc entry, not the flow-node snapshot) + its version
   * tick, so a cell reading `node.data` (a preset roster, an imported bank)
   * re-derives on a local OR remote change, which is the behaviour the module
   * already had.
   *
   * The version is CARRIED IN THE RESULT on purpose: `patch.nodes[id]` is a
   * stable SyncedStore proxy, so a derived that returns it bare is `===` to its
   * previous value and Svelte suppresses the invalidation — the cell would
   * never see a `data` change (the DX7 preset chip kept showing E.PIANO 1 after
   * loading another voice). Returning a fresh wrapper makes the tick the
   * identity, so reading `.n` re-runs the cell's projection every bump.
   */
  let liveCell = $derived.by<{ v: number; n: ModuleNode | undefined }>(() => ({
    v: nodeVersion(id),
    n: (patch.nodes[id] as ModuleNode | undefined) ?? node,
  }));

  /**
   * Fire a MOMENTARY press-param: high on press, back to REST on release —
   * through the shared audition seam, which pushes the ENGINE and writes
   * NOTHING to the Y.Doc.
   *
   * ⚠ IT USED TO ALSO WRITE THE DURABLE PARAM, on the reasoning stated here
   * verbatim: *"Because the release always writes REST back, nothing latched
   * survives in the Y.Doc."* That is false whenever the release edge does not
   * arrive — this button unmounts mid-hold when the dock closes, the module is
   * deleted or the tab is hidden, and pointer capture protects a MOVING
   * pointer, not a DELETED element. The pressed value then persisted, synced
   * and survived reload; on tomtom it masked `trigger_in` permanently, because
   * the worklet ORs pad and jack as LEVELS. `setMomentaryParam` registers the
   * pad with the same window-level panic listeners the held-gate audition
   * already uses, so a release this button never sees still reaches the
   * engine. See $lib/audio/momentary-params for the whole argument.
   */
  function firePressParam(pd: ParamDef, high: boolean): void {
    // The pad's own lit state is <Button>'s internal `pressed` — local to this
    // surface, which is what a finger is. `momentaryValue(false, …)` names the
    // REST value through the same helper the render side uses.
    setMomentaryParam(id, pd.id, high, momentaryValue(false, pd.defaultValue));
  }

  // Repair a rack saved with a pad stuck down. `AudioEngine.addNode` already
  // refuses to apply such a value; this clears the dead number from the
  // document, under an untracked origin so it is not an undo entry.
  $effect(() => {
    if (def) clearStuckMomentaryParams(id, def as MomentaryDefLike);
  });

  /** Per-cell status/error line for a FILE cell (keyed by the face key). */
  let cellStatus = $state<Record<string, { status: string | null; error: string | null }>>({});

  async function onCellFile(
    ctlKey: string,
    load: (nodeId: string, file: File) => Promise<{ status: string | null; error: string | null }>,
    ev: Event,
  ): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    cellStatus = { ...cellStatus, [ctlKey]: { status: 'parsing...', error: null } };
    const res = await load(id, file);
    cellStatus = { ...cellStatus, [ctlKey]: res };
    try { input.value = ''; } catch { /* some browsers disallow the reset */ }
  }

  /** A stable, collision-free test id for a family/static cell's interactive
   *  element. Deliberately NOT the family's own `testidPrefix`: that id names
   *  what a BESPOKE surface emits as a literal, and module-docs-lint's source
   *  arm greps for it there. Emitting it here too would make that grep pass on
   *  the shell for every family, which is the drift the arm exists to catch. */
  function cellTestId(ctl: FaceControl): string {
    return `shell-cell-${ctl.familyId ?? ctl.key.replace(/[{}]/g, '')}`;
  }

  let ports = $derived(def ? { inputs: portsFromDef(def.inputs ?? []), outputs: portsFromDef(def.outputs ?? []) } : { inputs: [], outputs: [] });

  /** Signal-flow label (mock `.flow` "▶ ch1"): the module's lane membership.
   *
   *  ⚠ THIS WAS THE UNREPAIRED COPY, AND WHERE IT LIVES IS THE LESSON. The
   *  identical derivation threw in `ModuleShellPlaceholder` — `node.data` is an
   *  open record each module owns its own shape of, so the `{ channel?: number }`
   *  cast was a claim rather than a fact, and `tvLibrarian` writes `data.channel`
   *  as a `TvChannelMeta` OBJECT whose Y-backed proxy has no `Symbol.toPrimitive`.
   *  The fix extracted `laneFlowLabel`… and pointed the PLACEHOLDER at it, which
   *  is the tile an UN-MIGRATED module gets. This file is the tile a PROMOTED one
   *  gets, so the repair covered the surface that had been looked at and left the
   *  post-promotion twin throwing — invisible until a module carrying that data
   *  shape was actually promoted.
   *
   *  ⚠ AND THE FAILURE IS NOT LOCAL. A throw inside a `$derived` takes the whole
   *  xyflow node render down, which stops the subtree updating: the symptom was a
   *  dock body whose DOM froze after a tune while the graph write had landed
   *  correctly — i.e. it read as a broken TOGGLE two components away. */
  let flowLabel = $derived(laneFlowLabel(node.data as Readonly<Record<string, unknown>> | undefined));

  /** TRUE while THIS module occupies a dock full-view pane — the rail pill
   *  flips to "✕ CLOSE" (reactive on dockStore.fullViewNodeIds; per-module
   *  presence in the side-by-side split). */
  let isExpanded = $derived(dockStore.isFullView(id));

  /** EXPAND ↔ CLOSE toggle: open this module's dock full-view pane; when it
   *  already occupies one, close JUST that pane. */
  function expand(): void {
    if (dockStore.isFullView(id)) dockStore.closeFullView(id);
    else dockStore.openFullView(id);
  }
</script>

<!-- `dock-full` is the FACEPLATE-LAYOUT class, and it is now stamped on BOTH
     dock surfaces (#1739) — its CSS is about "this is the full faceplate, not a
     192×180 tile", which is equally true of a card parked in a rail. `data-shell-view`
     is what distinguishes the two HOSTS, for the gates and for any rule that
     genuinely needs one and not the other.

     `data-face-monitor` is MONITOR MODE's observable ('on' / 'off'), and it is
     ABSENT on a face that does not declare one — an `undefined` attribute is
     not emitted, so every existing faceplate's DOM (and therefore every dock
     VRT baseline) is byte-identical here. Absent vs 'off' is a real
     distinction and the gates read it: absent means "this face has no monitor
     mode", 'off' means "it has one and the controls are showing". -->
<div
  class="module-shell rl-tile"
  class:dock-full={faceplateView}
  class:not-running={!!failure}
  data-testid="module-shell"
  data-shell-node={id}
  data-shell-type={node.type}
  data-shell-tier={effTier}
  data-shell-view={view}
  data-face-monitor={monitorPlan.available ? (monitorPlan.bandsHidden ? 'on' : 'off') : undefined}
  style={`--spine:${spine};--domain:${spine}`}
>
  <span class="rl-spine" aria-hidden="true"></span>

  <!-- Header redesign: row 1 = domain-colour rule ── gap ── full-width NAME
       (no truncation for long names); row 2 = the faint ROLE line (the def's
       concise category — the type would just repeat the name row). -->
  <div class="tile-top">
    <span class="tile-rule" aria-hidden="true"></span>
    <!-- ⚠ EDITABLE, NOT A LABEL (#2241). Renaming lives on `node.data.name`
         and is how the LIVECODE DSL addresses a module, so it is not chrome —
         and every module lost it the moment it was promoted, because the face
         painted the name as a plain <span> while the affordance stayed behind
         in `ModuleTitle`.

         `variant="inherit"` keeps the tile's own type (14.5px/800): the label
         hardcodes 0.7rem monospace for its original host, which has no type of
         its own
         to inherit. A rename affordance that restyled 45 faceplates would be a
         redesign, not a repair. -->
    <span class="tile-name" title={displayName}>
      <ModuleNameLabel node={liveNode} testIdSuffix="tile-name-label" variant="inherit" />
    </span>
  </div>
  <div class="tile-kind">
    <span class="tile-badge">{roleLine}</span>
  </div>

  {#snippet controlCell(ctl: FaceControl, knobSize: 'sm' | 'md' | 'lg' | 'xl' = 'md')}
    <!-- #1825 — THE CELL'S ACCENT OVERRIDE, on EVERY branch below.
         `--ka` is the documented per-cell head of the neon accent chain
         (`--_ka: var(--ka, var(--domain, var(--accent)))`), so setting it on
         the `.kcol` re-tints whatever primitive the branch happens to mount and
         nothing chooses a colour twice. `undefined` removes the property, which
         is the case for every cell of every module that declares no
         `face.channelAccent` — i.e. all of them but one.
         ⚠ Set on ALL branches deliberately, including the kinds mixmstrs does
         not currently use: a def that grows a segmented or an xy pad on a
         channel must not silently drop out of the scheme. Whether the mounted
         primitive HONOURS the chain is a separate question — `XyPad` and the
         card-local chips read `var(--accent)` directly and are tracked as
         #1812. -->
    {@const ka = cellAccent(ctl)}
    {#if ctl.kind === 'param'}
      {@const pd = paramDef(ctl.paramId ?? ctl.key)}
      {#if pd}
        {@const paramCell = shellCellFor(node.type, ctl)}
        {@const cellKind = paramCellKind(pd, momentary, faceplateView ? 'dock' : 'lane', declaredCells)}
        <!-- ⚠ A PARAM-SHAPED SHELL CELL WINS OVER THE GENERIC LADDER, and this
             branch is why #2144's warped fader shipped inert. `shellCellFor`
             refusing param controls was only HALF the reason it was unreachable:
             the other half is right here — this `{#if ctl.kind === 'param'}` arm
             renders the generic control and the shell-cell block below sits in
             its `{:else}`, so a param never reached the registry at RENDER time
             no matter what the resolver returned.
             ⚠ AND ONLY THE VRT BASELINE COULD SEE IT. Fixing the resolver alone
             made every unit assertion pass — the cell resolved, the reachability
             sweep was green — while the dock still painted a KNOB. The capture
             came back "0 baselines committed", which is the red flag that says
             the pixels never moved. -->
        {#if paramCell?.kind === 'warped-fader'}
          <div class="kcol ms-cell-fader" data-cell-kind={ctl.kind} data-cell-control="warped-fader" data-cell-key={ctl.key} style:--ka={ka}>
            <NeonFader
              value={paramCell.toKnob(params.paramVal(paramCell.paramId))}
              min={0}
              max={1}
              defaultValue={paramCell.toKnob(pd.defaultValue)}
              label={paramCell.label}
              curve="linear"
              ticks={paramCell.landmarks.map((lm) => ({ frac: paramCell.toKnob(lm.value), label: lm.label }))}
              onchange={(k: number) => paramWrite(paramCell.paramId)(paramCell.fromKnob(k))}
              moduleId={id}
              paramId={paramCell.paramId}
              formatValue={(k: number) => (paramCell.format ?? String)(paramCell.fromKnob(k))}
            />
          </div>
        {:else if cellKind === 'momentary'}
          <!-- MOMENTARY press-pad (declared on face.momentary): fires on the
               press edge and RETURNS TO REST on release. It must never be a
               rotary — dragging a latching knob to 1 held the pad down, masked
               the module's own TRIG jack and persisted the stuck value. -->
          <div class="kcol ms-cell-act" data-cell-kind="param" data-cell-control="momentary" data-cell-key={ctl.key} style:--ka={ka}>
            <Button
              label={pd.label}
              momentary
              variant={faceplateView ? 'accent' : 'sm'}
              title={`${pd.label}: hold to fire (the press edge is the hit)`}
              onGate={(high) => firePressParam(pd, high)}
              moduleId={id}
              paramId={pd.id}
            />
          </div>
        {:else if cellKind === 'toggle'}
          <!-- LATCHING 0/1 SWITCH → the shared <Toggle> `.switch`, the fleet's
               own primitive for it. As a KnobConic it read
               "0.00" and needed a full-arc drag to change one of two states.
               Toggle emits role="switch" + `control-<paramId>`, so the param
               multiset + MIDI-learn are unchanged; only the primitive moves. -->
          <div class="kcol ms-cell-act" data-cell-kind="param" data-cell-control="toggle" data-cell-key={ctl.key} style:--ka={ka}>
            <Toggle
              value={params.paramVal(pd.id)}
              label={pd.label}
              onchange={paramWrite(pd.id)}
              readLive={params.live(pd.id)}
              moduleId={id}
              paramId={pd.id}
              hideCaption={bareCaptions.has(pd.id)}
            />
          </div>
        {:else if cellKind === 'segmented'}
          <!-- NAMED DISCRETE STATES at the DOCK (PF-1 `ParamDef.options`, ≤6):
               the inline `.seg` button row. The states a module HAS are the
               thing a faceplate should say out loud — they used to be spelled
               in hardcoded markup the shell could not see, so a
               filter's LP/HP/BP arrived here as a rotary printing "0.00".
               Segmented emits `control-<paramId>` on its radiogroup and is
               MIDI-assignable, so the param multiset + MIDI-learn are
               unchanged; only the primitive moves. `snapActive` because a
               PARAM always has a value (see the prop's note). -->
          <div class="kcol ms-cell-sel" data-cell-kind="param" data-cell-control="segmented" data-cell-key={ctl.key} style:--ka={ka}>
            <Segmented
              value={params.paramVal(pd.id)}
              segments={pd.options ?? []}
              label={pd.label}
              onchange={(v) => paramWrite(pd.id)(Number(v))}
              readLive={params.live(pd.id)}
              moduleId={id}
              paramId={pd.id}
              snapActive
            />
          </div>
        {:else if cellKind === 'grid'}
          <!-- DECLARED PICTURE-STATES (PF-15 `face.paramCells`): a chip plus a
               PORTALED, viewport-clamped grid popover. The one param primitive
               that is TIER-INDEPENDENT — the grid does not live in this cell's
               column, so a 32-cell diagram chart is as reachable from a 46px
               lane knob column as from the dock faceplate. The CHIP carries
               `control-<paramId>` (the portaled grid is outside the dock shell,
               so a testid there would drop the param out of faces-parity's
               multiset and read as a LOST control). -->
          <div class="kcol ms-cell-sel" data-cell-kind="param" data-cell-control="grid" data-cell-key={ctl.key} style:--ka={ka}>
            <ParamGrid
              value={params.paramVal(pd.id)}
              min={pd.min}
              max={pd.max}
              options={pd.options}
              label={pd.label}
              format={pd.format}
              onchange={paramWrite(pd.id)}
              readLive={params.live(pd.id)}
              moduleId={id}
              paramId={pd.id}
              hero={faceplateView}
              compact={!faceplateView}
              cell={binding.kind === 'algorithm' && pd.id === binding.paramId && ext?.glyph
                ? algorithmCell
                : undefined}
            />
          </div>
        {:else if cellKind === 'color'}
          <!-- DECLARED PACKED-RGB (`face.paramCells['x'] = 'color'`): a native
               colour swatch. Without this branch a `0..16777215 discrete`
               param resolves to a KnobConic — a dial over 16.7 MILLION states
               printing `4292546867`, whose every drag step lands on an
               unpredictable hue — and faces-parity PASSES it, because dragging
               that knob does move the param. A green gate over an unusable
               control.

               The RANGE comes from the DEF (`pd.min`/`pd.max`), never re-typed
               in the primitive: ColorField clamps to what it is handed, and
               module-face-lint separately asserts the def's span IS the packed
               space, so the two cannot drift. TIER-INDEPENDENT like `grid` —
               a 40 px swatch fits a lane knob column, and the knob it replaces
               is exactly as wrong there as at the dock. -->
          <div class="kcol ms-cell-color" data-cell-kind="param" data-cell-control="color" data-cell-key={ctl.key} style:--ka={ka}>
            <ColorField
              value={params.paramVal(pd.id)}
              min={pd.min}
              max={pd.max}
              label={pd.label}
              onchange={paramWrite(pd.id)}
              paramId={pd.id}
              hero={faceplateView}
              compact={!faceplateView}
            />
          </div>
        {:else if cellKind === 'hue'}
          <!-- DECLARED HUE ANGLE (`face.paramCells['x'] = 'hue'`): the colour
               WHEEL. Separate from `color` beside it because the param shapes
               are different — `color` is DISCRETE packed RGB, this is a
               CONTINUOUS 0..1 angle — and because a hue WRAPS, which is the one
               scalar a KnobConic cannot present: its end stops would fall in the
               middle of a continuous space, so travelling between two adjacent
               reds means dragging back through every other colour.

               The RANGE comes from the DEF (`pd.min`/`pd.max`), never re-typed
               in the primitive, and module-face-lint separately asserts the span
               is the 0..1 turn — so the two cannot drift (the backdraft class).

               ⚠ IT PAINTS NO VALUE. The angle lives in `aria-valuetext` and the
               ring marker is the visual readout, which is what the resting-text
               ruling requires of every faceplate control. -->
          <div class="kcol ms-cell-hue" data-cell-kind="param" data-cell-control="hue" data-cell-key={ctl.key} style:--ka={ka}>
            <HueWheel
              value={params.paramVal(pd.id)}
              min={pd.min}
              max={pd.max}
              label={pd.label}
              onchange={paramWrite(pd.id)}
              readLive={params.live(pd.id)}
              paramId={pd.id}
              hero={faceplateView}
            />
          </div>
        {:else if cellKind === 'xy' && xyPads.get(pd.id) && paramDef(xyPads.get(pd.id)!.y)}
          <!-- A DECLARED 2-D PAD (face.xyPads) — ONE cell over TWO params.
               The kind exists because two dials can reach every value the pad
               can and cannot reach them TOGETHER: a camera tilt is one gesture,
               and splitting it into two sequential drags is a lost CAPABILITY,
               not a lost look. That is what separates it from `fader` beside it.

               ⚠ BOTH RANGES COME FROM THE DEF, per axis, never re-typed here —
               and this control is the reason that rule exists at all.
               BackdraftCard passed literal `xMin={-1} xMax={1}` to two XyPads
               against a def declaring ±0.2 and ±0.5, so the pads WROTE VALUES
               THE CONTRACT FORBIDS, the model clamped them, and most of the
               stick's travel did nothing. Every def-reading gate was green.

               DOCK-ONLY: `laneOrder` withholds the anchor from every lane tier
               (the pad is square, a lane knob column is 46px), which since
               PF-22 costs it no rank — so a module whose pad IS its main
               control may rank it FIRST and still keep a legal face. -->
          {@const pad = xyPads.get(pd.id)!}
          {@const py = paramDef(pad.y)!}
          <div class="kcol ms-cell-xy" data-cell-kind="param" data-cell-control="xy" data-cell-key={ctl.key} style:--ka={ka}>
            <XyPad
              xValue={params.paramVal(pd.id)}
              yValue={params.paramVal(py.id)}
              xMin={pd.min}
              xMax={pd.max}
              yMin={py.min}
              yMax={py.max}
              xDefault={pd.defaultValue}
              yDefault={py.defaultValue}
              xLabel={pd.label}
              yLabel={py.label}
              onXChange={paramWrite(pd.id)}
              onYChange={paramWrite(py.id)}
              title={pad.label ?? `${pd.label} / ${py.label}`}
              size={faceplateView ? 96 : 64}
              moduleId={id}
              xParamId={pd.id}
              yParamId={py.id}
            />
          </div>
        {:else if cellKind === 'fader'}
          <!-- A LEVEL the module says is a THROW, not a dial. Declared rather
               than sniffed: nothing in a ParamDef distinguishes a level from
               any other continuous scalar, so only the module knows. 1-D → 1-D,
               so no gesture is lost either way — but a card that draws a fader
               and a face that draws a knob are not the same control, and
               "preserve today's look" is the owner's constraint on the modules
               this exists for (noise, and clouds/mixer/vca behind it).
               `NeonFader` derives `control-<paramId>` itself, exactly like
               KnobConic, so the parity multiset is unchanged by the swap.

               ⚠ THIS BRANCH USED TO BE TWO (#1794). `fader` drew the old grey
               throw and `neon-fader` drew this one, because when #1738 landed
               the new control the old one was still mounted by ~90 cards whose
               baselines could not move for one face's look — so the module
               opted in, one declaration at a time. That migration is now DONE:
               there is one fader in the app, so a second KIND naming it would
               be two words for one control and a `data-cell-control` value that
               distinguishes nothing. `neon-fader` is gone from
               `DeclaredParamCell`; a def that still declares it fails `tsc`.

               ⚠ NO RESTING READOUT — not here, not on the knob beside it, not
               on any face. The tier-bound `persistentReadout` this cell used to
               pass is DELETED, and deliberately not replaced by a hidden one
               (owner, 2026-08-17: *"i want the data gone, not there but hidden
               or something"*). The value reaches `aria-valuetext` and the
               drag/hover tag; nothing paints it at rest. -->
          <!-- LIVE-OVERRIDE BADGE (param-override-badges.ts): while the
               registered predicate is true the engine is IGNORING this fader
               (backdraft.delay under a patched DELAY CLOCK), so the cell dims
               and badges — the faceplate half of the CLK badge, driven by the
               same shared predicate. Dimmed, not disabled: the
               control stays draggable/MIDI-learnable per the dim ruling; the
               ENGINE is what ignores the writes. `edgesVersion()` makes the
               patch/unpatch reactive. -->
          {@const ovr = paramOverrideBadge(node.type, pd.id)}
          {@const ovrActive = !!ovr && edgesVersion() >= 0 && ovr.isActive(id)}
          <div class="kcol ms-cell-fader" class:ms-cell-overridden={ovrActive} data-cell-kind="param" data-cell-control="fader" data-cell-key={ctl.key} style:--ka={ka}>
            {#if lampChannels.has(pd.id)}
              <SignalLamp nodeId={id} channel={lampChannels.get(pd.id)!} />
            {/if}
            <NeonFader
              value={params.paramVal(pd.id)}
              min={pd.min}
              max={pd.max}
              defaultValue={pd.defaultValue}
              label={pd.label}
              units={pd.units ?? ''}
              curve={pd.curve}
              onchange={paramWrite(pd.id)}
              readLive={params.live(pd.id)}
              moduleId={id}
              paramId={pd.id}
              formatValue={pd.format}
              hideCaption={bareCaptions.has(pd.id)}
            />
            {#if ovrActive && ovr}
              <span
                class="ms-ovr-badge"
                data-testid="face-override-badge-{pd.id}"
                title={ovr.title}
              >{ovr.badge}</span>
            {/if}
          </div>
        {:else if cellKind === 'selector'}
          <!-- The SAME roster past the button-row budget (≥7 states): a
               portaled, viewport-clamped dropdown. Selector derives
               `control-<paramId>` itself when no explicit testid is given. -->
          <div class="kcol ms-cell-sel" data-cell-kind="param" data-cell-control="selector" data-cell-key={ctl.key} style:--ka={ka}>
            <Selector
              value={params.paramVal(pd.id)}
              options={pd.options ?? []}
              label={pd.label}
              onchange={(v) => paramWrite(pd.id)(Number(v))}
              readLive={params.live(pd.id)}
              moduleId={id}
              paramId={pd.id}
              hero={faceplateView}
            />
          </div>
        {:else}
          <!-- ⚠ `accent={ka ?? spine}` BELOW, not the cell's inherited `--ka`
               (#1825). KnobConic writes `style:--ka={accent}` on its OWN root,
               which SHADOWS anything inherited from `.kcol` — so the knob would
               have ignored the lane colour while the fader beside it took it.
               One resolution, passed explicitly. -->
          <div class="kcol" data-cell-kind="param" data-cell-control="knob" data-cell-key={ctl.key} style:--ka={ka}>
            <KnobConic
              value={params.paramVal(pd.id)}
              min={pd.min}
              max={pd.max}
              defaultValue={pd.defaultValue}
              label={pd.label}
              units={pd.units ?? ''}
              curve={pd.curve}
              onchange={paramWrite(pd.id)}
              readLive={params.live(pd.id)}
              moduleId={id}
              paramId={pd.id}
              size={effTier === 'mini' ? 'lg' : knobSize}
              accent={ka ?? spine}
              options={pd.options}
              landmarks={pd.landmarks}
              format={pd.format}
              hideCaption={bareCaptions.has(pd.id)}
            />
          </div>
        {/if}
      {/if}
    {:else}
      <!-- FAMILY / STATIC cell — a REAL control from the shared primitive
           library, driven by the module's declarative spec (shell-cells.ts) so
           it runs the SAME action/state the module already ran. -->
      {@const cell = shellCellFor(node.type, ctl)}
      {#if cell?.kind === 'selector'}
        <div class="kcol ms-cell-sel" data-cell-kind={ctl.kind} data-cell-control="selector" data-cell-key={ctl.key} style:--ka={ka}>
          <Selector
            value={cell.value(liveCell.n)}
            options={cell.options(liveCell.n)}
            onchange={(v) => cell.onchange(id, String(v))}
            label={faceplateView ? cell.tag : ctl.label}
            compact={!faceplateView}
            hero={faceplateView}
            testid={cellTestId(ctl)}
          />
          {#if faceplateView}<span class="cell-cap">{ctl.label}</span>{/if}
        </div>
      <!-- ⚠ NO `warped-fader` ARM HERE, DELIBERATELY. This chain renders FAMILY /
           STATIC cells, and a warped fader binds a PARAM by definition — so its
           render lives in the `ctl.kind === 'param'` arm above. An arm here is
           exactly what shipped in #2144: unreachable, because a param control
           never enters this block. `shell-cells.test.ts` asserts there is ONE
           warped-fader render site and that it is the param one. -->
      {:else if cell?.kind === 'toggle'}
        <div class="kcol ms-cell-act" data-cell-kind={ctl.kind} data-cell-control="toggle" data-cell-key={ctl.key} style:--ka={ka}>
          <Toggle
            value={cell.value(liveCell.n) ? 1 : 0}
            label={cell.label}
            onchange={(v) => cell.onchange(id, v >= 0.5)}
            testid={cellTestId(ctl)}
          />
        </div>
      {:else if cell?.kind === 'action'}
        <!-- ACTION cell, in the two shapes the repo's port vocabulary already
             distinguishes (ShellActionCell): a one-shot TRIGGER (fires on the
             press edge, ignores the release) or a MOMENTARY GATE pad (high
             while held). The primitive is the same <Button> either way — it
             already carries `momentary` / `onGate` / `aria-pressed` for the
             face.momentary press-pad path — so a HELD audition needs a
             declaration, not a new control. Button dispatches exactly one of
             the two handlers per `momentary`, so passing both is safe. -->
        <!-- `words` (ShellActionCell) is a button that is also its own status:
             the live wording replaces the caption and title, and `tone`
             colours it. At rest it equals the caption. -->
        {@const words = cell.words?.()}
        <div class="kcol ms-cell-act" data-cell-kind={ctl.kind} data-cell-control="action" data-cell-key={ctl.key} data-tone={words?.tone} style:--ka={ka}>
          <Button
            label={faceplateView ? (words?.label ?? cell.label) : '▸'}
            title={words?.title ?? cell.title ?? cell.label}
            variant={faceplateView ? 'default' : 'sm'}
            momentary={cell.mode === 'gate'}
            onTrigger={() => cell.onFire?.(id, cellEnv())}
            onGate={(high) => cell.onGate?.(id, high, cellEnv())}
            testid={cellTestId(ctl)}
          />
          {#if faceplateView && words?.note}
            <span class="cell-note" data-testid={`${cellTestId(ctl)}-note`}>
              {words.note}
              {#if words.guide}
                <a class="nodrag" href={words.guide} target="_blank" rel="noopener">Setup guide</a>
              {/if}
            </span>
          {/if}
        </div>
      {:else if cell?.kind === 'file'}
        <div class="kcol ms-cell-act" data-cell-kind={ctl.kind} data-cell-control="file" data-cell-key={ctl.key} style:--ka={ka}>
          <label class="file-btn" title={cell.title ?? cell.label}>
            <input
              type="file"
              accept={cell.accept}
              data-testid={cellTestId(ctl)}
              onchange={(e) => onCellFile(ctl.key, cell.onFile, e)}
            />
            <span>{faceplateView ? cell.label : '⇩'}</span>
          </label>
          {#if faceplateView && cellStatus[ctl.key]}
            <span
              class="cell-cap"
              class:err={!!cellStatus[ctl.key]?.error}
              data-testid={`${cellTestId(ctl)}-status`}
            >{cellStatus[ctl.key]?.error ?? cellStatus[ctl.key]?.status}</span>
          {/if}
        </div>
      {:else if cell?.kind === 'entry'}
        <!-- TYPED ENTRY (#1509) — the ONE cell whose CONTENT is the control.
             Every other cell paints a control and keeps its value in
             `aria-valuetext`; this one has no non-text form, so the string it
             shows IS the thing being operated rather than a readout of it.
             That is the whole of the `'authored-entry'` licence in
             `face-resting-text-source.test.ts`, and it is held STRUCTURALLY:
             the value reaches the DOM only as `value=` on a writable <input>
             (a readout would need a text node, and there is none), and the
             field is never `readonly` or `disabled` — an inert box painting a
             computed string is the "there but hidden" shape refused by name.
             The module never sees raw text: `parse` decides validity and a
             rejection writes NOTHING, so no silent clamp is expressible. -->
        <div class="kcol ms-cell-entry" data-cell-kind={ctl.kind} data-cell-control="entry" data-cell-key={ctl.key} style:--ka={ka}>
          <TextEntry
            stored={cell.text(liveCell.n)}
            parse={cell.parse}
            onCommit={(v) => cell.onCommit(id, v)}
            ariaLabel={cell.label}
            placeholder={cell.placeholder}
            maxLength={cell.maxLength}
            title={cell.title ?? cell.label}
            testid={cellTestId(ctl)}
          />
          {#if faceplateView}<span class="cell-cap">{cell.label}</span>{/if}
        </div>
      {:else if cell?.kind === 'panel'}
        <!-- BESPOKE PANEL (PF-14): the module's own component — a live SVG
             map, a draggable envelope editor — for a control that is not one
             of the shared primitives. It edits `node.data`, so it emits NO
             `control-<paramId>` testid (that would read as an unbacked extra
             control and fail faces-parity's exact param multiset), and it
             declares an operability PROBE instead of relying on a natural
             interaction the sweep could guess.
             DOCK-ONLY, held by a face-lint rule rather than by this render:
             a 280px panel selected into a 46px lane knob column is an
             authoring bug, and the lint says so by name. -->
        {@const Panel = cell.component}
        <!-- THE PANEL'S NAME (`panelCaptionPlan`): the painted caption under
             it, as always, unless the face declares `panelCaptions: false`.
             Then no caption is painted and the same label names the cell for
             assistive tech instead. Both attributes are absent (not empty) on
             every face that does not declare it, so their markup is unchanged. -->
        {@const naming = panelCaptionPlan(def as FaceplateDefLike | undefined, cell.label, faceplateView)}
        <div
          class="kcol ms-cell-panel"
          data-cell-kind={ctl.kind}
          data-cell-control="panel"
          data-cell-key={ctl.key}
          role={naming.ariaLabel ? 'group' : undefined}
          aria-label={naming.ariaLabel ?? undefined}
          style={`--panel-min-w:${cell.minWidth}px${ka ? `;--ka:${ka}` : ''}`}
        >
          <Panel nodeId={id} />
          {#if naming.caption}<span class="cell-cap">{naming.caption}</span>{/if}
        </div>
      {:else}
        <!-- NO registered cell spec → an explicitly INERT cell. Both gates
             (module-face-lint's shell-cell coverage + the faces-parity e2e)
             FAIL on `data-cell-inert`, so this is a loud placeholder for a
             missing hook, never a shippable render. -->
        <div
          class="kcol ms-cell-other"
          data-cell-kind={ctl.kind}
          data-cell-control="inert"
          data-cell-inert="true"
          data-cell-key={ctl.key}
          style:--ka={ka}
        >
          <span class="lab">{ctl.label}</span>
        </div>
      {/if}
    {/if}
  {/snippet}

  <!-- The glyph sizes to its CELL (fluid width — never a fixed canvas clipped
       by a shrinking host) and strokes in the module's DOMAIN hue (the spine
       cable colour). LIVE per the resolved binding: an analyser trace / RMS
       meter off the module's primary audio output, or a param-reactive
       envelope / wave-morph curve; static traces only as the last-resort
       fallback for a face with no live seam. -->
  {#snippet glyphCell()}
    <div
      class="tile-glyph"
      data-glyph-kind={videoThumb ? 'video' : glyphKind}
      data-glyph-binding={binding.kind}
    >
      {#if videoThumb}
        <!-- LIVE video thumbnail — the legacy preview seam (visibility-gated,
             thumb-res; see VideoTileThumb). -->
        <VideoTileThumb nodeId={id} />
      {:else if glyphKind === 'meter'}
        <VuMeter
          getLevel={tap ? tap.getLevel : undefined}
          orientation={faceplateView ? 'horizontal' : 'vertical'}
          length={faceplateView ? DOCK_HERO_GLYPH_W : 84}
          thickness={faceplateView ? 16 : 12}
          testid="shell-glyph-meter"
        />
      {:else if glyphKind === 'envelope'}
        <ScopeScreen
          mode="envelope"
          attack={envParams?.attack}
          decay={envParams?.decay}
          sustain={envParams?.sustain}
          release={envParams?.release}
          fluid
          height={faceplateView ? 64 : 40}
          color={spine}
          testid="shell-glyph"
        />
      {:else if binding.kind === 'dual'}
        <!-- DUAL DISPLAY (owner spec): the param-derived STATIC core waveform
             (always visible — no gate needed) + the LIVE output trace side by
             side where both fit whole (dock hero / plate strip); a lane row
             shows the morph alone (the identity). Both live-update: the morph
             re-derives from the TRANSIENT param stream while a knob twists
             (ScopeScreen's polled wave mode), the trace off the analyser tap. -->
        <div class="dual-glyph" data-testid="shell-glyph-dual">
          <div class="dual-pane">
            <ScopeScreen
              mode="wave"
              getWaveform={liveWave ?? undefined}
              fluid
              height={faceplateView ? 64 : 40}
              color={spine}
              testid="shell-glyph-wave"
              ariaLabel="core waveform (from shape controls)"
            />
          </div>
          {#if dualShowsTrace}
            <div class="dual-pane">
              <ScopeScreen
                mode="waveform"
                getSamples={tap ? tap.getSamples : undefined}
                fluid
                height={faceplateView ? 64 : 40}
                color={spine}
                testid="shell-glyph"
                ariaLabel="live output trace"
              />
            </div>
          {/if}
        </div>
      {:else if binding.kind === 'algorithm'}
        <!-- TOPOLOGY glyph (PF-15): DATA-DERIVED, so it is always live — an FM
             synth's 64px scope trace looks the same for every patch and
             flatlines whenever nothing is gated, which is most of the time you
             are looking at a rack. PR 4 (here) fills the body with the derived
             routing diagram; the binding, the slot and this DOM contract are
             what PR 2 pinned for it.
             The DIAGRAM is the glyph and the number is its caption — an FM
             patch is identified by its shape long before anyone reads "ALG 5",
             and the shape is the only part that says which operators are
             carriers. Both render: the caption stays the accessible, greppable
             value, and it is what a motorized/CV-driven sweep visibly tracks.
             ⚠ NOT A GENERAL PRECEDENT — see GlyphBinding's 'algorithm' note. -->
        <div class="topo-glyph" data-testid="shell-glyph-topology" data-topology-param={binding.paramId}>
          <!-- SAME height contract as every other glyph in this slot (see the
               ScopeScreen branches: dock 64 / lane 40). Without an explicit
               height the SVG's `height: 100%` resolves against a `1fr` row and
               the plate grows to ~180px, swallowing the faceplate. -->
          <div
            class="topo-diagram"
            style:color={spine}
            style:height="{faceplateView ? 64 : 40}px"
          >
            <!-- The diagram component is the module's OWN, resolved through
                 the extension seam (`face.extension` → the `glyph` slot) —
                 same props as when it was a direct import, so the rendered
                 SVG is identical once the lazy chunk lands. -->
            {#if ext?.glyph}
              {@const TopologyGlyph = ext.glyph}
              <TopologyGlyph num={topologyValue} testid="shell-glyph-algorithm" />
            {/if}
          </div>
          <span class="topo-val">{topologyLabel}</span>
        </div>
      {:else if binding.kind === 'live-audio'}
        <ScopeScreen
          mode="waveform"
          getSamples={tap ? tap.getSamples : undefined}
          fluid
          height={faceplateView ? 64 : 40}
          color={spine}
          testid="shell-glyph"
        />
      {:else}
        <ScopeScreen
          mode="wave"
          getWaveform={liveWave ?? undefined}
          waveform={liveWave ? undefined : glyphKind === 'waveform' ? SINE_TRACE : BURST_TRACE}
          fluid
          height={faceplateView ? 64 : 40}
          color={spine}
          testid="shell-glyph"
        />
      {/if}
    </div>
  {/snippet}

  {#if extFailed}
    <ErrorNotice
      testid="shell-extension-error"
      actions={[{ label: 'Try again', run: () => { extAttempt += 1; } }]}
    >This panel did not load. If trying again does not help, save your rack and reload the page.</ErrorNotice>
  {/if}

  <!-- NOT RUNNING. In a lane the notice takes the place of the controls, so the
       tile cannot pass for a working module that happens to be quiet. The pane
       has room for both, so there the controls stay, faded, under the notice.
       The jacks stay in both: the cables are still there and come back with it. -->
  {#if failure}
    {@const f = failure}
    <div class="failure">
      <ErrorNotice
        testid="module-failure"
        actions={[
          ...(canRetry(f)
            ? [{ label: f.trying ? 'Trying' : 'Try again', run: () => retryModule(id), disabled: f.trying, testid: 'module-failure-retry' }]
            : []),
          ...(canRemoveFailedModule(id)
            ? [{ label: 'Remove', run: () => removeFailedModule(id), testid: 'module-failure-remove' }]
            : []),
        ]}
      >{failureText(f)}</ErrorNotice>
    </div>
  {/if}

  {#if dockBands}
    <!-- DOCK FACEPLATE (view='dock-full'): the glyph is the hero band, then
         the dockFacePlan SECTION BANDS — one labeled band per curated page +
         the '__unpaged' tail for any ranked-but-unpaged controls (dock = all;
         a page-less face renders one unlabeled '__all' band). The hero glyph
         is CAPPED to the first four knob columns of the control grid (owner
         feedback), left-aligned with blank space right; a video face's
         thumbnail rides the same capped hero band. -->
    <!-- PF-20 — the PAGE HEADER: a category word + a sentence that says what
         the instrument IS. ANNOTATION IN FULL (owner, 2026-08-02) — the title
         is NOT the module's name (the dock title bar paints that, always), it
         is a description of the page, so it is out of the DOM at rest along
         with the sentence. Only paints for a face that declares one, so the
         ~19 pre-PF-20 faceplates are byte-identical here in every state. -->
    {#if pageHeader}
      <div class="face-head" data-testid="face-head">
        {#if pageHeader.title}<h3 class="face-title">{pageHeader.title}</h3>{/if}
        {#if pageHeader.hint}<p class="face-hint">{pageHeader.hint}</p>{/if}
      </div>
    {/if}

    <!-- #1726 — THE EXTENSION'S FULL-VIEW BODY: the module's own full-width
         surface, at the head of the faceplate. The ONE render site for
         `ShellExtension.fullViewBody`; before this the slot was declared and
         inert, which is why the wired list is anchored to this file's source in
         BOTH directions (shell-extensions.test.ts) rather than described.

         It sits ABOVE the bands and BESIDE nothing: a video module's picture is
         the thing the player steers by, and it is also the only surface that
         can carry the output-opening affordances (Full Frame / Full Screen /
         Present), which no ParamCellKind can mount. The bands below are
         UNCHANGED — the face still owes a cell per param.

         `extBody` is already dock-gated by dockFullViewHeadPlan, so there is no
         second copy of that policy here; and while the lazy chunk is still in
         flight `ext` is null and the generic hero paints, exactly as it does
         for a def that declares no extension at all. -->
    {#if extBody}
      {@const ExtFullViewBody = extBody}
      <div class="dock-ext-body" data-testid="face-full-view-body">
        <ExtFullViewBody nodeId={id} />
      </div>
    {/if}

    <!-- PF-20 — the HERO RAIL: the module's own PICTURE + the promoted control
         beside it and its audition. Every piece is optional and the rail only
         renders when at least one is present — a face that declares no hero
         keeps the bare capped glyph band it has today.

         ⚠ THERE IS NO READOUT STRIP HERE ANY MORE, and re-adding one — under
         this name or another — is the mistake this note exists to prevent. A
         full-width row of labelled derived values used to sit under the stage
         on fifty of the faces. The owner removed the shape outright (2026-08-19,
         on moog984: "you don't need to have the out-silent text at all … we
         absolutely have to stop doing [things] like that. i said minimal, and good
         use of screen real estate"). The value belongs on the control it
         describes, in `aria-valuetext`. See `ModuleFaceHero` in graph/types.ts
         for the full ruling set and `face-resting-text-source.test.ts` for the
         gate that denies the SHAPE rather than this one mechanism. -->
    <!-- ⚠ MONITOR MODE (#2009) SUPPRESSES EVERYTHING BELOW THE EXTENSION BODY
         — the hero band here and the `.dock-pages` bands after it, which is
         the whole affordance: "hide the controls and it becomes a monitor".
         `monitorPlan.bandsHidden` can only be true when `extBody` is painting
         (faceMonitorPlan), so this can never leave the plate empty.

         ⚠ IT UNMOUNTS RATHER THAN HIDES, and that is the opposite of the
         TABBED face two blocks down, deliberately. A tab rail hides its
         inactive bands with CSS because `faces-parity` asserts one cell per
         param across the WHOLE faceplate and would read an unmount as a face
         that lost forty controls. Monitor mode is a per-NODE runtime state
         that no parity gate ever observes — those gates evaluate a freshly
         opened faceplate, where `hideControls` is absent ⇒ false — and the
         point of the mode is to RECLAIM the space, which `display:none` on a
         scrolling plate would do but a hidden-but-mounted band would not. The
         controls' values live in the graph, not in the cells, so nothing is
         lost across a flip. -->
    {#if (heroGlyph || hero) && !monitorPlan.bandsHidden}
      <div
        class="tile-body dock-hero"
        class:has-hero={!!hero}
        class:has-hero-cell={!!hero?.cell}
        style={`--dock-hero-glyph-w:${DOCK_HERO_GLYPH_W}px`}
      >
        {#if heroGlyph}{@render glyphCell()}{/if}
        {#if hero}
          <div class="hero-rail" data-testid="face-hero">
            {#if hero.cell || hero.control || hero.action}
              <!-- THE STAGE: the picture and the big control side by side. A
                   hero that is READOUTS ONLY (a bare measurement strip) skips
                   it entirely rather than painting an empty 0px flex row. -->
              <div class="hero-stage">
                {#if hero.cell}
                  <!-- THE MODULE'S OWN PICTURE, at the top of the faceplate
                       where the mock puts it. MOVED out of its band, not
                       copied — see heroFacePlan — so the cell multiset is
                       unchanged. -->
                  <div class="hero-vis">{@render controlCell(hero.cell)}</div>
                {/if}
                {#if hero.control || hero.action}
                  <div class="hero-side">
                    {#if hero.control}
                      <!-- The hero CONTROL is the same cell the band would have
                           rendered, at hero size, with a hero-size readout. -->
                      <div class="hero-ctl">{@render controlCell(hero.control, 'xl')}</div>
                    {/if}
                    {#if hero.action}
                      <div class="hero-ctl">{@render controlCell(hero.action)}</div>
                    {/if}
                  </div>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
    <!-- #1825 — the FACE-WIDE ruler. `face-console` turns this column into the
         grid every console band subgrids onto, so channel N's fader, EQ knob,
         compressor switch and send all share one x. Absent (and the DOM
         byte-identical to before) on every face with fewer than two console
         bands. -->
    {#if !monitorPlan.bandsHidden}
    <div
      class="dock-pages"
      class:face-console={faceConsoleCols != null}
      style:--face-console-cols={faceConsoleCols ?? undefined}
      data-face-console-cols={faceConsoleCols ?? undefined}
      data-testid="face-pages"
    >
      <!-- PF-16 — a TABBED face hides its inactive bands with CSS; it NEVER
           unmounts them. faces-parity asserts one `control-<paramId>` per def
           param and one cell per curated control across the whole faceplate
           (`evaluateAll`, which matches hidden elements), so unmounting would
           make a tabbed face read as a face that LOST forty controls. Hiding
           also keeps knob/scroll state alive across a flip. -->
      <!-- PF-21 — THE ROW PLAN. A row of ONE band renders the `<section>` as a
           DIRECT child of `.dock-pages`, with no wrapper and no extra class —
           byte-identical to the layout every faceplate had before packing
           landed, which is what keeps an unpacked face's VRT baseline still. A
           row of TWO OR MORE gets the `.dock-row` flex wrapper, and each
           section keeps its own visible `.page-label`: the label is what makes
           two sections on one row legible rather than a jumble, and since the
           hints became annotation-only it is the ONLY thing naming a band at
           rest. -->
      {#each dockRows as row (row.id)}
        {#if row.bands.length > 1}
          <div class="dock-row" data-testid="face-row" data-face-row={row.id}>
            {#each row.bands as band (band.id)}{@render bandSection(band, false)}{/each}
          </div>
        {:else}
          {@render bandSection(row.bands[0], true)}
        {/if}
      {/each}
    </div>
    {/if}
    <!-- `solo` = this band is a DIRECT child of `.dock-pages` (a row of one),
         which is exactly the condition under which it can subgrid onto the
         face-wide ruler. A band inside a `.dock-row` flex wrapper cannot, and
         keeps its own band-level grid (#1825). -->
    {#snippet bandSection(band: DockFaceBand, solo: boolean)}
        <!-- THE BAND HEADER, as TWO independent questions (bandHeaderPlan).
             The LABEL answers "is there a tab rail already naming this band?";
             the HINT answers "are annotations on?" — and nothing else. Asking
             them together (the old `{#if band.label && !dockTabs}` with the
             hint nested inside) made the hint answer to the RAIL, so a tabbed
             face could not paint its prose in any state. See the model. -->
        {@const head = bandHeaderPlan(band, { tabbed: !!dockTabs, annotations })}
        <!-- THE CONSOLE GRID (owner review of #1738). When every cluster in this
             band holds the same number of cells, the band is a TABLE, not N
             independent flex rows — so it becomes ONE grid and each cluster a
             SUBGRID of it. Column j then has the same centre in every cluster by
             construction (measured Δ = 0.00 px), which is what "the level
             settings need to be above the rows of dials perfectly" asks for, and
             the band's width becomes its real content instead of the widest
             unwrapped flex packing, which is what "all the unused negative space
             on the side needs to go away" asks for. `null` for every other band
             in the roster, which keeps their layout byte-identical. -->
        {@const consoleCols = consoleGridCols(band)}
        <!-- …and when the FACE carries a ruler (two or more console bands), this
             band stops owning its columns and spans a PREFIX of the page's:
             `1 / span consoleCols`. An 8-column band on a 9-column ruler takes
             tracks 1-8, so its column j is the ruler's column j — the whole
             point of #1825. -->
        {@const onFaceRuler = solo && faceConsoleCols != null && consoleCols != null}
        <!-- On a TABBED face the band IS the tab's panel, so it says so: the
             rail's buttons carry `aria-controls={face-page-<id>}` and this
             carries the matching id + `aria-labelledby`. Without the pair a
             screen reader announced N tabs controlling nothing. On an untabbed
             face there is no tab to point at, so neither attribute is emitted
             (a dangling `aria-labelledby` is worse than none). -->
        <!-- CLUSTERS SIDE BY SIDE (`ModuleFacePage.clusterFlow: 'row'`, owner
             2026-08-17: *"return 1 and return 2 can sit next to each other,
             too, saving on vertical space and reducing unused horizontal
             space"*). Mutually exclusive with the console grid by construction
             — `consoleGridCols` returns null for a 'row' band — so the two
             layouts can never both apply to one section. -->
        <section
          class="dock-page"
          class:cluster-row={band.clusterFlow === 'row' && band.clusters.length > 1}
          class:console-band={consoleCols != null}
          class:on-face-ruler={onFaceRuler}
          style:--console-cols={consoleCols ?? undefined}
          style:grid-column={onFaceRuler ? `1 / span ${consoleCols}` : undefined}
          data-testid="face-page"
          data-console-cols={consoleCols ?? undefined}
          data-face-ruler={onFaceRuler ? '' : undefined}
          data-face-page={band.id}
          id={dockTabs ? `face-page-${band.id}` : undefined}
          role={dockTabs ? 'tabpanel' : undefined}
          aria-labelledby={dockTabs ? `faceplate-tab-${band.id}` : undefined}
          hidden={!dockBandVisible(band.id, dockTabs, data.activePage)}
        >
          <!-- The LABEL is suppressed on a tabbed face: the active tab already
               names the band, in the same words, ~14px above it, and printing
               both spends the vertical space the rail exists to buy.

               THE BAND LABEL IS NOT ANNOTATION and stays at rest. It is a
               fieldset legend — the structural name of the group — and with the
               hints gone it is the ONLY thing that says what the row of knobs
               under it belongs to. (Flagged to the owner: if "no text on the
               module" is meant to reach the legends too, this is the line.)

               ⚠ THE HINT IS ANNOTATION and is NOT IN THE DOM at rest (owner,
               2026-08-02). `display:none` would have been the smaller diff and
               the wrong one: the VRT baseline would show a card the
               accessibility tree disagrees with, and a screen reader would read
               every band a sentence the sighted user was never shown. So the
               annotate switch controls the MARKUP, and the two surfaces cannot
               drift.

               With a rail up there is no `<h4>` to hang the hint inside, so it
               paints as its own quiet line ('page-hint-solo') — the tabbed
               face's prose has to land SOMEWHERE, and nowhere was the bug. -->
          {#if head.label}
            <h4 class="page-label">
              {head.label}{#if head.hint}<span class="page-hint">{head.hint}</span>{/if}
            </h4>
          {:else if head.hint}
            <p class="page-hint page-hint-solo">{head.hint}</p>
          {/if}
          {#if band.controls.length}
            <div class="page-controls">
              {#each band.controls as ctl (ctl.key)}
                {@render controlCell(ctl)}
              {/each}
            </div>
          {/if}
          <!-- CLUSTER SUB-HEADERS (ModuleFacePage.clusters — the front-side
               mirror of the rear card's): two same-idea groups inside ONE band
               (a filter EG beside an amp EG) for a ~14px caption instead of the
               ~81px a second page band costs. Membership still lives in
               page.controls; curated-face just pulls these cells aside. -->
          {#each band.clusters as cluster (cluster.label)}
            <div class="page-cluster" data-testid="face-cluster" data-face-cluster={cluster.label}>
              <h5 class="cluster-label">{cluster.label}</h5>
              <div class="page-controls">
                {#each cluster.controls as ctl (ctl.key)}
                  {@render controlCell(ctl)}
                {/each}
              </div>
            </div>
          {/each}
        </section>
    {/snippet}
    <!-- PF-17 — the OSS ATTRIBUTION footer. A module whose DSP is a port of
         someone else's open-source work says so on its faceplate. It always
         did, and the migrated shell dropped the line on the floor. Licence
         attribution is not decoration,
         and the dock is the surface with the room for it. Dock-only: it is a
         credit, not a control, and a 192px lane tile has no space to spend. -->
    {#if def?.ossAttribution?.author}
      <OssAttribution author={def.ossAttribution.author} />
    {/if}
  {:else if !failure}
    <!-- The lane body, FIT-PLANNED (laneBodyPlan — the no-clip guarantee):
         either the mock .body row (whole knob columns LEFT + the fluid glyph
         filling RIGHT; a lone glyph centres) or, at the full tier when the
         face outgrows the row, the mock full-'plate' 3-col grid — WHOLE cells
         only, anything that can't fit entirely is not rendered in-lane (the
         dock faceplate has everything). -->
    {@const cells = lanePlan ? controls.slice(0, lanePlan.cellCount) : controls}
    {@const showGlyph = lanePlan ? lanePlan.glyph : hasGlyph}
    <div
      class="tile-body"
      class:center={cells.length === 0}
      class:plate={lanePlan?.layout === 'plate'}
      data-body-layout={lanePlan?.layout ?? 'row'}
      data-plate-row-h={lanePlan?.layout === 'plate' ? lanePlan.rowTracks.join(' ') : undefined}
      style:grid-template-rows={lanePlan?.layout === 'plate'
        ? lanePlan.rowTracks.map((h) => `${h}px`).join(' ')
        : undefined}
    >
      {#each cells as ctl (ctl.key)}
        {@render controlCell(ctl, lanePlan?.knobSize ?? 'md')}
      {/each}

      {#if showGlyph}
        {@render glyphCell()}
      {/if}
    </div>
  {/if}

  <!-- Jack rail = PatchPanel (lane-rail variant): domain jack dots open the
       drill-down; the "⤢" more-affordance opens the dock full-view.
       LANE and DRAWER, never the full view. The dock FULL VIEW has its OWN,
       better patch surface — the RearCard jack field on the flip key
       (DockFullView.svelte) — so down there the rail was a duplicate: a second,
       dot-only patch affordance with its EXPAND button already suppressed
       (onExpand is undefined at view 'dock-full'), eating ~23px off the
       faceplate's fold budget and printing a "▶ out" flow label the title bar
       already says.

       ⚠ A CARD PARKED IN A RAIL IS THE OPPOSITE CASE, and it is why `jackRail`
       is `view !== 'dock-full'` rather than `view === 'lane'` (#1739).
       `DockCardHost` has NO title bar, so it has no flip chip and no RearCard.
       This PatchPanel is therefore a parked card's ONLY patch surface — both
       the front rail AND the `.card-back-panel` the canvas-wide rear view
       (Tab) reveals through `.rear-view .rl-tile:has(> .patch-panel-host >
       .card-back-panel)`. Drop it and a parked mixer loses `masterL` and
       `ch1L`. (The pinned mixer itself is a pane now and patches from its
       RearCard — owner request 2026-12-21.)

       ⚠ NO `sections` HERE, AND IT IS A MEASURED DELTA (#1762). This mounts
       `groupingStrategy: 'auto'` (group by cable type), so a module whose ports
       are all one type drills into ONE list: mixmstrs used to open on
       `Ch1 (11) … Master (3)`, the face opens on `INPUT (101)`. Every port is
       still reachable (here and on the back panel), so nothing is lost but the
       grouping — and the fix is not `sections={…}` on a whim, because in
       sectioned mode PatchPanel derives the HANDLE STACK from the sections, so
       a section list that drops a port drops its cables. -->
  <!-- THE MODULE'S OWN TILE CONTROLS (`ShellExtension.tileBody`) — the things
       that are not ParamDefs and so cannot be face cells, but which a player
       must reach WITHOUT expanding: cameraInput's device picker, capture lamp
       and acquire gesture.

       ⚠ GATED ON `!extBody`, NOT on the view. The DOCK already paints
       `fullViewBody`, which carries the same controls at full width; rendering
       both would put two live pickers on screen for one node — and, since a
       faced module's lane tile and its dock full view can be open AT THE SAME
       TIME, two elements behind every one of that surface's testids. The two
       slots are counterparts, never siblings.

       Saying it as "wherever the full-view body is NOT painting" is the honest
       form of that invariant, and it follows `dockFullViewHeadPlan` if the dock
       gating ever moves. A raw `view !== 'dock-full'` here would ALSO be a
       drawer falling into the lane branch — the exact class
       `module-shell-drawer-view` refuses (#1739), and it caught this.

       It sits BELOW the param bands and ABOVE the jack rail deliberately: it is
       module state, not patching, and the rail must stay the last thing in the
       tile so the cable surface is always in the same place. -->
  {#if !extBody && ext?.tileBody && !failure}
    {@const ExtTileBody = ext.tileBody}
    <ExtTileBody nodeId={id} />
  {/if}

  {#if jackRail}
    <!-- ⚠ NO EXPAND PILL ON A PARKED CARD. `expand()` calls
         `dockStore.openFullView(id)`, and while any pane is open the pane dock
         is shown INSTEAD of the bottom rail — so on a card parked there the
         pill would hide the card the user is looking at and re-open the same
         face in a different host. That is a new interaction, not parity, so a
         parked card keeps the affordance set it shipped with and the pill
         stays a LANE affordance. -->
    <PatchPanel
      nodeId={id}
      inputs={ports.inputs}
      outputs={ports.outputs}
      variant="lane-rail"
      {flowLabel}
      onExpand={view === 'lane' ? expand : undefined}
      expanded={isExpanded}
    />
  {/if}
</div>

<!-- The 32-entry algorithm picker's per-cell picture. ParamGrid exists because
     this roster's entries ARE diagrams — rendering them as the numbers 1..32
     would make the grid a worse Selector. Operator numbers are suppressed at
     this size: a cell is ~26px, so the digits would be sub-2px mush.
     Only reachable when the shell already resolved an 'algorithm' binding AND
     the extension's glyph slot (the pass site guards on `ext?.glyph`, so a
     not-yet-loaded extension renders ParamGrid's default labelled cells for a
     frame instead of 32 empty boxes). -->
{#snippet algorithmCell(c: { value: number; label: string; selected: boolean })}
  <span class="grid-alg" class:selected={c.selected}>
    {#if ext?.glyph}
      {@const CellGlyph = ext.glyph}
      <CellGlyph num={c.value} numbers={false} />
    {/if}
    <span class="grid-alg-num">{c.label}</span>
  </span>
{/snippet}

<style>
  .failure {
    flex: 1 1 auto;
    min-height: 0;
    padding: 6px 9px 2px 11px;
  }
  .dock-full .failure {
    flex: 0 0 auto;
  }
  .not-running > :is(.dock-pages, .dock-hero, .dock-ext-body) {
    opacity: 0.4;
  }
  /* INERT family/static cell — a family/static face key with NO registered
     shell-cell spec (shell-cells.ts). It is a LOUD FAILURE MARKER, not a
     render: `data-cell-inert` fails module-face-lint's coverage gate and the
     faces-parity e2e, so this dashed box only ever appears mid-development. */
  .ms-cell-other {
    min-width: 44px;
    min-height: 40px;
    padding: 4px 6px;
    justify-content: center;
    border: 1px dashed var(--border, #2c3037);
    border-radius: 4px;
  }

  /* BESPOKE PANEL cell (PF-14). It carries its OWN design floor (`minWidth` on
     the spec → `--panel-min-w`) rather than the shared knob-column width: a
     panel is a picture you edit, not a control column.
     It never negotiates with the lane's 46px cap, for two independent reasons —
     the cap is scoped to `.rl-tile .tile-body .kcol` (the LANE body; a dock band
     is `.page-controls`), AND the face-lint rule keeps a panel from ever being
     SELECTED at a lane tier. `max-width` still yields to the band so a 560px
     panel wraps inside the faceplate instead of overflowing it. */
  .ms-cell-panel {
    min-width: var(--panel-min-w, 240px);
    max-width: 100%;
    align-items: stretch;
    gap: 4px;
  }

  /* TOPOLOGY glyph plate (PF-15) — a data-derived glyph, so it needs no canvas
     and no analyser. PR 4 filled the body with the routing diagram.
     The diagram takes the free space and the caption sits under it on its own
     row, so the plate keeps working at the 40px lane height (where the diagram
     is a few px tall and reads as a silhouette) and at the dock's 64px. */
  .topo-glyph {
    display: grid;
    grid-template-rows: 1fr auto;
    place-items: center;
    gap: 2px;
    padding: 3px 2px 2px;
    min-height: 40px;
    width: 100%;
    border: 1px solid var(--border, #2c3037);
    border-radius: 4px;
    background: var(--module-bg-deep, #0a0c0f);
  }
  .topo-diagram {
    display: block;
    width: 100%;
    min-height: 0; /* let the 1fr row actually shrink the SVG */
    height: 100%;
  }

  /* One algorithm-picker cell: the diagram takes the room, the number labels
     it. Colour flows to the SVG's `currentColor`, so selection re-tints the
     whole picture rather than just the caption. */
  .grid-alg {
    display: grid;
    grid-template-rows: 1fr auto;
    align-items: center;
    justify-items: center;
    gap: 1px;
    width: 100%;
    height: 100%;
    min-height: 26px;
    color: var(--text-dim, #8a9099);
  }
  .grid-alg.selected {
    color: var(--accent, #6cf);
  }
  .grid-alg-num {
    font-family: var(--mono, ui-monospace, monospace);
    font-size: 8px;
    line-height: 1;
    opacity: 0.85;
  }
  .topo-val {
    font-family: var(--mono, ui-monospace, monospace);
    font-size: 12px;
    letter-spacing: 0.06em;
    color: var(--domain, var(--accent));
  }

  /* SELECTOR + ACTION cells: the shared .kcol column, but sized to the control
     rather than to a knob. In the LANE both stay INSIDE the 46px --kcol-max
     cap (the no-clip rule — the chip ellipsizes and its dropdown is portaled);
     the dock faceplate lets them take their natural width. */
  .ms-cell-sel,
  .ms-cell-act {
    justify-content: center;
    min-width: 0;
  }
  /* An action cell whose words follow a live outcome (ShellActionCell.words). */
  .ms-cell-act .cell-note {
    max-width: 260px;
    font-size: 0.62rem;
    line-height: 1.35;
    color: #9aa3b2;
    white-space: normal;
  }
  .ms-cell-act .cell-note a {
    color: inherit;
    text-decoration: underline;
    white-space: nowrap;
  }
  .ms-cell-act[data-tone='ok'] :global(.btn) {
    border-color: #2f7d55;
    color: #bff0d4;
  }
  .ms-cell-act[data-tone='warn'] :global(.btn) {
    border-color: #8a6a1f;
    color: #ffe3a3;
  }

  /* LIVE-OVERRIDE state (param-override-badges.ts): the engine is ignoring
   * this control right now, so the throw dims — the `.delay-cell.clk-driven`
   * treatment, ported. The control stays interactive
   * (dim ruling: draggable, resettable, MIDI-learnable). */
  .ms-cell-overridden :global(.thumb) {
    opacity: 0.45;
  }
  .ms-ovr-badge {
    margin-top: 2px;
    font-size: 0.5rem;
    line-height: 1;
    letter-spacing: 0.05em;
    color: var(--cable-cv, #6cf);
    border: 1px solid var(--cable-cv, #6cf);
    border-radius: 2px;
    padding: 1px 2px;
    font-family: ui-monospace, monospace;
    pointer-events: none;
  }
  .rl-tile.dock-full .ms-cell-sel,
  .rl-tile.dock-full .ms-cell-act {
    max-width: none;
    align-items: flex-start;
    gap: 4px;
  }

  /* TYPED-ENTRY cell. Sized like a knob COLUMN rather than like a selector:
     the field is a short token (a note name, a filename stem), not a roster,
     so it has not earned a roster's width. The floor is what a 4-character
     monospace value plus the focus ring needs; the ceiling keeps a long
     placeholder from stretching a band. */
  .ms-cell-entry {
    justify-content: center;
    min-width: 52px;
    /* A note name is at most four glyphs ('g#-1'); a filename stem is longer
       but ellipsises rather than earning a roster's width. Measured: at 96 px
       four of these cost 384 px of a band, at 72 px they cost 288. */
    max-width: 72px;
  }
  .rl-tile.dock-full .ms-cell-entry {
    align-items: center;
    gap: 3px;
  }

  /* The cell's own caption under a dock-tier selector/import (the DECLARED
     ControlFamily label — "Preset / voice selector", never the humanized id). */
  .cell-cap {
    font-size: 0.55rem;
    letter-spacing: 0.04em;
    color: var(--text-dim, #9aa3ad);
    max-width: 220px;
  }
  .cell-cap.err { color: #ff6b6b; }

  /* File-import cell: a real <input type="file"> inside a styled label, the
     same affordance the module already carried (so the picker, the accept
     filter and drag-drop all behave identically). */
  .file-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    background: var(--surface-2, #20262f);
    color: var(--text, #eef1f5);
    border: 1px solid var(--border-strong, #333b48);
    border-radius: 6px;
    padding: 6px 10px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.06em;
    cursor: pointer;
    white-space: nowrap;
  }
  .file-btn:hover { border-color: var(--domain, var(--accent)); }
  .file-btn input[type='file'] { display: none; }
  .rl-tile:not(.dock-full) .file-btn { padding: 2px 4px; font-size: 10px; }

  /* DUAL glyph (param-wave + live trace, owner spec): the two screens split
     the glyph cell — the dock hero's 4-knob-column cap or the plate strip —
     side by side on the dock page-grid gap; each pane is fluid and floors at
     the 40px scope minimum (both always WHOLE — the no-clip rule). A lane row
     renders the morph pane alone, so it just fills the cell. */
  .dual-glyph {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-width: 0;
  }
  .dual-pane {
    flex: 1 1 0;
    min-width: 40px;
  }

  /* Dock faceplate SECTION BANDS (view='dock-full'): the glyph hero, then one
     labeled band per curated page. Bands stack; controls wrap inside a band.
     The hero glyph does NOT span the faceplate: it is capped to the first
     four knob columns (--dock-hero-glyph-w, module-shell-model.ts) and
     left-aligned on the .dock-pages 10px grid edge — blank space to its
     right (the gallery-mock proportion). */
  .dock-hero {
    flex: 0 0 auto;
    justify-content: flex-start;
    padding: 4px 10px 0;
  }
  .dock-hero .tile-glyph {
    flex: 0 0 auto;
    width: min(var(--dock-hero-glyph-w, 214px), 100%);
    min-width: 0;
  }

  /* #1726 — the EXTENSION'S FULL-VIEW BODY. Unlike the hero glyph this is NOT
     capped to four knob columns: the whole point is that the module brought a
     surface rather than a thumbnail, so it gets the faceplate's full width on
     the same 10px grid edge as the bands under it. Height is the component's
     own business (a video surface sizes to its aspect); the shell only reserves
     the row and forbids it pushing the faceplate sideways. */
  .dock-ext-body {
    flex: 0 0 auto;
    width: 100%;
    min-width: 0;
    padding: 4px 10px 0;
    box-sizing: border-box;
    overflow-x: auto;
  }

  /* PF-20 — THE PAGE HEADER (mock `.page-title` + `.page-hint`). A faceplate
     that opens with a category word and one sentence reads as an instrument;
     one that opens with a knob reads as a settings dialog. */
  .face-head {
    padding: 10px 10px 0;
  }
  .face-title {
    margin: 0;
    font-size: 0.95rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: var(--text, #eef1f5);
  }
  .face-hint {
    margin: 3px 0 0;
    font-size: 0.66rem;
    line-height: 1.45;
    letter-spacing: 0.02em;
    color: var(--text-dim, #9aa3ad);
    max-width: 62ch;
  }

  /* PF-20 — THE HERO RAIL: the glyph, then the promoted control + audition,
     then the readout strip. It WRAPS rather than compressing — a half-width
     split pane must drop the hero dial below the picture instead of squeezing
     a 64px dial. */
  .dock-hero.has-hero {
    /* ⚠ A COLUMN, NOT A WRAPPING ROW — and the RENDER is unchanged by this.
     *
     * `.hero-rail` below is `width: 100%`, so in a wrapping ROW it can never
     * share a line with the glyph: it always wrapped onto its own. The picture
     * has therefore always sat ABOVE the rail, which is what the comment above
     * asks for. But a wrapping row's MAX-CONTENT is the sum of its items, and
     * `.faceplate-body` is `width: max-content` — so the plate reserved
     * `glyph + gap + rail` of width for a side-by-side arrangement it never
     * drew, and then painted the difference as blank plate.
     *
     * MEASURED on the six faces this hit (owner ruling 2026-08-17, *"we do not
     * want useless gray horizontal space on cards, ever"*): destroy reserved
     * 670 px for 409 px of ink, wavetableVco 436 for 250, vca 348 for 247 —
     * every one of them a face with BOTH a hero glyph and a readout strip,
     * which is exactly the pair that made the sum large. As a column the
     * intrinsic width is the MAX of the two instead of their sum, which is what
     * the layout was already drawing.
     *
     * `align-items` flips axis with the direction, so it is restated: in a row
     * `flex-end` was the vertical baseline of a line box; in a column it would
     * right-align the picture. */
    flex-direction: column;
    align-items: flex-start;
    gap: 14px;
    padding-bottom: 6px;
  }
  /* With a promoted picture the rail is the full width of the editor, not a
     capped glyph band, so the row must not centre-shrink around it. */
  .dock-hero.has-hero-cell {
    align-items: stretch;
  }
  /* The rail is a COLUMN: the STAGE (picture | control · audition), then the
     readout strip beneath it (owner 2026-08-02 — see the markup note). The
     strip therefore spans the whole faceplate instead of queueing behind the
     graph for the leftover width. */
  .hero-rail {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    min-width: 0;
    width: 100%;
  }
  /* The stage is PICTURE | (control · audition). The picture takes the room it
     needs and the side column is intrinsically sized, which is what keeps a
     420px graph legible in a half-width split pane instead of both halves
     squeezing. */
  .hero-stage {
    display: flex;
    align-items: stretch;
    gap: 16px;
    flex-wrap: wrap;
    min-width: 0;
    width: 100%;
  }
  .hero-vis {
    flex: 1 1 380px;
    min-width: 0;
  }
  /* A promoted PANEL keeps its own design floor (`--panel-min-w`) but must not
     inherit the lane's 46px knob-column cap — `.dock-hero` IS a `.tile-body`,
     whose `.kcol` rule caps width. */
  .hero-vis :global(.kcol) {
    max-width: none;
    width: 100%;
  }
  .hero-side {
    display: flex;
    align-items: flex-end;
    gap: 16px;
    flex-wrap: wrap;
    min-width: 0;
  }
  /* The hero cell keeps its own natural width — the lane's 46px `--kcol-max`
     is scoped to `.tile-body .kcol` and `.dock-hero` IS a `.tile-body`, so
     without this the xl dial would be capped to a lane column. */
  .hero-ctl :global(.kcol) {
    max-width: none;
  }
  /* ⚠ THE HERO DIAL'S VALUE IS TYPESET AS A HERO VALUE. The dial is `xl`
     (64px), and the readout under it inherited the 9px `.readout` rule every
     46px lane dial uses — a big dial with a lane-sized caption, which is not
     "a big dial with a big readout" however the comment beside it read. The
     label stays small: it is a name, and the NUMBER is the thing being read. */
  .hero-ctl :global(.readout) {
    font-size: 17px;
    line-height: 1.05;
    letter-spacing: 0.01em;
  }
  .hero-ctl :global(.label) {
    font-size: 10px;
  }
  .dock-pages {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 4px 10px 10px;
    min-width: 0;
  }

  /* ── THE FACE-WIDE CONSOLE RULER (#1825) ──────────────────────────────────
   *
   * The page becomes ONE grid of `max-content` columns and every console band
   * SUBGRIDS onto it, so column N is channel N at the same x in the EQ rows,
   * the compressor rows, the sends and the faders — instead of three pitches
   * (51.72 / 62.00 / 50.00 px, measured; see console-grid.ts) drifting 90 px
   * apart by channel 8.
   *
   * ⚠ `column-gap` MUST MATCH the band's own (10px). A subgrid inherits the
   * parent's tracks but declares its own gutters, so two different numbers
   * would re-introduce the drift this rule exists to remove — with the tracks
   * still perfectly aligned, which is the version that looks fixed and is not.
   *
   * ⚠ THE DEFAULT FOR A CHILD IS `1 / -1`, not `auto`. `.dock-pages` also holds
   * PACKED rows (`.dock-row`) and any non-console band; each must span the whole
   * ruler or it would silently squeeze into track 1. Only a CELL occupies one
   * column, three subgrid levels down.
   *
   * No `width` here on purpose: the tracks are `max-content` and
   * `justify-content: start`, so a stretched container leaves trailing space
   * exactly as the flex column did, and the shell's own `max-content` sizing
   * still reads the real content width through the grid. */
  .dock-pages.face-console {
    display: grid;
    grid-template-columns: repeat(var(--face-console-cols), max-content);
    justify-content: start;
    align-content: start;
    row-gap: 10px;
    column-gap: 10px;
  }
  .dock-pages.face-console > :global(*) {
    grid-column: 1 / -1;
  }
  /* A band ON the ruler no longer sizes itself — the tracks it spans do. Its
     own `width: max-content` (the band-level negative-space fix) would fight
     them, so it is released here and only here. */
  .dock-page.console-band.on-face-ruler {
    grid-template-columns: subgrid;
    width: auto;
  }
  .dock-page {
    border-top: 1px solid var(--border, #2c3037);
    padding-top: 6px;
  }
  /* PF-21 — TWO OR MORE SECTIONS ON ONE ROW (the owner's "make better use of
     horizontal space" direction). Only a PACKED row gets this element at all,
     so a faceplate the rule leaves alone has the DOM it always had.

     `flex-wrap: wrap` is load-bearing, not defensive. The row plan's ceiling is
     a CONTROL COUNT, not a width — so the browser is what decides whether the
     sections physically fit, and a pane too narrow for them degrades into the
     stacked column this faceplate has today instead of overflowing. That keeps
     the whole change safe at any pane width without a px constant anywhere in
     the model (see dock-row-plan.ts).

     `align-items: flex-start` rather than `stretch`: a 1-knob section beside a
     6-knob one must not grow a 90px empty box under its label. */
  .dock-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 10px 18px;
  }
  .dock-row > .dock-page {
    flex: 0 1 auto;
    min-width: 0;
  }
  /* THE SECTION DIVIDER. Each section already carries its own top rule over its
     OWN width, which is what reads as "two groups" rather than one long row;
     the hairline between them is what stops the second section's knobs looking
     like a continuation of the first's. It rides the section AFTER the break so
     a row of one never paints one. */
  .dock-row > .dock-page + .dock-page {
    border-left: 1px solid var(--border, #2c3037);
    padding-left: 18px;
  }
  /* PF-16 — an INACTIVE tab's band. Explicit rather than relying on the UA's
     `[hidden] { display: none }`, because `.dock-pages` is a flex container
     and any `display:` on the child would beat it. Still MOUNTED (see the
     markup note) — hidden, not gone. */
  .dock-page[hidden] {
    display: none;
  }
  .page-label {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
    margin: 0 0 6px;
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-dim, #9aa3ad);
  }
  /* PF-20 — the band DESCRIPTION beside its label. Quieter and NOT uppercased:
     the label is a name, the hint is a sentence, and typesetting them alike
     would make the header read as one long shouted string. */
  .page-hint {
    font-size: 0.6rem;
    font-weight: 500;
    letter-spacing: 0.02em;
    text-transform: none;
    color: var(--text-dim, #9aa3ad);
    opacity: 0.75;
  }
  /* …and the same hint with NO label to sit beside it — a TABBED face, where
     the rail carries the name. It becomes its own block line and takes over the
     `.page-label` bottom margin, so the band's controls sit exactly where they
     do with a header above them. */
  .page-hint-solo {
    display: block;
    margin: 0 0 6px;
    max-width: 62ch;
    line-height: 1.45;
  }
  .page-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px 10px;
  }

  /* ── THE CONSOLE GRID (owner review of #1738) ──────────────────────────────
   *
   * A band whose clusters all hold the same number of cells is a TABLE. It
   * becomes ONE grid whose columns are `max-content` over the WHOLE band, and
   * each cluster is a SUBGRID of it — so a 22 px fader cell and a 41.7 px knob
   * cell land on the same centre instead of packing independently.
   *
   * ⚠ `max-content` COLUMNS, NOT A FIXED RULER. A fixed `--kcol-w` track would
   * align the columns and then CLIP any cell wider than it (a selector, an XY
   * pad, a panel), which is the no-clip rule `laneBodyPlan` exists to protect
   * in the lane. Sizing the track to the widest cell IN THE BAND keeps the
   * alignment exact AND cannot clip, at the cost of nothing: a band of narrow
   * cells gets narrow columns.
   *
   * ⚠ `width: max-content` on the band is the negative-space half. Before this
   * the band STRETCHED to the shell's max-content (783.1 px on mixmstrs) while
   * its cells occupied ~414 px; the surplus was blank. Now the band is its
   * content and the shell shrinks to the widest band.
   *
   * Two levels of `subgrid` (band → cluster → its `.page-controls`) — verified
   * supported and pixel-exact in this repo's Playwright chromium before it was
   * relied on. */
  /* ⚠ `display: grid` FROM A CLASS BEATS THE UA'S `[hidden] { display: none }`,
   * and that is not a theoretical hazard — it was measured. A TABBED face hides
   * its inactive bands with the `hidden` attribute (PF-16: hidden, never
   * unmounted, so faces-parity can still count their cells). Without this
   * clause, pentemelodica's `mix` band — a console grid, and its THIRD page —
   * kept painting 240 px wide underneath the active `filter` tab, while every
   * other hidden band measured 0. A rail whose hide does not hide is the exact
   * inverse of the blank-faceplate failure `dock-tabs-model` exists to prevent.
   * Restated here at higher specificity rather than relying on the UA sheet. */
  .dock-page.console-band[hidden] {
    display: none;
  }
  .dock-page.console-band {
    display: grid;
    grid-template-columns: repeat(var(--console-cols), max-content);
    justify-content: start;
    align-content: start;
    gap: 8px 10px;
    width: max-content;
    max-width: 100%;
  }
  /* Band-level children (the label, the un-clustered row, each cluster) span
     the whole ruler; only CELLS occupy single columns. */
  .dock-page.console-band > :global(*) {
    grid-column: 1 / -1;
  }
  .console-band :global(.page-cluster) {
    display: grid;
    grid-template-columns: subgrid;
  }
  .console-band :global(.page-cluster) > :global(*) {
    grid-column: 1 / -1;
  }
  .console-band :global(.page-controls) {
    display: grid;
    grid-template-columns: subgrid;
    gap: 8px 10px;
  }
  .console-band :global(.page-controls) > :global(*) {
    grid-column: auto;
    justify-self: center;
  }

  /* ── CLUSTERS SIDE BY SIDE (`clusterFlow: 'row'`) ──────────────────────────
   *
   * Two cluster groups that are PEERS, laid across instead of down. `wrap` is
   * the physics escape hatch the row plan relies on everywhere else: a pane too
   * narrow to hold both degrades to the stacked layout it had before rather
   * than overflowing the faceplate, so no width budget is written here.
   *
   * ⚠ `align-items: flex-start`. The two groups are not the same height — a
   * return strip's fader track is taller than the knobs beside it — and
   * stretching them would centre one group's caption against the other's
   * controls. `width: max-content` keeps the band its content, the same
   * negative-space rule `.console-band` states above; the `[hidden]` clause is
   * restated for the same UA-specificity reason it is there. */
  .dock-page.cluster-row[hidden] {
    display: none;
  }
  .dock-page.cluster-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px 18px;
    width: max-content;
    max-width: 100%;
  }
  /* The band header and any un-clustered row still own a full line. */
  .dock-page.cluster-row > :global(.page-label),
  .dock-page.cluster-row > :global(.page-hint-solo),
  .dock-page.cluster-row > :global(.page-controls) {
    flex: 1 0 100%;
  }
  /* The stacked layout's 6px inter-cluster gutter is the flex `gap` here, so
     the margin rule below must not also apply. */
  .dock-page.cluster-row :global(.page-cluster) {
    margin-top: 0;
  }

  /* CLUSTER inside a band (ModuleFacePage.clusters): a quieter, SMALLER
     caption than .page-label and NO top rule — the point of a cluster is that
     it costs a caption (~14px) rather than a whole band (~81px: rule + header +
     row + the .dock-pages gap). Two clusters in one band read as "the same
     idea, twice"; two bands read as "two different ideas". */
  .page-cluster + .page-cluster,
  .page-controls + .page-cluster {
    margin-top: 6px;
  }
  .cluster-label {
    margin: 0 0 3px;
    font-size: 0.55rem;
    font-weight: 700;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--text-dim, #9aa3ad);
    opacity: 0.8;
  }

  /* A TOGGLE cell in the LANE. The shared `.switch` is 52px wide but a lane
     knob column is capped at 46px (--kcol-max), so it scales to the column
     instead of clipping — the no-clip rule laneBodyPlan exists to guarantee.
     Every faced module ranks its switches dock-only today (kickdrum `hard` is
     rank 19, snaredrum's 22), so this paints nothing yet; it keeps the
     guarantee true the day a face promotes one into the lane. */
  .rl-tile:not(.dock-full) [data-cell-control='toggle'] :global(.switch) {
    width: 40px;
    height: 20px;
    padding: 2px;
  }
  .rl-tile:not(.dock-full) [data-cell-control='toggle'] :global(.thumb) {
    width: 14px;
    height: 14px;
  }
  .rl-tile:not(.dock-full) [data-cell-control='toggle'] :global(.switch.on .thumb) {
    margin-left: 20px;
  }
</style>
