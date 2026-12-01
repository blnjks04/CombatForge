/**
 * Baseline evaluator (pure, deterministic): holds a move, a combo route or a whole weapon against
 * its resolved profile and says, per metric, whether the number is inside the target range, how far
 * off it is and which authored field to change in which direction.
 *
 * Every value comes from the shared libs with the geometry-free contacts (`predictContacts`), so it
 * is the number the inspector badges, the combo route panel, the validator and the Balance Sim show:
 *
 * | metric            | value                                                                        |
 * |-------------------|------------------------------------------------------------------------------|
 * | startup           | first predicted contact frame (0-based = frames before the hit)               |
 * | active            | `getPhaseLength(move, 'active')`; range max × number of contacts             |
 * | recovery          | `getPhaseLength(move, 'recovery')`                                            |
 * | total             | `totalFrames`                                                                 |
 * | hitstopAttacker/Victim | `resolveHitstop(move, feel)` (× FeelOptions.hitstopScale: what the player feels) |
 * | hitstopSplit      | victim − attacker hitstop                                                     |
 * | hitstun/blockstun | `resolveHitReaction(move)`                                                    |
 * | advantageOnHit    | `computeFrameAdvantage` on hit: after the earliest cancel (`advantageOnCancel`, else the end), outright for launcher / finisher — the feel recipes' own measure |
 * | advantageOnBlock  | on block at the end of the move                                               |
 * | hitConfirm        | `computeHitConfirm(...).hitOnlyWindowTicks` (n/a without an on_hit follow-up) |
 * | knockback         | `hitReaction.knockbackMeters`                                                 |
 * | reactionType      | `hitReaction.type`                                                            |
 * | realTicks         | `computeRealTime(move, predictContacts(move), {feel}).realTicks`              |
 * | hitShake          | resolved victim shake amplitude (authored hitstop only)                       |
 * | cueSwing          | max intensity of frame-triggered `sfx_swing` cues at or before the contact    |
 * | cueImpact         | max intensity of on_hit `sfx_impact` (else on_hit `vfx_spark` / `hit_flash`)   |
 * | cueShake          | max intensity of `camera_shake` on_hit (or frame-triggered at/after contact)  |
 * | cueAccent         | distinct on_hit accent kinds (hit_flash, screen_flash, fov_kick, rumble, slow_mo) |
 *
 * Status per metric: `pass`, `fail` (value outside the range), `missing` (the move lacks the v3 data
 * the metric needs — no authored hit reaction → advantage is never invented, ARCHITECTURE §11.2), or
 * `n/a` (not applicable: no on_hit follow-up to confirm, a cue the role does not require, ...).
 * Verdict: `fail` if any metric fails, else `incomplete` if any is missing, else `pass`; a move
 * that cannot hit is `n/a`.
 */
import type {
  BaselineHitTargets,
  BaselineRange,
  BaselineRole,
  CombatProject,
  FeedbackCue,
  FeedbackCueType,
  FeelOptions,
  HitReactionType,
  MoveData,
  WeaponArchetype,
} from '../../types/combat';
import { computeMoveOutput, findLink, getLinkStartFrame } from '../combatMath';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../feelDefaults';
import { computeRealTime, predictContacts } from '../feelTimeline';
import { classifyLink, computeFrameAdvantage, computeHitConfirm, type LinkKind } from '../frameAdvantage';
import { getCueTrigger, resolveFeelOptions, resolveHitReaction, resolveHitstop } from '../hitFeel';
import { getPhaseLength } from '../phaseEdit';
import { isAttack } from '../../features/lab/labMetrics';
import { type BaselineOverride, type ResolvedBaseline, resolveBaseline } from './profiles';
import { type RoleSource, inferMoveRole } from './roles';

export type MoveMetric =
  | 'startup'
  | 'active'
  | 'recovery'
  | 'total'
  | 'hitstopAttacker'
  | 'hitstopVictim'
  | 'hitstopSplit'
  | 'hitstun'
  | 'blockstun'
  | 'advantageOnHit'
  | 'advantageOnBlock'
  | 'hitConfirm'
  | 'knockback'
  | 'reactionType'
  | 'realTicks'
  | 'hitShake'
  | 'cueSwing'
  | 'cueImpact'
  | 'cueShake'
  | 'cueAccent';

export type RouteMetric = 'links' | 'hitstopRise' | 'hitstopPeak' | 'damageRise' | 'reactionPeak' | 'ticksPerAttack';
export type BaselineMetric = MoveMetric | RouteMetric;

export const MOVE_METRICS: readonly MoveMetric[] = [
  'startup',
  'active',
  'recovery',
  'total',
  'hitstopAttacker',
  'hitstopVictim',
  'hitstopSplit',
  'hitstun',
  'blockstun',
  'advantageOnHit',
  'advantageOnBlock',
  'hitConfirm',
  'knockback',
  'reactionType',
  'realTicks',
  'hitShake',
  'cueSwing',
  'cueImpact',
  'cueShake',
  'cueAccent',
];

export type MetricStatus = 'pass' | 'fail' | 'missing' | 'n/a';
export type Verdict = 'pass' | 'fail' | 'incomplete' | 'n/a';

export interface MetricFix {
  /** Authored fields to change (MoveData paths, e.g. `hitReaction.hitstunFrames`, `windows[startup]`). */
  fields: string[];
  direction: 'increase' | 'decrease' | 'set' | 'add';
  /** One line for the agent: what to do, with the amount. */
  hint: string;
}

