// MASCHINE CONTROL in the shipping shell: the "Send to … → Encoder n" menu
// writes the pointer, the dock board renders it as a live proxy, and a screen
// can be pointed at a video module.
//
// The last three tests drive a SIMULATED device end to end: a fake Web MIDI
// port named like the Maschine+'s gadget and a fake video socket, both living
// INSIDE the page (installSimulatedMaschine), so every count and every frame
// is accumulated where it happens and the test only waits for in-page state.
// The fake reads the wire format byte by byte from docs/maschine-protocol.md —
// a second, independent reader of what the app sends, as the real daemon is.

import { test, expect } from './_fixtures';
import { type Page, type Locator } from '@playwright/test';
import { spawnPatch } from './_helpers';

interface PatchNode {
  id: string;
  type: string;
  params: Record<string, number>;
  data?: Record<string, unknown>;
}

async function readParam(page: Page, id: string, paramId: string) {
  return await page.evaluate(
    ([nodeId, p]) => {
      const w = window as unknown as { __patch: { nodes: Record<string, PatchNode> } };
      return w.__patch.nodes[nodeId]?.params[p];
    },
    [id, paramId] as const,
  );
}

/** Wait, inside the page, until the node's `data[field]` equals `want` (key
 *  order ignored). */
async function waitForData(
  page: Page,
  id: string,
  field: 'slots' | 'screens',
  want: Record<string, unknown>,
) {
  await page.waitForFunction(
    ([nodeId, f, w]) => {
      const canon = (v: unknown) =>
        JSON.stringify(v, (_k, x: unknown) =>
          x && typeof x === 'object' && !Array.isArray(x)
            ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
            : x,
        );
      const win = window as unknown as { __patch: { nodes: Record<string, PatchNode> } };
      const data = win.__patch.nodes[nodeId]?.data as Record<string, unknown> | undefined;
      return canon(data?.[f] ?? {}) === canon(w);
    },
    [id, field, want] as const,
  );
}

/** Wait, inside the page, until the encoders holding a pointer are exactly `keys`. */
async function waitForSlotKeys(page: Page, id: string, keys: string[]) {
  await page.waitForFunction(
    ([nodeId, want]) => {
      const win = window as unknown as { __patch: { nodes: Record<string, PatchNode> } };
      const slots = (win.__patch.nodes[nodeId]?.data as { slots?: Record<string, unknown> } | undefined)?.slots ?? {};
      return JSON.stringify(Object.keys(slots).sort()) === JSON.stringify([...want].sort());
    },
    [id, keys] as const,
  );
}

async function setup(page: Page) {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [
    { id: 'mc-1', type: 'maschineControl', position: { x: 700, y: 60 }, domain: 'meta' },
    { id: 'adsr-1', type: 'adsr', position: { x: 60, y: 60 }, domain: 'audio' },
    { id: 'rec-1', type: 'recorderbox', position: { x: 60, y: 500 }, domain: 'video' },
  ]);
}

function laneShell(page: Page, nodeId: string): Locator {
  return page.locator(`.svelte-flow__node[data-id="${nodeId}"] [data-testid="module-shell"]`);
}

async function openBoard(page: Page, nodeId = 'mc-1'): Promise<Locator> {
  const shell = laneShell(page, nodeId);
  await expect(shell).toBeVisible();
  await shell.getByTestId('shell-open-dock').click();
  const dockShell = page
    .getByTestId('dock-full-view')
    .locator(`[data-testid="module-shell"][data-shell-tier="dock"][data-shell-node="${nodeId}"]`);
  await expect(dockShell).toBeVisible();
  return dockShell;
}

async function closeBoard(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dock-full-view')).toHaveCount(0);
}

