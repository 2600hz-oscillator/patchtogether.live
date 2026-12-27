// The wiring key's claims, checked against the modules it names.
import { describe, expect, it } from 'vitest';
// The registries fill themselves as these load.
import '$lib/audio/modules';
import '$lib/video/modules';
import '$lib/meta/modules';
import { listModuleDefs } from '$lib/audio/module-registry';
import { listVideoModuleDefs } from '$lib/video/module-registry';
import { listMetaModuleDefs } from '$lib/meta/module-registry';
import { shortcutLabel } from '$lib/graph/shortcuts';
import { WORKFLOW_PINNED_MODULES } from '$lib/graph/workflow-pins';
import { CLIP_LANES } from '$lib/audio/modules/clip-types';
import { INK, wordsIn } from './help-svg';
import { DEFAULT_CABLES, WIRING_KEY_SIZE, wiringKeyDrawing } from './wiring-key';

interface PortDef {
  type: string;
  inputs?: readonly { id: string; type: string }[];
  outputs?: readonly { id: string; type: string }[];
}
const defs = [
  ...(listModuleDefs() as unknown as PortDef[]),
  ...(listVideoModuleDefs() as unknown as PortDef[]),
  ...(listMetaModuleDefs() as unknown as PortDef[]),
];
const def = (type: string) => {
  const d = defs.find((x) => x.type === type);
  if (!d) throw new Error(`${type} is not registered`);
  return d;
};

describe('wiring key: the default cables', () => {
  it('every cable joins a real output to a real input of the right kind', () => {
    for (const c of DEFAULT_CABLES) {
      const out = def(c.from.type).outputs?.find((p) => p.id === c.from.port);
      const inp = def(c.to.type).inputs?.find((p) => p.id === c.to.port);
      expect(out, `${c.from.type}.${c.from.port}`).toBeDefined();
      expect(inp, `${c.to.type}.${c.to.port}`).toBeDefined();
      expect(out!.type, `${c.from.type}.${c.from.port}`).toBe(c.kind);
    }
  });

  it('lists no cable twice', () => {
    const keys = DEFAULT_CABLES.map((c) => `${c.from.type}.${c.from.port}>${c.to.type}.${c.to.port}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('wiring key: the drawing', () => {
  const nodes = wiringKeyDrawing();
  const words = wordsIn(nodes);

  it('names the four things the owner asked for', () => {
    for (const name of ['CLIP PLAYER', 'MIXMSTRS', 'SYNESTHESIA', 'RECORDERBOX']) expect(words).toContain(name);
  });

  it('draws one solid line per default cable and no more', () => {
    const solid = nodes.filter((n) => n.t === 'path' && !n.dash && n.op == null && n.sw >= 2.2);
    const audio = DEFAULT_CABLES.filter((c) => c.kind === 'audio').length;
    const video = DEFAULT_CABLES.filter((c) => c.kind === 'video').length;
    expect(solid.filter((n) => n.t === 'path' && n.stroke === INK.audio).length).toBe(audio);
    expect(solid.filter((n) => n.t === 'path' && n.stroke === INK.video).length).toBe(video);
    expect(solid.length).toBe(DEFAULT_CABLES.length);
  });

  it('shows the real hotkey on each box that has one', () => {
    const key = (type: string) => shortcutLabel(WORKFLOW_PINNED_MODULES.find((s) => s.type === type)!.shortcut);
    const caps = nodes.filter((n) => n.t === 'text' && n.mono && n.bold && n.s.length === 1).map((n) => (n as { s: string }).s);
    expect(caps.sort()).toEqual([key('clipplayer'), key('mixmstrs'), shortcutLabel('synesthesia')].sort());
  });

  it('draws every lane and a mixer channel for each', () => {
    for (let i = 1; i <= CLIP_LANES; i++) {
      expect(words).toContain(`lane ${i}`);
      expect(words).toContain(`ch ${i}`);
    }
  });

  it('stays inside its frame', () => {
    for (const n of nodes) {
      if (n.t !== 'rect') continue;
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.x + n.w).toBeLessThanOrEqual(WIRING_KEY_SIZE.width);
      expect(n.y + n.h).toBeLessThanOrEqual(WIRING_KEY_SIZE.height);
    }
  });
});