export interface MetricResult {
  metric: BaselineMetric;
  /** f = 60 Hz frames, ticks = 60 Hz real ticks, m = meters, x = ratio, '' = intensity / count / enum. */
  unit: 'f' | 'ticks' | 'm' | 'x' | '';
  value: number | string | null;
  min: number | null;
  max: number | null;
  /** Enum metrics (reactionType): allowed values. */
  allowed?: string[];
  status: MetricStatus;
  pass: boolean;
  /** Change needed to reach the range: add this to `value` (+ = increase, − = decrease); 0 inside; null when not numeric / not measurable. */
  delta: number | null;
  fix?: MetricFix;
  /** Extra context (why n/a, how the value was measured). */
  note?: string;
}

export interface EvaluationCounts {
  pass: number;
  fail: number;
  missing: number;
  na: number;
}

export interface MoveEvaluation {
  moveId: string;
  moveName: string;
  weaponId: string | null;
  role: BaselineRole | null;
  roleSource: RoleSource | 'override';
  profileId: string;
  intensity: number;
  tempo: number;
  verdict: Verdict;
  counts: EvaluationCounts;
  /** Metric ids that fail / are missing, in table order. */
  failing: BaselineMetric[];
  missing: BaselineMetric[];
  metrics: MetricResult[];
  note?: string;
}

export interface EvaluateOptions extends BaselineOverride {
  /** Evaluate the move in this role instead of the inferred one. */
  role?: BaselineRole;
  /** Hit-confirm minimum (default: the profile's, i.e. 13 f). */
  humanReactionFrames?: number;
  /** FeelOptions to resolve hitstop with (default: the project's). */
  feel?: FeelOptions;
}

// ------------------------------------------------------------------------------------ helpers

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(r3(v)));
const signed = (v: number) => (v > 0 ? `+${fmt(v)}` : fmt(v));

function inRange(v: number, rg: BaselineRange): boolean {
  return (rg[0] === null || v >= rg[0] - 1e-9) && (rg[1] === null || v <= rg[1] + 1e-9);
}

/** Amount to add to `v` to reach `rg` (0 inside). */
function deltaTo(v: number, rg: BaselineRange): number {
  if (rg[0] !== null && v < rg[0]) return r3(rg[0] - v);
  if (rg[1] !== null && v > rg[1]) return r3(rg[1] - v);
  return 0;
}

function rangeText(rg: BaselineRange): string {
  return `[${rg[0] ?? '−∞'}, ${rg[1] ?? '∞'}]`;
}

function counts(ms: readonly MetricResult[]): EvaluationCounts {
  const c: EvaluationCounts = { pass: 0, fail: 0, missing: 0, na: 0 };
  for (const m of ms) {
    if (m.status === 'pass') c.pass++;
    else if (m.status === 'fail') c.fail++;
    else if (m.status === 'missing') c.missing++;
    else c.na++;
  }
  return c;
}

function verdictOf(c: EvaluationCounts): Verdict {
  if (c.fail > 0) return 'fail';
  if (c.missing > 0) return 'incomplete';
  if (c.pass > 0) return 'pass';
  return 'n/a';
}

type FixFn = (delta: number) => MetricFix;

/** A numeric metric: pass / fail, delta, fix for the failing direction. */
function numeric(metric: BaselineMetric, unit: MetricResult['unit'], value: number, rg: BaselineRange, fix: FixFn, note?: string): MetricResult {
  const pass = inRange(value, rg);
  const delta = deltaTo(value, rg);
  const res: MetricResult = { metric, unit, value: r3(value), min: rg[0], max: rg[1], status: pass ? 'pass' : 'fail', pass, delta };
  if (!pass) res.fix = fix(delta);
  if (note) res.note = note;
  return res;
}

function missing(metric: BaselineMetric, unit: MetricResult['unit'], rg: BaselineRange | null, fix: MetricFix, note?: string): MetricResult {
  const res: MetricResult = { metric, unit, value: null, min: rg?.[0] ?? null, max: rg?.[1] ?? null, status: 'missing', pass: false, delta: null, fix };
  if (note) res.note = note;
  return res;
}

function na(metric: BaselineMetric, unit: MetricResult['unit'], rg: BaselineRange | null, note: string, value: number | string | null = null): MetricResult {
  return { metric, unit, value, min: rg?.[0] ?? null, max: rg?.[1] ?? null, status: 'n/a', pass: true, delta: null, note };
}

const dir = (d: number): 'increase' | 'decrease' => (d > 0 ? 'increase' : 'decrease');
const lengthen = (d: number) => (d > 0 ? `lengthen by ${d} f` : `shorten by ${-d} f`);

function phaseFix(phase: 'startup' | 'active' | 'recovery', extra?: string): FixFn {
  return (d) => ({
    fields: [`windows[${phase}]`, ...(phase === 'recovery' ? ['totalFrames'] : ['hitboxes[].startFrame', 'hitboxes[].endFrame'])],
    direction: dir(d),
    hint: `${lengthen(d)} the ${phase} phase (ripple edit: resizePhase(move, '${phase}', ${signed(d)}) keeps every later range in place)${extra ? `; ${extra}` : ''}`,
  });
}

const REACTION_RANK: Record<HitReactionType, number> = { none: 0, flinch: 1, stagger: 2, launch: 3, knockdown: 3 };
const IMPACT_TYPES: readonly FeedbackCueType[] = ['sfx_impact', 'vfx_spark', 'hit_flash'];
const ACCENT_TYPES: readonly FeedbackCueType[] = ['hit_flash', 'screen_flash', 'fov_kick', 'rumble', 'slow_mo'];
const OUTRIGHT_ROLES: readonly BaselineRole[] = ['launcher', 'finisher'];

const maxIntensity = (cs: readonly FeedbackCue[]) => (cs.length ? Math.max(...cs.map((c) => c.intensity)) : null);

// ------------------------------------------------------------------------------------ move

interface MoveContext {
  move: MoveData;
  role: BaselineRole;
  t: BaselineHitTargets;
  feel: FeelOptions;
  human: number;
}

