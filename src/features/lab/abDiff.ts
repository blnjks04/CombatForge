/**
 * Feel Lab A/B: every number that differs between two versions of a move (pure).
 * `before` = the snapshot (A), `after` = the live move (B). Entities (windows, hitboxes, cues, links)
 * are matched by id (windows by type + order); an entity present on only one side yields one row
 * with a short summary on that side and `null` on the other.
 */
import type { FeelOptions, FrameWindowType, MoveData } from '../../types/combat';
import { WINDOW_TYPES, WINDOW_TYPE_META, FEEDBACK_CUE_META } from '../../lib/constants';
import { getCueDelay, getCueTrigger, resolveHitReaction, resolveHitstop, resolveInputBuffer } from '../../lib/hitFeel';
import { computeFrameAdvantage, computeHitConfirm, firstActionableFrame } from '../../lib/frameAdvantage';
import { buildFeelTimeline, predictContacts, type ContactEvent } from '../../lib/feelTimeline';
import { getPhaseLength } from '../../lib/phaseEdit';
import { firstContactFrame } from './labMetrics';

export type DiffValue = number | string | null;

export const DIFF_GROUPS = ['Derived', 'Stats', 'Windows', 'Hitboxes', 'Hitstop', 'Reaction', 'Cues', 'Root motion', 'Links', 'Other'] as const;
export type DiffGroup = (typeof DIFF_GROUPS)[number];

export interface DiffRow {
  group: DiffGroup;
  /** Stable key (also the row's data-key in the UI). */
  key: string;
  label: string;
  before: DiffValue;
  after: DiffValue;
  /** after − before when both are numbers, else null. */
  delta: number | null;
  unit?: string;
}

interface Entry {
  group: DiffGroup;
  key: string;
  label: string;
  value: DiffValue;
  unit?: string;
}

export interface DiffOptions {
  feel?: FeelOptions | null;
  humanReactionFrames?: number;
  /**
   * Studio contacts (`getStudioContacts` while the viewport provider is registered), so the derived
   * rows agree with the inspector badges and the timeline. Absent = geometry-free prediction. When it
   * answers no contact (3D whiff) the real duration is the whiff one and advantage / hit confirm fall
   * back to the prediction, exactly like the inspector.
   */
  contactsOf?: ((move: MoveData) => ContactEvent[]) | null;
}

/** Contacts for the timeline + contact frames for the advantage numbers (see inspector resolveContactBasis). */
function contactInputs(move: MoveData, opts: DiffOptions) {
  const predicted = predictContacts(move);
  const studio = opts.contactsOf ? opts.contactsOf(move) : null;
  if (!studio || !studio.length) return { timeline: studio ?? predicted, first: firstContactFrame(move), advice: undefined as number | undefined };
  const frames = studio.map((c) => c.frame);
  return { timeline: studio, first: Math.min(...frames), advice: Math.max(...frames) };
}

const r4 = (v: number) => Math.round(v * 10000) / 10000;
const num = (v: unknown): DiffValue => (typeof v === 'number' && Number.isFinite(v) ? r4(v) : v === undefined || v === null ? null : String(v));

