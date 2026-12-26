// The Maschine+ guide (/docs/modules/maschineControl). Its pictures and
// control lists come from the real modes running on a sample rack
// (maschine-docs-rig.ts), so these tests hold the page to that: every line
// IDEAS shows in a view is on the page for that view, the panel lights are
// the modes' own, and the "not used yet" list is what no view uses.
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { render } from 'svelte/server';
import MaschineDocs, { maschineUnusedButtons } from './MaschineDocs.svelte';
import { MASCHINE_DIAGRAM_SPOTS } from './MaschineDiagram.svelte';
import { MASCHINE_DOCS_VIEWS, MaschineDocsRig, maschineDocsHelp, maschineDocsLight } from './maschine-docs-rig';
import { GUIDE_PAGES, guideFor } from './module-guides';
import { MASCHINE_SHIFT_PADS } from '$lib/control/maschine/maschine-modes';
import { MASCHINE_LED_PAD, MaschineButton, MaschineLed } from '$lib/control/maschine/maschine-protocol';
import { MASCHINE_CONTROL_TYPE } from '$lib/meta/modules/maschine-control';

const page = (initialView: (typeof MASCHINE_DOCS_VIEWS)[number]['id'] = 'pad') =>
  render(MaschineDocs as never, { props: { initialView } } as never).body;

/** Text as Svelte writes it into HTML. */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** One table's rows, by its test id. */
function rows(html: string, testid: string): string {
  const at = html.indexOf(`data-testid="${testid}"`);
  expect(at, testid).toBeGreaterThan(0);
  return html.slice(at, html.indexOf('</table>', at));
}

describe('the Maschine+ guide', () => {
  it('right-click → View docs lands on it: the route is the module type, and the catalog lists it', () => {
    const route = fileURLToPath(new URL(`../../routes/docs/modules/${MASCHINE_CONTROL_TYPE}/+page.svelte`, import.meta.url));
    expect(existsSync(route), route).toBe(true);
    expect(GUIDE_PAGES.some((g) => g.slug === MASCHINE_CONTROL_TYPE)).toBe(true);
    expect(guideFor(MASCHINE_CONTROL_TYPE)?.href).toBe(`/docs/modules/${MASCHINE_CONTROL_TYPE}`);
  });

  it('in every view, the tables hold every line IDEAS shows there, on the side it shows it', () => {
    for (const v of MASCHINE_DOCS_VIEWS) {
      const html = page(v.id);
      const help = maschineDocsHelp(v.id);
      expect(help.length, v.id).toBeGreaterThan(0);
      const left = rows(html, 'maschine-left-table');
      const right = rows(html, 'maschine-right-table');
      for (const [l, r] of help) {
        for (const line of l.lines) {
          expect(left, `${v.id}: ${line.keys}`).toContain(esc(line.keys));
          expect(left, `${v.id}: ${line.does}`).toContain(esc(line.does));
        }
        for (const line of r.lines) {
          expect(right, `${v.id}: ${line.keys}`).toContain(esc(line.keys));
          expect(right, `${v.id}: ${line.does}`).toContain(esc(line.does));
        }
      }
      const lines = (t: string) => (t.match(/<tr>/g) ?? []).length;
      expect(lines(left), v.id).toBe(help.flatMap((p) => p[0].lines).length);
      expect(lines(right), v.id).toBe(help.flatMap((p) => p[1].lines).length);
    }
  });

  it('the panel lights are the modes’ own: a playing clip bright, a waiting one flashing, REC flashing when armed', () => {
    const pad = new MaschineDocsRig('pad').snapshot();
    const light = (leds: Uint8Array, i: number) => maschineDocsLight(leds[i]!);
    expect(light(pad.leds, MASCHINE_LED_PAD + 1)).toMatchObject({ bright: true, flash: false });
    expect(light(pad.leds, MASCHINE_LED_PAD + 2)).toMatchObject({ flash: true });
    expect(light(pad.leds, MASCHINE_LED_PAD + 5).hex).toBeNull();
    expect(light(pad.leds, MaschineLed.PLAY).bright).toBe(true);
    const rec = new MaschineDocsRig('record').snapshot();
    expect(light(rec.leds, MaschineLed.REC)).toMatchObject({ bright: false, flash: true });
    expect(rec.line).toContain('Armed');
    const keys = new MaschineDocsRig('keyboard').snapshot();
    // The bottom-left pad is C4, the key's root: cyan.
    expect(light(keys.leds, MASCHINE_LED_PAD + 12).hex).toBe('#20ffff');
  });

  it('a click looks the control up the way IDEAS does, and a held button combines with the next one', () => {
    const rig = new MaschineDocsRig('pad');
    rig.lookUpButton(MaschineButton.PLAY);
    expect(rig.snapshot().lookUp).toEqual({ keys: 'PLAY', does: 'Start the clock, or stop it' });
    rig.lookUpButton(MaschineButton.SHIFT);
    expect(rig.snapshot().holding).toEqual([MaschineButton.SHIFT]);
    rig.lookUpButton(MaschineButton.REC);
    expect(rig.snapshot().lookUp?.keys).toBe('SHIFT + REC');
    rig.lookUpButton(MaschineButton.SHIFT);
    expect(rig.snapshot().holding).toEqual([]);
    rig.lookUpButton(MaschineButton.MIXER);
    expect(rig.snapshot().lookUp?.does).toBe('MIXER does nothing here');
    rig.lookUpPad(5);
    expect(rig.snapshot().lookUp?.keys).toBe('Pad');
    // Closing the help lets go of anything held.
    rig.lookUpButton(MaschineButton.SELECT);
    rig.toggleHelp();
    expect(rig.snapshot()).toMatchObject({ help: null, holding: [] });
  });

  it('“not used yet” is every button no view gives anything to do, and the page says so', () => {
    expect(maschineUnusedButtons()).toEqual([
      'PLUGIN', 'MIXER', 'BROWSER', 'SAMPLING', 'FILE', 'SETTINGS', 'AUTO', 'MACRO',
      'SWING', 'LOCK', 'PITCH', 'MOD', 'PERFORM', 'NOTES', 'ERASE', 'FOLLOW', 'EVENTS', 'VARIATION',
    ]);
    const unused = page().split('data-testid="maschine-unused"')[1]!.split('</p>')[0]!;
    expect(unused).toContain('PLUG-IN, MIXER');
    expect(unused).not.toContain('SELECT');
  });

  it('the SHIFT + pad grid names every pad from the modes and marks the unused ones', () => {
    const html = page();
    expect(html).toContain('data-testid="maschine-shift-grid"');
    for (const f of MASCHINE_SHIFT_PADS) expect(html).toContain(`>${esc(f.name)}</strong>`);
    const grid = html.slice(html.indexOf('data-testid="maschine-shift-grid"'), html.indexOf('id="record"'));
    expect((grid.match(/Not used yet/g) ?? []).length).toBe(MASCHINE_SHIFT_PADS.filter((f) => !f.used).length);
  });

  it('the drawing has every button on the panel, by the names the protocol uses', () => {
    const drawn = new Set(MASCHINE_DIAGRAM_SPOTS.map(([n]) => n));
    expect(drawn.size).toBe(MASCHINE_DIAGRAM_SPOTS.length);
    for (const name of drawn) {
      expect(MaschineButton, name).toHaveProperty(name);
      expect(MaschineLed, name).toHaveProperty(name);
    }
    // Every button LED but the encoder's four arrows, which are drawn round it.
    for (const name of Object.keys(MaschineLed).filter((n) => !n.startsWith('ENCODER_'))) {
      expect(drawn.has(name), name).toBe(true);
    }
  });
});