function hitstopFix(ctx: MoveContext, side: 'attacker' | 'victim'): FixFn {
  return (d) => {
    const authored = !!ctx.move.hitstop;
    const scale = ctx.feel.hitstopScale;
    const field = authored ? `hitstop.${side}Frames` : 'hitstop (author it; legacy hitstopFrames applies to both sides)';
    const scaled = scale !== 1 && scale > 0 ? ` (resolved = authored × hitstopScale ${fmt(scale)}: change the authored value by ≈${signed(Math.round(d / scale))})` : '';
    return {
      fields: authored ? [`hitstop.${side}Frames`] : ['hitstop', 'hitstopFrames'],
      direction: dir(d),
      hint: `${d > 0 ? 'raise' : 'lower'} ${field} by ${Math.abs(d)} f${scaled}`,
    };
  };
}

function evaluateFrameData(ctx: MoveContext, out: MetricResult[]): void {
  const { move, t } = ctx;
  const contacts = predictContacts(move);
  const hits = Math.max(1, contacts.length);
  const startup = contacts.length ? contacts[0].frame : 0;
  if (t.startup) out.push(numeric('startup', 'f', startup, t.startup, phaseFix('startup', 'the first hit lands on the first active / hitbox frame')));
  if (t.active) {
    const rg: BaselineRange = [t.active[0], t.active[1] === null ? null : t.active[1] * hits];
    out.push(numeric('active', 'f', getPhaseLength(move, 'active'), rg, phaseFix('active'), hits > 1 ? `${hits} contacts: max × ${hits}` : undefined));
  }
  if (t.recovery) out.push(numeric('recovery', 'f', getPhaseLength(move, 'recovery'), t.recovery, phaseFix('recovery')));
  if (t.total)
    out.push(
      numeric('total', 'f', Math.round(move.totalFrames), t.total, (d) => ({
        fields: ['windows[recovery]', 'totalFrames'],
        direction: dir(d),
        hint: `${lengthen(d)} the move: resize the recovery phase (resizePhase(move, 'recovery', ${signed(d)})) or the startup, not totalFrames alone`,
      })),
    );
}

function evaluateHitstop(ctx: MoveContext, out: MetricResult[]): void {
  const { move, t, feel } = ctx;
  const hs = resolveHitstop(move, feel);
  if (t.hitstopAttacker) out.push(numeric('hitstopAttacker', 'f', hs.attackerFrames, t.hitstopAttacker, hitstopFix(ctx, 'attacker')));
  if (t.hitstopVictim) out.push(numeric('hitstopVictim', 'f', hs.victimFrames, t.hitstopVictim, hitstopFix(ctx, 'victim')));
  if (t.hitstopSplit)
    out.push(
      numeric('hitstopSplit', 'f', hs.victimFrames - hs.attackerFrames, t.hitstopSplit, (d) => ({
        fields: ['hitstop.victimFrames', 'hitstop.attackerFrames'],
        direction: dir(d),
        hint: d > 0 ? `the victim must hold at least as long as the attacker: raise hitstop.victimFrames by ${d} f (or lower attackerFrames)` : `lower hitstop.victimFrames by ${-d} f: the victim hangs too long after the attacker moves on`,
      })),
    );
  if (t.hitShake) {
    if (!hs.authored)
      out.push(
        missing('hitShake', 'm', t.hitShake, { fields: ['hitstop'], direction: 'add', hint: `author move.hitstop with shakeAmplitude in ${rangeText(t.hitShake)} m (legacy hitstop has no hit shake)` }),
      );
    else
      out.push(
        numeric('hitShake', 'm', hs.shakeAmplitude, t.hitShake, (d) => ({
          fields: ['hitstop.shakeAmplitude'],
          direction: dir(d),
          hint: `${d > 0 ? 'raise' : 'lower'} hitstop.shakeAmplitude by ${fmt(Math.abs(d))} m (resolved × FeelOptions.shakeScale ${fmt(feel.shakeScale)})`,
        })),
      );
  }
}

