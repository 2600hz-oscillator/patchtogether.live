// The first rack: a synth in lane 1 and a one-bar loop for it, so that someone
// new hears something by pressing play (owner, usability item 14).
//
// Which rack gets it is decided by the private rack's page (routes/rack) and
// storage/first-rack-mark.ts. Canvas puts it in, next to the other things a new
// rack is born with. This file says what it is, and whether what is in a rack is
// still exactly that. Pure and small: the front page loads it too.
import type { NoteClipRecord } from '$lib/audio/modules/clip-types';

/** The synth is the one the tutorial puts in lane 1, so its steps still fit. */
export const FIRST_VOICE = {
  id: 'first-synth',
  type: 'treeohvox',
  lane: 1,
} as const;

/** Lane 1, top square. `clipIndex(0, 0)`. */
export const FIRST_CLIP_KEY = '0';

const C3 = 48;

/** The tutorial's bass line, C C D C E C D C, one note on every other step.
 *  C major from C3 is what an empty clip and the Maschine's keys start in. */
export const firstClip = (): NoteClipRecord => ({
  kind: 'note',
  steps: [0, 0, 2, 0, 4, 0, 2, 0].map((up, i) => ({ step: i * 2, midi: C3 + up })),
  lengthSteps: 16,
  root: C3,
  scale: 'major',
  loop: true,
});

/** The cables lane 1 gets for this synth. The lane makes them, not this file;
 *  first-rack.test.ts fails if the two ever differ. */
export const FIRST_CABLES: ReadonlySet<string> = new Set([
  'pinned-clipplayer.pitch1>first-synth.pitch_in',
  'pinned-clipplayer.gate1>first-synth.gate_in',
  'pinned-clipplayer.vel1>first-synth.vel_in',
  'first-synth.audio_out>pinned-mixmstrs.ch1L',
  'first-synth.audio_out>pinned-mixmstrs.ch1R',
]);

/** Everything the app itself writes on the synth. Any other key is a person's. */
const OWN_DATA = new Set(['name', 'channel', 'isColumnHead']);

interface NodeLike {
  id: string;
  type: string;
  params?: unknown;
  data?: unknown;
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a);
  return (
    ka.length === Object.keys(b).length &&
    ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  );
}

function isFirstVoice(n: NodeLike | undefined): boolean {
  if (!n || n.type !== FIRST_VOICE.type) return false;
  const d = (n.data ?? {}) as Record<string, unknown>;
  return (
    Object.keys((n.params ?? {}) as object).length === 0 &&
    d.channel === FIRST_VOICE.lane &&
    d.name === FIRST_VOICE_NAME &&
    Object.keys(d).every((k) => OWN_DATA.has(k))
  );
}

/** The name the first tree.oh.vox in a rack is given. */
export const FIRST_VOICE_NAME = 'TREEOHVOX';

/**
 * Is what the first rack came with still all there and exactly as it came?
 * Whether the loop is playing, and where the synth sits in its lane, do not
 * matter. A knob, a note, the name, another lane or a pulled cable do.
 */
export function firstRackUntouched(
  nodes: Iterable<NodeLike | null | undefined>,
  cables: Iterable<string>,
): boolean {
  let voice: NodeLike | undefined;
  let clips: Record<string, unknown> | undefined;
  for (const n of nodes) {
    if (n?.id === FIRST_VOICE.id) voice = n;
    if (n?.id === 'pinned-clipplayer') clips = (n.data as { clips?: Record<string, unknown> } | undefined)?.clips;
  }
  const have = new Set(cables);
  return isFirstVoice(voice) && same(clips?.[FIRST_CLIP_KEY], firstClip()) && [...FIRST_CABLES].every((c) => have.has(c));
}
