// MASCHINE CONTROL in the shipping shell: the face is CONNECT, a line naming
// the mode, and a small copy of each screen. Nothing is assigned by hand: the
// knobs, pads and screens follow the modes (owner rulings 2026-12-23).
//
// The simulated-device tests drive a fake Web MIDI port named like the
// Maschine+'s gadget and a fake video socket, both living INSIDE the page
// (installSimulatedMaschine), so every count and every frame is accumulated
// where it happens and the test only waits for in-page state. The fake reads
// the wire format byte by byte from docs/maschine-protocol.md — a second,
// independent reader of what the app sends, as the real daemon is — and its
// panel sends what the daemon sends for a knob, a button, a pad and the 4-D
// encoder.
//
// The real-source proof (CLAUDE.md rule 8): a pad hit in the DEFAULT mode
// launches a clip that is heard at a real voice once PLAY is pressed, and a
// keyboard pad held down is heard and goes quiet when let go.

import { test, expect } from './_fixtures';
import { writeFile } from 'node:fs/promises';
import { type Page, type Locator, type TestInfo } from '@playwright/test';
import { spawnPatch, type SpawnNode } from './_helpers';
import { installRenderSmokeHooks, stepAndReadStats } from './_render-smoke';
import { readScopePeakOverWindow, setNodeParams } from './_module-coverage-helpers';
import { EVERYTHING, clipMutes, expectHeard, laneRigEdges, laneRigNodes, proveMute } from './_lane-mixer-rig';
import { BOOT_MS } from '../_helpers/boot-budget';
import { SYNC_BUDGET_MS } from './_collab-helpers';
import { SHELL_COLUMN_W, videoAreaBand } from '../../packages/web/src/lib/graph/channel-columns';
import { clipIndex } from '../../packages/web/src/lib/audio/modules/clip-types';
import {
  MASCHINE_LED_PAD,
  MaschineButton,
  MaschineLed,
  MaschineLedState,
  MaschineScreenMode,
} from '../../packages/web/src/lib/control/maschine/maschine-protocol';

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

/** A spot inside the video area, `col` columns from its left edge. */
function inVideoArea(col: number, row = 0) {
  const b = videoAreaBand(SHELL_COLUMN_W);
  return { x: b.x0 + 20 + col * SHELL_COLUMN_W, y: b.y0 + 20 + row * 200 };
}

const MC: SpawnNode = { id: 'mc-1', type: 'maschineControl', position: { x: 700, y: 60 }, domain: 'meta' };

/** Write `node.data` fields (lane membership, clips) the spawn helper does not
 *  take, through the same Y.Doc path a card uses. */
async function setData(page: Page, nodeId: string, fields: Record<string, unknown>) {
  await page.evaluate(
    ([id, f]) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[id];
        if (!n.data) n.data = {};
        Object.assign(n.data, f);
      });
    },
    [nodeId, fields] as const,
  );
}

test('the face is CONNECT and two dark screen copies, and nothing on a control sends to the Maschine', async ({ page }) => {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [MC, { id: 'adsr-1', type: 'adsr', position: { x: 60, y: 60 }, domain: 'audio' }]);
  const board = await openBoard(page);
  await expect(board.locator('[data-cell-key="maschine-connect-button-{n}"] button')).toHaveText(/Connect Maschine/);
  await expect(board.locator('[data-testid^="maschine-control-screen-thumb-"]')).toHaveCount(2);
  await expect(board.locator('[data-testid^="maschine-control-screen-thumb-"][data-kind="dark"]')).toHaveCount(2);
  // Not connected: no mode line, and none of the old hand-assignment parts.
  await expect(board.getByTestId('maschine-control-mode-line')).toHaveCount(0);
  await expect(board.locator('[data-testid^="maschine-control-slot-"]')).toHaveCount(0);
  await expect(board.locator('[data-testid^="maschine-control-screen-pick-"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dock-full-view')).toHaveCount(0);

  // A control's right-click menu opens (the control for the check after it)
  // and has no "Send to Maschine" entry (owner ruling 8, 2026-12-23).
  await laneShell(page, 'adsr-1').locator('[data-testid="control-attack"]').click({ button: 'right' });
  const menu = page.locator('[data-testid="control-context-menu"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid^="ctx-maschine"]')).toHaveCount(0);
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
  titles: Record<number, string>;
  overlays: Record<number, string>;
  leds: number[];
  frames: number[];
  times: number[][];
  /** Mean grey level of each frame's middle, decoded in the page as frames
   *  arrive: `index` is the frame's arrival number on its screen. */
  levels: Array<Array<{ index: number; level: number }>>;
  last: Array<SimFrame | null>;
  sockets: number;
  errors: string[];
  turn(slot: number, detents: number): void;
  press(button: number): void;
  /** Hold a button down (`up` lets it go): SHIFT+REC is a held SHIFT. */
  down(button: number): void;
  up(button: number): void;
  hit(pad: number, velocity: number): void;
  release(pad: number): void;
  nav(detents: number): void;
  /** Pull the cable, and plug it back in, as Web MIDI reports it. */
  plug(on: boolean): void;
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
      titles: {},
      overlays: {},
      leds: Array.from({ length: 103 }, () => 0),
      frames: [0, 0],
      times: [[], []],
      levels: [[], []],
      last: [null, null],
      sockets: 0,
      errors: [],
      turn: () => {},
      press: () => {},
      down: () => {},
      up: () => {},
      hit: () => {},
      release: () => {},
      nav: () => {},
      plug: () => {},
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
    const rel = (d: number) => (d > 0 ? d : 128 + d);
    // Knobs: CC 14..21 on channel 1; the 4-D encoder: CC 22. Buttons: notes on
    // channel 2 (NI's button numbers); pads: notes on channel 3, 0 at top left.
    sim.turn = (slot, d) => toApp([0xb0, 14 + slot, rel(d)]);
    sim.nav = (d) => toApp([0xb0, 22, rel(d)]);
    sim.press = (id) => {
      toApp([0x91, id, 127]);
      toApp([0x81, id, 0]);
    };
    sim.down = (id) => toApp([0x91, id, 127]);
    sim.up = (id) => toApp([0x81, id, 0]);
    sim.hit = (pad, v) => toApp([0x92, pad, v]);
    sim.release = (pad) => toApp([0x82, pad, 0]);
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
        if (output.state !== 'connected') throw new Error('the port is disconnected');
        const d = Uint8Array.from(data);
        if (!HDR.every((b, i) => d[i] === b) || d[d.length - 1] !== 0xf7) {
          sim.errors.push('foreign message on the device port');
          return;
        }
        const cmd = d[5];
        const end = d.length - 1;
        if (cmd === 0x01) {
          sim.hellos++;
          sim.overlays = {};
          toApp([...HDR, 0x02, 2, 0xf7]);
        } else if (cmd === 0x10) sim.legends[d[6]] = ascii(d, 13, end);
        else if (cmd === 0x11) sim.values[d[6]] = ascii(d, 9, end);
        else if (cmd === 0x12) {
          delete sim.legends[d[6]];
          delete sim.values[d[6]];
        } else if (cmd === 0x20) {
          sim.modes[d[6]] = d[7];
          sim.titles[d[6]] = ascii(d, 8, end);
        } else if (cmd === 0x21) {
          // screen accent: screen, then r g b as two bytes each
        } else if (cmd === 0x22) sim.overlays[d[6]] = ascii(d, 13, end);
        else if (cmd === 0x40) {
          for (let i = 7; i < end; i++) if (d[6] + i - 7 < sim.leds.length) sim.leds[d[6] + i - 7] = d[i];
        } else if (cmd === 0x30) {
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
      onstatechange: null as ((e: unknown) => void) | null,
      sysexEnabled: true,
    };
    sim.plug = (on) => {
      if (!on) sim.leds.fill(0); // it lost its power with the cable
      for (const port of [input, output]) {
        port.state = on ? 'connected' : 'disconnected';
        access.onstatechange?.({ port });
      }
    };
    (navigator as unknown as { requestMIDIAccess: () => Promise<unknown> }).requestMIDIAccess =
      async () => access;

    const RealWebSocket = globalThis.WebSocket;
    class SimSocket {
      // The room's own link to the others compares against these.
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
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
      titles: { ...s.titles },
      overlays: { ...s.overlays },
      leds: [...s.leds],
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
 *
 * The level comes back from the same in-page check that ended the wait. A
 * second read afterwards (as this once did) can land just after the copy took
 * the next frame and is still loading it, and read null though the copy was
 * right (CI, e10e10dbd: "copy null" with the device on B). On the failure path
 * it returns the last level the page measured, or null if the copy never
 * loaded a picture.
 */
async function waitForThumbLike(
  page: Page,
  screen: number,
  want: number,
  other: number,
  budget: number,
): Promise<number | null> {
  await page.evaluate((s) => {
    const g = globalThis as unknown as { __thumbSeen?: Record<number, number> };
    if (g.__thumbSeen) delete g.__thumbSeen[s];
  }, screen);
  const start = (await readSim(page)).frames[screen];
  const found = await page.waitForFunction(
    ([s, w, o, until]) => {
      const g = globalThis as unknown as { __maschineSim: Sim; __thumbSeen?: Record<number, number> };
      const seen = (g.__thumbSeen ??= {});
      const img = document.querySelector(
        `[data-testid="dock-full-view"] [data-testid="maschine-control-screen-thumb-${s}"] img`,
      ) as HTMLImageElement | null;
      if (img && img.complete && img.naturalWidth) {
        const c = new OffscreenCanvas(img.naturalWidth, 270);
        const ctx = c.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        const px = ctx.getImageData(Math.round(c.width * 0.3), Math.round(c.height * 0.15), Math.round(c.width * 0.4), Math.round(c.height * 0.6)).data;
        let sum = 0;
        for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
        const l = sum / (px.length / 4);
        seen[s] = l;
        if (Math.abs(l - w) < Math.abs(l - o)) return { level: l };
      }
      if (g.__maschineSim.frames[s] >= until) return { level: seen[s] ?? null };
      return false;
    },
    [screen, want, other, start + budget] as const,
  );
  return ((await found.jsonValue()) as { level: number | null }).level;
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


/** The real voice the clip player plays: lane 1 pitch/gate → VCO → VCA → SCOPE,
 *  the chain clipplayer.spec.ts proves. The VCO sits in lane 1, so lane 1 is
 *  the lane the Maschine shows. */
async function spawnVoice(page: Page, clips: Record<string, unknown> = {}) {
  await spawnPatch(
    page,
    [
      MC,
      { id: 'tl-1', type: 'timelorde', position: { x: 60, y: 900 }, domain: 'audio', params: { running: 0, bpm: 200 } },
      { id: 'cp-1', type: 'clipplayer', position: { x: 60, y: 600 }, domain: 'audio',
        params: { quantize: 0, stepDiv: 2, gateLength: 0.9, octave: 0 } },
      { id: 'vco-1', type: 'analogVco', position: { x: 60, y: 60 }, domain: 'audio' },
      { id: 'vca-1', type: 'vca', position: { x: 360, y: 600 }, domain: 'audio', params: { base: 0, cvAmount: 1 } },
      { id: 'scp-1', type: 'scope', position: { x: 640, y: 600 }, domain: 'audio', params: { timeMs: 200 } },
    ],
    [
      { id: 'e1', from: { nodeId: 'cp-1', portId: 'pitch1' }, to: { nodeId: 'vco-1', portId: 'pitch' },
        sourceType: 'polyPitchGate', targetType: 'pitch' },
      { id: 'e2', from: { nodeId: 'vco-1', portId: 'sine' }, to: { nodeId: 'vca-1', portId: 'audio' },
        sourceType: 'audio', targetType: 'audio' },
      { id: 'e3', from: { nodeId: 'cp-1', portId: 'gate1' }, to: { nodeId: 'vca-1', portId: 'cv' },
        sourceType: 'gate', targetType: 'cv' },
      { id: 'e4', from: { nodeId: 'vca-1', portId: 'audio' }, to: { nodeId: 'scp-1', portId: 'ch1' },
        sourceType: 'audio', targetType: 'audio' },
    ],
  );
  await setData(page, 'vco-1', { channel: 1 });
  await setData(page, 'cp-1', { clips });
}

/** Wait, inside the page, until SCOPE's newest buffer is quiet (RMS below
 *  `below`). The window reader reports the LOUDEST poll, and the scope's buffer
 *  still holds the note for a while after it ends, so "it went quiet" is a
 *  wait for a quiet buffer, bounded by Playwright's timeout. */
async function waitForScopeQuiet(page: Page, nodeId: string, below: number) {
  await page.waitForFunction(
    ([id, max]) => {
      const w = globalThis as unknown as {
        __engine?: () => { read: (n: unknown, k: string) => unknown } | null;
        __patch: { nodes: Record<string, unknown> };
      };
      const snap = w.__engine?.()?.read(w.__patch.nodes[id], 'snapshot') as { ch1: Float32Array } | undefined;
      if (!snap || snap.ch1.length === 0) return false;
      let e = 0;
      for (let i = 0; i < snap.ch1.length; i++) e += snap.ch1[i] * snap.ch1[i];
      return Math.sqrt(e / snap.ch1.length) < max;
    },
    [nodeId, below] as const,
  );
}

async function waitForLed(page: Page, led: number, want: number) {
  await page.waitForFunction(
    ([i, w]) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.leds[i] === w,
    [led, want] as const,
  );
}

const ledState = (b: number) => b & 3;

type SimAct =
  | { turn: [number, number, number] }
  | { press: number }
  | { down: number }
  | { up: number }
  | { hit: [number, number] }
  | { release: number }
  | { nav: number };

/** Work the simulated panel, as the daemon reports it. `turn` is
 *  [knob, detents, times]. */
async function panel(page: Page, act: SimAct) {
  await page.evaluate((a) => {
    const s = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
    if ('turn' in a) for (let i = 0; i < a.turn[2]; i++) s.turn(a.turn[0], a.turn[1]);
    else if ('press' in a) s.press(a.press);
    else if ('down' in a) s.down(a.down);
    else if ('up' in a) s.up(a.up);
    else if ('hit' in a) s.hit(a.hit[0], a.hit[1]);
    else if ('release' in a) s.release(a.release);
    else s.nav(a.nav);
  }, act);
}

async function waitForLedState(page: Page, led: number, state: number) {
  await page.waitForFunction(
    ([i, st]) => ((globalThis as unknown as { __maschineSim: Sim }).__maschineSim.leds[i] & 3) === st,
    [led, state] as const,
  );
}

test("simulated device: lane 1's module is on the knobs, a turn moves its param, and the device and the copy show it", async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [
    MC,
    { id: 'adsr-1', type: 'adsr', position: { x: 60, y: 60 }, domain: 'audio', params: { attack: 0.05, decay: 0.2 } },
  ]);
  await setData(page, 'adsr-1', { channel: 1 });
  await pressConnect(page);
  // The ADSR's Push card is attack, decay, sustain, release: knobs 1-4.
  await page.waitForFunction(() => {
    const s = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
    return [0, 1, 2, 3].every((i) => s.values[i] !== undefined);
  });
  const painted = await readSim(page);
  expect(painted.hellos).toBe(1);
  expect(painted.titles[0]).toBe('LANE 1 ADSR');
  expect(painted.modes).toEqual({ 0: 0, 1: 0 });
  expect(new Set([0, 1, 2, 3].map((i) => painted.legends[i])).size).toBe(4);
  expect(painted.legends[4]).toBeUndefined();
  // CHANNEL is lit, and so is the first lane button (the lane on screen).
  expect(ledState(painted.leds[MaschineLed.CHANNEL])).toBe(MaschineLedState.Bright);
  expect(painted.leds[MaschineLed.BUTTON_1]).not.toBe(0);
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Pad · Lane 1');

  const attack0 = await readParam(page, 'adsr-1', 'attack');
  const decay0 = await readParam(page, 'adsr-1', 'decay');
  const text0 = painted.values[0];
  await panel(page, { turn: [0, 8, 12] });
  await waitForParam(page, 'adsr-1', 'attack', 'gt', attack0!);
  await page.waitForFunction(
    (before) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.values[0] !== before,
    text0,
  );
  // The control: the param on the next knob did not move.
  expect(await readParam(page, 'adsr-1', 'decay')).toBe(decay0);
  const told = await readSim(page);
  await page.waitForFunction(
    (want) =>
      (document.querySelector('[data-testid="dock-full-view"] [data-testid="maschine-control-screen-thumb-0"]')
        ?.textContent ?? '').includes(want),
    told.values[0],
  );
  const copy = (await readFace(page)).thumbs[0];
  expect(copy.kind).toBe('legends');
  expect(copy.name).toBe('Left screen on the Maschine: showing LANE 1 ADSR');
  expect(copy.text).toContain(told.legends[0]);
  expect(copy.text).toContain(told.values[0]);
  expect(told.errors).toEqual([]);
});