function evaluateReaction(ctx: MoveContext, out: MetricResult[]): void {
  const { move, t, role, feel, human } = ctx;
  const rx = resolveHitReaction(move);
  const recipeHint = `author move.hitReaction (feel recipe '${roleRecipeId(role)}' writes one)`;
  const noRx = (metric: MoveMetric, unit: MetricResult['unit'], rg: BaselineRange | undefined | null) =>
    missing(metric, unit, rg ?? null, { fields: ['hitReaction'], direction: 'add', hint: recipeHint }, 'no authored hit reaction: never invented (ARCHITECTURE §11.2)');

  if (t.hitstun) {
    if (!rx) out.push(noRx('hitstun', 'f', t.hitstun));
    else
      out.push(
        numeric('hitstun', 'f', rx.hitstunFrames, t.hitstun, (d) => ({
          fields: ['hitReaction.hitstunFrames'],
          direction: dir(d),
          hint:
            d > 0
              ? `raise hitReaction.hitstunFrames by ${d} f`
              : `lower hitReaction.hitstunFrames by ${-d} f; if advantageOnHit then drops below its range, open an on_hit attack_cancel earlier instead of keeping the stun long`,
        })),
      );
  }
  if (t.blockstun) {
    if (!rx) out.push(noRx('blockstun', 'f', t.blockstun));
    else
      out.push(
        numeric('blockstun', 'f', rx.blockstunFrames, t.blockstun, (d) => ({
          fields: ['hitReaction.blockstunFrames'],
          direction: dir(d),
          hint: `${d > 0 ? 'raise' : 'lower'} hitReaction.blockstunFrames by ${Math.abs(d)} f`,
        })),
      );
  }
  const adv = computeFrameAdvantage(move, { feel });
  if (t.advantageOnHit) {
    const outright = OUTRIGHT_ROLES.includes(role);
    const h = adv.onHit;
    if (!rx || !h || h.advantage === null) out.push(noRx('advantageOnHit', 'f', t.advantageOnHit));
    else {
      const usesCancel = !outright && h.advantageOnCancel !== null;
      const v = usesCancel ? (h.advantageOnCancel as number) : h.advantage;
      const how = outright ? 'outright (end of move, no cancel)' : usesCancel ? `after the earliest cancel (frame ${h.cancelFrame})` : 'at the end of the move (no cancel on hit)';
      out.push(
        numeric(
          'advantageOnHit',
          'f',
          v,
          t.advantageOnHit,
          (d) => ({
            fields: ['hitReaction.hitstunFrames', 'windows[attack_cancel]'],
            direction: dir(d),
            hint:
              d > 0
                ? `+${d} f needed: raise hitReaction.hitstunFrames by ${d} (advantage is linear in hitstun)${outright ? '' : ', or open an on_hit cancel window earlier'}`
                : `${d} f: lower hitReaction.hitstunFrames by ${-d}${outright ? '' : ' or start the cancel window later'}`,
          }),
          how,
        ),
      );
    }
  }
  if (t.advantageOnBlock) {
    const b = adv.onBlock;
    if (!rx || !b || b.advantage === null) out.push(noRx('advantageOnBlock', 'f', t.advantageOnBlock));
    else
      out.push(
        numeric('advantageOnBlock', 'f', b.advantage, t.advantageOnBlock, (d) => ({
          fields: ['hitReaction.blockstunFrames', 'windows[recovery]'],
          direction: dir(d),
          hint:
            d > 0
              ? `too punishable: raise hitReaction.blockstunFrames by ${d} or shorten the recovery by ${d} f`
              : `too safe on block: lower hitReaction.blockstunFrames by ${-d} or lengthen the recovery by ${-d} f`,
        }), 'end of move on block'),
      );
  }
  if (t.hitConfirm) {
    const rg: BaselineRange = [ctx.human ?? t.hitConfirm[0], t.hitConfirm[1]];
    const hc = computeHitConfirm(move, { feel, humanReactionFrames: human });
    if (hc.hitOnlyWindowTicks === null) out.push(na('hitConfirm', 'ticks', rg, 'no on_hit-gated follow-up to confirm into'));
    else
      out.push(
        numeric('hitConfirm', 'ticks', hc.hitOnlyWindowTicks, rg, (d) => ({
          fields: ['windows[attack_cancel].endFrame', 'nextCombos[].cancelFrame'],
          direction: dir(d),
          hint: d > 0 ? `extend the on_hit cancel window's end by ${d} f (human reaction ${rg[0]} f)` : `shorten the on_hit cancel window by ${-d} f`,
        })),
      );
  }
  if (t.knockback) {
    if (!rx) out.push(noRx('knockback', 'm', t.knockback));
    else
      out.push(
        numeric('knockback', 'm', rx.knockbackMeters, t.knockback, (d) => ({
          fields: ['hitReaction.knockbackMeters'],
          direction: dir(d),
          hint: `${d > 0 ? 'raise' : 'lower'} hitReaction.knockbackMeters by ${fmt(Math.abs(d))} m`,
        })),
      );
  }
  if (t.reactionTypes && t.reactionTypes.length) {
    const allowed = [...t.reactionTypes];
    if (!rx) out.push({ ...noRx('reactionType', '', null), allowed });
    else {
      const pass = allowed.includes(rx.type);
      const res: MetricResult = { metric: 'reactionType', unit: '', value: rx.type, min: null, max: null, allowed, status: pass ? 'pass' : 'fail', pass, delta: null };
      if (!pass) res.fix = { fields: ['hitReaction.type'], direction: 'set', hint: `set hitReaction.type to ${allowed.join(' or ')} (a ${role} ${allowed.length > 1 ? 'reads as one of these' : `is a ${allowed[0]}`})` };
      out.push(res);
    }
  }
}

function evaluateRealTime(ctx: MoveContext, out: MetricResult[]): void {
  const { move, t, feel } = ctx;
  if (!t.realTicks) return;
  const rt = computeRealTime(move, predictContacts(move), { feel });
  out.push(
    numeric(
      'realTicks',
      'ticks',
      rt.realTicks,
      t.realTicks,
      (d) => ({
        fields: ['totalFrames', 'hitstop', 'feedbackCues[slow_mo]'],
        direction: dir(d),
        hint: `${d > 0 ? 'longer' : 'shorter'} by ${Math.abs(d)} ticks: change the recovery (frames) first, then hitstop / slow-mo`,
      }),
      `${rt.frames} f + ${rt.hitstopTicks} stop + ${rt.slowMoTicks} slow-mo`,
    ),
  );
}