async function sendToEncoder(page: Page, control: string, slot: number) {
  await laneShell(page, 'adsr-1').locator(`[data-testid="control-${control}"]`).click({ button: 'right' });
  const menu = page.locator('[data-testid="control-context-menu"]');
  await expect(menu).toBeVisible();
  await menu.locator('[data-testid="ctx-maschine-mc-1"]').click();
  await menu.locator(`[data-testid="ctx-maschine-mc-1-encoder-${slot}"]`).click();
}

test('an empty board shows eight encoder places, two screen pickers and CONNECT', async ({ page }) => {
  await setup(page);
  const board = await openBoard(page);
  await expect(board.locator('[data-cell-key="maschine-connect-button-{n}"] button')).toHaveText(
    /Connect Maschine/,
  );
  await expect(board.locator('[data-testid^="maschine-control-slot-"]')).toHaveCount(8);
  await expect(board.locator('[data-testid^="maschine-control-slot-"][data-filled="true"]')).toHaveCount(0);
  await expect(board.locator('[data-testid^="maschine-control-screen-pick-"]')).toHaveCount(2);
});

test('Send to → Encoder assigns the pointer, the proxy drives the source, and re-sending moves it', async ({ page }) => {
  await setup(page);

  await sendToEncoder(page, 'attack', 5);
  await waitForData(page, 'mc-1', 'slots', { '5': { moduleId: 'adsr-1', paramId: 'attack' } });

  await sendToEncoder(page, 'decay', 0);
  await waitForSlotKeys(page, 'mc-1', ['0', '5']);

  // The board renders both as live proxies.
  const board = await openBoard(page);
  const slot5 = board.locator('[data-testid="maschine-control-slot-5"]');
  await expect(slot5).toHaveAttribute('data-filled', 'true');
  await expect(board.locator('[data-testid^="maschine-control-slot-"][data-filled="true"]')).toHaveCount(2);

  // The proxy writes the SOURCE module's param: park it off-default, then the
  // proxy's double-click reset must move the source back.
  await page.evaluate(() => {
    const w = window as unknown as { __patch: { nodes: Record<string, PatchNode> } };
    w.__patch.nodes['adsr-1'].params.attack = 0.9;
  });
  await waitForParam(page, 'adsr-1', 'attack', 'eq', 0.9);
  await slot5.locator('[role="slider"]').dblclick();
  await waitForParam(page, 'adsr-1', 'attack', 'ne', 0.9);
  await closeBoard(page);

  // Re-sending the same control to another encoder MOVES it.
  await sendToEncoder(page, 'attack', 7);
  await waitForSlotKeys(page, 'mc-1', ['0', '7']);

  // "Remove from" clears it.
  await laneShell(page, 'adsr-1').locator('[data-testid="control-attack"]').click({ button: 'right' });
  await page.locator('[data-testid="ctx-maschine-mc-1-clear"]').click();
  await waitForSlotKeys(page, 'mc-1', ['0']);
});

test('a screen can be pointed at a video module and back to legends', async ({ page }) => {
  await setup(page);
  const board = await openBoard(page);
  const pick = board.locator('[data-testid="maschine-control-screen-pick-1"]');

  // Only video modules are offered: the ADSR is not, RECORDERBOX is.
  await expect(pick.locator('option[value="rec-1"]')).toHaveCount(1);
  await expect(pick.locator('option[value="adsr-1"]')).toHaveCount(0);

  await pick.selectOption('rec-1');
  await waitForData(page, 'mc-1', 'screens', { '1': { moduleId: 'rec-1' } });

  await pick.selectOption('');
  await waitForData(page, 'mc-1', 'screens', {});
});

// ──────────────────────────── against a simulated device ────────────────────────────

interface SimFrame {
  seq: number;
  width: number;
  height: number;
  length: number;
  transport: 'websocket' | 'sysex';
  at: number;
  jpeg: number[];
}
interface Sim {
  hellos: number;
  legends: Record<number, string>;
  values: Record<number, string>;
  modes: Record<number, number>;
  frames: number[];
  times: number[][];
  last: Array<SimFrame | null>;
  sockets: number;
  errors: string[];
  turn(slot: number, detents: number): void;
}