test('simulated device: a pad launches its clip, PLAY starts the clock, and the clip is heard', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  // A clip in lane 1, slot 3 (the fourth pad of the top row).
  await spawnVoice(page, {
    '3': {
      kind: 'note', lengthSteps: 4, root: 48, loop: true,
      steps: [
        { step: 0, midi: 72, velocity: 127, lengthSteps: 1 },
        { step: 1, midi: 74, velocity: 127, lengthSteps: 1 },
        { step: 2, midi: 76, velocity: 127, lengthSteps: 1 },
        { step: 3, midi: 79, velocity: 127, lengthSteps: 1 },
      ],
    },
  });
  await pressConnect(page);
  // The loaded pad is lit, dim; an empty pad is dark.
  await page.waitForFunction(
    (i) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.leds[i] !== 0,
    MASCHINE_LED_PAD + 3,
  );
  const lit = await readSim(page);
  expect(ledState(lit.leds[MASCHINE_LED_PAD + 3])).toBe(MaschineLedState.Dim);
  expect(lit.leds[MASCHINE_LED_PAD + 2]).toBe(0);

  const quiet = await readScopePeakOverWindow(page, 'scp-1', 500);
  expect(quiet.rms, 'silent before anything is launched').toBeLessThan(0.03);

  // Hit the pad: the lane takes the clip. With nothing playing yet the clip
  // player starts it at once rather than waiting for a loop end (its QNT
  // rule), so the lane holds it queued or playing, and its pad goes bright:
  // flashing while it waits, steady while it plays (review, 2026-12-24).
  await panel(page, { hit: [3, 100] });
  await page.waitForFunction(() => {
    const w = globalThis as unknown as { __patch: { nodes: Record<string, PatchNode> } };
    const d = w.__patch.nodes['cp-1']?.data as { queued?: unknown[]; playing?: unknown[] } | undefined;
    return d?.queued?.[0] === 3 || d?.playing?.[0] === 3;
  });
  await page.waitForFunction(
    (i) => ((globalThis as unknown as { __maschineSim: Sim }).__maschineSim.leds[i] & 2) === 2,
    MASCHINE_LED_PAD + 3,
  );
  await panel(page, { release: 3 });
  const frozen = await readScopePeakOverWindow(page, 'scp-1', 500);
  expect(frozen.rms, 'still silent: the clock is stopped').toBeLessThan(0.03);

  // PLAY: the clock runs, the clip plays and is heard, and its pad is steady bright.
  await panel(page, { press: MaschineButton.PLAY });
  await waitForParam(page, 'tl-1', 'running', 'eq', 1);
  const heard = await readScopePeakOverWindow(page, 'scp-1', 1500, { untilRms: 0.05, minMs: 300 });
  expect(heard.polls, 'SCOPE was polled across the window').toBeGreaterThan(0);
  expect(heard.rms, 'the launched clip is heard').toBeGreaterThan(0.03);
  expect(heard.nonzeroSamples, 'structured signal, not a glitch').toBeGreaterThan(50);
  await waitForLedState(page, MASCHINE_LED_PAD + 3, MaschineLedState.Bright);
  await waitForLedState(page, MaschineLed.PLAY, MaschineLedState.Bright);

  // STOP stops the clock.
  await panel(page, { press: MaschineButton.STOP });
  await waitForParam(page, 'tl-1', 'running', 'eq', 0);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: on a new rack the clock is already running, so PLAY is lit and the first press stops it', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack');
  await waitForPinnedTrio(page);
  await addToRack(page, [{ ...MC, position: { x: 700, y: 60 } }], []);
  // Nobody has touched the clock: nothing is stored, and its default is running.
  expect(await readParam(page, 'pinned-timelorde', 'running')).toBeUndefined();
  await connectFromDock(page);
  await waitForLedState(page, MaschineLed.PLAY, MaschineLedState.Bright);
  const topbar = page.getByTestId('workflow-transport');
  await expect(topbar).toHaveAttribute('data-running', 'true');
  await panel(page, { press: MaschineButton.PLAY });
  await waitForParam(page, 'pinned-timelorde', 'running', 'eq', 0);
  await waitForLedState(page, MaschineLed.PLAY, MaschineLedState.Dim);

  // The top bar's button and PLAY are one switch, whichever is pressed.
  await expect(topbar).toHaveAttribute('data-running', 'false');
  await panel(page, { press: MaschineButton.PLAY });
  await expect(topbar).toHaveAttribute('data-running', 'true');
  await waitForLedState(page, MaschineLed.PLAY, MaschineLedState.Bright);
  await topbar.click();
  await waitForLedState(page, MaschineLed.PLAY, MaschineLedState.Dim);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: a keyboard pad held down is heard, and goes quiet when let go', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnVoice(page);
  await pressConnect(page);
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Pad · Lane 1');

  // KEYBOARD: the mode's name shows over the screens and on the face.
  await panel(page, { press: MaschineButton.KEYBOARD });
  await page.waitForFunction(
    () => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.overlays[0] === 'Keyboard',
  );
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 1');
  await expect(page.getByTestId('maschine-control-screen-overlay-0')).toHaveText('Keyboard');
  // C4, the root, is the bottom-left pad (12), lit cyan (owner, 2026-12-26); the transport is stopped.
  const keys = await readSim(page);
  expect(keys.leds[MASCHINE_LED_PAD + 12] >> 2, 'the root pad is cyan').toBe(9);
  expect(await readParam(page, 'tl-1', 'running')).toBe(0);

  const quiet = await readScopePeakOverWindow(page, 'scp-1', 500);
  expect(quiet.rms, 'silent before a pad is hit').toBeLessThan(0.03);

  await panel(page, { hit: [12, 110] });
  const held = await readScopePeakOverWindow(page, 'scp-1', 1500, { untilRms: 0.05, minMs: 300 });
  expect(held.polls).toBeGreaterThan(0);
  expect(held.rms, 'the held pad is heard with the clock stopped').toBeGreaterThan(0.03);
  expect(held.nonzeroSamples).toBeGreaterThan(50);
  // The held pad is white while it is down.
  await waitForLed(page, MASCHINE_LED_PAD + 12, (31 << 2) | MaschineLedState.Bright);

  await panel(page, { release: 12 });
  // Quiet again once the pad is let go (bounded by the test's timeout).
  await waitForScopeQuiet(page, 'scp-1', 0.03);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: video mode streams the first video module, and the 4-D encoder moves to the next', async ({ page }) => {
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
  // Two SHAPES in the video area at very different zooms, so their pictures
  // differ in brightness (measured just below, not assumed). A is left of B,
  // so video mode shows A first.
  // ⚠ THEIR CARDS STAY OFF SCREEN. This test once framed them (the `v` key),
  // and on CI every step then cost 0.4-0.6 s though the engine was paused: it
  // took 26-33 s of its 30 s in runs 51869827239 and 51989319559 (which timed
  // out on the last line), while the one-SHAPES test below, with no card framed, took 4.6 s.
  await spawnPatch(page, [
    MC,
    { id: 'shapes-a', type: 'shapes', position: inVideoArea(0), domain: 'video', params: { zoom: 0.3 } },
    { id: 'shapes-b', type: 'shapes', position: inVideoArea(2), domain: 'video', params: { zoom: 10 } },
  ]);
  // The engine does not draw a module whose card is off screen until something
  // leases it, as the screen pump will; hold both, so these steps draw both.
  await page.evaluate((ids) => {
    const ve = (globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { acquireRenderLease: (id: string) => () => void } };
    }).__engine().getDomain('video');
    for (const id of ids) ve.acquireRenderLease(id);
  }, ['shapes-a', 'shapes-b']);
  const drawn = await stepAndReadStats(page, { nodeId: 'shapes-a', steps: 3 });
  expect(drawn.framesDelta, 'the engine drew exactly the frames this test stepped').toBe(3);
  const levelA = await meanLevel(page, 'shapes-a');
  const levelB = await meanLevel(page, 'shapes-b');
  expect(Math.abs(levelA - levelB), `A ${levelA.toFixed(1)} vs B ${levelB.toFixed(1)}`).toBeGreaterThan(25);
  const nearer = (l: number, want: number, other: number) => Math.abs(l - want) < Math.abs(l - other);
  const said = (seen: { levels: number[]; spanMs: number }) =>
    `frames ${seen.levels.map((l) => l.toFixed(0)).join(', ')} over ${seen.spanMs.toFixed(0)} ms; ` +
    `A ${levelA.toFixed(1)}, B ${levelB.toFixed(1)}`;

  // At rest: the caption, the line naming the two prompts, and dark copies.
  const board = await openBoard(page);
  const rest = await readFace(page);
  expect(rest).toMatchObject({ label: 'Connect Maschine', tone: null });
  expect(rest.thumbs).toEqual([
    { kind: 'dark', name: 'Left screen on the Maschine: not connected', img: false, text: 'Not connected' },
    { kind: 'dark', name: 'Right screen on the Maschine: not connected', img: false, text: 'Not connected' },
  ]);

  await board.locator(`${CONNECT} button`).click();
  await waitForConnectLabel(page, 'Connected');
  expect(await readFace(page)).toMatchObject({
    label: 'Connected',
    title: 'Connected. Screens get video over the USB cable.',
    tone: 'ok',
  });
  // Play mode streams nothing: no lane has a video module.
  expect((await readSim(page)).frames).toEqual([0, 0]);

  // CHANNEL: video mode. The left screen shows A's picture, the right its controls.
  await panel(page, { press: MaschineButton.CHANNEL });
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Video · Shapes');
  const onA = await waitForFrameLike(page, 0, 0, levelA, levelB, 6);
  expect(onA.levels.some((l) => nearer(l, levelA, levelB)), said(onA)).toBe(true);
  const thumbA = await waitForThumbLike(page, 0, levelA, levelB, 6);
  expect(thumbA !== null && nearer(thumbA, levelA, levelB), `copy ${thumbA}; ${said(onA)}`).toBe(true);
  const face = await readFace(page);
  expect(face.thumbs[0]).toMatchObject({ kind: 'frame', name: 'Left screen on the Maschine: showing SHAPES', img: true });
  expect(face.thumbs[1]).toMatchObject({ kind: 'legends', img: false });
  expect(face.thumbs[1].name).toMatch(/^Right screen on the Maschine: showing SHAPES/);

  const first = await readSim(page);
  expect(first.last[0]).toMatchObject({ width: 480, height: 272, transport: 'websocket' });
  expect(first.modes).toEqual({ 0: 2, 1: 3 });
  expect(first.frames[1]).toBe(0);

  // The 4-D encoder turns to the next module: the frames follow. A frame of A
  // already on its way may still arrive, so this waits for the first frame of
  // B within a budget of frames.
  const sent = first.frames[0];
  await panel(page, { nav: 1 });
  const onB = await waitForFrameLike(page, 0, sent, levelB, levelA, 6);
  expect(onB.levels.some((l) => nearer(l, levelB, levelA)), said(onB)).toBe(true);
  const thumbB = await waitForThumbLike(page, 0, levelB, levelA, 6);
  expect(thumbB !== null && nearer(thumbB, levelB, levelA), `copy ${thumbB}; ${said(onB)}`).toBe(true);

  // ⚠ NO PACE CHECK HERE, deliberately: CI's renderer delivers far below the
  // 15 fps cap, so a pace bound here cannot see pacing. The cap is pinned with
  // a controlled clock in maschine-screen-pump.test.ts instead.
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: with no video socket, frames come over SysEx on the MIDI port', async ({ page }) => {
  await installSimulatedMaschine(page, 'refuse');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [
    MC,
    { id: 'shapes-a', type: 'shapes', position: inVideoArea(0), domain: 'video', params: { zoom: 0.3 } },
  ]);
  await pressConnect(page);
  await waitForConnectLabel(page, 'Connected · slow screens');
  expect(await readFace(page)).toMatchObject({ tone: 'warn' });
  await panel(page, { press: MaschineButton.CHANNEL });
  await waitForFrames(page, 0, 2);
  const seen = await readSim(page);
  // The app goes on trying the socket in the background, so one or more.
  expect(seen.sockets).toBeGreaterThanOrEqual(1);
  expect(seen.last[0]).toMatchObject({ width: 480, height: 272, transport: 'sysex' });
  expect(seen.frames[1]).toBe(0);
  expect(seen.errors).toEqual([]);
});