function evaluateCues(ctx: MoveContext, out: MetricResult[]): void {
  const { move, t, role } = ctx;
  const cues = move.feedbackCues ?? [];
  const contacts = predictContacts(move);
  const F = contacts.length ? contacts[0].frame : 0;
  const onHit = (c: FeedbackCue) => getCueTrigger(c) === 'on_hit';
  const intensityFix = (metric: string, type: FeedbackCueType, rg: BaselineRange): FixFn => (d) => ({
    fields: [`feedbackCues[${type}].intensity`],
    direction: dir(d),
    hint: `${d > 0 ? 'raise' : 'lower'} the ${metric} cue (${type}) intensity by ${fmt(Math.abs(d))} into ${rangeText(rg)}`,
  });

  if (t.cueSwing) {
    const v = maxIntensity(cues.filter((c) => c.type === 'sfx_swing' && getCueTrigger(c) === 'frame' && c.frame <= F));
    if (v === null)
      out.push({
        metric: 'cueSwing',
        unit: '',
        value: null,
        min: t.cueSwing[0],
        max: t.cueSwing[1],
        status: 'fail',
        pass: false,
        delta: null,
        fix: { fields: ['feedbackCues'], direction: 'add', hint: `add an sfx_swing cue (trigger frame) at frame ${Math.max(0, F - 3)}, intensity ${t.cueSwing[0] ?? 0.5}–${t.cueSwing[1] ?? 1}: the anticipation before the hit` },
      });
    else out.push(numeric('cueSwing', '', v, t.cueSwing, intensityFix('swing', 'sfx_swing', t.cueSwing)));
  }
  if (t.cueImpact) {
    const sfx = cues.filter((c) => c.type === 'sfx_impact' && onHit(c));
    const v = maxIntensity(sfx.length ? sfx : cues.filter((c) => IMPACT_TYPES.includes(c.type) && onHit(c)));
    if (v === null) {
      const onFrame = cues.filter((c) => IMPACT_TYPES.includes(c.type) && getCueTrigger(c) === 'frame');
      out.push({
        metric: 'cueImpact',
        unit: '',
        value: null,
        min: t.cueImpact[0],
        max: t.cueImpact[1],
        status: 'fail',
        pass: false,
        delta: null,
        fix: onFrame.length
          ? { fields: onFrame.map((c) => `feedbackCues[${c.id}].trigger`), direction: 'set', hint: `switch the impact cue trigger from frame to on_hit (${onFrame.map((c) => c.id).join(', ')}): a frame impact also plays on a whiff (Lab checklist impact_on_frame_trigger)` }
          : { fields: ['feedbackCues'], direction: 'add', hint: `add an sfx_impact cue with trigger on_hit, intensity ${t.cueImpact[0] ?? 0.7}–${t.cueImpact[1] ?? 1}` },
      });
    } else out.push(numeric('cueImpact', '', v, t.cueImpact, intensityFix('impact', 'sfx_impact', t.cueImpact)));
  }
  if (t.cueShake) {
    const v = maxIntensity(cues.filter((c) => c.type === 'camera_shake' && (onHit(c) || (getCueTrigger(c) === 'frame' && c.frame >= F))));
    if (v === null)
      out.push({
        metric: 'cueShake',
        unit: '',
        value: null,
        min: t.cueShake[0],
        max: t.cueShake[1],
        status: 'fail',
        pass: false,
        delta: null,
        fix: { fields: ['feedbackCues'], direction: 'add', hint: `a ${role} needs a camera_shake cue on_hit, intensity ${rangeText(t.cueShake)}` },
      });
    else out.push(numeric('cueShake', '', v, t.cueShake, intensityFix('camera shake', 'camera_shake', t.cueShake)));
  }
  if (t.cueAccent) {
    const kinds = new Set(cues.filter((c) => ACCENT_TYPES.includes(c.type) && onHit(c)).map((c) => c.type));
    out.push(
      numeric('cueAccent', '', kinds.size, t.cueAccent, (d) => ({
        fields: ['feedbackCues'],
        direction: d > 0 ? 'add' : 'decrease',
        hint: d > 0 ? `add ${d} on_hit accent cue kind(s): hit_flash, screen_flash, fov_kick, rumble or slow_mo` : `remove ${-d} accent cue kind(s)`,
      }), kinds.size ? [...kinds].join(', ') : 'none'),
    );
  }
}

function roleRecipeId(role: BaselineRole): string {
  return { opener: 'light', followup: 'medium', heavy: 'heavy', launcher: 'launcher', finisher: 'finisher', multi: 'multi' }[role];
}

/** Evaluate one move against already-resolved targets (no project lookups). */
export function evaluateMoveAgainst(
  move: MoveData,
  role: BaselineRole | null,
  resolved: ResolvedBaseline,
  opts: { feel?: FeelOptions; humanReactionFrames?: number; roleSource?: MoveEvaluation['roleSource'] } = {},
): MoveEvaluation {
  const base = {
    moveId: move.id,
    moveName: move.name,
    weaponId: resolved.weaponId,
    role,
    roleSource: opts.roleSource ?? 'override',
    profileId: resolved.profileId,
    intensity: resolved.tuning.intensity,
    tempo: resolved.tuning.tempo,
  } as const;
  if (role === null || !isAttack(move)) {
    return { ...base, role: null, verdict: 'n/a', counts: { pass: 0, fail: 0, missing: 0, na: 0 }, failing: [], missing: [], metrics: [], note: 'the move cannot hit (movement / cancel move): no hit targets' };
  }
  const t = resolved.profile.roles[role];
  if (!t) {
    return { ...base, verdict: 'n/a', counts: { pass: 0, fail: 0, missing: 0, na: 0 }, failing: [], missing: [], metrics: [], note: `profile ${resolved.profileId} has no targets for role ${role}` };
  }
  const feel = opts.feel ?? resolveFeelOptions(null);
  const ctx: MoveContext = { move, role, t, feel, human: opts.humanReactionFrames ?? t.hitConfirm?.[0] ?? DEFAULT_HUMAN_REACTION_FRAMES };
  const metrics: MetricResult[] = [];
  evaluateFrameData(ctx, metrics);
  evaluateHitstop(ctx, metrics);
  evaluateReaction(ctx, metrics);
  evaluateRealTime(ctx, metrics);
  evaluateCues(ctx, metrics);
  const order = (m: MetricResult) => MOVE_METRICS.indexOf(m.metric as MoveMetric);
  metrics.sort((a, b) => order(a) - order(b));
  const c = counts(metrics);
  return {
    ...base,
    verdict: verdictOf(c),
    counts: c,
    failing: metrics.filter((m) => m.status === 'fail').map((m) => m.metric),
    missing: metrics.filter((m) => m.status === 'missing').map((m) => m.metric),
    metrics,
  };
}

