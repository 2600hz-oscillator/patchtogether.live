// The Maschine+ guide (/docs/modules/maschineControl). Its pictures and
// control lists come from the real modes running on a sample rack
// (maschine-docs-rig.ts), so these tests hold the page to that: every line
// IDEAS shows in a view is on the page for that view, the panel lights are
// the modes' own, and the "not used" list is what no view uses.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { render } from 'svelte/server';
import MaschineDocs, { maschineUnusedButtons } from './MaschineDocs.svelte';
import { MASCHINE_DIAGRAM_SPOTS } from './MaschineDiagram.svelte';
import { MASCHINE_DOCS_VIEWS, MaschineDocsRig, maschineDocsHelp, maschineDocsLight } from './maschine-docs-rig';
import { GUIDE_PAGES, guideFor } from './module-guides';
import { MASCHINE_SHIFT_PADS } from '$lib/control/maschine/maschine-modes';
import { MASCHINE_LED_PAD, MaschineButton, MaschineLed } from '$lib/control/maschine/maschine-protocol';
import { STICK_FILE, stickCheckLine } from '$lib/ui/modules/maschineControl/maschine-stick';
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

  it('the setup says what to type, and it is what the stick’s own files do', () => {
    const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../../../maschine-plus/${p}`, import.meta.url)), 'utf8');
    const html = page();
    const setup = html.slice(html.indexOf('data-testid="maschine-setup"'), html.indexOf('id="panel"'));
    const readme = read('README.md').replace(/\\\n\s*/g, '').replace(/packages\/maschine-plus\/bin\/(?=pt-maschine-stick)/g, '');
    const script = read('stick/stick.sh');

    const typed = [...html.matchAll(/<pre[^>]*><code>([^]*?)<\/code><\/pre>/g)].map((m) => m[1]!.replace(/&lt;/g, '<').replace(/&amp;/g, '&'));
    expect(typed).toHaveLength(3);
    const [link, copy, byHand] = typed as [string, string, string];
    expect(script).toContain(link);
    expect(readme).toContain(link);
    expect(readme).toContain(copy);
    expect(script).toMatch(/^ {2}install\)$/m);
    expect(script).toMatch(/^ {2}uninstall\)$/m);
    expect(read('scripts/build-target.sh')).toContain('pt-maschine-stick.tar.gz');
    expect(script).toContain(byHand.match(/pt-maschine-linux-amd64/)![0]);
    for (const s of ['ni-maschine-plus-demo', 'ni-mh1071-console']) expect(script).toContain(s);

    expect(setup, 'the whole setup is here').not.toContain('README');
    expect((setup.match(/<li[ >]/g) ?? []).length).toBe(10);
    // The step that cannot be undone is warned about before the steps start.
    expect(html.indexOf('can’t be undone')).toBeLessThan(html.indexOf('data-testid="maschine-setup"'));
    for (const [, id] of html.matchAll(/href="#([a-z]+)"/g)) expect(html, `#${id}`).toContain(`id="${id}"`);
  });

  it('the download is shown with its SHA-256 and a line that checks it, or says there is none', () => {
    const sha256 = 'c0'.repeat(32);
    const stick = { file: STICK_FILE, bytes: 3_183_909, sha256, commit: 'd1'.repeat(20) };
    const html = render(MaschineDocs as never, { props: { stick } } as never).body;
    expect(html).toContain(`data-testid="maschine-stick-sha">${sha256}</code>`);
    expect(html.replace(/&amp;/g, '&').replace(/&quot;/g, '"')).toContain(stickCheckLine(sha256));
    expect(html).not.toContain('data-testid="maschine-stick-sha-none"');
    expect(page()).toContain('data-testid="maschine-stick-sha-none"');
    expect(page()).not.toContain('shasum');
    for (const h of [html, page()]) {
      expect(h).toContain('Download the stick files');
      expect(h).not.toContain('no download');
    }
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

  it('“not used” is every button no view gives anything to do, and the page says so', () => {
    expect(maschineUnusedButtons()).toEqual([
      'PLUGIN', 'MIXER', 'BROWSER', 'SAMPLING', 'FILE', 'SETTINGS', 'AUTO', 'MACRO',
      'SWING', 'PITCH', 'MOD', 'PERFORM', 'NOTES', 'ERASE', 'FOLLOW', 'EVENTS', 'VARIATION',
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
    expect((grid.match(/Not used here/g) ?? []).length).toBe(MASCHINE_SHIFT_PADS.filter((f) => !f.used).length);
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
