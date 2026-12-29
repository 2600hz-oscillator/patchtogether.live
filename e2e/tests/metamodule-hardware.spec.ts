// A REAL METAMODULE, AT THE BENCH. OPT-IN ONLY (MM_HW=1), AND NEVER IN CI.
//
// For the owner, sitting at the case. It cannot start sending by accident:
//   * without MM_HW=1 every test here skips, and on CI it skips even with it;
//   * it never presses Connect. A window opens and waits for YOU to press it.
//     Until you do, nothing is asked of the MIDI port and nothing is sent.
//
// Before you start:
//   MetaModule  USB to this Mac, PT Bridge 1 playing, 14-bit CC on
//   ES-9        on, with its helper program running
//   cables      MetaModule Out 1 to ES-9 In 11
//               MetaModule Out 5 to ES-9 In 12, ES-9 Out 6 to ES-9 In 10
//   ES-9        DC blocking off for inputs 9-10 and 11-12
//   Nothing else on the MetaModule's outputs: they go to -5 and +5 V.
//
// Run:
//   MM_HW=1 flox activate -- task e2e:one -- metamodule-hardware --headed --workers=1
//
// It prints the numbers to write down. WRITTEN WITHOUT THE HARDWARE and never
// run against it, so a failure on the first evening may be this file's fault.

import type { Page } from '@playwright/test';
import { test, expect } from './_fixtures';
import { spawnPatch, type SpawnEdge, type SpawnNode } from './_helpers';
import { readScopeSnapshot, setNodeParams } from './_module-coverage-helpers';

test.describe.configure({ mode: 'serial' });
/** There is a person in this loop. */
const PATIENCE = { timeout: 180_000 };
test.setTimeout(420_000);

test.skip(
  process.env.MM_HW !== '1' || !!process.env.CI,
  'hardware-in-the-loop: needs a real MetaModule and ES-9 and a person at the bench (opt in with MM_HW=1)',
);

const CV = 0;
const GATE = 2;
const LZX = 0;
const EURORACK = 1;
/** The ES-9 reads 5 V as 1. */
const VOLTS = 5;
/** Two converters and two cables. Tighten it once the first numbers are in. */
const CLOSE_V = 0.1;

const node = (id: string, type: string, x: number, y: number, params = {}): SpawnNode => ({
  id, type, position: { x, y }, params,
});
const cable = (from: string, to: string, sourceType = 'cv', targetType = 'cv'): SpawnEdge => {
  const [a, b] = [from.split('.'), to.split('.')];
  return {
    id: `e-${from}-${to}`,
    from: { nodeId: a[0]!, portId: a[1]! },
    to: { nodeId: b[0]!, portId: b[1]! },
    sourceType,
    targetType,
  } as SpawnEdge;
};

const link = (page: Page) => page.getByTestId('mmbridge-body-mm');

/** Build the rack, show the module, and wait for the person to press Connect. */
async function rackThenYouConnect(page: Page, nodes: SpawnNode[], edges: SpawnEdge[]): Promise<void> {
  await spawnPatch(page, nodes, edges);
  await page.evaluate(() =>
    (globalThis as unknown as { __openDockFullView(id: string): void }).__openDockFullView('mm'),
  );
  await expect(page.getByTestId('es9-status-es9'), 'the ES-9 helper is running').toContainText('ES-9', {
    timeout: 20_000,
  });
  console.log('\n>>> Press Connect on the metamodule module, and allow MIDI if the browser asks.\n');
  await expect(link(page), 'you pressed Connect and the bridge patch answers').toHaveAttribute(
    'data-state', 'connected', PATIENCE,
  );
}

/** The middle value on a scope channel, in volts at the ES-9's jack. */
async function voltsOn(page: Page, scope: string): Promise<number> {
  const snap = await readScopeSnapshot(page, scope);
  if (!snap) return NaN;
  const sorted = [...snap.ch1].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]! * VOLTS;
}

// Two sources that hold still with nothing patched into them.
const MINUS_ONE = node('low', 'polarizer', 40, 60); // always -1
const HALF = node('half', 'depolarizer', 40, 300); // always 0.5

