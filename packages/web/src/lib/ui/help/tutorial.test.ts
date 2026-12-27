// The tutorial's words and pictures, checked against the app they describe.
import { describe, expect, it } from 'vitest';
// The registries fill themselves as these load.
import '$lib/audio/modules';
import '$lib/video/modules';
import '$lib/meta/modules';
import { listModuleDefs } from '$lib/audio/module-registry';
import { listVideoModuleDefs } from '$lib/video/module-registry';
import { listMetaModuleDefs } from '$lib/meta/module-registry';
import { categorizeDef, FULL_VOICES, MODULAR_COMPLEX, type DefLike } from '$lib/ui/module-categories';
import { shortcutLabel } from '$lib/graph/shortcuts';
import { WORKFLOW_PINNED_MODULES } from '$lib/graph/workflow-pins';
import { wordsIn } from './help-svg';
import { TUTORIAL_PICKS, TUTORIAL_PICTURE_SIZE, TUTORIAL_SLIDES } from './tutorial';

const defs: DefLike[] = [
  ...(listModuleDefs() as unknown as DefLike[]),
  ...(listVideoModuleDefs() as unknown as DefLike[]),
  ...(listMetaModuleDefs() as unknown as DefLike[]),
];
const slide = (id: string) => {
  const s = TUTORIAL_SLIDES.find((x) => x.id === id);
  if (!s) throw new Error(`no slide ${id}`);
  return s;
};
const allText = TUTORIAL_SLIDES.flatMap((s) => [s.title, ...s.text]);
const pinnedKey = (type: string) => shortcutLabel(WORKFLOW_PINNED_MODULES.find((s) => s.type === type)!.shortcut);

describe('tutorial: the slides', () => {
  it('has unique ids, a title and some text on every slide', () => {
    expect(new Set(TUTORIAL_SLIDES.map((s) => s.id)).size).toBe(TUTORIAL_SLIDES.length);
    for (const s of TUTORIAL_SLIDES) {
      expect(s.title.trim(), s.id).not.toBe('');
      expect(s.text.length, s.id).toBeGreaterThan(0);
    }
  });

  // What the owner asked the tutorial to cover, in the order they asked.
  it('covers each thing the owner asked for', () => {
    const ids = TUTORIAL_SLIDES.map((s) => s.id);
    const order = ['voice', 'kinds', 'kick', 'reverb', 'four', 'melody', 'lines', 'drop', 'bass', 'share'];
    expect(ids.filter((id) => order.includes(id))).toEqual(order);

    // "add a complete voice", "add a kick drum to the other lane"
    expect(slide('voice').text.join(' ')).toContain('lane 1');
    expect(slide('kick').text.join(' ')).toContain('lane 2');
    // "the tutorial briefly explains the difference"
    expect(slide('kinds').text.join(' ')).toMatch(/full voice/i);
    expect(slide('kinds').text.join(' ')).toContain(MODULAR_COMPLEX);
    // "4-to-the-floor bass kick"
    expect(slide('four').text.join(' ')).toContain('one on each beat');
    // "a basic C-C-D-C-E-C-D-C melody line"
    expect(slide('melody').text.join(' ')).toContain('C C D C E C D C');
    // "dropping a module on top of another module opens the patchbay view and
    //  also how to switch which direction it's going"
    expect(slide('drop').text.join(' ')).toMatch(/drop it on/);
    expect(slide('drop').text.join(' ')).toContain('patch bay');
    expect(slide('drop').text.join(' ')).toContain('Tab flips the direction');
    // "connect it to synesthesia bass response"
    expect(slide('bass').text.join(' ')).toContain('Band 1 is the bass');
    // "a last slide for "and now jam with friends""
    const last = TUTORIAL_SLIDES[TUTORIAL_SLIDES.length - 1]!;
    expect(last.id).toBe('share');
    expect(last.title).toBe('Now jam with friends');
    expect(last.text.join(' ')).toContain('Share rack…');
  });

  it('names the real hotkeys', () => {
    expect(slide('clip').text).toContain(`Press ${pinnedKey('clipplayer')}.`);
    expect(slide('lines').text).toContain(
      `Press ${pinnedKey('clipplayer')} to close the clip player. The music keeps playing.`,
    );
    expect(slide('intro').text.join(' ')).toContain(`Press ${shortcutLabel('tutorial')} to hide this`);
  });
});

