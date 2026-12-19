// PER-CLIP AUTOMATION — the real UI drive (owner-locked FINAL model:
// MODULE-level assignment + PER-LANE arm, Deluge-like). Proves the whole
// workflow end-to-end against the live app + engine, gating all timing on the
// clip transport (each lane's own playhead) so nothing races the wall clock.
//
// The observable for "playback drives the param" is engine.readParam(node,pid):
// the automation playback path writes each scheduled value into the engine's
// knobValues cache (engine.scheduleParam), and readParam reads that cache — so a
// param under automation VARIES over a loop, while a SUSPENDED (live-grabbed)
// param stays put. Store writes are separate (playback is zero-Yjs), so reading
// the store would show nothing; we read the ENGINE.
//
// Model (owner, FINAL): assignment is MODULE-level — right-click a MODULE's
// CARD → "Assign to automation lane ▸ 1–8" (one lane per module; the assigned
// card gets a thin border in the lane's colour at the shared node wrapper).
// The ARM is PER LANE (the small ◉ under each channel column, next to its RATE
// control; on a Launchpad, HOLD SHIFT + the lane's top-row button — lane 8 =
// HOLD SHIFT + the pad directly below SHFT). While a lane is armed and its note
// clip plays, TOUCHING
// any control of a module assigned to it (screen / MIDI / Electra — NEVER CV)
// records into the PLAYING clip's sibling `auto[k]` by continuous overdub.
//
// Cases:
//   1. Right-click MODULE → assign lane 1 (menu) → card border cue + chip
//      readout → launch → arm THAT lane → twist across ≥2 loops → still armed
//      (continuous) → an UNASSIGNED module's control does NOT record → disarm
//      → playback drives the param; the NOTE clip is byte-identical.
//   2. Clip-switch swaps automation WITH the clip.
//   3. MULTI-LANE: two clips in two lanes each drive their own param.
//   4. SCREEN-touch suspends only the grabbed param until RELEASE.
//   5. Hold-last-value on stop (param-jump policy).
//   6. MIDI-twist suspends via the SAME seam; CC-idle resumes.
//   7. The WRITING lamp is lit for as long as a lane records (it replaced the
//      🟡🟡🔴🔴 countdown, which the five-tab face retired).
//   8. Scene-duplicate carries the automation (Launchpad copy/paste).
//   9. LAUNCHPAD per-lane arm: HOLD SHIFT + top-row toggles a lane; HOLD SHIFT +
//      the pad below SHFT toggles lane 8; the card ◉ mirrors the same synced state.
//  10. CV EXCLUSION: a CV cable driving the assigned module records NOTHING;
//      a MIDI twist of the same knob records a track.

import { test, expect } from './_fixtures';
import { spawnPatch } from './_helpers';
import { waitForSoundingStep } from './_scheduler-control';
import type { Page } from '@playwright/test';
import { SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

test.describe.configure({ mode: 'serial' });
// ⚠ AND A BUDGET, because this file never declared one. The failing attempt on
// run 33990942421 died at "Test timeout of 32077ms exceeded" — Playwright's
// invisible 30 s default plus the 2,077 ms the `rack` fixture had already
// spent. The round-trip cost above is removed now, but a file whose tests each
// drive a transport, five sampling windows and a dock is not a 30 s file, and a
// bare default is a different bound on every runner. A BOUND: nothing here
// asserts a latency.
test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

const CP = 'cp';
// Lane 0, slot 0 → flat stride-64 clip key 0; lane 0 slot 1 → 1; lane 1 slot 0 → 64.
const IDX_L0S0 = 0;
const IDX_L0S1 = 1;
const IDX_L1S0 = 64;
// A short clip → ~1s loops at 120bpm / 1/16 (fast, deterministic record + poll).
const CLIP_LEN = 8;

// ── engine / store helpers ───────────────────────────────────────────────────

/** The engine's live param value (knobValues cache — updated by automation
 *  playback's scheduleParam AND by user setParam). */
async function readParam(page: Page, nodeId: string, paramId: string): Promise<number | null> {
  return page.evaluate(
    ([id, p]) => {
      const w = globalThis as unknown as {
        __engine?: () => { readParam: (n: unknown, p: string) => number | undefined } | null;
        __patch: { nodes: Record<string, unknown> };
      };
      const eng = w.__engine?.();
      const node = w.__patch?.nodes?.[id];
      if (!eng || !node) return null;
      const v = eng.readParam(node, p);
      return typeof v === 'number' ? v : null;
    },
    [nodeId, paramId] as const,
  );
}

/**
 * Sample one or two params N times IN THE PAGE and report the spread /
 * divergence.
 *
 * ── ⚠ THESE WERE PLAYWRIGHT-SIDE LOOPS, AND THAT WAS THE FLAKE ─────────────
 *
 * Both read `for (i < count) { await readParam(page, …); await
 * page.waitForTimeout(intervalMs); }` — one CDP round trip per sample against
 * an engine param on the same main thread the audio graph and render loop are
 * running on, plus a wall-clock guess between.
 *
 * MEASURED on CI (run 33990942421, blob-report-6) for the failing attempt of
 * "grabbing an on-screen fader suspends only its playback until RELEASE": the
 * step timeline is an unbroken alternation of `Evaluate` (~219 ms each) and
 * `Wait for timeout` (nominal 70 ms, actual ~307 ms) from 6.0 s to 32.0 s,
 * cut off mid-sample. `sampleSpread` is called FIVE times in that one test —
 * nominal cost 0.98 s per call, measured 6.2 s and 6.5 s — so roughly 23 s of a
 * 32 s budget was transport. The retry that "passed" took 31.5 s of 32.1 s:
 * 98 % of budget. This test was over-budget by construction, not unlucky.
 *
 * The whole window now runs in ONE `page.evaluate` per call: same count, same
 * spacing, same `readParam` per sample, min/max latched in the page. ~140 round
 * trips become 10. The MEASURED QUANTITIES are unchanged — max minus min for
 * the spread, max |a-b| for the divergence.
 *
 * `samples` comes back so a spread of 0 is legible: from 14 samples it is a
 * finding, from 0 it is a broken probe.
 */
async function sampleSpread(
  page: Page,
  nodeId: string,
  paramId: string,
  count = 14,
  intervalMs = 70,
): Promise<{ vals: number[]; spread: number; samples: number }> {
  return page.evaluate(
    ([id, pid, n, gap]) =>
      new Promise<{ vals: number[]; spread: number; samples: number }>((resolve) => {
        const w = globalThis as unknown as {
          __engine?: () => { readParam: (n: unknown, p: string) => number | undefined } | null;
          __patch: { nodes: Record<string, unknown> };
        };
        const vals: number[] = [];
        let taken = 0;
        const tick = (): void => {
          const eng = w.__engine?.();
          const node = w.__patch?.nodes?.[id as string];
          if (eng && node) {
            const v = eng.readParam(node, pid as string);
            if (typeof v === 'number') vals.push(v);
          }
          taken++;
          if (taken >= (n as number)) {
            clearInterval(timer);
            resolve({
              vals,
              spread: vals.length ? Math.max(...vals) - Math.min(...vals) : 0,
              samples: vals.length,
            });
          }
        };
        const timer = setInterval(tick, gap as number);
        tick();
      }),
    [nodeId, paramId, count, intervalMs] as const,
  );
}

/** Sample TWO params in lock-step IN THE PAGE; returns the max |a-b| seen
 *  (independence). Same argument as `sampleSpread` above. */
async function sampleDivergence(
  page: Page,
  a: string,
  b: string,
  paramId: string,
  count = 14,
  intervalMs = 70,
): Promise<number> {
  return page.evaluate(
    ([ida, idb, pid, n, gap]) =>
      new Promise<number>((resolve) => {
        const w = globalThis as unknown as {
          __engine?: () => { readParam: (n: unknown, p: string) => number | undefined } | null;
          __patch: { nodes: Record<string, unknown> };
        };
        let maxDiff = 0;
        let taken = 0;
        const tick = (): void => {
          const eng = w.__engine?.();
          const na = w.__patch?.nodes?.[ida as string];
          const nb = w.__patch?.nodes?.[idb as string];
          if (eng && na && nb) {
            const va = eng.readParam(na, pid as string);
            const vb = eng.readParam(nb, pid as string);
            // Read in the SAME tick — the lock-step property this asserts.
            if (typeof va === 'number' && typeof vb === 'number') {
              maxDiff = Math.max(maxDiff, Math.abs(va - vb));
            }
          }
          taken++;
          if (taken >= (n as number)) {
            clearInterval(timer);
            resolve(maxDiff);
          }
        };
        const timer = setInterval(tick, gap as number);
        tick();
      }),
    [a, b, paramId, count, intervalMs] as const,
  );
}

/** Force the transport running (set running=1 on any TIMELORDE; free-run
 *  otherwise, where the clipplayer treats "no transport" as running). */
async function ensureTransportRunning(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = globalThis as unknown as {
      __ydoc: { transact: (fn: () => void) => void };
      __patch: { nodes: Record<string, { type?: string; params: Record<string, number> }> };
    };
    w.__ydoc.transact(() => {
      for (const n of Object.values(w.__patch.nodes)) {
        if (n.type === 'timelorde') { n.params.running = 1; n.params.bpm = 120; }
      }
    });
  });
}