test('Out 1 gives the right volts on both ranges, and 0 V when the cable is pulled', async ({
  page, rack, errorWatch,
}) => {
  void rack;
  void errorWatch;
  const steps = [
    { from: 'half', cls: CV, range: LZX, volts: 0.5 },
    { from: 'half', cls: GATE, range: LZX, volts: 1 },
    { from: 'low', cls: CV, range: LZX, volts: 0 },
    { from: 'half', cls: CV, range: EURORACK, volts: 2.5 },
    { from: 'low', cls: CV, range: EURORACK, volts: -5 },
    { from: 'half', cls: GATE, range: EURORACK, volts: 5 },
  ];
  const others = [
    MINUS_ONE,
    HALF,
    node('es9', 'es9', 700, 60),
    node('meter', 'scope', 1040, 60),
  ];
  const table: string[] = [];
  await rackThenYouConnect(
    page,
    [...others, node('mm', 'mmbridge', 340, 60)],
    [cable('half.out', 'mm.out1'), cable('es9.in11_cv', 'meter.ch1', 'cv', 'audio')],
  );
  for (const step of steps) {
    await page.evaluate((from) => {
      const w = globalThis as unknown as {
        __patch: { edges: Record<string, { source: { nodeId: string } }> };
        __ydoc: { transact(fn: () => void): void };
      };
      w.__ydoc.transact(() => {
        const [id, edge] = Object.entries(w.__patch.edges).find(([id]) => id.endsWith('mm.out1'))!;
        const next = JSON.parse(JSON.stringify(edge)) as typeof edge & { id: string };
        next.source.nodeId = from;
        next.id = `e-${from}-mm.out1`;
        delete w.__patch.edges[id];
        w.__patch.edges[next.id] = next;
      });
    }, step.from);
    await setNodeParams(page, 'mm', { out1_class: step.cls, out1_range: step.range });
    await expect
      .poll(async () => Math.abs((await voltsOn(page, 'meter')) - step.volts), {
        message: `Out 1 should be at ${step.volts} V`, timeout: 15_000,
      })
      .toBeLessThan(CLOSE_V);
    table.push(`  asked ${step.volts} V, read ${(await voltsOn(page, 'meter')).toFixed(3)} V`);
  }
  console.log(`\n>>> Out 1 by way of ES-9 In 11:\n${table.join('\n')}`);

  // Out 1 is at 5 V now, so a drop to 0 V cannot be mistaken for anything else.
  console.log('\n>>> Pull the USB cable out of the MetaModule.\n');
  await expect(link(page)).toHaveAttribute('data-state', 'lost', PATIENCE);
  await expect
    .poll(async () => Math.abs(await voltsOn(page, 'meter')), {
      message: 'the zero line: 0 V, not 5 V and not -5 V', timeout: 15_000,
    })
    .toBeLessThan(CLOSE_V);
  console.log('\n>>> It fell to 0 V. Plug the cable back in. Do not press anything.\n');
  await expect(link(page)).toHaveAttribute('data-state', 'connected', PATIENCE);
  await expect
    .poll(async () => Math.abs((await voltsOn(page, 'meter')) - 5), {
      message: 'Out 1 is back at 5 V', timeout: 15_000,
    })
    .toBeLessThan(CLOSE_V);
});

test('one clock out of the MetaModule and the ES-9: how far apart', async ({ page, rack, errorWatch }) => {
  void rack;
  void errorWatch;
  await rackThenYouConnect(
    page,
    [
      node('clock', 'timelorde', 40, 60, { bpm: 120 }),
      node('mm', 'mmbridge', 340, 60, { out5_class: GATE, out5_range: EURORACK }),
      node('es9', 'es9', 700, 60, { out6_class: 3 }), // 3 is gate on the ES-9
      node('both', 'scope', 1040, 60),
    ],
    [
      cable('clock.4x', 'mm.out5', 'gate'),
      cable('clock.4x', 'es9.out6', 'gate', 'audio'),
      cable('es9.in12_cv', 'both.ch1', 'cv', 'audio'),
      cable('es9.in10_cv', 'both.ch2', 'cv', 'audio'),
    ],
  );

  /** MetaModule minus ES-9, in ms: one number for each clock tick caught whole. */
  const gaps = await page.evaluate(async () => {
    const w = globalThis as unknown as {
      __engine(): { read(n: unknown, k: string): { ch1: Float32Array; ch2: Float32Array; sampleRate: number } };
      __patch: { nodes: Record<string, unknown> };
    };
    const rise = (x: Float32Array): number => x.findIndex((v, i) => i > 0 && v >= 0.5 && x[i - 1]! < 0.5);
    const found: number[] = [];
    let seen = false;
    const start = performance.now();
    while (found.length < 200 && performance.now() - start < 60_000) {
      await new Promise(requestAnimationFrame);
      const { ch1, ch2, sampleRate } = w.__engine().read(w.__patch.nodes['both'], 'snapshot');
      const [mm, es9] = [rise(ch1), rise(ch2)];
      if (mm < 0 || es9 < 0) seen = false;
      else if (!seen) {
        seen = true; // the same tick is on the scope for a few frames
        found.push(((mm - es9) / sampleRate) * 1000);
      }
    }
    return found;
  });
  expect(gaps.length, 'ticks seen on both jacks; none means a missing cable or over 40 ms apart').toBeGreaterThan(50);
  const sorted = [...gaps].sort((a, b) => a - b);
  const middle = sorted[sorted.length >> 1]!;
  const spread = sorted[Math.floor(sorted.length * 0.95)]! - sorted[Math.floor(sorted.length * 0.05)]!;
  console.log(
    `\n>>> ${gaps.length} ticks. The MetaModule is ${middle.toFixed(2)} ms ${middle < 0 ? 'before' : 'after'} the ES-9.`
    + `\n>>> Nine in ten are within ${spread.toFixed(2)} ms of each other. Earliest ${sorted[0]!.toFixed(2)}, latest ${sorted.at(-1)!.toFixed(2)}.`
    + `\n>>> Try Delay at ${(-middle).toFixed(1)} ms.\n`,
  );
  // Wide on purpose: this is a measurement first. Delay can only make up 50 ms.
  expect(Math.abs(middle)).toBeLessThan(40);
});
