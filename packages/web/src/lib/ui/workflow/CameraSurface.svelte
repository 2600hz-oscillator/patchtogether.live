<script lang="ts">
  // CameraSurface — the WORKFLOW topbar 📷 slot: the camera manager.
  //
  // Lists every MAPPED camera — a FULL cameraInput module in the graph
  // carrying the `hiddenCard` node-data flag, so it renders NO canvas card
  // anywhere (Canvas's flowNodes derivation skips it; the flag is synced
  // node data, so collaborators also see no card). Per row:
  //
  //   * LABEL — device label when locally resolvable, else "camera N".
  //     Click = a VIRTUAL-PORT cable drag of the camera's video output
  //     (connectDragState.beginVirtualPickup — the P3 primitive): the
  //     resolve() returns the EXISTING module's `out` port, so an
  //     abandoned drag never touches the graph and a commit rides the
  //     same validated carry paths as every cable.
  //   * hover — a live preview to the RIGHT of the menu: the camera's
  //     ALWAYS-MOUNTED card host (see below) is simply positioned
  //     on-screen. Zero extra preview plumbing — it IS the module's
  //     existing preview path (the card's own <video>).
  //   * SOURCE — pins that same host open + interactive so the user can
  //     work the card's OWN device dropdown / permission flow. Source
  //     assignment and its persistence (node.data.deviceId) are 100% the
  //     card's code (AudioIoSurface's reuse-over-duplication precedent).
  //   * ✕ — unmap: deletes the module + its edges via the standard
  //     remove path (these are NOT pinned). Confirm-free; the hover state
  //     makes the ✕ unambiguous (dedicated hit target + danger hover).
  //
  //   ＋ row — maps a new camera (cap-guarded: cameraInput.maxInstances,
  //   shared with canvas CAMERA cards) and immediately opens its source
  //   picker (the new camera's card host, pinned interactive).
  //
  // ALWAYS-ON lifecycle: each mapped camera's REAL faceplate is hosted in a
  // single-node SvelteFlow (the AudioIoSurface / DockZoneContainer pattern)
  // that stays MOUNTED while the workflow shell is up. Hidden hosts park
  // OFF-SCREEN (fixed, left:-9999px) rather than display:none/
  // visibility:hidden: an off-screen video element is the same scenario as a
  // canvas tile scrolled out of view — decode + rVFC keep running (the
  // module's audio keep-alive holds the decode rate), where a non-rendered one
  // could freeze the engine's texture.
  //
  // ⚠ THIS HOST DOES NOT OWN THE CAMERA, AND THE NOTE THAT SAID IT DID WAS
  // LEFT BEHIND BY ITS OWN FIX. It read "the card owns getUserMedia + the live
  // <video> element", which was true until the capture moved OUT of the card
  // and onto GRAPH lifetime: `$lib/ui/media/node-camera-source-registry` owns
  // `getUserMedia`, the device roster, the saved-device rebind, the permission
  // state machine and the engine attach, driven from `Canvas`'s own graph
  // effect over `snapshot.nodes`. A mapped camera therefore streams whether or
  // not this menu is open and whether or not anything is mounted here.
  //
  // What this host is really for is the PICTURE and the SOURCE PICKER — the
  // surface the owner calls the "top camera area". That is worth stating
  // exactly, because the stale note made a rendering bug look like it could
  // stop a camera, which is the fastest way to make someone afraid to fix it.

  import { SvelteFlow } from '@xyflow/svelte';
  import type { ModuleNode } from '$lib/graph/types';
  import { laneRenderKind, emittedTypeFor, isLaneNative } from '$lib/ui/workflow/legacy-fallback';
  import { connectDragState } from '$lib/ui/connect-drag-state.svelte';
  import {
    addWorkflowCamera,
    unmapWorkflowCamera,
    cameraRowLabel,
    isCameraSlotNode,
    readCameraDeviceId,
    WORKFLOW_CAMERA_OUT_PORT,
    type DeviceLabelLike,
  } from './workflow-cameras';
  import { rigBindings } from '$lib/graph/device-slot-bindings';

  interface Props {
    /** The mapped (hiddenCard) camera nodes, snapshot-derived by Canvas. */
    cameras: ModuleNode[];
    /** True when one more camera would exceed cameraInput.maxInstances. */
    atCap: boolean;
    /** The same glob-driven nodeTypes map the main canvas uses. */
    nodeTypes: Record<string, unknown>;
    /** Whether the dropdown is visible (hosts stay mounted either way). */
    open: boolean;
    /** Close the dropdown (row-select hand-off). */
    onRequestClose: () => void;
    /** Canvas's ensureEngine — ＋ boots the engine on the same gesture so
     *  the reconciler can materialize the new camera's engine node. */
    onEnsureEngine?: (() => Promise<unknown>) | null;
  }
  let { cameras, atCap, nodeTypes, open, onRequestClose, onEnsureEngine = null }: Props = $props();

  let camError = $state<string | null>(null);
  /** Row whose card host is PINNED open + interactive (the source picker). */
  let expandedId = $state<string | null>(null);
  /** Row currently hovered (transient preview; wins over expanded). */
  let hoveredId = $state<string | null>(null);
  let panelEl = $state<HTMLDivElement | null>(null);
  /** Screen position of the on-screen host (right of the menu). */
  let hostPos = $state<{ left: number; top: number } | null>(null);

  /** Which camera's host is on-screen right now. */
  let shownId = $derived(open ? (hoveredId ?? expandedId) : null);

  // ⚠ REACTIVE BRIDGE TO THE PER-MACHINE RIG STORE. A reserved slot's camera
  // binding now lives in `rigBindings()`, which `readCameraDeviceId` reads for a
  // slot — but the store is not a Svelte rune, so a `$derived` over it would
  // never recompute when a pick/unbind mutates it (the row would show the stale
  // assigned state). Bumping this counter on every store change is the reactive
  // dependency the row's `data-assigned` and the host-mount filter take.
  let rigVersion = $state(0);
  $effect(() =>
    rigBindings().subscribe(() => {
      rigVersion += 1;
    }),
  );

  /**
   * Which cameras actually get a mounted card host.
   *
   * ⚠ NOT SIMPLY `cameras`, AND THE DIFFERENCE IS NOT COSMETIC. Every host is
   * a full `SvelteFlow` instance mounted in the document for the lifetime of
   * the shell. That was a fine price when the list was 0..N cameras the user
   * had explicitly added; it is not once the device-slot layer bakes FOUR
   * reserved camera slots into every rack (graph/device-slots.ts), because
   * four permanently-mounted flow instances are then present in every rack
   * whether or not a camera exists — and they are not inert: they put extra
   * `.svelte-flow__pane` / `.svelte-flow__node` subtrees on the page, which any
   * unscoped query over the canvas will find. That regressed three lane specs
   * (drop-target and stack geometry) before this predicate existed.
   *
   * The host exists to keep a LIVE stream alive across a menu close, so the ONLY
   * camera that safely goes without one is a RESERVED SLOT THAT IS UNBOUND —
   * the new thing, and the only thing this withholds a host from. A slot gets
   * one as soon as it is bound (`data.deviceId`: there is a session to protect)
   * or while its row is the one being worked (`shownId`: the source picker needs
   * a real card to drive).
   *
   * ⚠ DYNAMIC `wfcam-*` CAMERAS ARE HOSTED UNCONDITIONALLY, EXACTLY AS BEFORE,
   * and the first version of this predicate got that wrong. It keyed on
   * `deviceId` alone, which reads as "is it bound" but is not: a camera that
   * auto-acquired the browser's DEFAULT device never writes a deviceId, so a
   * freshly-＋-added camera was hosted only while its picker was open and lost
   * its card — and its stream — the moment the menu closed. That is the
   * regression this layer exists to prevent, introduced by the fix for it.
   * `workflow-camera.spec.ts` caught it: the REAL CHAIN leg patches a mapped
   * camera into CHROMA and asserts the downstream renders live frames.
   *
   * The honest predicate is about SESSION, not binding, and for a dynamic camera
   * "might hold a session" is always true — it exists because a user asked for
   * it. Reserved slots are the only population where absence of a session is
   * knowable up front, because an unbound one has never acquired anything.
   */
  let hostedCameras = $derived.by(() => {
    void rigVersion; // recompute when a slot's store binding changes
    return cameras.filter(
      (c) => !isCameraSlotNode(c) || readCameraDeviceId(c) !== null || c.id === shownId,
    );
  });

  /** Bound-or-not per camera id, store-reactive (see `rigVersion`). */
  let assignedById = $derived.by(() => {
    void rigVersion;
    const m = new Map<string, boolean>();
    for (const c of cameras) m.set(c.id, readCameraDeviceId(c) !== null);
    return m;
  });

  // Drop stale expand/hover state when its camera is unmapped (any path —
  // our ✕, a collaborator's, Clear).
  $effect(() => {
    const ids = new Set(cameras.map((c) => c.id));
    if (expandedId && !ids.has(expandedId)) expandedId = null;
    if (hoveredId && !ids.has(hoveredId)) hoveredId = null;
  });

  // Position the shown host to the RIGHT of the menu, level with its row
  // (AssetsPickerSurface thumbnail geometry — fixed coords escape the
  // menu's overflow clip). Falls back to the panel top for a just-added
  // camera whose row hasn't painted yet.
  $effect(() => {
    const id = shownId;
    if (!id || !panelEl) return;
    void cameras.length; // reposition when rows shift
    const menuRect = panelEl.getBoundingClientRect();
    const rowEl = panelEl.querySelector(`[data-node-id="${CSS.escape(id)}"]`);
    const rowTop = rowEl ? rowEl.getBoundingClientRect().top : menuRect.top;
    const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    hostPos = {
      // Right of the menu, clamped on-screen (the host is 300px wide).
      left: Math.max(8, Math.min(menuRect.right + 8, viewportW - 310)),
      top: Math.max(8, Math.min(rowTop, viewportH - 440)),
    };
  });

  // ---- local device labels (display only — assignment is the card's) ----
  // deviceIds/labels are browser-instance-local and only readable after a
  // permission grant; unresolvable rows fall back to "camera N".
  let devices = $state<DeviceLabelLike[]>([]);
  async function refreshDeviceLabels(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      devices = all
        .filter((d) => d.kind === 'videoinput')
        .map((d) => ({ deviceId: d.deviceId, label: d.label }));
    } catch {
      /* enumeration is best-effort — labels just stay generic */
    }
  }
  $effect(() => {
    if (!open) return;
    // Re-enumerate on open AND whenever the mapped set / an assignment
    // changes (a pick in the hosted card grants permission, which is what
    // makes real labels readable) — so rows flip "camera N" → the device
    // label without needing a menu re-open.
    void cameras;
    void refreshDeviceLabels();
  });
  $effect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
    const onChange = (): void => void refreshDeviceLabels();
    navigator.mediaDevices.addEventListener('devicechange', onChange);
    return () => navigator.mediaDevices.removeEventListener('devicechange', onChange);
  });

  // ---- ＋ map a new camera → open its source picker ----
  function onAdd(): void {
    camError = null;
    // Boot the engine on this gesture (fire-and-forget) so the reconciler
    // can materialize the camera's engine-side node.
    void onEnsureEngine?.().catch(() => {});
    const id = addWorkflowCamera({ onError: (m) => (camError = m) });
    if (id) expandedId = id; // the hosted card IS the source picker
  }

  // ---- row select → virtual-port drag of the EXISTING module's output ----
  function onRowSelect(cam: ModuleNode, ev: MouseEvent): void {
    camError = null;
    // Snapshot the id NOW — resolve() outlives this render pass (P3's
    // destroyed-component sentinel lesson; plain string, CRDT-safe).
    const nodeId = cam.id;
    connectDragState.beginVirtualPickup({
      anchor: { x: ev.clientX, y: ev.clientY },
      cableType: 'video',
      // No creation at commit time — the camera module already exists.
      resolve: () => Promise.resolve({ nodeId, portId: WORKFLOW_CAMERA_OUT_PORT }),
    });
    // Seed the ghost endpoint so the cable is visible pre-pointermove.
    connectDragState.updatePickupCursor(ev.clientX, ev.clientY);
    onRequestClose();
  }

  // ---- ✕ unmap (menu stays open; rows re-derive from the snapshot) ----
  function onRowUnmap(cam: ModuleNode, ev: MouseEvent): void {
    ev.stopPropagation();
    camError = null;
    unmapWorkflowCamera(cam.id);
  }

  function toggleSource(cam: ModuleNode, ev: MouseEvent): void {
    ev.stopPropagation();
    camError = null;
    expandedId = expandedId === cam.id ? null : cam.id;
  }

  /** Single-node host row — the AudioIoSurface / DockZoneContainer mounting
   *  pattern, rendering the module's real faceplate.
   *
   *  ⚠ THE EMITTED TYPE GOES THROUGH `emittedTypeFor`, NOT `node.type`, AND
   *  THAT IS THE WHOLE FIX. `nodeTypes` is no longer a per-module map: it holds
   *  `dockStub` and `moduleShell`, and every module resolves to the faceplate
   *  with its real type carried inside `data.node.type` for `ModuleShell` to
   *  read. This host kept emitting the RAW type, so `nodeTypes['cameraInput']`
   *  came back undefined and the always-mounted host painted nothing — the
   *  topbar's live preview and source picker were simply blank.
   *
   *  ⚠ IT IS ROUTED THROUGH THE SHARED HELPERS RATHER THAN HARD-CODING
   *  `'moduleShell'`, because this host is exactly the caller
   *  `legacy-fallback.ts` warns about: *"there is a host that is not a
   *  `DockCardHost` at all, which is why the 'fourth host' warning did not
   *  catch it."* A literal here would be a fourth private copy of the lane
   *  switch, and the next change to that switch would miss this file for the
   *  second time. */
  function hostNodesFor(node: ModuleNode) {
    const kind = laneRenderKind({
      userDocked: false,
      type: node.type,
      laneNative: isLaneNative(node.type),
    });
    return [
      {
        id: node.id,
        type: emittedTypeFor(kind, node.type),
        position: { x: 0, y: 0 },
        draggable: false,
        data: { node },
      },
    ];
  }
