// WHY A CABLE WAS REFUSED, in the words the user reads. Pure, framework-free.
//
// The ONE home for that wording. The canvas message (click-to-carry, the port
// picker, a drag) and the card-on-card drop modal both print from here, so the
// same rule can never be explained two ways. `validateEdge`'s own `reason`
// stays what it is: a diagnostic for the trace ring, with node ids in it.

import { REFUSAL_TEXT, isVideoShape, refusalReason } from './signal-lattice';

/** How each cable type is named when it is the signal being carried. */
const CARRIED: Readonly<Record<string, string>> = {
  audio: 'Audio',
  cv: 'CV',
  pitch: 'A pitch signal',
  gate: 'A gate signal',
  polyPitchGate: 'A poly signal',
};

/** How each cable type is named when it is the jack being patched into. */
const JACK: Readonly<Record<string, string>> = {
  audio: 'an audio jack',
  cv: 'a CV jack',
  pitch: 'a pitch jack',
  gate: 'a gate jack',
  polyPitchGate: 'a poly jack',
  modsignal: 'a modulation jack',
};

/** Two types the rule refuses → one sentence. Only meaningful for a refused
 *  pair; a type this file cannot name falls back to the last line. */
export function cableRefusalText(srcType: string, dstType: string): string {
  const axis = refusalReason(srcType, dstType);
  if (axis) return REFUSAL_TEXT[axis];
  const carried = isVideoShape(srcType) ? 'Video' : CARRIED[srcType];
  const jack = isVideoShape(dstType) ? 'a video jack' : JACK[dstType];
  if (carried && jack) return `${carried} can't go into ${jack}`;
  return "These two jacks don't work together";
}

/** One end of a refused gesture. `type` is absent when the port no longer
 *  exists (a rack-mate deleted the module while the cable was in the air). */
export interface RefusedEnd {
  direction: 'output' | 'input';
  type?: string;
}

/** The whole refusal, whichever end the user started from. */
export function patchRefusalText(a: RefusedEnd, b: RefusedEnd): string {
  if (a.type === undefined || b.type === undefined) return 'That jack is no longer there';
  if (a.direction === b.direction) {
    return a.direction === 'output'
      ? "An output can't go into another output"
      : "An input can't go into another input";
  }
  const [out, input] = a.direction === 'output' ? [a, b] : [b, a];
  return cableRefusalText(out.type!, input.type!);
}