// ── VELOCITY (owner, 2026-12-23): "light presses are detected but we don't have
// velocity sensitive volume … this should auto wire". The owner chose to build
// it in each voice: a voice's velocity input sets each note's loudness when the
// note starts, and a lane patches its velocity output into it on its own.
// AGENTS rule 8: the real source (the Maschine keyboard, through the clip
// player's audition), the lane's OWN cable (a palette drop into lane 1, no
// hand-drawn note wiring), and the voice, heard at its output.

/** Lane 1's spot in the workflow channel columns (channel-columns.ts). */
const LANE1_DROP = { x: 60, y: 4280 };

async function waitForPinnedTrio(page: Page) {
  await page.waitForFunction(
    () => {
      const w = globalThis as unknown as {
        __patch?: { nodes: Record<string, { data?: { pinned?: boolean } } | undefined> };
      };
      return !!w.__patch && ['pinned-mixmstrs', 'pinned-clipplayer', 'pinned-audioOut'].every(
        (id) => w.__patch!.nodes[id]?.data?.pinned === true,
      );
    },
    undefined,
    { timeout: BOOT_MS },
  );
}

/** Drop a module from the palette, the way a player adds one to a lane. */
async function dropFromPalette(page: Page, type: string, pos: { x: number; y: number }) {
  await page.waitForFunction(() => {
    const w = globalThis as unknown as { __setSpawnFlowPos?: unknown; __spawnFromPalette?: unknown };
    return typeof w.__setSpawnFlowPos === 'function' && typeof w.__spawnFromPalette === 'function';
  });
  await page.evaluate(
    ({ type, pos }) => {
      const w = globalThis as unknown as {
        __setSpawnFlowPos: (p: { x: number; y: number }) => void;
        __spawnFromPalette: (t: string) => void;
      };
      w.__setSpawnFlowPos(pos);
      w.__spawnFromPalette(type);
    },
    { type, pos },
  );
}

async function laneMembers(page: Page, lane: number): Promise<string[]> {
  return await page.evaluate((key) => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, { data?: { columns?: Record<string, string[]> } } | undefined> };
    };
    return w.__patch.nodes['pinned-mixmstrs']?.data?.columns?.[String(key)] ?? [];
  }, lane);
}

/** The cables the lanes own, as `from.port->to.port`. */
async function laneCables(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    const w = globalThis as unknown as {
      __patch: { edges: Record<string, { source: { nodeId: string; portId: string }; target: { nodeId: string; portId: string } } | undefined> };
    };
    return Object.entries(w.__patch.edges)
      .filter(([id, e]) => e && id.startsWith('wcol-'))
      .map(([, e]) => `${e!.source.nodeId}.${e!.source.portId}->${e!.target.nodeId}.${e!.target.portId}`);
  });
}

/** Add nodes and edges WITHOUT clearing the rack (spawnPatch clears it, and
 *  this rack's lanes and their cables are what is under test). */
async function addToRack(page: Page, nodes: SpawnNode[], edges: Array<{ id: string; from: { nodeId: string; portId: string }; to: { nodeId: string; portId: string } }>) {
  await page.evaluate(
    ({ nodes, edges }) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, unknown>; edges: Record<string, unknown> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        for (const n of nodes) {
          w.__patch.nodes[n.id] = { id: n.id, type: n.type, domain: n.domain ?? 'audio', position: n.position, params: n.params ?? {} };
        }
        for (const e of edges) {
          w.__patch.edges[e.id] = { id: e.id, source: e.from, target: e.to, sourceType: 'audio', targetType: 'audio' };
        }
      });
    },
    { nodes, edges },
  );
}

/** Open the Maschine's board in the dock (it may sit off screen on this rack)
 *  and press CONNECT. */
async function connectFromDock(page: Page) {
  await page.waitForFunction(
    () => typeof (globalThis as unknown as { __openDockFullView?: unknown }).__openDockFullView === 'function',
  );
  await page.evaluate(() => (globalThis as unknown as { __openDockFullView: (id: string) => void }).__openDockFullView('mc-1'));
  const board = page
    .getByTestId('dock-full-view')
    .locator('[data-testid="module-shell"][data-shell-tier="dock"][data-shell-node="mc-1"]');
  await expect(board).toBeVisible();
  await board.locator('[data-cell-key="maschine-connect-button-{n}"] button').click();
}

const VELOCITY_VOICES = [
  { type: 'tidyVco', vel: 'vel', out: 'out_l' },
  { type: 'treeohvox', vel: 'vel_in', out: 'audio_out' },
] as const;

/** A voice dropped into lane 1, a SCOPE `scp-v` on it, and the Maschine on its
 *  keyboard. */
async function laneVoiceOnKeyboard(page: Page, voice: (typeof VELOCITY_VOICES)[number]) {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack');
  await waitForPinnedTrio(page);

  // A player drops the voice into lane 1; the lane patches its velocity in.
  await dropFromPalette(page, voice.type, LANE1_DROP);
  await expect.poll(async () => (await laneMembers(page, 1)).length).toBe(1);
  const id = (await laneMembers(page, 1))[0]!;
  await expect
    .poll(async () => await laneCables(page), { message: "lane 1's velocity cable" })
    .toContain(`pinned-clipplayer.vel1->${id}.${voice.vel}`);

  // Test scaffolding only: the Maschine, and a SCOPE on the voice's output.
  await addToRack(
    page,
    [
      { ...MC, position: { x: 700, y: 60 } },
      { id: 'scp-v', type: 'scope', position: { x: 1400, y: 60 }, domain: 'audio', params: { timeMs: 200 } },
    ],
    [{ id: 'e-scope', from: { nodeId: id, portId: voice.out }, to: { nodeId: 'scp-v', portId: 'ch1' } }],
  );
  await connectFromDock(page);
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Pad · Lane 1');
  await panel(page, { press: MaschineButton.KEYBOARD });
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 1');
}

