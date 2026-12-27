// packages/web/src/lib/ui/workflow/module-face-lint.test.ts
//
// The drift GATE for the workflow-mode UI-CURATION system — the face analog of
// module-docs-lint.test.ts. Pure-unit, zero-flake: it reads the live registry
// and checks each co-located `face`:
//
//  1. CONSISTENCY (all faced modules): every `face.order` / `face.pages` key
//     resolves to a real param, a DECLARED control family (`<familyId>-{n}`),
//     or a numbered-legend STATIC key; every page control is also in `order`;
//     `glyph` is a valid kind; `order` has no duplicates. This is the
//     orphan-rot guard — rename/remove a control and its stale face key fails.
//
//  2. COMPLETENESS (STRICT_FACES set only): every param, every declared control
//     family, and every numbered-legend STATIC control appears in `face.order`,
//     and every page control is in `order` — the deny(missing-curation)
//     guarantee, so a NEW control on a promoted module fails until it's ranked.
//
//  3. SET IDENTITY: STRICT_FACES IS the set of defs that declare a `face` —
//     asserted in both directions, so un-promotion is red without any count.
//     (This replaced a `|STRICT_FACES| >= 18` floor on 2026-08-12; the trace of
//     what that protected sits where it stood, at the bottom of this file.)
//
// `face` is UI curation, NOT the I/O contract — it is deliberately OUT of
// contract-signature.ts / contract-lock.txt. This gate is its pin.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import '$lib/audio/modules';
import '$lib/video/modules';
import '$lib/meta/modules';

import { listModuleDefs } from '$lib/audio/module-registry';
import { listVideoModuleDefs } from '$lib/video/module-registry';
import { listMetaModuleDefs } from '$lib/meta/module-registry';
import type {
  ControlFamily,
  ModuleFace,
  ParamDef,
  NoUserControlDefLike,
} from '$lib/graph/types';
import { noUserControlIds } from './no-user-control';
import { staticKey, type LegendEntry } from '$lib/docs/control-doc-resolver';
import { STRICT_FACES } from './strict-faces';
import { curatedFace, dockFacePlan, dockPlanControls, type FaceDefLike } from './curated-face';
import { DOCK_TAB_MIN_BANDS, dockTabPlan, dockTabRailFit } from './dock-tabs-model';
import { glyphBinding } from './shell-glyph-live';
import { bandHeaderPlan, faceAnnotations, faceDropsPanelCaptions, facePageHeader, heroFacePlan, heroFacePlanIsTotal, type FaceplateDefLike } from './dock-faceplate-model';
import { paintsReadout } from '$lib/ui/controls/knob-vocabulary-model';
// The channel list mixmstrs' ACKNOWLEDGED_LATCHING entries are DERIVED from —
// see the entry itself for why eight identical enables are generated rather
// than typed.
import { MIXMSTRS_CHANNELS } from '$lib/audio/modules/mixmstrs';
import { ES9_REF_PARAM_IDS } from '$lib/audio/modules/es9';
import { MM_RANGE_PARAM_IDS } from '$lib/audio/modules/mmbridge';
// The spiro count spirographs' ACKNOWLEDGED_LATCHING entries are DERIVED from,
// for the same reason as the mixmstrs channels — see the entry itself.
import { SPIRO_COUNT_MAX, spiroParamId } from '$lib/video/modules/spirographs';
// The fifteen OVER/CLAMP channel switches colourofmagic's ACKNOWLEDGED_LATCHING
// entries are DERIVED from — see the entry itself for why they are generated
// rather than typed.
import { COLOUROFMAGIC_OVER_PARAMS } from '$lib/video/modules/colourofmagic';
// BAND FOCUS — the pure totality checker, so the lint and the model cannot
// disagree about what "total" means.
import { bandFocusIsInert, bandFocusIsTotal } from './band-focus-model';
import type { FaceBandFocus } from '$lib/graph/types';
import { LANE_BODY_H, laneBodyPlan, laneGlyphFor } from './module-shell-model';
import { bodyPaintedParamIds, looksLikeSwitch, type DeclaringDefLike } from './shell-control-kind';
import { panelCellKeys, shellCellFor } from './shell-cells';
import { loadShellExtension } from './shell-extensions';
import { GRID_MAX_CELLS } from '$lib/ui/controls/param-grid-model';
import {
  PACKED_RGB_MAX,
  PACKED_RGB_MIN,
  isPackedRgbParam,
} from '$lib/ui/controls/color-field-model';

interface FaceDef {
  type: string;
  /** The def's registry DOMAIN. Read by the meta-precursor control at the foot
   *  of this file, which has to be able to ask "did a META def reach `allDefs()`
   *  carrying a face" — the question the promotion anchor was structurally
   *  unable to ask for the whole life of the face system. */
  domain?: string;
  inputs?: readonly { id: string }[];
  outputs?: readonly { id: string }[];
  params?: readonly ParamDef[];
  controlFamilies?: readonly ControlFamily[];
  face?: ModuleFace;
  /** The co-located AUTHORED prose — cross-examined against the momentary /
   *  latching classification (see the ACKNOWLEDGED_LATCHING cross-check). */
  docs?: { controls?: Record<string, string> };
}

/** Committed numbered-face legends (e2e/vrt/__annotated__/<type>.legend.json) —
 *  the full on-card control roster (the static buttons have no param/family in
 *  the def, so the legend is their only enumeration). SIX `../` from this file
 *  (workflow → ui → lib → src → web → packages → repo root) — one deeper than
 *  the docs-lint sibling, which lives at lib/docs. */
function loadLegends(): Record<string, LegendEntry[]> {
  const dir = fileURLToPath(new URL('../../../../../../e2e/vrt/__annotated__/', import.meta.url));
  const out: Record<string, LegendEntry[]> = {};
  let files: string[] = [];
  try {
    files = readdirSync(dir);
  } catch {
    return out;
  }
  for (const f of files) {
    if (!f.endsWith('.legend.json')) continue;
    const j = JSON.parse(readFileSync(`${dir}${f}`, 'utf8')) as { type?: string; controls?: LegendEntry[] };
    if (j.type) out[j.type] = j.controls ?? [];
  }
  return out;
}
const LEGENDS = loadLegends();

function allDefs(): FaceDef[] {
  return [
    ...(listModuleDefs() as unknown as FaceDef[]),
    ...(listVideoModuleDefs() as unknown as FaceDef[]),
    ...(listMetaModuleDefs() as unknown as FaceDef[]),
  ].sort((a, b) => a.type.localeCompare(b.type));
}

const FAMILY_KEY = /^(.+)-\{n\}$/;
// 'algorithm' (PF-15) is the DATA-DERIVED topology glyph — see ModuleFace.glyph.
const VALID_GLYPHS = new Set(['scope', 'meter', 'envelope', 'waveform', 'algorithm', 'none']);

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Is a legend test id a MEMBER of one of the module's declared families
 *  (`<testidPrefix>-{id}-<i>`)? Such members are represented in `face.order` by
 *  the family TEMPLATE, not individually — so completeness covers them via the
 *  family requirement, not as static keys. */
function isFamilyMember(testid: string, families: readonly ControlFamily[]): boolean {
  return families.some((f) => new RegExp(`^${escapeRe(f.testidPrefix)}-\\{id\\}-\\d+$`).test(testid));
}

/** The set of face keys a module's legend legitimizes as STATIC controls — the
 *  nodeId-stripped test id of every non-`control-`, non-family-member entry. */
function legendStaticKeys(def: FaceDef): Set<string> {
  const fams = def.controlFamilies ?? [];
  const out = new Set<string>();
  for (const e of LEGENDS[def.type] ?? []) {
    if (e.testid.startsWith('control-')) continue; // a param → keyed by paramId
    if (isFamilyMember(e.testid, fams)) continue; // → keyed by `<family>-{n}`
    out.add(staticKey(e.testid));
  }
  return out;
}

/** Does a single face key resolve against this def (param | declared family |
 *  legend static)? The shared consistency predicate. */
function keyResolves(key: string, def: FaceDef): boolean {
  const fam = key.match(FAMILY_KEY);
  if (fam) return (def.controlFamilies ?? []).some((f) => f.id === fam[1]);
  if ((def.params ?? []).some((p) => p.id === key)) return true;
  return legendStaticKeys(def).has(key);
}

describe('module-face lint — consistency (all faced modules)', () => {
  it('every face.order / face.pages key resolves to a real param / family / static control', () => {
    const orphans: string[] = [];
    for (const def of allDefs()) {
      const face = def.face;
      if (!face) continue;
      const orderSet = new Set(face.order);

      for (const key of face.order) {
        if (!keyResolves(key, def)) {
          orphans.push(`${def.type}: face.order['${key}'] → no such param / family / numbered control`);
        }
      }
      for (const page of face.pages ?? []) {
        for (const key of page.controls) {
          if (!keyResolves(key, def)) {
            orphans.push(`${def.type}: face.pages['${page.id}']['${key}'] → no such param / family / numbered control`);
          }
          if (!orderSet.has(key)) {
            orphans.push(`${def.type}: face.pages['${page.id}']['${key}'] is not in face.order (a page control must be ranked)`);
          }
        }
      }
    }
    expect(orphans.join('\n'), 'orphaned face keys — a rename/remove drifted the curation; fix the keys').toBe('');
  });

  it('every face.pages cluster names controls that page actually claims, once', () => {
    // ModuleFacePage.clusters is a GROUPING HINT over keys the page already
    // lists — never a second membership list. curated-face silently ignores a
    // cluster key the page does not claim (so an authoring slip can never
    // smuggle an unranked control into the dock, and never double-render one),
    // which means the slip would be INVISIBLE without this gate: the author
    // writes a sub-header and the control quietly renders in the flat row
    // instead. Fail it loudly here.
    const problems: string[] = [];
    for (const def of allDefs()) {
      for (const page of def.face?.pages ?? []) {
        const claims = new Set(page.controls);
        const seen = new Set<string>();
        for (const cluster of page.clusters ?? []) {
          if (!cluster.label.trim()) {
            problems.push(`${def.type}: face.pages['${page.id}'] has a cluster with a blank label`);
          }
          if (cluster.controls.length === 0) {
            problems.push(
              `${def.type}: face.pages['${page.id}'] cluster '${cluster.label}' lists no controls`,
            );
          }
          for (const key of cluster.controls) {
            if (!claims.has(key)) {
              problems.push(
                `${def.type}: face.pages['${page.id}'] cluster '${cluster.label}' names '${key}', ` +
                  `which is not in that page's controls (a cluster groups, it does not add)`,
              );
            }
            if (seen.has(key)) {
              problems.push(
                `${def.type}: face.pages['${page.id}'] control '${key}' is claimed by two clusters`,
              );
            }
            seen.add(key);
          }
        }
      }
    }
    expect(problems.join('\n'), 'face.pages cluster drift — a sub-header would silently do nothing').toBe('');
  });

  it('every face has a valid glyph kind and a duplicate-free order', () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      const face = def.face;
      if (!face) continue;
      if (face.glyph !== undefined && !VALID_GLYPHS.has(face.glyph)) {
        problems.push(`${def.type}: face.glyph='${face.glyph}' is not a valid glyph kind`);
      }
      const seen = new Set<string>();
      for (const key of face.order) {
        if (seen.has(key)) problems.push(`${def.type}: face.order has duplicate key '${key}'`);
        seen.add(key);
      }
    }
    expect(problems.join('\n'), 'invalid glyph / duplicate rank — fix the face').toBe('');
  });

  /**
   * Every problem with the glyphs a def DECLARES: a declared glyph must resolve
   * to a LIVE binding. Pure; `bind` is injected so the negative controls can
   * drive the same predicate the sweep drives.
   */
  function deadGlyphProblems(
    defs: readonly { type: string; face?: { glyph?: string } }[],
    bind: (def: unknown) => { kind: string },
  ): string[] {
    const problems: string[] = [];
    for (const def of defs) {
      const glyph = def.face?.glyph;
      if (!glyph || glyph === 'none') continue;
      const kind = bind(def).kind;
      if (kind === 'static') {
        problems.push(
          `${def.type}: face.glyph='${glyph}' resolves to a STATIC binding — nothing feeds it. ` +
            `A 'meter' with no tap renders twelve segments at VuMeter's \`level = 0\` default and ` +
            `a 'scope' renders a fixed trace, so the tile paints a live-looking readout of ` +
            `NOTHING. Give the module a seam the resolver can bind (glyphBinding: a primary ` +
            `AUDIO output, an A/D/S/R set, an \`algorithm\` param, a 0..2 \`shape\`), or declare ` +
            `\`glyph: 'none'\`.`,
        );
      }
    }
    return problems;
  }

  it('no declared glyph resolves to a DEAD (static) binding', () => {
    // ⚠ WRITTEN BECAUSE marbles SHIPPED EXACTLY THIS THROUGH THREE PASSES
    // (2026-08-11). It declared `glyph: 'meter'` on the argument that it
    // free-runs and a meter is what a 64 px tile can honestly say — but
    // `primaryAudioOutPortId` matches `type === 'audio'`, and marbles declares
    // none (t1/t2/clk are `gate`, x1/x2/x3 are `cv`). `glyphBinding` fell
    // through to `static`, `tap` was undefined, and the tile painted a meter
    // that could never move. NOTHING in the repo could see it: the VRT baseline
    // captures a dead meter perfectly deterministically, faces-parity does not
    // read the glyph, and the declaration itself is valid.
    //
    // UNCONDITIONAL, with NO exemption list and NO count, because the whole
    // faced roster already satisfies it: every declared glyph resolves to a
    // live binding (`live-audio` for the great majority, plus adsr's
    // `env-params`, dx7's `algorithm`, lfo's `wave-morph` and tidyVco's
    // `dual`), and the only `none` is marbles. A face that wants a glyph its
    // module cannot feed should say `none` and get the extra lane cell
    // instead.
    expect(deadGlyphProblems(allDefs() as never, (d) => glyphBinding(d as never))).toEqual([]);
  });

  it('NEGATIVE CONTROL: the dead-glyph predicate fires, and only on the dead case', () => {
    // Both directions against the REAL resolver, so the clause above cannot be
    // vacuously green: a module with a gate-only output and a `meter` is the
    // exact shape marbles had, and adding one audio output is the only change.
    const gateOnly = {
      type: 'synthetic',
      outputs: [{ id: 't1', type: 'gate' }],
      params: [],
      face: { order: [], glyph: 'meter' },
    };
    const withAudio = { ...gateOnly, outputs: [{ id: 'out', type: 'audio' }] };
    const noGlyph = { ...gateOnly, face: { order: [], glyph: 'none' } };

    expect(glyphBinding(gateOnly as never).kind, 'the dead shape really is static').toBe('static');
    expect(deadGlyphProblems([gateOnly] as never, (d) => glyphBinding(d as never))).toHaveLength(1);
    expect(deadGlyphProblems([withAudio] as never, (d) => glyphBinding(d as never))).toEqual([]);
    expect(deadGlyphProblems([noGlyph] as never, (d) => glyphBinding(d as never))).toEqual([]);
  });
});

describe('module-face lint — completeness (STRICT_FACES set)', () => {
  it('every promoted module ranks EVERY param, control family, and static control', () => {
    const missing: string[] = [];
    for (const def of allDefs()) {
      if (!STRICT_FACES.has(def.type)) continue;
      const face = def.face;
      if (!face) {
        missing.push(`${def.type}: in STRICT_FACES but has no face`);
        continue;
      }
      const orderSet = new Set(face.order);
      // #1726 — a param the def DECLARES has no user control is satisfied
      // without a rank. Deny-by-default survives intact: a param in NEITHER is
      // still red below, and a param in BOTH is red too — the declaration would
      // be saying "no control" about something the face is about to give one.
      const noControl = noUserControlIds(def as NoUserControlDefLike);

      for (const p of def.params ?? []) {
        if (noControl.has(p.id)) {
          if (orderSet.has(p.id)) {
            missing.push(
              `${def.type}: param '${p.id}' is declared noUserControl AND ranked in face.order — ` +
                `pick one (rank it, or delete the noUserControl entry)`,
            );
          }
          continue;
        }
        if (!orderSet.has(p.id)) missing.push(`${def.type}: param '${p.id}' not in face.order`);
      }
      for (const f of def.controlFamilies ?? []) {
        if (!orderSet.has(`${f.id}-{n}`)) {
          missing.push(`${def.type}: control family '${f.id}' not in face.order (need '${f.id}-{n}')`);
        }
      }
      for (const key of legendStaticKeys(def)) {
        if (!orderSet.has(key)) missing.push(`${def.type}: static control '${key}' not in face.order`);
      }
      for (const page of face.pages ?? []) {
        for (const key of page.controls) {
          if (!orderSet.has(key)) missing.push(`${def.type}: page '${page.id}' control '${key}' not in face.order`);
        }
      }
    }
    expect(missing.join('\n'), 'STRICT_FACES module(s) missing required ranks — rank them or unpromote').toBe('');
  });
});

describe('module-face lint — DOCK RENDER-PLAN parity (STRICT_FACES set)', () => {
  // The RENDER-side twin of the completeness gate above (the tidyVco
  // tune/fine control-loss lesson): schema coverage alone proved a control
  // can be ranked in `face.order` yet still never REACH the user, so this
  // gate pins the actual DOCK RENDER PLAN — dockFacePlan(def), the exact
  // section-band derivation ModuleShell renders at view='dock-full' — to the
  // def's full control surface. For every promoted module the flattened plan
  // must contain:
  //   * every ParamDef id EXACTLY ONCE, resolved kind 'param' (a face key
  //     that stops resolving would render as a dead 'static' placeholder —
  //     an interactive control silently replaced by a label);
  //   * every declared control family exactly once (kind 'family');
  //   * NOTHING else beyond legend-legitimized statics (extras with no def
  //     backing fail — a phantom key renders a dead cell).
  // The authoritative DOM-level twin is the faces-parity e2e spec
  // (e2e/tests/faces-parity.spec.ts) — this is its browser-free pre-gate.
  it('dockFacePlan renders every param + family exactly once, nothing unbacked', () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      if (!STRICT_FACES.has(def.type)) continue;
      const plan = dockFacePlan(def);
      if (!plan) {
        problems.push(`${def.type}: in STRICT_FACES but dockFacePlan() is null (no face)`);
        continue;
      }
      // BOTH halves of every band — un-clustered cells AND the cells a
      // ModuleFacePage.clusters sub-header pulled aside. Flattening only
      // `band.controls` would read a clustered control as DROPPED FROM THE
      // DOCK, which is the exact false positive this gate must not produce.
      const flat = dockPlanControls(plan);

      // Param parity: exactly-once, and resolved as an INTERACTIVE param cell.
      const paramCounts = new Map<string, number>();
      for (const c of flat) {
        if (c.kind === 'param' && c.paramId) {
          paramCounts.set(c.paramId, (paramCounts.get(c.paramId) ?? 0) + 1);
          // ⚠ A 2-D PAD IS ONE CELL BINDING TWO PARAMS — the only kind with
          // arity 2. Counting cells alone reads the partner axis as a DROPPED
          // control, which is the false positive this gate must not produce
          // (the mirror of the clustered-control case above). `backdraft`, the
          // first `face.xyPads` adopter, is where this surfaced: the pure plan
          // said the axis rendered 0×, the DOM said the pad emitted it, and the
          // two disagreed because the model had no way to say "this cell covers
          // both".
          if (c.padPartnerParamId) {
            paramCounts.set(
              c.padPartnerParamId,
              (paramCounts.get(c.padPartnerParamId) ?? 0) + 1,
            );
          }
        }
      }
      // #1726 — the declaration INVERTS this assertion rather than skipping it.
      // A param declared noUserControl must render EXACTLY ZERO cells; every
      // other param still exactly one. That is the whole reason the field is
      // not the `curve="linear"` trap: it makes a falsifiable claim about the
      // renderer in BOTH directions, so a declaration that failed to suppress
      // (or suppressed the wrong param) is red, not quietly satisfied.
      const noControl = noUserControlIds(def as NoUserControlDefLike);
      // ⚠ THE SECOND ZERO-CELL DECLARATION, AND IT INVERTS THE SAME WAY.
      // `face.xyPads[].surface === 'body'` says the module's OWN `fullViewBody`
      // paints that pad, so its two axes must render EXACTLY ZERO dock band
      // cells. The claim is falsifiable in both directions exactly like
      // `noUserControl`: a declaration that failed to suppress is red here, and
      // a body that does not actually paint the pad is red in
      // `face-xy-body-source.test.ts` (which reads the component source) and in
      // `faces-parity` (which reads the rendered `data-control-params`).
      //
      // ⚠ IT IS **NOT** THE SAME CLAIM AS `noUserControl`, and conflating them
      // would be a real error: `noUserControl` says NOBODY sets this param,
      // `surface: 'body'` says the player sets it SOMEWHERE ELSE ON THIS PLATE.
      // The completeness sweep above therefore still REQUIRES a body pad's axes
      // in `face.order` — dropping them would be the un-ranked control it
      // exists to catch — while `noUserControl` forbids the rank.
      const inBody = bodyPaintedParamIds(def as DeclaringDefLike);
      for (const p of def.params ?? []) {
        const n = paramCounts.get(p.id) ?? 0;
        const want = noControl.has(p.id) || inBody.has(p.id) ? 0 : 1;
        if (n !== want) {
          problems.push(
            `${def.type}: param '${p.id}' renders ${n}× in the dock plan (must be exactly ${want}` +
              `${want === 0
                ? noControl.has(p.id)
                  ? ' — it is declared noUserControl'
                  : " — its pad declares surface:'body', so the module's fullViewBody paints it"
                : ''})`,
          );
        }
        paramCounts.delete(p.id);
      }
      for (const [pid, n] of paramCounts) {
        problems.push(`${def.type}: dock plan renders unknown param '${pid}' ${n}× (no such ParamDef)`);
      }

      // Family parity: each declared family exactly once.
      const famCounts = new Map<string, number>();
      for (const c of flat) {
        if (c.kind === 'family' && c.familyId) {
          famCounts.set(c.familyId, (famCounts.get(c.familyId) ?? 0) + 1);
        }
      }
      for (const f of def.controlFamilies ?? []) {
        const n = famCounts.get(f.id) ?? 0;
        if (n !== 1) {
          problems.push(`${def.type}: control family '${f.id}' renders ${n}× in the dock plan (must be exactly 1)`);
        }
        famCounts.delete(f.id);
      }
      for (const [fid, n] of famCounts) {
        problems.push(`${def.type}: dock plan renders undeclared family '${fid}' ${n}× `);
      }

      // Statics: only legend-legitimized keys may render as static cells.
      const legit = legendStaticKeys(def);
      for (const c of flat) {
        if (c.kind === 'static' && !legit.has(c.key)) {
          problems.push(`${def.type}: dock plan renders '${c.key}' as a DEAD static cell — no param/family/legend backs it`);
        }
      }
    }
    expect(
      problems.join('\n'),
      'dock render-plan parity broken — a control would silently drop out of (or double into) the dock full-view',
    ).toBe('');
  });
});

