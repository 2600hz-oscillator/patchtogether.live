// e2e/tests/tutorial-walkthrough.spec.ts
//
// The tutorial, done for real. One newcomer's path through all thirteen
// slides, in the running app, with the tutorial card open the whole time:
// every menu the slides name is opened by the names they use, every click
// they describe is made, and what each slide says will happen is checked.
//
// The unit test (tutorial.test.ts) proves the words match the registry. This
// proves the STEPS work: a slide can name a real menu item and still describe
// a gesture that does nothing. If the app changes so that a step no longer
// does what its slide says, this fails on that step and names the slide.
//
// Slides are read from TUTORIAL_SLIDES, so a reworded slide is checked as
// reworded; the steps themselves are written here, by hand, on purpose. A
// test that derived its clicks from the text would agree with any text.
//
// E2E_CONTENTION_RENDER — from slide 10 on, this test plays a beat AND draws
// the Lines video module under SwiftShader, for minutes. That token puts it in
// the shard planner's 'render' class (scripts/e2e-contention-scan.mjs), so it
// never shares a shard with the render or parity sweeps. MEASURED, three CI
// runs of shard 2, where the plan had put it beside faces-parity-2 for nearly
// its whole life (the sweep held about two of the shard's four workers):
//   main 50615029657 (fast runner, shard 0.84x its table cost): 230 s, passed;
//   PR #2460 50633220156 (shard 1.36x):                      379 s, flaky;
//   PR #2457 50651889234 (shard 1.29x):                      429 s, flaky.
// It slowed 1.4-1.7x MORE than the shard it ran on, every time. The flaky
// attempt's trace: the click on the "lines" menu item took 10 s and one read
// of the rack took 3.6 s, so the 5 s wait for the module saw about one check.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { applyCpuThrottle } from '../_helpers/cpu-throttle';
import { subSlug } from '../../packages/web/src/lib/ui/module-categories';
import { TUTORIAL_PICKS, TUTORIAL_SLIDES, type MenuPick } from '../../packages/web/src/lib/ui/help/tutorial';

test.use({ viewport: { width: 1440, height: 900 } });

/**
 * Pointer moves in one drag. Enough for the canvas to see a drag and not a
 * click, and no more.
 *
 * This is the cost that matters on CI. Both drags here happen with the Lines
 * video module on the canvas, and under CI's software renderer one mouse move
 * then takes over a second (measured: 16 moves, 22 s). The number of moves is
 * what the time scales with, so it is kept small instead of the time limit
 * being raised to fit.
 */
const DRAG_STEPS = 6;

const CLIP = 'pinned-clipplayer';
const MIX = 'pinned-mixmstrs';
const SYN = 'workflow-synesthesia';
const SCREEN = 'workflow-videoOut';

interface Edge {
  source: { nodeId: string; portId: string };
  target: { nodeId: string; portId: string };
}
interface RackWindow {
  __patch: {
    nodes: Record<string, { id: string; type: string; data?: Record<string, unknown> }>;
    edges: Record<string, Edge>;
  };
  __engine?: () => { read: (node: unknown, key: string) => unknown } | undefined;
}