for (const voice of VELOCITY_VOICES) {
  test(`simulated device: a hard pad hit plays ${voice.type} louder than a soft one, through the lane's own velocity cable`, async ({ page }) => {
    await laneVoiceOnKeyboard(page, voice);

    // Negative control for the meter: nothing is playing yet.
    const quiet = await readScopePeakOverWindow(page, 'scp-v', 400);
    expect(quiet.peak, 'silent before a pad is hit').toBeLessThan(0.005);

    // A HARD hit (velocity 127), held, then let go and left to go quiet.
    await panel(page, { hit: [12, 127] });
    const hard = await readScopePeakOverWindow(page, 'scp-v', 3000, { untilPeak: 0.05, minMs: 400 });
    await panel(page, { release: 12 });
    await waitForScopeQuiet(page, 'scp-v', 0.002);

    // The same pad hit SOFTLY (velocity 30): the same note, observed as long.
    await panel(page, { hit: [12, 30] });
    const soft = await readScopePeakOverWindow(page, 'scp-v', 3000, { untilNonzeroSamples: 50, minMs: 400 });
    await panel(page, { release: 12 });

    const what = `hard peak ${hard.peak.toFixed(4)} (${hard.polls} polls, ${hard.elapsedMs.toFixed(0)} ms), ` +
      `soft peak ${soft.peak.toFixed(4)} (${soft.polls} polls, ${soft.elapsedMs.toFixed(0)} ms)`;
    expect(hard.peak, `the hard hit is heard: ${what}`).toBeGreaterThan(0.05);
    expect(soft.nonzeroSamples, `the soft hit is heard too: ${what}`).toBeGreaterThan(50);
    // 30 against 127 is about a quarter of the level; allow for the voice's
    // own soft clipping, and fail if velocity does nothing.
    expect(soft.peak / hard.peak, `the soft hit is quieter: ${what}`).toBeLessThan(0.5);
    expect((await readSim(page)).errors).toEqual([]);
  });

  test(`simulated device: a held pad on ${voice.type} is heard when audio is rendered in the middle of the note-on`, async ({ page }) => {
    await laneVoiceOnKeyboard(page, voice);

    // The audio thread does not wait for the page: it can render between any
    // two of a note-on's writes. Hold the page after each write so that it does,
    // every time, for this one hit. The voice takes its loudness as the gate
    // rises, so a velocity written after the gate leaves the note silent.
    await page.evaluate(() => {
      const w = globalThis as unknown as { __heldWrites: number };
      w.__heldWrites = 0;
      const real = AudioParam.prototype.setValueAtTime;
      AudioParam.prototype.setValueAtTime = function (value, time) {
        const out = real.call(this, value, time);
        w.__heldWrites++;
        const until = performance.now() + 30; // several output buffers
        while (performance.now() < until) { /* the page is busy */ }
        return out;
      };
    });
    await panel(page, { hit: [12, 127] });
    const held = await readScopePeakOverWindow(page, 'scp-v', 3000, { untilPeak: 0.05, minMs: 400 });
    expect(await page.evaluate(() => (globalThis as unknown as { __heldWrites: number }).__heldWrites)).toBeGreaterThan(0);
    expect(held.peak, 'the held note is heard').toBeGreaterThan(0.05);
  });
}

// ── RECORD (owner, 2026-12-23): "shift+rec starts to record a new clip … if
// transport is stopped, it will start playing at beat 1 as soon as we hit a
// note … by default we play through the clip once and then stop recording."
// Changed 2026-12-24: "we should just enter Rec by pressing rec, not
// shift+rec, and this enters one-off mode. if we shift+rec then this puts us
// straight into overdub mode."

async function readNoteRec(page: Page) {
  return await page.evaluate(() => {
    const w = globalThis as unknown as { __patch: { nodes: Record<string, PatchNode> } };
    const d = w.__patch.nodes['cp-1']?.data as { noteRec?: unknown } | undefined;
    return (d?.noteRec ?? null) as { lane: number; slot: number; armed: boolean; recording: boolean; overdub: boolean } | null;
  });
}

async function readClipSteps(page: Page, index: number) {
  return await page.evaluate((k) => {
    const w = globalThis as unknown as { __patch: { nodes: Record<string, PatchNode> } };
    const d = w.__patch.nodes['cp-1']?.data as { clips?: Record<string, { lengthSteps: number; steps: Array<{ step: number; midi: number; velocity?: number }> }> } | undefined;
    const c = d?.clips?.[String(k)];
    return c ? { lengthSteps: c.lengthSteps, steps: c.steps.map((e) => ({ step: e.step, midi: e.midi, velocity: e.velocity })) } : null;
  }, index);
}

async function shiftRec(page: Page) {
  await panel(page, { down: MaschineButton.SHIFT });
  await panel(page, { press: MaschineButton.REC });
  await panel(page, { up: MaschineButton.SHIFT });
}

test('simulated device: REC records a new clip from the keyboard: the first note starts the clock, one pass, then it plays back', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnVoice(page);
  await pressConnect(page);
  await panel(page, { press: MaschineButton.KEYBOARD });
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 1');

  // REC: a new 16-step clip in lane 1's first slot, armed, once through.
  await panel(page, { press: MaschineButton.REC });
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 1 · Armed');
  expect(await readNoteRec(page)).toEqual({ lane: 0, slot: 0, armed: true, recording: false, overdub: false });
  expect((await readClipSteps(page, 0))?.lengthSteps).toBe(16);
  await page.waitForFunction(() => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.titles[1] === 'ARMED LANE 1 PLAY A NOTE');
  const armed = await readSim(page);
  expect([4, 5, 6, 7].map((k) => armed.legends[k])).toEqual(['Division', 'Length', 'Key', 'x2']);
  expect(ledState(armed.leds[MaschineLed.REC])).toBe(MaschineLedState.DimFlash);
  expect(await readParam(page, 'tl-1', 'running')).toBe(0);

  // The first note: the clock starts and the note is step 1.
  await panel(page, { hit: [12, 100] });
  await waitForParam(page, 'tl-1', 'running', 'eq', 1);
  await panel(page, { release: 12 });
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 1 · Rec');
  expect((await readClipSteps(page, 0))?.steps).toEqual([{ step: 0, midi: 60, velocity: 100 }]);

  // One pass, then the take ends by itself (bounded by the test's timeout).
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 1', { timeout: 15_000 });
  expect(await readNoteRec(page)).toBeNull();
  expect((await readClipSteps(page, 0))?.steps).toEqual([{ step: 0, midi: 60, velocity: 100 }]);
  expect(await readParam(page, 'tl-1', 'running')).toBe(1);

  // Nothing is held now: what sounds is the recorded clip, playing back.
  const heard = await readScopePeakOverWindow(page, 'scp-1', 4000, { untilRms: 0.05, minMs: 300 });
  expect(heard.polls).toBeGreaterThan(0);
  expect(heard.rms, `the recorded note plays back (${heard.polls} polls, ${heard.elapsedMs.toFixed(0)} ms)`).toBeGreaterThan(0.03);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: with slots 1 to 8 taken, REC records into slot 9, which plays back', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  const empty = { kind: 'note', lengthSteps: 16, root: 60, loop: true, steps: [] };
  await spawnVoice(page, Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((slot) => [String(clipIndex(slot, 0)), { ...empty }])));
  await pressConnect(page);
  const line = page.getByTestId('maschine-control-mode-line');
  await panel(page, { press: MaschineButton.KEYBOARD });
  await panel(page, { press: MaschineButton.REC });
  await expect(line).toHaveText('Play · Keyboard · Lane 1 · Armed');
  expect(await readNoteRec(page)).toEqual({ lane: 0, slot: 8, armed: true, recording: false, overdub: false });
  await panel(page, { hit: [12, 100] });
  await panel(page, { release: 12 });
  await expect(line).toHaveText('Play · Keyboard · Lane 1 · Rec');
  await expect(line).toHaveText('Play · Keyboard · Lane 1', { timeout: 15_000 });
  expect(await readNoteRec(page)).toBeNull();
  expect((await readClipSteps(page, clipIndex(8, 0)))?.steps).toEqual([{ step: 0, midi: 60, velocity: 100 }]);
  const heard = await readScopePeakOverWindow(page, 'scp-1', 4000, { untilRms: 0.05, minMs: 300 });
  expect(heard.rms, `slot 9 plays back (${heard.polls} polls, ${heard.elapsedMs.toFixed(0)} ms)`).toBeGreaterThan(0.03);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: with a clip playing, REC leaves it sounding; the first note brings in the new clip, which plays back (owner, 2026-12-26)', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  // lane 1's first clip has a note on every step, so it is never quiet for long
  await spawnVoice(page, {
    '0': { kind: 'note', lengthSteps: 4, root: 48, loop: true, steps: [0, 1, 2, 3].map((step) => ({ step, midi: 72, velocity: 127, lengthSteps: 1 })) },
  });
  await pressConnect(page);
  const line = page.getByTestId('maschine-control-mode-line');
  const playing = () =>
    page.evaluate(() => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, PatchNode> } };
      const d = w.__patch.nodes['cp-1']?.data as { playing?: Array<number | null>; queued?: Array<number | string | null> } | undefined;
      return [d?.playing?.[0] ?? null, d?.queued?.[0] ?? null];
    });
  await panel(page, { hit: [0, 100] });
  await panel(page, { release: 0 });
  await panel(page, { press: MaschineButton.PLAY });
  await waitForParam(page, 'tl-1', 'running', 'eq', 1);
  await expect.poll(playing).toEqual([0, null]);

  // Armed: a new clip waits in slot 2, and the lane goes on with its own.
  await panel(page, { press: MaschineButton.REC });
  await expect(line).toHaveText('Play · Keyboard · Lane 1 · Armed');
  expect((await readClipSteps(page, clipIndex(1, 0)))?.steps).toEqual([]);
  expect(await playing()).toEqual([0, null]);
  const stillHeard = await readScopePeakOverWindow(page, 'scp-1', 1500, { untilRms: 0.05, minMs: 300 });
  expect(stillHeard.rms, `the old clip is still heard while armed (${stillHeard.polls} polls)`).toBeGreaterThan(0.03);
  expect(await readNoteRec(page)).toMatchObject({ armed: true, recording: false });

  // The first note: the lane is on the new clip, with the note on step 1.
  await panel(page, { hit: [12, 110] });
  await expect(line).toHaveText('Play · Keyboard · Lane 1 · Rec');
  expect(await playing()).toEqual([1, null]);
  await panel(page, { release: 12 });
  expect((await readClipSteps(page, clipIndex(1, 0)))?.steps).toMatchObject([{ step: 0, midi: 60, velocity: 110 }]);

  // One pass, then it plays back: one note in 16 steps, so the lane goes quiet
  // and the note comes round again, which the first clip never does.
  await expect(line).toHaveText('Play · Keyboard · Lane 1', { timeout: 15_000 });
  expect(await playing()).toEqual([1, null]);
  const back = await countReturns(page, 'scp-1', 8000, 1);
  expect(back.returns, `the recorded note comes round (${back.polls} polls, ${back.elapsedMs.toFixed(0)} ms)`).toBeGreaterThanOrEqual(1);

  // REC, then REC with nothing played: the lane never left its clip, and no
  // empty clip is left behind.
  await panel(page, { press: MaschineButton.REC });
  await expect(line).toHaveText('Play · Keyboard · Lane 1 · Armed');
  expect(await readClipSteps(page, clipIndex(2, 0))).not.toBeNull();
  await panel(page, { press: MaschineButton.REC });
  await expect(line).toHaveText('Play · Keyboard · Lane 1');
  expect(await readClipSteps(page, clipIndex(2, 0))).toBeNull();
  expect(await playing()).toEqual([1, null]);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: SHIFT+REC from the pad view arms lane 1 at once as an overdub, and a lane button moves the take', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnVoice(page);
  await pressConnect(page);
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Pad · Lane 1');

  // The review the owner accepted on 2026-12-24: REC arms the lane on the
  // screens straight away, with the pads a keyboard.
  await shiftRec(page);
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 1 · Armed');
  expect(await readNoteRec(page)).toEqual({ lane: 0, slot: 0, armed: true, recording: false, overdub: true });
  expect((await readClipSteps(page, 0))?.steps).toEqual([]);
  await page.waitForFunction(() => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.titles[1] === 'OVERDUB LANE 1 PLAY NOTE');
  // the lane buttons flash: one of them moves the take
  await waitForLedState(page, MaschineLed.BUTTON_1 + 2, MaschineLedState.DimFlash);

  await panel(page, { press: MaschineButton.BUTTON_3 });
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 3 · Armed');
  expect(await readNoteRec(page)).toEqual({ lane: 2, slot: 0, armed: true, recording: false, overdub: true });
  expect(await readClipSteps(page, 0)).toBeNull(); // the empty clip it waited in is gone

  // A SHIFT tap switches overdub off; REC ends the take.
  await panel(page, { press: MaschineButton.SHIFT });
  await expect.poll(async () => (await readNoteRec(page))?.overdub).toBe(false);
  await panel(page, { press: MaschineButton.REC });
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 3');
  expect(await readNoteRec(page)).toBeNull();
  expect(await readClipSteps(page, clipIndex(0, 2)), 'nothing was played: no empty clip is left').toBeNull();
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: SELECT, DUPLICATE and SHIFT+pad undo work on the real clip player', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  // lane 1: a clip in slot 1 (the top-left pad) with one note
  await spawnVoice(page, { '0': { kind: 'note', lengthSteps: 16, root: 48, loop: true, steps: [{ step: 4, midi: 60, velocity: 100, lengthSteps: 1 }] } });
  await pressConnect(page);
  const line = page.getByTestId('maschine-control-mode-line');
  await expect(line).toHaveText('Play · Pad · Lane 1');

  // DUPLICATE held: the first pad is the clip, the next gets a copy.
  await panel(page, { down: MaschineButton.DUPLICATE });
  await panel(page, { hit: [0, 100] });
  await panel(page, { release: 0 });
  await panel(page, { hit: [1, 100] });
  await panel(page, { release: 1 });
  await panel(page, { up: MaschineButton.DUPLICATE });
  await expect.poll(async () => (await readClipSteps(page, clipIndex(1, 0)))?.steps).toEqual([{ step: 4, midi: 60, velocity: 100 }]);

  // SHIFT + pad 1 (bottom left): undo, through the clip player's own undo.
  await panel(page, { down: MaschineButton.SHIFT });
  await panel(page, { hit: [12, 100] });
  await panel(page, { release: 12 });
  await panel(page, { up: MaschineButton.SHIFT });
  await expect.poll(async () => await readClipSteps(page, clipIndex(1, 0))).toBeNull();

  // SELECT + pad: that clip in STEP.
  await panel(page, { down: MaschineButton.SELECT });
  await panel(page, { hit: [0, 100] });
  await panel(page, { release: 0 });
  await panel(page, { up: MaschineButton.SELECT });
  await expect(line).toHaveText('Play · Step · Lane 1 · Clip 1');
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: MUTE and SOLO work the mixer: a muted lane stays on its PRE send, a solo leaves the other sends on', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await spawnPatch(
    page,
    [MC, { id: 'cp-1', type: 'clipplayer', position: { x: 60, y: 660 }, domain: 'audio' }, ...laneRigNodes],
    laneRigEdges,
  );
  await pressConnect(page);
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Pad · Lane 1');
  const with_ = async (hold: number, lane: number) => {
    await panel(page, { down: hold });
    await panel(page, { press: MaschineButton.BUTTON_1 + lane });
    await panel(page, { up: hold });
  };
  await proveMute(page, (lane) => with_(MaschineButton.MUTE, lane));

  // SOLO lane 1: lane 2 is out of the master.
  await panel(page, { down: MaschineButton.SOLO });
  await panel(page, { press: MaschineButton.BUTTON_1 });
  await expectHeard(page, { ...EVERYTHING, lane2: 'silent' }, 'only lane 1 is in the master');
  // The lane buttons show it while SOLO is held.
  await waitForLedState(page, MaschineLed.BUTTON_1, MaschineLedState.Bright);
  await waitForLedState(page, MaschineLed.BUTTON_2, MaschineLedState.Dim);
  // SOLO lane 3, which is empty: what is left in the master is lane 2 coming
  // back on its return, so its send is still open.
  await panel(page, { press: MaschineButton.BUTTON_3 });
  await expectHeard(
    page,
    { lane1: 'silent', lane2: 'silent', master: 'heard', send1: 'heard' },
    'neither lane is in the master, and lane 2 is still heard from its return',
  );
  // The same button again: as it was.
  await panel(page, { press: MaschineButton.BUTTON_3 });
  await panel(page, { up: MaschineButton.SOLO });
  await expectHeard(page, EVERYTHING, 'solo off: both lanes are back');
  expect(await clipMutes(page, 'cp-1'), 'the clip player’s own lane mutes are not touched').toBeNull();
  expect((await readSim(page)).errors).toEqual([]);
});