type SeedTrack = { nodeId: string; paramId: string; events: { step: number; value: number }[] };

/** Seed a NOTE clip at flat index `idx` (+ optionally its SIBLING auto record +
 *  MODULE→lane assignments) directly into the store — the deterministic path
 *  for the playback/suspension behaviour tests. */
async function seedClip(
  page: Page,
  idx: number,
  opts: { len?: number; tracks?: SeedTrack[]; assign?: Record<string, number> } = {},
): Promise<void> {
  await page.evaluate(
    ({ idx, len, tracks, assign }) => {
      const w = globalThis as unknown as {
        __ydoc: { transact: (fn: () => void) => void };
        __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
      };
      w.__ydoc.transact(() => {
        const node = w.__patch.nodes['cp'];
        if (!node.data) node.data = {};
        const data = node.data as {
          clips?: Record<string, unknown>;
          auto?: Record<string, unknown>;
          autoAssign?: Record<string, number>;
        };
        if (!data.clips) data.clips = {};
        data.clips[String(idx)] = {
          kind: 'note',
          steps: [{ step: 0, midi: 60 }],
          lengthSteps: len,
          root: 48,
          loop: true,
        };
        if (tracks && tracks.length) {
          if (!data.auto) data.auto = {};
          const keyed: Record<string, unknown> = {};
          for (const t of tracks) keyed[`${t.nodeId}::${t.paramId}`] = { events: t.events };
          data.auto[String(idx)] = { tracks: keyed };
        }
        if (assign) {
          if (!data.autoAssign) data.autoAssign = {};
          for (const [k, lane] of Object.entries(assign)) data.autoAssign[k] = lane;
        }
      });
    },
    { idx, len: opts.len ?? CLIP_LEN, tracks: opts.tracks ?? [], assign: opts.assign },
  );
}

/** Read the sibling auto record's track events for (idx, nodeId::paramId). */
async function readAutoEvents(
  page: Page,
  idx: number,
  key: string,
): Promise<{ step: number; value: number }[]> {
  return page.evaluate(
    ({ idx, key }) => {
      const w = globalThis as unknown as {
        __patch: {
          nodes: Record<string, { data?: { auto?: Record<string, { tracks?: Record<string, { events?: Array<{ step?: number; value?: number }> }> }> } }>;
        };
      };
      const evs = w.__patch?.nodes?.['cp']?.data?.auto?.[String(idx)]?.tracks?.[key]?.events;
      if (!Array.isArray(evs)) return [];
      return evs.map((e) => ({ step: Number(e.step), value: Number(e.value) }));
    },
    { idx, key },
  );
}

/** ALL track keys of the sibling auto record at `idx` (CV-exclusion probe). */
async function readAutoTrackKeys(page: Page, idx: number): Promise<string[]> {
  return page.evaluate(
    (idx) => {
      const w = globalThis as unknown as {
        __patch: {
          nodes: Record<string, { data?: { auto?: Record<string, { tracks?: Record<string, unknown> }> } }>;
        };
      };
      const tracks = w.__patch?.nodes?.['cp']?.data?.auto?.[String(idx)]?.tracks;
      return tracks && typeof tracks === 'object' ? Object.keys(tracks) : [];
    },
    idx,
  );
}

/** JSON snapshot of the NOTE clip at `idx` (for the byte-identical assertion). */
async function noteClipSnapshot(page: Page, idx: number): Promise<string> {
  return page.evaluate(
    (idx) =>
      JSON.stringify(
        (globalThis as unknown as { __patch: { nodes: Record<string, { data?: { clips?: Record<string, unknown> } }> } })
          .__patch?.nodes?.['cp']?.data?.clips?.[String(idx)] ?? null,
      ),
    idx,
  );
}

/** The synced PER-LANE automation arm flag (data.automation.lanes[lane].arm). */
async function isLaneArmed(page: Page, lane: number): Promise<boolean> {
  return page.evaluate((lane) => {
    const w = globalThis as unknown as {
      __patch: {
        nodes: Record<string, { data?: { automation?: { lanes?: ({ arm?: boolean } | null)[] } } }>;
      };
    };
    return w.__patch?.nodes?.['cp']?.data?.automation?.lanes?.[lane]?.arm === true;
  }, lane);
}

/** The Audio Recorder tab's WRITING lamp ('1' lit | '0' dark | null missing).
 *  It replaced the deck's REC countdown lamp in the five-tab face: lit for as
 *  long as a lane writes automation, where the old lamp lit only on the last
 *  four beats before a wrap. Read off the attribute, so the tab it sits on does
 *  not have to be the one showing. */
async function writingLampLit(page: Page): Promise<'1' | '0' | null> {
  return page.evaluate((id) => {
    const lamp = document.querySelector(`[data-testid="clipplayer-auto-writing-${id}"]`);
    return (lamp?.getAttribute('data-lit') as '1' | '0' | null) ?? null;
  }, CP);
}

/** Record every committed change of the WRITING lamp from here on, in the
 *  page. A Playwright-side sampler missed transitions under CI load (main run
 *  35246510753 saw only 01 in 9.5s); a MutationObserver sees every committed
 *  data-lit change without competing CDP round trips, so a lamp that went dark
 *  between two polls cannot slip through. */
async function watchWritingLamp(page: Page): Promise<void> {
  await page.evaluate((id) => {
    const lamp = document.querySelector(`[data-testid="clipplayer-auto-writing-${id}"]`);
    if (!lamp) throw new Error('WRITING lamp is missing; nothing to watch');
    const seen: string[] = [];
    (globalThis as unknown as { __writingSeen: string[] }).__writingSeen = seen;
    new MutationObserver(() => seen.push(lamp.getAttribute('data-lit') ?? '?')).observe(lamp, {
      attributes: true,
      attributeFilter: ['data-lit'],
    });
  }, CP);
}

/** Every value the WRITING lamp has changed to since `watchWritingLamp`. */
async function writingLampSeen(page: Page): Promise<string[]> {
  return page.evaluate(() => [...(globalThis as unknown as { __writingSeen: string[] }).__writingSeen]);
}

/** Wait for `lane`'s sounding step to WRAP once: the step counter only ever
 *  goes down on a loop wrap (or a reset, which nothing here fires), so one
 *  decrease between two reads is the wrap. Observable state, never a sleep,
 *  and a late poll cannot miss it the way an `=== n` step wait can. */
async function waitForLaneWrap(page: Page, lane: number, timeoutMs = 20_000): Promise<void> {
  await page.waitForFunction(
    ({ id, key }) => {
      const w = globalThis as unknown as {
        __engine?: () => { read: (n: unknown, k: string) => unknown } | null;
        __patch: { nodes: Record<string, unknown> };
        __wrapProbe?: { last: number | null };
      };
      const eng = w.__engine?.();
      const node = w.__patch?.nodes?.[id];
      if (!eng || !node) return false;
      const v = eng.read(node, key);
      if (typeof v !== 'number') return false;
      const probe = (w.__wrapProbe ??= { last: null });
      const wrapped = probe.last !== null && v < probe.last;
      probe.last = v;
      if (wrapped) delete w.__wrapProbe;
      return wrapped;
    },
    { id: CP, key: `currentStep:${lane}` },
    { timeout: timeoutMs, polling: 25 },
  );
}

/** Open the clip player's dock pane (idempotent) — the pad grid, arm row and
 *  automation lamps live there on the default shell. */