/** Install the fake device BEFORE the app boots. `socket: 'refuse'` is a rig
 *  with no USB Ethernet, which must fall back to SysEx video. */
async function installSimulatedMaschine(page: Page, socket: 'open' | 'refuse') {
  await page.addInitScript((socketMode) => {
    const HDR = [0xf0, 0x7d, 0x50, 0x54, 0x4d];
    const sim: Sim = {
      hellos: 0,
      legends: {},
      values: {},
      modes: {},
      frames: [0, 0],
      times: [[], []],
      last: [null, null],
      sockets: 0,
      errors: [],
      turn: () => {},
    };
    (globalThis as unknown as { __maschineSim: Sim }).__maschineSim = sim;

    let handler: ((ev: { data: Uint8Array; timeStamp: number }) => void) | null = null;
    const input = {
      id: 'mplus-in',
      name: 'MASCHINE Plus',
      state: 'connected',
      get onmidimessage() {
        return handler;
      },
      set onmidimessage(fn: typeof handler) {
        handler = fn;
      },
    };
    const toApp = (bytes: number[]) =>
      queueMicrotask(() => handler?.({ data: Uint8Array.from(bytes), timeStamp: performance.now() }));
    sim.turn = (slot, d) => toApp([0xb0, 14 + slot, d > 0 ? d : 128 + d]);
    const ascii = (d: Uint8Array, from: number, to: number) =>
      String.fromCharCode(...Array.from(d.subarray(from, to)));

    function receivePacket(bytes: Uint8Array, transport: SimFrame['transport']) {
      if (bytes[0] !== 0x50 || bytes[1] !== 0x54 || bytes[2] !== 0x4d || bytes[3] !== 0x46) {
        sim.errors.push('packet without PTMF magic');
        return;
      }
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const screen = v.getUint8(4);
      const length = v.getUint32(12, true);
      const jpeg = bytes.subarray(16);
      if (jpeg.length !== length) sim.errors.push(`payload ${jpeg.length} bytes, header says ${length}`);
      if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) sim.errors.push('payload is not a JPEG');
      const at = performance.now();
      sim.frames[screen]++;
      sim.times[screen].push(at);
      sim.last[screen] = {
        seq: v.getUint8(10),
        width: v.getUint16(6, true),
        height: v.getUint16(8, true),
        length,
        transport,
        at,
        jpeg: Array.from(jpeg),
      };
      toApp([...HDR, 0x31, screen, v.getUint8(10), 0, 0xf7]); // FRAME ACK: shown
    }

    const chunks = new Map<number, { seq: number; parts: Array<number[] | null>; got: number }>();
    function unpack(d: Uint8Array, from: number, to: number): number[] {
      const out: number[] = [];
      for (let g = from; g < to; g += 8) {
        const hi = d[g];
        for (let i = 0; i < Math.min(7, to - g - 1); i++) out.push(d[g + 1 + i] | (((hi >> i) & 1) << 7));
      }
      return out;
    }

    const output = {
      id: 'mplus-out',
      name: 'MASCHINE Plus',
      state: 'connected',
      send(data: ArrayLike<number>) {
        const d = Uint8Array.from(data);
        if (!HDR.every((b, i) => d[i] === b) || d[d.length - 1] !== 0xf7) {
          sim.errors.push('foreign message on the device port');
          return;
        }
        const cmd = d[5];
        const end = d.length - 1;
        if (cmd === 0x01) {
          sim.hellos++;
          toApp([...HDR, 0x02, 1, 0xf7]);
        } else if (cmd === 0x10) sim.legends[d[6]] = ascii(d, 13, end);
        else if (cmd === 0x11) sim.values[d[6]] = ascii(d, 9, end);
        else if (cmd === 0x12) {
          delete sim.legends[d[6]];
          delete sim.values[d[6]];
        } else if (cmd === 0x20) sim.modes[d[6]] = d[7];
        else if (cmd === 0x30) {
          const screen = d[6];
          const seq = d[7];
          const index = (d[8] << 7) | d[9];
          const count = (d[10] << 7) | d[11];
          let f = chunks.get(screen);
          if (!f || f.seq !== seq || f.parts.length !== count) {
            f = { seq, parts: Array.from({ length: count }, () => null), got: 0 };
            chunks.set(screen, f);
          }
          if (f.parts[index] === null) f.got++;
          f.parts[index] = unpack(d, 12, end);
          if (f.got === count) {
            chunks.delete(screen);
            receivePacket(Uint8Array.from(f.parts.flatMap((p) => p ?? [])), 'sysex');
          }
        } else sim.errors.push(`unknown command ${cmd}`);
      },
    };
    const access = {
      inputs: new Map([[input.id, input]]),
      outputs: new Map([[output.id, output]]),
      onstatechange: null,
      sysexEnabled: true,
    };
    (navigator as unknown as { requestMIDIAccess: () => Promise<unknown> }).requestMIDIAccess =
      async () => access;

    const RealWebSocket = globalThis.WebSocket;
    class SimSocket {
      readyState = 0;
      bufferedAmount = 0;
      binaryType = 'blob';
      onopen: ((ev: unknown) => void) | null = null;
      onclose: ((ev: unknown) => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      constructor(url: string) {
        // Anything that is not the device's socket is a real socket.
        if (!String(url).startsWith('ws://192.168.99.1:')) {
          return new RealWebSocket(url) as unknown as SimSocket;
        }
        sim.sockets++;
        queueMicrotask(() => {
          if (socketMode === 'refuse') {
            this.readyState = 3;
            this.onerror?.({});
            this.onclose?.({});
          } else {
            this.readyState = 1;
            this.onopen?.({});
          }
        });
      }
      send(data: ArrayBuffer | ArrayBufferView) {
        const b = ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data);
        receivePacket(Uint8Array.from(b), 'websocket');
      }
      close() {
        this.readyState = 3;
        queueMicrotask(() => this.onclose?.({}));
      }
    }
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = SimSocket;
  }, socket);
}