/** Finds the move and its weapon, or throws an Error naming the id. */
function locate(project: CombatProject, moveId: string): { weapon: WeaponArchetype; move: MoveData } {
  for (const weapon of project.weapons) {
    const move = weapon.moves.find((m) => m.id === moveId);
    if (move) return { weapon, move };
  }
  throw new Error(`move not found: ${moveId}`);
}

/** Evaluate a move of the project against its weapon's resolved profile (role inferred unless given). */
export function evaluateMove(project: CombatProject, moveId: string, opts: EvaluateOptions = {}): MoveEvaluation {
  const { weapon, move } = locate(project, moveId);
  const resolved = resolveBaseline(project, weapon, opts);
  const inferred = inferMoveRole(weapon, move, project.baseline?.moveRoles);
  const role = opts.role ?? inferred.role;
  return evaluateMoveAgainst(move, isAttack(move) ? role : null, resolved, {
    feel: opts.feel ?? resolveFeelOptions(project),
    humanReactionFrames: opts.humanReactionFrames,
    roleSource: opts.role ? 'override' : inferred.source,
  });
}

// ------------------------------------------------------------------------------------ route

export interface RouteLinkResult {
  from: string;
  to: string;
  /** null = no ComboLink between the two steps. */
  kind: LinkKind | 'missing_link';
  label: string;
  gapFrames: number | null;
}

export interface RouteEvaluation {
  weaponId: string;
  routeId: string | null;
  name: string;
  moveIds: string[];
  profileId: string;
  intensity: number;
  tempo: number;
  verdict: Verdict;
  counts: EvaluationCounts;
  failing: BaselineMetric[];
  missing: BaselineMetric[];
  /** Route-level metrics. */
  metrics: MetricResult[];
  links: RouteLinkResult[];
  /** Real ticks of the whole route (same figure as the route panel's `route-real-time`). */
  realTicks: number;
  /** Each step against its own role (movement steps are `n/a`). */
  steps: MoveEvaluation[];
  /** Verdict over the route metrics AND every step. */
  overall: Verdict;
}

export interface RouteOptions extends EvaluateOptions {
  routeId?: string;
  moveIds?: string[];
}

/**
 * Evaluate a combo route: escalation from the first attack to the last (hitstop, damage, reaction),
 * true combos between attacks, real time per attack, plus each step's own move evaluation.
 */