async function openCpDock(page: Page): Promise<void> {
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CP}"]`);
  if ((await pane.count()) === 0) {
    await page.evaluate(
      (id) => (globalThis as unknown as { __openDockFullView: (id: string) => void }).__openDockFullView(id),
      CP,
    );
  }
  await expect(pane).toBeVisible();
}

/** Launch the clip at flat index `idx` in `lane` and gate on it SOUNDING. */
async function launchClip(page: Page, idx: number, lane: number, slot = 0): Promise<void> {
  await openCpDock(page);
  await page.getByTestId(`clipplayer-pad-${idx}`).click();
  await page.waitForFunction(
    ({ lane, slot }) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: { playing?: unknown[] } }> };
      };
      return w.__patch?.nodes?.['cp']?.data?.playing?.[lane] === slot;
    },
    { lane, slot },
    { timeout: 6000 },
  );
  // Gate on the transport: wait until the lane has actually stepped.
  await waitForSoundingStep(page, CP, 3, { key: `currentStep:${lane}`, timeoutMs: 8000 });
}

/** Select one page of the clip player's RAILED face.
 *
 * ⚠ THE ARM ROW IS ON THE `rec` PAGE (the Audio Recorder tab; it was on
 * `channels` before the five-tab face). The face is tabbed (`face.tabbed`,
 * owner P0 2026-09-04) and renders exactly ONE band; the others are
 * `display:none`, so `clipplayer-auto-arm-N` resolves to a real element with a
 * 0×0 box and the click waits out the whole test budget instead of failing on a
 * missing selector. The `aria-selected` wait is the state the band swap
 * commits. */
async function showClipPage(page: Page, pageId: 'play' | 'edit' | 'rec' | 'arrange' | 'setup') {
  const tab = page.getByTestId('dock-full-view').getByTestId(`faceplate-tab-${pageId}`);
  await tab.click();
  await expect(tab, `the ${pageId} page opens`).toHaveAttribute('aria-selected', 'true');
}

/** ARM lane `lane` from the face's per-lane ◉ (the dock arm row). */
async function armLaneViaCard(page: Page, lane: number): Promise<void> {
  await openCpDock(page);
  await showClipPage(page, 'rec');
  await page.getByTestId(`clipplayer-auto-arm-${lane}`).click();
}

/** A module's fader locator (VCA Base). */
function vcaBase(page: Page, vcaId: string) {
  return page.locator(`.svelte-flow__node[data-id="${vcaId}"]`).getByTestId('control-base');
}

/** Assign MODULE `vcaId` to automation LANE `lane` via the real MODULE context
 *  menu: right-click the module CARD → "Assign automation only" → channel N.
 *  ("Assign automation only" assigns the lane WITHOUT the clip/mixer auto-wiring
 *  the unified "Assign to channel" also does — this spec tests automation in
 *  isolation.) */
async function assignModuleViaMenu(page: Page, vcaId: string, lane: number): Promise<void> {
  const node = page.locator(`.svelte-flow__node[data-id="${vcaId}"]`);
  // Right-click the tile's KIND row — the shell's module-menu target (a
  // control right-click opens the per-control MIDI menu instead).
  await node.locator('.tile-kind').click({ button: 'right' });
  const trigger = page.getByTestId('ctx-assign-auto-only');
  await expect(trigger).toBeVisible();
  await trigger.click(); // expand the channel panel
  await page.getByTestId(`ctx-assign-auto-only-${lane}`).click();
  await expect(trigger).toBeHidden();
}

/** Remove MODULE `vcaId`'s assignment via the module menu. */
async function removeModuleAssignmentViaMenu(page: Page, vcaId: string): Promise<void> {
  const node = page.locator(`.svelte-flow__node[data-id="${vcaId}"]`);
  await node.locator('.tile-kind').click({ button: 'right' });
  const remove = page.getByTestId('ctx-automation-remove');
  await expect(remove).toBeVisible();
  await remove.click();
  await expect(remove).toBeHidden();
}

/** UI-CAN'T-LIE (module border): the assigned MODULE's node WRAPPER carries the
 *  auto-lane-assigned class; returns its computed outline colour, or null. */
async function moduleBorder(page: Page, moduleId: string): Promise<string | null> {
  return page.evaluate((id) => {
    const el = document.querySelector(`.svelte-flow__node[data-id="${id}"]`);
    if (!el || !el.classList.contains('auto-lane-assigned')) return null;
    return getComputedStyle(el as HTMLElement).outlineColor;
  }, moduleId);
}

/** A left-button pointer grab of a VCA Base fader that stays HELD (pointer DOWN,
 *  not released) — fires the screen touch-suspend seam and holds the override
 *  until `releaseFader` (the override releases on physical pointer-UP, NOT the
 *  loop wrap). */
async function grabFaderHold(page: Page, vcaId: string): Promise<void> {
  const fader = vcaBase(page, vcaId);
  await fader.scrollIntoViewIfNeeded();
  await fader.hover();
  const box = await fader.boundingBox();
  if (!box) throw new Error(`grabFaderHold: no bounding box for ${vcaId}`);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - box.height * 0.35, { steps: 5 });
}
/** Release a held fader grab (pointer-UP) → the override ends, playback resumes. */
async function releaseFader(page: Page): Promise<void> {
  await page.mouse.up();
}

async function installSimMidi(page: Page): Promise<void> {
  await page.waitForFunction(
    () => typeof (globalThis as unknown as { __midiTestInstall?: () => boolean }).__midiTestInstall === 'function',
  );
  await page.evaluate(() => (globalThis as unknown as { __midiTestInstall: () => boolean }).__midiTestInstall());
}
/** MIDI-learn a VCA Base fader to a CC (binds the CC → param; does NOT assign
 *  automation). The first inject completes the learn binding. */
async function midiLearn(page: Page, vcaId: string, cc: number): Promise<void> {
  await vcaBase(page, vcaId).click({ button: 'right' });
  const menu = page.getByTestId('control-context-menu');
  await expect(menu).toBeVisible();
  await menu.getByTestId('ctx-midi-learn').click();
  await injectCc(page, 1, cc, 64); // bind
  await expect(menu).toBeHidden();
}

/** Sweep a bound CC (0..127) for `ms`. Each inject DRIVES the param AND fires
 *  notifyAutomationTouch — the exact seam a screen drag uses — so while its
 *  module's lane is armed the touched param records (record-while-touched).
 *
 *  ⚠ #1569, THIRD OCCURRENCE — the beat lives IN THE PAGE. The runner-side
 *  version (one `page.evaluate` round trip per message + `waitForTimeout(60)`)
 *  raced the IN-PAGE `CC_SETTLE_MS = 200` idle-release: on a loaded shard the
 *  measured per-inject gap was 231.6–616.8 ms (every gap, all four failing CI
 *  attempts of runs 34001881396 / 34000971132), so EVERY message was an
 *  isolated sub-settle grab whose store value never moved — each pass entry
 *  froze at maxDev = 0 and died at the recorder's `MOVE_EPS` no-op-touch gate.
 *  Zero events, while the lane stayed armed/playing/assigned and the ENGINE
 *  (fed by the per-message transient leg) showed full spread — four passing
 *  controls around a silent recorder. `holdCcUntilReleased` above and
 *  `sampleSpread` were both moved in-page for the same disease; this helper
 *  had been missed. In-page, a 60 ms beat structurally outpaces the 200 ms
 *  settle: if the page's main thread stalls, both clocks stall together and
 *  the race cannot re-open. */
async function sweepCc(page: Page, cc: number, ms: number): Promise<void> {
  await page.evaluate(
    ({ cc, ms }) =>
      new Promise<void>((resolve) => {
        const inject = (globalThis as unknown as {
          __midiTestInject: (c: number, cc: number, v: number) => boolean;
        }).__midiTestInject;
        const start = performance.now();
        const beat = () => {
          const elapsed = performance.now() - start;
          if (elapsed >= ms) {
            resolve();
            return;
          }
          const t = elapsed / ms;
          const v = Math.round(64 + 58 * Math.sin(t * Math.PI * 2 * 2));
          inject(1, cc, Math.max(0, Math.min(127, v)));
          setTimeout(beat, 60);
        };
        beat();
      }),
    { cc, ms },
  );
}

