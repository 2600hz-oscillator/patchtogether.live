<script lang="ts">
  import { onDestroy } from 'svelte';
  import { goto } from '$app/navigation';
  import Canvas from '$lib/ui/Canvas.svelte';
  import AudioGate from '$lib/ui/AudioGate.svelte';
  import { createAudioGate } from '$lib/audio/audio-gate.svelte';
  import * as Y from 'yjs';
  import { hasRoomRack } from '$lib/multiplayer/room-rack';
  import { takeHandedRack } from '$lib/multiplayer/share';
  import { shareRecording } from '$lib/multiplayer/recording-presence';
  import { RECORDING_KEPT } from '$lib/graph/recording-lock';
  import type { ReplaceLock } from '$lib/ui/canvas/replace-rack';
  import ShareLinkBox from '$lib/ui/ShareLinkBox.svelte';
  import { ydoc, patch, bindRackspace, unbindRackspace } from '$lib/graph/store';
  import { attachProvider } from '$lib/multiplayer/provider';
  import { isFirstIn, keyFromHash, type Member, type Role } from '$lib/multiplayer/rtc-wire';
  import { attachLocalReplica, type LocalSaveState } from '$lib/multiplayer/local-replica';
  import { createCarlController, type CarlController } from '$lib/carl/controller';
  import { buildCatalogFromRegistry } from '$lib/carl/catalog';
  import {
    attemptSpawn as attemptCarlSpawn,
    clearSession as clearCarlSession,
    observeSession as observeCarlSession,
    publishLeaderCandidacy,
    withdrawLeaderCandidacy,
    observeLeader,
    type CarlSessionRecord,
    type CarlLeaderInfo,
  } from '$lib/carl/session-leader-elected';
  import { evictCarlPatch } from '$lib/carl/driver';
  import { createMikeController, type MikeController } from '$lib/mike/controller';
  import { buildCatalogFromRegistry as buildMikeCatalog } from '$lib/mike/catalog';
  import {
    attemptSpawn as attemptMikeSpawn,
    clearSession as clearMikeSession,
    observeSession as observeMikeSession,
    publishLeaderCandidacy as publishMikeCandidacy,
    withdrawLeaderCandidacy as withdrawMikeCandidacy,
    observeLeader as observeMikeLeader,
    type MikeSessionRecord,
    type MikeLeaderInfo,
  } from '$lib/mike/session-leader-elected';
  import { evictMikePatch } from '$lib/mike/driver';
  import {
    resolvePresenceUser,
    getOrCreateAnonTabId,
    distinctPresentUsers,
    type PresenceUser,
    type RemotePresence,
  } from '$lib/multiplayer/presence';
  import type { CollabProvider } from '$lib/multiplayer/provider';
  import {
    createSharedClock,
    type SharedClockHandle,
  } from '$lib/audio/shared-clock.svelte';
  import { setActiveSharedClock } from '$lib/audio/modules/lfo';
  // Persistence-hardening P1 + P2: the non-blocking restore/offline banner +
  // saving indicator, driven off the pure state helpers.
  import RackStatusBanner from '$lib/ui/RackStatusBanner.svelte';
  import {
    computeRackStatus,
    computeSaveStatus,
    shouldPromptUnsaved,
    DEFAULT_OFFLINE_AFTER_MS,
    type RackStatus,
  } from '$lib/ui/rack-status';
  import { testHooksEnabled } from '$lib/dev/test-hooks';

  // Audio gate — Bug 2 (B5): F5 / cold-loads land with no AudioContext
  // (autoplay policy) so we render an overlay that boots the engine and
  // resumes the ctx on first click. Hidden whenever the ctx is `running`.
  const audioGate = createAudioGate();

  let { data } = $props();

  // Rackspace isolation: bind the singleton patch/ydoc/undoManager to a
  // fresh Y.Doc for THIS rackspace BEFORE anything else in the page
  // touches the store. Without this, navigating /r/A → /r/B in the same
  // JS context re-attached the provider for B to the doc that still
  // held A's data, and A's nodes got uploaded into B's Hocuspocus room
  // (the "edits leak across all 4 rackspaces" report). Idempotent for
  // the same id; safe to call eagerly. The route also wraps the canvas
  // in `{#key data.rackspace.id}` so every Svelte subscription tears
  // down + reattaches when the bound rackspace changes — without that
  // the proxies seen by `$derived`/`$effect` blocks would dangle.
  // svelte-ignore state_referenced_locally -- init-only ON PURPOSE, and paired with the
  // onDestroy(unbindRackspace) below: one bind per page-component lifetime. It must run before
  // any child subscribes to the store, which a $derived/$effect cannot guarantee.
  bindRackspace(data.rackspace.id);


  // The link key is the URL fragment. Without it this tab cannot open any
  // handshake, so there is nothing to attach — the page says so instead.
  // svelte-ignore state_referenced_locally -- read once per mount; a different
  // link is a different page load.
  const linkKey = typeof window === 'undefined' ? null : keyFromHash(window.location.hash);
  /** Set when the rendezvous service turns the key away for this room. */
  let badLink = $state(false);

  // Presence identity: nobody has an account, so everyone is a per-tab guest
  // ("guest 1234" + a colour derived from the tab id).
  const anonId = getOrCreateAnonTabId();
  const presenceUser: PresenceUser | null = resolvePresenceUser({ userId: anonId, isAnon: true });

  // The provider links this tab to the other people in the room over WebRTC.
  // Seats are assigned by the rendezvous service in join order; `role` below
  // follows its roster.
  let provider: CollabProvider | null = $state(null);
  let role = $state<Role | null>(null);
  let queuePosition = $state<number | null>(null);
  let roster = $state<readonly Member[]>([]);
  let firstIn = $state(false);
  // Owner ruling 2026-12-26: "clear rack should ony be for the first person in,
  // if the first person leaves then that falls to the next person". And of the
  // other actions that replace everyone's rack: "yes load and import should
  // follow first person rule".
  // Off the rendezvous service nobody can say who is first now, so then it is
  // the same as not having joined.
  let seated = $state(false);
  const replaceLock = $derived<ReplaceLock | null>(
    role === null || !seated ? 'joining' : firstIn ? null : 'notFirst',
  );
  const collaboratorCount = $derived(roster.filter((m) => m.role === 'collaborator').length);
  const observerCount = $derived(roster.length - collaboratorCount);

  // ---- Persistence-hardening P1/P2: durability status signals ----
  // Fed to the pure helpers in $lib/ui/rack-status; the RackStatusBanner is a
  // non-blocking overlay driven off these.
  let providerSynced = $state(false); // provider.synced (latched true)
  let hasUnsyncedChanges = $state(false); // provider.hasUnsyncedChanges
  let offlineElapsed = $state(0); // ms; bumped to the threshold on timeout
  let graceElapsed = $state(false); // short grace so restoring never flashes

  // ---- When the rack is in (Canvas `roomRackLoaded`) ----
  // Canvas writes its default modules (pinned mixer, video-area trio, …) at
  // fixed ids. Before this tab holds the room's rack those writes go into an
  // empty copy and, sent on, replace the room's own versions about half the
  // time (rack-load-gate.ts). So Canvas waits for both: this browser's saved
  // copy of the room has loaded (whatever it found), and the provider holds
  // the rack. A creator alone holds it at its welcome, so a new room still
  // gets its defaults at once.
  let localCopyLoaded = $state(false);
  /** The top bar's "Saved in this browser" chip: this browser's own copy only,
   *  nothing to do with the other people in the room. */
  let localSave = $state<LocalSaveState | undefined>(undefined);
  let notice = $state<string | null>(null);
  let providerHoldsRack = $state(false); // latched, like `providerSynced`
  const roomRackLoaded = $derived(localCopyLoaded && providerHoldsRack);

  // ---- Is there a rack to show? ----
  // Until this tab has the room's rack, from its own saved copy or from someone
  // here, there is no canvas: a blank one looks like the rack, and anything put
  // on it (default modules, a loaded file, a key press) would go into the real
  // rack when it arrives. The page says what it is waiting for instead.
  let haveCopy = $state(false);
  let nobodyHasRack = $state(false);
  const rackHere = $derived(haveCopy || roomRackLoaded);
  const canEdit = $derived(role === 'collaborator' && rackHere);
  const waitingFor = $derived<'nobody' | 'sending' | 'offline' | 'connecting'>(
    role === null
      ? offlineElapsed > 0 ? 'offline' : 'connecting'
      : localCopyLoaded && nobodyHasRack ? 'nobody' : localCopyLoaded ? 'sending' : 'connecting',
  );

  $effect(() => {
    if (!linkKey) return;
    // LOCAL REPLICA (before the provider): seed the freshly-bound Y.Doc
    // from IndexedDB immediately — a relay outage becomes a sync outage,
    // not a blank rack. The provider's y-sync handshake then reconciles
    // replica-vs-server both ways (CRDT merge; no custom merge code).
    // Anon guests get a replica too; it's wiped on auth rejection below.
    // Corrupt replicas self-clear + refetch (see local-replica.ts).
    // Reset the latches for THIS rack before (re)attaching.
    haveCopy = false;
    nobodyHasRack = false;
    localCopyLoaded = false;
    providerHoldsRack = false;
    let current = true;
    localSave = undefined;
    notice = null;
    // Just shared from a browser that stores nothing: the rack comes along in
    // memory. Here and not beside the bind above, because the private rack's
    // page unbinds as it goes, which is after this page's script has run.
    const handedRack = takeHandedRack(data.rackspace.id);
    if (handedRack) Y.applyUpdate(ydoc, handedRack);
    const copyLoaded = () => {
      if (!current || !hasRoomRack(ydoc)) return;
      haveCopy = true;
      attached?.recheckRack();
    };
    let attached: CollabProvider | null = null;
    const replica = attachLocalReplica(data.rackspace.id, ydoc, {
      keepUnsaved: 'room',
      onRecordingKept: () => { notice = RECORDING_KEPT; },
      onSaveState: (s) => {
        localSave = s;
        // A copy that loads after the wait below was given up still counts.
        copyLoaded();
      },
    });
    // Any result at all means the saved copy is done loading, which is what
    // Canvas waits on. Whether there was a rack in it is asked of the document:
    // a blank room that was open here before also comes back as 'seeded'.
    void replica.whenSeeded.then(() => {
      if (!current) return;
      localCopyLoaded = true;
      copyLoaded();
    });
    const p = attachProvider({
      rackspaceId: data.rackspace.id,
      ydoc,
      key: linkKey,
      hasRack: () => hasRoomRack(ydoc),
      // Also on in test-hook builds: CI runs the production bundle, and a
      // failure trace with no transport log cannot be explained (PR #2450).
      debug: import.meta.env.DEV || testHooksEnabled(),
      onCapacityRejected: () => {
        // Every seat and every queue slot is taken. replaceState so Back
        // does not bounce straight into the same rejection.
        goto(`/r/${data.rackspace.id}/full#${linkKey}`, { replaceState: true });
      },
      onAuthRejected: () => {
        // The key does not open this room. Nothing was received, so there is
        // no local copy to wipe; just say so.
        badLink = true;
      },
    });
    // Someone who came back to a full room only watches: theirs wait for a seat.
    const putKeptEditsBack = () => { if (p.holdsRack && role === 'collaborator') replica.roomReady(); };
    const onRoster = (e: { you: Member; peers: Member[]; queuePosition: number | null }) => {
      role = e.you.role;
      queuePosition = e.queuePosition;
      roster = e.peers;
      firstIn = isFirstIn(e.you, e.peers);
      putKeptEditsBack();
    };
    p.on('roster', onRoster as (payload: never) => void);
    p.on('status', ((e: { status: string }) => { seated = e.status === 'connected'; }) as (payload: never) => void);
    p.on('rack', () => {
      providerHoldsRack = true;
      putKeptEditsBack();
    });
    p.on('nobody', ((e: { nobody: boolean }) => { nobodyHasRack = e.nobody; }) as (payload: never) => void);
    attached = p;
    // Specs read seats and peer links off the live provider.
    if (testHooksEnabled()) (window as unknown as { __provider?: unknown }).__provider = p;
    provider = p;
    // Here and not in Canvas: it has to be on before the kept edits go back.
    const stopSharingRecording = shareRecording(p.awareness);
    return () => {
      current = false;
      stopSharingRecording();
      p.destroy();
      provider = null;
      seated = false;
      role = null;
      queuePosition = null;
      roster = [];
      firstIn = false;
      // Detach the replica listeners; the stored data STAYS (it must
      // survive navigation/reload — that's the whole point).
      void replica.destroy();
    };
  });

  // ---- Persistence-hardening P1/P2 ----
  // Track the provider's sync + unacked gauges. `synced` latches true (a
  // later reconnect blip must not drop the banner back to "restoring"); the
  // `unsyncedChanges` event drives the saving indicator. A short poll backs
  // the events up (cheap boolean reads — no Y.Doc writes) so the gauges stay
  // fresh across provider-internal state transitions.
  $effect(() => {
    const p = provider;
    if (!p) {
      providerSynced = false;
      hasUnsyncedChanges = false;
      return;
    }
    const refresh = () => {
      if (p.synced) providerSynced = true;
      hasUnsyncedChanges = p.hasUnsyncedChanges;
    };
    refresh();
    p.on('synced', refresh);
    p.on('status', refresh);
    p.on('unsyncedChanges', refresh);
    const poll = setInterval(refresh, 500);
    return () => {
      clearInterval(poll);
      try {
        p.off('synced', refresh);
        p.off('status', refresh);
        p.off('unsyncedChanges', refresh);
      } catch {
        /* provider torn down — listeners go with it */
      }
    };
  });

  // Short grace so a warm refresh (replica seeds in ms) never flashes the
  // "restoring" toast, and the offline timeout that declares the relay
  // unreachable. Both re-arm per rackspace (they read data.rackspace.id).
  $effect(() => {
    void data.rackspace.id;
    graceElapsed = false;
    offlineElapsed = 0;
    const grace = setTimeout(() => {
      graceElapsed = true;
    }, 300);
    const offline = setTimeout(() => {
      offlineElapsed = DEFAULT_OFFLINE_AFTER_MS;
    }, DEFAULT_OFFLINE_AFTER_MS);
    return () => {
      clearTimeout(grace);
      clearTimeout(offline);
    };
  });

  const rackStatus = $derived(
    computeRackStatus({
      seeded: rackHere,
      synced: providerSynced,
      elapsedMs: offlineElapsed,
    }),
  );
  // Suppress the transient "restoring" until the grace elapses (anti-flash);
  // "offline" and "ready" always show immediately.
  const displayStatus = $derived<RackStatus>(
    rackStatus === 'restoring' && !graceElapsed ? 'ready' : rackStatus,
  );
  const saveStatus = $derived(
    computeSaveStatus({ hasUnsyncedChanges, synced: providerSynced, keptHere: localSave === 'saved' }),
  );

  // Strict unsaved-changes guard: prompt on unload ONLY when there are
  // genuinely un-synced local edits (never nag a synced user). No sync flush
  // here — WS/IDB writes are async and can't be forced in beforeunload; the
  // prompt just gives those in-flight writes a beat and warns on a real loss.
  $effect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!shouldPromptUnsaved({ hasUnsyncedChanges })) return;
      event.preventDefault();
      // Legacy Chrome/Firefox require a returnValue to trigger the prompt.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    // Test hook (dev/e2e only): the native beforeunload dialog is brittle to
    // assert in Playwright, so expose the registration + live predicate.
    if (testHooksEnabled()) {
      (window as unknown as { __rackUnsavedGuard?: unknown }).__rackUnsavedGuard = {
        registered: true,
        shouldPrompt: () => shouldPromptUnsaved({ hasUnsyncedChanges }),
      };
    }
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (testHooksEnabled()) {
        delete (window as unknown as { __rackUnsavedGuard?: unknown }).__rackUnsavedGuard;
      }
    };
  });

  // Phase 0 of the shared-state-sync plan: shared clock attached once
  // the provider is up. The clock observes heartbeats via the same
  // Awareness channel as cursors; LFO + future SyncedModuleDef instances
  // pull the active clock via `setActiveSharedClock`.
  let sharedClock: SharedClockHandle | null = $state(null);
  $effect(() => {
    // It writes the room's start time, so it waits for the room's rack.
    if (!provider || !rackHere) return;
    const clock = createSharedClock({ provider, ydoc });
    sharedClock = clock;
    setActiveSharedClock(clock);
    return () => {
      setActiveSharedClock(null);
      clock.destroy();
      sharedClock = null;
    };
  });

  // ---------- Rackspace Carl (Approach B: Leader-Elected) ----------
  //
  // - Spawn/86 buttons are visible to collaborators (not to observers).
  // - At most one Carl per rackspace; exclusivity = `active` flag in
  //   the carlSession Y.Map.
  // - Tick loop runs in the LEADER's tab. Leader = lowest awareness
  //   clientID among peers who have published a carlLeader candidacy
  //   field. Election re-runs on every awareness change, so when the
  //   current leader's tab closes, the next-lowest takes over within
  //   the awareness GC window (~30 s by default; we don't accelerate
  //   it here, the natural cadence is fine for a musical bot).
  // - Any participant (not just the spawner) can 86 Carl.
  let carlSession = $state<CarlSessionRecord | null>(null);
  let carlLeader = $state<CarlLeaderInfo>({
    leaderClientId: null,
    isLocalLeader: false,
    candidates: [],
  });
  let carlController: CarlController | null = $state(null);

  // Subscribe to session changes.
  $effect(() => {
    return observeCarlSession(ydoc, (rec) => {
      carlSession = rec;
    });
  });

  // Subscribe to leader changes via Y.Awareness.
  $effect(() => {
    if (!provider) return;
    return observeLeader(provider, (info) => {
      carlLeader = info;
    });
  });

  // Whenever a session is active AND we have a provider, publish our
  // candidacy for the election. When the session goes inactive or our
  // provider tears down, withdraw.
  $effect(() => {
    if (!provider?.awareness) return;
    if (!carlSession?.active) return;
    publishLeaderCandidacy(provider.awareness as unknown as Parameters<typeof publishLeaderCandidacy>[0]);
    return () => {
      if (provider?.awareness) {
        withdrawLeaderCandidacy(provider.awareness as unknown as Parameters<typeof withdrawLeaderCandidacy>[0]);
      }
    };
  });

  // The actual tick loop runs only on the elected leader.
  $effect(() => {
    if (!carlSession?.active) return;
    if (!carlLeader.isLocalLeader) return;
    const catalog = buildCatalogFromRegistry();
    const ctrl = createCarlController({
      catalog,
      driver: { patch, ydoc },
      seed: carlSession.seed,
      baseTickMs: 600,
    });
    ctrl.start();
    carlController = ctrl;
    return () => {
      ctrl.stop();
      carlController = null;
    };
  });

  function spawnCarl() {
    if (!canEdit) return;
    if (carlSession?.active) return;
    const displayName = presenceUser?.displayName ?? anonId.slice(0, 8);
    const seed = Math.floor(Date.now() % 0x7fffffff);
    attemptCarlSpawn(ydoc, {
      ownerUserId: anonId,
      ownerDisplayName: displayName,
      spawnedAt: Date.now(),
      seed,
    });
  }

  function evictCarl() {
    if (!carlSession?.active) return;
    // Stop our own controller if we're the leader (the effect tears
    // down anyway once carlSession.active flips, but stopping eagerly
    // closes the 1-tick window where a pending intent might race the
    // eviction wipe).
    carlController?.stop();
    evictCarlPatch({ patch, ydoc }, 'carl');
    clearCarlSession(ydoc);
  }

  // ---------- Meticulous Mike (sibling bot) ----------
  //
  // Same leader-elected session pattern as Carl, but uses a separate
  // awareness candidacy field (`mikeLeader`) and the shared bot lock for
  // mutual exclusion: spawning Mike while Carl is active is refused at
  // the bot-lock layer, and the UI gates the Spawn button so it's not
  // even clickable in that state.
  let mikeSession = $state<MikeSessionRecord | null>(null);
  let mikeLeader = $state<MikeLeaderInfo>({
    leaderClientId: null,
    isLocalLeader: false,
    candidates: [],
  });
  let mikeController: MikeController | null = $state(null);

  $effect(() => {
    return observeMikeSession(ydoc, (rec) => {
      mikeSession = rec;
    });
  });

  $effect(() => {
    if (!provider) return;
    return observeMikeLeader(provider, (info) => {
      mikeLeader = info;
    });
  });

  $effect(() => {
    if (!provider?.awareness) return;
    if (!mikeSession?.active) return;
    publishMikeCandidacy(provider.awareness as unknown as Parameters<typeof publishMikeCandidacy>[0]);
    return () => {
      if (provider?.awareness) {
        withdrawMikeCandidacy(provider.awareness as unknown as Parameters<typeof withdrawMikeCandidacy>[0]);
      }
    };
  });

  $effect(() => {
    if (!mikeSession?.active) return;
    if (!mikeLeader.isLocalLeader) return;
    const catalog = buildMikeCatalog();
    const ctrl = createMikeController({
      catalog,
      driver: { patch, ydoc },
      seed: mikeSession.seed,
      // In production Mike pauses 5–15 s between actions (deliberate
      // pacing — see lib/mike/controller.ts).
    });
    ctrl.start();
    mikeController = ctrl;
    return () => {
      ctrl.stop();
      mikeController = null;
    };
  });

  function spawnMike() {
    if (!canEdit) return;
    if (mikeSession?.active) return;
    if (carlSession?.active) return; // belt + suspenders; the bot lock would refuse anyway
    const displayName = presenceUser?.displayName ?? anonId.slice(0, 8);
    const seed = Math.floor(Date.now() % 0x7fffffff);
    attemptMikeSpawn(ydoc, {
      ownerUserId: anonId,
      ownerDisplayName: displayName,
      spawnedAt: Date.now(),
      seed,
    });
  }

  function evictMike() {
    if (!mikeSession?.active) return;
    mikeController?.stop();
    evictMikePatch({ patch, ydoc }, 'mike');
    clearMikeSession(ydoc);
  }

  function resetSession() {
    if (!sharedClock) return;
    const ok = window.confirm(
      'Reset all clocks to zero? Anyone listening will hear a moment of silence as nodes re-align.',
    );
    if (!ok) return;
    sharedClock.resetEpoch();
  }

  // Subscribe to awareness updates so the rack bar can render a dot per
  // currently-connected user. Includes the local user (so the owner sees
  // their own dot too) — distinct from <AwarenessLayer> which filters
  // local out (you don't render your own ghost cursor).
  let allPresences = $state<RemotePresence[]>([]);
  $effect(() => {
    const p = provider;
    if (!p) {
      allPresences = [];
      return;
    }
    const awareness = p.awareness;
    if (!awareness) return;
    const refresh = () => {
      const all: RemotePresence[] = [];
      for (const [clientId, state] of awareness.getStates()) {
        const s = state as { user?: PresenceUser };
        if (!s?.user) continue;
        all.push({ clientId, user: s.user });
      }
      allPresences = all;
    };
    refresh();
    // `change` only: `update` adds unchanged keep-alives, which change no dot.
    awareness.on('change', refresh);
    return () => {
      awareness.off('change', refresh);
    };
  });

  // SINGLE SOURCE OF TRUTH for both the presence dots AND the "N/4 members"
  // count: distinct present users, de-duped by user.id from live awareness.
  // Previously the count read the server DB `memberCount`
  // (`rackspace.memberUserIds.length`) — authed-members-only + stale + missing
  // anon-via-invite participants — while the dots read raw awareness states
  // (one per tab). That divergence produced the "1/4 members, 2 dots" bug.
  // Deriving both from one de-duped list guarantees count === dots.length.
  // Multi-tab users collapse to one entry; anon-via-invite users are included.
  let presentUsers = $derived(distinctPresentUsers(allPresences));
  // Cap the displayed count at the rackspace member cap so we never show e.g.
  // "5/4" if more tabs than the cap momentarily race in; the "/N" cap display
  // is preserved.
  let presentCount = $derived(
    Math.min(presentUsers.length, data.rackspace.maxCollaborators),
  );

  onDestroy(() => {
    provider?.destroy();
    // Release this rackspace's Y.Doc + UndoManager so the next mount
    // (e.g. user navigates to a different rackspace from the dashboard)
    // starts from a clean slate. If the user re-enters the same
    // rackspace, the +page.svelte top-level bindRackspace() above re-
    // creates a fresh doc and the provider re-syncs from the server.
    unbindRackspace();
  });

  let copied = $state(false);
  let linkToCopy = $state<string | null>(null);
  async function copyShareUrl() {
    // The address bar IS the share link: room in the path, key in the fragment.
    try {
      await navigator.clipboard.writeText(window.location.href);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      linkToCopy = window.location.href;
    }
  }