export function evaluateRoute(project: CombatProject, weaponId: string, opts: RouteOptions = {}): RouteEvaluation {
  const weapon = project.weapons.find((w) => w.id === weaponId);
  if (!weapon) throw new Error(`weapon not found: ${weaponId}`);
  const route = opts.routeId ? weapon.comboRoutes.find((r) => r.id === opts.routeId) : undefined;
  if (opts.routeId && !route) throw new Error(`route not found: ${opts.routeId}`);
  const moveIds = route ? [...route.moveIds] : [...(opts.moveIds ?? [])];
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const unknownId = moveIds.find((id) => !byId.has(id));
  if (unknownId) throw new Error(`move not in weapon ${weaponId}: ${unknownId}`);
  const moves = moveIds.map((id) => byId.get(id) as MoveData);
  const resolved = resolveBaseline(project, weapon, opts);
  const feel = opts.feel ?? resolveFeelOptions(project);
  const rt = resolved.profile.route ?? {};
  const moveRoles = project.baseline?.moveRoles;

  // steps: each move in its own role
  const steps = moves.map((m) => {
    const inf = inferMoveRole(weapon, m, moveRoles);
    return evaluateMoveAgainst(m, inf.role, resolved, { feel, humanReactionFrames: opts.humanReactionFrames, roleSource: inf.source });
  });

  // real time per step (computeRouteFeel's rule: a step plays until its link's start frame)
  const used: number[] = [];
  const stepTicks: number[] = [];
  let realTicks = 0;
  const links: RouteLinkResult[] = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const next = moves[i + 1];
    const link = next ? findLink(m, next.id) : null;
    const total = Math.max(1, Math.round(m.totalFrames));
    const u = link ? Math.min(total, getLinkStartFrame(m, link)) : total;
    used.push(u);
    const ticks = computeRealTime(m, predictContacts(m), { feel, untilFrame: u }).realTicks;
    stepTicks.push(ticks);
    realTicks += ticks;
    if (next) {
      if (!link) links.push({ from: m.id, to: next.id, kind: 'missing_link', label: 'NO LINK', gapFrames: null });
      else {
        const c = classifyLink(m, link, next, { feel });
        links.push({ from: m.id, to: next.id, kind: c.kind, label: c.label, gapFrames: c.gapFrames });
      }
    }
  }

  const attackIdx = moves.map((m, i) => (isAttack(m) ? i : -1)).filter((i) => i >= 0);
  const metrics: MetricResult[] = [];

  // links: every attack → attack link a true combo
  if (rt.requireTrueCombos) {
    const pairs = links.filter((l) => isAttack(byId.get(l.from) as MoveData) && isAttack(byId.get(l.to) as MoveData));
    const broken = links.filter((l) => l.kind === 'missing_link' || l.kind === 'unreachable');
    const unknown = pairs.filter((l) => l.kind === 'unknown');
    const notCombo = pairs.filter((l) => l.kind === 'link_gap');
    if (broken.length)
      metrics.push({
        metric: 'links',
        unit: '',
        value: broken.length,
        min: 0,
        max: 0,
        status: 'fail',
        pass: false,
        delta: -broken.length,
        fix: { fields: ['nextCombos'], direction: 'set', hint: `link cannot be taken: ${broken.map((l) => `${l.from}→${l.to} (${l.label})`).join(', ')}; add the ComboLink / fix its window or condition` },
      });
    else if (notCombo.length)
      metrics.push({
        metric: 'links',
        unit: '',
        value: notCombo.length,
        min: 0,
        max: 0,
        status: 'fail',
        pass: false,
        delta: -notCombo.length,
        fix: {
          fields: ['hitReaction.hitstunFrames', 'windows[attack_cancel]', 'nextCombos[].cancelFrame'],
          direction: 'increase',
          hint: `not true combos: ${notCombo.map((l) => `${l.from}→${l.to} gap ${l.gapFrames} f (raise the source's hitstun by ${l.gapFrames} or open its cancel ${l.gapFrames} f earlier, or shorten the target's startup)`).join('; ')}`,
        },
      });
    else if (unknown.length)
      metrics.push(missing('links', '', [0, 0], { fields: ['hitReaction'], direction: 'add', hint: `author a hit reaction on ${unknown.map((l) => l.from).join(', ')}: without hitstun a link cannot be classified` }));
    else if (pairs.length) metrics.push({ metric: 'links', unit: '', value: 0, min: 0, max: 0, status: 'pass', pass: true, delta: 0, note: `${pairs.length} attack link(s), all TRUE COMBO` });
    else metrics.push(na('links', '', [0, 0], 'no attack → attack link'));
  }

  // escalation (first attack → last attack)
  const hsOf = (i: number) => {
    const m = moves[i];
    const hs = resolveHitstop(m, feel);
    return predictContacts(m).filter((c) => c.frame < used[i]).length * Math.max(hs.attackerFrames, hs.victimFrames);
  };
  const enough = attackIdx.length >= 2;
  const firstI = attackIdx[0];
  const lastI = attackIdx[attackIdx.length - 1];
  if (rt.hitstopRise) {
    if (!enough) metrics.push(na('hitstopRise', 'ticks', rt.hitstopRise, 'fewer than two attacks'));
    else
      metrics.push(
        numeric('hitstopRise', 'ticks', hsOf(lastI) - hsOf(firstI), rt.hitstopRise, (d) => ({
          fields: [`${moves[lastI].id}.hitstop`, `${moves[firstI].id}.hitstop`],
          direction: 'increase',
          hint: `the last hit must stop longer than the first: +${d} stop ticks on ${moves[lastI].id} (or less on ${moves[firstI].id})`,
        }), 'stop ticks = contacts × max(attacker, victim) resolved hitstop'),
      );
  }
  if (rt.hitstopPeak) {
    if (!enough) metrics.push(na('hitstopPeak', 'ticks', rt.hitstopPeak, 'fewer than two attacks'));
    else {
      const earlier = attackIdx.slice(0, -1).map(hsOf);
      const peakI = attackIdx[earlier.indexOf(Math.max(...earlier))];
      metrics.push(
        numeric('hitstopPeak', 'ticks', hsOf(lastI) - Math.max(...earlier), rt.hitstopPeak, (d) => ({
          fields: [`${moves[lastI].id}.hitstop`, `${moves[peakI].id}.hitstop`],
          direction: 'increase',
          hint: `${moves[peakI].id} stops longer than the ender ${moves[lastI].id}: +${d} stop ticks on the ender or −${d} on ${moves[peakI].id}`,
        })),
      );
    }
  }
  if (rt.damageRise) {
    const dmg = (i: number) => computeMoveOutput(moves[i], {}, used[i]).damage;
    if (!enough || dmg(firstI) <= 0) metrics.push(na('damageRise', 'x', rt.damageRise, enough ? 'first attack deals no damage' : 'fewer than two attacks'));
    else
      metrics.push(
        numeric('damageRise', 'x', dmg(lastI) / dmg(firstI), rt.damageRise, () => ({
          fields: [`${moves[lastI].id}.baseDamage`],
          direction: 'increase',
          hint: `the ender ${moves[lastI].id} deals less than the opener: raise its baseDamage to ≥ ${Math.ceil(dmg(firstI) * (rt.damageRise?.[0] ?? 1))} total`,
        })),
      );
  }
  if (rt.reactionPeak) {
    const lastRole = enough ? steps[lastI].role : null;
    if (!enough || !lastRole || !['heavy', 'launcher', 'finisher'].includes(lastRole))
      metrics.push(na('reactionPeak', '', rt.reactionPeak, enough ? `the last attack is a ${lastRole ?? 'non-attack'}: no reaction escalation required` : 'fewer than two attacks'));
    else {
      const rx = attackIdx.map((i) => resolveHitReaction(moves[i]));
      const lacking = attackIdx.filter((_, k) => !rx[k]).map((i) => moves[i].id);
      if (lacking.length) metrics.push(missing('reactionPeak', '', rt.reactionPeak, { fields: ['hitReaction'], direction: 'add', hint: `author hit reactions on ${lacking.join(', ')}` }));
      else {
        const ranks = rx.map((x) => REACTION_RANK[x!.type]);
        metrics.push(
          numeric('reactionPeak', '', ranks[ranks.length - 1] - Math.max(...ranks.slice(0, -1)), rt.reactionPeak, () => ({
            fields: [`${moves[lastI].id}.hitReaction.type`],
            direction: 'set',
            hint: `the ender ${moves[lastI].id} reacts weaker (${rx[rx.length - 1]!.type}) than an earlier hit: use stagger / launch / knockdown on the ender`,
          }), 'rank none 0 < flinch 1 < stagger 2 < launch = knockdown 3'),
        );
      }
    }
  }
  if (rt.ticksPerAttack) {
    // the string's own tempo: attack steps only (a lead-in dodge / parry is not part of it)
    const attackTicks = attackIdx.reduce((s, i) => s + stepTicks[i], 0);
    if (!enough) metrics.push(na('ticksPerAttack', 'ticks', rt.ticksPerAttack, 'fewer than two attacks'));
    else
      metrics.push(
        numeric('ticksPerAttack', 'ticks', attackTicks / attackIdx.length, rt.ticksPerAttack, (d) => ({
          fields: ['windows[attack_cancel]', 'nextCombos[].cancelFrame', 'windows[recovery]'],
          direction: dir(d),
          hint: d > 0 ? `the route is too hurried: later cancels / longer stops (+${Math.round(d * attackIdx.length)} ticks in total)` : `the route drags: cancel earlier into the next hit (${Math.round(d * attackIdx.length)} ticks in total)`,
        }), `${attackTicks} ticks in ${attackIdx.length} attack steps`),
      );
  }

  const c = counts(metrics);
  const verdict = verdictOf(c);
  const stepVerdicts = steps.map((s) => s.verdict);
  const overall: Verdict =
    verdict === 'fail' || stepVerdicts.includes('fail')
      ? 'fail'
      : verdict === 'incomplete' || stepVerdicts.includes('incomplete')
        ? 'incomplete'
        : verdict === 'pass' || stepVerdicts.includes('pass')
          ? 'pass'
          : 'n/a';
  return {
    weaponId,
    routeId: route?.id ?? null,
    name: route?.name ?? moveIds.join(' → '),
    moveIds,
    profileId: resolved.profileId,
    intensity: resolved.tuning.intensity,
    tempo: resolved.tuning.tempo,
    verdict,
    counts: c,
    failing: metrics.filter((m) => m.status === 'fail').map((m) => m.metric),
    missing: metrics.filter((m) => m.status === 'missing').map((m) => m.metric),
    metrics,
    links,
    realTicks,
    steps,
    overall,
  };
}