describe('module-face lint — MOMENTARY pads (face.momentary)', () => {
  // The functional regression this closes: tomtom's momentary STRIKE rendered
  // as a LATCHING rotary in the shell — dragging it to 1 held the pad down,
  // masked the module's own TRIG jack and persisted a stuck value into the
  // Y.Doc. A press-pad and a latching switch have the IDENTICAL ParamDef shape
  // (`0..1 discrete default 0`), so the intent must be DECLARED, and a promoted
  // module that grows a NEW switch-shaped param must classify it here.

  /** Switch-shaped params on promoted modules that are LATCHING BY INTENT (a
   *  state the user leaves on), acknowledged so the ratchet below can tell
   *  "deliberately latching" from "nobody looked at it yet". RATCHET RULE: add
   *  an id here ONLY after confirming against the module's DSP/card that the
   *  control latches; a press-pad goes on `face.momentary` instead. */
  const ACKNOWLEDGED_LATCHING = new Set<string>([
    // TUBESET, 2026-12-24. `modDir` (wave bands travel forward / reverse) and
    // `extendEdges` (clip / extend the picture beyond the glass) are MODES read
    // as plain levels every frame by the signal / display passes
    // (tubeset/signal-math.ts resolveSignal, display-math.ts) — no edge detector.
    'tubeset:modDir', 'tubeset:extendEdges',
    // VIRTUAL CRT, 2026-12-25. TUBESET's two modes, plus `output` (TUBE/LINE),
    // `lite` and `liteLines` (240/FULL): modes read as plain levels every frame
    // (virtualcrt/graph.ts isTube, modules/virtualcrt.ts draw). `mirrorX` /
    // `mirrorY` latch for BENTBOX's reason: a state you leave on, which the
    // mirror_*_gate jacks TOGGLE on a rising edge rather than hold.
    'virtualcrt:modDir', 'virtualcrt:extendEdges', 'virtualcrt:output', 'virtualcrt:lite',
    'virtualcrt:liteLines', 'virtualcrt:mirrorX', 'virtualcrt:mirrorY',
    // Persistent envelope modes, including edge-toggled Loop and Reverse.
    'phases:loop', 'phases:polarity', 'phases:reverse',
    // native/beads/bridge.cc reads both as levels on every processing block.
    'beads:freeze', 'beads:mono',
    // SAMSLOOP `poly`, 2026-08-23. MONO (0) vs POLY (1) — whether a trigger
    // arriving while the module is already sounding RESTARTS the single voice or
    // takes another one.
    //
    // LATCHING, classified AT THE READ SITE. The worklet reads it once per
    // block as a plain level (`Math.round(polyArr[0] ?? 0) === 1`) and hands the
    // boolean to `startVoice`; there is no edge detector on it anywhere in the
    // processor. It is a MODE the player sets and leaves — the whole point is
    // that the NEXT several triggers layer — so a momentary render would drop
    // the rack back to mono the instant they released the pad, which is the one
    // behaviour nobody could use it for.
    'samsloop:poly',
    // LINNSTRUMENT, 2026-09-14. Seven 0/1 switches resting at 0, all LATCHING,
    // classified AT THE READ SITE (`linnstrument-runtime.ts`):
    //   sel_g / sel_b — the G and B joystick SELECTORS. Read as a LEVEL: the
    //     reducer's `mask[id]` decides on EVERY pointer sample whether that
    //     pair follows the finger (`applySample` skips unselected ids). D04 is
    //     an owner ruling that these are independent TOGGLES; a momentary
    //     render would deselect the pair the instant the player let go, which
    //     is the one thing a selector cannot be. (sel_r rests at 1 — D08 — so
    //     it is not switch-shaped and needs no entry.)
    //   keys_arp_on / pad_arp_on — whether the region's arp OWNS its bus. Read
    //     as a level by `applyArpParams` (`arp.setEnabled(on)`) and by every
    //     voice write (`if (!r.arp.enabled)`); the transport keeps running for
    //     as long as the value stands.
    //   keys_arp_latch / pad_arp_latch — the engine's `params.latch`, a MODE
    //     `arpSetHeld` consults on every held-set change (arp-engine.ts: a
    //     frozen set survives only while latch is on). HOLD on the control
    //     column flips the same value.
    //   join_policy — the D07 SWITCH between `next_coherent_xy_sample` and
    //     `soft_takeover`, read as a level when the profile is rebuilt and on
    //     every `setSelector`/`applySample`. It is a preference, not a gesture.
    'linnstrument:sel_g',
    'linnstrument:sel_b',
    'linnstrument:keys_arp_on',
    'linnstrument:pad_arp_on',
    'linnstrument:keys_arp_latch',
    'linnstrument:pad_arp_latch',
    'linnstrument:join_policy',
    // ES-9 `in{n}_ref` / `out{n}_ref`, 2026-09-14 (ADR-020, owner: "add a
    // toggle on the card to set it to line per jack"). MODULAR (0, ±1.0 ≙
    // ±5 V) vs LINE (1, ±1.0 ≙ +4 dBu) — which jack voltage the audio class
    // means by unity.
    //
    // LATCHING, classified AT THE READ SITE. The worklet reads the ref as a
    // plain per-sample level — `rawInSample(ch, v, ref)`, `InScaler.process`
    // and `outSample(ch, cls, v, ref)` in packages/dsp — with no edge detector
    // anywhere; it is a property of the GEAR on the jack, set once and left.
    // A momentary render would snap a line-level jack back to modular the
    // instant the pad was released, 9 dB down, which is the one behaviour
    // nobody could use it for. DERIVED over the jack counts, mixmstrs-style,
    // so a jack added upstream arrives already classified.
    ...ES9_REF_PARAM_IDS.map((id) => `es9:${id}`),
    // MMBRIDGE `outN_range` picks a jack's voltage range, 0 to 1 V or -5 to
    // +5 V. It is a setting saved with the rack: it must stay where it is put.
    ...MM_RANGE_PARAM_IDS.map((id) => `mmbridge:${id}`),
    // SPECTROGRAPH, 2026-08-23 (cut B). `view` picks which COLORMAP the
    // on-surface preview pulls: COLOR (heat ramp) or B/W (inverted grayscale).
    //
    // LATCHING, classified AT THE READ SITE — and the read site is unusually
    // plain here, which is worth saying because this param is NEW in the same
    // diff. Both consumers are a bare level test evaluated fresh every frame
    // inside a rAF loop: `const port = viewBw ? 'bw' : 'color'` in
    // `SpectrographCard.svelte` and the identical line in
    // `SpectrographOutputBody.svelte`, each deriving `viewBw` as
    // `(node.params.view ?? 0) >= 0.5`. There is no edge detector anywhere in
    // the module, its draw core or either surface, and the def declares no gate
    // input that could deliver one. A momentary render would snap the preview
    // back to COLOR the instant the player released, which is not a control
    // anyone could use to compare two colormaps.
    //
    // ⚠ It is also DISPLAY-ONLY: both video outputs render both colormaps
    // continuously regardless of this value, so nothing downstream observes it.
    // That is what let a piece of component state become a param without
    // changing a single rendered frame.
    'spectrograph:view',
    // DOCKSCOPE, 2026-08-23 (cut A · batch 2). `range` picks the trace's
    // volts-per-division: AUDIO (±1.0) or CV (±5V, the Eurorack convention).
    //
    // LATCHING, classified AT THE READ SITE rather than from the shape. The
    // consumer is `dockscope-draw.ts`, which opens every redraw with
    // `const isCv = params.range >= 0.5` and picks `rangeMax` from it — a LEVEL
    // compared on EVERY FRAME, for as long as the value stands. There is no
    // edge detector anywhere in the chain: the card's own button writes it as a
    // persisted flip (`setNodeParam(id, 'range', range >= 0.5 ? 0 : 1)`) and
    // reads it back off `node.params`, and the module declares no gate input at
    // all. A momentary render would snap the display back to ±1.0 the instant
    // the player let go, which is not a control anyone could use to look at a
    // 5V pitch sweep.
    //
    // ⚠ It is also the one param in this batch that carries an `options`
    // roster, so the two positions announce AUDIO and CV rather than
    // pressed/unpressed. The classification and the roster are the same
    // argument from two directions: this is a MODE switch, not an enable.
    'dockscope:range',
    // SCOPE, 2026-08-23. Three switches, all LATCHING, all classified AT THE
    // READ SITE rather than from their shape — `scope-draw.ts` is the consumer
    // for all three and it compares every one as a LEVEL on EVERY FRAME:
    // `drawScope` dispatches `drawSplit`/`drawXY` on `(params.mode ?? 0) >= 0.5`
    // and picks each channel's `rangeMax` from `(params.ch{1,2}Range ?? 0) >=
    // 0.5`, which `pixelFromSample` then reads as `isCv`. There is no edge
    // detector anywhere in the chain — no `createEdgeCounter`, no `lastTrig` —
    // and the module declares no gate input at all, only `cv` ports.
    //
    // A momentary render would snap the display back the instant the player let
    // go: the range switches are the difference between a pitch-CV trace being
    // a readable curve and a flat line at the top of the screen, and XY is a
    // view you set up and then WATCH. Neither is a thing anyone could hold.
    //
    // ⚠ ALL THREE ALSO CARRY AN `options` ROSTER, and the classification and
    // the roster are the same argument from two directions: these are MODE
    // switches, not enables. `AUDIO`/`CV` are the words the card's own button
    // has always painted and the words `dockscope.range` already ships; `SPLIT`
    // is the word this def's own comment and `scope-draw.ts`'s `drawSplit` use,
    // against a card that paints a bare `⇆`. "Off" is not a state any of the
    // three has.
    'scope:ch1Range',
    'scope:ch2Range',
    'scope:mode',
    // CAMERA Flip Y is a persisted orientation: the shader reads its level
    // every frame, and the gate input is level-sensitive rather than a trigger.
    'cameraInput:flipY',
    // B3NTB0X, 2026-08-19. The two kaleidoscope FOLDS, and they became visible
    // to this gate the same way cloudseed's enables did: their `curve` was
    // corrected `linear` → `discrete` when the face landed, because the shader
    // hard-thresholds both (`if (uMirrorX > 0.5)`) so `linear` was always a
    // lie and the faceplate would have painted a two-state fold as a
    // continuous rotary. Pixel-neutral by construction — every value the card
    // or the face can write already sat on the same side of that threshold.
    //
    // LATCHING, not momentary: the card's MIRROR X / MIRROR Y buttons flip a
    // persisted state you leave engaged, and the `mirror_*_gate` CV inputs
    // TOGGLE it on a rising edge rather than holding it. A momentary render
    // would un-fold the picture the instant you let go, which is the opposite
    // of the control.
    'b3ntb0x:mirrorX',
    'b3ntb0x:mirrorY',
    // TRAILS `range`, 2026-09-02. UNI (0) vs BI (1) — whether the eight X/Y
    // jacks emit the pad's own 0..1 coordinates or a bipolar signal centred on
    // the pad. It has the press-pad shape by coincidence of arity (`0..1
    // discrete default 0`).
    //
    // LATCHING, classified AT THE READ SITE rather than from the shape.
    // `trails.ts:723` is the only consumer and it is a LEVEL test evaluated
    // fresh on every axis write — `const bipolar = (): boolean =>
    // (knobs.range ?? 0) >= 0.5`, feeding the scale that maps a decoded 0..1 pad
    // position onto the jack — and there is no edge detector
    // anywhere in the module: the def declares `inputs: []`, so there is not
    // even a gate jack that could deliver one. A momentary render would snap
    // every X/Y jack back to unipolar the instant the player let go, which is
    // not a control anyone could use to patch a centred destination.
    //
    // ⚠ Like `dockscope:range` above, it carries an `options` roster, so the two
    // positions announce UNI and BI rather than pressed/unpressed — the
    // classification and the roster are the same argument from two directions:
    // this is a MODE switch, not an enable.
    'trails:range',
    // MANDELBULB, 2026-08-20. Three params share the press-pad SHAPE
    // (`0..1 discrete`) by coincidence of arity, and all three are states you
    // set and leave — the card renders all three as latching BUTTONS
    // (SPIN / SCRN / SLICE). None is edge-detected: every one is read as a
    // LEVEL, verified line by line rather than inferred from the shape.
    //
    // SLICE (`params.slice >= 0.5`, :759) arms the whole audio half — it stands
    // the oscillator chain up and keeps it running. A momentary render would
    // tear the audio down on release, i.e. the module's headline feature could
    // never be held: the `clouds:freeze` case reached by a simpler mechanism.
    //
    // AUTOSPIN (`:771`) is a level the draw path re-reads every frame to decide
    // whether to advance `spinPhase`; releasing a pad would stop the rotation.
    //
    // SCREEN (`:778`) is the raymarch PERF gate — off means "do not compute a
    // picture nobody is looking at", guarded by `frame.isOutputConnected` so it
    // can never starve a patched consumer. It is a setting you leave, exactly
    // like `cube:screen_on` above, and for the same reason.
    'mandelbulb:slice',
    'mandelbulb:autospin',
    'mandelbulb:screen_on',
    // BENTBOX, 2026-08-20 — the SIBLING pair, and they became visible to this
    // gate by the identical route: `curve` corrected `linear` → `discrete` when
    // this face landed, because `mirrorUv` hard-thresholds both
    // (`mirrorX ? … : …` over a `>= 0.5` reduction at :659-660) so `linear` was
    // always a lie about a two-state value. Pixel-neutral by construction — the
    // READ is a threshold either way, so every value a card, a face, automation
    // or a persisted patch could already hold lands on the same side of it.
    //
    // LATCHING, not momentary, for the same reason b3ntb0x's are: the card's
    // MIRROR X / MIRROR Y buttons flip a persisted state you leave engaged, and
    // the `mirror_*_gate` CV inputs TOGGLE it on a RISING EDGE rather than
    // holding it. A momentary render would un-fold the picture the instant you
    // let go, which is the opposite of the control.
    'bentbox:mirrorX',
    'bentbox:mirrorY',
    // GRAINS OF VISION, 2026-08-20. The two block BYPASSES, visible to this
    // gate for the same reason as b3ntb0x's folds and cloudseed's enables:
    // their `curve` was corrected `linear` → `discrete` when the face landed,
    // because both are consumed as `>= 0.5` (`fbDry >= 0.5`, `revDry >= 0.5`)
    // so `linear` was always a lie and the faceplate would have painted a
    // two-state bypass as a continuous rotary.
    //
    // ⚠ THE CARD ALREADY CLAIMED THIS WAS THE BEHAVIOUR AND IT WAS NOT — its
    // comment reads "fb_dry / rev_dry render as 2-step DRY toggles" while it
    // passed `curve={pcurve(k.id)}`, which returns the def's `linear`, and
    // `NeonFader.fracToValue` rounds only for `discrete`. So everything in
    // [0, 0.5) looked set and did nothing. The prose was right and the
    // declaration was wrong; this makes them agree.
    //
    // LATCHING, not momentary: each one is a hard bypass you switch the block
    // out with and LEAVE out — a momentary render would re-engage the feedback
    // or reverb block the instant you let go, which is the opposite of a
    // bypass. Neither has a CV port, so nothing pulses them either.
    'grainsOfVision:fb_dry',
    'grainsOfVision:rev_dry',
    // NUMPAD+, 2026-08-26. FOUR switch-shaped params, every one LATCHING, and
    // each classification made AT THE READ SITE:
    //   * `isPlaying` — `tick()` reads it as a LEVEL every scheduler tick and
    //     compares it against `prevIsPlaying` for the play-from-start edge. A
    //     momentary render would stop the transport on release.
    //   * `recArm` — read as a level at the play-from-start edge, and the module
    //     WRITES IT BACK TO 0 itself after sixteen steps. A press-pad would make
    //     arming impossible, since arming MEANS "be on when PLAY is next
    //     pressed".
    //   * `overdub` — read as a level inside the keydown handler on every press.
    //     It is the mode you leave on while you play.
    //   * `poly` — read as a level per press; the same shape as `samsloop:poly`
    //     above and for the same reason.
    // The module has no press-pad of any kind, so it declares no `face.momentary`.
    'numpadPlus:isPlaying',
    'numpadPlus:recArm',
    'numpadPlus:overdub',
    'numpadPlus:poly',
    'kickdrum:hard',   // hard-clip mode switch — a bus state you leave engaged
    'snaredrum:hard',  // same clipper switch, the KICK sibling's precedent
    // CLOUDSEED, 2026-08-01. The five stage ENABLES that rest at 0. They only
    // became visible to this gate when their `curve` was corrected
    // `linear` → `discrete` (the worklet hard-thresholds all of them at 0.5,
    // so `linear` was always a lie) — before that `looksLikeSwitch` could not
    // see them at all and the shell painted them as continuous rotaries.
    // Every one is a STAGE you switch into the wet path and leave there; none
    // fires on an edge, and the module has no press-pad of any kind.
    'cloudseed:high_cut_enabled',       // the wet-path input LPF, in or out
    'cloudseed:tap_enabled',            // the multitap early-echo stage
    'cloudseed:early_diffuse_enabled',  // the early all-pass network
    'cloudseed:eq_low_shelf_enabled',   // in-loop low shelf
    'cloudseed:eq_lowpass_enabled',     // in-loop lowpass
    // CLOUDS, 2026-08-10. FREEZE is a LATCH, and this is the one-word error
    // that would break the module's headline feature — its shape
    // (`0..1 discrete default 0`) is byte-identical to a press-pad's, which is
    // exactly why `face.momentary` exists.
    //
    // ⚠ THE MECHANISM IS NOT "THE WORKLET READS A LEVEL" — it is stranger than
    // that, and the conclusion survives the correction. `CloudsProcessor` ORs
    // the a-rate `freeze` param with the FRZ gate input and TOGGLES an internal
    // flag on each RISING EDGE, so the host sends one PULSE per intended state
    // change and the state lives in the worklet. A momentary render would pulse
    // on the press AND on the release — toggle on, toggle off — so the latch
    // would be un-holdable and the buffer could never actually freeze.
    'clouds:freeze',
    // COFEFVE, 2026-08-10. The tempo REFERENCE picker (System = the rack's
    // TIMELORDE bpm, MIDI = incoming 0xF8). `0..1 discrete resting at 0` is the
    // press-pad shape by coincidence of arity, not by intent: it is a two-state
    // choice you make once and leave. It also DECLARES `options`, so the dock
    // paints it as a captioned Segmented pair rather than an anonymous switch —
    // but the render kind and this classification answer different questions
    // (see paramCellKind's closing note), so it still needs acknowledging here.
    'cofefve:clockSource',
    // RINGS, 2026-08-11. The RESONATOR MODEL selector — MODAL (0) against
    // SYMPATHETIC (1). `0..1 discrete resting at 0` is the press-pad shape by
    // coincidence of arity: this is a two-state choice you make and leave, and
    // the worklet reads its LEVEL every sample (`modelIdx` selects which of the
    // two engines produces the block) rather than edge-detecting it, so a
    // momentary render would snap the instrument back to MODAL on release.
    // ⚠ IT DOES *NOT* DECLARE `options`, unlike cofefve's sibling above, so it
    // paints as an ANONYMOUS <Toggle>. That is a known wart rather than an
    // oversight: `MODAL`/`SYMPATHETIC` is a 5-against-11-character roster and
    // `.seg` is `flex: 1` (flex-BASIS 0), so the two buttons split the group
    // equally and the longer caption is guaranteed to ellipsize — the
    // shared-primitive defect cofefve measured and left for its own PR. The
    // face's `rings-body` hero readout names the live model instead.
    'rings:model',
    // REMOVED 2026-07-27 — 'tidyVco:hold'. The acknowledgement was WRONG (it
    // claimed "sample-and-hold ENGAGE"): the card drives it pointerdown/
    // CUBE, 2026-08-10. Three states you switch and leave: WRAP is a rule
    // about what happens where the slicing plane leaves the solid (silent vs
    // mirror-fold), MATERIAL picks the field's density model (smooth vs binary
    // solid) and SCREEN is the viz power switch. None is read on an edge —
    // `sampleSlice` reads all three as levels once per render, and `screen_on`
    // gates a rAF loop — and the module has no press-pad of any kind.
    'cube:wrap',
    'cube:material',
    'cube:screen_on',
    // WARREN'S SPECTRUM, 2026-08-15. Two params share the press-pad SHAPE
    // (`0..1 discrete resting at 0`) by coincidence of arity, and both are
    // states you set and leave. Both also declare `options`, so the dock paints
    // them as captioned Segmented pairs rather than anonymous switches — but
    // the render kind and this classification answer different questions
    // (paramCellKind's closing note), so they still need acknowledging.
    //
    // MODE picks between two DSP CLASSES. `setEngineMode` compares against the
    // PENDING mode and starts a 6 ms declick ramp on a real change; a momentary
    // render would fire that ramp twice per press and snap the instrument back
    // to SPECTRAL on release.
    'warrensspectrum:engineMode',
    // FREEZE is level-sensitive by construction and by repo rule: the worklet
    // reads `parameters.engineFreeze[0] >= 0.5` and ORs it with the `gate`
    // INPUT PORT, which the def declares `edge: 'gate'` precisely because
    // CLAUDE.md forbids converting a gate consumer to edge-only. A momentary
    // render would thaw the analyser the instant the pad was released, i.e.
    // the module's headline feature could never be held — the `clouds:freeze`
    // case, reached by the simpler mechanism.
    'warrensspectrum:engineFreeze',
    // WARREN'S VISIONS, 2026-08-20 — the VISUAL analogue of the entry directly
    // above, and it reaches the same answer by the same mechanism rather than
    // by inheriting it. `params.engineFreeze >= 0.5` is read as a LEVEL once
    // per drawn frame (`warrensvisions.ts:647` sets the engine's frozen state,
    // `:667` re-reads it in the draw path), and the def declares its `gate`
    // input `edge: 'gate'` with `paramTarget: 'engineFreeze'` — level-sensitive
    // on purpose, per CLAUDE.md's rule against converting a gate consumer to
    // edge-only. A momentary render would thaw the ANALYSIS the instant the pad
    // was released, so the freeze could never be held.
    //
    // ⚠ AND IT IS NOT A DETERMINISM TOGGLE, which is the trap next door: this
    // FREEZE stops the analysis while the bank goes on slewing, drifting and
    // rendering (the def's own docs say so). It declares `options`, so the dock
    // paints a captioned LIVE/FREEZE pair rather than an anonymous switch — a
    // different question from this classification, per the cofefve precedent.
    'warrensvisions:engineFreeze',
    // MIXMSTRS, 2026-08-15. Ten params share the press-pad SHAPE
    // (`0..1 discrete resting at 0`) and every one is a console state you set
    // and leave. None is read on an edge: the Faust DSP takes all ten through
    // `si.smoo` and reads them as LEVELS every sample, so a momentary render
    // would flip the state back on release.
    //
    // ⚠ THE EIGHT CHANNEL ENABLES ARE DERIVED, NOT TYPED EIGHT TIMES, and that
    // is a claim about the SUBJECT rather than a shortcut. `buildParams` emits
    // `ch{N}_compEnable` from ONE loop body over `MIXMSTRS_CHANNELS`
    // (`mixmstrs.ts:124-137`) and `channelChain` consumes all eight through the
    // same `compStereo(..., en, ...)` argument, so "confirmed to latch" is
    // structurally the same confirmation eight times over — and a ninth channel
    // upstream would arrive already acknowledged rather than silently
    // unclassified. `ba.if(en >= 0.5, wet, dry)` (`mixmstrs.dsp:180-187`) is the
    // level read; the compressor is a stage you switch into the channel and
    // leave there.
    ...MIXMSTRS_CHANNELS.map((c) => `mixmstrs:ch${c}_compEnable`),
    // MUTE and SOLO, 2026-12-26: the DSP reads both as levels, and a console's
    // mute stays down until you press it again.
    ...MIXMSTRS_CHANNELS.flatMap((c) => [`mixmstrs:ch${c}_mute`, `mixmstrs:ch${c}_solo`]),
    // SPIROGRAPHS, 2026-08-18. `s{N}_inside` picks which CURVE a spiro traces:
    // HYPOTROCHOID (rolling circle inside the fixed one) against EPITROCHOID
    // (outside). `0..1 discrete` is the press-pad shape by coincidence of arity
    // — it is the most consequential single choice on a spiro and you make it
    // once and leave it. The draw path reads its LEVEL every frame
    // (`insideV >= 0.5` selects which of the two point functions is sampled),
    // never an edge, so a momentary render would flip the figure back the
    // instant you released the pad. It also declares `options`, so the dock
    // paints a captioned pair rather than an anonymous switch — a different
    // question from this classification, per the cofefve precedent above.
    //
    // DERIVED from the spiro count, like the mixmstrs channels above: three
    // identical instances of ONE control, so a fourth spiro cannot arrive
    // carrying an unacknowledged switch.
    ...Array.from(
      { length: SPIRO_COUNT_MAX },
      (_, i) => `spirographs:${spiroParamId(i + 1, 'inside')}`,
    ),
    // The two SEND-BUS tap-point switches, spelled out because they are two
    // DIFFERENT buses rather than eight instances of one control. POST (0) is
    // the default; PRE re-taps the whole bus ahead of the fader so a return
    // keeps sounding through a mute — the owner's ES-9 send/return rack depends
    // on exactly this state persisting. `si.smoo` on the flag makes the flip a
    // short CROSSFADE between tap points (`mixmstrs.dsp:96-97`), so a momentary
    // render would not merely un-latch it, it would sweep the bus back on
    // release.
    'mixmstrs:send1Pre',
    'mixmstrs:send2Pre',
    // BACKDRAFT, 2026-08-17 — THE FIRST VIDEO FACE. Three kaleidoscope/masking
    // switches, and they are the CLOUDSEED case repeated exactly: they only
    // became visible to this gate when their `curve` was corrected
    // `linear` → `discrete` in the same diff. Before that `looksLikeSwitch`
    // could not see them at all, so the shell would have painted three
    // two-state folds as continuous 0..1 rotaries reading "0.00".
    //
    // ⚠ THE LEVEL READ IS THE WHOLE ARGUMENT, and it is measured rather than
    // assumed: the draw loop pushes all three straight into uniforms every
    // frame — `g.uniform1f(uMirrorX, params.mirrorX >= 0.5 ? 1.0 : 0.0)` and
    // the same for `mirrorY` / `pureGeo` — and the shader branches on the
    // uniform (`if (uMirrorX > 0.5) uv.x = …`). Nothing edge-detects the PARAM.
    // What edge-detects is the separate GATE param beside it (`mirrorXGate`,
    // declared `noUserControl`), whose rising edge FLIPS this one. So a
    // momentary render would unfold the kaleidoscope on release — the fold
    // could never be held, which is the module's whole look.
    'backdraft:mirrorX',
    'backdraft:mirrorY',
    'backdraft:pureGeo',
    // FREEZEFRAME, 2026-08-19. Both switches are LEVELS read every frame, and
    // the module's own gate machinery is what makes the distinction sharp
    // rather than a judgement call.
    //
    // ⚠ THE MODULE DOES HAVE AN EDGE CONSUMER, AND IT IS NEITHER OF THESE. The
    // one thing on freezeframe that fires on a rising edge is the GATE — a
    // trigger at `gate_in` updates exactly one frame — and that arrives through
    // `gateLevel`, which is declared `noUserControl` and carries no cell at
    // all. So the params a player can actually switch are precisely the ones
    // that do NOT edge-detect, which is the opposite of the tomtom `strike`
    // mistake this ratchet exists for.
    //
    // `decay` gates the phosphor persistence: the draw loop computes a
    // surviving fraction from ELAPSED TIME and pushes it as the `uDecayK`
    // uniform every frame, so the switch is sampled continuously and a
    // momentary render would end the fade on pointer-release — the trail is
    // the effect, and it is exactly what you leave switched on.
    // `decay_invert` only chooses that fade's TARGET (black or white) and is
    // read the same way, through `uDecayTarget`. Neither has any edge
    // behaviour anywhere in the module.
    'freezeframe:decay',
    'freezeframe:decay_invert',
    // pointerup, the worklet ORs it into the mono gate like tomtom's `strike`,
    // and the def's own doc says "released = note-off (no latch)". It is now
    // declared on `face.momentary`. The cross-check below is what stops that
    // mistake from being made silently again.
    //
    // MOOG 902, 2026-08-19. The RESPONSE switch — LINEAR / EXPONENTIAL — and it
    // is latching on all three available authorities rather than on its shape:
    //   * THE DSP. `mode` is declared `automationRate: 'k-rate'` and read ONCE
    //     PER BLOCK as `modeArr[0] >= 0.5` (`packages/dsp/src/moog902.ts`). It
    //     selects which of two gain LAWS runs for that block. There is no edge
    //     detector anywhere in the processor, so a momentary render would
    //     select the exponential law only while a finger was down — i.e. the
    //     control would be unusable rather than merely wrong.
    //   * THE CARD IT REPLACES. `Moog902VcaCard.svelte` drew it as a
    //     `role="radiogroup"` of two `role="radio"` buttons with
    //     `aria-checked` — a latching 2-position selector by construction, and
    //     the shape this face reproduces through `options[]`.
    //   * THE HARDWARE. A 902's RESPONSE is a panel toggle you set for the
    //     patch, not a gesture you perform.
    // A stuck momentary value here would also be audible rather than cosmetic:
    // the two laws differ by up to 5.45 dB between their anchors.
    'moog902:mode',
    // RASTERIZE, 2026-08-20. WRAP chooses what happens when the scan cursor
    // runs off the end of the frame: 0 wraps and keeps accumulating (toroidal
    // drift), 1 clears on wrap for a clean top-to-bottom repaint sweep.
    //
    // ⚠ THE LEVEL READ IS ONE HOP AND IT IS WORTH NAMING, because this module
    // DOES contain an edge detector and it is not this param. `RasterPainter.
    // paint` calls `wrapModeFromParam(params.wrap)` on EVERY frame and hands
    // the result to `mapRasterFrame`, which branches on it when the run passes
    // `total` — a continuous per-frame level read, no edge anywhere. The thing
    // that IS a change detector on this module is `cursor`, which re-seats only
    // when its FLOORED value differs from the last one seen (#2000) — so the
    // one param with edge-ish behaviour is a continuous knob, and the one with
    // the press-pad shape is a pure level. That is the freezeframe inversion
    // again, and it is why the shape alone could not have answered this.
    //
    // The card it replaces drew it as a single latching WRAP/CLAMP button whose
    // caption IS the current state, so a momentary render would snap the frame
    // back to accumulate-mode the instant the pad was released — the repaint
    // sweep could never be left running, which is one of the module's two
    // looks.
    'rasterize:wrap',
    // FOXY, 2026-08-20. FIVE params share the press-pad SHAPE and every one of
    // them LATCHES. The four FREEZEs are the module's state pins: each holds a
    // raster (or the whole wavetable) at its current frame so that axis stops
    // evolving while the others keep moving. A momentary render would un-freeze
    // the instant the pad was released, which is not a weaker version of the
    // control — it is the control deleted, since the entire point is to walk
    // away and leave one axis pinned while you dial the others.
    //
    // ⚠ AND THE FACTORY READS THEM AS LEVELS, WHICH IS THE HALF THE SHAPE
    // CANNOT TELL YOU. `bridgeTick` gates on the mirrored booleans every tick
    // (`if (!freezeA) { … }`, `if (!freezeT) { … }`), and `setParam` mirrors
    // each with `value >= 0.5` — a per-tick LEVEL read, never an edge. There is
    // no rising-edge consumer anywhere in this module.
    'foxy:freezeRasterA',
    'foxy:freezeRasterB',
    'foxy:freezeRasterC',
    'foxy:freezeTable',
    // `gen_mode` is switch-SHAPED only by arity: it picks which of two
    // raster→wavetable ALGORITHMS runs (the continuous XYZ heightfield, or the
    // discrete 3D Shape Gen path), which is a mode you choose and leave. The
    // bridge reads its level every tick (`if (genMode >= 0.5)`), so a momentary
    // render would switch the generator back on release and the second path
    // would be unreachable. ⚠ It now declares an `options[]` roster (#2007), so
    // the dock paints it as a named `segmented` rather than any kind of pad —
    // but this gate reads the param SHAPE, not the resolved cell, which is
    // correct: the roster is cosmetic and could be removed without changing
    // what the DSP does with the value.
    'foxy:gen_mode',
    // GATEMAIDEN, 2026-08-20. The TRIG output's waveform, and it reaches this
    // gate by a different route from every entry above it: no `curve` needed
    // correcting. `trigShape` has been `discrete 0..1 default 0` since the
    // module shipped — it is switch-shaped, correctly declared, and simply had
    // no promoted module around it until now.
    //
    // LATCHING, and the card is unambiguous about it: the control is a CYCLE
    // BUTTON whose caption IS the current state (it read `△ TRI` / `▭ SQR`),
    // so each click SETS a mode that is then left alone. There is no CV port
    // and nothing pulses it. A momentary render would snap the pulse back to
    // TRI the instant the pad was released, which would make SQR unreachable
    // in practice — and SQR is not a flourish: it carries twice TRI's area and
    // clears the 0.5 threshold for twice as long (measured on the pure core in
    // `gatemaiden-dsp.test.ts`), so it is the setting a player leaves engaged
    // when a downstream trigger input is missing edges.
    //
    // ⚠ THE DOCS CROSS-CHECK BELOW IS LOAD-BEARING HERE RATHER THAN
    // CEREMONIAL. This param's authored prose was WRONG until this same diff —
    // it claimed the two shapes were "display/feel only", which is exactly the
    // kind of sentence that makes a reviewer wave a classification through
    // without asking what the control does. The prose now states the measured
    // difference, and the acknowledgement rests on the cycle-button gesture.
    'gatemaiden:trigShape',
    // COLOUROFMAGIC, 2026-08-20 — eighteen switch-shaped params on one module,
    // and the repetitive fifteen are GENERATED rather than typed (the mixmstrs
    // channels / spirographs spiro-count precedent). `COLOUROFMAGIC_OVER_PARAMS`
    // is derived from the def's own `params`, so a renamed or deleted channel
    // changes this list instead of leaving a dead exemption behind.
    //
    // LATCHING, all fifteen: each is that channel's OVER/CLAMP mode — CLAMP
    // clips to the legal range, OVER wraps it through `fract()` (the LZX
    // chroma-wrap look). It is a mode you set for a picture and LEAVE; a
    // momentary render would snap the channel back to CLAMP the instant you let
    // go, which would put the wrap look out of reach. None has a CV port, so
    // nothing pulses them either.
    ...COLOUROFMAGIC_OVER_PARAMS.map((id) => `colourofmagic:${id}`),
    // The three that are NOT channel switches, written out because each latches
    // for its own reason:
    //   `replace` — the RGB palette REPLACE mode. Persisted state you leave
    //   engaged, and the card auto-enables it when a swatch is picked, which
    //   only makes sense for a latch.
    'colourofmagic:replace',
    //   `mode_hsl` — picks HSV or HSL for that whole block. A colorspace
    //   choice, not a gesture.
    'colourofmagic:mode_hsl',
    //   ⚠ `freeze` — and this entry records a GAP rather than a decision. The
    //   param is declared `noUserControl` (`writer: 'internal'`), so the player
    //   has no control over it at all and "does releasing this pad write REST
    //   back" — the question this ratchet exists to answer — does not apply.
    //   THIS GATE DOES NOT READ `noUserControl`: it walks every param through
    //   `looksLikeSwitch` and nothing else.
    //   ⚠ AND WHETHER IT FIRES IS AN ACCIDENT OF AN UNRELATED FIELD. backdraft
    //   declares the same VRT `freeze` in its own `noUserControl` and is NOT
    //   listed here — only because its param says `curve: 'linear'`, so
    //   `looksLikeToggle` returns false and the gate never asks. Same role,
    //   same invisibility to the player, opposite treatment, decided by a curve
    //   declaration that has nothing to do with latching. Filed rather than
    //   patched, because narrowing a platform ratchet does not belong in a face
    //   PR. It does latch, so the classification is at least true.
    'colourofmagic:freeze',
    // BATCH 22 · GROUP 2a, 2026-08-21. Two switch-shaped params, one per
    // module, and both were VERIFIED AT THE READ SITE rather than inferred from
    // the `0..1 discrete` shape — which is the whole point of this roster, and
    // the standard the mandelbulb entry above sets.
    //
    //   `lumakey.invert`  — `g.uniform1f(uInvert, params.invert)`: the raw
    //     value is pushed to the fragment shader as a uniform EVERY FRAME, so
    //     it is read as a LEVEL and never edge-detected. The def's own docs
    //     describe a state you leave set ("off (0) keeps bright foreground
    //     opaque; on (1) keeps dark foreground opaque"), and its `invert` CV
    //     input is documented as level-sensitive too ("a high value flips the
    //     key"), not as a trigger.
    //   `shapegen.solids` — `mode: params.solids >= 0.5 ? 'solids' : 'wireframe'`:
    //     a threshold on the CURRENT value, evaluated per draw. Again a level.
    //
    // LATCHING, not momentary, on both: each is a look you switch on and LEAVE
    // on. A momentary render would un-invert the key, or drop back to
    // wireframe, the instant the player let go — the opposite of the control
    // both cards draw as a plain `<button>`.
    //
    // ⚠ Neither needed a `curve` correction, unlike b3ntb0x and colourofmagic
    // above: both defs already declare `discrete`, so the card and the def
    // agreed before this face existed. Worth recording as the case where the
    // declaration was ALREADY right — the failures in this roster are loud, and
    // the quiet agreements are what make them legible as exceptions.
    'lumakey:invert',
    'shapegen:solids',
    // SHAPES, 2026-08-23 (batch 23b) — the TILE switch, here for the same reason
    // b3ntb0x's folds are: its `curve` was corrected `linear` -> `discrete` when
    // the face landed, because the shader hard-thresholds it
    // (`uTile >= 0.5 ? ... : 1.0`) so `linear` was always a lie and the faceplate
    // would have painted a two-state switch as a continuous rotary — which is
    // INERT, not merely ugly. Pixel-neutral: every value the card could write
    // already sat on the same side of that threshold.
    //
    // LATCHING, not momentary, read off the shader rather than assumed: it
    // compares a LEVEL every frame, and the card's TILE ON/OFF button flips a
    // persisted state you leave engaged. A momentary render would un-tile the
    // frame the instant you let go, which is the opposite of the control.
    'shapes:tile',
    // QUADRALOGICAL, 2026-08-22 — the GLOBAL key inversion, and it is the entry
    // whose `curve` correction fixed a control that the player could not reach
    // AT ALL rather than one they could reach awkwardly.
    //
    // VERIFIED AT THE READ SITE, per this roster's standard: the shader tests
    // `if (invert >= 0.5)` in BOTH keyed arms of `blend()` — the CHROMA arm and
    // the LUMA arm — and the TS reference `blend2()` does the same in both. So
    // every value in (0, 0.5) is bit-identically OFF and every value in
    // [0.5, 1] bit-identically ON: the declared `linear` was always a lie about
    // a two-state value, and the correction is pixel-neutral by construction
    // (every value any surface could already write stays on its own side of the
    // threshold). Read as a LEVEL every frame via `g.uniform1f(mixU.invert,
    // params.invert)`; never edge-detected, and no CV input targets it.
    //
    // LATCHING, not momentary: it is a look you switch on and LEAVE on — "keep
    // the other side of the key". A momentary render would un-invert the key
    // the instant the player let go, which is the opposite of the control.
    //
    // ⚠ AND IT BECAME VISIBLE TO THIS GATE BY A ROUTE NO OTHER ENTRY TOOK. The
    // others were card buttons whose def merely mis-declared `curve`;
    // `QuadralogicalCard.svelte` renders NO control for this param at all, and
    // there is no `invert` CV input either, so it has been unreachable since it
    // shipped. This roster's job is to tell "deliberately latching" from
    // "nobody looked at it yet", and here the honest answer was the second one.
    'quadralogical:invert',
    // ACIDWARP, 2026-08-22 (#2111) — and this is the entry where the NAME is
    // the trap. On every other def in this repo `freeze` is a DETERMINISM HOOK:
    // a hidden param the VRT harness writes to stop the picture, declared
    // `noUserControl` and given no cell. On acidwarp `freeze` is a REAL,
    // DOCUMENTED USER CONTROL with a completely different meaning — it halts
    // ONLY the automatic scene cycler, and the palette goes on rotating, so the
    // picture keeps moving. Reading the name and assuming the usual thing would
    // have produced a `noUserControl` entry that deleted a shipped control.
    //
    // VERIFIED AT THE READ SITE, per this roster's standard: the factory tests
    // `params.freeze < 0.5` as a LEVEL each draw to decide whether to advance
    // the auto-cycler; it is never edge-detected (the edge-detected param on
    // this module is `sceneTrig`, which is a different thing and IS declared
    // noUserControl). So it is read as a level, every frame.
    //
    // LATCHING, not momentary: it is a state you switch on and leave on while
    // you sit on a scene. A momentary render would resume the cycler the
    // instant the player let go — the exact opposite of the control, whose card
    // caption is the latched pair FREEZE / FROZEN.
    //
    // ⚠ Its `curve` needed NO correction — the def already declares
    // `discrete 0..1`, so card and def agreed before this face existed. Worth
    // recording as the quiet case, since most entries in this roster arrived
    // through a `linear` -> `discrete` fix.
    'acidwarp:freeze',
    // FRAMETABLE, 2026-08-23. `live` forces the REAL-TIME / no-lag read in any
    // mode; `freeze` stops the 60-frame ring advancing.
    //
    // LATCHING BOTH, classified at the READ SITE and at the WRITE site, which
    // agree. Reads: `draw()` evaluates `liveActive = params.live >= 0.5 ||
    // params.liveGate >= 0.5` and `frozen = params.freeze >= 0.5 ||
    // params.freezeGate >= 0.5` fresh on EVERY frame, as bare level tests. There
    // is no edge detector on either — the only one in this module is
    // `frametableSaveWrite`, which is on `saveTrig` and is on `face.momentary`
    // for exactly that reason. Writes: `FrametableCard.svelte` binds both to
    // `onclick` handlers that FLIP the stored value (`toggleLive`,
    // `toggleFreeze`), where the same card binds `chaos` to
    // `onpointerdown`/`onpointerup` with pointer capture.
    //
    // ⚠ AND THE MOMENTARY BEHAVIOUR ALREADY EXISTS SEPARATELY, which is what
    // makes the latching reading certain rather than merely defensible. Each of
    // these is OR-combined with a synthetic gate param — `liveGate` / `freezeGate`
    // — written per frame by its own jack, so the module ALREADY offers "hold it
    // while the gate is high" through the cable. The def's header calls this the
    // FREEZE-pattern and the whole point of the split is that the button latches
    // where the gate does not. A momentary render would delete the latching half
    // of a pair whose two halves are the design.
    //
    // What a momentary render would cost, concretely: releasing LIVE would drop
    // the picture back into its ~2-second lag mid-performance, and releasing
    // FREEZE would resume capture and wash away the held window a player froze
    // in order to scrub it — including a table just loaded from a file, since
    // `loadFrametableFile` sets `freeze = 1` precisely to stop live frames
    // overwriting it.
    'frametable:live',
    'frametable:freeze',
    // VIDEOCUBE, 2026-08-23. Five switch-shaped params, ALL LATCHING, and all
    // five classified at the READ SITE — which on this module is unusually
    // uniform: every one of them is a bare level test evaluated fresh inside
    // `draw()` on every frame, and there is NO edge detector anywhere in
    // videocube.ts. The card agrees at the WRITE site: all five are `onclick`
    // handlers that FLIP the stored value (`toggleWrap`, `toggleMaterial`,
    // `toggleFreeze`, `toggleLive`, `toggleHueMode`), and this card has no
    // pointer-capture press-pad at all.
    //
    // `freeze` — `const frozen = params.freeze >= 0.5` stops the LIVE rings
    // advancing so the held surfaces can be scrubbed. A momentary render would
    // resume capture on release and wash away the very window a player froze in
    // order to scan it, which is the same loss FRAMETABLE's entry describes.
    //
    // `live` — forces the real-time / no-lag ring read. A state you switch on
    // and leave on for as long as you want the solid tracking its inputs;
    // releasing back into the lag mid-performance is not a control anyone could
    // use.
    //
    // `wrap` and `material` — both are LOOKS. WRAP mirror-folds the sampling
    // domain so the videos kaleidoscopically tile through the volume; MATERIAL
    // switches the solid between a translucent blend and a hard one-surface-wins
    // mosaic. Each is a property of the render you choose and keep, and a
    // momentary render would snap the solid back to the other look the instant
    // the pointer lifted — the b3ntb0x / colourofmagic shape.
    //
    // `hue_mode` — picks which colour-to-timbre CHARACTER BANK drives the chroma
    // morph. Audio-only, and the def's own doc calls it "a front-panel toggle".
    // ⚠ It is additionally CV-GATED (a gate high selects INSTRUMENT), which is
    // the FREEZE-pattern seam, not a press: the level is read every frame, so a
    // momentary render would fight the cable rather than complement it.
    //
    // ⚠ `screen_on` IS DELIBERATELY ABSENT from this list, and its absence is
    // correct rather than an oversight: it rests at 1, so `looksLikeSwitch`
    // (which requires `defaultValue === 0`) does not flag it and no
    // classification is owed. It is latching too.
    'videocube:freeze',
    'videocube:live',
    'videocube:wrap',
    'videocube:material',
    'videocube:hue_mode',
    // TIMELORDE, 2026-08-23. Three switch-shaped params, all LATCHING, and each
    // one classified at its own read site rather than by family resemblance.
    //
    // `muteOutputs` — the worklet reads its LEVEL every block and zeroes the
    // gate WRITES while it is high (the internal clock keeps turning so
    // LIVECODE's subscribers stay alive). A momentary render would un-mute the
    // rack the instant the player let go, which is the opposite of a mute.
    //
    // `running` — the TRANSPORT, and the one where the press-pad shape is most
    // tempting because the module DOES have gate inputs. It is still latching,
    // and the reason is the SPLIT: `start_in` / `stop_in` are declared
    // `edge: 'trigger'` and are drained through `transportEventsToRunState`,
    // which sets the level; the param holds it. A momentary render would resume
    // a deliberately stopped rack on release — and worse, it would fight a
    // hardware MIDICLOCK stop, which is the exact case the legacy card hid its
    // own RUN button to avoid.
    //
    // ⚠ `running` also RESTS AT 1, which is the rarer half of this shape: a
    // press-pad that rests high would be held-down-forever at spawn.
    //
    // `wizardOn` — display show/hide, and the clearest of the three: the `gate`
    // input that also drives it is declared `edge: 'gate'` (LEVEL-sensitive, the
    // def says so twice), and `pollWizardGate` writes the level, never an edge.
    // Holding the gate high keeps the owl on; the button is the manual override
    // that converges on the same state.
    'timelorde:muteOutputs',
    'timelorde:running',
    'timelorde:wizardOn',
    // kria's `running` is a TRANSPORT, exactly like timelorde's above: the
    // card's RUN button prints ▶ / ■ and the engine gates playback on
    // `running >= 0.5` for as long as it stays there. A momentary pad would
    // run the sequencer only while the mouse was held down. ⚠ Unlike
    // timelorde's it rests at 0, so a fresh kria spawns STOPPED — which is
    // also what makes its VRT scenes deterministic for free.
    'kria:running',
    // SCORE's `isPlaying` is the same TRANSPORT shape as the two above, and it
    // is classified AT THE READ SITE rather than from the name.
    // `pollTransportCv` reads it as a LEVEL every scheduler tick
    // (`readParam('isPlaying', 0) >= 0.5`) and `shouldSequencerRun` gates the
    // whole lookahead loop on it staying there, so a momentary pad would walk
    // the playhead only while the mouse was held down. ⚠ The only EDGE anywhere
    // near it is the 0→1 transition the engine watches to reset `tickIndex` —
    // which is a consequence of the level changing, not an edge the control
    // emits, and reading it the other way round is exactly the misclassification
    // this list exists to force a decision about. It rests at 0, so a fresh
    // score spawns STOPPED, which is also what makes its VRT scenes
    // deterministic without a freeze seam.
    'score:isPlaying',
    // WAVESCULPT `unison` and `chord_mode`, 2026-08-24. The two 0/1 switches in
    // the VOICING band: stack the four voices onto one pitch, and read every
    // voice's pitch from voice 1 to build a chord.
    //
    // LATCHING, classified AT THE READ SITE — and the read site is unusually
    // unambiguous here. Both are sampled as plain LEVELS once per audio frame
    // in the factory's scheduler tick (`(live.unison ?? 0) >= 0.5`,
    // `(live.chord_mode ?? 0) >= 0.5`) and again per rendered frame by the
    // renderer, and there is no edge detector anywhere in either chain. They
    // are MODES a player sets and leaves: a momentary render would unstack the
    // voices — or collapse the chord back to four independent pitches — the
    // instant the pointer came up, which is the one behaviour neither control
    // could be used for.
    //
    // ⚠ `chord_quality` IS HERE TOO, and the first draft of this comment said
    // it would not need to be — wrongly, which is worth leaving written down.
    // The reasoning was that its new MAJ/MIN `options` roster makes it a
    // two-MODE picker rather than a press-pad. That is a true statement about
    // how it RENDERS and an irrelevant one to this clause: the check keys on
    // the 0..1 discrete SHAPE, not on whether a roster names the states. A
    // roster changes the affordance; it does not answer "does this fire on an
    // edge or hold a level", which is the only question being asked here. It
    // holds a level — the factory reads it per frame through
    // `chordQualityFromKnob(live.chord_quality ?? 0)` with no edge detector —
    // so it latches, exactly like its two neighbours.
    'wavesculpt:unison',
    'wavesculpt:chord_mode',
    'wavesculpt:chord_quality',
    // TWOTRACKS, 2026-08-24. Three params share the press-pad SHAPE
    // (`0..1 discrete resting at 0`) and all three are tape-machine states a
    // player sets and leaves. Classified AT THE READ SITE, not from the shape.
    //
    // OVERDUB (per reel) is the persisted on/off of sound-on-sound. Its read
    // site is the module's param poll, which turns a CHANGE in the flag into ONE
    // pulsed `overdub_toggle` for the worklet — so the level is the state and
    // the pulse is derived from it. A momentary render would fire that pulse
    // TWICE per press (on the way down and again on release) and land the reel
    // exactly where it started, i.e. the control could never be used at all.
    // Layering a take is also the slowest gesture on the module: you engage it
    // and then play for a minute.
    'twotracks:overdub_flag_a',
    'twotracks:overdub_flag_b',
    // MONITOR passes the live input through so you can hear what you are about
    // to record. The worklet reads it as a plain LEVEL once per block
    // (`Math.round(kv('monitor', 0)) === 1`, twotracks.ts in packages/dsp) and
    // there is no edge detector on it anywhere in the processor. A momentary
    // render would cut the input the instant the player let go — which is the
    // one thing input monitoring exists to prevent, since the whole point is to
    // audition the source with both hands free.
    'twotracks:monitor',
    // SYNESTHESIA, 2026-08-24. FOUR params share the press-pad SHAPE
    // (`0..1 discrete resting at 0`) — a MODE and a POLARITY on each of the two
    // independent copies — and all four latch. Classified AT THE READ SITE, and
    // the read site here is as plain as it gets: the worklet opens every
    // `process()` call with four bare level compares,
    //
    //   const aVideo   = this.kval(parameters, 'a_mode',    0) >= 0.5;
    //   const bVideo   = this.kval(parameters, 'b_mode',    0) >= 0.5;
    //   const aBipolar = this.kval(parameters, 'a_bipolar', 0) >= 0.5;
    //   const bBipolar = this.kval(parameters, 'b_bipolar', 0) >= 0.5;
    //
    // (packages/dsp/src/synesthesia.ts:269-273) and hands the four booleans to
    // the per-copy step. There is NO edge detector anywhere in the processor,
    // its `lib/synesthesia-dsp.ts` core or either surface, and the def declares
    // no gate input that could deliver one — every one of these is a level
    // compared afresh on each block, for as long as the value stands.
    //
    // MODE picks whether the four lanes are SPECTRAL BANDS or the R/G/B/Luma of
    // a patched frame. A momentary render would snap the copy back to AUDIO the
    // instant the player released, so the VIDEO half of this module could never
    // be reached at all — and the card-side frame pump that feeds it only runs
    // while the flag STANDS (`if (isVideo('a'))` inside the rAF, so a value
    // that falls back to 0 on release stops the pump between frames).
    //
    // POLARITY picks the env CV convention, UNI (0..1) or BI (−1..+1). It is set
    // once for the KIND of destination you are driving and then left alone — the
    // `ch1Range` shape on scope, and the same argument: a momentary render would
    // return every patched destination to unipolar the moment the hand came off.
    //
    // ⚠ ALL FOUR DECLARE AN `options` ROSTER, AND THAT IS NOT WHY THEY ARE HERE.
    // The ratchet keys on the 0..1 discrete SHAPE, not on whether a roster names
    // the states; a roster changes the AFFORDANCE and says nothing about edge
    // versus level. They hold a level.
    'synesthesia:a_mode',
    'synesthesia:b_mode',
    'synesthesia:a_bipolar',
    'synesthesia:b_bipolar',
    // BLOOD, 2026-08-31 — `fillMode`, LETTERBOX (0) vs FILL (1).
    //
    // VERIFIED AT THE READ SITE, per this roster's standard, and the read is as
    // plain as they come: `surface.draw` evaluates
    // `aspectFitScale(bloodAspect, ctx.res.width / ctx.res.height,
    // params.fillMode >= 0.5 ? 'fill' : 'letterbox')` fresh on EVERY frame. It
    // is a bare level threshold. There IS an edge detector in this module —
    // `detectEdge` in `setParam` — but it is reached only by the `cv_`-prefixed
    // params, and `fillMode` is neither prefixed nor targeted by any of the
    // thirteen gate jacks, so nothing can pulse it.
    //
    // LATCHING, not momentary: it is a framing choice a player makes once for
    // the display they are sending BLOOD to and leaves alone. A momentary render
    // would snap the picture back to letterbox the instant they let go, so FILL
    // could never actually be used — and it would also write a value into the
    // Y.Doc on every press/release pair, which is the storm this ratchet exists
    // to prevent.
    //
    // ⚠ NO `options` ROSTER, AND THE ABSENCE IS DELIBERATE RATHER THAN AN
    // OVERSIGHT. Naming the two states would be a `params` edit on a def inside
    // the WebGL attest basis — a real-GPU re-attest plus a contract re-pin for
    // two captions — while `discrete 0..1` already derives a TOGGLE for free
    // through `paramCellKind`. The roster changes the affordance, never the
    // edge-versus-level question this list answers.
    //
    // ⚠ Its `curve` needed NO correction: the def has declared `discrete` since
    // the module shipped. The quiet case, like `acidwarp:freeze` above.
    'blood:fillMode',
    // MAPPY `showGrid`, 2026-09-01. The GRID OVERRIDE: when on, every LIVE
    // surface draws its numbered calibration grid in place of its video.
    //
    // LATCHING, classified AT THE READ SITE. The factory's `gridOn()` is a bare
    // `params.showGrid >= 0.5` sampled inside `surface.draw` every frame; there
    // is no edge detector anywhere in this module (it declares no CV inputs at
    // all — "no camera input and no CV here, by design"). It is the state a
    // player leaves ON for the whole alignment session — force the grid up,
    // walk to the projector, drag corners until the grid lands on the physical
    // face, then turn it off — so a momentary render would show the grid only
    // while the mouse button was down, which is the one way it could not be
    // used, and would write a value into the Y.Doc on every press/release pair.
    //
    // ⚠ Its `curve` DID need the correction, which is the difference from
    // `blood:fillMode` above: this param was declared `linear`, so it was
    // invisible to the very leg that would have demanded this entry —
    // `switchLikeParams` only reaches params that are ALREADY `0..1 discrete`.
    // A mis-declared switch is not merely rendered wrong, it is UNCLASSIFIED
    // and no gate says so; that is why the linear->discrete move is in the same
    // diff as the promotion rather than deferred to dodge a GPU re-attest.
    'mappy:showGrid',
    // NIBBLES `auto`, 2026-09-02. SELF-PLAY: the built-in greedy bot drives the
    // snake and auto-restarts it on death, and the arrow keys are refused while
    // it is on.
    //
    // LATCHING, classified AT THE READ SITE — two of them, both bare levels.
    // `applyAutoDirection` opens with `if (params.auto < 0.5) return;` on every
    // game tick, and `advanceGame`'s restart branch is
    // `if (!state.alive && params.auto >= 0.5)`. There is no edge detector on
    // this param anywhere in the module, and there could not be one from a
    // cable either: nibbles declares `inputs: []`. It is the setting you flip
    // once at spawn and leave for the module's whole life — the entire point is
    // that the bot keeps playing — so a momentary render would self-play only
    // while the mouse button was held, which is the one way it could not be
    // used, and would write to the Y.Doc on every press/release pair.
    //
    // ⚠ ITS `curve` NEEDED NO CORRECTION — `discrete 0..1` since the module
    // shipped — so `paramCellKind` derives a `<Toggle>` for it and the face
    // DECLARES nothing. That is deliberate and was checked rather than assumed:
    // the `moog962` trap (a `2..3 discrete` param drawn as a KNOB with two
    // reachable positions across a whole dial, which failed faces-parity twice)
    // is one param shape away, and `looksLikeToggle` is what keeps this on the
    // other side of it.
    //
    // ⚠ AND IT IS NOT `face.momentary`, which at the ParamDef looks identical
    // and is opposite in behaviour: AUTO must persist across a reload.
    // `setParam` additionally clears `lastAutoDir` on the transition so a
    // freshly-enabled AUTO re-decides on the very next tick rather than
    // stalling — a detail that only makes sense for a mode that STAYS on.
    'nibbles:auto',
    // DOOM `fillMode`, 2026-09-02. LETTERBOX (0) vs FILL (1) — whether the fixed
    // 8:5 native viewport is fitted inside the engine's 4:3 FBO with bars, or
    // cover-cropped to fill it.
    //
    // LATCHING, classified AT THE READ SITE rather than from the name. The
    // factory reads it once per DRAW as a plain level and feeds it straight to
    // the fit math — `aspectFitScale(doomAspect, ctx.res.width / ctx.res.height,
    // params.fillMode >= 0.5 ? 'fill' : 'letterbox')` — so the value IS the state
    // of the output for as long as it is set. There is no edge detector on this
    // param anywhere in `video/modules/doom.ts` (the 38 `cv_*` gate targets have
    // one; this does not), and a momentary reading would mean the picture
    // cover-cropped only while a mouse button was held, which is the one way an
    // output-format switch cannot be used.
    //
    // ⚠ ITS `curve` NEEDED NO CORRECTION — `discrete 0..1` since the module
    // shipped — so `paramCellKind` derives a `<Toggle>` and the face declares
    // nothing. Checked rather than assumed, because the `moog962` trap (a
    // `2..3 discrete` param drawn as a KNOB with two reachable positions across a
    // whole dial) is one param shape away.
    //
    // ⚠ AND IT IS NOT `face.momentary`, which at the ParamDef looks identical and
    // is opposite in behaviour: the legacy card has always drawn this as a
    // persistent `NativeFillToggle`, and the setting must survive a reload.
    'doom:fillMode',

    // CLIPPLAYER `restrictRange`, 2026-09-02. The piano roll's pitch WINDOW:
    // OFF (the default) draws the whole editable range at once, ON draws a
    // three-octave window from the FLOOR octave's C upward.
    //
    // LATCHING, classified AT THE READ SITE, and this one has TWO read sites
    // that agree. `ClipplayerCard.svelte` derives it as
    // `(node?.params.restrictRange ?? 0) >= 0.5` and feeds a `$derived` that
    // picks `restrictedRowWindow` over `editableRowRange`; the face's
    // `ClipplayerNotePanel.svelte` runs the identical level test for the same
    // choice. Nothing else in the module reads it. There is no edge detector on
    // this path — the module's ONLY `createEdgeCounter` consumers are its two
    // trigger INPUTS (`stop_all`, `reset`), neither of which touches a param.
    //
    // ⚠ AND IT IS THE ONE PARAM OF THE SEVEN THAT `looksLikeSwitch` REACHES,
    // which is worth stating because the entry otherwise reads like a sample of
    // a class: `quantize` and `snh` are the same 0..1 discrete shape but DEFAULT
    // TO 1, and `switchLikeParams` only reaches a switch that rests at 0. This
    // is the whole class, not one of it.
    //
    // It is DISPLAY-ONLY (the def says so twice: it never touches playback,
    // pitch, or the emitted CV), and it is the state a player leaves ON while
    // working in a narrow register. A momentary render would snap the editor
    // back to the full range the instant they released — the one way the
    // control could not be used — and would write to the Y.Doc on every
    // press/release pair.
    'clipplayer:restrictRange',
    // EDGEFADER `melt`, 2026-10-01. The 0/1 MELT switch resting at 0 —
    // LATCHING, classified AT THE READ SITE: `edgefaderMeltActive` reads
    // `params.melt >= 0.5 || params.meltGate >= 0.5` fresh on EVERY frame in
    // `draw()`, a bare level test with no edge detector anywhere in the
    // module. ⚠ AND THE MOMENTARY BEHAVIOUR ALREADY EXISTS SEPARATELY, which is
    // what makes the latching reading certain: the `melt_gate` jack writes the
    // synthetic `meltGate` LEVEL per frame and is OR'd with the toggle (the
    // FRAMETABLE FREEZE-pattern), so "melt while I hold it" is the cable's
    // job and the button's whole point is to latch where the gate does not.
    'edgefader:melt',
  ]);

  it('no ACKNOWLEDGED_LATCHING param is DOCUMENTED as momentary (the cross-check)', () => {
    // THE GUARD ON THE GUARD. `ACKNOWLEDGED_LATCHING` is a hand-written escape
    // hatch from the classification ratchet, and a WRONG entry is invisible:
    // the gate goes green while the shell paints a press-pad as a latching
    // rotary — the stuck-value-in-the-Y.Doc bug the field exists to prevent
    // (tidyVco `hold` sat here for two batches saying "sample-and-hold ENGAGE"
    // while its own authored doc said "released = note-off (no latch)").
    //
    // So: the def's AUTHORED prose is cross-examined against the
    // acknowledgement. Momentary vocabulary in `docs.controls[<id>]` and a
    // latching acknowledgement cannot both be true — one of them is a bug, and
    // this test refuses to let the author pick silently.
    const MOMENTARY_VOCAB: readonly RegExp[] = [
      /\bmomentar/i,          // "momentary", "momentarily"
      /\bno[- ]latch/i,       // "no latch", "no-latch"
      /\bpress(?:ed|es|ing)?\b/i, // "press"/"pressed" — NOT "compress"/"expression"
    ];
    const contradictions: string[] = [];
    for (const def of allDefs()) {
      const docs = def.docs;
      for (const p of def.params ?? []) {
        if (!ACKNOWLEDGED_LATCHING.has(`${def.type}:${p.id}`)) continue;
        const prose = docs?.controls?.[p.id];
        if (!prose) continue;
        const hit = MOMENTARY_VOCAB.find((re) => re.test(prose));
        if (hit) {
          contradictions.push(
            `${def.type}: param '${p.id}' is in ACKNOWLEDGED_LATCHING, but its authored doc ` +
              `reads as MOMENTARY (matched ${hit}). A press-pad belongs on face.momentary — ` +
              `acknowledging it as latching makes the shell paint a LATCHING ROTARY that ` +
              `persists a stuck value into the Y.Doc. Fix the classification, or fix the doc.`,
          );
        }
      }
    }
    expect(
      contradictions.join('\n'),
      'a latching ACKNOWLEDGEMENT contradicts the module’s own authored documentation',
    ).toBe('');
  });

  it('every declared momentary id is a real param with the press-pad shape', () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      const declared = def.face?.momentary ?? [];
      const byId = new Map((def.params ?? []).map((p) => [p.id, p]));
      const seen = new Set<string>();
      for (const pid of declared) {
        if (seen.has(pid)) problems.push(`${def.type}: face.momentary lists '${pid}' twice`);
        seen.add(pid);
        const p = byId.get(pid);
        if (!p) {
          problems.push(`${def.type}: face.momentary '${pid}' is not a declared param`);
          continue;
        }
        if (!looksLikeSwitch(p)) {
          problems.push(
            `${def.type}: face.momentary '${pid}' is ${p.min}..${p.max} ${p.curve} ` +
              `default=${p.defaultValue} — a press-pad must be 0..1 discrete resting at 0`,
          );
        }
        if (!(def.face?.order ?? []).includes(pid)) {
          problems.push(`${def.type}: face.momentary '${pid}' is not ranked in face.order`);
        }
      }
    }
    expect(problems.join('\n'), 'face.momentary drifted from the params — fix the ids').toBe('');
  });

  // ── face.bareCells + ModuleFacePage.clusterFlow (#1796) ─────────────────
  //
  // Two declarations added for the owner's 2026-08-17 faceplate review, and
  // both are the kind that is INVISIBLE when wrong: a `bareCells` id that names
  // nothing simply captions nothing extra, and a `clusterFlow` on a band with
  // no clusters lays out exactly as it did. A declaration nobody validates is a
  // silent no-op that reads like a shipped decision, which is the same trap
  // `face.momentary` and `face.paramCells` are gated for above.

  it('every face.bareCells id is a real param, ranked, and listed once', () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      const declared = def.face?.bareCells ?? [];
      const byId = new Map((def.params ?? []).map((p) => [p.id, p]));
      const ranked = new Set(def.face?.order ?? []);
      const seen = new Set<string>();
      for (const pid of declared) {
        if (seen.has(pid)) problems.push(`${def.type}: face.bareCells lists '${pid}' twice`);
        seen.add(pid);
        if (!byId.has(pid)) {
          problems.push(
            `${def.type}: face.bareCells '${pid}' is not a declared param — a rename left a ` +
              `dead entry, and the cell it was meant to strip is captioned again`,
          );
          continue;
        }
        if (!ranked.has(pid)) {
          problems.push(
            `${def.type}: face.bareCells '${pid}' is not ranked in face.order, so it never ` +
              `reaches a curated face and the declaration is a no-op`,
          );
        }
      }
    }
    expect(problems.join('\n'), 'face.bareCells drifted from the params — fix the ids').toBe('');
  });

  it('every face.signalLamps id is a ranked fader cell, listed once', () => {
    const problems: string[] = [];
    let declaring = 0;
    for (const def of allDefs()) {
      const lamps = def.face?.signalLamps ?? [];
      if (lamps.length) declaring++;
      const ranked = new Set(def.face?.order ?? []);
      if (new Set(lamps).size !== lamps.length) problems.push(`${def.type}: an id is listed twice`);
      for (const pid of lamps) {
        // The shell paints the lamp in the fader cell only, so an id of any
        // other kind would be a lamp nobody sees.
        if (def.face?.paramCells?.[pid] !== 'fader') problems.push(`${def.type}: '${pid}' is not a fader cell`);
        if (!ranked.has(pid)) problems.push(`${def.type}: '${pid}' is not ranked in face.order`);
      }
    }
    expect(declaring, 'no face declares a lamp, so this checked nothing').toBeGreaterThan(0);
    expect(problems.join('\n')).toBe('');
  });

  it('face.bareCells never silences a param whose readout is its only STATE NAME', () => {
    // ⚠ THE ONE CASE WHERE THE DECLARATION IS ACTIVELY HARMFUL, and it is not
    // hypothetical — it is one `bareCells` entry away on any face that keeps a
    // roster. `hideCaption` suppresses the caption AND the painted readout, so
    // declaring it on an `options`/`landmarks` param would hide the only thing
    // saying WHICH of fourteen engines is loaded. The rule the owner gave is
    // about REDUNDANCY ("the low/mid/high labels above the knob rows convey
    // that fine"); a state name is the opposite of redundant.
    //
    // `paintsReadout` is the SAME predicate KnobConic renders through and
    // `curated-face` reserves cell height from, so this cannot drift from what
    // actually paints.
    const problems: string[] = [];
    for (const def of allDefs()) {
      const declared = new Set(def.face?.bareCells ?? []);
      for (const p of def.params ?? []) {
        if (!declared.has(p.id)) continue;
        if (!paintsReadout(p)) continue;
        problems.push(
          `${def.type}: face.bareCells '${p.id}' declares options/landmarks, so its readout is ` +
            `a STATE NAME — hiding it leaves a dial nobody can read. Remove the bareCells entry, ` +
            `or remove the roster if the name really is redundant.`,
        );
      }
    }
    expect(problems.join('\n'), 'a bareCells entry would hide a state name').toBe('');
  });

  it("a band declaring clusterFlow:'row' actually HAS clusters to flow", () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      for (const page of def.face?.pages ?? []) {
        if (page.clusterFlow !== 'row') continue;
        if ((page.clusters?.length ?? 0) < 2) {
          problems.push(
            `${def.type}: face.pages['${page.id}'] declares clusterFlow:'row' with ` +
              `${page.clusters?.length ?? 0} cluster(s). Side-by-side needs two peers; with ` +
              `fewer the declaration changes nothing and reads like a shipped layout decision.`,
          );
        }
      }
    }
    expect(problems.join('\n'), "clusterFlow:'row' on a band with nothing to flow").toBe('');
  });

  it('NEGATIVE CONTROL: both clauses fire on a synthetic def', () => {
    // Neither check above has ever been seen to fail on the live registry (one
    // face declares `bareCells`, one band declares `clusterFlow`), so without
    // this they are assertions nobody has watched work.
    const bad = {
      type: 'synthetic',
      params: [
        { id: 'a', label: 'A', defaultValue: 0, min: 0, max: 1, curve: 'linear' as const },
        {
          id: 'mode',
          label: 'Mode',
          defaultValue: 0,
          min: 0,
          max: 2,
          curve: 'discrete' as const,
          options: [
            { value: 0, label: 'LP' },
            { value: 1, label: 'HP' },
          ],
        },
      ],
      face: {
        order: ['a', 'mode'],
        bareCells: ['a', 'a', 'ghost', 'mode'],
        pages: [{ id: 'p', label: 'p', controls: ['a'], clusterFlow: 'row' as const }],
      },
    };
    const byId = new Map(bad.params.map((p) => [p.id, p]));
    const ranked = new Set(bad.face.order);
    const seen = new Set<string>();
    const dupes: string[] = [];
    const unknown: string[] = [];
    for (const pid of bad.face.bareCells) {
      if (seen.has(pid)) dupes.push(pid);
      seen.add(pid);
      if (!byId.has(pid)) unknown.push(pid);
    }
    expect(dupes, 'the duplicate clause must catch a repeated id').toEqual(['a']);
    expect(unknown, 'the orphan clause must catch an id no param answers to').toEqual(['ghost']);
    expect(ranked.has('ghost'), 'and the ranked clause is a second, independent leg').toBe(false);
    expect(
      paintsReadout(byId.get('mode')!),
      'the state-name clause must see that a bare roster paints',
    ).toBe(true);
    const rowPage = bad.face.pages[0]!;
    expect(
      (rowPage as { clusters?: unknown[] }).clusters?.length ?? 0,
      "the clusterFlow clause must see a 'row' band with nothing to flow",
    ).toBeLessThan(2);
  });

  it('STRICT_FACES: every switch-shaped param is classified momentary OR acknowledged latching', () => {
    const unclassified: string[] = [];
    for (const def of allDefs()) {
      if (!STRICT_FACES.has(def.type)) continue;
      const declared = new Set(def.face?.momentary ?? []);
      for (const p of def.params ?? []) {
        if (!looksLikeSwitch(p)) continue;
        if (declared.has(p.id)) continue;
        if (ACKNOWLEDGED_LATCHING.has(`${def.type}:${p.id}`)) continue;
        unclassified.push(
          `${def.type}: param '${p.id}' has the 0/1 press-pad SHAPE but nobody said which it is. ` +
            `If it fires on a rising edge (a strike/trigger pad) add it to face.momentary; ` +
            `if it latches, add '${def.type}:${p.id}' to ACKNOWLEDGED_LATCHING here.`,
        );
      }
    }
    expect(
      unclassified.join('\n'),
      'unclassified switch-shaped param(s) — a momentary pad would render as a latching rotary',
    ).toBe('');
  });
});