/** Count, INSIDE THE PAGE, how often SCOPE's buffer comes back from quiet
 *  (RMS under 0.01) to loud (over 0.03) during `windowMs`, stopping early at
 *  `enough`. The first snapshot sets where it starts and is not counted, so a
 *  note already sounding is not an onset. Throws if it never got a buffer. */
async function countReturns(page: Page, nodeId: string, windowMs: number, enough: number) {
  const r = await page.evaluate(
    ({ id, windowMs, enough }) =>
      new Promise<{ returns: number; polls: number; elapsedMs: number }>((resolve) => {
        const w = globalThis as unknown as {
          __engine?: () => { read: (n: unknown, k: string) => unknown } | null;
          __patch: { nodes: Record<string, unknown> };
        };
        const t0 = performance.now();
        let state: 'loud' | 'quiet' | null = null;
        let returns = 0;
        let polls = 0;
        const timer = setInterval(() => {
          const snap = w.__engine?.()?.read(w.__patch.nodes[id], 'snapshot') as { ch1: Float32Array } | undefined;
          if (snap && snap.ch1.length > 0) {
            polls++;
            let e = 0;
            for (let i = 0; i < snap.ch1.length; i++) e += snap.ch1[i] * snap.ch1[i];
            const rms = Math.sqrt(e / snap.ch1.length);
            const now = rms > 0.03 ? 'loud' : rms < 0.01 ? 'quiet' : state;
            if (state === 'quiet' && now === 'loud') returns++;
            state = now;
          }
          const elapsedMs = performance.now() - t0;
          if (returns >= enough || elapsedMs >= windowMs) {
            clearInterval(timer);
            resolve({ returns, polls, elapsedMs });
          }
        }, 10);
      }),
    { id: nodeId, windowMs, enough },
  );
  if (r.polls === 0) throw new Error(`countReturns: no scope buffer in ${r.elapsedMs.toFixed(0)} ms`);
  return r;
}

test('simulated device: NOTE REPEAT plays a held key again and again at the tempo, and a held key without it sounds once', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnVoice(page);
  await pressConnect(page);
  await panel(page, { press: MaschineButton.KEYBOARD });
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText('Play · Keyboard · Lane 1');
  // 60 bpm and quarter notes: a hit every second, half of it sounding, so the
  // scope's buffer is quiet between hits.
  await setNodeParams(page, 'tl-1', { bpm: 60 });

  // The control: a key held without NOTE REPEAT sounds and never starts again.
  await panel(page, { hit: [12, 110] });
  const one = await readScopePeakOverWindow(page, 'scp-1', 1500, { untilRms: 0.05, minMs: 300 });
  expect(one.rms, 'the held key is heard').toBeGreaterThan(0.03);
  const steady = await countReturns(page, 'scp-1', 2500, 1);
  expect(steady.returns, `no repeats without NOTE REPEAT (${steady.polls} polls, ${steady.elapsedMs.toFixed(0)} ms)`).toBe(0);
  await panel(page, { release: 12 });
  await waitForScopeQuiet(page, 'scp-1', 0.01);

  // NOTE REPEAT held, turned to 1/4, then the key: it sounds again each beat.
  await panel(page, { down: MaschineButton.NOTE_REPEAT });
  await panel(page, { nav: -5 });
  await page.waitForFunction(() => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.overlays[1] === 'Repeat 1/4');
  await panel(page, { hit: [12, 110] });
  const again = await countReturns(page, 'scp-1', 5000, 2);
  expect(again.returns, `the key sounds again on the beat (${again.polls} polls, ${again.elapsedMs.toFixed(0)} ms)`).toBeGreaterThanOrEqual(2);
  await panel(page, { release: 12 });
  await panel(page, { up: MaschineButton.NOTE_REPEAT });
  await waitForScopeQuiet(page, 'scp-1', 0.01);
  expect((await readSim(page)).errors).toEqual([]);
});

// ── HELP (owner, 2026-12-24): "if we hold IDEA button it shoyld show us a
// mapping of what all the buttons currently do in that mode, using both
// screens". The pages are pictures the app draws, so this runs the real
// canvas and JPEG encoder and decodes what the device got.

/** Decode the last frame `screen` got, inside the page, and say what share of
 *  the pixels below the header are bright (text): about 0 for a blank page. */
async function brightShare(page: Page, screen: number): Promise<number> {
  return await page.evaluate(async (i) => {
    const f = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.last[i];
    if (!f) return -1;
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(f.jpeg)], { type: 'image/jpeg' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    const px = ctx.getImageData(0, 30, bmp.width, 200).data;
    let bright = 0;
    for (let k = 0; k < px.length; k += 4) if ((px[k] + px[k + 1] + px[k + 2]) / 3 > 128) bright++;
    return bright / (px.length / 4);
  }, screen);
}

test('simulated device: holding IDEAS shows a help picture on both screens, and letting go brings the knobs back', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnVoice(page);
  await pressConnect(page);
  const line = page.getByTestId('maschine-control-mode-line');
  await expect(line).toHaveText('Play · Pad · Lane 1');
  const before = await readSim(page);
  expect(before.frames).toEqual([0, 0]); // legends only: no pictures yet

  await panel(page, { down: MaschineButton.IDEAS });
  await expect(line).toHaveText(/^Help 1\/\d · Play · Pad · Lane 1$/);
  await waitForFrames(page, 0, 1);
  await waitForFrames(page, 1, 1);
  const held = await readSim(page);
  expect(held.titles[0]).toBe('HELP PAD LANE 1');
  expect([held.modes[0], held.modes[1]]).toEqual([MaschineScreenMode.Picture, MaschineScreenMode.Picture]);
  for (const screen of [0, 1]) {
    const share = await brightShare(page, screen);
    expect(share, `screen ${screen}: text was drawn`).toBeGreaterThan(0.01);
    expect(share, `screen ${screen}: not a white page`).toBeLessThan(0.4);
  }
  expect((await readFace(page)).thumbs.map((t) => t.kind)).toEqual(['frame', 'frame']);

  // The encoder turns the page: the right screen's title says which.
  const pages = Number(held.titles[1].split('/')[1]);
  await panel(page, { nav: 1 });
  await page.waitForFunction(
    (n) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.titles[1] === `HELP 2/${n}`,
    pages,
  );
  await waitForFrames(page, 1, 2);

  // While the help is up a press is looked up, not done: TAP's line is lit,
  // so its button is bright, and a button with nothing to do here is dark.
  await panel(page, { press: MaschineButton.TAP });
  await waitForLedState(page, MaschineLed.TAP, MaschineLedState.Bright);
  expect((await readSim(page)).leds[MaschineLed.MIXER]).toBe(0);
  expect(await readParam(page, 'tl-1', 'bpm')).toBe(200); // not tapped

  await panel(page, { up: MaschineButton.IDEAS });
  await expect(line).toHaveText('Play · Pad · Lane 1');
  await page.waitForFunction(() => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.modes[0] === 0);
  expect((await readSim(page)).titles[0]).toBe(before.titles[0]);
  expect((await readSim(page)).errors).toEqual([]);
});