/** Keep a bound CC HOT at a CONSTANT value (re-inject every ~50 ms) UNTIL the
 *  caller RELEASES it — the MIDI analogue of holding a fader down. The stream
 *  stays `active`, so the ~200 ms CC-idle release never fires and the automation
 *  override holds. Starts immediately and runs CONCURRENTLY; sample the held
 *  param, then `await release()`.
 *
 *  WHY A STOP SIGNAL AND NOT A DURATION (measured 2026-07): this used to hold
 *  for a fixed 1800 ms of WALL CLOCK, which made "the twist is still hot" a RACE
 *  — every step after it (a `toBeVisible()` with a 5 s default budget, a 220 ms
 *  settle, then two 6×70 ms samples) had to finish inside that window or the CC
 *  went idle, the override released, and the param resumed following the
 *  envelope mid-sample. Warm margin was thin: the `vb` sample finished at
 *  +1176 ms of the 1800 ms. Injecting only the pre-sample latency CI load adds
 *  reproduced CI's exact failure as a clean dose-response (`vaHeld.spread`,
 *  threshold < 0.08): +0 ms → 0.000 pass, +1400 ms → 0.141 fail, +2400 ms →
 *  0.408 fail, +3000 ms → 0.340 fail; CI observed 0.6027. Growing 1800 → N
 *  would only move the cliff AND add fixed wall time to every green run; a stop
 *  signal makes the invariant STRUCTURAL — the CC is hot for exactly as long as
 *  the test needs it, however slow the machine is — and releases immediately
 *  when done, so the healthy path gets FASTER (it no longer waits out the
 *  ~600 ms remainder of the fixed hold). */
/** ⚠ #1569: the first stop-signal version of this kept the KEEPALIVE on the
 *  PLAYWRIGHT side — one cross-process round trip per 50 ms beat. The CC-idle
 *  release (CC_SETTLE_MS = 200) is an IN-PAGE timer, so runner-side load (ten
 *  parallel CI shards) stretched the injector's beat past 200 ms while the
 *  settle timer ran on time: the override released mid-window and the "held"
 *  param followed the envelope again (observed spread 0.63–0.69 vs the 0.08
 *  band, twice in 25 runs). The keepalive now lives IN THE PAGE, same clock
 *  domain as the settle timer: while the page runs timers at all, a 50 ms
 *  beat structurally outpaces a 200 ms settle; if the page's main thread
 *  stalls, both stall together and the race cannot re-open. */
async function holdCcUntilReleased(
  page: Page,
  channel: number,
  cc: number,
  value: number,
): Promise<{ release: () => Promise<void> }> {
  await page.evaluate(
    ({ channel, cc, value }) => {
      const w = globalThis as unknown as {
        __midiTestInject: (c: number, cc: number, v: number) => boolean;
        __e2eCcHold?: { stop: () => void };
      };
      w.__e2eCcHold?.stop(); // never stack two holds
      const id = setInterval(() => {
        w.__midiTestInject(channel, cc, value);
      }, 50);
      w.__e2eCcHold = { stop: () => clearInterval(id) };
    },
    { channel, cc, value },
  );
  return {
    release: async () => {
      await page.evaluate(() => {
        const w = globalThis as unknown as { __e2eCcHold?: { stop: () => void } };
        w.__e2eCcHold?.stop();
        delete w.__e2eCcHold;
      });
    },
  };
}

async function injectCc(page: Page, channel: number, cc: number, value: number): Promise<void> {
  await page.evaluate(
    ({ channel, cc, value }) =>
      (globalThis as unknown as { __midiTestInject: (c: number, cc: number, v: number) => boolean }).__midiTestInject(
        channel,
        cc,
        value,
      ),
    { channel, cc, value },
  );
}

// Envelopes over CLIP_LEN steps that give a clear playback spread / range split.
const ENV_UP: SeedTrack['events'] = [
  { step: 0, value: 0.05 },
  { step: 4, value: 0.95 },
  { step: 7, value: 0.1 },
];
const ENV_DOWN: SeedTrack['events'] = [
  { step: 0, value: 0.95 },
  { step: 4, value: 0.05 },
  { step: 7, value: 0.9 },
];
// A's envelope stays HIGH (0.6..0.95); B's stays LOW (0.05..0.3) — so which
// clip's automation owns the param is legible from the value range.
const ENV_HIGH: SeedTrack['events'] = [
  { step: 0, value: 0.7 },
  { step: 4, value: 0.95 },
  { step: 7, value: 0.6 },
];
const ENV_LOW: SeedTrack['events'] = [
  { step: 0, value: 0.2 },
  { step: 4, value: 0.05 },
  { step: 7, value: 0.3 },
];

// ── Case 1: the full owner workflow — assign MODULE → arm LANE → twist ───────

// ⏸ FLAKE-PARK #1847 — parked with `test.fixme`; the body and its assertions are UNCHANGED.
// NONDETERMINISM: 26 recovered-on-retry observation(s) across 26 SHA(s) / 10 branch(es) in the
// 96 h CI census to 2026-08-18 — never a hard failure, so every one of those jobs reported SUCCESS.
// LOST WHILE PARKED: the owner-locked FINAL per-clip automation model end to end — module-level assign, per-lane arm, record-while-twisting, the negative leg that an UNASSIGNED module records nothing, and that the note clip is left untouched.
// Re-enable only on a root cause (#1847); "it passes now" is not one.
test.fixme('module-assign + per-lane arm: right-click module → lane 1 (card border) → arm lane → record while twisting → unassigned module records nothing → disarm → playback; note clip untouched', { annotation: { type: 'fixme', description: 'FLAKE-PARK #1847 — nondeterministic on CI: 26 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused' } }, async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'va', type: 'vca', position: { x: 460, y: 80 }, domain: 'audio', params: { base: 0.2 } },
    { id: 'vb', type: 'vca', position: { x: 460, y: 340 }, domain: 'audio', params: { base: 0.8 } },
  ]);
  await ensureTransportRunning(page);
  await installSimMidi(page);
  await openCpDock(page);

  // A note clip in lane 0, slot 0 (its sibling automation starts empty).
  await seedClip(page, IDX_L0S0, { len: CLIP_LEN });
  const noteBefore = await noteClipSnapshot(page, IDX_L0S0);

  // ASSIGN the MODULE va → lane 1 via the REAL module context menu (lane
  // index 0 = "1").
  await assignModuleViaMenu(page, 'va', 0);
  // UI-CAN'T-LIE (assignment cue): the MODULE'S CARD gets a thin border in the
  // lane's colour (at the shared node wrapper), and the lane-0 chip reads 1.
  await expect.poll(async () => moduleBorder(page, 'va'), { timeout: 4000 }).not.toBeNull();
  const border = await moduleBorder(page, 'va');
  // Lane 0's default channel colour is hsl(0,70%,50%) = #d92626 = rgb(217,38,38).
  expect(border, 'border colour === the assigned lane’s colour').toBe('rgb(217, 38, 38)');
  // The face's ASSIGNED lamp lights (the card's per-lane count chip died with
  // the readout ruling); the count itself is the synced autoAssign map.
  await expect(page.getByTestId(`clipplayer-auto-assigned-${CP}`)).toHaveAttribute('data-lit', '1');
  expect(
    await page.evaluate(() => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, { data?: { autoAssign?: Record<string, number> } }> } };
      return w.__patch.nodes['cp']?.data?.autoAssign ?? {};
    }),
  ).toEqual({ va: 0 });
  // The UNASSIGNED module has no border.
  expect(await moduleBorder(page, 'vb')).toBeNull();

  // Bind BOTH faders to CCs so scripted "moves" fire the real touch seam.
  await midiLearn(page, 'va', 21);
  await midiLearn(page, 'vb', 22);

  // LAUNCH the clip + ARM LANE 0 (the per-lane ◉ next to its RATE control),
  // then MOVE the assigned module's control across ≥2 loops — the lane punches
  // in at ITS clip's own wrap and overdubs.
  await launchClip(page, IDX_L0S0, 0);
  await armLaneViaCard(page, 0);
  // UI-CAN'T-LIE (arm light): the per-lane ◉ mirrors data.automation.lanes[0].
  await expect(page.getByTestId('clipplayer-auto-arm-0')).toHaveAttribute('aria-pressed', 'true');
  expect(await isLaneArmed(page, 0)).toBe(true);
  expect(await isLaneArmed(page, 1), 'only lane 0 armed').toBe(false);
  // Twist BOTH modules' controls — assigned va records; unassigned vb must not.
  const vbSweep = sweepCc(page, 22, 3500);
  await sweepCc(page, 21, 3500);
  await vbSweep;

  // A pass COMMITTED into the PLAYING clip's sibling auto record (per-key)
  // while STILL ARMED (continuous overdub — no auto-stop).
  await expect
    .poll(async () => (await readAutoEvents(page, IDX_L0S0, 'va::base')).length, { timeout: 12000 })
    .toBeGreaterThan(1);
  expect(await isLaneArmed(page, 0), 'continuous overdub — still armed after a commit').toBe(true);

  // MODULE SCOPE: the unassigned module's touched control recorded NOTHING.
  expect(await readAutoEvents(page, IDX_L0S1, 'vb::base')).toEqual([]);
  expect(
    (await readAutoTrackKeys(page, IDX_L0S0)).filter((k) => k.startsWith('vb')),
    'unassigned module recorded nothing',
  ).toEqual([]);

  // THE HEADLINE INVARIANT: the NOTE clip at clips[k] is BYTE-IDENTICAL — the
  // recording session never touched the note key (disjoint CRDT scopes).
  expect(await noteClipSnapshot(page, IDX_L0S0), 'note clip untouched by recording').toBe(noteBefore);

  // DISARM (manual stop = press the lane's ◉ again).
  await armLaneViaCard(page, 0);
  expect(await isLaneArmed(page, 0), 'disarmed after the second press').toBe(false);
  await expect(page.getByTestId('clipplayer-auto-arm-0')).toHaveAttribute('aria-pressed', 'false');

  // PLAYBACK now drives the param WITHOUT user input — assert it varies.
  const { spread } = await sampleSpread(page, 'va', 'base');
  expect(spread, 'automation playback varies the param over a loop').toBeGreaterThan(0.15);

  // CARRIER DOT: the recorded clip's pad marks that it carries automation.
  await expect(page.getByTestId(`clipplayer-pad-${IDX_L0S0}`)).toHaveAttribute('data-auto', '1');

  // REMOVE the assignment (module menu) → the border clears (the chip drops to
  // 0); the recorded automation keeps playing (assignment gates RECORD only).
  await removeModuleAssignmentViaMenu(page, 'va');
  await expect.poll(async () => moduleBorder(page, 'va'), { timeout: 4000 }).toBeNull();
  await expect(page.getByTestId(`clipplayer-auto-assigned-${CP}`)).toHaveAttribute('data-lit', '0');
  // The recorded envelopes SURVIVE the un-assignment (remove ≠ clear).
  expect((await readAutoEvents(page, IDX_L0S0, 'va::base')).length).toBeGreaterThan(1);

  // CLEAR RECORDED AUTOMATION (the per-CONTROL delete affordance): right-click
  // the control → clear → the envelopes are gone and the carrier dot clears.
  await vcaBase(page, 'va').click({ button: 'right' });
  const menu = page.getByTestId('control-context-menu');
  await expect(menu).toBeVisible();
  await menu.getByTestId('ctx-automation-clear').click();
  await expect(menu).toBeHidden();
  await expect
    .poll(async () => (await readAutoEvents(page, IDX_L0S0, 'va::base')).length, { timeout: 4000 })
    .toBe(0);
  await expect(page.getByTestId(`clipplayer-pad-${IDX_L0S0}`)).not.toHaveAttribute('data-auto', '1');
});