// ── face.channelAccent — the per-channel LANE colour (#1825) ────────────────
//
// The declaration says "these param ids belong to channel N", and the shell
// paints them in rack lane N's colour through the `--ka` accent chain. Nothing
// at runtime can tell a WRONG id from a right one — a stale id simply paints
// nothing and a duplicated id silently picks whichever channel came last — so
// the shape is linted here, roster-wide and deny-by-default.
// ── BAND FOCUS (face.bandFocus) ─────────────────────────────────────────────
//
// The declaration buys the right to HIDE controls, so it pays for it here.
// ⚠ `visibleBandIds` FAILS OPEN — a value nobody claimed shows every band —
// which is the correct runtime behaviour (it can never lose a control) and
// exactly why a gap is invisible on screen. Totality is therefore the whole
// safety argument, and it has to be asserted rather than reviewed.
describe('module-face lint — BAND FOCUS (face.bandFocus)', () => {
  const adopters = () =>
    allDefs().filter((d) => (d.face as { bandFocus?: FaceBandFocus } | undefined)?.bandFocus);

  it('every declaration is TOTAL over its param, and names real pages', () => {
    const problems: string[] = [];
    for (const def of adopters()) {
      const focus = (def.face as { bandFocus?: FaceBandFocus }).bandFocus!;
      const p = (def.params ?? []).find((q) => q.id === focus.param);
      if (!p) {
        problems.push(`${def.type}: face.bandFocus.param '${focus.param}' is not a declared param`);
        continue;
      }
      // The values the param can actually hold: its roster if it declares one,
      // else every integer step of its range.
      const legal = p.options?.length
        ? p.options.map((o) => o.value)
        : Array.from({ length: Math.round(p.max - p.min) + 1 }, (_, i) => Math.round(p.min) + i);
      const pageIds = (def.face?.pages ?? []).map((pg) => pg.id);

      if (bandFocusIsInert(focus)) {
        problems.push(`${def.type}: declares bandFocus but hides nothing (no bands)`);
      }
      if (!focus.showAllOn.length) {
        problems.push(
          `${def.type}: showAllOn is EMPTY — there is no state in which a player can reach every control`,
        );
      }
      if (focus.why.trim().split(/\s+/).length < 8) {
        problems.push(`${def.type}: bandFocus.why is a placeholder — say why hiding the others is right HERE`);
      }

      const t = bandFocusIsTotal(focus, legal, pageIds);
      if (t.unclaimed.length) {
        problems.push(
          `${def.type}: ${focus.param} values [${t.unclaimed.join(', ')}] are claimed by NO band and ` +
            `no showAllOn entry. visibleBandIds fails OPEN, so they would silently show every band — ` +
            `the feature would just stop applying, and nothing on screen would say so.`,
        );
      }
      if (t.duplicated.length) {
        problems.push(`${def.type}: values [${t.duplicated.join(', ')}] are claimed twice`);
      }
      if (t.unknownBands.length) {
        problems.push(
          `${def.type}: bandFocus.bands names [${t.unknownBands.join(', ')}], which are not declared page ids — ` +
            `a band id that matches no page focuses nothing`,
        );
      }
      if (t.outOfRange.length) {
        problems.push(`${def.type}: values [${t.outOfRange.join(', ')}] are outside ${focus.param}'s legal set`);
      }
    }
    expect(problems.join('\n')).toBe('');
  });

  it('NEGATIVE CONTROL — the totality clause fires on a def built to violate it', () => {
    // ⚠ Without this the sweep above is green whenever NOBODY adopts, and green
    // in exactly the same way if `bandFocusIsTotal` regressed to returning
    // nothing. Both are closed here.
    const focus: FaceBandFocus = {
      param: 'sel',
      why: 'a synthetic declaration used only to prove this clause can fail',
      showAllOn: [0],
      bands: { a: [1], b: [2] },
    };
    // 0..3 legal, but 3 is claimed by nobody.
    const t = bandFocusIsTotal(focus, [0, 1, 2, 3], ['a', 'b']);
    expect(t.unclaimed).toEqual([3]);
    expect(bandFocusIsTotal(focus, [0, 1, 2], ['a']).unknownBands).toEqual(['b']);
    // …and the real adopters are non-zero, or the sweep above probed nothing.
    expect(adopters().length, 'no def declares bandFocus — the sweep is vacuous').toBeGreaterThan(0);
  });
});