</script>

<div
  class="cam-panel"
  class:open
  data-testid="workflow-cameras-panel"
  data-open={open ? 'true' : 'false'}
  aria-hidden={!open}
  bind:this={panelEl}
>
  {#if camError}
    <div class="error" data-testid="workflow-cameras-error">{camError}</div>
  {/if}

  <button
    class="add-row"
    data-testid="workflow-cameras-add"
    disabled={atCap}
    onclick={onAdd}
    title={atCap
      ? 'Camera limit reached (shared with canvas CAMERA cards)'
      : 'Map another camera — pick its source, then patch its output from this menu'}
  >＋ add camera</button>

  {#if cameras.length === 0}
    <!-- Reachable only where the reserved camera slots are absent — `?seed=none`
         and any rack that predates the device-slot ensure. A slotted rack is
         never empty: its four unbound `cam1..cam4` rows ARE the empty state,
         and they say more than this line did. -->
    <div class="empty" data-testid="workflow-cameras-empty">
      no cameras mapped — ＋ adds one
    </div>
  {/if}

  <!-- `data-camera-kind` — two populations share this list and behave
       differently: a SLOT is reserved, always present, and its ✕ UNBINDS; a
       DYNAMIC camera is user-added and its ✕ DELETES. The distinction was only
       inferable by parsing the id shape, which is not something a consumer
       should have to do. -->
  {#each cameras as cam (cam.id)}
    <div
      class="cam-row"
      class:expanded={expandedId === cam.id}
      data-testid="workflow-camera-row"
      data-node-id={cam.id}
      data-assigned={assignedById.get(cam.id) ? 'true' : 'false'}
      data-camera-kind={isCameraSlotNode(cam) ? 'slot' : 'dynamic'}
      role="menuitem"
      tabindex="0"
      onmouseenter={() => (hoveredId = cam.id)}
      onmouseleave={() => (hoveredId = null)}
      onclick={(e) => onRowSelect(cam, e)}
      onkeydown={(e) => {
        if (e.key === 'Enter') onRowSelect(cam, e as unknown as MouseEvent);
      }}
      title={`${cameraRowLabel(cam, devices)} — click to drag its video output out`}
    >
      <span class="jack" aria-hidden="true"></span>
      <span class="cam-label" data-testid="workflow-camera-label">
        {cameraRowLabel(cam, devices)}
      </span>
      <button
        class="source"
        data-testid="workflow-camera-source"
        aria-expanded={expandedId === cam.id}
        onclick={(e) => toggleSource(cam, e)}
        title="Pick / change this camera's source device"
      >source</button>
      <button
        class="unmap"
        data-testid="workflow-camera-unmap"
        aria-label={`${isCameraSlotNode(cam) ? 'unbind' : 'unmap'} ${cameraRowLabel(cam, devices)}`}
        title={isCameraSlotNode(cam)
          ? 'Unbind — releases the device; the slot stays'
          : 'Unmap — removes this camera and its cables'}
        onclick={(e) => onRowUnmap(cam, e)}
      >✕</button>
    </div>
  {/each}
</div>

<!-- The ALWAYS-MOUNTED card-host farm. One host per LIVE camera; the
     shown one sits right of the menu, the rest park off-screen (still
     rendered — see the header comment). data-wf-camera-host exempts
     clicks inside from the topbar's outside-pointerdown close.

     ⚠ "LIVE", NOT "LISTED" — see `hostedCameras`. An UNBOUND reserved slot
     gets no host, because it has no stream to keep alive and a host is very
     far from free: each one is a whole SvelteFlow instance in the document. -->
{#each hostedCameras as cam (cam.id)}
  {@const pos = shownId === cam.id ? hostPos : null}
  <div
    class="cam-host"
    class:interactive={pos !== null && expandedId === cam.id}
    data-wf-camera-host
    data-testid="workflow-camera-host"
    data-node-id={cam.id}
    data-shown={pos !== null ? 'true' : 'false'}
    style={pos !== null ? `left:${pos.left}px; top:${pos.top}px;` : 'left:-9999px; top:0;'}
    aria-hidden={pos === null}
  >
    {#key cam.id}
      <SvelteFlow
        nodes={hostNodesFor(cam)}
        edges={[]}
        nodeTypes={nodeTypes as never}
        colorMode="dark"
        fitView
        fitViewOptions={{ padding: 0.04, maxZoom: 1 }}
        minZoom={0.05}
        maxZoom={4}
        panOnDrag={false}
        panOnScroll={false}
        zoomOnScroll={false}
        zoomOnPinch={false}
        zoomOnDoubleClick={false}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        preventScrolling={false}
      />
    {/key}
  </div>
{/each}

<style>
  .cam-panel {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 60;
    min-width: 230px;
    max-height: 70vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    background: #14171c;
    border: 1px solid #404652;
    border-radius: 4px;
    padding: 4px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
    visibility: hidden;
    pointer-events: none;
  }
  .cam-panel.open {
    visibility: visible;
    pointer-events: auto;
  }
  .error,
  .empty {
    color: var(--text-dim);
    font-size: 0.72rem;
    padding: 8px;
  }
  .error {
    color: var(--cable-gate, #f97316);
  }
  .add-row {
    display: flex;
    align-items: center;
    gap: 8px;
    background: transparent;
    color: var(--text);
    border: none;
    text-align: left;
    padding: 7px 10px;
    border-radius: 3px;
    cursor: pointer;
    font-family: inherit;
    font-size: 0.8rem;
  }
  .add-row:hover:not(:disabled) {
    background: #2a2f3a;
  }
  .add-row:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .cam-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 6px 4px 12px;
    border-radius: 3px;
    cursor: pointer;
    color: var(--text);
    font-family: ui-monospace, monospace;
    font-size: max(0.7rem, var(--text-floor));
  }
  .cam-row:hover,
  .cam-row.expanded {
    background: #2a2f3a;
  }
  .jack {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--cable-video, #f472b6);
    flex: 0 0 auto;
  }
  .cam-label {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .source {
    flex: 0 0 auto;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 3px;
    color: var(--text-dim);
    cursor: pointer;
    font-family: inherit;
    font-size: max(0.62rem, var(--text-floor));
    padding: 2px 6px;
  }
  .cam-row:hover .source,
  .cam-row.expanded .source {
    border-color: #404652;
    color: var(--text);
  }
  .source[aria-expanded='true'] {
    border-color: var(--cable-video, #f472b6);
  }
  /* The ✕ must read unambiguously on row hover: its own hit target with a
     danger-tinted hover, clearly separated from the row's click-to-patch. */
  .unmap {
    flex: 0 0 auto;
    width: 18px;
    height: 18px;
    background: transparent;
    border: none;
    border-radius: 3px;
    color: var(--text-dim);
    cursor: pointer;
    font-size: max(0.65rem, var(--text-floor));
  }
  .cam-row:hover .unmap {
    color: var(--text);
  }
  .unmap:hover {
    color: #fca5a5;
    background: #3a2026;
  }
  .cam-host {
    position: fixed;
    z-index: 61;
    width: 300px;
    height: 420px;
    background: #14171c;
    border: 1px solid #404652;
    border-radius: 4px;
    padding: 4px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
    /* Hover preview is look-don't-touch; SOURCE pins it interactive. */
    pointer-events: none;
  }
  .cam-host.interactive {
    pointer-events: auto;
  }
  .cam-host :global(.svelte-flow) {
    width: 100%;
    height: 100%;
    background: #0e1116;
  }
  .cam-host :global(.svelte-flow__pane) {
    cursor: default;
  }
</style>