// ── Case 2: clip-switch swaps automation WITH the clip ───────────────────────

test('per-clip automation: switching clips in a lane swaps to the NEW clip’s own envelope (each clip carries its own)', async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'va', type: 'vca', position: { x: 460, y: 80 }, domain: 'audio', params: { base: 0.5 } },
  ]);
  await ensureTransportRunning(page);
  // TWO clips in lane 0: slot 0 carries a HIGH envelope, slot 1 a LOW one.
  await seedClip(page, IDX_L0S0, { tracks: [{ nodeId: 'va', paramId: 'base', events: ENV_HIGH }] });
  await seedClip(page, IDX_L0S1, { tracks: [{ nodeId: 'va', paramId: 'base', events: ENV_LOW }] });

  // Launch clip A → its envelope drives va HIGH.
  await launchClip(page, IDX_L0S0, 0, 0);
  await expect
    .poll(async () => (await sampleSpread(page, 'va', 'base', 8, 60)).vals.every((v) => v > 0.5), {
      timeout: 8000,
    })
    .toBe(true);

  // Launch clip B (same lane) → the automation SWAPS with the clip: va now
  // rides B's LOW envelope (values < 0.35), never stuck at A's high values.
  await page.getByTestId(`clipplayer-pad-${IDX_L0S1}`).click();
  await page.waitForFunction(
    () => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: { playing?: unknown[] } }> };
      };
      return w.__patch?.nodes?.['cp']?.data?.playing?.[0] === 1;
    },
    undefined,
    { timeout: 10000 },
  );
  await page.waitForTimeout(500); // past the switch seam (glide is ~12ms)
  const after = await sampleSpread(page, 'va', 'base', 10, 70);
  expect(Math.max(...after.vals), 'B’s LOW envelope owns the param after the switch').toBeLessThan(0.45);
});

// ── Case 3: MULTI-LANE — two clips in two lanes, each with its own automation ─

test('per-clip automation: two lanes drive two params independently from their own clips', async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'va', type: 'vca', position: { x: 460, y: 60 }, domain: 'audio', params: { base: 0.2 } },
    { id: 'vb', type: 'vca', position: { x: 460, y: 300 }, domain: 'audio', params: { base: 0.8 } },
  ]);
  await ensureTransportRunning(page);
  await seedClip(page, IDX_L0S0, { tracks: [{ nodeId: 'va', paramId: 'base', events: ENV_UP }] });
  await seedClip(page, IDX_L1S0, { tracks: [{ nodeId: 'vb', paramId: 'base', events: ENV_DOWN }] });
  await launchClip(page, IDX_L0S0, 0);
  await launchClip(page, IDX_L1S0, 1);

  // Both params ride their OWN lane's clip envelope, independently.
  const va = await sampleSpread(page, 'va', 'base');
  const vb = await sampleSpread(page, 'vb', 'base');
  expect(va.spread, 'lane 0’s clip drives va').toBeGreaterThan(0.15);
  expect(vb.spread, 'lane 1’s clip drives vb').toBeGreaterThan(0.15);
  const diverge = await sampleDivergence(page, 'va', 'vb', 'base');
  expect(diverge, 'the two envelopes differ (independent lanes)').toBeGreaterThan(0.1);
});

// ── Case 4: screen touch suspends only the grabbed param ─────────────────────

test('per-clip automation: grabbing an on-screen fader suspends only its playback until RELEASE; the other keeps playing', async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'va', type: 'vca', position: { x: 460, y: 60 }, domain: 'audio', params: { base: 0.2 } },
    { id: 'vb', type: 'vca', position: { x: 460, y: 300 }, domain: 'audio', params: { base: 0.8 } },
  ]);
  await ensureTransportRunning(page);
  await seedClip(page, IDX_L0S0, {
    tracks: [
      { nodeId: 'va', paramId: 'base', events: ENV_UP },
      { nodeId: 'vb', paramId: 'base', events: ENV_DOWN },
    ],
  });
  await launchClip(page, IDX_L0S0, 0);

  // Both driven by playback.
  expect((await sampleSpread(page, 'va', 'base')).spread).toBeGreaterThan(0.15);
  expect((await sampleSpread(page, 'vb', 'base')).spread).toBeGreaterThan(0.15);

  // GRAB va's fader (screen) and HOLD it down → suspend ONLY va. The override
  // holds until the physical RELEASE, NOT the loop wrap. The indicator lights.
  await grabFaderHold(page, 'va');
  await expect(page.getByTestId(`clipplayer-auto-override-${CP}`)).toBeEnabled();
  await page.waitForTimeout(220); // let va settle to the grabbed value

  // WHILE STILL HELD (across at least one loop wrap): va stays held, vb still plays.
  const vaHeld = await sampleSpread(page, 'va', 'base');
  const vbLive = await sampleSpread(page, 'vb', 'base');
  expect(vaHeld.spread, 'grabbed param no longer follows the envelope (held across the wrap)').toBeLessThan(0.08);
  expect(vbLive.spread, 'the OTHER param keeps playing (per-param suspension)').toBeGreaterThan(0.15);

  // RELEASE (pointer-up) → the override ends, indicator clears, va resumes playback.
  await releaseFader(page);
  await expect(page.getByTestId(`clipplayer-auto-override-${CP}`)).toBeDisabled();
  expect((await sampleSpread(page, 'va', 'base')).spread, 'va resumes after release').toBeGreaterThan(0.15);
});