describe('module-face lint — CHANNEL ACCENT (face.channelAccent)', () => {
  it('every declared id is a real, RANKED param, claimed by exactly one channel', () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      const decl = def.face?.channelAccent;
      if (!decl) continue;
      const byId = new Set((def.params ?? []).map((p) => p.id));
      const ranked = new Set(def.face?.order ?? []);
      const seen = new Map<string, number>();
      decl.forEach((ids, ch) => {
        if (ids.length === 0) {
          problems.push(
            `${def.type}: face.channelAccent channel ${ch} is EMPTY — a column with a colour ` +
              `and no controls is a dead lane`,
          );
        }
        for (const pid of ids) {
          if (seen.has(pid)) {
            problems.push(
              `${def.type}: face.channelAccent claims '${pid}' for channel ${seen.get(pid)} AND ` +
                `${ch} — a cell has one colour`,
            );
          }
          seen.set(pid, ch);
          if (!byId.has(pid)) {
            problems.push(`${def.type}: face.channelAccent '${pid}' is not a declared param`);
            continue;
          }
          if (!ranked.has(pid)) {
            problems.push(`${def.type}: face.channelAccent '${pid}' is not ranked in face.order`);
          }
        }
      });
    }
    expect(problems.join('\n'), 'face.channelAccent drifted from the params').toBe('');
  });

  it('the declaring ROSTER is exactly this — owner scoped it to ONE module', () => {
    // Owner, 2026-08-17: *"for mixmstrs ONLY"*. A second adopter is a deliberate
    // edit here (and a VRT dispatch for its face), never a quiet spread. Named
    // membership, not a count.
    const declaring = allDefs()
      .filter((d) => d.face?.channelAccent)
      .map((d) => d.type)
      .sort();
    expect(declaring).toEqual(['mixmstrs']);
  });

  it('NEGATIVE CONTROL: the roster clause can see a face that does NOT declare it', () => {
    // A vacuous version of the clause above (e.g. reading the wrong field) would
    // return `[]` and still pass a `toEqual([...])` written to match it. This
    // asserts the other side: most faces have no declaration at all.
    const faced = allDefs().filter((d) => d.face);
    const undeclared = faced.filter((d) => !d.face?.channelAccent);
    expect(faced.length, 'the roster must contain faced defs').toBeGreaterThan(0);
    expect(undeclared.length, 'and most of them must not declare it').toBeGreaterThan(0);
  });
});

