// HOLIDAY CHEER — the song book.
//
// Every tune here is a PUBLIC-DOMAIN carol (all published before 1870). The
// mid-century Christmas standards (1940s–60s) are still under copyright, so
// their melodies are deliberately NOT transcribed into this repo.
//
// NOTATION: a song is a space-separated list of `NOTE:STEPS` tokens, where
// NOTE is a pitch name with octave (`C4` = MIDI 60, `F#4`, `Bb3`) or `R` for a
// rest, and STEPS is the length in 16th-note steps (4 = a quarter note). `|`
// bar lines are ignored and exist only for reading. The parser is strict: an
// unknown token throws, so a typo fails the unit test instead of playing wrong.
//
// ⚠ ORDER IS THE CONTRACT. The web def's `song` param lists these by index
// (0 = medley, 1..N = this array), and a saved rack stores the index. Append
// new songs at the END; never reorder.

export interface SongNote {
  /** MIDI note number, or -1 for a rest. */
  midi: number;
  /** Length in 16th-note steps (≥ 1). */
  steps: number;
}

export interface Song {
  title: string;
  notes: SongNote[];
}

const PITCH_CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Parse one `NOTE:STEPS` score string. Throws on any malformed token. */
export function parseScore(score: string): SongNote[] {
  const out: SongNote[] = [];
  for (const tok of score.split(/\s+/)) {
    if (tok === '' || tok === '|') continue;
    const m = /^(R|([A-G])(#|b)?(-?\d)):(\d+)$/.exec(tok);
    if (!m) throw new Error(`holiday-cheer: bad score token '${tok}'`);
    const steps = Number(m[5]);
    if (!(steps >= 1)) throw new Error(`holiday-cheer: zero-length token '${tok}'`);
    if (m[1] === 'R') {
      out.push({ midi: -1, steps });
      continue;
    }
    const acc = m[3] === '#' ? 1 : m[3] === 'b' ? -1 : 0;
    const octave = Number(m[4]);
    out.push({ midi: 12 * (octave + 1) + PITCH_CLASS[m[2]!]! + acc, steps });
  }
  return out;
}

const SCORES: { title: string; score: string }[] = [
  {
    title: 'Jingle Bells',
    score: `
      G3:4 E4:4 D4:4 C4:4 | G3:12 G3:2 G3:2 | G3:4 E4:4 D4:4 C4:4 | A3:16 |
      A3:4 F4:4 E4:4 D4:4 | B3:16 | G4:4 G4:4 F4:4 D4:4 | E4:16 |
      G3:4 E4:4 D4:4 C4:4 | G3:16 | G3:4 E4:4 D4:4 C4:4 | A3:12 A3:4 |
      A3:4 F4:4 E4:4 D4:4 | G4:4 G4:4 G4:4 G4:4 | A4:4 G4:4 F4:4 D4:4 | C4:12 R:4 |
      E4:4 E4:4 E4:8 | E4:4 E4:4 E4:8 | E4:4 G4:4 C4:6 D4:2 | E4:16 |
      F4:4 F4:4 F4:6 F4:2 | F4:4 E4:4 E4:4 E4:2 E4:2 | E4:4 D4:4 D4:4 E4:4 | D4:8 G4:8 |
      E4:4 E4:4 E4:8 | E4:4 E4:4 E4:8 | E4:4 G4:4 C4:6 D4:2 | E4:16 |
      F4:4 F4:4 F4:6 F4:2 | F4:4 E4:4 E4:4 E4:2 E4:2 | G4:4 G4:4 F4:4 D4:4 | C4:16
    `,
  },
  {
    title: 'Deck the Halls',
    score: `
      G4:6 F4:2 E4:4 D4:4 | C4:4 D4:4 E4:4 C4:4 | D4:2 E4:2 F4:2 D4:2 E4:6 D4:2 | C4:4 B3:4 C4:8 |
      G4:6 F4:2 E4:4 D4:4 | C4:4 D4:4 E4:4 C4:4 | D4:2 E4:2 F4:2 D4:2 E4:6 D4:2 | C4:4 B3:4 C4:8 |
      D4:6 E4:2 F4:4 D4:4 | E4:6 F4:2 G4:4 D4:4 | E4:2 F#4:2 G4:4 A4:2 B4:2 C5:4 | B4:4 A4:4 G4:8 |
      G4:6 F4:2 E4:4 D4:4 | C4:4 D4:4 E4:4 C4:4 | A4:2 A4:2 A4:2 A4:2 G4:6 F4:2 | E4:4 D4:4 C4:8
    `,
  },
  {
    title: 'Good King Wenceslas',
    score: `
      G4:4 G4:4 G4:4 A4:4 | G4:4 G4:4 D4:8 | E4:4 D4:4 E4:4 F#4:4 | G4:8 G4:8 |
      G4:4 G4:4 G4:4 A4:4 | G4:4 G4:4 D4:8 | E4:4 D4:4 E4:4 F#4:4 | G4:8 G4:8 |
      D5:4 C5:4 B4:4 A4:4 | B4:4 A4:4 G4:8 | E4:4 D4:4 E4:4 F#4:4 | G4:8 G4:8 |
      D4:4 D4:4 E4:4 F#4:4 | G4:4 G4:4 A4:8 | D5:4 C5:4 B4:4 A4:4 | G4:8 C5:8 | G4:16
    `,
  },
  {
    title: 'Joy to the World',
    score: `
      C5:4 B4:3 A4:1 G4:6 F4:2 | E4:4 D4:4 C4:6 G4:2 | A4:6 A4:2 B4:6 B4:2 | C5:14 C5:2 |
      C5:2 B4:2 A4:2 G4:2 G4:3 F4:1 E4:2 C5:2 | C5:2 B4:2 A4:2 G4:2 G4:3 F4:1 E4:2 E4:2 |
      E4:2 E4:2 E4:2 E4:2 E4:1 F4:1 G4:6 F4:1 E4:1 | D4:2 D4:2 D4:2 D4:1 E4:1 F4:6 E4:1 D4:1 |
      C4:2 C5:4 A4:2 G4:3 F4:1 E4:2 F4:2 | E4:4 D4:4 C4:8
    `,
  },
  {
    title: 'Silent Night',
    score: `
      G4:3 A4:1 G4:2 E4:6 | G4:3 A4:1 G4:2 E4:6 | D5:4 D5:2 B4:6 | C5:4 C5:2 G4:6 |
      A4:4 A4:2 C5:3 B4:1 A4:2 | G4:3 A4:1 G4:2 E4:6 | A4:4 A4:2 C5:3 B4:1 A4:2 | G4:3 A4:1 G4:2 E4:6 |
      D5:4 D5:2 F5:3 D5:1 B4:2 | C5:6 E5:6 | C5:2 G4:2 E4:2 G4:3 F4:1 D4:2 | C4:12
    `,
  },
  {
    title: 'We Wish You a Merry Christmas',
    score: `
      G3:4 | C4:4 C4:2 D4:2 C4:2 B3:2 | A3:4 A3:4 A3:4 | D4:4 D4:2 E4:2 D4:2 C4:2 | B3:4 G3:4 G3:4 |
      E4:4 E4:2 F4:2 E4:2 D4:2 | C4:4 A3:4 G3:2 G3:2 | A3:4 D4:4 B3:4 | C4:12
    `,
  },
];

/** The song book, parsed once at module load. */
export const SONGS: Song[] = SCORES.map(({ title, score }) => ({ title, notes: parseScore(score) }));

/** Steps of silence between songs in the medley (one bar of 4/4). */
export const MEDLEY_GAP_STEPS = 16;