</script>

<svelte:head><title>Shared rack — patchtogether.live</title></svelte:head>

{#if !linkKey || badLink}
  <!-- No key, or a key that does not open this room. Either way there is
       nothing this tab can join. -->
  <div class="join-page">
    <div class="join-card" data-testid="share-link-problem">
      <h1>{badLink ? 'This link does not open this rack' : 'This link is incomplete'}</h1>
      <p class="meta">
        {#if badLink}
          The key in the link does not match the rack. Ask whoever shared it to copy the link again.
        {:else}
          A shared rack link ends in <code>#</code> followed by a long key. The part after the
          <code>#</code> is missing — ask for the whole link.
        {/if}
      </p>
      <a href="/rack">Open your own rack</a>
    </div>
  </div>
{:else}
  <div class="rackspace-shell">
    <div class="rackspace-bar">
      {#if role === 'observer'}
        <span class="anon-badge" data-testid="role-badge" data-role="observer"
          title="View only. You become a collaborator when a seat frees up and you are next in line.">
          watching · #{queuePosition} in line
        </span>
      {:else if role === 'collaborator'}
        <span class="anon-badge" data-testid="role-badge" data-role="collaborator" title="You can edit this rack">
          collaborator
        </span>
      {:else}
        <span class="anon-badge" data-testid="role-badge" data-role="connecting">connecting…</span>
      {/if}
      <span class="member-count" data-testid="member-count">
        {collaboratorCount}/{data.rackspace.maxCollaborators} collaborators{observerCount > 0 ? ` · ${observerCount} watching` : ''}
      </span>
      <span class="presence-dots" data-testid="presence-dots" aria-label="Active users">
        {#each presentUsers as u (u.id)}
          <span
            class="presence-dot"
            data-testid="presence-dot"
            data-user-id={u.id}
            style:background={u.color}
            title={u.displayName}
          ></span>
        {/each}
      </span>
      {#if carlSession}
        <span
          class="carl-indicator"
          data-testid="carl-indicator"
          title={`Carl spawned by ${carlSession.ownerDisplayName} at ${new Date(carlSession.spawnedAt).toLocaleTimeString()} — currently ticking on clientID ${carlLeader.leaderClientId ?? '?'}${carlLeader.isLocalLeader ? ' (this tab)' : ''}`}
        >
          <span
            class="carl-dot"
            class:carl-dot-leader={carlLeader.isLocalLeader}
            aria-hidden="true"
          ></span>
          Carl by {carlSession.ownerDisplayName}
        </span>
      {/if}
      {#if mikeSession}
        <span
          class="mike-indicator"
          data-testid="mike-indicator"
          title={`Mike spawned by ${mikeSession.ownerDisplayName} at ${new Date(mikeSession.spawnedAt).toLocaleTimeString()} — currently ticking on clientID ${mikeLeader.leaderClientId ?? '?'}${mikeLeader.isLocalLeader ? ' (this tab)' : ''}`}
        >
          <span
            class="mike-dot"
            class:mike-dot-leader={mikeLeader.isLocalLeader}
            aria-hidden="true"
          ></span>
          Mike by {mikeSession.ownerDisplayName}
        </span>
      {/if}
      <span class="bar-spacer"></span>
      <!-- The "Send to Electra" affordance lives ON the ELECTRA CONTROL card
           (ElectraControlCard.svelte) — added per-rack via the module, not a
           global bar button. -->
      {#if canEdit}
        {#if !carlSession}
          <button
            class="carl-btn carl-spawn"
            data-testid="carl-spawn-button"
            onclick={spawnCarl}
            disabled={!!mikeSession}
            title={mikeSession
              ? 'Only one bot at a time — 86 Mike first if you want Carl instead.'
              : 'Spawn Carl — a chaos musician bot that plays with the patch. Anyone in the rack can stop him; he keeps ticking as long as at least one of you is here.'}
          >
            spawn carl
          </button>
        {:else}
          <button
            class="carl-btn carl-evict"
            data-testid="carl-evict-button"
            onclick={evictCarl}
            title="Stop Carl and remove his modules"
          >
            86 carl
          </button>
        {/if}
        {#if !mikeSession}
          <button
            class="mike-btn mike-spawn"
            data-testid="mike-spawn-button"
            onclick={spawnMike}
            disabled={!!carlSession}
            title={carlSession
              ? 'Only one bot at a time — 86 Carl first if you want Mike instead.'
              : 'Spawn Mike — a meticulous musician bot that slowly assembles a tidy, in-key patch. Anyone in the rack can stop him.'}
          >
            spawn mike
          </button>
        {:else}
          <button
            class="mike-btn mike-evict"
            data-testid="mike-evict-button"
            onclick={evictMike}
            title="Stop Mike and remove his modules"
          >
            86 mike
          </button>
        {/if}
      {/if}
      {#if canEdit}
        <button
          class="reset-session"
          data-testid="reset-session"
          onclick={resetSession}
          disabled={!sharedClock}
          title="Re-broadcast a fresh epoch. All time-driven modules snap back to zero."
        >
          Reset session
        </button>
      {/if}
      <button
        class="share"
        data-testid="copy-share-link"
        onclick={copyShareUrl}
        title="Copy the link to this rack. Anyone with it can join — no account needed."
      >
        {copied ? 'Link copied' : 'Copy share link'}
      </button>
    </div>
    <!-- {#key data.rackspace.id} forces a full Canvas remount when the
         user navigates between rackspaces in the same JS context, so
         every $derived/$effect inside Canvas tears down and reattaches
         to the freshly-bound `patch`/`ydoc` proxies. Without this the
         old proxies would dangle and updates wouldn't render. -->
    <!-- An observer watches: `inert` takes the whole canvas out of pointer,
         keyboard and focus reach. This is the courtesy half of view-only; the
         enforcing half is in the transport, where collaborators discard
         anything an observer sends. -->
    {#if rackHere}
    <div class="canvas-host" inert={role === 'observer'} data-testid="canvas-host" data-view-only={role === 'observer'}>
      {#key data.rackspace.id}
        <Canvas
          {provider}
          {presenceUser}
          {audioGate}
          rackspaceId={data.rackspace.id}
          sharedRoom
          {replaceLock}
          {roomRackLoaded}
          {localSave}
          {notice}
        />
      {/key}
    </div>
    <AudioGate gate={audioGate} />
    {:else}
      <div class="waiting" data-testid="room-waiting" data-waiting-for={waitingFor}>
        <div class="join-card" role="status">
          {#if waitingFor === 'nobody'}
            <h1>Nobody who has this rack is here</h1>
            <p class="meta">
              A shared rack is kept by the people who have opened it. Leave this page open and the
              rack will show up when one of them comes back.
            </p>
          {:else if waitingFor === 'sending'}
            <h1>Getting the rack</h1>
            <p class="meta">It is coming from the people who are here. A big rack can take a moment.</p>
          {:else if waitingFor === 'offline'}
            <h1>Cannot connect</h1>
            <p class="meta">Check your internet connection. This page keeps trying.</p>
          {:else}
            <h1>Connecting</h1>
          {/if}
          <a href="/rack" data-testid="room-waiting-own-rack">Open your own rack</a>
        </div>
      </div>
    {/if}
    {#if linkToCopy}
      <ShareLinkBox link={linkToCopy} onClose={() => (linkToCopy = null)} />
    {/if}
    <!-- Non-blocking durability status (P1 restore/offline + P2 saving). Sits
         OUTSIDE {#key} so it isn't torn down on a rackspace switch. -->
    {#if rackHere}
    <RackStatusBanner status={displayStatus} {saveStatus} />
    {/if}
  </div>
{/if}

<style>
  .canvas-host {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .waiting {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 2rem;
  }
  .rackspace-shell {
    height: 100vh;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--text);
  }
  .rackspace-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 16px;
    border-bottom: 1px solid #2a2f3a;
    font-size: 0.8rem;
  }
  .member-count {
    color: var(--text-dim);
    font-family: ui-monospace, monospace;
    font-size: max(0.7rem, var(--text-floor));
  }
  .presence-dots {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: 2px;
  }
  .presence-dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.3) inset;
  }
  .bar-spacer {
    flex: 1;
  }
  .carl-indicator {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border-radius: 3px;
    background: #14171c;
    border: 1px solid #404652;
    color: var(--text);
    font-family: ui-monospace, monospace;
    font-size: max(0.7rem, var(--text-floor));
  }
  .carl-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--cable-gate, #f97316);
    opacity: 0.5;
  }
  /* Subtle "this tab is the active ticker" cue — bright glow on the
     leader's screen, dim everywhere else. */
  .carl-dot-leader {
    opacity: 1;
    box-shadow: 0 0 6px var(--cable-gate, #f97316);
  }
  .carl-btn {
    background: #2a2f3a;
    color: var(--text);
    border: 1px solid #404652;
    padding: 4px 10px;
    border-radius: 3px;
    cursor: pointer;
    font-family: inherit;
    font-size: 0.75rem;
  }
  .carl-btn:hover {
    background: #353a47;
  }
  .carl-btn.carl-spawn {
    border-color: var(--cable-gate, #f97316);
    color: var(--cable-gate, #f97316);
  }
  .carl-btn.carl-evict {
    border-color: var(--cable-cv, #3b82f6);
    color: var(--cable-cv, #3b82f6);
  }
  .carl-btn:disabled,
  .mike-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  /* Mike's indicator + buttons. Mike uses a green tint to differentiate
     from Carl's orange; the "leader glow" rule mirrors Carl's dot. */
  .mike-indicator {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border-radius: 3px;
    background: #14171c;
    border: 1px solid #404652;
    color: var(--text);
    font-family: ui-monospace, monospace;
    font-size: max(0.7rem, var(--text-floor));
  }
  .mike-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #22c55e;
    opacity: 0.5;
  }
  .mike-dot-leader {
    opacity: 1;
    box-shadow: 0 0 6px #22c55e;
  }
  .mike-btn {
    background: #2a2f3a;
    color: var(--text);
    border: 1px solid #404652;
    padding: 4px 10px;
    border-radius: 3px;
    cursor: pointer;
    font-family: inherit;
    font-size: 0.75rem;
  }
  .mike-btn:hover:not(:disabled) {
    background: #353a47;
  }
  .mike-btn.mike-spawn {
    border-color: #22c55e;
    color: #22c55e;
  }
  .mike-btn.mike-evict {
    border-color: #f59e0b;
    color: #f59e0b;
  }
  .reset-session {
    background: transparent;
    color: var(--text-dim);
    border: 1px solid #404652;
    padding: 4px 10px;
    border-radius: 3px;
    cursor: pointer;
    font-family: inherit;
    font-size: 0.75rem;
  }
  .reset-session:hover:not(:disabled) {
    background: #2a2f3a;
    color: var(--text);
  }
  .reset-session:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .share {
    background: #2a2f3a;
    color: var(--text);
    border: 1px solid #404652;
    padding: 4px 10px;
    border-radius: 3px;
    cursor: pointer;
    font-family: inherit;
    font-size: 0.75rem;
  }
  .share:hover {
    background: #353a47;
  }
  .anon-badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 3px;
    background: #14171c;
    border: 1px solid #404652;
    color: var(--text-dim);
    font-family: ui-monospace, monospace;
    font-size: max(0.65rem, var(--text-floor));
    text-transform: uppercase;
    letter-spacing: 0;
  }

  .join-page {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg);
    color: var(--text);
    padding: 2rem;
  }
  .join-card {
    border: 1px solid #2a2f3a;
    border-radius: 6px;
    padding: 32px;
    max-width: 400px;
    width: 100%;
  }
  .join-card h1 {
    margin-top: 0;
    font-size: 1.2rem;
  }
  .join-card a {
    color: var(--accent, #6fb3ff);
  }
  .join-card .meta {
    color: var(--text-dim);
    font-size: 0.85rem;
    margin-bottom: 24px;
  }
  .join-card code {
    font-family: ui-monospace, monospace;
    background: #14171c;
    padding: 1px 5px;
    border-radius: 2px;
  }
</style>