function collect(move: MoveData, opts: DiffOptions): Entry[] {
  const out: Entry[] = [];
  const add = (group: DiffGroup, key: string, label: string, value: unknown, unit?: string) =>
    out.push({ group, key, label, value: num(value), unit });

  // ---- derived metrics (same libs as the inspector badges)
  const ci = contactInputs(move, opts);
  add('Derived', 'd.startup', 'Startup (first contact)', ci.first, 'f');
  add('Derived', 'd.active', 'Active length', getPhaseLength(move, 'active'), 'f');
  add('Derived', 'd.recovery', 'Recovery length', getPhaseLength(move, 'recovery'), 'f');
  add('Derived', 'd.total', 'Total', move.totalFrames, 'f');
  const adv = computeFrameAdvantage(move, { feel: opts.feel, contactFrame: ci.advice });
  add('Derived', 'd.advHit', 'On-hit advantage', adv.onHit?.advantage ?? null, 'f');
  add('Derived', 'd.advBlock', 'On-block advantage', adv.onBlock?.advantage ?? null, 'f');
  add('Derived', 'd.firstAct', 'First actionable (whiff)', firstActionableFrame(move, 'none'), 'f');
  const hc = computeHitConfirm(move, { feel: opts.feel, contactFrame: ci.advice, humanReactionFrames: opts.humanReactionFrames });
  add('Derived', 'd.confirm', 'Hit-confirm window', hc.windowTicks, 'f');
  try {
    const tl = buildFeelTimeline(move, ci.timeline, { feel: opts.feel ?? null });
    add('Derived', 'd.real', 'Real duration (incl. hitstop)', tl.moveEndTick + 1, 'f');
  } catch {
    add('Derived', 'd.real', 'Real duration (incl. hitstop)', null, 'f');
  }

  // ---- stats
  add('Stats', 's.name', 'Name', move.name);
  add('Stats', 's.motion', 'Motion type', move.motionType);
  add('Stats', 's.damage', 'Base damage', move.baseDamage);
  add('Stats', 's.poise', 'Poise damage', move.poiseDamage);
  add('Stats', 's.stamina', 'Stamina cost', move.staminaCost);
  add('Stats', 's.kbx', 'Knockback X', move.knockback[0], 'm/s');
  add('Stats', 's.kby', 'Knockback Y', move.knockback[1], 'm/s');
  add('Stats', 's.kbz', 'Knockback Z', move.knockback[2], 'm/s');
  add('Stats', 's.buffer', 'Input buffer', resolveInputBuffer(move), 'f');

  // ---- windows by type, matched by order inside the type
  for (const type of WINDOW_TYPES as readonly FrameWindowType[]) {
    const meta = WINDOW_TYPE_META[type];
    const ws = move.windows.filter((w) => w.type === type).sort((a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame);
    ws.forEach((w, i) => {
      const base = `w.${type}.${i}`;
      const name = `${meta.label} #${i + 1}`;
      add('Windows', `${base}.start`, `${name} start`, w.startFrame, 'f');
      add('Windows', `${base}.end`, `${name} end`, w.endFrame, 'f');
      if (w.condition && w.condition !== 'always') add('Windows', `${base}.cond`, `${name} condition`, w.condition);
    });
  }

  // ---- hitboxes by id
  for (const h of move.hitboxes) {
    const b = `h.${h.id}`;
    const n = h.name || h.id;
    add('Hitboxes', `${b}.start`, `${n} start`, h.startFrame, 'f');
    add('Hitboxes', `${b}.end`, `${n} end`, h.endFrame, 'f');
    add('Hitboxes', `${b}.shape`, `${n} shape`, h.shape);
    add('Hitboxes', `${b}.dmg`, `${n} damage ×`, h.damageMultiplier);
    add('Hitboxes', `${b}.poise`, `${n} poise ×`, h.poiseMultiplier);
    (['x', 'y', 'z'] as const).forEach((ax, k) => add('Hitboxes', `${b}.p${ax}`, `${n} pos ${ax}`, h.position[k], 'm'));
    (['x', 'y', 'z'] as const).forEach((ax, k) => add('Hitboxes', `${b}.r${ax}`, `${n} rot ${ax}`, h.rotation[k], '°'));
    (['x', 'y', 'z'] as const).forEach((ax, k) => add('Hitboxes', `${b}.s${ax}`, `${n} scale ${ax}`, h.scale[k], 'm'));
    if (h.attachBone && h.attachBone !== 'root') add('Hitboxes', `${b}.bone`, `${n} bone`, h.attachBone);
  }

  // ---- hitstop (resolved, without the global feel scale: authored numbers)
  const hs = resolveHitstop(move);
  add('Hitstop', 'hs.legacy', 'hitstopFrames (legacy)', move.hitstopFrames, 'f');
  add('Hitstop', 'hs.authored', 'Authoring', hs.authored ? 'authored' : 'legacy');
  add('Hitstop', 'hs.att', 'Attacker hitstop', hs.attackerFrames, 'f');
  add('Hitstop', 'hs.vic', 'Victim hitstop', hs.victimFrames, 'f');
  add('Hitstop', 'hs.mode', 'Mode', hs.mode);
  if (hs.mode === 'slow') add('Hitstop', 'hs.slow', 'Slow scale', hs.slowScale);
  add('Hitstop', 'hs.shake', 'Victim shake', hs.shakeAmplitude, 'm');
  add('Hitstop', 'hs.ashake', 'Attacker shake', hs.attackerShakeAmplitude, 'm');

  // ---- reaction
  const r = resolveHitReaction(move);
  add('Reaction', 'r.type', 'Reaction', r ? r.type : null);
  if (r) {
    add('Reaction', 'r.hitstun', 'Hitstun', r.hitstunFrames, 'f');
    add('Reaction', 'r.blockstun', 'Blockstun', r.blockstunFrames, 'f');
    add('Reaction', 'r.kb', 'Knockback', r.knockbackMeters, 'm');
    add('Reaction', 'r.kbf', 'Knockback frames', r.knockbackFrames, 'f');
    add('Reaction', 'r.ease', 'Knockback easing', r.knockbackEasing);
    add('Reaction', 'r.launch', 'Launch height', r.launchHeightMeters, 'm');
    add('Reaction', 'r.guard', 'Guard stamina dmg', r.guardStaminaDamage);
  }

  // ---- cues by id
  for (const c of move.feedbackCues ?? []) {
    const b = `c.${c.id}`;
    const n = `${FEEDBACK_CUE_META[c.type]?.short ?? c.type} cue`;
    add('Cues', `${b}.type`, `${n} type`, c.type);
    add('Cues', `${b}.frame`, `${n} frame`, c.frame, 'f');
    add('Cues', `${b}.trigger`, `${n} trigger`, getCueTrigger(c));
    add('Cues', `${b}.delay`, `${n} delay`, getCueDelay(c), 'f');
    add('Cues', `${b}.int`, `${n} intensity`, c.intensity);
    if (c.durationFrames !== undefined) add('Cues', `${b}.dur`, `${n} duration`, c.durationFrames, 'f');
    if (c.pitch !== undefined) add('Cues', `${b}.pitch`, `${n} pitch`, c.pitch);
    if (c.timeScale !== undefined) add('Cues', `${b}.ts`, `${n} time scale`, c.timeScale);
    if (c.fovDeg !== undefined) add('Cues', `${b}.fov`, `${n} FOV`, c.fovDeg, '°');
  }

  // ---- root motion totals
  const rm = move.rootMotion ?? [];
  add('Root motion', 'rm.count', 'Segments', rm.length);
  add('Root motion', 'rm.fwd', 'Forward total', rm.reduce((a, s) => a + s.forwardMeters, 0), 'm');
  add('Root motion', 'rm.lat', 'Lateral total', rm.reduce((a, s) => a + s.lateralMeters, 0), 'm');
  add('Root motion', 'rm.yaw', 'Yaw total', rm.reduce((a, s) => a + s.yawDeg, 0), '°');

  // ---- links by id
  for (const l of move.nextCombos) {
    const b = `l.${l.id}`;
    const n = `Link ${l.input}→${l.targetMoveId}`;
    add('Links', `${b}.target`, `${n} target`, l.targetMoveId);
    add('Links', `${b}.cancel`, `${n} cancel frame`, l.cancelFrame ?? null, 'f');
    add('Links', `${b}.cond`, `${n} condition`, l.condition ?? 'always');
    add('Links', `${b}.blend`, `${n} blend`, l.blendFrames ?? 0, 'f');
  }

  // ---- other v3 fields
  if (move.charge) {
    add('Other', 'o.chargeHold', 'Charge hold frame', move.charge.holdFrame, 'f');
    add('Other', 'o.chargeMax', 'Charge max hold', move.charge.maxHoldFrames, 'f');
    add('Other', 'o.chargeDmg', 'Charge damage ×max', move.charge.damageScaleMax);
  }
  if (move.targeting) {
    add('Other', 'o.turn', 'Turn rate', move.targeting.turnRateDegPerSec, '°/s');
    add('Other', 'o.track', 'Track until', move.targeting.trackUntilFrame, 'f');
  }
  add('Other', 'o.anim', 'Anim speed segments', move.animSpeed?.length ?? 0);
  add('Other', 'o.hbw', 'Hurtbox windows', move.hurtboxWindows?.length ?? 0);
  return out;
}

/** Entity prefix of a key ("h.<id>", "c.<id>", "l.<id>", "w.<type>.<i>") or null for scalar rows. */
function entityOf(key: string): string | null {
  const parts = key.split('.');
  if (parts[0] === 'h' || parts[0] === 'c' || parts[0] === 'l') return `${parts[0]}.${parts[1]}`;
  if (parts[0] === 'w') return `${parts[0]}.${parts[1]}.${parts[2]}`;
  return null;
}

function summarize(entries: Entry[]): string {
  const get = (suffix: string) => entries.find((e) => e.key.endsWith(suffix))?.value;
  const s = get('.start');
  const e = get('.end');
  if (s !== undefined && e !== undefined) return `${s}–${e}f`;
  const f = get('.frame');
  if (f !== undefined) return `${get('.type')} @${f}f · ${get('.trigger')}`;
  const c = get('.cancel');
  return `→${get('.target')}${c !== null && c !== undefined ? ` @${c}f` : ''}`;
}

const same = (a: DiffValue, b: DiffValue) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 : a === b;

/** Rows of every value that differs between `before` (A) and `after` (B), grouped in DIFF_GROUPS order. */
export function diffMoves(before: MoveData, after: MoveData, opts: DiffOptions = {}): DiffRow[] {
  const A = collect(before, opts);
  const B = collect(after, opts);
  const aMap = new Map(A.map((e) => [e.key, e]));
  const bMap = new Map(B.map((e) => [e.key, e]));
  const aEnt = new Set(A.map((e) => entityOf(e.key)).filter((x): x is string => !!x));
  const bEnt = new Set(B.map((e) => entityOf(e.key)).filter((x): x is string => !!x));
  const rows: DiffRow[] = [];
  const doneEntity = new Set<string>();
  const order = [...A, ...B.filter((e) => !aMap.has(e.key))];
  for (const e of order) {
    const ent = entityOf(e.key);
    if (ent && (aEnt.has(ent) !== bEnt.has(ent))) {
      // added / removed entity: one summary row
      if (doneEntity.has(ent)) continue;
      doneEntity.add(ent);
      const inA = aEnt.has(ent);
      const entries = (inA ? A : B).filter((x) => entityOf(x.key) === ent);
      const label = entries[0].label.replace(/ (start|type|target)$/, '');
      const sum = summarize(entries);
      rows.push({ group: e.group, key: ent, label, before: inA ? sum : null, after: inA ? null : sum, delta: null });
      continue;
    }
    const a = aMap.get(e.key)?.value ?? null;
    const b = bMap.get(e.key)?.value ?? null;
    if (same(a, b)) continue;
    rows.push({
      group: e.group,
      key: e.key,
      label: e.label,
      before: a,
      after: b,
      delta: typeof a === 'number' && typeof b === 'number' ? r4(b - a) : null,
      unit: e.unit,
    });
  }
  return rows.sort((x, y) => DIFF_GROUPS.indexOf(x.group) - DIFF_GROUPS.indexOf(y.group));
}

/** Display text of a diff value. */
export function formatDiffValue(v: DiffValue): string {
  if (v === null) return '—';
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  return v;
}

/** "+3", "−0.5" (empty for non-numeric). */
export function formatDelta(d: number | null): string {
  if (d === null) return '';
  const v = Math.round(d * 1000) / 1000;
  return v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '0';
}