const card = (page: Page) => page.getByTestId('tutorial-card');
const pane = (page: Page) => page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`);
const flowNode = (page: Page, id: string) => page.locator(`.svelte-flow__node[data-id="${id}"]`);
const slideText = (id: string) => TUTORIAL_SLIDES.find((s) => s.id === id)!.text.join(' ');

/** Step the card forward to a slide, the way a reader would: Next. */
async function readSlide(page: Page, id: string): Promise<void> {
  const want = TUTORIAL_SLIDES.findIndex((s) => s.id === id);
  expect(want, `slide ${id} exists`).toBeGreaterThanOrEqual(0);
  for (let guard = 0; guard < TUTORIAL_SLIDES.length; guard++) {
    if ((await card(page).getAttribute('data-slide')) === id) break;
    await page.getByTestId('tutorial-next').click();
  }
  await expect(card(page)).toHaveAttribute('data-slide', id);
  await expect(page.getByTestId('tutorial-title')).toHaveText(TUTORIAL_SLIDES[want]!.title);
}

const nodeIdOfType = (page: Page, type: string) =>
  page.evaluate((t) => {
    const w = globalThis as unknown as RackWindow;
    return Object.values(w.__patch.nodes).find((n) => n.type === t)?.id ?? null;
  }, type);

const edges = (page: Page) =>
  page.evaluate(() => {
    const w = globalThis as unknown as RackWindow;
    return Object.values(w.__patch.edges).map(
      (e) => `${e.source.nodeId}.${e.source.portId}>${e.target.nodeId}.${e.target.portId}`,
    );
  });
/** Edges from one node to another, as "sourcePort>targetPort". */
async function cablesBetween(page: Page, from: string, to: string): Promise<string[]> {
  return (await edges(page))
    .filter((e) => e.startsWith(`${from}.`) && e.includes(`>${to}.`))
    .map((e) => e.replace(`${from}.`, '').replace(`${to}.`, ''));
}

/** Right-click a point and walk the menu by the names a slide gives. */
async function pickFromMenu(page: Page, at: { x: number; y: number }, pick: MenuPick): Promise<string> {
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const top = page.getByTestId(`palette-top-${pick.top.toLowerCase().replace(/\s+/g, '-')}`);
  await expect(top, `the menu has "${pick.top}"`).toBeVisible();
  await expect(top).toContainText(pick.top);
  await top.click();
  const sub = page.getByTestId(`palette-sub-${subSlug(pick.sub)}`);
  await expect(sub, `"${pick.top}" has "${pick.sub}"`).toBeVisible();
  await expect(sub).toContainText(pick.sub);
  await sub.click();
  const item = page.getByTestId(`palette-item-${pick.type}`);
  await expect(item, `"${pick.sub}" has "${pick.label}"`).toBeVisible();
  await expect(item.locator('.name')).toHaveText(pick.label);
  await item.click();
  await expect.poll(() => nodeIdOfType(page, pick.type), { message: `${pick.label} was added` }).not.toBeNull();
  return (await nodeIdOfType(page, pick.type))!;
}

/** A point inside lane N that no module covers: just above its number. */
async function emptySpotInLane(page: Page, lane: number, above: number): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId(`channel-column-label-${lane}`).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y - above };
}

/** If the tutorial card is over something, move it by its handle, as a person would. */
async function moveCardOffOf(page: Page, target: Locator): Promise<void> {
  const t = (await target.boundingBox())!;
  const c = (await card(page).boundingBox())!;
  const overlaps = t.x < c.x + c.width && t.x + t.width > c.x && t.y < c.y + c.height && t.y + t.height > c.y;
  if (!overlaps) return;
  const h = (await page.getByTestId('tutorial-handle').boundingBox())!;
  await page.mouse.move(h.x + 60, h.y + h.height / 2);
  await page.mouse.down();
  // Up and to the left, well clear of the bottom of the window.
  await page.mouse.move(h.x + 60 - 300, 60, { steps: 8 });
  await page.mouse.move(8, 60, { steps: 8 });
  await page.mouse.up();
}

/** Grab a module by the small gray word under its name and drop it on another. */
async function dropOnto(page: Page, fromId: string, toId: string): Promise<void> {
  const grip = flowNode(page, fromId).locator('.tile-kind').first();
  await moveCardOffOf(page, flowNode(page, fromId));
  await moveCardOffOf(page, flowNode(page, toId));
  const g = (await grip.boundingBox())!;
  const t = (await flowNode(page, toId).boundingBox())!;
  const from = { x: g.x + g.width / 2, y: g.y + g.height / 2 };
  const to = { x: t.x + t.width / 2, y: t.y + t.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= DRAG_STEPS; i++)
    await page.mouse.move(from.x + ((to.x - from.x) * i) / DRAG_STEPS, from.y + ((to.y - from.y) * i) / DRAG_STEPS);
  await page.mouse.up();
  await expect(page.getByTestId('drop-patch-modal'), 'a patch bay opens').toBeVisible();
  // The slide's last instruction is "press patch". The card has to leave that
  // button, and the two lists the slide points at, uncovered: it shrinks to
  // its words and steps aside while the patch bay is up.
  await expect(card(page)).toHaveAttribute('data-compact', 'true');
  const c = (await card(page).boundingBox())!;
  for (const id of ['drop-commit', 'drop-out', 'drop-row', 'drop-flow']) {
    const b = (await page.getByTestId(id).first().boundingBox())!;
    const covered = b.x < c.x + c.width && b.x + b.width > c.x && b.y < c.y + c.height && b.y + b.height > c.y;
    expect(covered, `the tutorial card is not on top of ${id}`).toBe(false);
  }
}
const flow = async (page: Page) => (await page.getByTestId('drop-flow').innerText()).replace(/\s+/g, ' ').trim();

interface Hold {
  peaks: number[];
  samples: number;
  ms: number;
}
const describeHold = (h: Hold) =>
  `peaks ${h.peaks.map((v) => v.toFixed(3)).join(', ')} over ${h.samples} samples in ${Math.round(h.ms)} ms`;

/**
 * The loudest each of the first few values of an engine read gets, watched
 * until every one clears its floor or the budget runs out.
 *
 * The watching is done INSIDE the page, in one call. Sampling from the test
 * (one round trip per sample) shares the main thread with the thing being
 * measured, so on a loaded machine it takes one or two samples and reports a
 * drum hit it never looked at as silence. A run that took no samples at all
 * throws instead of reporting zeros.
 */
async function holdPeaks(
  page: Page,
  what: { nodeId: string; key: string; field?: string; floors: number[] },
  budgetMs: number,
): Promise<Hold> {
  return page.evaluate(
    ({ nodeId, key, field, floors, budgetMs }) =>
      new Promise<Hold>((resolve, reject) => {
        const w = globalThis as unknown as RackWindow;
        const peaks = floors.map(() => 0);
        let samples = 0;
        const t0 = performance.now();
        const timer = setInterval(() => {
          const node = w.__patch.nodes[nodeId];
          const got = node ? w.__engine?.()?.read(node, key) : undefined;
          const values = (field ? (got as Record<string, unknown> | undefined)?.[field] : got) as
            | ArrayLike<number>
            | undefined;
          if (values) {
            samples++;
            for (let i = 0; i < peaks.length; i++) peaks[i] = Math.max(peaks[i]!, Number(values[i] ?? 0));
          }
          const ms = performance.now() - t0;
          const cleared = peaks.every((v, i) => v > floors[i]!);
          if (!cleared && ms < budgetMs) return;
          clearInterval(timer);
          if (samples === 0) reject(new Error(`no ${key} read from ${nodeId} in ${Math.round(ms)} ms: nothing was measured`));
          else resolve({ peaks, samples, ms });
        }, 20);
      }),
    { ...what, budgetMs },
  );
}

/** The notes in a clip, as "step:midi", in step order. */
const clipNotes = (page: Page, index: number) =>
  page.evaluate(
    ([id, i]) => {
      const w = globalThis as unknown as RackWindow;
      const clips = (w.__patch.nodes[id as string]?.data?.clips ?? {}) as Record<
        string,
        { steps: { step: number; midi: number }[] }
      >;
      return [...(clips[String(i)]?.steps ?? [])].sort((a, b) => a.step - b.step).map((s) => `${s.step}:${s.midi}`);
    },
    [CLIP, index] as const,
  );

/** The row of the note editor that is the clip's root C: the lighter row. */
async function lighterRow(page: Page): Promise<{ row: number; midi: number }> {
  const c = pane(page).locator('[data-testid^="clipplayer-cell-"][data-step="0"].crow[data-midi="48"]');
  // The editor opens with this row on screen; the slide tells the reader to
  // look for it, so it must not need scrolling to.
  await expect(c, 'the C row is on screen when the editor opens').toBeInViewport();
  return { row: Number(await c.getAttribute('data-row')), midi: 48 };
}

test('a newcomer can follow the tutorial from an empty rack to a beat that moves the picture', async ({ page }) => {
  // BOUNDS, not claims: nothing here asserts how long a step takes.
  //
  // What this test costs is its number of pointer actions, about fifty real
  // clicks, and that number grows with the number of slides. On a starved CI
  // shard every one of those clicks took 3 to 4 s (measured on this test's
  // first CI run: tick 307 ms, 180 s gone by slide 10, nothing wrong on the
  // page). So the total bound is PER SLIDE: one third of the suite's shared
  // slow-boot bound for each (10 s on a dev box, 30 s on CI). A slide added to
  // the tutorial extends it; a flat number would have to be remembered.
  //
  // And each single action is bounded on its own, so a step that really is
  // broken fails in seconds with its own name instead of using up the lot.
  test.setTimeout(TUTORIAL_SLIDES.length * (SLOW_BOOT_TEST_TIMEOUT_MS / 3));
  page.setDefaultTimeout(SLOW_BOOT_TEST_TIMEOUT_MS / 2);
  // E2E_CPU_THROTTLE=8 (with E2E_SWIFTSHADER=1) stands in for a starved CI
  // shard on a dev box. A no-op otherwise.
  await applyCpuThrottle(page);
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.waitForFunction(
    (ids) => {
      const w = globalThis as unknown as RackWindow;
      return !!w.__patch && ids.every((id) => !!w.__patch.nodes[id]);
    },
    [MIX, CLIP, SYN, SCREEN],
    { timeout: BOOT_MS },
  );

  // ── 1. intro ────────────────────────────────────────────────────────────
  await page.keyboard.press('t');
  await expect(card(page)).toHaveAttribute('data-slide', 'intro');

  // ── 2. voice: "Right-click inside lane 1. In the menu pick …" ───────────
  await readSlide(page, 'voice');
  const synth = await pickFromMenu(page, await emptySpotInLane(page, 1, 55), TUTORIAL_PICKS.synth);
  // "It is already hooked up. The clip player plays it and it comes out of
  //  mixer channel 1."
  await expect
    .poll(() => cablesBetween(page, CLIP, synth), { message: 'the clip player is wired to the synth' })
    .toEqual(expect.arrayContaining([expect.stringMatching(/^pitch1>/), expect.stringMatching(/^gate1>/)]));
  await expect
    .poll(async () => (await cablesBetween(page, synth, MIX)).length, { message: 'the synth reaches the mixer' })
    .toBeGreaterThan(0);

  // ── 3. kinds: nothing to do, a thing to check ───────────────────────────
  await readSlide(page, 'kinds');

  // ── 4. kick: "Right-click inside lane 2." ───────────────────────────────
  await readSlide(page, 'kick');
  const kick = await pickFromMenu(page, await emptySpotInLane(page, 2, 55), TUTORIAL_PICKS.kick);
  await expect
    .poll(() => cablesBetween(page, CLIP, kick))
    .toEqual(expect.arrayContaining([expect.stringMatching(/^gate2>/)]));
  await expect.poll(async () => (await cablesBetween(page, kick, MIX)).length).toBeGreaterThan(0);

  // ── 5. reverb: "Right-click an empty part of lane 1." ───────────────────
  await readSlide(page, 'reverb');
  const reverb = await pickFromMenu(page, await emptySpotInLane(page, 1, 30), TUTORIAL_PICKS.reverb);
  // "the synth now runs through it on the way to the mixer"
  await expect.poll(async () => (await cablesBetween(page, synth, reverb)).length).toBeGreaterThan(0);
  await expect.poll(async () => (await cablesBetween(page, reverb, MIX)).length).toBeGreaterThan(0);
  await expect
    .poll(() => cablesBetween(page, synth, MIX), { message: 'the synth no longer skips the reverb' })
    .toEqual([]);

  // ── 6. clip: "Press C. It opens on the Play tab." ───────────────────────
  await readSlide(page, 'clip');
  await page.keyboard.press('c');
  await expect(pane(page)).toBeVisible();
  await expect(pane(page).getByTestId('faceplate-tab-play')).toHaveAttribute('aria-selected', 'true');
  await expect(pane(page).getByTestId('clipplayer-pad-0')).toBeVisible();

  // ── 7. four: the kick, one on each beat ─────────────────────────────────
  await readSlide(page, 'four');
  expect(slideText('four')).toContain('1st, 5th, 9th and 13th');
  // "Double-click the top square in column 2. It opens on the Edit tab."
  await pane(page).getByTestId('clipplayer-pad-64').dblclick();
  await expect(pane(page).getByTestId('faceplate-tab-edit')).toHaveAttribute('aria-selected', 'true');
  await expect(pane(page).getByTestId('clipplayer-face-editor')).toBeVisible();
  const kickRow = await lighterRow(page);
  for (const square of [1, 5, 9, 13])
    await pane(page).getByTestId(`clipplayer-cell-${kickRow.row}-${square - 1}`).click();
  await expect.poll(() => clipNotes(page, 64)).toEqual(['0:48', '4:48', '8:48', '12:48']);

  // ── 8. melody: C C D C E C D C ──────────────────────────────────────────
  await readSlide(page, 'melody');
  // "Click the Play tab, then double-click the top square in column 1."
  await pane(page).getByTestId('faceplate-tab-play').click();
  await pane(page).getByTestId('clipplayer-pad-0').dblclick();
  await expect(pane(page).getByTestId('faceplate-tab-edit')).toHaveAttribute('aria-selected', 'true');
  const c = await lighterRow(page);
  // "D is the row above it, and E is the row above that."
  const midiOfRow = (row: number) =>
    pane(page).getByTestId(`clipplayer-cell-${row}-0`).getAttribute('data-midi').then(Number);
  expect(await midiOfRow(c.row - 1), 'the row above C is D').toBe(50);
  expect(await midiOfRow(c.row - 2), 'the row above that is E').toBe(52);
  const rowFor = { C: c.row, D: c.row - 1, E: c.row - 2 } as const;
  const tune = ['C', 'C', 'D', 'C', 'E', 'C', 'D', 'C'] as const;
  expect(slideText('melody')).toContain(tune.join(' '));
  // "one on every other square"
  for (const [i, note] of tune.entries()) await pane(page).getByTestId(`clipplayer-cell-${rowFor[note]}-${i * 2}`).click();
  await expect
    .poll(() => clipNotes(page, 0))
    .toEqual(['0:48', '2:48', '4:50', '6:48', '8:52', '10:48', '12:50', '14:48']);

  // ── 9. play: "Click the arrow at the left of the top row." ──────────────
  await readSlide(page, 'play');
  await pane(page).getByTestId('faceplate-tab-play').click();
  await pane(page).getByTestId('clipplayer-scene-launch-0').click();
  // "That starts both clips."
  const playing = () =>
    page.evaluate((id) => {
      const w = globalThis as unknown as RackWindow;
      const p = (w.__patch.nodes[id]?.data?.playing ?? []) as (number | null)[];
      return [p[0] ?? null, p[1] ?? null];
    }, CLIP);
  await expect.poll(playing, { timeout: 30_000, message: 'both clips are playing' }).toEqual([0, 0]);
  // …and you can hear them: both mixer channels carry signal.
  const heard = await holdPeaks(page, { nodeId: MIX, key: 'levels', floors: [0.02, 0.02] }, 30_000);
  expect(heard.peaks[0], `the synth is audible on mixer channel 1 (${describeHold(heard)})`).toBeGreaterThan(0.02);
  expect(heard.peaks[1], `the kick is audible on mixer channel 2 (${describeHold(heard)})`).toBeGreaterThan(0.02);

  // ── 10. lines ───────────────────────────────────────────────────────────
  await readSlide(page, 'lines');
  // "Press C to close the clip player. The music keeps playing." The panel
  // covers output1, which the next slide drops a module on.
  await page.keyboard.press('c');
  await expect(pane(page)).toHaveCount(0);
  await expect(card(page), 'C closed the clip player, not the tutorial').toBeVisible();
  expect(await playing()).toEqual([0, 0]);
  // "Right-click in the purple VIDEO area."
  await expect(flowNode(page, SCREEN)).toBeInViewport();
  const screen = (await flowNode(page, SCREEN).boundingBox())!;
  const lines = await pickFromMenu(page, { x: screen.x + screen.width / 2, y: screen.y - 90 }, TUTORIAL_PICKS.lines);

  // ── 11. drop: patch by dropping, and turn the direction around ──────────
  await readSlide(page, 'drop');
  await dropOnto(page, lines, SCREEN);
  // "The top line shows which way you're patching the two modules, which picks
  // a sane default..." The bay opens lines ▶ output1 by itself: the default way (output1 ▶ lines) fits nothing,
  // and it opened there until a newcomer got stuck on it (owner, 2026-12-20).
  expect(await flow(page)).toMatch(/lines\s*▶\s*output1/i);
  // "Tab flips the direction that you're patching in." Both ways to flip
  // are checked, and both are undone, so the patch below is made the right way.
  await page.keyboard.press('Tab');
  await expect.poll(() => flow(page)).toMatch(/output1\s*▶\s*lines/i);
  const flipButton = page.getByTestId('drop-tab-hint');
  await expect(flipButton, 'the flip button names what it will do').toContainText(/lines\s*▶\s*output1/i);
  await flipButton.click();
  await expect.poll(() => flow(page)).toMatch(/lines\s*▶\s*output1/i);
  // "Click OUT on the left, click IN on the right, then press patch."
  const out = page.getByTestId('drop-out').first();
  await expect(out).toContainText(/out/i);
  await out.click();
  const into = page.getByTestId('drop-row').first();
  await expect(into).toContainText(/in/i);
  await into.click();
  await expect(page.getByTestId('drop-commit')).toContainText(/patch/i);
  await page.getByTestId('drop-commit').click();
  // "Lines is on the screen now."
  await expect.poll(async () => (await cablesBetween(page, lines, SCREEN)).length).toBe(1);

  // ── 12. bass: the kick moves the lines ──────────────────────────────────
  await readSlide(page, 'bass');
  await dropOnto(page, lines, SYN);
  // "The top line says synesthesia ▶ lines." Both ways fit here, so this is
  // the default rule, not the start-the-way-that-fits one.
  expect(await flow(page)).toMatch(/synesthesia\s*▶\s*lines/i);
  // "On the left pick A_BAND1_ENV_FAST. … On the right pick AMP, then press patch."
  await page.getByTestId('drop-out').filter({ hasText: 'A_BAND1_ENV_FAST' }).first().click();
  const amp = page.locator('[data-testid="drop-row"][data-port-id="amp"]');
  await expect(amp).toContainText('AMP');
  await amp.click();
  await page.getByTestId('drop-commit').click();
  await expect
    .poll(() => cablesBetween(page, SYN, lines), { message: 'synesthesia band 1 drives the lines amp' })
    .toEqual([expect.stringMatching(/band1.*env.*fast>amp$/i)]);
  // "Now every kick makes the lines jump": the cable is only as good as what
  // it carries, so check the bass band really moves while the kick plays.
  const bass = await holdPeaks(page, { nodeId: SYN, key: 'snapshot', field: 'levelsA', floors: [0.1] }, 30_000);
  expect(bass.peaks[0], `the bass band rises on the kick (${describeHold(bass)})`).toBeGreaterThan(0.1);

  // ── 13. share: "Open File.. and pick Share rack…" ───────────────────────
  await readSlide(page, 'share');
  await expect(page.getByTestId('tutorial-next')).toHaveText('Done');
  await expect(page.getByTestId('workflow-file-trigger')).toContainText('File..');
  await page.getByTestId('workflow-file-trigger').click();
  // The item is there under the name the slide uses. Clicking it leaves this
  // rack for a shared room; rack-share.spec.ts follows the link from there.
  await expect(page.getByTestId('workflow-file-share')).toHaveText('Share rack…');
});
