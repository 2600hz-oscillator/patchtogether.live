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
import { installRenderSmokeHooks, stepAndReadStats } from './_render-smoke';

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
  /** Mean grey level of each frame's middle, decoded in the page as frames
   *  arrive: `index` is the frame's arrival number on its screen. */
  levels: Array<Array<{ index: number; level: number }>>;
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
      levels: [[], []],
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

    /** The same middle region `meanLevel` reads off the engine. */
    function middleLevel(ctx: OffscreenCanvasRenderingContext2D, w: number, h: number) {
      const px = ctx.getImageData(Math.round(w * 0.3), Math.round(h * 0.15), Math.round(w * 0.4), Math.round(h * 0.6)).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
      return sum / (px.length / 4);
    }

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
      const index = sim.frames[screen];
      sim.frames[screen]++;
      sim.times[screen].push(at);
      // Decode here, as the frame arrives, so the test waits for the picture it
      // means ("a frame of B reached the device") instead of a frame count.
      createImageBitmap(new Blob([jpeg.slice()], { type: 'image/jpeg' })).then(
        (bmp) => {
          const c = new OffscreenCanvas(bmp.width, 270);
          const ctx = c.getContext('2d')!;
          ctx.drawImage(bmp, 0, 0);
          sim.levels[screen].push({ index, level: middleLevel(ctx, c.width, c.height) });
        },
        () => sim.errors.push(`frame ${index} on screen ${screen} is not a decodable JPEG`),
      );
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

/**
 * Wait, inside the page, for a frame on `screen` (arrival number `from` or
 * later) whose picture is nearer `want` than `other` — or for `budget` such
 * frames to have arrived without one, which is the failure path. Bounded by
 * frames, not time: a slow renderer only makes it slower. Returns every level
 * decoded from `from` on, for the assertion and its message.
 */
async function waitForFrameLike(
  page: Page,
  screen: number,
  from: number,
  want: number,
  other: number,
  budget: number,
) {
  await page.waitForFunction(
    ([s, start, w, o, n]) => {
      const seen = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.levels[s].filter(
        (l) => l.index >= start,
      );
      return seen.some((l) => Math.abs(l.level - w) < Math.abs(l.level - o)) || seen.length >= n;
    },
    [screen, from, want, other, budget] as const,
  );
  return await page.evaluate(
    ([s, start]) => {
      const sim = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
      const levels = sim.levels[s].filter((l) => l.index >= start).map((l) => l.level);
      const t = sim.times[s].slice(start);
      return { levels, spanMs: t.length > 1 ? t[t.length - 1] - t[0] : 0 };
    },
    [screen, from] as const,
  );
}

const CONNECT = '[data-cell-key="maschine-connect-button-{n}"]';