// ── Case 5: param-jump policy — HOLD-LAST-VALUE on stop, no snap ──────────────

// An envelope that stays HIGH the whole loop (all values ≫ the VCA's 0.2 default
// and ≫ 0) — so the held value after a stop is unambiguously the last automated
// value, never a snap to default/zero.
const ENV_HELD_HIGH: SeedTrack['events'] = [
  { step: 0, value: 0.6 },
  { step: 4, value: 0.95 },
  { step: 7, value: 0.7 },
];

test('per-clip automation: on stop the param HOLDS its last automated value — no snap to default/zero', async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'va', type: 'vca', position: { x: 460, y: 80 }, domain: 'audio', params: { base: 0.2 } },
  ]);
  await ensureTransportRunning(page);
  await seedClip(page, IDX_L0S0, {
    tracks: [{ nodeId: 'va', paramId: 'base', events: ENV_HELD_HIGH }],
  });
  await launchClip(page, IDX_L0S0, 0);

  // Playback drives the param HIGH (well above the 0.2 default) and it varies.
  const playing = await sampleSpread(page, 'va', 'base');
  expect(playing.spread, 'automation playback varies the param').toBeGreaterThan(0.15);
  expect(Math.max(...playing.vals), 'driven to the high envelope').toBeGreaterThan(0.55);

  // STOP lane 0 → the clip stops driving its params. Hold-last-value pins each
  // at its deterministic last envelope value (cancels the ghost tail). Setting
  // playing[0]=null is the real lane-stop seam: the tick adopts it and the
  // stop-detect holds the value.
  await page.evaluate(() => {
    const w = globalThis as unknown as {
      __ydoc: { transact: (fn: () => void) => void };
      __patch: { nodes: Record<string, { data?: { playing?: (number | null)[] } }> };
    };
    w.__ydoc.transact(() => {
      const d = w.__patch.nodes['cp'].data!;
      const playing = (Array.isArray(d.playing) ? d.playing.slice() : []) as (number | null)[];
      playing[0] = null;
      d.playing = playing;
    });
  });
  await page.waitForTimeout(400); // let the stop tick adopt + fire hold-last-value

  // The param HOLDS a high value — NOT snapped to the 0.2 default, NOT to 0 — and
  // stays STABLE (no ghost-tail drift). This is the no-jump guarantee.
  const held = await sampleSpread(page, 'va', 'base', 8, 60);
  expect(Math.min(...held.vals), 'holds the last automated value, not the 0.2 default / 0')
    .toBeGreaterThan(0.5);
  expect(held.spread, 'held value is stable (no ghost-tail drift after stop)').toBeLessThan(0.1);
});

// ── Case 6: MIDI twist suspends only the twisted param (same seam) ───────────

// ⏸ FLAKE-PARK #1847 — parked with `test.fixme`; the body and its assertions are UNCHANGED.
// NONDETERMINISM: 4 recovered-on-retry observation(s) across 2 SHA(s) / 2 branch(es) in the
// 96 h CI census to 2026-08-18 — never a hard failure, so every one of those jobs reported SUCCESS.
// LOST WHILE PARKED: the live-grab suspension rule — a MIDI CC on an automated param suspends THAT param only, and playback resumes when the twist idles; a broken scope here means one knob freezes the whole lane.
// Re-enable only on a root cause (#1847); "it passes now" is not one.
test.fixme('per-clip automation: a MIDI CC on an automated param suspends only that param until the twist idles; CC-idle resumes', { annotation: { type: 'fixme', description: 'FLAKE-PARK #1847 — nondeterministic on CI: 4 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused' } }, async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'va', type: 'vca', position: { x: 460, y: 60 }, domain: 'audio', params: { base: 0.2 } },
    { id: 'vb', type: 'vca', position: { x: 460, y: 300 }, domain: 'audio', params: { base: 0.8 } },
  ]);
  await ensureTransportRunning(page);
  await installSimMidi(page);
  await seedClip(page, IDX_L0S0, {
    tracks: [
      { nodeId: 'va', paramId: 'base', events: ENV_UP },
      { nodeId: 'vb', paramId: 'base', events: ENV_DOWN },
    ],
  });
  await launchClip(page, IDX_L0S0, 0);

  // Both driven by playback.
  expect((await sampleSpread(page, 'va', 'base')).spread).toBeGreaterThan(0.15);
  expect((await sampleSpread(page, 'vb', 'base')).spread).toBeGreaterThan(0.15);

  // MIDI-learn va's Base fader to CC 21, then HOLD it hot at a constant value: the
  // CC binds + drives + suspends automation for va through the SAME
  // notifyAutomationTouch seam. The override holds WHILE the twist is active and
  // releases on the CC-idle timeout (the MIDI analogue of pointer-up), NOT the
  // loop wrap — so we keep the stream hot to observe the held state.
  await vcaBase(page, 'va').click({ button: 'right' });
  const menu = page.getByTestId('control-context-menu');
  await expect(menu).toBeVisible();
  await menu.getByTestId('ctx-midi-learn').click();
  await injectCc(page, 1, 21, 105); // binds + drives va toward ~0.83, suspends automation
  // Hold it hot until WE let go (concurrent) — the CC stays active for exactly
  // as long as the sampling below takes, however slow the machine is, so "the
  // override is still held" is structural rather than a wall-clock race.
  const twist = await holdCcUntilReleased(page, 1, 21, 105);
  await expect(page.getByTestId(`clipplayer-auto-override-${CP}`)).toBeEnabled();
  await page.waitForTimeout(220);

  const vaHeld = await sampleSpread(page, 'va', 'base', 6, 70);
  const vbLive = await sampleSpread(page, 'vb', 'base', 6, 70);
  await twist.release(); // only NOW let the twist stop → the CC stream goes idle
  expect(
    vaHeld.spread,
    `MIDI-twisted param no longer follows the envelope (held while hot) — ` +
      `sampled vals [${vaHeld.vals.map((v) => v.toFixed(3)).join(', ')}] (units: param value)`,
  ).toBeLessThan(0.08);
  expect(vaHeld.vals.at(-1) ?? 0, 'held near the CC value, not the envelope').toBeGreaterThan(0.6);
  expect(vbLive.spread, 'the OTHER param keeps playing (per-param suspension)').toBeGreaterThan(0.15);

  // CC-IDLE RELEASE → after the settle timeout the override ends automatically and
  // va resumes being driven by automation (no manual re-enable needed).
  await expect(page.getByTestId(`clipplayer-auto-override-${CP}`)).toBeDisabled({ timeout: 4000 });
  expect((await sampleSpread(page, 'va', 'base')).spread, 'va resumes after the twist idles').toBeGreaterThan(0.15);
});

// ── Case 8: SCENE DUPLICATE carries the automation with the clips ────────────
// The perform gesture the lifecycle fix exists for: copying a scene to another
// slot must carry each clip's envelopes (the envelope belongs to the clip).
// Driven through the REAL single-unit Launchpad sim (shift palette → COPY a
// scene → PASTE it at another slot).

const CC_SHIFT = 98; // the single-unit shift top-row CC — MOMENTARY HOLD (no latch)
const CC_VIEW_GRID = 92; // the permanent top-row GRID view button
const SCENE_CC = [89, 79, 69, 59, 49, 39, 29, 19] as const; // scene idx 0..7
const CC_G_COPY = SCENE_CC[0]; // grid-shift palette: COPY = scene index 0
const CC_G_PASTE = SCENE_CC[1]; // PASTE = scene index 1
// The lane-8 arm pad: the 8×8 pad DIRECTLY BELOW the SHFT button — topmost grid
// row (bottom-origin y = LP_HEIGHT-1 = 7), rightmost column (x = LP_WIDTH-1 = 7).
// While SHIFT is held, tapping it toggles lane 8's arm (see launchpad-map
// LANE8_ARM_PAD / isLane8ArmPad). Lane 8's own top button IS the shift button,
// so lane 8 borrows the pad beneath it.
const LANE8_ARM_PAD = { x: 7, y: 7 } as const;