// ── STAYING CONNECTED: the cable is pulled and put back, in the shipping face.
test('simulated device: a pulled cable says so, and plugging it back in carries on in the same place', async ({ page }) => {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [MC]);
  const board = await openBoard(page);
  await expect(board.getByTestId('maschine-control-disconnect')).toHaveCount(0);
  const note = board.locator('[data-testid$="-note"]');
  await expect(note).toContainText('MIDI');
  await expect(note).toContainText('local network');
  await board.locator(`${CONNECT} button`).click();
  await waitForConnectLabel(page, 'Connected');
  await expect(note).toHaveCount(0);

  await panel(page, { press: MaschineButton.BUTTON_2 });
  await panel(page, { press: MaschineButton.KEYBOARD });
  const line = page.getByTestId('maschine-control-mode-line');
  await expect(line).toHaveText('Play · Keyboard · Lane 2');

  const plug = (on: boolean) =>
    page.evaluate((v) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.plug(v), on);
  await plug(false);
  await waitForConnectLabel(page, 'Maschine unplugged');
  await expect(line).toHaveCount(0);
  await expect(note.getByRole('link', { name: 'Setup guide' })).toHaveAttribute('href', /^\/docs\/modules\/maschineControl/);
  await expect(laneShell(page, 'mc-1').getByTestId('maschine-control-tile-status')).toHaveText('Maschine unplugged');

  const hellos = (await readSim(page)).hellos;
  await plug(true);
  await waitForConnectLabel(page, 'Connected');
  await expect(line).toHaveText('Play · Keyboard · Lane 2');
  const back = await readSim(page);
  expect(back.hellos).toBeGreaterThan(hellos);
  expect(back.leds[MaschineLed.BUTTON_2], 'lane 2 is lit again').not.toBe(0);
  expect(back.errors).toEqual([]);

  await board.getByTestId('maschine-control-disconnect').click();
  await waitForConnectLabel(page, 'Connect Maschine');
  await expect(board.getByTestId('maschine-control-disconnect')).toHaveCount(0);
});

// ── DESIGN (PLUG-IN). Every screen is walked with the pads,
// the knobs, the encoder and the buttons above the screens, and the rack must
// not get one edit: Y.Doc updates are counted in the page, where they happen.
async function walkUntilTitle(page: Page, screen: number, title: string) {
  await page.waitForFunction(
    ([s, t]) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.titles[s as number] === t,
    [screen, title] as const,
  );
}

/** For the tests that boot a whole rack and play it: how long a slow CI machine
 *  may take before that is a failure. Nothing waits this long. */
const RACK_TEST_MS = 90_000;

/** Play until it is heard on both legs. A voice that was just made has nothing to
 *  say until its sound engine has loaded, so a first key can be too early. */
async function untilHeard(play: () => Promise<{ l: number; r: number }>) {
  let v = { l: 0, r: 0 };
  await expect.poll(async () => { v = await play(); return Math.min(v.l, v.r); }, { timeout: RACK_TEST_MS / 3 }).toBeGreaterThan(0.02);
  return v;
}

/** Both screens as the device got them, in the test's output, for looking at. */
const picturesOf = (page: Page, testInfo: TestInfo) => (name: string) =>
  Promise.all([0, 1].map(async (screen) => {
    await waitForFrames(page, screen, 1);
    const jpeg = await page.evaluate((i) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.last[i]!.jpeg, screen);
    await writeFile(testInfo.outputPath(`${name}-${screen}.jpg`), Uint8Array.from(jpeg));
  }));

/** Count every edit to the rack from here on. */
async function countRackEdits(page: Page) {
  await page.evaluate(() => {
    const w = globalThis as unknown as {
      __ydoc: { on(e: 'update', f: () => void): void; toJSON(): unknown };
      __designWalk: { updates: number; before: string };
    };
    const walk = { updates: 0, before: JSON.stringify(w.__ydoc.toJSON()) };
    w.__designWalk = walk;
    w.__ydoc.on('update', () => walk.updates++);
  });
  return () =>
    page.evaluate(() => {
      const w = globalThis as unknown as { __ydoc: { toJSON(): unknown }; __designWalk: { updates: number; before: string } };
      return { updates: w.__designWalk.updates, same: JSON.stringify(w.__ydoc.toJSON()) === w.__designWalk.before };
    });
}

/** All sixteen pads, each with every knob both ways, a turn and maybe a push. One
 *  call for all of it: on a slow machine every call to the page counts. */
async function walkEveryPad(page: Page, screen: RegExp, push: number | null = null) {
  await page.evaluate((push) => {
    const m = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
    for (let pad = 0; pad < 16; pad++) {
      m.hit(pad, 100);
      m.release(pad);
      for (let slot = 0; slot < 8; slot++) {
        m.turn(slot, 1);
        m.turn(slot, -1);
      }
      m.nav(1);
      if (push !== null) m.press(push);
    }
  }, push);
  await expect(page.getByTestId('maschine-control-mode-line')).toHaveText(screen);
}
/** Printed pad 1, the bottom left one: lane 1. */
async function pickLane1(page: Page) {
  await panel(page, { hit: [12, 100] });
  await panel(page, { release: 12 });
}

/** Press the button that does the edit, once it is lit: it stays dark until the
 *  device shows the screen that asks. The wait and the press are one call. */
const commitWith = (page: Page, key: 6 | 7 | 8) =>
  page.waitForFunction(([led, id]) => {
    const m = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
    if (!m.leds[led]) return false;
    m.press(id);
    return true;
  }, [MaschineLed[`BUTTON_${key}`], MaschineButton[`BUTTON_${key}`]] as const);

test('simulated device: PLUG-IN opens Design on both screens, a walk through all of it edits nothing, and a pulled cable closes it', async ({ page }, testInfo) => {
  test.setTimeout(RACK_TEST_MS);
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await spawnVoice(page);
  await pressConnect(page);
  const line = page.getByTestId('maschine-control-mode-line');
  await panel(page, { press: MaschineButton.KEYBOARD });
  await expect(line).toHaveText('Play · Keyboard · Lane 1');

  await panel(page, { press: MaschineButton.PLUGIN });
  await expect(line).toHaveText('Design · Rack · Lane 1');
  await waitForFrames(page, 0, 1);
  await waitForFrames(page, 1, 1);
  const open = await readSim(page);
  expect(open.titles[0]).toBe('DESIGN / LANE 1');
  expect([open.modes[0], open.modes[1]]).toEqual([MaschineScreenMode.Picture, MaschineScreenMode.Picture]);
  for (const screen of [0, 1]) {
    const share = await brightShare(page, screen);
    expect(share, `screen ${screen}: text was drawn`).toBeGreaterThan(0.005);
    expect(share, `screen ${screen}: not a white page`).toBeLessThan(0.4);
  }
  const pictures = picturesOf(page, testInfo);
  await pictures('design-rack');
  await waitForLedState(page, MaschineLed.PLUGIN, MaschineLedState.Bright);

  const walked = await countRackEdits(page);
  const lineIs = async (re: RegExp) => expect(line).toHaveText(re);
  const everyPad = (screen: RegExp, push?: number) => walkEveryPad(page, screen, push);
  await everyPad(/^Design · Rack · /);
  await pickLane1(page);
  await lineIs(/^Design · Rack · Lane 1$/);
  for (const b of [MaschineButton.BUTTON_5, MaschineButton.BUTTON_6, MaschineButton.MIXER, MaschineButton.BROWSER, MaschineButton.ERASE]) {
    await panel(page, { press: b });
    // Add and Remove have opened; button 1 leaves either.
    if (b !== MaschineButton.BUTTON_6 && b !== MaschineButton.MIXER) {
      await lineIs(/^Design · (Add|Review) · /);
      await panel(page, { press: MaschineButton.BUTTON_1 });
    }
    await lineIs(/^Design · Rack · /);
    await panel(page, { hit: [12, 100] });
    await panel(page, { release: 12 });
  }
  // The new screens, every pad, knob and turn: an edit is only ever looked at.
  await panel(page, { press: MaschineButton.BROWSER });
  await everyPad(/^Design · Add · Lane 1 · /);
  await pictures('design-add');
  await panel(page, { press: MaschineButton.BUTTON_1 });
  await lineIs(/^Design · Rack · Lane 1$/);
  await panel(page, { press: MaschineButton.ERASE });
  await everyPad(/^Design · Review · Lane 1 · /, MaschineButton.PUSH_ENCODER);
  await pictures('design-remove');
  await panel(page, { press: MaschineButton.BUTTON_1 });
  await lineIs(/^Design · Rack · Lane 1$/);
  await panel(page, { hit: [12, 100] });
  await panel(page, { release: 12 });
  await walkUntilTitle(page, 0, 'DESIGN / LANE 1');
  await panel(page, { press: MaschineButton.IDEAS }); // a tap keeps it up
  await lineIs(/^Help 1\/\d · Design · Rack · Lane 1$/);
  await panel(page, { press: MaschineButton.IDEAS });
  await lineIs(/^Design · Rack · Lane 1$/);
  expect(await walked(), 'the walk edited nothing').toEqual({ updates: 0, same: true });

  // The cable goes while Design is open: back in the view it was opened from.
  const plug = (on: boolean) =>
    page.evaluate((v) => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.plug(v), on);
  await plug(false);
  await waitForConnectLabel(page, 'Maschine unplugged');
  await plug(true);
  await waitForConnectLabel(page, 'Connected');
  await expect(line).toHaveText('Play · Keyboard · Lane 1');
  await page.waitForFunction(() => (globalThis as unknown as { __maschineSim: Sim }).__maschineSim.modes[0] === 0);

  // The counter works: a knob outside Design is an edit.
  await panel(page, { turn: [0, 1, 3] });
  await expect.poll(async () => (await walked()).updates).toBeGreaterThan(0);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: a walk through every screen of the Matrix edits nothing', async ({ page }, testInfo) => {
  test.setTimeout(RACK_TEST_MS);
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack?seed=none');
  await spawnVoice(page);
  await pressConnect(page);
  const lineIs = async (re: RegExp) => expect(page.getByTestId('maschine-control-mode-line')).toHaveText(re);
  const everyPad = (screen: RegExp, push?: number) => walkEveryPad(page, screen, push);
  const pictures = picturesOf(page, testInfo);
  await panel(page, { press: MaschineButton.PLUGIN });
  await lineIs(/^Design · Rack · Lane 1$/);
  const walked = await countRackEdits(page);

  // The Matrix: Patch out opens it on the module the voice goes into. The pads
  // pick crossings, whatever is behind them, and nothing is ever patched.
  await panel(page, { press: MaschineButton.BUTTON_8 });
  await lineIs(/^Design · Matrix · L1 → Loose$/);
  await everyPad(/^Design · Matrix · /);
  await pictures('design-matrix');
  await panel(page, { press: MaschineButton.BUTTON_3 });
  await lineIs(/^Design · Cables · /);
  await everyPad(/^Design · Cables · /);
  await pictures('design-cables');
  await panel(page, { press: MaschineButton.BUTTON_1 });
  // Its two pickers. A push there is Use, which only opens the Matrix again.
  for (const [button, picking, picture] of [
    [MaschineButton.BUTTON_5, /^Design · Pick to · /, 'design-pick'], [MaschineButton.BUTTON_2, /^Design · Pick from · /, null],
  ] as const) {
    await panel(page, { press: button });
    await lineIs(picking);
    await everyPad(picking);
    if (picture) await pictures(picture);
    await panel(page, { press: MaschineButton.BUTTON_1 });
    await lineIs(/^Design · Matrix · /);
  }
  await panel(page, { press: MaschineButton.BUTTON_1 });
  await lineIs(/^Design · Rack · /);
  // Patch out again, on a cable that is there: the question about unplugging it,
  // and every pad and a push while it is open.
  await panel(page, { press: MaschineButton.BUTTON_8 });
  await panel(page, { nav: 1 });
  await panel(page, { nav: -1 });
  await panel(page, { press: MaschineButton.BUTTON_7 });
  await lineIs(/^Design · Review · /);
  await everyPad(/^Design · Review · /, MaschineButton.PUSH_ENCODER);
  await pictures('design-unplug');
  expect(await walked(), 'the walk edited nothing').toEqual({ updates: 0, same: true });
  // The counter works: button 6 answers, and that is an edit.
  await commitWith(page, 6);
  await expect.poll(async () => (await walked()).updates).toBeGreaterThan(0);
  expect((await readSim(page)).errors).toEqual([]);
});

