// TWO LANES INTO THE RACK'S OWN MIXER, for proving a surface's MUTE and SOLO by
// what is heard. The mixer carries the pinned id, since that is the one
// hardware works (control/lane-mixer.ts).
//
//   lane 1  oscillator → channel 1, and up SEND 1, set PRE  → scope `rig-send`
//   lane 2  oscillator → channel 2, and up SEND 2 (POST)    → delay → RETURN 2
//   master                                                  → scope `rig-master`
//
// Only lane 1 is on send 1 and only lane 2 comes back on return 2, so each
// scope can carry one answer. The delay is an ordinary effect; Web Audio also
// needs one in any loop back into the same node.

import { expect, type Page } from '@playwright/test';
import type { SpawnEdge, SpawnNode } from './_helpers';

const MIX = 'pinned-mixmstrs';
const LOUD = 0.03;
const QUIET = 0.003;

export const laneRigNodes: SpawnNode[] = [
  { id: 'rig-osc1', type: 'analogVco', position: { x: 60, y: 60 }, domain: 'audio' },
  { id: 'rig-osc2', type: 'analogVco', position: { x: 60, y: 360 }, domain: 'audio', params: { tune: 7 } },
  { id: MIX, type: 'mixmstrs', position: { x: 360, y: 60 }, domain: 'audio',
    params: { ch1_send1: 1, send1Pre: 1, ch2_send2: 1 } },
  { id: 'rig-delay', type: 'delay', position: { x: 660, y: 360 }, domain: 'audio', params: { time: 0.02, feedback: 0, mix: 1 } },
  { id: 'rig-master', type: 'scope', position: { x: 960, y: 60 }, domain: 'audio' },
  { id: 'rig-send', type: 'scope', position: { x: 960, y: 360 }, domain: 'audio' },
];

const cable = (from: [string, string], to: [string, string]): SpawnEdge => ({
  id: `${from.join('.')}-${to.join('.')}`,
  from: { nodeId: from[0], portId: from[1] },
  to: { nodeId: to[0], portId: to[1] },
  sourceType: 'audio',
  targetType: 'audio',
});

export const laneRigEdges: SpawnEdge[] = [
  cable(['rig-osc1', 'sine'], [MIX, 'ch1L']),
  cable(['rig-osc1', 'sine'], [MIX, 'ch1R']),
  cable(['rig-osc2', 'sine'], [MIX, 'ch2L']),
  cable(['rig-osc2', 'sine'], [MIX, 'ch2R']),
  cable([MIX, 'send1L'], ['rig-send', 'ch1']),
  cable([MIX, 'send2L'], ['rig-delay', 'audio']),
  cable(['rig-delay', 'audio'], [MIX, 'ret2L']),
  cable([MIX, 'masterL'], ['rig-master', 'ch1']),
];

const level = (rms: number | null) => (rms === null ? 'no reading' : rms > LOUD ? 'heard' : rms < QUIET ? 'silent' : 'between');

/** What is heard now: lanes 1 and 2 in the master (after fader, mute and solo),
 *  the whole master with its returns, and what send 1 carries. */
const listen = async (page: Page) => {
  const now = await page.evaluate((mix) => {
    const w = globalThis as unknown as {
      __engine?: () => { read: (n: unknown, k: string) => unknown } | null;
      __patch: { nodes: Record<string, unknown> };
    };
    const read = (id: string, key: string) => (w.__patch.nodes[id] ? w.__engine?.()?.read(w.__patch.nodes[id], key) : undefined);
    const rms = (id: string) => {
      const b = (read(id, 'snapshot') as { ch1: Float32Array } | undefined)?.ch1;
      if (!b?.length) return null;
      let e = 0;
      for (const v of b) e += v * v;
      return Math.sqrt(e / b.length);
    };
    const lanes = read(mix, 'levels') as number[] | undefined;
    return { lanes: [lanes?.[0] ?? null, lanes?.[1] ?? null], master: rms('rig-master'), send: rms('rig-send') };
  }, MIX);
  return { lane1: level(now.lanes[0]!), lane2: level(now.lanes[1]!), master: level(now.master), send1: level(now.send) };
};

export type Heard = 'heard' | 'silent';
export const expectHeard = (page: Page, want: { lane1: Heard; lane2: Heard; master: Heard; send1: Heard }, why: string) =>
  expect.poll(() => listen(page), { message: why, timeout: 20_000 }).toEqual(want);

export const EVERYTHING = { lane1: 'heard', lane2: 'heard', master: 'heard', send1: 'heard' } as const;

/** The clip player's own lane mutes, which hardware must leave alone. */
export const clipMutes = (page: Page, id: string) =>
  page.evaluate(
    (n) => (globalThis as unknown as { __patch: { nodes: Record<string, { data?: { muted?: boolean[] } }> } }).__patch.nodes[n]?.data?.muted ?? null,
    id,
  );

/** The mute half, the same on every surface: `mute(lane)` presses that lane's
 *  MUTE there. */
export async function proveMute(page: Page, mute: (lane: number) => Promise<void>): Promise<void> {
  await expectHeard(page, EVERYTHING, 'both lanes are heard to begin with');
  await mute(0);
  await expectHeard(page, { ...EVERYTHING, lane1: 'silent' }, 'lane 1 is out of the master and still on its PRE send');
  await mute(1);
  await expectHeard(
    page,
    { lane1: 'silent', lane2: 'silent', master: 'silent', send1: 'heard' },
    'both muted: nothing at the main output, since lane 2 is on a POST send; lane 1 still on its PRE send',
  );
  await mute(0);
  await mute(1);
  await expectHeard(page, EVERYTHING, 'both are back');
}