interface SingleLaunchpad {
  /** Send a top-row CC. No value ⇒ tap (press 127 + release 0); a value ⇒ that
   *  raw level (127 = press/hold, 0 = release) — the momentary-hold model. */
  ccTap: (cc: number, v?: number) => Promise<void>;
  /** Tap an 8×8 PAD (press + release) on the lone device, routed by the active
   *  view — the launchpad pad path (NOT the card DOM). */
  padTap: (x: number, y: number) => Promise<void>;
}

async function installSingleLaunchpad(page: Page): Promise<SingleLaunchpad> {
  const installed = await page.evaluate(async (id) => {
    const w = globalThis as unknown as { __launchpadTestInstallSingle?: (id: string) => Promise<boolean> };
    if (!w.__launchpadTestInstallSingle) return false;
    return await w.__launchpadTestInstallSingle(id);
  }, CP);
  expect(installed, 'single-unit Launchpad install hook present (VITE_E2E_HOOKS)').toBe(true);
  const ccTap = async (cc: number, v?: number) => {
    await page.evaluate(
      ({ cc, v }) => {
        const s = (globalThis as unknown as { __launchpadSingleSim?: { cc: (cc: number, v: number) => void } })
          .__launchpadSingleSim!;
        if (v === undefined) {
          s.cc(cc, 127);
          s.cc(cc, 0);
        } else {
          s.cc(cc, v);
        }
      },
      { cc, v },
    );
  };
  const padTap = async (x: number, y: number) => {
    await page.evaluate(
      ({ x, y }) => {
        const s = (globalThis as unknown as {
          __launchpadSingleSim?: { press: (x: number, y: number) => void; release: (x: number, y: number) => void };
        }).__launchpadSingleSim!;
        s.press(x, y);
        s.release(x, y);
      },
      { x, y },
    );
  };
  return { ccTap, padTap };
}

test('per-clip automation: scene-duplicate (Launchpad copy/paste) carries the automation with the clips', async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'va', type: 'vca', position: { x: 460, y: 80 }, domain: 'audio', params: { base: 0.2 } },
  ]);
  await openCpDock(page);
  // Scene 0: a clip in lane 0 carrying an envelope.
  await seedClip(page, IDX_L0S0, { tracks: [{ nodeId: 'va', paramId: 'base', events: ENV_UP }] });

  // Install the simulated single-unit Launchpad bound to this player.
  const { ccTap } = await installSingleLaunchpad(page);

  // The install hook boots in CLIP view — flip to GRID (the copy/paste home).
  await ccTap(CC_VIEW_GRID);
  await page.waitForFunction(() =>
    (globalThis as unknown as { __launchpadSingleSim?: { state: () => { singleView?: string } } })
      .__launchpadSingleSim?.state().singleView === 'grid',
  );

  // COPY scene 0: HOLD shift → arm COPY (while held) → release shift (COPY arm is
  // STICKY, survives the release) → tap scene 0 (no shift) as the copy source.
  await ccTap(CC_SHIFT, 127);
  await ccTap(CC_G_COPY);
  await ccTap(CC_SHIFT, 0);
  await ccTap(SCENE_CC[0]);
  // PASTE at scene 3: HOLD shift → arm PASTE (while held) → release (sticky) →
  // tap scene 3 (no shift) as the paste target.
  await ccTap(CC_SHIFT, 127);
  await ccTap(CC_G_PASTE);
  await ccTap(CC_SHIFT, 0);
  await ccTap(SCENE_CC[3]);

  // The clip landed at slot 3 (lane 0 → flat index 3) WITH its automation.
  const IDX_L0S3 = 3;
  await expect
    .poll(async () => (await readAutoEvents(page, IDX_L0S3, 'va::base')).length, { timeout: 6000 })
    .toBeGreaterThan(1);
  expect(await readAutoEvents(page, IDX_L0S3, 'va::base')).toEqual(
    await readAutoEvents(page, IDX_L0S0, 'va::base'), // copied, source intact
  );
  // Both pads mark as carriers.
  await expect(page.getByTestId(`clipplayer-pad-${IDX_L0S0}`)).toHaveAttribute('data-auto', '1');
  await expect(page.getByTestId(`clipplayer-pad-${IDX_L0S3}`)).toHaveAttribute('data-auto', '1');
  // Launching the DUPLICATE drives the param from ITS own envelope.
  await ensureTransportRunning(page);
  await launchClip(page, IDX_L0S3, 0, 3);
  const { spread } = await sampleSpread(page, 'va', 'base');
  expect(spread, 'the duplicated clip’s automation plays').toBeGreaterThan(0.15);
});

// ── Case 9: LAUNCHPAD per-lane ARM — HOLD SHIFT+top-row + the pad below SHFT ──

test('launchpad per-lane arm: HOLD SHIFT+top-row toggles a lane (view untouched), HOLD SHIFT + the pad below SHFT toggles lane 8; the card ◉ mirrors', async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'va', type: 'vca', position: { x: 460, y: 80 }, domain: 'audio', params: { base: 0.2 } },
  ]);
  await openCpDock(page);
  await seedClip(page, IDX_L0S0, { assign: { va: 0 } });
  const { ccTap, padTap } = await installSingleLaunchpad(page);
  await ccTap(CC_VIEW_GRID);
  await page.waitForFunction(() =>
    (globalThis as unknown as { __launchpadSingleSim?: { state: () => { singleView?: string } } })
      .__launchpadSingleSim?.state().singleView === 'grid',
  );

  // SHIFT (held) + top-row col 0 (CC 91 — the transport button) → lane 0 arm.
  await ccTap(CC_SHIFT, 127); // press + HOLD shift
  await ccTap(91); // tap col 0 under shift
  await ccTap(CC_SHIFT, 0); // release shift
  await expect.poll(async () => isLaneArmed(page, 0), { timeout: 4000 }).toBe(true);
  // The gesture was CONSUMED: the transport did NOT start (no TIMELORDE here →
  // free-run; assert the view also did not change).
  expect(
    await page.evaluate(() =>
      (globalThis as unknown as { __launchpadSingleSim?: { state: () => { singleView?: string } } })
        .__launchpadSingleSim?.state().singleView,
    ),
    'shift+top-row never fires the button’s normal function',
  ).toBe('grid');
  // The CARD's per-lane ◉ mirrors the same synced state (one data path).
  await expect(page.getByTestId('clipplayer-auto-arm-0')).toHaveAttribute('aria-pressed', 'true');

  // Same gesture again → disarm.
  await ccTap(CC_SHIFT, 127);
  await ccTap(91);
  await ccTap(CC_SHIFT, 0);
  await expect.poll(async () => isLaneArmed(page, 0), { timeout: 4000 }).toBe(false);
  await expect(page.getByTestId('clipplayer-auto-arm-0')).toHaveAttribute('aria-pressed', 'false');

  // LANE 8 = HOLD SHIFT + tap the pad DIRECTLY BELOW SHFT (its top button IS the
  // shift button, so lane 8 borrows the pad beneath it — LANE8_ARM_PAD, the
  // topmost 8×8 row, rightmost column). The pad press under the hold is CONSUMED
  // as the lane-8 arm toggle, never a clip launch.
  await ccTap(CC_SHIFT, 127); // press + HOLD shift
  await padTap(LANE8_ARM_PAD.x, LANE8_ARM_PAD.y); // tap the pad below SHFT → arm lane 8
  await ccTap(CC_SHIFT, 0); // release shift
  await expect.poll(async () => isLaneArmed(page, 7), { timeout: 4000 }).toBe(true);
  await expect(page.getByTestId('clipplayer-auto-arm-7')).toHaveAttribute('aria-pressed', 'true');
  // Same gesture again → disarm.
  await ccTap(CC_SHIFT, 127);
  await padTap(LANE8_ARM_PAD.x, LANE8_ARM_PAD.y);
  await ccTap(CC_SHIFT, 0);
  await expect.poll(async () => isLaneArmed(page, 7), { timeout: 4000 }).toBe(false);
  await expect(page.getByTestId('clipplayer-auto-arm-7')).toHaveAttribute('aria-pressed', 'false');
});

// ── Case 10: CV EXCLUSION — a CV cable never records; MIDI does ─────────────