/** A snapshot of what the simulated device has seen (frames without pixels). */
async function readSim(page: Page) {
  return await page.evaluate(() => {
    const s = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
    return {
      hellos: s.hellos,
      legends: { ...s.legends },
      values: { ...s.values },
      modes: { ...s.modes },
      frames: [...s.frames],
      times: s.times.map((t) => [...t]),
      last: s.last.map((f) =>
        f ? { seq: f.seq, width: f.width, height: f.height, length: f.length, transport: f.transport } : null,
      ),
      sockets: s.sockets,
      errors: [...s.errors],
    };
  });
}

/** Wait, inside the page, until the simulated device has seen `n` frames on
 *  `screen`. Bounded by Playwright's own timeout. */
async function waitForFrames(page: Page, screen: number, n: number) {
  await page.waitForFunction(
    ([s, count]) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.frames[s] >= count,
    [screen, n] as const,
  );
}

/** Wait, inside the page, until a store param satisfies `op` against `ref`. */
async function waitForParam(
  page: Page,
  nodeId: string,
  paramId: string,
  op: 'eq' | 'ne' | 'gt',
  ref: number,
) {
  await page.waitForFunction(
    ([id, p, o, r]) => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, PatchNode> } };
      const v = w.__patch.nodes[id]?.params[p];
      if (typeof v !== 'number') return false;
      return o === 'eq' ? v === r : o === 'ne' ? v !== r : v > r;
    },
    [nodeId, paramId, op, ref] as const,
  );
}

/** Frames per second on `screen`, from the arrival times the device recorded
 *  in the page, over frames `from`..end. Throws on too few samples, so a pump
 *  that never sent and one that is paced cannot print the same answer. */