// ── DESIGN BUILDS A VOICE (AGENTS rule 8). From an empty lane, with nothing but
// the simulated panel: browse to a voice, add it, play it from KEYBOARD, and hear
// it on BOTH legs of the master. Then take it out again from the panel, and the
// same key is silent; undo from the panel, and it is heard. The rack's own wiring
// does all of it: the test draws only the two meter cables off the master.
test('simulated device: Design adds a voice to an empty lane, and the keyboard plays it on both master legs', async ({ page }, testInfo) => {
  test.setTimeout(RACK_TEST_MS);
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack');
  await waitForPinnedTrio(page);
  expect(await laneMembers(page, 3)).toEqual([]);
  await addToRack(
    page,
    [
      { ...MC, position: { x: 700, y: 60 } },
      { id: 'scp-l', type: 'scope', position: { x: 1400, y: 60 }, domain: 'audio', params: { timeMs: 200 } },
      { id: 'scp-r', type: 'scope', position: { x: 1400, y: 400 }, domain: 'audio', params: { timeMs: 200 } },
    ],
    [
      { id: 'e-l', from: { nodeId: 'pinned-mixmstrs', portId: 'masterL' }, to: { nodeId: 'scp-l', portId: 'ch1' } },
      { id: 'e-r', from: { nodeId: 'pinned-mixmstrs', portId: 'masterR' }, to: { nodeId: 'scp-r', portId: 'ch1' } },
    ],
  );
  await connectFromDock(page);
  const line = page.getByTestId('maschine-control-mode-line');
  await expect(line).toHaveText('Play · Pad · Lane 1');

  // PLUG-IN, printed pad 3, BROWSER: lane 3 is empty, so it opens on whole voices.
  await panel(page, { press: MaschineButton.PLUGIN });
  await panel(page, { hit: [14, 100] });
  await panel(page, { release: 14 });
  await expect(line).toHaveText('Design · Rack · Lane 3');
  await panel(page, { press: MaschineButton.BROWSER });
  await expect(line).toHaveText(/^Design · Add · Lane 3 · /);
  // Turn until the line names it; the list stops at its end, so this ends too.
  for (let at = ''; !(await line.textContent())!.endsWith('· Tidy VCO'); ) {
    const was = (await line.textContent())!;
    expect(was, 'the list ended before Tidy VCO').not.toBe(at);
    at = was;
    await panel(page, { nav: 1 });
    await expect(line).not.toHaveText(was);
  }
  expect(await laneMembers(page, 3), 'browsing adds nothing').toEqual([]);
  await commitWith(page, 8);
  await expect.poll(async () => (await laneMembers(page, 3)).length).toBe(1);
  await expect(line).toHaveText('Design · Rack · Lane 3');
  const id = (await laneMembers(page, 3))[0]!;
  await expect.poll(() => laneCables(page)).toEqual(expect.arrayContaining([
    `pinned-clipplayer.vel3->${id}.vel`, `${id}.out_l->pinned-mixmstrs.ch3L`, `${id}.out_r->pinned-mixmstrs.ch3R`,
  ]));

  // KEYBOARD leaves Design on the lane it was on.
  await panel(page, { press: MaschineButton.KEYBOARD });
  await expect(line).toHaveText('Play · Keyboard · Lane 3');
  // Several presses in one call: on a slow machine every call to the page counts.
  const keys = (...ids: number[]) =>
    page.evaluate((list) => {
      const m = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
      for (const b of list) m.press(b);
    }, ids);
  const play = async (windowMs: number, opts?: Parameters<typeof readScopePeakOverWindow>[3]) => {
    await panel(page, { hit: [12, 127] });
    const [l, r] = await Promise.all(['scp-l', 'scp-r'].map((id) => readScopePeakOverWindow(page, id, windowMs, opts)));
    await panel(page, { release: 12 });
    return { l: l!.peak, r: r!.peak };
  };
  const quiet = () => Promise.all(['scp-l', 'scp-r'].map((id) => waitForScopeQuiet(page, id, 0.0005)));
  const heard = { untilPeak: 0.02, minMs: 200 };
  await quiet();
  const first = await untilHeard(() => play(3000, heard));
  await quiet();

  // ERASE asks; ERASE and button 8 do not answer; button 6 does.
  await keys(MaschineButton.PLUGIN, MaschineButton.ERASE, MaschineButton.ERASE, MaschineButton.BUTTON_8);
  await expect(line).toHaveText('Design · Review · Lane 3 · Tidy VCO');
  expect(await laneMembers(page, 3)).toEqual([id]);
  await commitWith(page, 6);
  await expect.poll(() => laneMembers(page, 3)).toEqual([]);
  await panel(page, { press: MaschineButton.KEYBOARD });
  await expect(line).toHaveText('Play · Keyboard · Lane 3');
  const without = await play(1000);

  // SHIFT + printed pad 1 in Design is the app's undo.
  await keys(MaschineButton.PLUGIN);
  await page.evaluate((shift) => {
    const m = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
    m.down(shift);
    m.hit(12, 100);
    m.release(12);
    m.up(shift);
  }, MaschineButton.SHIFT);
  await expect.poll(() => laneMembers(page, 3)).toEqual([id]);
  await expect.poll(() => laneCables(page)).toEqual(expect.arrayContaining([`${id}.out_l->pinned-mixmstrs.ch3L`]));
  await panel(page, { press: MaschineButton.KEYBOARD });
  await expect(line).toHaveText('Play · Keyboard · Lane 3');
  const back = await untilHeard(() => play(3000, heard));

  const what = [['added', first], ['taken out', without], ['undone', back]]
    .map(([n, v]) => `${n as string}: L ${(v as { l: number }).l.toFixed(4)} R ${(v as { r: number }).r.toFixed(4)}`).join(', ');
  testInfo.annotations.push({ type: 'master peaks', description: what });
  console.log(`[design voice] ${what}`);
  for (const v of [first, back]) {
    expect(v.l, `left leg is heard: ${what}`).toBeGreaterThan(0.02);
    expect(v.r, `right leg is heard: ${what}`).toBeGreaterThan(0.02);
  }
  expect(Math.max(without.l, without.r), `silent without it: ${what}`).toBeLessThan(0.002);
  expect((await readSim(page)).errors).toEqual([]);
});

// ── THE MATRIX MAKES THE CABLE (AGENTS rule 8). A voice in a lane is heard; its
// cable to the mixer is unplugged from the panel, and the same key is silent;
// the cable is made again by hand from the panel, and it is heard on BOTH legs of
// the master. The test draws only the two meter cables. The app's undo of the two
// is the test after it.
/** A Tidy VCO dropped into lane 1, which the lane wires to the mixer. */
async function voiceInLane1(page: Page) {
  await installSimulatedMaschine(page, 'open');
  await page.goto('/rack');
  await waitForPinnedTrio(page);
  await dropFromPalette(page, 'tidyVco', LANE1_DROP);
  await expect.poll(async () => (await laneMembers(page, 1)).length).toBe(1);
  const voice = (await laneMembers(page, 1))[0]!;
  /** Its cables to the mixer, however they were made. */
  const toMixer = () =>
    page.evaluate((id) => {
      const w = globalThis as unknown as { __patch: { edges: Record<string, { source: { nodeId: string; portId: string }; target: { nodeId: string; portId: string } } | undefined> } };
      return Object.values(w.__patch.edges)
        .filter((e) => e?.source.nodeId === id && e.target.nodeId === 'pinned-mixmstrs')
        .map((e) => `${e!.source.portId}->${e!.target.portId}`).sort();
    }, voice);
  return toMixer;
}
const VOICE_PAIR = ['out_l->ch1L', 'out_r->ch1R'];

/** Several presses in one call; `shiftHit` is a pad with SHIFT held. */
async function presses(page: Page, ...steps: Array<{ press?: number; hit?: number; nav?: number; shiftHit?: number }>) {
  await page.evaluate(([list, shift]) => {
    const m = (globalThis as unknown as { __maschineSim: Sim }).__maschineSim;
    for (const e of list) {
      if (e.shiftHit !== undefined) m.down(shift);
      const pad = e.hit ?? e.shiftHit;
      if (pad !== undefined) {
        m.hit(pad, 100);
        m.release(pad);
      }
      if (e.shiftHit !== undefined) m.up(shift);
      if (e.nav !== undefined) m.nav(e.nav);
      if (e.press !== undefined) m.press(e.press);
    }
  }, [steps, MaschineButton.SHIFT] as const);
}

test('simulated device: the Matrix unplugs a voice from the mixer and patches it back, and both master legs follow', async ({ page }, testInfo) => {
  test.setTimeout(RACK_TEST_MS);
  const toMixer = await voiceInLane1(page);
  await addToRack(
    page,
    [
      { ...MC, position: { x: 700, y: 60 } },
      { id: 'scp-l', type: 'scope', position: { x: 1400, y: 60 }, domain: 'audio', params: { timeMs: 200 } },
      { id: 'scp-r', type: 'scope', position: { x: 1400, y: 400 }, domain: 'audio', params: { timeMs: 200 } },
    ],
    [
      { id: 'e-l', from: { nodeId: 'pinned-mixmstrs', portId: 'masterL' }, to: { nodeId: 'scp-l', portId: 'ch1' } },
      { id: 'e-r', from: { nodeId: 'pinned-mixmstrs', portId: 'masterR' }, to: { nodeId: 'scp-r', portId: 'ch1' } },
    ],
  );
  await expect.poll(toMixer, 'the lane wires it').toEqual(VOICE_PAIR);
  await connectFromDock(page);
  const line = page.getByTestId('maschine-control-mode-line');
  await expect(line).toHaveText('Play · Pad · Lane 1');

  const play = async (windowMs: number, opts?: Parameters<typeof readScopePeakOverWindow>[3]) => {
    await panel(page, { hit: [12, 127] });
    const [l, r] = await Promise.all(['scp-l', 'scp-r'].map((id) => readScopePeakOverWindow(page, id, windowMs, opts)));
    await panel(page, { release: 12 });
    return { l: l!.peak, r: r!.peak };
  };
  const quiet = () => Promise.all(['scp-l', 'scp-r'].map((id) => waitForScopeQuiet(page, id, 0.0005)));
  const heard = { untilPeak: 0.02, minMs: 200 };
  const KEYS = { press: MaschineButton.KEYBOARD };

  await presses(page, KEYS);
  await expect(line).toHaveText('Play · Keyboard · Lane 1');
  await quiet();
  const first = await untilHeard(() => play(3000, heard));

  // Patch out opens on the cable the lane made. A turn on and back picks it;
  // button 7 asks, and neither 7, 8, a push nor a pad answers.
  await presses(page, { press: MaschineButton.PLUGIN }, { press: MaschineButton.BUTTON_8 }, { nav: 1 }, { nav: -1 });
  await expect(line).toHaveText('Design · Matrix · L1 → Built-ins');
  await presses(page, { press: MaschineButton.BUTTON_7 }, { press: MaschineButton.BUTTON_7 }, { press: MaschineButton.BUTTON_8 }, { press: MaschineButton.PUSH_ENCODER }, { hit: 0 });
  await expect(line).toHaveText('Design · Review · L1 → Built-ins');
  expect(await toMixer()).toEqual(VOICE_PAIR);
  await commitWith(page, 6);
  await expect.poll(toMixer).toEqual([]);
  await presses(page, KEYS);
  await expect(line).toHaveText('Play · Keyboard · Lane 1');
  await quiet();
  const without = await play(1000);
  expect(await toMixer(), 'the lane leaves it out').toEqual([]);

  // Back in the Matrix, on the same crossing: Connect.
  await presses(page, { press: MaschineButton.PLUGIN }, { press: MaschineButton.BUTTON_8 }, { nav: 1 }, { nav: -1 });
  await expect(line).toHaveText('Design · Matrix · L1 → Built-ins');
  expect(await toMixer(), 'picking patches nothing').toEqual([]);
  await commitWith(page, 8);
  await expect.poll(toMixer).toEqual(VOICE_PAIR);
  await presses(page, KEYS);
  await expect(line).toHaveText('Play · Keyboard · Lane 1');
  const back = await untilHeard(() => play(3000, heard));

  const what = [['by the lane', first], ['unplugged', without], ['patched', back]]
    .map(([n, v]) => `${n as string}: L ${(v as { l: number }).l.toFixed(4)} R ${(v as { r: number }).r.toFixed(4)}`).join(', ');
  testInfo.annotations.push({ type: 'master peaks', description: what });
  console.log(`[design matrix] ${what}`);
  for (const v of [first, back]) {
    expect(v.l, `left leg is heard: ${what}`).toBeGreaterThan(0.02);
    expect(v.r, `right leg is heard: ${what}`).toBeGreaterThan(0.02);
  }
  expect(Math.max(without.l, without.r), `silent without it: ${what}`).toBeLessThan(0.002);
  expect((await readSim(page)).errors).toEqual([]);
});