test('CV exclusion: an LFO CV cable driving the assigned module records NOTHING while its lane records; a MIDI twist of the same knob records', async ({ page, rack }) => {
  void rack;
  await spawnPatch(
    page,
    [
      { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
      { id: 'va', type: 'vca', position: { x: 460, y: 80 }, domain: 'audio', params: { base: 0.4 } },
      { id: 'lfo', type: 'lfo', position: { x: 460, y: 340 }, domain: 'audio', params: { rate: 6 } },
    ],
    [
      // The CV cable: the LFO audibly modulates the ASSIGNED module the whole
      // time — performance signal, NEVER recorded as automation.
      {
        id: 'e_cv',
        from: { nodeId: 'lfo', portId: 'phase0' },
        to: { nodeId: 'va', portId: 'cv' },
        sourceType: 'cv',
        targetType: 'cv',
      },
    ],
  );
  await ensureTransportRunning(page);
  await installSimMidi(page);
  await openCpDock(page);

  // Assign MODULE va → lane 0 (seeded — the menu path is covered in case 1),
  // launch, arm the lane.
  await seedClip(page, IDX_L0S0, { assign: { va: 0 } });
  await launchClip(page, IDX_L0S0, 0);
  await armLaneViaCard(page, 0);
  expect(await isLaneArmed(page, 0)).toBe(true);

  // Let the lane record for 2+ full loops (~1 s each) with ONLY the CV cable
  // wiggling the module. No touch fires; readNorm reads the modulation-free
  // store value → NO track may appear.
  //
  // ⚠ I TRIED TO MAKE THIS LEG NON-VACUOUS AND THE ATTEMPT WAS WRONG — WRITTEN
  // DOWN SO THE NEXT PERSON DOES NOT REPEAT IT. `toEqual([])` below is the whole
  // claim ("CV never records") and it passes FOR FREE when nothing happens at
  // all: a dead recorder, a stopped lane, an unbound cable and a working
  // exclusion are one reading. The obvious repair is to prove the CV was
  // actually driving — so I sampled `va.base` across this window and required a
  // spread.
  //
  // IT READ EXACTLY 0.0000 OVER 24 SAMPLES, THREE RUNS OUT OF THREE, LOCALLY —
  // and that is CORRECT BEHAVIOUR, not a defect. CV modulation is transient
  // render state that must never write the store (the
  // cv-modulation-live-store-write discipline), so the param this reads is
  // modulation-FREE by design; this test's own comment two lines up says so
  // ("readNorm reads the modulation-free store value"). A VCA's CV lands on an
  // AudioParam in the audio graph, and there is no seam that reads the summed
  // value back.
  //
  // So the emptiness below cannot be qualified from this side, and the honest
  // record is that it is a WEAK assertion rather than a pretend-strong one. The
  // MIDI half immediately after is the leg with teeth, and it now carries the
  // positive control that this one cannot have.
  //
  // ⚠ AND THE WINDOW ITSELF IS LOAD-BEARING — I deleted it with that failed
  // attempt and the WAITS RATCHET caught it, which is the second time on this
  // branch that ledger has stopped a silent regression. Without the wait the
  // lane has not recorded anything yet, so `toEqual([])` goes from weak to
  // meaningless: it would pass before the recorder had a chance to fail.
  await page.waitForTimeout(3500);
  expect(
    await readAutoTrackKeys(page, IDX_L0S0),
    'CV modulation recorded NOTHING (automation records your hands — screen, MIDI, Electra — never CV)',
  ).toEqual([]);

  // ⚠ THE RECORDER'S OWN PRECONDITIONS, ASSERTED BEFORE THE SWEEP. The CI
  // failure (run 33996525110) is `0 events` with the CC provably driving the
  // param, so the question narrows to WHICH precondition the faceplate path
  // stopped delivering. The recorder needs THREE things and the event count
  // conflates all of them:
  //
  //   * the lane still ARMED with this client as `recorderId` — the arm is a
  //     single-writer claim, and every step since arming has opened panes and
  //     switched pages;
  //   * the lane still PLAYING a clip — the punch-in happens at that clip's
  //     next loop start, so a lane that has stopped records nothing forever;
  //   * a module still ASSIGNED to the lane — assignment gates RECORD.
  //
  // Each is cheap and each names a different defect. Without them a `0` blames
  // "automation recording" when the fault may be that nothing was armed.
  expect(
    await isLaneArmed(page, 0),
    'lane 0 is STILL armed at the moment of the MIDI sweep (the arm is a single-writer claim ' +
      'and the steps since arming have opened panes and switched pages)',
  ).toBe(true);
  expect(
    await page.evaluate(() => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: { playing?: unknown[] } }> };
      };
      return w.__patch?.nodes?.['cp']?.data?.playing?.[0];
    }),
    'lane 0 is STILL playing its clip (the recorder punches in at the next loop start, so a ' +
      'stopped lane can never record)',
  ).toBe(0);

  // Now twist the SAME knob by MIDI (the hand): a track appears.
  await midiLearn(page, 'va', 21);
  //
  // ⚠ THE SWEEP IS MEASURED TOO, AND THIS SPLITS THE ONE FAILURE THAT ACTUALLY
  // HAPPENS. On CI (run 33994221489) this test failed `Expected: > 1 / Received:
  // 0` on BOTH attempts with no timing signature — every step 100-500 ms, ~40
  // poll samples, zero events — while passing locally in 16.1 s. A bare event
  // count cannot say WHICH half broke: "the bound CC never drove the param" and
  // "the param moved but nothing recorded" both read as 0, and only the second
  // is an automation defect.
  //
  // So the param is sampled ACROSS the sweep. A CC that never lands now fails
  // here, by name, naming the binding; only a param that demonstrably moved
  // reaches the event assertion below.
  const sweep = sampleSpread(page, 'va', 'base', 24, 140);
  await sweepCc(page, 21, 3200);
  const swept = await sweep;
  expect(
    swept.spread,
    `the bound CC must drive va.base before "did it record?" is a fair question — ` +
      `saw spread ${swept.spread.toFixed(4)} over ${swept.samples} samples`,
  ).toBeGreaterThan(0.02);
  await expect
    .poll(async () => (await readAutoEvents(page, IDX_L0S0, 'va::base')).length, { timeout: 12000 })
    .toBeGreaterThan(1);
  // …and it is the ONLY track (still no CV ghost).
  expect(await readAutoTrackKeys(page, IDX_L0S0)).toEqual(['va::base']);
  await armLaneViaCard(page, 0); // tidy: disarm
});

// ── Case 7: the WRITING lamp is lit for as long as a lane records ───────────
//
// The five-tab face replaced the deck's REC countdown lamp (lit only on the
// last four beats before a wrap) with a steady WRITING lamp on the Audio
// Recorder tab. This case used to assert the pulse; it now asserts the steady
// lamp: dark before the arm, lit across a whole loop wrap, dark on disarm.

test('per-clip automation: the WRITING lamp is lit for as long as a lane records; disarm clears it', async ({ page, rack }) => {
  void rack;
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'va', type: 'vca', position: { x: 460, y: 80 }, domain: 'audio', params: { base: 0.2 } },
  ]);
  await ensureTransportRunning(page);
  await openCpDock(page);

  // A LONGER clip so a loop is a distinct window: 32 steps on the 1/16 grid
  // ≈ 4s = 8 beats. Assign the MODULE to lane 0 (a lane writes only when it has
  // assigned modules).
  await seedClip(page, IDX_L0S0, { len: 32, assign: { va: 0 } });

  // LAUNCH, and read the lamp DARK before any lane is armed: a lamp stuck lit
  // cannot pass the rest of this case.
  await launchClip(page, IDX_L0S0, 0);
  expect(await writingLampLit(page), 'dark while no lane is armed').toBe('0');
  await watchWritingLamp(page);

  // ARM LANE 0 — the lane punches in and the lamp lights.
  await armLaneViaCard(page, 0);
  expect(await isLaneArmed(page, 0)).toBe(true);
  await expect
    .poll(async () => writingLampLit(page), { message: 'the WRITING lamp lights once the lane punches in', timeout: 12_000 })
    .toBe('1');

  // One whole loop wrap while armed. The old lamp went dark between
  // approaches to a wrap; this one must not, so the only change recorded since
  // the watch began is the one that lit it.
  await waitForLaneWrap(page, 0);
  expect(await writingLampSeen(page), 'lit once and steady across the loop wrap').toEqual(['1']);

  // DISARM → the lamp clears (no stuck light).
  await armLaneViaCard(page, 0);
  expect(await isLaneArmed(page, 0)).toBe(false);
  await expect.poll(async () => writingLampLit(page), { timeout: 4000 }).toBe('0');
});