/** The dock's CONNECT button words and tone, and each screen copy's state. */
async function readFace(page: Page) {
  return await page.evaluate((connect) => {
    const dock = document.querySelector('[data-testid="dock-full-view"]');
    const cell = dock?.querySelector(connect);
    const button = cell?.querySelector('button');
    const thumbs = [0, 1].map((i) => {
      const t = dock?.querySelector(`[data-testid="maschine-control-screen-thumb-${i}"]`);
      return {
        kind: t?.getAttribute('data-kind') ?? null,
        name: t?.getAttribute('aria-label') ?? null,
        img: !!t?.querySelector('img'),
        text: (t?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      };
    });
    return {
      label: (button?.textContent ?? '').trim(),
      title: button?.getAttribute('title') ?? null,
      tone: cell?.getAttribute('data-tone') ?? null,
      thumbs,
    };
  }, CONNECT);
}

/** Wait, inside the page, until the dock's CONNECT button says `label`. */
async function waitForConnectLabel(page: Page, label: string) {
  await page.waitForFunction(
    ([connect, want]) =>
      document.querySelector(`[data-testid="dock-full-view"] ${connect} button`)?.textContent?.trim() === want,
    [CONNECT, label] as const,
  );
}

/**
 * Wait, inside the page, until the small copy of `screen` shows a loaded
 * picture nearer `want` than `other`, or until `budget` more frames have
 * reached the device without that (the failure path). Returns the copy's
 * level, measured on the same middle region as the device's frames.
 */
async function waitForThumbLike(
  page: Page,
  screen: number,
  want: number,
  other: number,
  budget: number,
) {
  const level = () =>
    page.evaluate((s) => {
      const img = document.querySelector(
        `[data-testid="dock-full-view"] [data-testid="maschine-control-screen-thumb-${s}"] img`,
      ) as HTMLImageElement | null;
      if (!img || !img.complete || !img.naturalWidth) return null;
      const c = new OffscreenCanvas(img.naturalWidth, 270);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const w = c.width;
      const h = c.height;
      const px = ctx.getImageData(Math.round(w * 0.3), Math.round(h * 0.15), Math.round(w * 0.4), Math.round(h * 0.6)).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
      return sum / (px.length / 4);
    }, screen);
  const start = (await readSim(page)).frames[screen];
  await page.waitForFunction(
    ([s, w, o, until]) => {
      const sim = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
      if (sim.frames[s] >= until) return true;
      const img = document.querySelector(
        `[data-testid="dock-full-view"] [data-testid="maschine-control-screen-thumb-${s}"] img`,
      ) as HTMLImageElement | null;
      if (!img || !img.complete || !img.naturalWidth) return false;
      const c = new OffscreenCanvas(img.naturalWidth, 270);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(Math.round(c.width * 0.3), Math.round(c.height * 0.15), Math.round(c.width * 0.4), Math.round(c.height * 0.6)).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
      const l = sum / (px.length / 4);
      return Math.abs(l - w) < Math.abs(l - o);
    },
    [screen, want, other, start + budget] as const,
  );
  return await level();
}

async function pressConnect(page: Page) {
  const board = await openBoard(page);
  await board.locator('[data-cell-key="maschine-connect-button-{n}"] button').click();
  return board;
}

/** Mean grey level over the middle of a video module's own output, read
 *  through the engine — the region the simulated device reads off each frame. */
async function meanLevel(page: Page, nodeId: string) {
  return await page.evaluate((id) => {
    const ve = (globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { canvas: HTMLCanvasElement; blitOutputToDrawingBuffer: (id: string) => void } };
    }).__engine().getDomain('video');
    ve.blitOutputToDrawingBuffer(id);
    const w = ve.canvas.width;
    const h = ve.canvas.height;
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(ve.canvas, 0, 0);
    const px = ctx.getImageData(Math.round(w * 0.3), Math.round(h * 0.15), Math.round(w * 0.4), Math.round(h * 0.6)).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
    return sum / (px.length / 4);
  }, nodeId);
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
  // The small copy of the left screen draws what the device was told: the
  // names and the new value (owner ruling 2026-12-22).
  const told = await readSim(page);
  await page.waitForFunction(
    (want) =>
      (document.querySelector('[data-testid="dock-full-view"] [data-testid="maschine-control-screen-thumb-0"]')
        ?.textContent ?? '').includes(want),
    told.values[0],
  );
  const copy = (await readFace(page)).thumbs[0];
  expect(copy.kind).toBe('legends');
  expect(copy.text).toContain(told.legends[0]);
  expect(copy.text).toContain(told.legends[1]);
  expect(copy.text).toContain(told.values[0]);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: a screen gets frames of its assigned video module, and follows a change of module', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  // ⚠ THE ENGINE LOOP IS PAUSED, AND THE TEST OWNS THE FRAMES. A screen's
  // render lease takes the engine off its frame cap (it renders every display
  // frame), and on CI's software renderer two live SHAPES then starve the main
  // thread: run 51064057969 spent 0.5-3 s on every Playwright step and ran out
  // of budget before the switch. What this test proves does not need a moving
  // picture, so the sources are rendered a fixed number of frames and hold
  // still; the pump still blits, captures, encodes and sends them for real.
  await installRenderSmokeHooks(page);
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  // Two SHAPES at very different zooms, so their pictures differ in brightness
  // (measured just below, not assumed).
  await spawnPatch(page, [
    { id: 'mc-1', type: 'maschineControl', position: { x: 700, y: 60 }, domain: 'meta' },
    { id: 'shapes-a', type: 'shapes', position: { x: 60, y: 60 }, domain: 'video', params: { zoom: 0.3 } },
    { id: 'shapes-b', type: 'shapes', position: { x: 60, y: 420 }, domain: 'video', params: { zoom: 10 } },
  ]);
  const drawn = await stepAndReadStats(page, { nodeId: 'shapes-a', steps: 3 });
  expect(drawn.framesDelta, 'the engine drew exactly the frames this test stepped').toBe(3);
  const levelA = await meanLevel(page, 'shapes-a');
  const levelB = await meanLevel(page, 'shapes-b');
  // Precondition: if the two sources looked alike, this test could not tell
  // which one a frame came from.
  expect(Math.abs(levelA - levelB), `A ${levelA.toFixed(1)} vs B ${levelB.toFixed(1)}`).toBeGreaterThan(25);
  const nearer = (l: number, want: number, other: number) => Math.abs(l - want) < Math.abs(l - other);
  const said = (seen: { levels: number[]; spanMs: number }) =>
    `frames ${seen.levels.map((l) => l.toFixed(0)).join(', ')} over ${seen.spanMs.toFixed(0)} ms; ` +
    `A ${levelA.toFixed(1)}, B ${levelB.toFixed(1)}`;

  // At rest the face is as it was before the session existed: the button says
  // its caption, and both screen copies are dark and empty.
  const board = await openBoard(page);
  const rest = await readFace(page);
  expect(rest).toMatchObject({ label: 'Connect Maschine', tone: null });
  expect(rest.thumbs).toEqual([
    { kind: 'dark', name: 'Left screen on the Maschine: not connected', img: false, text: '' },
    { kind: 'dark', name: 'Right screen on the Maschine: not connected', img: false, text: '' },
  ]);

  await board.locator(`${CONNECT} button`).click();
  // The button says how the connection is going (owner ruling 2026-12-22).
  await waitForConnectLabel(page, 'Connected');
  expect(await readFace(page)).toMatchObject({
    label: 'Connected',
    title: 'Connected. Screens get video over the USB cable.',
    tone: 'ok',
  });

  await board.locator('[data-testid="maschine-control-screen-pick-0"]').selectOption('shapes-a');
  const onA = await waitForFrameLike(page, 0, 0, levelA, levelB, 6);
  expect(onA.levels.some((l) => nearer(l, levelA, levelB)), said(onA)).toBe(true);
  // The small copy under the picker shows that same picture; the other
  // screen's copy draws its legends.
  const thumbA = await waitForThumbLike(page, 0, levelA, levelB, 6);
  expect(thumbA !== null && nearer(thumbA, levelA, levelB), `copy ${thumbA}; ${said(onA)}`).toBe(true);
  const face = await readFace(page);
  expect(face.thumbs[0]).toMatchObject({ kind: 'frame', name: 'Left screen on the Maschine: showing SHAPES', img: true });
  expect(face.thumbs[1]).toMatchObject({ kind: 'legends', name: 'Right screen on the Maschine: showing the encoder names', img: false });

  const first = await readSim(page);
  expect(first.last[0]).toMatchObject({ width: 480, height: 272, transport: 'websocket' });
  expect(first.modes).toEqual({ 0: 1, 1: 0 });
  // The other screen is on legends and gets nothing.
  expect(first.frames[1]).toBe(0);

  // Point the screen at the other module: the frames follow. A frame of A
  // already on its way when the switch lands may still arrive, so this waits
  // for the first frame of B within a budget of frames.
  const sent = first.frames[0];
  await board.locator('[data-testid="maschine-control-screen-pick-0"]').selectOption('shapes-b');
  const onB = await waitForFrameLike(page, 0, sent, levelB, levelA, 6);
  expect(onB.levels.some((l) => nearer(l, levelB, levelA)), said(onB)).toBe(true);
  const thumbB = await waitForThumbLike(page, 0, levelB, levelA, 6);
  expect(thumbB !== null && nearer(thumbB, levelB, levelA), `copy ${thumbB}; ${said(onB)}`).toBe(true);

  // ⚠ NO PACE CHECK HERE, deliberately. This test used to bound the arrival
  // rate (<= 20 fps), and CI showed it cannot see pacing at all: on run
  // 51054458356 the CI renderer delivered 4 frames in 7.7 s, far below the
  // 15 fps cap, so an uncapped pump would have passed it too. The cap is pinned
  // with a controlled clock in maschine-screen-pump.test.ts instead.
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