describe('tutorial: every menu step is a real trip through the menu', () => {
  const picks = Object.entries(TUTORIAL_PICKS);

  it.each(picks)('%s is where the slide says it is, under the name the slide uses', (_name, pick) => {
    const def = defs.find((d) => d.type === pick.type);
    expect(def, `${pick.type} is registered`).toBeDefined();
    expect(def!.label, 'the name the menu shows').toBe(pick.label);
    expect(categorizeDef(def!)).toEqual({ top: pick.top, sub: pick.sub });
  });

  it('every pick is used by a slide, and that slide spells out the whole path', () => {
    for (const [name, pick] of picks) {
      const users = TUTORIAL_SLIDES.filter((s) => s.picks?.some((p) => p.type === pick.type));
      expect(users.length, `${name} is used`).toBe(1);
      const words = users[0]!.text.join(' ');
      for (const part of [pick.top, pick.sub, pick.label]) expect(words, `${users[0]!.id} names ${part}`).toContain(part);
      // …and the picture shows the module by the same name. Where it draws
      // the menu at all, it draws the whole trip.
      const drawn = wordsIn(users[0]!.picture());
      expect(drawn, `${users[0]!.id} draws ${pick.label}`).toContain(pick.label);
      if (drawn.includes(pick.top)) expect(drawn, `${users[0]!.id} draws ${pick.sub}`).toContain(pick.sub);
    }
  });

  it('the synth and the kick are full voices, so they play as soon as they land', () => {
    expect(TUTORIAL_PICKS.synth.sub).toBe(FULL_VOICES);
    expect(TUTORIAL_PICKS.kick.sub).toBe(FULL_VOICES);
  });
});

describe('tutorial: the words stay plain', () => {
  // Owner, 2026-12-19: "simple words that look more human authored".
  const BANNED = [
    'simply',
    'just',
    'easily',
    'seamless',
    'leverage',
    'utilize',
    'powerful',
    'robust',
    'effortless',
    'delve',
    'unlock',
    'let\'s',
    'welcome',
  ];

  it('uses none of the words that give a machine away', () => {
    for (const line of allText)
      for (const w of BANNED) expect(line.toLowerCase(), `"${line}"`).not.toMatch(new RegExp(`\\b${w}\\b`));
  });

  it('has no exclamation marks, dashes used as punctuation, or semicolons', () => {
    for (const line of allText) expect(line, `"${line}"`).not.toMatch(/[!;—–]/);
  });

  // 28, not 26: the owner's own sentences on the `four` and `drop` slides
  // (2026-12-21) run to 28 words, and their wording is the standard this test
  // stands in for.
  it('keeps every sentence short', () => {
    for (const line of allText)
      for (const sentence of line.split(/(?<=[.?])\s+/)) {
        const n = sentence.trim().split(/\s+/).length;
        expect(n, `"${sentence}"`).toBeLessThanOrEqual(28);
      }
  });

  it('keeps every slide to three short paragraphs at most', () => {
    for (const s of TUTORIAL_SLIDES) expect(s.text.length, s.id).toBeLessThanOrEqual(3);
  });
});

describe('tutorial: the pictures', () => {
  it.each(TUTORIAL_SLIDES.map((s) => [s.id, s] as const))('%s draws something, inside its frame', (_id, s) => {
    const nodes = s.picture();
    expect(nodes.length).toBeGreaterThan(3);
    const { width, height } = TUTORIAL_PICTURE_SIZE;
    for (const n of nodes) {
      if (n.t === 'rect') {
        expect(n.x, 'rect left').toBeGreaterThanOrEqual(0);
        expect(n.y, 'rect top').toBeGreaterThanOrEqual(0);
        expect(n.x + n.w, 'rect right').toBeLessThanOrEqual(width);
        expect(n.y + n.h, 'rect bottom').toBeLessThanOrEqual(height);
      } else if (n.t === 'text') {
        expect(n.x).toBeGreaterThanOrEqual(0);
        expect(n.x).toBeLessThanOrEqual(width);
        expect(n.y).toBeGreaterThan(0);
        expect(n.y).toBeLessThanOrEqual(height);
      }
    }
  });

  it('the kick picture has four notes and the bass line eight', () => {
    const notes = (id: string) =>
      slide(id)
        .picture()
        .filter((n) => n.t === 'rect' && n.fill === '#f97316').length;
    expect(notes('four')).toBe(4);
    expect(notes('melody')).toBe(8);
  });
});