async function measuredFps(page: Page, screen: number, from: number, minSamples: number) {
  return await page.evaluate(
    ([s, start, min]) => {
      const t = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.times[s].slice(start);
      if (t.length < min) throw new Error(`only ${t.length} frames on screen ${s} (needed ${min})`);
      const span = t[t.length - 1] - t[0];
      return { fps: ((t.length - 1) * 1000) / span, samples: t.length, spanMs: span };
    },
    [screen, from, minSamples] as const,
  );
}

async function pressConnect(page: Page) {
  const board = await openBoard(page);
  await board.locator('[data-cell-key="maschine-connect-button-{n}"] button').click();
  return board;
}

/** Mean grey level over the middle of a picture: the last frame the device got
 *  on `screen`, or a video module's own output through the engine. Both read
 *  the same middle region (inside the fitted picture for 4:3 and wider). */
async function meanLevel(page: Page, from: { screen: number } | { nodeId: string }) {
  return await page.evaluate(async (f) => {
    const mean = (ctx: OffscreenCanvasRenderingContext2D, w: number, h: number) => {
      const x = Math.round(w * 0.3);
      const y = Math.round(h * 0.15);
      const px = ctx.getImageData(x, y, Math.round(w * 0.4), Math.round(h * 0.6)).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
      return sum / (px.length / 4);
    };
    if ('screen' in f) {
      const s = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
      const frame = s.last[f.screen];
      if (!frame) throw new Error(`no frame on screen ${f.screen}`);
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(frame.jpeg)], { type: 'image/jpeg' }));
      const c = new OffscreenCanvas(bmp.width, 270);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      return mean(ctx, c.width, c.height);
    }
    const ve = (globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { canvas: HTMLCanvasElement; blitOutputToDrawingBuffer: (id: string) => void } };
    }).__engine().getDomain('video');
    ve.blitOutputToDrawingBuffer(f.nodeId);
    const c = new OffscreenCanvas(ve.canvas.width, ve.canvas.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(ve.canvas, 0, 0);
    return mean(ctx, c.width, c.height);
  }, from);
}