describe('module-face lint — DECLARED param cells (face.paramCells) + PANEL tier', () => {
  // PF-15 / PF-14. `face.paramCells` is the ONE render primitive a module has
  // to declare — `'toggle'` is derived from the 0/1 switch shape and
  // `'segmented'`/`'selector'` from a declared `options` roster, but "these
  // states are PICTURES, chart them" is knowledge only the module has. A
  // declaration nobody validates is a silent no-op, so every clause below is a
  // pure predicate driven BOTH over the live registry and over synthetic defs
  // (the negative controls at the end), because a lint rule that has never been
  // seen to fail is not a gate.

  interface CellFaceDef extends FaceDefLike {
    type: string;
    params?: readonly ParamDef[];
    face?: ModuleFace;
  }

  /**
   * Every problem with one def's `face.paramCells`. FOUR clauses:
   *   (a) the key names a DECLARED param — a typo'd/renamed key would silently
   *       paint the old primitive with nobody noticing;
   *   (b) the key is RANKED in `face.order` — an unranked param never reaches
   *       `curatedFace`, so declaring its primitive is a no-op that reads like
   *       a shipped decision (the same trap `face.momentary` already gates);
   *   (c) the param is NOT also on `face.momentary` — a press-pad is not a
   *       state, and the two declarations paint incompatible primitives (a
   *       Button that returns to rest vs. a picker that commits a value), so
   *       one of them is a bug and the author must say which;
   *   (d) the param carries the RANGE ITS OWN PRIMITIVE NEEDS. This clause is
   *       PER KIND, and splitting it was the point of the audit that added
   *       `'color'`:
   *         'grid'  — DISCRETE with 2..GRID_MAX_CELLS steps. The grid derives
   *                   one cell per integer, so `'grid'` on a 20..20000 Hz
   *                   cutoff is a twenty-thousand-cell popover.
   *         'color' — DISCRETE and EXACTLY the packed-RGB space (0..0xffffff).
   *                   A colour picker on a `0..2` mode param can only ever
   *                   write near-black values, and every def-reading gate
   *                   stays green while it does.
   *
   *       ⚠ ONE SHARED CLAUSE WOULD HAVE BEEN WORSE THAN NONE. A `'color'`
   *       param has 16 777 216 steps, so the grid clause would have REJECTED
   *       every legitimate colour cell — and the obvious repair ("skip the
   *       step check for kinds that are not grid") leaves `'color'` with NO
   *       range check at all, which is the shape this whole file exists to
   *       refuse. Deny by default, per kind: an unrecognised kind falls to the
   *       `default` arm and FAILS, so adding a third primitive without
   *       teaching this predicate cannot ship silently.
   * Pure.
   */
  function paramCellProblems(def: CellFaceDef): string[] {
    const problems: string[] = [];
    const decl = def.face?.paramCells;
    if (!decl) return problems;
    const byId = new Map((def.params ?? []).map((p) => [p.id, p]));
    const ranked = new Set(def.face?.order ?? []);
    const momentary = new Set(def.face?.momentary ?? []);

    for (const [key, kind] of Object.entries(decl)) {
      const p = byId.get(key);
      if (!p) {
        problems.push(
          `${def.type}: face.paramCells['${key}'] is not a declared param — a renamed/typo'd ` +
            `key silently keeps the DEFAULT primitive, which looks like a shipped decision`,
        );
        continue;
      }
      if (!ranked.has(key)) {
        problems.push(
          `${def.type}: face.paramCells['${key}'] is not ranked in face.order, so the cell is ` +
            `never selected and the declaration does NOTHING`,
        );
      }
      if (momentary.has(key)) {
        problems.push(
          `${def.type}: param '${key}' is BOTH face.momentary and face.paramCells['${kind}'] — ` +
            `a press-pad is not a state. Pick one: a momentary <Button> that returns to rest, ` +
            `or a picker that commits a value.`,
        );
      }
      const shape = `${p.min}..${p.max} ${p.curve}`;
      switch (kind) {
        case 'grid': {
          const steps = Math.floor(p.max) - Math.ceil(p.min) + 1;
          if (p.curve !== 'discrete' || steps < 2 || steps > GRID_MAX_CELLS) {
            problems.push(
              `${def.type}: face.paramCells['${key}'] = 'grid' but the param is ${shape} ` +
                `(${steps} step(s)) — a grid needs a DISCRETE param with 2..${GRID_MAX_CELLS} ` +
                `steps, or it paints one cell per integer across the whole range`,
            );
          }
          break;
        }
        // ⚠ THIS ARM WAS SHARED WITH `neon-fader` UNTIL #1794, on the reasoning
        // that the two were the same GESTURE in different visual languages and
        // writing the clause twice is how they would eventually disagree about
        // what a throw is. The kinds have since COLLAPSED — there is one fader
        // in the app — so the sharing is no longer needed to keep them honest.
        // The DENY arm below still refuses any kind that arrives without one.
        case 'fader': {
          // A THROW is a CONTINUOUS scale. The one shape it must not back is a
          // discrete roster: those are `segmented`/`selector`/`grid` territory,
          // and a fader over 3 named states is a slider you cannot read. The
          // range itself is deliberately unconstrained — a level is a level
          // whether it is 0..1, 0..2 or −60..+6 dB.
          if (p.curve === 'discrete') {
            problems.push(
              `${def.type}: face.paramCells['${key}'] = '${kind}' but the param is ${shape} — a ` +
                `throw needs a CONTINUOUS param. A discrete roster belongs on a segmented row, ` +
                `a selector or a grid, all of which NAME their states; a fader would show them ` +
                `as unlabelled detents on a scale.`,
            );
          }
          if (p.options?.length) {
            problems.push(
              `${def.type}: face.paramCells['${key}'] = '${kind}' but the param declares an ` +
                `\`options\` roster — the roster names its states and a fader cannot show names. ` +
                `Drop one of the two declarations.`,
            );
          }
          break;
        }
        case 'hue': {
          // ⚠ THE MIRROR OF THE `color` CLAUSE, AND DELIBERATELY NOT SHARED
          // WITH IT. A hue is CONTINUOUS over exactly one turn (0..1); a packed
          // RGB is DISCRETE over 0..0xffffff. Each clause rejects the other's
          // shape, so a `paramCells` typo between two colour-ish kinds is RED
          // rather than a picker that writes values outside anything the module
          // can render.
          const isHue = p.curve !== 'discrete' && p.min === 0 && p.max === 1;
          if (!isHue) {
            problems.push(
              `${def.type}: face.paramCells['${key}'] = 'hue' but the param is ${shape} — a hue ` +
                `wheel needs a CONTINUOUS param spanning EXACTLY one turn (0..1). The wheel maps ` +
                `the full ring onto the declared span, so any other range makes one revolution ` +
                `write values the module never asked for, and no def-reading gate can see that.`,
            );
          }
          break;
        }
        case 'color': {
          if (!isPackedRgbParam(p)) {
            problems.push(
              `${def.type}: face.paramCells['${key}'] = 'color' but the param is ${shape} — a ` +
                `colour cell needs a DISCRETE param spanning EXACTLY the packed-RGB space ` +
                `(${PACKED_RGB_MIN}..${PACKED_RGB_MAX}, i.e. 0xRRGGBB). A picker over any other ` +
                `range writes values that are not colours, and no def-reading gate can see that.`,
            );
          }
          break;
        }
        default:
          // DENY BY DEFAULT. A primitive added to the union without a clause
          // here would otherwise inherit "no range requirement" — which is
          // exactly how a declaration stops being validated.
          problems.push(
            `${def.type}: face.paramCells['${key}'] = '${kind}' has NO range clause in ` +
              `module-face-lint. Every declared primitive states what shape it can back; ` +
              `add the clause with the primitive.`,
          );
      }
    }
    return problems;
  }

  /**
   * `face.xyPads` drift — the checks a 2-D pad needs and no other cell does.
   *
   * The TYPE already guarantees the thing a `Record` could not: both axis ids
   * are required, so a pad naming one axis does not compile. What it cannot
   * guarantee is that the two ids MEAN anything, and every clause here is a way
   * for a well-typed pad to be a no-op or a lie:
   *
   *   - an axis naming no param → the pad renders nothing and the OTHER axis
   *     silently falls back to a knob, which is the exact downgrade the kind
   *     exists to end, now wearing a declaration;
   *   - an axis not RANKED → face completeness would already flag the missing
   *     control, but the message would blame the wrong thing;
   *   - x === y → one param on both axes: a diagonal-only pad, which looks
   *     operable and is a bug;
   *   - a param claimed by TWO pads, or by a pad AND `paramCells` → two cells
   *     racing for one param, and `declaredParamCells` would resolve it by
   *     insertion order, i.e. arbitrarily;
   *   - a MOMENTARY axis → a press-pad is not a coordinate;
   *   - a DISCRETE axis → a pad over steps is a stepper wearing a joystick.
   *     This is the mirror of the `grid`/`color` clauses (discrete-only) and
   *     matches `fader`'s (discrete-never) for the same reason: a continuous
   *     gesture needs a continuous scale under it.
   */
  function xyPadProblems(def: CellFaceDef): string[] {
    const pads = def.face?.xyPads ?? [];
    if (!pads.length) return [];
    const problems: string[] = [];
    const byId = new Map((def.params ?? []).map((p) => [p.id, p]));
    const ranked = new Set(def.face?.order ?? []);
    const momentary = new Set(def.face?.momentary ?? []);
    const declared = new Set(Object.keys(def.face?.paramCells ?? {}));
    const claimed = new Set<string>();

    for (const pad of pads) {
      if (pad.x === pad.y) {
        problems.push(
          `${def.type}: face.xyPads pad has x === y ('${pad.x}') — one param on both axes is a ` +
            `pad that can only move diagonally, and it looks perfectly operable`,
        );
      }
      for (const [axis, key] of [['x', pad.x], ['y', pad.y]] as const) {
        const p = byId.get(key);
        if (!p) {
          problems.push(
            `${def.type}: face.xyPads ${axis} = '${key}' is not a declared param — the pad ` +
              `cannot render and its OTHER axis falls back to a knob`,
          );
          continue;
        }
        if (!ranked.has(key)) {
          problems.push(
            `${def.type}: face.xyPads ${axis} = '${key}' is not ranked in face.order. Both axes ` +
              `must be ranked: 'x' positions the cell, and 'y' is what proves the param was not ` +
              `dropped from the face.`,
          );
        }
        if (momentary.has(key)) {
          problems.push(
            `${def.type}: face.xyPads ${axis} = '${key}' is also face.momentary — a press-pad ` +
              `is not a coordinate`,
          );
        }
        if (declared.has(key)) {
          problems.push(
            `${def.type}: '${key}' is claimed by BOTH face.xyPads and face.paramCells — two ` +
              `cells for one param, resolved by map insertion order, i.e. arbitrarily`,
          );
        }
        if (claimed.has(key)) {
          problems.push(
            `${def.type}: '${key}' is an axis of MORE THAN ONE pad — it can only render once`,
          );
        }
        claimed.add(key);
        if (p.curve === 'discrete' || p.options?.length) {
          problems.push(
            `${def.type}: face.xyPads ${axis} = '${key}' is DISCRETE — a pad over steps is a ` +
              `stepper wearing a joystick. A 2-D drag needs a continuous scale under both axes.`,
          );
        }
      }
      // ⚠ `surface: 'body'` WITHOUT A BODY IS A CONTROL DELETION, not a no-op.
      // The dock drops both axes from the band plan on the strength of this
      // declaration; if no `face.extension` resolves a `fullViewBody` there is
      // nothing to paint them, and the dock faceplate of a pad-driven module
      // silently loses its pad. The declaration must therefore name the thing
      // it is handing the pad to. (That the resolved body ACTUALLY emits the
      // pad is a source-level question — `face-xy-body-source.test.ts`; this
      // clause is the cheap structural half that runs in the pure lane.)
      if (pad.surface === 'body' && !def.face?.extension) {
        problems.push(
          `${def.type}: face.xyPads pad '${pad.x}'/'${pad.y}' declares surface:'body' but the ` +
            `face declares no \`extension\` — the dock drops BOTH axes from the band plan on ` +
            `the strength of that declaration, so with no fullViewBody to paint them the pad ` +
            `is simply deleted from the faceplate.`,
        );
      }
    }
    return problems;
  }

  /**
   * Every LANE tier at which a PANEL cell would be SELECTED. A panel carries its
   * own design floor (a 280 px operator map); a 46 px `--kcol-max` knob column
   * cannot hold one, so a panel is DOCK-ONLY.
   *
   * ⚠ Do NOT delegate this to `PLATE_COLS * PLATE_MAX_ROWS = 6` truncating a
   * low-ranked panel out of the lane. That is a COINCIDENCE OF THE CURRENT
   * NUMBERS, not a guarantee: bump the plate cap and a 280 px SVG lands in a
   * 46 px column with no gate saying a word. Pure (`panelKeys` is injected so
   * the negative control can supply its own).
   */
  function panelTierProblems(def: CellFaceDef, panelKeys: ReadonlySet<string>): string[] {
    if (!panelKeys.size) return [];
    const problems: string[] = [];
    for (const tier of ['mini', 'compact', 'full'] as const) {
      const face = curatedFace(def, tier);
      if (!face) continue;
      for (const ctl of face.controls) {
        if (!panelKeys.has(ctl.key)) continue;
        problems.push(
          `${def.type}: panel cell '${ctl.key}' is SELECTED at lane tier '${tier}' — a panel ` +
            `declares its own minWidth and cannot fit a 46px knob column. PROMOTE IT TO ` +
            `face.hero.cell (PF-22: a hero picture is dock-only, so it takes no lane rank and ` +
            `may rank FIRST), or rank it below the lane caps, or drop the panel.`,
        );
      }
    }
    return problems;
  }

  it('every face.paramCells key is a ranked, non-momentary, DISCRETE param', () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      problems.push(...paramCellProblems(def as unknown as CellFaceDef));
    }
    expect(problems.join('\n'), 'face.paramCells drift — a declared primitive that is a no-op or a contradiction').toBe('');
  });

  it('every face.xyPads axis is a ranked, non-momentary, CONTINUOUS param claimed once', () => {
    const problems: string[] = [];
    for (const def of allDefs()) problems.push(...xyPadProblems(def as unknown as CellFaceDef));
    expect(problems.join('\n'), 'face.xyPads drift — a pad that is a no-op or a contradiction').toBe('');
  });

  it('NEGATIVE CONTROL: every xyPads clause fires on a def built to violate exactly it', () => {
    // No shipped def declares a pad yet, so the sweep above is VACUOUSLY green
    // and would stay green if `xyPadProblems` were `return []`. Same argument
    // as the paramCells controls below it, and the same shape.
    const CONT = (id: string): ParamDef => ({
      id,
      label: id,
      min: -1,
      max: 1,
      defaultValue: 0,
      curve: 'linear',
    });
    const base = (over: Partial<CellFaceDef>): CellFaceDef => ({
      type: 'synthetic',
      params: [CONT('px'), CONT('py')],
      face: { order: ['px', 'py'], xyPads: [{ x: 'px', y: 'py' }] },
      ...over,
    });

    // Well-formed → silent. Without this the rest could pass by always firing.
    expect(xyPadProblems(base({}))).toEqual([]);
    // …and inert for a def with no pads at all.
    expect(xyPadProblems({ type: 's', params: [CONT('px')], face: { order: ['px'] } })).toEqual([]);

    const fires = (over: Partial<CellFaceDef>, needle: string) => {
      const out = xyPadProblems(base(over));
      expect(out.join('\n'), `expected a problem mentioning ${needle}`).toContain(needle);
    };
    fires({ face: { order: ['px'], xyPads: [{ x: 'px', y: 'ghost' }] } }, 'not a declared param');
    fires({ face: { order: ['px'], xyPads: [{ x: 'px', y: 'py' }] } }, 'not ranked in face.order');
    fires({ face: { order: ['px', 'py'], xyPads: [{ x: 'px', y: 'px' }] } }, 'x === y');
    fires(
      { face: { order: ['px', 'py'], xyPads: [{ x: 'px', y: 'py' }], momentary: ['py'] } },
      'is not a coordinate',
    );
    fires(
      {
        params: [CONT('px'), { id: 'py', label: 'py', min: 0, max: 3, defaultValue: 0, curve: 'discrete' }],
      },
      'is DISCRETE',
    );
    fires(
      {
        params: [CONT('px'), CONT('py'), CONT('pz'), CONT('pw')],
        face: {
          order: ['px', 'py', 'pz', 'pw'],
          xyPads: [{ x: 'px', y: 'py' }, { x: 'px', y: 'pw' }],
        },
      },
      'MORE THAN ONE pad',
    );
    fires(
      {
        params: [CONT('px'), CONT('py')],
        face: {
          order: ['px', 'py'],
          xyPads: [{ x: 'px', y: 'py' }],
          paramCells: { px: 'fader' },
        },
      },
      'face.paramCells',
    );
  });

  it('no PANEL cell is selected at a LANE tier (panels are dock-only)', () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      if (!def.face) continue;
      problems.push(
        ...panelTierProblems(def as unknown as CellFaceDef, new Set(panelCellKeys(def.type))),
      );
    }
    expect(problems.join('\n'), 'a bespoke panel would render inside a lane knob column').toBe('');
  });

  // ── NEGATIVE CONTROLS ──────────────────────────────────────────────────────
  // Each clause driven against a def built to violate exactly it. Without these
  // the four rules above are green forever — no shipped module declares a
  // paramCell or a panel yet (dx7 adopts both in PRs 4 and 6), so the live
  // sweeps are VACUOUSLY green today and would stay green if the predicates
  // were `return []`.

  const GRID_PARAM: ParamDef = {
    id: 'algorithm',
    label: 'algorithm',
    min: 1,
    max: 32,
    defaultValue: 1,
    curve: 'discrete',
  };

  function synthetic(over: Partial<CellFaceDef> = {}): CellFaceDef {
    return {
      type: 'synthetic',
      params: [GRID_PARAM],
      face: { order: ['algorithm'], paramCells: { algorithm: 'grid' } },
      ...over,
    };
  }

  it('NEGATIVE CONTROL: a well-formed declaration passes every clause', () => {
    expect(paramCellProblems(synthetic())).toEqual([]);
  });

  it('NEGATIVE CONTROL (a): a paramCells key that is not a declared param FAILS', () => {
    const problems = paramCellProblems(synthetic({ params: [] }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('is not a declared param');
  });

  it('NEGATIVE CONTROL (b): a paramCells key missing from face.order FAILS', () => {
    const problems = paramCellProblems(
      synthetic({ face: { order: [], paramCells: { algorithm: 'grid' } } }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('is not ranked in face.order');
  });

  it('NEGATIVE CONTROL (c): a param that is BOTH momentary and a paramCell FAILS', () => {
    const problems = paramCellProblems(
      synthetic({
        face: { order: ['algorithm'], momentary: ['algorithm'], paramCells: { algorithm: 'grid' } },
      }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('a press-pad is not a state');
  });

  // ── clause (d), the COLOUR half ─────────────────────────────────────────
  const COLOR_PARAM: ParamDef = {
    id: 'red_color',
    label: 'R.Col',
    min: PACKED_RGB_MIN,
    max: PACKED_RGB_MAX,
    defaultValue: 0xff3333,
    curve: 'discrete',
  };
  const colorDef = (over: Partial<ParamDef> = {}): CellFaceDef => ({
    type: 'synthetic',
    params: [{ ...COLOR_PARAM, ...over }],
    face: { order: ['red_color'], paramCells: { red_color: 'color' } },
  });

  it('NEGATIVE CONTROL (d-color): a well-formed packed-RGB declaration passes', () => {
    expect(paramCellProblems(colorDef())).toEqual([]);
  });

  it('NEGATIVE CONTROL (d-color): a colour cell on any OTHER range FAILS', () => {
    // The live authoring slip: `'color'` on a 3-state mode param. Every value
    // it can write is near-black, and contract-lock / module-docs-lint /
    // every range assertion stay green because the DEF is fine — it is the
    // declaration that is wrong, which is the whole reason this clause is here.
    const mode = paramCellProblems(colorDef({ max: 2, defaultValue: 0 }));
    expect(mode).toHaveLength(1);
    expect(mode[0]).toContain('spanning EXACTLY the packed-RGB space');

    // Continuous, and the two off-by-one bounds — each on its own, so a
    // predicate that only checked `curve` or only checked `max` would show up.
    expect(paramCellProblems(colorDef({ curve: 'linear' })), 'continuous').toHaveLength(1);
    expect(paramCellProblems(colorDef({ min: 1 })), 'floor off by one').toHaveLength(1);
    expect(paramCellProblems(colorDef({ max: PACKED_RGB_MAX - 1 })), 'ceiling off by one').toHaveLength(1);
  });

  it('NEGATIVE CONTROL (d-cross): the two clauses do NOT accept each other’s shape', () => {
    // ⚠ THE CLAUSE-SPLIT REGRESSION, IN ONE ASSERTION. Before the split there
    // was ONE range clause, written for the grid; a colour param has
    // 16 777 216 steps, so a shared clause would have rejected every valid
    // colour cell — and the lazy repair (skip the check unless kind==='grid')
    // would have left `'color'` with no range check at all. Each kind must
    // reject the other's shape.
    const gridOnColorRange = paramCellProblems({
      type: 'synthetic',
      params: [{ ...COLOR_PARAM, id: 'algorithm' }],
      face: { order: ['algorithm'], paramCells: { algorithm: 'grid' } },
    });
    expect(gridOnColorRange, 'a grid over 16.7M cells').toHaveLength(1);
    expect(gridOnColorRange[0]).toContain(`2..${GRID_MAX_CELLS} steps`);

    const colorOnGridRange = paramCellProblems({
      type: 'synthetic',
      params: [{ ...GRID_PARAM, id: 'red_color' }],
      face: { order: ['red_color'], paramCells: { red_color: 'color' } },
    });
    expect(colorOnGridRange, 'a colour picker over 1..32').toHaveLength(1);
    expect(colorOnGridRange[0]).toContain('packed-RGB space');
  });

  it('NEGATIVE CONTROL (d-deny): an UNKNOWN declared primitive FAILS by default', () => {
    // The clause that makes "add a third primitive and forget the lint" loud.
    // Cast because the union does not admit it — which is the point: the only
    // way here is a future widening of the type, and that widening must bring
    // its clause.
    const problems = paramCellProblems({
      type: 'synthetic',
      params: [GRID_PARAM],
      face: {
        order: ['algorithm'],
        paramCells: { algorithm: 'wheel' as unknown as 'grid' },
      },
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('NO range clause in module-face-lint');
  });

  it('NEGATIVE CONTROL (d): a grid on a CONTINUOUS / unbounded param FAILS', () => {
    const continuous = paramCellProblems(
      synthetic({ params: [{ ...GRID_PARAM, curve: 'linear' }] }),
    );
    expect(continuous).toHaveLength(1);
    expect(continuous[0]).toContain(`2..${GRID_MAX_CELLS} steps`);

    const huge = paramCellProblems(
      synthetic({ params: [{ ...GRID_PARAM, min: 20, max: 20000 }] }),
    );
    expect(huge).toHaveLength(1);
    expect(huge[0]).toContain(`2..${GRID_MAX_CELLS} steps`);

    // …and a one-state "grid" is a label, not a picker.
    const single = paramCellProblems(synthetic({ params: [{ ...GRID_PARAM, min: 1, max: 1 }] }));
    expect(single).toHaveLength(1);
  });

  it('NEGATIVE CONTROL: a PANEL ranked into the lane FAILS at every lane tier it reaches', () => {
    const panelKey = 'synthetic-panel-{n}';
    const panelKeys = new Set([panelKey]);
    const inLane = synthetic({
      face: { order: [panelKey, 'algorithm'], paramCells: { algorithm: 'grid' } },
      controlFamilies: [{ id: 'synthetic-panel', label: 'panel' }],
    });
    const problems = panelTierProblems(inLane, panelKeys);
    // rank 1 → selected at mini (cap 1), compact and full alike.
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain("SELECTED at lane tier 'mini'");

    // Ranked BELOW the lane caps (7+ is dock-only) → clean.
    const dockOnly = synthetic({
      face: {
        order: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', panelKey],
        paramCells: {},
      },
      controlFamilies: [{ id: 'synthetic-panel', label: 'panel' }],
    });
    expect(panelTierProblems(dockOnly, panelKeys)).toEqual([]);

    // PF-22 — the SAME panel at rank ONE, promoted to `face.hero.cell`: also
    // clean, because `laneOrder` never offers a hero picture to a lane tier.
    // This is the escape the rank floor did not have, and it is asserted THROUGH
    // the same predicate so the fix cannot be "the protection stopped running".
    const heroFirst = synthetic({
      face: {
        order: [panelKey, 'algorithm'],
        paramCells: { algorithm: 'grid' },
        hero: { cell: panelKey },
      },
      controlFamilies: [{ id: 'synthetic-panel', label: 'panel' }],
    });
    expect(panelTierProblems(heroFirst, panelKeys)).toEqual([]);

    // …and the exclusion is EXACTLY one key. A SECOND panel at rank 1, not the
    // hero, still fails at every lane tier it reaches — otherwise `laneOrder`
    // would read as "declaring any hero disables the check".
    const twoPanels = 'synthetic-other-{n}';
    const heroPlusStray = synthetic({
      face: {
        order: [twoPanels, panelKey, 'algorithm'],
        paramCells: { algorithm: 'grid' },
        hero: { cell: panelKey },
      },
      controlFamilies: [
        { id: 'synthetic-panel', label: 'panel' },
        { id: 'synthetic-other', label: 'other' },
      ],
    });
    const stray = panelTierProblems(heroPlusStray, new Set([panelKey, twoPanels]));
    expect(stray.length).toBe(3);
    expect(stray.every((p) => p.includes(twoPanels))).toBe(true);

    // And the rule is INERT for a module with no panels at all — proving the
    // live sweep above is not passing by accidentally flagging nothing.
    expect(panelTierProblems(inLane, new Set())).toEqual([]);
  });
});

function tileBodyHeightProblems(def: FaceDef, hasTileBody: boolean): string[] {
  const height = def.face?.tileBodyHeight;
  if (height === undefined) return [];
  const problems: string[] = [];
  if (!Number.isFinite(height) || height < 0 || height > LANE_BODY_H) {
    problems.push(`${def.type}: face.tileBodyHeight must be finite and within 0..${LANE_BODY_H}px`);
  }
  if (!def.face?.extension || !hasTileBody) {
    problems.push(`${def.type}: face.tileBodyHeight requires an extension exporting tileBody`);
  }
  if (height > 0 && laneGlyphFor(def) !== 'none') {
    problems.push(`${def.type}: positive tileBodyHeight requires a glyph-free lane until combined glyph/editor fit is measured`);
  }
  return problems;
}

describe('module-face lint — tile body height reservation', () => {
  it('every reservation names a finite height and a real tileBody extension', async () => {
    const reserving = allDefs().filter((def) => def.face?.tileBodyHeight !== undefined);
    expect(reserving.length, 'the live adopter must exercise this check').toBeGreaterThan(0);
    const problems: string[] = [];
    for (const def of reserving) {
      const ext = def.face?.extension ? await loadShellExtension(def.face.extension) : null;
      problems.push(...tileBodyHeightProblems(def, typeof ext?.tileBody === 'function'));
    }
    expect(problems).toEqual([]);
  });

  it('rejects missing bodies and invalid heights while leaving omitted reservations alone', () => {
    const fixture: FaceDef = {
      type: 'reserved-editor-fixture',
      face: { order: [], extension: 'editor', tileBodyHeight: 52 },
    };
    expect(tileBodyHeightProblems(fixture, true)).toEqual([]);
    expect(tileBodyHeightProblems(fixture, false)).toHaveLength(1);
    expect(tileBodyHeightProblems({ ...fixture, face: { ...fixture.face!, extension: undefined } }, true))
      .toHaveLength(1);
    for (const tileBodyHeight of [-1, Infinity, -Infinity, NaN, LANE_BODY_H + 1]) {
      expect(tileBodyHeightProblems({ ...fixture, face: { ...fixture.face!, tileBodyHeight } }, true))
        .toHaveLength(1);
    }
    expect(tileBodyHeightProblems({ ...fixture, face: { order: [], tileBodyHeight: 0 } }, false))
      .toHaveLength(1);
    expect(tileBodyHeightProblems({ ...fixture, face: { order: [] } }, false)).toEqual([]);
    expect(tileBodyHeightProblems({ ...fixture, face: { ...fixture.face!, glyph: 'scope' } }, true))
      .toHaveLength(1);
    expect(tileBodyHeightProblems({ ...fixture, domain: 'video', face: { ...fixture.face!, glyph: 'none' } }, true))
      .toHaveLength(1);
    expect(tileBodyHeightProblems({ ...fixture, face: { ...fixture.face!, glyph: 'scope', tileBodyHeight: 0 } }, true))
      .toEqual([]);
  });
});

describe('module-face lint — LANE tier caps ↔ lane fit plan (authored intent === render)', () => {
  // The mismatch this closes, in BOTH lane tiers:
  //   * FACE_TIER_CAPS.compact promised 3 while laneBodyPlan rendered 2 next to
  //     a glyph, so six faces documented a 3-control compact tile the shell
  //     could never paint;
  //   * FACE_TIER_CAPS.full promised 8 while laneBodyPlan's 3×2 plate renders
  //     at most 6, so EVERY face's ranks 7 and 8 were authored as "in the lane"
  //     and silently truncated. Ranks 7+ are DOCK-ONLY — a fact a face author
  //     must be able to read off the cap.
  // faceTierCap now follows the plan at both; this pins them together over the
  // LIVE registry, for every LANE tier (the 'dock' faceplate wraps freely and
  // never reaches laneBodyPlan).
  //
  // ⚠ THIS GATE WAS BLIND, AND IT WAS BLIND BECAUSE IT RE-DERIVED ITS SUBJECT
  // (#1785). It asked `face.glyph !== 'none'` — a THIRD spelling of "does this
  // tile have a glyph", beside the shell's and the selector's — and passed a
  // bare COUNT rather than the cell HEIGHTS. Both errors point the same way on
  // a video face: `backdraft` declares `glyph: 'none'` and paints a live
  // picture, so this gate compared a glyph-LESS plan against a glyph-LESS cap,
  // agreed with itself, and reported green while the compact tile selected
  // three controls and painted two. It now reads EXACTLY what `ModuleShell`
  // reads — `laneGlyphFor(def)` and `face.cellHeights` — so there is no third
  // derivation left for it to be right about.
  const LANE_TIERS = ['mini', 'compact', 'full'] as const;
  it('every faced module SELECTS exactly the cells each LANE tier RENDERS', () => {
    const drift: string[] = [];
    for (const def of allDefs()) {
      if (!def.face) continue;
      for (const tier of LANE_TIERS) {
        const face = curatedFace(def, tier);
        if (!face) continue;
        const laneGlyph = laneGlyphFor(def);
        const rendered = laneBodyPlan(face.cellHeights, laneGlyph, tier, undefined, face.tileBodyHeight).cellCount;
        if (rendered !== face.controls.length) {
          drift.push(
            `${def.type}: ${tier} selects ${face.controls.length} control(s) but the tile ` +
              `renders ${rendered} (laneGlyph=${laneGlyph}) — the cap and the fit plan disagree`,
          );
        }
      }
    }
    expect(drift.join('\n'), 'lane cap ↔ fit-plan drift — reconcile faceTierCap/laneBodyPlan').toBe('');
  });
});

describe('module-face lint — rear-card curation (face.rear) + derivation totality', () => {
  // The rear card (rear-card-model.ts) renders EVERY declared port as exactly
  // one hole. Two pure gates hold that line:
  //   1. CONSISTENCY: every `face.rear` key resolves to a DECLARED port ON THE
  //      DIRECTION ITS GROUP DECLARES, no port is claimed by two groups,
  //      clusters point at a real section and only at ports of that section,
  //      audioRate lists INPUT ports only.
  //   2. TOTALITY (STRICT_FACES): the derivation over every promoted module is
  //      TOTAL — every declared port lands in exactly one section hole (the
  //      no-orphan-holes guarantee behind "exposes ALL patch points").
  it('every face.rear key resolves to a declared port (groups/clusters/audioRate)', () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      const rear = def.face?.rear;
      if (!rear) continue;
      const inputIds = new Set((def.inputs ?? []).map((p) => p.id));
      const outputIds = new Set((def.outputs ?? []).map((p) => p.id));
      const claimed = new Set<string>();
      const groupIds = new Set<string>();
      const pageIds = new Set((def.face?.pages ?? []).map((p) => p.id));
      for (const g of rear.groups ?? []) {
        if (groupIds.has(g.id)) problems.push(`${def.type}: face.rear duplicate group id '${g.id}'`);
        groupIds.add(g.id);
        // ⚠ DIRECTION-SCOPED (#1800). `groups` now covers BOTH rails, and a
        // port id can exist on both at once — `delay` declares an `audio` input
        // AND an `audio` output. A group naming a port that only exists on the
        // OTHER rail resolves to nothing, so its heading silently disappears
        // and its ports fall back to derivation: green everywhere, wrong on
        // screen. `direction` defaults to 'input', and THIS is what stops the
        // default from being load-bearing.
        const dir = g.direction ?? 'input';
        const onRail = dir === 'input' ? inputIds : outputIds;
        const onOther = dir === 'input' ? outputIds : inputIds;
        for (const pid of g.ports) {
          if (!onRail.has(pid)) {
            problems.push(
              onOther.has(pid)
                ? `${def.type}: face.rear.groups['${g.id}'] port '${pid}' is an ${dir === 'input' ? 'OUTPUT' : 'INPUT'} ` +
                    `but the group declares direction '${dir}' — set direction: '${dir === 'input' ? 'output' : 'input'}'`
                : `${def.type}: face.rear.groups['${g.id}'] port '${pid}' is not a declared port`,
            );
          }
          const key = `${dir}:${pid}`;
          if (claimed.has(key)) {
            problems.push(`${def.type}: face.rear ${dir} port '${pid}' claimed by two groups`);
          }
          claimed.add(key);
        }
        // A group that resolves to NOTHING renders no section at all — the
        // whole heading vanishes and every gate below still reads green,
        // because totality only cares that the ports landed SOMEWHERE.
        if (g.ports.length > 0 && !g.ports.some((pid) => onRail.has(pid))) {
          problems.push(
            `${def.type}: face.rear.groups['${g.id}'] resolves to NO ${dir} port — the section never renders`,
          );
        }
      }
      for (const c of rear.clusters ?? []) {
        // `out` and `out-<domain>` are the DERIVED output section ids
        // (`derivedOutputSections`), so a cluster may name one of those too.
        const derivedOut = c.group === 'out' || c.group.startsWith('out-');
        if (
          !groupIds.has(c.group) &&
          !pageIds.has(c.group) &&
          !derivedOut &&
          c.group !== 'voice' &&
          c.group !== 'signal' &&
          c.group !== 'cv'
        ) {
          problems.push(`${def.type}: face.rear.clusters group '${c.group}' matches no page/group/derived section`);
        }
        for (const pid of c.ports) {
          if (!inputIds.has(pid) && !outputIds.has(pid)) {
            problems.push(`${def.type}: face.rear.clusters['${c.label}'] port '${pid}' is not a declared port`);
          }
        }
      }
      for (const pid of rear.audioRate ?? []) {
        if (!inputIds.has(pid)) {
          problems.push(`${def.type}: face.rear.audioRate '${pid}' is not a declared INPUT port`);
        }
      }
    }
    expect(problems.join('\n'), 'face.rear drifted from the declared ports — fix the keys').toBe('');
  });

  it('STRICT_FACES: the rear derivation is TOTAL — every declared port is addressed by exactly one hole', async () => {
    // ⚠ PR-4: a hole is no longer 1:1 with a port. A derived stereo pair
    // renders as ONE hole addressing TWO ports (owner Q5 — the pair-tie
    // retired in favour of a single stereo hole), so totality is stated over
    // the ADDRESSED-PORT set. Comparing hole COUNT to port count directly, as
    // this used to, would now be an assertion about a number that is supposed
    // to differ — and it would go red on every stereo module while proving
    // nothing about whether a port went missing.
    const { rearFieldPlan } = await import('./rear-card-model');
    const missing: string[] = [];
    for (const def of allDefs()) {
      if (!STRICT_FACES.has(def.type)) continue;
      const plan = rearFieldPlan(def as unknown as import('./rear-card-model').RearDefLike);
      // ⚠ #1800: `dir` is read off the SECTION, not assumed from which list it
      // came out of. Both rails are now the same type, so an input hole
      // wrongly filed into an output section is a real failure mode the old
      // "plan.bands are inputs, plan.outputs are outputs" shape made
      // unstateable.
      const holes = [...plan.inputs, ...plan.outputs].flatMap((b) =>
        [...b.holes, ...b.clusters.flatMap((c) => c.holes)].map((h) => ({ dir: h.direction, h, sec: b })),
      );
      for (const { h, sec } of holes) {
        if (h.direction !== sec.direction) {
          missing.push(`${def.type}: ${h.direction} hole '${h.portId}' filed into ${sec.direction} section '${sec.id}'`);
        }
      }
      const rendered = holes.flatMap(({ dir, h }) =>
        h.stereoSiblingPortId
          ? [`${dir}:${h.portId}`, `${dir}:${h.stereoSiblingPortId}`]
          : [`${dir}:${h.portId}`],
      );
      const declared = [
        ...(def.inputs ?? []).map((p) => `input:${p.id}`),
        ...(def.outputs ?? []).map((p) => `output:${p.id}`),
      ];
      const renderedSet = new Set(rendered);
      if (rendered.length !== renderedSet.size) {
        missing.push(`${def.type}: rear derivation rendered a port TWICE`);
      }
      for (const d of declared) {
        if (!renderedSet.has(d)) missing.push(`${def.type}: rear derivation dropped ${d}`);
      }
      if (rendered.length !== declared.length) {
        missing.push(
          `${def.type}: addressed port count ${rendered.length} ≠ declared ${declared.length}`,
        );
      }
      // …and the model's own bookkeeping must agree with what we just counted,
      // so a bug that drops a hole AND mis-reports the totals cannot cancel out.
      if (plan.portCount !== declared.length) {
        missing.push(`${def.type}: plan.portCount ${plan.portCount} ≠ declared ${declared.length}`);
      }
      if (plan.holeCount !== holes.length) {
        missing.push(`${def.type}: plan.holeCount ${plan.holeCount} ≠ rendered holes ${holes.length}`);
      }
    }
    expect(missing.join('\n'), 'rear derivation not total — a hole went missing').toBe('');
  });

  it('every curated rear GROUP claims the leading slot or names a real page (no stray band)', () => {
    // ⚠ GENERALIZED FROM A PER-MODULE SPEC, because the MECHANISM is shared and
    // the hole is platform-wide. `rearFieldPlan` gives a group whose id is
    // 'voice'/'signal' the LEADING slot, lets a group whose id matches a page
    // id CLAIM that page's slot, and APPENDS anything else after the page
    // bands. So a group id that is a near-miss for its page ('strings' vs
    // 'string') silently produces a derived band holding only the leftovers
    // plus a stray 7-hole band at the bottom.
    //
    // The totality gate above CANNOT SEE IT: every port still renders exactly
    // once, just in a wrecked order — a gate that counts holes proves nothing
    // about where they are. And the version of this check that shipped read a
    // single hardcoded def, so it was structurally blind to the next module to
    // get it wrong. Verified green across all STRICT_FACES at the time of
    // writing, so there is no cost to sweeping the registry.
    const problems: string[] = [];
    for (const def of allDefs()) {
      const groups = def.face?.rear?.groups ?? [];
      if (!groups.length) continue;
      const pageIds = new Set((def.face?.pages ?? []).map((p) => p.id));
      for (const g of groups) {
        // ⚠ INPUT GROUPS ONLY. The slot-claiming mechanism this guards is the
        // PAGE PROJECTION, and pages project onto inputs. An OUTPUT group has
        // no slot to claim and no derivation to shadow — it is pure authoring,
        // always renders where it is declared, and the "resolves to no port on
        // its rail" check above is what covers ITS silent-disappearance case.
        if ((g.direction ?? 'input') !== 'input') continue;
        const claimsLead = g.id === 'voice' || g.id === 'signal';
        if (!claimsLead && !pageIds.has(g.id)) {
          problems.push(
            `${def.type}: face.rear.groups['${g.id}'] claims neither the leading slot ` +
              `('voice'/'signal') nor a declared page id — it appends as a STRAY band after ` +
              `every page, and the totality gate cannot see it. Page ids: ${[...pageIds].join(', ')}`,
          );
        }
      }
    }
    expect(problems.join('\n'), 'a curated rear group would append as a stray band').toBe('');
  });

  it('no page id collides with the LEADING rear group id (the dx7 double-band scar)', () => {
    // The one collision that DOES double-render: the leading 'voice'/'signal'
    // band is pushed BEFORE the page loop and is not in `curatedGroups`, so
    // nothing claims it and the page renders a second band with the same id.
    // (A page id matching a NON-leading group id is the sanctioned re-heading
    // mechanism — kickdrum's `sub`, tidyVco's `oscillator` — not a bug.)
    const problems: string[] = [];
    for (const def of allDefs()) {
      const lead = (def.face?.rear?.groups ?? []).find(
        (g) => (g.direction ?? 'input') === 'input' && (g.id === 'voice' || g.id === 'signal'),
      );
      if (!lead) continue;
      if ((def.face?.pages ?? []).some((p) => p.id === lead.id)) {
        problems.push(`${def.type}: page '${lead.id}' collides with the LEADING rear group — that band renders TWICE`);
      }
    }
    expect(problems.join('\n'), 'a page id claiming the leading rear slot').toBe('');
  });

  it('STRICT_FACES: no rear section LABEL prefixes another ON THE SAME RAIL', async () => {
    // ⚠ THE GATE FOR A REAL MISPATCH, not for tidiness. Every rear check above
    // reads IDS; `rear-card-model.test.ts` asserts section ids and never
    // touches a label; and `workflow-shell-faces.spec.ts` captures only
    // `-compact` and `-dock`. So the labels a player actually reads on the flip
    // side are, collectively, ungated except here.
    //
    // What that let through (kickdrum): a page renamed `sub` → `strike · the
    // pulse` — correct on the FRONT, where that band holds the strike button —
    // resolved on the REAR to a band of five sub-layer CV holes stacked
    // directly under the band that IS the strike. Two adjacent bands both
    // headed STRIKE, and the second one's first hole is `tune_cv`: a sequencer
    // gate patched into the wrong one silently DETUNES the drum instead of
    // hitting it.
    //
    // Prefix, not equality: `strike` and `strike · the pulse` are distinct
    // strings, so an equality check reads clean on exactly this bug.
    //
    // ⚠ SCOPED PER RAIL (#1800), which NARROWS this gate — say so rather than
    // let it look unchanged. The mispatch it exists for is aiming at the wrong
    // group of jacks that a cable COULD land in, and a carried cable can only
    // land on one rail: the compat dim greys the whole other rail out while you
    // carry. Two sections on OPPOSITE rails also sit in different zones, carry
    // opposite ← / → glyphs, and mirror their rows — four separations before
    // the label is read. Keeping it cross-rail would now fire on the derived
    // `out` section against any page a def happens to call `output`, which is a
    // true statement about strings and a false one about mispatches.
    const { rearFieldPlan } = await import('./rear-card-model');
    const problems: string[] = [];
    for (const def of allDefs()) {
      if (!STRICT_FACES.has(def.type)) continue;
      const plan = rearFieldPlan(def as unknown as import('./rear-card-model').RearDefLike);
      for (const [rail, sections] of [
        ['input', plan.inputs],
        ['output', plan.outputs],
      ] as const) {
        const labels = sections.map((b) => (b.label ?? '').trim().toLowerCase()).filter(Boolean);
        for (let i = 0; i < labels.length; i++) {
          for (let j = 0; j < labels.length; j++) {
            if (i === j) continue;
            if (labels[j]!.startsWith(labels[i]!)) {
              problems.push(
                `${def.type}: rear ${rail} sections '${labels[i]}' and '${labels[j]}' — one heads the ` +
                  `other, so the card shows two columns the player reads as the same jack group. ` +
                  `Re-head one with a face.rear.groups entry whose id matches the page id.`,
              );
            }
          }
        }
      }
    }
    expect([...new Set(problems)].join('\n'), 'ambiguous rear section headings').toBe('');
  });
});

describe('module-face lint — FACEPLATE STRUCTURE (PF-20: hero / sidebar / hints)', () => {
  // PF-20 added four DECLARATIONS to `face` — title/hint, page hints, the hero
  // slot and the sidebar — and every one of them is the same hazard shape the
  // paramCells block above exists for: a declaration nobody validates is a
  // silent no-op that reads like a shipped decision. A stale hero key promotes
  // nothing; a preset naming a deleted param writes nothing; a `custom` block
  // with a typo'd panel id paints a blank column.
  //
  // Every clause is a pure predicate driven BOTH over the live registry and
  // over synthetic defs, because kickdrum is the only adopter today and the
  // registry sweeps would otherwise be near-vacuous.

  interface StructFaceDef extends FaceDefLike {
    type: string;
    params?: readonly ParamDef[];
    face?: ModuleFace;
  }

  /**
   * Every problem with one def's HERO declaration:
   *   (a) `cell`/`control`/`action` name a key that is RANKED in `face.order` —
   *       an unranked key never reaches `dockFacePlan`, so the promotion
   *       silently does nothing and that hero slot renders empty;
   *   (b) no key is claimed by TWO slots — heroFacePlan promotes it once (it
   *       must, or the dock emits the cell twice), so the second declaration is
   *       a typo whose effect is invisible;
   *   (c) `cell` names a key whose shell cell is a PANEL — the hero picture
   *       slot is sized and laid out for one, and promoting a knob into it
   *       would silently produce a 380px-wide dial;
   *   (d) every readout names EXACTLY ONE source, and it resolves.
   */
  function heroProblems(def: StructFaceDef): string[] {
    const hero = def.face?.hero;
    if (!hero) return [];
    const problems: string[] = [];
    const ranked = new Set(def.face?.order ?? []);

    const slots = [
      ['cell', hero.cell],
      ['control', hero.control],
      ['action', hero.action],
    ] as const;

    for (const [field, key] of slots) {
      if (!key) continue;
      if (!ranked.has(key)) {
        problems.push(
          `${def.type}: face.hero.${field} = '${key}' is not ranked in face.order, so nothing is ` +
            `promoted and the hero rail renders EMPTY`,
        );
      }
    }
    // Every key claimed by more than one slot, named once each.
    const seen = new Map<string, string>();
    for (const [field, key] of slots) {
      if (!key) continue;
      const first = seen.get(key);
      if (first) {
        problems.push(
          `${def.type}: face.hero.${first} and .${field} are both '${key}' — it can only be ` +
            `promoted ONCE (a second cell would emit a duplicate control-<paramId> and fail ` +
            `faces-parity), so one of the two declarations does nothing`,
        );
      } else {
        seen.set(key, field);
      }
    }
    if (hero.cell) {
      const ctl = dockPlanControls(dockFacePlan(def) ?? []).find((c) => c.key === hero.cell);
      if (ctl?.kind === 'param') {
        // ⚠ CHECKED OFF THE CONTROL KIND FIRST, not off the shell registry.
        // `shellCellFor` is keyed by MODULE TYPE and returns null for a type it
        // does not know, so a registry-only check would silently pass on every
        // synthetic def — i.e. the negative control below could not fail, and
        // the clause would be decoration.
        problems.push(
          `${def.type}: face.hero.cell = '${hero.cell}' is a PARAM control, not a panel — the ` +
            `hero picture slot is a full-width picture bay and a dial promoted into it renders ` +
            `stretched across it. Use face.hero.control for a knob.`,
        );
      } else if (ctl) {
        const cell = shellCellFor(def.type, ctl);
        if (cell && cell.kind !== 'panel') {
          problems.push(
            `${def.type}: face.hero.cell = '${hero.cell}' resolves to a '${cell.kind}' shell ` +
              `cell, not a panel — the hero picture slot is a full-width picture bay`,
          );
        }
      }
    }
    return problems;
  }


  /**
   * EVERY DECLARED ANNOTATION MUST BE PAINTABLE with the switch on — the
   * `face.title`, the page `face.hint`, and every band `hint`.
   *
   * ⚠ THIS REPLACED AN AUTHORING RULE THAT WAS STANDING IN FOR A SHELL BUG.
   * The old clause said "a page `hint` on a TABBED face is dead metadata,
   * so do not declare one". True at the time and for the wrong reason: the
   * shell gated the whole band header on `{#if band.label && !dockTabs}` with
   * the hint NESTED inside, so suppressing the label on a tabbed face
   * suppressed the hint as a SIDE EFFECT — and it would have painted nowhere
   * even with annotations ON. The lint then forbade the correct declaration in
   * order to keep the incorrect renderer consistent, which is the wrong half to
   * pin. `bandHeaderPlan` asks the two questions separately, so a tabbed face
   * paints its hints, and this asserts REACHABILITY instead of prohibiting the
   * declaration.
   *
   * ⚠ AND IT IS THE SHELL'S OWN ARITHMETIC IT ASKS, not a re-derivation:
   * `heroFacePlan` → `bandHeaderPlan` / `facePageHeader` are the exact calls
   * ModuleShell makes. A gate that re-implements the layout it is checking can
   * only prove the two implementations agree. `plan` is injectable for exactly
   * one reason — the negative control feeds it the OLD coupled implementation
   * and requires this to go red, so the sweep is proven able to catch the bug
   * that actually shipped rather than merely being green about it.
   */
  function unreachableAnnotationProblems(
    def: StructFaceDef,
    plan: typeof bandHeaderPlan = bandHeaderPlan,
  ): string[] {
    const faceDef = def as unknown as FaceplateDefLike;
    const declared = faceAnnotations(faceDef);
    if (!declared.length) return [];

    // The bands the SHELL renders — post-hero-split, since a band the hero
    // emptied is dropped and its hint goes with it.
    const bands = heroFacePlan(faceDef, dockFacePlan(def)).bands;
    const tabbed = !!dockTabPlan(bands);
    const painted = new Set<string>();
    const header = facePageHeader(faceDef, true);
    if (header?.title) painted.add(header.title);
    if (header?.hint) painted.add(header.hint);
    for (const b of bands) {
      const h = plan(b, { tabbed, annotations: true }).hint;
      if (h) painted.add(h);
    }

    return declared
      .filter((a) => !painted.has(a.text))
      .map(
        (a) =>
          `${def.type}: the ${a.kind} annotation “${a.text.slice(0, 56)}…” is DECLARED but the ` +
            `shell paints it NOWHERE, even with annotations ON (tabbed=${tabbed}) — authored, ` +
            `reviewed and rendered nowhere`,
      );
  }

  it('every face.hero key is RANKED, promoted once, and every readout resolves', () => {
    const problems: string[] = [];
    for (const def of allDefs()) problems.push(...heroProblems(def as unknown as StructFaceDef));
    expect(problems.join('\n'), 'face.hero drift — a promotion or readout that does nothing').toBe('');
  });

  it('the HERO SPLIT is TOTAL on every faced module — no control dropped or duplicated', () => {
    // The unit-lane twin of faces-parity's DOM multiset assert, over the whole
    // registry in milliseconds. This is the gate that makes promoting a control
    // into the hero a safe edit rather than a gamble.
    const problems: string[] = [];
    for (const def of allDefs()) {
      if (!def.face) continue;
      const before = dockFacePlan(def as FaceDefLike);
      const after = heroFacePlan(def as unknown as FaceplateDefLike, before);
      if (!heroFacePlanIsTotal(before, after)) {
        problems.push(
          `${def.type}: the hero split changed the dock's control multiset — a promoted control ` +
            `was dropped (a LOST control) or duplicated (an unbacked EXTRA control)`,
        );
      }
    }
    expect(problems.join('\n'), 'hero split totality').toBe('');
  });

  it('NO def declares a sidebar or a hero readout strip — the shapes are deleted', () => {
    // ⚠ THIS REPLACED THE `face.sidebar` PAINT CLAUSE, WHICH HAD A SUBJECT
    // UNTIL 2026-08-19. Both mechanisms are gone (owner ruling; see
    // ModuleFaceHero in graph/types.ts), so the honest lint is no longer "does
    // every declared block paint?" but "is anything declared at all?" — asserted
    // over the LIVE registry rather than over the type, because a cast is how
    // one would come back.
    const offenders: string[] = [];
    for (const def of allDefs()) {
      const face = def.face as Record<string, unknown> | undefined;
      if (!face) continue;
      if (face.sidebar) offenders.push(`${def.type}: declares face.sidebar`);
      const hero = face.hero as Record<string, unknown> | undefined;
      if (hero?.readouts) offenders.push(`${def.type}: declares face.hero.readouts`);
    }
    expect(
      offenders,
      'a deleted resting-text shape is declared again. The value belongs in aria-valuetext on ' +
        'the control it describes; face-resting-text-source.test.ts is the gate that owns this rule.',
    ).toEqual([]);
  });

  it('every declared ANNOTATION is reachable — title, page hint and band hints all paint', () => {
    const problems: string[] = [];
    for (const def of allDefs()) {
      if (!def.face) continue;
      problems.push(...unreachableAnnotationProblems(def as unknown as StructFaceDef));
    }
    expect(problems.join('\n'), 'unreachable annotation prose').toBe('');
  });

  /**
   * THE MARKUP HALF, guarded at the SOURCE — and the honest reason it has to be.
   *
   * The sweep above asks the MODEL whether a hint is reachable. The model is not
   * what renders it. `bandHeaderPlan` can be perfectly correct while the shell
   * re-nests the hint inside the label's `{#if}` and the prose paints nowhere
   * again — which is precisely the two-sided-contract blindness CLAUDE.md
   * describes, and precisely the bug this commit fixed.
   *
   * A runtime gate cannot see it TODAY: the failing case needs a hint declared
   * on a TABBED face, and no def declares one (the lint used to forbid it;
   * cloudseed's eight land in #1307). So until an adopter exists, the only place
   * the coupling can be caught is the source — the same argument, and the same
   * technique, as the `controlFamilies` → card-testid grep below.
   *
   * ⚠ WHAT THIS IS NOT: it is not a claim the markup renders correctly. It is a
   * claim the markup asks the MODEL and has SOMEWHERE to put a rail-less hint.
   * The moment a tabbed face declares one, the registry e2e sweep's per-surface
   * COUNT (`.page-hint` === declared `bandHints`) takes over as the real gate
   * and this becomes belt-and-braces.
   */
  /**
   * Strip what a source grep must NOT read: HTML comments, block comments and
   * line comments.
   *
   * ⚠ NOT tidiness — the gate below tripped on ITSELF the first time it ran.
   * The fix for the coupling documents the coupling, so `{#if band.label &&
   * !dockTabs}` appears verbatim in the very comment explaining why it is gone.
   * A grep that cannot tell prose from code turns "explain the bug you fixed"
   * into a lint failure, which trains the next author to delete the
   * explanation. So the predicate reads CODE, and a comment quoting the old
   * form is required to stay green (asserted in the negative control).
   */
  function codeOnly(src: string): string {
    return src
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  }

  /** The three source facts, as a pure predicate so the negative control can
   *  feed it a deliberately-recoupled shell and require the report. */
  function bandHeaderMarkupProblems(rawSrc: string): string[] {
    const src = codeOnly(rawSrc);
    const problems: string[] = [];
    if (!/bandHeaderPlan\(\s*band\s*,/.test(src)) {
      problems.push(
        'ModuleShell no longer calls bandHeaderPlan(band, …) — the band header decides ' +
          'label/hint suppression on its own again, so the model this file gates is not what renders',
      );
    }
    // The coupled predicate, whitespace-insensitive: `band.label && !dockTabs`.
    if (/band\.label\s*&&\s*!\s*dockTabs/.test(src)) {
      problems.push(
        'ModuleShell gates the band header on `band.label && !dockTabs` again. That couples the ' +
          'HINT to the tab RAIL: a tabbed face then paints no prose in ANY state, even with ' +
          'annotations on. The two suppressions are independent — see bandHeaderPlan.',
      );
    }
    if (!src.includes('page-hint-solo')) {
      problems.push(
        'ModuleShell has no `page-hint-solo` branch — with a rail up there is no <h4> to hang the ' +
          'hint inside, so a tabbed face’s prose has nowhere to land and silently paints nowhere',
      );
    }
    return problems;
  }

  const MODULE_SHELL_SRC = () =>
    readFileSync(fileURLToPath(new URL('../modules/ModuleShell.svelte', import.meta.url)), 'utf8');

  it('ModuleShell asks bandHeaderPlan — the band hint is NOT re-nested inside the label', () => {
    expect(bandHeaderMarkupProblems(MODULE_SHELL_SRC()).join('\n'), 'ModuleShell band-header markup').toBe('');
  });

  it('NEGATIVE CONTROL (markup): the OLD COUPLED shell markup FAILS all three clauses', () => {
    // Without this the grep above is three `includes` that could each be
    // inverted and stay green. The stub is the markup that actually shipped.
    const coupled = `
      {#each dockBands as band (band.id)}
        <section class="dock-page">
          {#if band.label && !dockTabs}
            <h4 class="page-label">
              {band.label}{#if band.hint && annotations}<span class="page-hint">{band.hint}</span>{/if}
            </h4>
          {/if}
        </section>
      {/each}`;
    const problems = bandHeaderMarkupProblems(coupled);
    expect(problems).toHaveLength(3);
    expect(problems.join('\n')).toContain('no longer calls bandHeaderPlan');
    expect(problems.join('\n')).toContain('couples the HINT to the tab RAIL');
    expect(problems.join('\n')).toContain('no `page-hint-solo` branch');

    // …and whitespace does not let the coupled predicate slip past.
    expect(bandHeaderMarkupProblems('band.label   &&  ! dockTabs page-hint-solo bandHeaderPlan(band ,')).toHaveLength(1);
  });

  it('NEGATIVE CONTROL (markup): a COMMENT quoting the old form is not a violation', () => {
    // The other direction, and it is the one that bit: this gate tripped on the
    // very comment that explains the coupling it forbids. A lint that punishes
    // documenting the bug teaches the next author to delete the documentation,
    // so "prose may name the old form" is an asserted property, not a habit.
    const documented = `
      <!-- the old \`{#if band.label && !dockTabs}\` nested the hint inside the label -->
      /* also band.label && !dockTabs, in a block comment */
      // and band.label && !dockTabs on a line
      {@const head = bandHeaderPlan(band, { tabbed: !!dockTabs, annotations })}
      {#if head.label}<h4 class="page-label"></h4>
      {:else if head.hint}<p class="page-hint page-hint-solo">{head.hint}</p>{/if}`;
    expect(bandHeaderMarkupProblems(documented)).toEqual([]);

    // …while the SAME file with one live occurrence still fails, so the
    // comment-stripping cannot be the thing making it green.
    expect(bandHeaderMarkupProblems(`${documented}\n{#if band.label && !dockTabs}{/if}`)).toHaveLength(1);
  });

  // ── NEGATIVE CONTROLS ─────────────────────────────────────────────────────
  // kickdrum is the only adopter today, so without these the four sweeps above
  // are near-vacuous and would stay green if every predicate were `return []`.

  const HERO_PARAM: ParamDef = { id: 'tune', label: 'Tune', min: 20, max: 120, defaultValue: 50, curve: 'log' };

  function structSynthetic(over: Partial<StructFaceDef> = {}): StructFaceDef {
    return {
      type: 'synthetic',
      params: [HERO_PARAM],
      face: { order: ['tune'], hero: { control: 'tune' } },
      ...over,
    };
  }

  it('NEGATIVE CONTROL: a well-formed hero passes every clause', () => {
    const def = structSynthetic({
      face: { order: ['tune'], hero: { control: 'tune' } },
    });
    expect(heroProblems(def)).toEqual([]);
  });

  it('NEGATIVE CONTROL (hero a): an UNRANKED hero key FAILS', () => {
    const problems = heroProblems(structSynthetic({ face: { order: [], hero: { control: 'tune' } } }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('is not ranked in face.order');
  });

  it('NEGATIVE CONTROL (hero b): control === action FAILS', () => {
    const problems = heroProblems(
      structSynthetic({ face: { order: ['tune'], hero: { control: 'tune', action: 'tune' } } }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('can only be promoted ONCE');
  });

  it('NEGATIVE CONTROL (hero b): cell === action FAILS too — every slot pair, not just two', () => {
    const problems = heroProblems(
      structSynthetic({ face: { order: ['tune'], hero: { cell: 'tune', action: 'tune' } } }),
    );
    // Two clauses fire, and BOTH are the point: the key is claimed twice AND
    // the promoted `cell` is not a panel. A clause set that only reported one
    // would leave the other authoring mistake invisible.
    expect(problems.some((x) => x.includes('can only be promoted ONCE'))).toBe(true);
  });

  it('NEGATIVE CONTROL (hero c): a hero.cell that is NOT a panel FAILS', () => {
    // The hero PICTURE bay is laid out for a panel. Promoting a knob into it
    // renders a dial stretched across 380 px, which looks like a styling bug
    // and is actually a declaration bug — nothing at runtime can tell you.
    const problems = heroProblems(
      structSynthetic({ face: { order: ['tune'], hero: { cell: 'tune' } } }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('is a PARAM control, not a panel');
  });

  it('NEGATIVE CONTROL: the deleted-shape sweep can actually FAIL', () => {
    // The clause above is an ABSENCE over the live registry, so it would stay
    // green if the sweep looked at nothing. Drive the same predicate with defs
    // that DO declare each deleted shape and confirm both legs fire, then with
    // a clean one to confirm it does not fire on everything.
    const sweep = (defs: { type: string; face?: Record<string, unknown> }[]): string[] => {
      const out: string[] = [];
      for (const def of defs) {
        const face = def.face;
        if (!face) continue;
        if (face.sidebar) out.push(`${def.type}: declares face.sidebar`);
        const hero = face.hero as Record<string, unknown> | undefined;
        if (hero?.readouts) out.push(`${def.type}: declares face.hero.readouts`);
      }
      return out;
    };
    expect(
      sweep([{ type: 'x', face: { sidebar: [{ kind: 'readouts', label: 'r', entries: [] }] } }]),
    ).toHaveLength(1);
    expect(
      sweep([{ type: 'y', face: { hero: { control: 'tune', readouts: [{ label: 'tail' }] } } }]),
    ).toHaveLength(1);
    expect(sweep([{ type: 'clean', face: { order: [] } }])).toEqual([]);
  });

  /** A TABBED face (DOCK_TAB_MIN_BANDS pages, so `dockTabPlan` returns a rail)
   *  whose first band declares a hint — the exact shape that rendered nowhere
   *  before `bandHeaderPlan` split the two suppressions apart. */
  function tabbedFaceWithHint(hint = 'the band prose'): StructFaceDef {
    const params: ParamDef[] = Array.from({ length: DOCK_TAB_MIN_BANDS }, (_, i) => ({
      id: `p${i}`,
      label: `P${i}`,
      min: 0,
      max: 1,
      defaultValue: 0,
      curve: 'linear' as const,
    }));
    return structSynthetic({
      params,
      face: {
        order: params.map((p) => p.id),
        pages: params.map((p, i) => ({
          id: `pg${i}`,
          label: `PG${i}`,
          controls: [p.id],
          ...(i === 0 ? { hint } : {}),
        })),
      },
    });
  }

  it('NEGATIVE CONTROL (annotation reach): the OLD COUPLED header planner FAILS on a tabbed face', () => {
    // THE INSTRUMENT'S OWN NEGATIVE CONTROL, and it ships permanently. The
    // sweep above is green today; that is only meaningful if it can go red for
    // the bug it was written for. So feed it the header rule the shell actually
    // had — hint nested inside `label && !tabbed` — and require the report.
    const coupled: typeof bandHeaderPlan = (band, opts) => {
      const label = opts.tabbed ? '' : (band.label?.trim() ?? '');
      return { label, hint: label && opts.annotations ? (band.hint?.trim() ?? '') : '' };
    };

    const def = tabbedFaceWithHint();
    const problems = unreachableAnnotationProblems(def, coupled);
    expect(problems, 'the coupled planner drops the tabbed face’s hint').toHaveLength(1);
    expect(problems[0]).toContain('paints it NOWHERE');
    expect(problems[0]).toContain('tabbed=true');

    // …and the REAL planner is clean on the SAME face — the control that proves
    // the report is about the COUPLING and not about tabs or hints as such.
    expect(unreachableAnnotationProblems(def)).toEqual([]);

    // …and the coupled planner is clean on an UNTABBED face, so the negative
    // control is not simply "this stub always fails".
    const untabbed = structSynthetic({
      face: {
        order: ['tune'],
        pages: [{ id: 'only', label: 'ONLY', hint: 'seen', controls: ['tune'] }],
      },
    });
    expect(unreachableAnnotationProblems(untabbed, coupled)).toEqual([]);
  });

  it('NEGATIVE CONTROL (annotation reach): a hint on a band NOTHING renders FAILS', () => {
    // The other unreachable shape, and the one Change C makes possible: the
    // hero PROMOTES the band's only control, `heroFacePlan` drops the emptied
    // band, and the hint declared on it now has no header to live in.
    const def = structSynthetic({
      face: {
        order: ['tune'],
        hero: { control: 'tune' },
        pages: [{ id: 'solo', label: 'SOLO', hint: 'orphaned by the hero', controls: ['tune'] }],
      },
    });
    const problems = unreachableAnnotationProblems(def);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('orphaned by the hero');
    expect(problems[0]).toContain('band-hint');
  });

  it('NEGATIVE CONTROL (annotation reach): a face.title + face.hint both resolve', () => {
    const def = structSynthetic({
      face: {
        order: ['tune'],
        title: 'Voice',
        hint: 'one bus',
        pages: [{ id: 'a', label: 'A', hint: 'a band note', controls: ['tune'] }],
      },
    });
    expect(unreachableAnnotationProblems(def)).toEqual([]);
    // …and all three are in the roster, so the toggle appears for a face that
    // declares ONLY a title (which, since 2026-08-02, paints nowhere without it).
    expect(faceAnnotations(def as unknown as FaceplateDefLike).map((a) => a.kind)).toEqual([
      'title',
      'page-hint',
      'band-hint',
    ]);
  });
});

// ── THE LANE TILE PAINTS SOMETHING (2026-08-23, cut A · batch 2) ────────────
//
// ⚠ THIS CONVERTS A REFUSAL FROM LORE INTO ENFORCEMENT, and it was written
// because the refusal turned out to be enforced by NOTHING.
//
// The `joystick` refusal is recorded in three separate live comments —
// `strict-faces.ts` (the quadralogical entry), `types.ts` (on
// `FaceXyPad.surface`) and `quadralogical.ts` — all saying the same thing: a
// pad is joystick's ONLY control, `laneOrder` makes every declared pad's anchor
// dock-only, so its lane resolves to ZERO. Every one of those is prose. Swept
// for a gate that fails on it, the answer was that there is no registry-wide
// one: the cap-vs-fit-plan clause asserts `rendered === face.controls.length`,
// which for a pad-only face is `0 === 0` and green; the panel-tier clause fires
// only when a panel is SELECTED; `param-cell-coverage` counts primitive kinds;
// no e2e asserts a minimum occupancy. The only executable assertion was
// `quadralogical-face-model.test.ts`, scoped to one def. So a joystick face
// would have shipped GREEN THROUGH THE WHOLE GATE SET with a blank lane tile —
// the exact "green and blind" shape CLAUDE.md warns about, and worse than the
// placeholder it would have replaced.
//
// ⚠ THE RULE IS ABOUT A SILENT DROP, NOT ABOUT EMPTINESS — and the first draft
// of this gate got that wrong, which is worth recording because the tree
// corrected it on the first run. Written as "the tile must paint something", it
// immediately failed `flipper`: a promoted, deliberate, thoroughly documented
// face that declares `params: []` and `order: []` because the module HAS no
// controls (a gate flip-flop whose alternation lives entirely in the worklet).
// Its own def says it: *"ONE BAND WOULD BE ONE BAND TOO MANY … the faceplate IS
// the jack field."* An empty tile is the honest rendering of a module with
// nothing to render, and `videoOut` is the same shape from the other end —
// `order: []` with a picture.
//
// So emptiness is not the defect. THE DEFECT IS A LANE THAT PROMISES CONTROLS
// AND PAINTS NONE: a face that RANKS something, and then resolves to zero cells
// at the tier the player is looking at. joystick is exactly that — two ranked
// params, both axes of one declared pad, and `laneOrder` makes the anchor
// dock-only while `foldedOrder` removes the partner, so both vanish with no
// glyph to take their place (four `cv` outputs and no audio, so every glyph
// literal resolves `{ kind: 'static' }`, which the dead-glyph clause above
// refuses by name). flipper drops nothing; joystick drops everything it has.
//
// ⚠ THE REAL `joystick` IS PROMOTED NOW (2026-09-01) AND THIS GATE IS WHY IT
// SHIPPED THE WAY IT DID — read the two together. The owner declined widening
// this clause to credit a `tileBody` (the 2026-08-25 no-new-gates ruling makes
// that edit the owner's) and picked the two-ordinary-cells fallback instead:
// joystick's live face declares NO `xyPads`, ranks `pos_x`/`pos_y` as plain
// knob cells the lane really paints, and carries the pad as a `fullViewBody`.
// So the promoted module no longer HAS the shape this clause denies — the
// shape itself, "two ranked params, both axes of one declared pad", lives on
// UNCHANGED in the synthetic `joystick-shaped-fixture` below, which reads
// nothing from the live def and therefore survives the promotion by
// construction. The negative control is permanent; the module was not.
//
// Framing it as the drop also removes the exemption `flipper` would otherwise
// have needed — a strictly better shape than carving out the honest case.
//
// DERIVED, not listed: the subject is `STRICT_FACES`, the predicate reads the
// same `curatedFace` / `laneGlyphFor` the shell reads, and there is no count
// anywhere. An exemption needs a `why` in the TYPE, so `tsc` refuses the bare
// form before this test runs.
describe('module-face lint — every promoted LANE TILE paints something', () => {
  /** A promoted face whose lane tile is legitimately empty. Deny-by-default:
   *  the `why` is required, so an undeclared exemption cannot compile. */
  interface EmptyLaneExemption {
    type: string;
    why: string;
  }
  const EMPTY_LANE_OK: readonly EmptyLaneExemption[] = [];

  /** The lane tiers a player actually sees — `curatedFace`'s non-dock tiers. */
  const LANE_TIERS = ['mini', 'compact', 'full'] as const;

  it('no promoted face RANKS controls the lane then drops entirely', () => {
    const exempt = new Map(EMPTY_LANE_OK.map((e) => [e.type, e.why]));
    const offenders: string[] = [];
    for (const def of allDefs()) {
      if (!STRICT_FACES.has(def.type)) continue;
      if (exempt.has(def.type)) continue;
      // ⚠ A face that ranks NOTHING is not in scope: it promises the lane
      // nothing, so an empty tile is the honest rendering of it. `flipper`
      // (params: []) and `videoOut` (order: [], picture) are both this shape,
      // and both are deliberate. The subject is a face that ranks controls.
      if ((def.face?.order?.length ?? 0) === 0) continue;
      // A glyph fills the tile on its own — the videoOut shape.
      if (laneGlyphFor(def as Parameters<typeof laneGlyphFor>[0]) !== 'none') continue;
      const empty = LANE_TIERS.filter(
        (tier) => (curatedFace(def as FaceDefLike, tier)?.controls.length ?? 0) === 0,
      );
      if (empty.length > 0) {
        offenders.push(
          `${def.type}: face.order ranks ${def.face!.order!.length} control(s), but lane tier(s) `
            + `${empty.join(', ')} resolve to ZERO of them and the module paints no lane glyph — `
            + 'so its tile body is EMPTY while its face claims otherwise. This is the #1974 '
            + 'joystick shape: a face whose only ranked controls are an `xyPads` pair has no lane '
            + 'presence at all, because `laneOrder` makes the pad anchor dock-only and '
            + '`foldedOrder` removes its partner. Either rank a control the lane can paint, give '
            + 'the module a live glyph binding, or do not promote it — a blank tile is worse than '
            + 'the placeholder it replaces.',
        );
      }
    }
    expect(offenders.join('\n'), 'promoted face(s) whose lane drops every ranked control').toBe('');
  });

  // ⚠ ANCHORED: an exemption naming a module that is not promoted is a licence
  // nobody is watching — the module was renamed, un-promoted or deleted and the
  // carve-out silently stopped carving anything out.
  it('ANCHOR: every empty-lane exemption names a promoted module, with a reason', () => {
    for (const e of EMPTY_LANE_OK) {
      expect(STRICT_FACES.has(e.type), `EMPTY_LANE_OK names '${e.type}', which is not promoted`).toBe(true);
      expect(e.why.length, `EMPTY_LANE_OK.${e.type}: an exemption without an argument is a shrug`)
        .toBeGreaterThan(40);
    }
  });

  it('has a subject at all (vacuity control)', () => {
    // Three ways this could be green while measuring nothing: the registry does
    // not load, nothing is promoted, or `curatedFace` returns null for
    // everything. All three fail HERE rather than letting the sweep pass over
    // an empty set.
    const promoted = allDefs().filter((d) => STRICT_FACES.has(d.type));
    expect(promoted.length, 'no promoted def resolved — the registry did not load').toBeGreaterThan(0);
    expect(
      promoted.filter((d) => (curatedFace(d as FaceDefLike, 'full')?.controls.length ?? 0) > 0).length,
      'not one promoted face resolved a single lane control — the derivation is broken, and a '
        + 'broken derivation makes the sweep above vacuously green',
    ).toBeGreaterThan(0);
  });

  // ⚠ NEGATIVE CONTROL, BOTH DIRECTIONS, over the SAME predicate the sweep
  // calls. The positive leg above can only prove "nothing in the tree is
  // empty"; without this, a `curatedFace` that returned a non-empty list for
  // every input would satisfy it while measuring nothing.
  it('NEGATIVE CONTROL: the pad-only (#1974 joystick) shape IS caught', () => {
    // joystick's exact shape: two params, both axes of one declared pad, no
    // audio output and not a video domain — so no glyph either.
    const padOnly = {
      type: 'joystick-shaped-fixture',
      domain: 'audio',
      outputs: [{ id: 'x', type: 'cv' }, { id: 'y', type: 'cv' }],
      params: [{ id: 'pos_x', label: 'X' }, { id: 'pos_y', label: 'Y' }],
      face: { order: ['pos_x', 'pos_y'], glyph: 'none', xyPads: [{ x: 'pos_x', y: 'pos_y' }] },
    } as unknown as FaceDefLike;
    expect(
      laneGlyphFor(padOnly as Parameters<typeof laneGlyphFor>[0]),
      'the fixture must paint no lane glyph, else the sweep would skip it before measuring',
    ).toBe('none');
    for (const tier of LANE_TIERS) {
      expect(
        curatedFace(padOnly, tier)?.controls.length ?? 0,
        `lane tier '${tier}': a pad-only face must resolve to ZERO controls`,
      ).toBe(0);
    }
    // …and the DOCK still has it, which is what makes this a LANE problem
    // rather than a dead control: the pad is reachable, just not at 192 px.
    expect(
      curatedFace(padOnly, 'dock')?.controls.map((c) => c.key),
      'the pad anchor is dock-only, not absent',
    ).toEqual(['pos_x']);
  });

  // ⚠ THE EXCLUSION IS NARROW, AND THIS PROVES IT. "Ranks nothing" is skipped
  // above, so it must be shown that the skip is the flipper shape and not a
  // blanket escape any face could reach by emptying `order` — which would be a
  // gate you can satisfy by deleting the thing it measures.
  it('NEGATIVE CONTROL: "ranks nothing" is the flipper shape, and it is genuinely empty', () => {
    const flipper = allDefs().find((d) => d.type === 'flipper');
    expect(flipper, 'flipper must still exist — this control is anchored to it').toBeTruthy();
    expect(flipper!.face?.order ?? [], 'flipper ranks nothing because it HAS nothing').toEqual([]);
    expect((flipper!.params ?? []).length, 'flipper declares no params at all').toBe(0);
    // …and it really does resolve to an empty lane, which is what makes the
    // skip a judgement about the MODULE rather than a hole in the predicate.
    for (const tier of LANE_TIERS) {
      expect(
        curatedFace(flipper as unknown as FaceDefLike, tier)?.controls.length ?? 0,
        `flipper lane tier '${tier}'`,
      ).toBe(0);
    }
  });

  it('NEGATIVE CONTROL: adding ONE lane-paintable control clears it', () => {
    // The same fixture with a third ranked param — the difference between
    // refused and promotable, and the reason `quadralogical` (eighteen other
    // ranked params) is not this shape.
    const padPlusOne = {
      type: 'joystick-shaped-fixture-plus',
      domain: 'audio',
      outputs: [{ id: 'x', type: 'cv' }],
      params: [{ id: 'pos_x', label: 'X' }, { id: 'pos_y', label: 'Y' }, { id: 'gain', label: 'G' }],
      face: { order: ['pos_x', 'pos_y', 'gain'], glyph: 'none', xyPads: [{ x: 'pos_x', y: 'pos_y' }] },
    } as unknown as FaceDefLike;
    for (const tier of LANE_TIERS) {
      expect(
        curatedFace(padPlusOne, tier)?.controls.length ?? 0,
        `lane tier '${tier}': one non-pad ranked control must reach the lane`,
      ).toBeGreaterThan(0);
    }
  });
});

describe('module-face lint — STRICT_FACES is DERIVED FROM THE ARTIFACT, not floored', () => {
  // ⚠ `STRICT_FACES.size >= 18` IS GONE (2026-08-12, the no-ratchets sweep).
  //
  // WHAT IT PROTECTED: un-promotion. A module quietly deleted from STRICT_FACES
  // drops out of the completeness / dock-parity / rear-totality / momentary
  // bars above and is checked only for consistency — a way to make a red face
  // gate green.
  //
  // WHY A FLOOR WAS THE WRONG SHAPE, and this file said so itself. The deleted
  // comment recorded the number being LEFT AT 18 through face batch 3 because
  // seven concurrent branches would otherwise have collided on one literal —
  // i.e. the construct was already being worked around, with four cards of
  // slack, and `|STRICT_FACES|` was 32 by the time it was removed. A ratchet
  // with 14 free slots is not a ratchet.
  //
  // WHAT CARRIES IT INSTEAD — the same protection, DERIVED, with no slack: a
  // face is a property of the def, so read it off the def. Any module that
  // declares a `face` MUST be promoted. Removing a name from STRICT_FACES while
  // the def still declares its face is now RED, which is the gate-dodge the
  // floor existed for; un-promoting for real means deleting the `face`, which
  // is a large and obvious diff.
  //
  // ⚠ POLICY THIS MAKES EXPLICIT: authoring a `face` IS the promotion. The
  // header prose above still says unpromoted faces 'degrade gracefully while
  // the ratchet rolls out' — measured 2026-08-12, that population is EMPTY: 32
  // defs declare a face and all 32 are in STRICT_FACES. This pins the live
  // state rather than raising the bar.
  /** THE ANCHOR'S PREDICATE, extracted so the negative control below calls the
   *  SAME function rather than a second copy of the same expression. A restated
   *  predicate is how a control ends up proving something adjacent to the check
   *  it is meant to protect. */
  const isUnpromotedFace = (def: FaceDef): boolean => !!def.face && !STRICT_FACES.has(def.type);

  it('every module that declares a `face` is in STRICT_FACES (deny-by-default)', () => {
    const unpromoted = allDefs()
      .filter(isUnpromotedFace)
      .map((def) => def.type)
      .sort();
    expect(
      unpromoted,
      'module(s) declaring a co-located `face` that are not in STRICT_FACES. Authoring a ' +
        'face IS the promotion — add them to strict-faces.ts. (If this went red on a ' +
        'DELETION from STRICT_FACES: that is the un-promotion this replaced the frozen ' +
        'floor to catch. Un-promote by removing the `face`, not the name.)',
    ).toEqual([]);
  });

  it('ANCHORED TO THE ARTIFACT: no STRICT_FACES name lacks a live `face`', () => {
    // The other direction, already covered for completeness at the top of this
    // file ('in STRICT_FACES but has no face'), restated here as a set identity
    // so the pair reads as one claim: STRICT_FACES IS the faced population.
    const faced = new Set(allDefs().filter((d) => d.face).map((d) => d.type));
    expect(
      [...STRICT_FACES].filter((t) => !faced.has(t)).sort(),
      'STRICT_FACES name(s) with no co-located `face` on a live def — delete them',
    ).toEqual([]);
  });

  // ── THE META-DOMAIN PRECURSOR'S NEGATIVE CONTROL ────────────────────────────
  //
  // ⚠ THIS IS THE ONE PLACE THE `face?` FIELD ON `MetaModuleDef` CAN BE PROVEN
  // TO BE READ, AND THE REASON IT NEEDS PROVING IS THAT ITS ABSENCE WAS
  // INVISIBLE FOR THE WHOLE LIFE OF THE FACE SYSTEM.
  //
  // Until `meta/module-registry.ts` grew `face?` (and `controlFamilies?`
  // alongside it — see that file's note), NO meta def could carry a face at
  // all: `svelte-check` refused the property outright. And the anchor two tests
  // up could not notice, because its predicate is `def.face && …` and for a
  // meta def that first term is PERMANENTLY `undefined`. Every meta module was
  // outside the face system, and the deny-by-default gate whose entire job is
  // to catch an un-anchored face read green about all of them — the "would its
  // green run look any different if the answer were 'everything'?" shape,
  // answered "no" for a whole DOMAIN.
  //
  // So a type-only precursor is exactly the failure mode this repo keeps
  // finding: a field nothing reads, certifying nothing. The two legs below are
  // the two halves of "something reads it", driven in BOTH directions off a
  // fixture rather than off the shipped def, so they keep working if matrixMix
  // is ever un-promoted and stay honest if it is not.
  describe('meta domain: the `face?` precursor is READ, not merely declarable', () => {
    /** A meta def shaped exactly like a real one: no ports, no params, and its
     *  only rankable keys are one-member control families — which is the ONLY
     *  shape a meta face can have (see MetaModuleDef.controlFamilies). */
    const metaFixture = {
      type: 'meta-face-fixture',
      domain: 'meta',
      label: 'meta face fixture',
      category: 'tools',
      inputs: [],
      outputs: [],
      params: [],
      controlFamilies: [
        { id: 'fixture-pick', label: 'Fixture pick', kind: 'other', testidPrefix: 'fixture-pick' },
      ],
      face: { order: ['fixture-pick-{n}'], glyph: 'none' },
    } as unknown as FaceDef;

    it('a meta def declaring a `face` REACHES the promotion anchor (it is not filtered out by domain)', () => {
      // The anchor reads `allDefs()`, which concatenates all three registries.
      // The claim is that a META member with a face is VISIBLE there with its
      // face intact — if the concat ever loses the meta registry, or the field
      // is stripped on the way through, this is what says so.
      //
      // ⚠ THIS USED TO BE `toEqual(['matrixMix'])` — a HAND-TYPED ROSTER of
      // which meta defs carry a face, i.e. a population written down by name.
      // It went stale the moment a second meta module was promoted, and it is
      // the construct that AUTO-MERGES CLEANLY AND WRONGLY: two branches each
      // promoting one meta module would each have written a correct two-name
      // list and the merged truth would be three. The claim the leg is really
      // making has two halves, and both are expressible without naming anybody:
      // the meta registry must REACH `allDefs()` with `face` intact (the
      // vacuity legs), and the set that arrives must BE the promoted meta set
      // (derived membership, both directions).
      const metaDefs = allDefs().filter((d) => d.domain === 'meta');
      const metaWithFace = metaDefs.filter((d) => d.face);
      expect(
        metaDefs.length,
        'the LIVE meta registry must reach allDefs() at all — an empty meta slice here makes ' +
          'every leg below vacuous',
      ).toBeGreaterThan(0);
      expect(
        metaWithFace.length,
        'the LIVE meta registry must reach allDefs() CARRYING `face` — if this is empty while a ' +
          'meta def declares a face, the anchor above is blind to the whole domain again',
      ).toBeGreaterThan(0);
      expect(
        metaWithFace.map((d) => d.type).sort(),
        'the meta defs arriving with a `face` must BE the meta defs in STRICT_FACES — a name in ' +
          'one and not the other means the field was stripped on the way through the concat, or ' +
          'promoted without one',
      ).toEqual(metaDefs.filter((d) => STRICT_FACES.has(d.type)).map((d) => d.type).sort());
      for (const d of metaWithFace) {
        expect(d.face?.order.length, `${d.type}: a promoted meta face must rank something`).toBeGreaterThan(0);
      }
    });

    it('NEGATIVE CONTROL, BOTH DIRECTIONS: the anchor PREDICATE fires on an unpromoted meta face and clears on a promoted one', () => {
      // Direction 1 — a meta def with a face and no STRICT_FACES entry is
      // caught. Before the precursor this could not even be expressed: the
      // fixture would not have compiled with `face:` on a meta def, and the
      // predicate's first term would have been undefined for it forever.
      expect(
        isUnpromotedFace(metaFixture),
        'a meta def declaring a `face` but absent from STRICT_FACES MUST be caught by the ' +
          'anchor predicate — if this is false, the anchor is structurally blind to the meta ' +
          'domain and a meta module could ship an un-anchored face',
      ).toBe(true);

      // Direction 2 — the same predicate CLEARS for a meta def that IS
      // promoted, so leg 1 is measuring promotion rather than domain. A control
      // that can only ever return true proves the probe moves, not that it
      // reads the right thing.
      const promoted = { ...metaFixture, type: 'matrixMix' } as unknown as FaceDef;
      expect(
        isUnpromotedFace(promoted),
        'the anchor predicate must CLEAR for a promoted meta def — otherwise leg 1 is ' +
          'reporting "is meta", not "is unpromoted"',
      ).toBe(false);

      // Direction 3 — and it clears for a meta def with NO face, which is every
      // other meta module today. This is the leg that would go red if the
      // precursor were ever implemented as "meta defs are always promoted".
      const faceless = { ...metaFixture, face: undefined } as unknown as FaceDef;
      expect(
        isUnpromotedFace(faceless),
        'a meta def with no `face` is not an unpromoted face — it is an unfaced module',
      ).toBe(false);
    });
  });
});

// ── THE TWO LAYOUT OPT-INS: `face.tabRail` AND `face.panelCaptions` ─────────
//
// Both change how a faceplate is LAID OUT and nothing else: `tabRail: 'fit'`
// makes a rail that is already painted share the faceplate's width in one row,
// and `panelCaptions: false` stops the shell painting a panel cell's registry
// label under the panel. Both are opt-in per face, because every dock faceplate
// has a Linux-authored baseline and a default that moved would move them all.
//
// Three things are held here:
//   1. a declaration that DOES NOTHING is refused (a fitted rail on a face with
//      no rail; no captions on a face with no panel) — the declaration would be
//      a claim about a surface that is not there;
//   2. every adopter is NAMED, with what was accepted and by whom, and the
//      roster equals the set of defs that declare the field, in both directions;
//   3. the shell's one caption site for panels goes through the plan, and the
//      other cell kinds' captions are untouched.
// The pure plans are unit-tested beside their models (dock-tabs-model.test.ts,
// dock-faceplate-model.test.ts); the real DOM is e2e/tests/dock-fitted-tab-rail.spec.ts.

type LayoutOptInField = 'tabRail' | 'panelCaptions';

interface LayoutOptIn {
  type: string;
  field: LayoutOptInField;
  /** Who decided, and their words VERBATIM. */
  ruling: string;
  /** The proposal those words accepted, as it was put to them. Kept apart from
   *  the ruling on purpose: the owner accepted a proposal, they did not write it. */
  proposal: string;
}

const FACE_LAYOUT_OPT_INS: readonly LayoutOptIn[] = [
  {
    type: 'clipplayer',
    field: 'tabRail',
    ruling:
      'Owner, 2026-12-19, of the clip player redesign page and the decisions on it: ' +
      '"i accept all your proposals on that we can build it."',
    proposal:
      'Decision 2 on that page: "Proposed: one fitted row. Needs a small change to the shared ' +
      'tab rail, which today overflows the module even with four tabs."',
  },
  {
    type: 'clipplayer',
    field: 'panelCaptions',
    ruling:
      'Owner, 2026-12-19, of the clip player redesign page and the decisions on it: ' +
      '"i accept all your proposals on that we can build it."',
    proposal:
      'The build plan on that page, under "Shell": "Two small shared changes: a fitted tab ' +
      'rail, and a way for a module to drop the generic panel captions ("the launch grid")."',
  },
];

/** A layout opt-in declared where it can do nothing, or with a value the shell
 *  does not read. Pure (`panelKeys` is injected so the controls can drive it). */
function layoutOptInProblems(def: FaceDef, panelKeys: ReadonlySet<string>): string[] {
  const face = def.face;
  if (!face) return [];
  const out: string[] = [];
  const rail: unknown = face.tabRail;
  if (rail !== undefined) {
    if (rail !== 'fit') {
      out.push(`${def.type}: face.tabRail = ${JSON.stringify(rail)} — the only value the shell reads is 'fit'`);
    }
    // The SAME question DockFullView asks: the post-hero bands, through dockTabPlan.
    const plan = dockFacePlan(def as unknown as FaceDefLike);
    const bands = plan ? heroFacePlan(def as unknown as FaceplateDefLike, plan).bands : null;
    const tabs = dockTabPlan(bands, 'dock-full', def as unknown as FaceplateDefLike);
    if (!dockTabRailFit(tabs, { face: { tabRail: 'fit' } })) {
      out.push(
        `${def.type}: face.tabRail is declared on a face with NO tab rail (${bands?.length ?? 0} ` +
          `bands, under DOCK_TAB_MIN_BANDS, and no face.tabbed) — it lays out a rail and cannot ` +
          `create one. Remove it.`,
      );
    }
  }
  const caps: unknown = face.panelCaptions;
  if (caps !== undefined) {
    if (caps !== false) {
      out.push(
        `${def.type}: face.panelCaptions = ${JSON.stringify(caps)} — the only legal value is false ` +
          `(captions painted is the default; say nothing).`,
      );
    }
    if (!face.order.some((k) => panelKeys.has(k))) {
      out.push(
        `${def.type}: face.panelCaptions is declared on a face with NO panel cell — there is no ` +
          `caption for it to remove. Remove it.`,
      );
    }
  }
  return out;
}

describe('module-face lint — LAYOUT OPT-INS (face.tabRail / face.panelCaptions)', () => {
  const declared = (): string[] =>
    allDefs()
      .flatMap((d) => [
        d.face?.tabRail !== undefined ? `${d.type}:tabRail` : null,
        d.face?.panelCaptions !== undefined ? `${d.type}:panelCaptions` : null,
      ])
      .filter((x): x is string => x !== null)
      .sort();

  it('no face declares a layout opt-in where it does nothing', () => {
    const problems = allDefs().flatMap((d) => layoutOptInProblems(d, new Set(panelCellKeys(d.type))));
    expect(problems.join('\n')).toBe('');
  });

  it('THE ROSTER: the defs that declare one ARE the named adopters, in both directions', () => {
    // A def that declares one with no entry took a layout change nobody
    // accepted for it; an entry whose def no longer declares it is a licence
    // waiting for whatever takes its name next. One set identity covers both.
    expect(
      declared(),
      'the set of (module, field) layout opt-ins in the registry differs from FACE_LAYOUT_OPT_INS. ' +
        'Declared without an entry: add one that quotes who accepted it. Entry without a ' +
        'declaration: delete it.',
    ).toEqual(FACE_LAYOUT_OPT_INS.map((e) => `${e.type}:${e.field}`).sort());
  });

  it('every entry quotes a ruling and the proposal it accepted, and names a real faced module', () => {
    const types = new Set(allDefs().filter((d) => d.face).map((d) => d.type));
    for (const e of FACE_LAYOUT_OPT_INS) {
      expect(types.has(e.type), `${e.type}: not a registered module with a face`).toBe(true);
      expect(e.ruling, `${e.type}.${e.field}: the ruling must QUOTE the words used`).toMatch(/["“”]/);
      expect(e.ruling.trim().length, `${e.type}.${e.field}: ruling`).toBeGreaterThan(40);
      expect(e.proposal, `${e.type}.${e.field}: the proposal must be quoted`).toMatch(/["“”]/);
      expect(e.proposal.trim().length, `${e.type}.${e.field}: proposal`).toBeGreaterThan(40);
    }
  });

  it('the fields are read through their ONE reader each — the roster and the shell agree', () => {
    // `declared()` above reads the raw keys; the shell reads these two
    // functions. If they ever disagreed, a face could be on the roster and
    // not fitted, or fitted and not on it.
    for (const d of allDefs()) {
      if (!d.face) continue;
      expect(faceDropsPanelCaptions(d as unknown as FaceplateDefLike), `${d.type} panelCaptions`).toBe(
        d.face.panelCaptions !== undefined,
      );
      const plan = dockFacePlan(d as unknown as FaceDefLike);
      const bands = plan ? heroFacePlan(d as unknown as FaceplateDefLike, plan).bands : null;
      const tabs = dockTabPlan(bands, 'dock-full', d as unknown as FaceplateDefLike);
      expect(dockTabRailFit(tabs, d as unknown as FaceplateDefLike), `${d.type} tabRail`).toBe(
        d.face.tabRail !== undefined,
      );
    }
  });

  it('NEGATIVE CONTROL: each refusal fires on a fixture, and a sound declaration passes', () => {
    const panelKey = 'synthetic-panel-{n}';
    const panelKeys = new Set([panelKey]);
    const base = {
      type: 'layout-opt-in-fixture',
      params: [],
      controlFamilies: [
        { id: 'synthetic-panel', label: 'panel' },
        { id: 'synthetic-row', label: 'row' },
      ],
    };
    const pages = [
      { id: 'a', label: 'a', controls: [panelKey] },
      { id: 'b', label: 'b', controls: ['synthetic-row-{n}'] },
    ];
    const order = [panelKey, 'synthetic-row-{n}'];

    // Sound: railed (forced) and holds a panel.
    const sound = {
      ...base,
      face: { order, pages, tabbed: true, tabRail: 'fit', panelCaptions: false },
    } as unknown as FaceDef;
    expect(layoutOptInProblems(sound, panelKeys)).toEqual([]);

    // A fitted rail on a face with no rail: two bands, no `tabbed`.
    const noRail = { ...base, face: { order, pages, tabRail: 'fit' } } as unknown as FaceDef;
    const railProblems = layoutOptInProblems(noRail, panelKeys);
    expect(railProblems).toHaveLength(1);
    expect(railProblems[0]).toContain('NO tab rail');

    // No captions on a face with no panel cell (the same keys, none registered as a panel).
    const noPanel = { ...base, face: { order, pages, panelCaptions: false } } as unknown as FaceDef;
    const capProblems = layoutOptInProblems(noPanel, new Set());
    expect(capProblems).toHaveLength(1);
    expect(capProblems[0]).toContain('NO panel cell');

    // Values the shell does not read.
    const wrong = {
      ...base,
      face: { order, pages, tabbed: true, tabRail: 'two-rows', panelCaptions: true },
    } as unknown as FaceDef;
    const wrongProblems = layoutOptInProblems(wrong, panelKeys).join('\n');
    expect(wrongProblems).toContain("the only value the shell reads is 'fit'");
    expect(wrongProblems).toContain('the only legal value is false');

    // And a face that declares neither is silent, whatever else it is.
    const plain = { ...base, face: { order, pages } } as unknown as FaceDef;
    expect(layoutOptInProblems(plain, panelKeys)).toEqual([]);
  });

  describe('the shell — one caption site for panels, read from SOURCE', () => {
    const SHELL = () =>
      readFileSync(fileURLToPath(new URL('../modules/ModuleShell.svelte', import.meta.url)), 'utf8');
    /** The panel branch of `controlCell`: from its `{:else if}` to the next branch. */
    const panelBranch = (src: string): string => {
      const start = src.indexOf("{:else if cell?.kind === 'panel'}");
      const end = src.indexOf('{:else}', start);
      return start < 0 || end < 0 ? '' : src.slice(start, end);
    };

    it('the panel cell is named by panelCaptionPlan: a caption OR an accessible name', () => {
      const branch = panelBranch(SHELL());
      expect(branch, 'the panel branch was not found — this probe is blind').not.toBe('');
      expect(branch).toMatch(/panelCaptionPlan\(\s*def as FaceplateDefLike \| undefined,\s*cell\.label,\s*faceplateView\s*\)/);
      expect(branch).toContain("role={naming.ariaLabel ? 'group' : undefined}");
      expect(branch).toContain('aria-label={naming.ariaLabel ?? undefined}');
      expect(branch).toContain('{#if naming.caption}<span class="cell-cap">{naming.caption}</span>{/if}');
      // The unconditional form it replaced must not come back beside it.
      expect(branch).not.toContain('{#if faceplateView}<span class="cell-cap">');
    });

    it('ONLY panel cells: the selector and entry captions still paint for every face', () => {
      const src = SHELL();
      expect(src.split('panelCaptionPlan(').length - 1, 'call sites of the plan').toBe(1);
      const rest = src.replace(panelBranch(src), '');
      expect(
        rest.split('{#if faceplateView}<span class="cell-cap">').length - 1,
        'the other cell kinds\' captions are their controls\' only names; this option does not reach them',
      ).toBe(2);
    });

    it('NEGATIVE CONTROL: the probe sees the old unconditional caption', () => {
      const old =
        "{:else if cell?.kind === 'panel'}<div class=\"kcol ms-cell-panel\"><Panel nodeId={id} />" +
        '{#if faceplateView}<span class="cell-cap">{cell.label}</span>{/if}</div>{:else}';
      expect(panelBranch(old)).toContain('{#if faceplateView}<span class="cell-cap">');
      expect(panelBranch(old)).not.toContain('panelCaptionPlan(');
    });
  });
});