test('simulated device: an unplug and a connect from the Matrix are two undo steps, one taken back from the device and one with Cmd-Z', async ({ page }) => {
  test.setTimeout(RACK_TEST_MS);
  const toMixer = await voiceInLane1(page);
  await addToRack(page, [{ ...MC, position: { x: 700, y: 60 } }], []);
  await expect.poll(toMixer, 'the lane wires it').toEqual(VOICE_PAIR);
  await connectFromDock(page);
  const line = page.getByTestId('maschine-control-mode-line');
  await expect(line).toHaveText('Play · Pad · Lane 1');

  await presses(page, { press: MaschineButton.PLUGIN }, { press: MaschineButton.BUTTON_8 }, { nav: 1 }, { nav: -1 }, { press: MaschineButton.BUTTON_7 });
  await commitWith(page, 6);
  await expect.poll(toMixer).toEqual([]);
  await expect(line).toHaveText('Design · Matrix · L1 → Built-ins');
  await commitWith(page, 8);
  await expect.poll(toMixer).toEqual(VOICE_PAIR);

  // SHIFT + printed pad 1 takes back the cable, Cmd-Z the unplugging.
  await presses(page, { shiftHit: 12 });
  await expect.poll(toMixer).toEqual([]);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(toMixer).toEqual(VOICE_PAIR);
  expect((await readSim(page)).errors).toEqual([]);
});

// ── TWO PEOPLE, ONE RACK. The Maschine belongs to the SECOND person in the room,
// who may not clear or load over everybody's rack but may patch it like anyone.
// While they stand on a question or in the Matrix, the first person changes what
// is on the screens. The transport is the real one, as in rack-share.spec.ts.
test('@collab simulated device: another person changes the rack under an open Design screen, and the old edit is refused', async ({ browser }) => {
  test.setTimeout(180_000);
  const poll = { timeout: SYNC_BUDGET_MS };
  const here = async (url: string, sim: boolean) => {
    const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    if (sim) await installSimulatedMaschine(page, 'open');
    await page.goto(url);
    return { ctx, page };
  };
  const first = await here('/rack', false);
  const others = [first];
  try {
    await waitForPinnedTrio(first.page);
    await dropFromPalette(first.page, 'tidyVco', LANE1_DROP);
    await expect.poll(async () => (await laneMembers(first.page, 1)).length).toBe(1);
    const voice = (await laneMembers(first.page, 1))[0]!;
    await addToRack(first.page, [
      { ...MC, position: { x: 700, y: 60 } }, { id: 'scp', type: 'scope', position: { x: 1400, y: 60 }, domain: 'audio' },
    ], []);
    await first.page.getByTestId('workflow-file-trigger').click();
    await first.page.getByTestId('workflow-file-share').click();
    await first.page.waitForURL(/\/r\/[A-Za-z0-9_-]{8,}#[A-Za-z0-9_-]{16,}$/);
    await expect(first.page.getByTestId('role-badge')).toHaveAttribute('data-role', 'collaborator', poll);

    const second = await here(first.page.url(), true);
    others.push(second);
    const { page } = second;
    await expect(page.getByTestId('role-badge')).toHaveAttribute('data-role', 'collaborator', poll);
    await page.waitForFunction((id) => !!(globalThis as unknown as { __patch?: { nodes: Record<string, unknown> } }).__patch?.nodes[id], voice, poll);
    // The sheet that asks for a click before there is sound may lie over the page.
    await page.addLocatorHandler(page.getByTestId('audio-gate'), async (gate) => {
      await gate.click({ position: { x: 12, y: 12 }, timeout: 2_000 }).catch(() => {});
    });
    await connectFromDock(page);
    const line = page.getByTestId('maschine-control-mode-line');
    await expect(line).toHaveText('Play · Pad · Lane 1');
    const has = (id: string) => page.evaluate((n) => !!(globalThis as unknown as { __patch: { nodes: Record<string, unknown> } }).__patch.nodes[n], id);
    const says = async () => (await readSim(page)).overlays[0];

    // "Take out Tidy VCO?" is on the device. The first person patches a cable from
    // it; the moment it arrives, the old question is answered.
    await presses(page, { press: MaschineButton.PLUGIN }, { press: MaschineButton.ERASE });
    await expect(line).toHaveText('Design · Review · Lane 1 · Tidy VCO');
    await page.waitForFunction((led) => !!(globalThis as unknown as { __maschineSim: Sim }).__maschineSim.leds[led], MaschineLed.BUTTON_6);
    await addToRack(first.page, [], [{ id: 'by-hand', from: { nodeId: voice, portId: 'out_l' }, to: { nodeId: 'scp', portId: 'ch1' } }]);
    await page.waitForFunction((id) => {
      const w = globalThis as unknown as { __patch: { edges: Record<string, unknown> }; __maschineSim: Sim };
      if (!w.__patch.edges['by-hand']) return false;
      w.__maschineSim.press(id);
      return true;
    }, MaschineButton.BUTTON_6, poll);
    await expect.poll(says).toBe('It changed: look');
    expect(await has(voice), 'the old edit was not made').toBe(true);

    // Patch out: the Matrix, on the voice's cable. The first person takes the voice
    // out altogether; the screens say so, and no button patches anything else.
    await presses(page, { press: MaschineButton.BUTTON_1 }, { press: MaschineButton.BUTTON_8 }, { nav: 1 }, { nav: -1 });
    await expect(line).toHaveText(/^Design · Matrix · L1 → /);
    await page.waitForFunction((led) => !!(globalThis as unknown as { __maschineSim: Sim }).__maschineSim.leds[led], MaschineLed.BUTTON_7);
    await first.page.evaluate((id) => {
      const w = globalThis as unknown as {
        __patch: {
          nodes: Record<string, { data?: { columns?: Record<string, string[]> } }>;
          edges: Record<string, { source: { nodeId: string }; target: { nodeId: string } }>;
        };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        for (const [e, c] of Object.entries(w.__patch.edges)) if (c.source.nodeId === id || c.target.nodeId === id) delete w.__patch.edges[e];
        const lane = w.__patch.nodes['pinned-mixmstrs']!.data!.columns!['1']!;
        lane.splice(lane.indexOf(id), 1);
        delete w.__patch.nodes[id];
      });
    }, voice);
    await page.waitForFunction((led) => !(globalThis as unknown as { __maschineSim: Sim }).__maschineSim.leds[led], MaschineLed.BUTTON_7, poll);
    const cables = () => page.evaluate(() => Object.keys((globalThis as unknown as { __patch: { edges: Record<string, unknown> } }).__patch.edges).sort());
    const before = await cables();
    await presses(page, { press: MaschineButton.BUTTON_7 }, { hit: 0 }, { press: MaschineButton.BUTTON_8 }, { press: MaschineButton.PUSH_ENCODER });
    await expect.poll(says).toBe('It has gone');
    expect(await cables()).toEqual(before);

    // The first person records on a TWOTRACKS among the
    // loose modules. Only their browser has the tape, and the device still refuses.
    const tape = (action: 'rec' | 'play' | 'stop') =>
      first.page.evaluate(async (what) => {
        const w = globalThis as unknown as {
          __ensureEngine: () => Promise<{ read(node: unknown, key: string): unknown }>;
          __patch: { nodes: Record<string, unknown> };
        };
        const port = (await w.__ensureEngine()).read(w.__patch.nodes['tape'], 'workletPort') as MessagePort | undefined;
        port?.postMessage({ type: 'transport', reel: 'a', action: what });
        return !!port;
      }, action);
    /** Does the second person's browser know that somebody is recording on it? */
    const told = () =>
      page.evaluate(() => {
        const { awareness } = (globalThis as unknown as {
          __provider: { awareness: { getStates(): Map<number, { recordingNodeIds?: string[] }> } };
        }).__provider;
        return [...awareness.getStates().values()].some((s) => s.recordingNodeIds?.includes('tape') ?? false);
      });
    await addToRack(first.page, [{ id: 'tape', type: 'twotracks', position: { x: 1400, y: 400 }, domain: 'audio' }], []);
    await expect.poll(() => has('tape'), poll).toBe(true);
    await expect.poll(() => tape('rec'), poll).toBe(true);
    await tape('play');
    await expect.poll(told, poll).toBe(true);
    // Back to Rack, on to Loose, and through its modules to the tape.
    await presses(page, { press: MaschineButton.BUTTON_1 });
    await expect(line).toHaveText(/^Design · Rack · /);
    for (let n = 0; n < 3 && !/Loose$/.test((await line.textContent())!); n++) await presses(page, { press: MaschineButton.BUTTON_4 });
    await expect(line).toHaveText('Design · Rack · Loose');
    // ERASE on each in turn: the others ask (button 1 keeps them), or say no for
    // reasons of their own.
    for (let n = 0; n < 12; n++) {
      await presses(page, { press: MaschineButton.ERASE });
      if ((await says()) === 'Someone is recording') break;
      if ((await readSim(page)).titles[0]!.startsWith('NOW')) await presses(page, { press: MaschineButton.BUTTON_1 });
      await presses(page, { nav: 1 });
    }
    expect(await says()).toBe('Someone is recording');
    expect(await has('tape')).toBe(true);
    // They stop, and the same press asks the question again.
    await tape('stop');
    await expect.poll(told, poll).toBe(false);
    await presses(page, { press: MaschineButton.ERASE });
    await expect(line).toHaveText(/^Design · Review · Loose · TWOTRACKS/i);
    await commitWith(page, 6);
    await expect.poll(() => first.page.evaluate(() => 'tape' in (globalThis as unknown as { __patch: { nodes: object } }).__patch.nodes), poll).toBe(false);

    // The second person may edit: what they add from the device reaches the first.
    await expect(line).toHaveText(/^Design · Rack · /);
    await presses(page, { hit: 14 }, { press: MaschineButton.BROWSER });
    await expect(line).toHaveText(/^Design · Add · Lane 3 · /);
    await commitWith(page, 8);
    await expect.poll(async () => (await laneMembers(first.page, 3)).length, poll).toBe(1);
    expect(await laneMembers(page, 3)).toEqual(await laneMembers(first.page, 3));
    expect((await readSim(page)).errors).toEqual([]);
  } finally {
    await Promise.all(others.map((o) => o.ctx.close().catch(() => {})));
  }
});