// ------------------------------------------------------------------------------------ weapon

export interface WeaponEvaluation {
  weaponId: string;
  weaponName: string;
  profileId: string;
  intensity: number;
  tempo: number;
  verdict: Verdict;
  moves: MoveEvaluation[];
  routes: RouteEvaluation[];
  /** Moves / routes per verdict. */
  summary: { moves: Record<Verdict, number>; routes: Record<Verdict, number> };
}

const emptyTally = (): Record<Verdict, number> => ({ pass: 0, fail: 0, incomplete: 0, 'n/a': 0 });

/** Every move and every stored route of a weapon. */
export function evaluateWeapon(project: CombatProject, weaponId: string, opts: EvaluateOptions = {}): WeaponEvaluation {
  const weapon = project.weapons.find((w) => w.id === weaponId);
  if (!weapon) throw new Error(`weapon not found: ${weaponId}`);
  const resolved = resolveBaseline(project, weapon, opts);
  const feel = opts.feel ?? resolveFeelOptions(project);
  const moves = weapon.moves.map((m) => {
    const inf = inferMoveRole(weapon, m, project.baseline?.moveRoles);
    return evaluateMoveAgainst(m, inf.role, resolved, { feel, humanReactionFrames: opts.humanReactionFrames, roleSource: inf.source });
  });
  const routes = weapon.comboRoutes.map((r) => evaluateRoute(project, weaponId, { ...opts, feel, routeId: r.id }));
  const summary = { moves: emptyTally(), routes: emptyTally() };
  for (const m of moves) summary.moves[m.verdict]++;
  for (const r of routes) summary.routes[r.overall]++;
  const all = [...moves.map((m) => m.verdict), ...routes.map((r) => r.verdict)];
  const verdict: Verdict = all.includes('fail') ? 'fail' : all.includes('incomplete') ? 'incomplete' : all.includes('pass') ? 'pass' : 'n/a';
  return { weaponId, weaponName: weapon.name, profileId: resolved.profileId, intensity: resolved.tuning.intensity, tempo: resolved.tuning.tempo, verdict, moves, routes, summary };
}

// ------------------------------------------------------------------------------------ compact form

/** One line per metric: "startup 10 [8, 18]". */
export function metricLine(m: MetricResult): string {
  const v = m.value === null ? '—' : typeof m.value === 'number' ? fmt(m.value) : m.value;
  const rg = m.allowed ? `{${m.allowed.join('|')}}` : rangeText([m.min, m.max]);
  return `${m.metric} ${v}${m.unit && m.unit !== 'x' ? (m.unit === 'ticks' ? 't' : m.unit) : ''} ${rg}`;
}

export interface CompactMetric {
  metric: BaselineMetric;
  value: number | string | null;
  min: number | null;
  max: number | null;
  allowed?: string[];
  delta: number | null;
  fix?: string;
  fields?: string[];
  note?: string;
}

function compactMetric(m: MetricResult): CompactMetric {
  const out: CompactMetric = { metric: m.metric, value: m.value, min: m.min, max: m.max, delta: m.delta };
  if (m.allowed) out.allowed = m.allowed;
  if (m.fix) {
    out.fix = m.fix.hint;
    out.fields = m.fix.fields;
  }
  if (m.note) out.note = m.note;
  return out;
}

/** Agent-facing summary: verdict, failing metrics with fixes, missing metrics, passed metrics as one-liners. */
export function compactEvaluation(ev: Pick<MoveEvaluation, 'verdict' | 'metrics'>, verbose = false) {
  return {
    verdict: ev.verdict,
    failing: ev.metrics.filter((m) => m.status === 'fail').map(compactMetric),
    missing: ev.metrics.filter((m) => m.status === 'missing').map(compactMetric),
    passed: verbose ? ev.metrics.filter((m) => m.status === 'pass').map(compactMetric) : ev.metrics.filter((m) => m.status === 'pass').map(metricLine),
    notApplicable: ev.metrics.filter((m) => m.status === 'n/a').map((m) => `${m.metric}: ${m.note ?? 'n/a'}`),
  };
}