test('simulated device: turning an encoder moves the assigned param, and the device shows its name and value', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await setup(page);
  await sendToEncoder(page, 'attack', 0);
  await sendToEncoder(page, 'decay', 1);
  // Park both params at known values (a fresh node stores none).
  await page.evaluate(() => {
    const w = window as unknown as { __patch: { nodes: Record<string, PatchNode> } };
    w.__patch.nodes['adsr-1'].params.attack = 0.05;
    w.__patch.nodes['adsr-1'].params.decay = 0.2;
  });
  await waitForParam(page, 'adsr-1', 'attack', 'eq', 0.05);
  await pressConnect(page);

  await page.waitForFunction(() => {
    const s = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
    return s.values[0] !== undefined && s.values[1] !== undefined;
  });
  const painted = await readSim(page);
  expect(painted.hellos).toBe(1);
  // Each encoder is told its own param's name (ATTACK and DECAY differ).
  expect(painted.legends[0]).toBeTruthy();
  expect(painted.legends[1]).toBeTruthy();
  expect(painted.legends[0]).not.toBe(painted.legends[1]);
  const attack0 = await readParam(page, 'adsr-1', 'attack');
  const decay0 = await readParam(page, 'adsr-1', 'decay');
  const text0 = painted.values[0];

  // Turn encoder 1 (index 0) clockwise, well past the panel's rounding.
  await page.evaluate(() => {
    const s = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
    for (let i = 0; i < 12; i++) s.turn(0, 8);
  });
  await waitForParam(page, 'adsr-1', 'attack', 'gt', attack0!);
  // The device is told the new value...
  await page.waitForFunction(
    (before) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.values[0] !== before,
    text0,
  );
  // ...and the control: the param on the OTHER encoder did not move.
  expect(await readParam(page, 'adsr-1', 'decay')).toBe(decay0);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: a screen gets frames of its assigned video module, and follows a change of module', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  // Two SHAPES at very different zooms, so their pictures differ in brightness
  // (measured just below, not assumed).
  await spawnPatch(page, [
    { id: 'mc-1', type: 'maschineControl', position: { x: 700, y: 60 }, domain: 'meta' },
    { id: 'shapes-a', type: 'shapes', position: { x: 60, y: 60 }, domain: 'video', params: { zoom: 0.3 } },
    { id: 'shapes-b', type: 'shapes', position: { x: 60, y: 420 }, domain: 'video', params: { zoom: 10 } },
  ]);
  const levelA = await meanLevel(page, { nodeId: 'shapes-a' });
  const levelB = await meanLevel(page, { nodeId: 'shapes-b' });
  // Precondition: if the two sources looked alike, this test could not tell
  // which one a frame came from.
  expect(Math.abs(levelA - levelB), `A ${levelA.toFixed(1)} vs B ${levelB.toFixed(1)}`).toBeGreaterThan(25);

  const board = await pressConnect(page);
  await board.locator('[data-testid="maschine-control-screen-pick-0"]').selectOption('shapes-a');
  await waitForFrames(page, 0, 4);

  const first = await readSim(page);
  expect(first.last[0]).toMatchObject({ width: 480, height: 272, transport: 'websocket' });
  expect(first.modes).toEqual({ 0: 1, 1: 0 });
  // The other screen is on legends and gets nothing.
  expect(first.frames[1]).toBe(0);
  const onA = await meanLevel(page, { screen: 0 });
  expect(
    Math.abs(onA - levelA),
    `frame ${onA.toFixed(1)}, A ${levelA.toFixed(1)}, B ${levelB.toFixed(1)}`,
  ).toBeLessThan(Math.abs(onA - levelB));

  // Point the screen at the other module: the frames follow.
  const sent = (await readSim(page)).frames[0];
  await board.locator('[data-testid="maschine-control-screen-pick-0"]').selectOption('shapes-b');
  await waitForFrames(page, 0, sent + 6);
  const onB = await meanLevel(page, { screen: 0 });
  expect(
    Math.abs(onB - levelB),
    `frame ${onB.toFixed(1)}, A ${levelA.toFixed(1)}, B ${levelB.toFixed(1)}`,
  ).toBeLessThan(Math.abs(onB - levelA));

  // Paced, not one frame per display frame. The exact 15 fps cap is pinned by
  // the unit test with a controlled clock; here the device only sees ARRIVALS,
  // which jitter by however long each JPEG took to encode, so the bound is the
  // one that still tells a capped pump (15) from an uncapped one (60). Measured
  // after the switch only: a new source is sent at once, by design.
  const pace = await measuredFps(page, 0, sent + 1, 5);
  expect(pace.fps, `${pace.samples} frames over ${pace.spanMs.toFixed(0)} ms after the switch`).toBeLessThanOrEqual(20);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: with no video socket, frames come over SysEx on the MIDI port', async ({ page }) => {
  await installSimulatedMaschine(page, 'refuse');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [
    { id: 'mc-1', type: 'maschineControl', position: { x: 700, y: 60 }, domain: 'meta' },
    { id: 'shapes-a', type: 'shapes', position: { x: 60, y: 60 }, domain: 'video', params: { zoom: 0.3 } },
  ]);
  const board = await pressConnect(page);
  await board.locator('[data-testid="maschine-control-screen-pick-1"]').selectOption('shapes-a');
  await waitForFrames(page, 1, 2);
  const seen = await readSim(page);
  expect(seen.sockets).toBe(1);
  expect(seen.last[1]).toMatchObject({ width: 480, height: 272, transport: 'sysex' });
  expect(seen.frames[0]).toBe(0);
  expect((await readSim(page)).errors).toEqual([]);
});
