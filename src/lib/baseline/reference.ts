/**
 * Reference profiles: measured values of a reference game turned into a baseline profile
 * (measured value ± tolerance) that can replace the default table for a weapon.
 *
 * Input format `combatforge.baseline.reference.v1` (JSON; no game's data ships with the repo):
 *
 * ```json
 * {
 *   "format": "combatforge.baseline.reference.v1",
 *   "name": "Reference greatsword",
 *   "game": "(the game you measured)",
 *   "unit": "frames",            // or "seconds"
 *   "fps": 30,                   // frame rate of the measurement ("frames" only; default 60)
 *   "inherits": "heavy",         // optional: unmeasured metrics come from this default class
 *   "toleranceFrames": 2,        // optional, default 2 (60 Hz frames after conversion)
 *   "tolerancePct": 15,          // optional, default 15
 *   "moves": [
 *     { "name": "R1 1", "role": "opener", "startup": 10, "active": 2, "recovery": 18,
 *       "hitstop": 3, "hitstun": 9, "advantageOnBlock": -6, "reaction": "flinch" }
 *   ]
 * }
 * ```
 *
 * Per move every field is optional: startup, active, recovery, total, hitstop (both sides) or
 * hitstopAttacker / hitstopVictim, hitstun, blockstun, advantageOnHit, advantageOnBlock,
 * realDuration (the whole move incl. hitstop, from a video), all in `unit` (frames at `fps`, or
 * seconds); knockbackMeters in meters; reaction (none | flinch | stagger | launch | knockdown).
 *
 * Conversion to 60 Hz frames: seconds × 60; frames × 60 / fps; rounded.
 * Range per role and metric: [min − tol(min), max + tol(max)] over every measured move of that
 * role, tol(v) = max(toleranceFrames, |v| × tolerancePct / 100) for frames (rounded up), |v| × pct
 * (at least 0.05 m) for meters. Never-negative metrics keep min ≥ 0. Reaction types = the set measured.
 */
import type { BaselineHitTargets, BaselineProfile, BaselineRange, BaselineRole, BaselineWeightClass, HitReactionType } from '../../types/combat';
import { BASELINE_ROLES, BASELINE_WEIGHT_CLASSES } from './defaultTable';

export const REFERENCE_FORMAT = 'combatforge.baseline.reference.v1';

export interface ReferenceMove {
  name?: string;
  role: BaselineRole;
  startup?: number;
  active?: number;
  recovery?: number;
  total?: number;
  hitstop?: number;
  hitstopAttacker?: number;
  hitstopVictim?: number;
  hitstun?: number;
  blockstun?: number;
  advantageOnHit?: number;
  advantageOnBlock?: number;
  realDuration?: number;
  knockbackMeters?: number;
  reaction?: HitReactionType;
}

export interface ReferenceInput {
  format?: string;
  name: string;
  game?: string;
  unit?: 'frames' | 'seconds';
  fps?: number;
  inherits?: BaselineWeightClass;
  toleranceFrames?: number;
  tolerancePct?: number;
  moves: ReferenceMove[];
}

export type ReferenceResult = { ok: true; profile: BaselineProfile; warnings: string[] } | { ok: false; error: string };

const REACTIONS: readonly HitReactionType[] = ['none', 'flinch', 'stagger', 'launch', 'knockdown'];
/** Timed metrics (converted from the source unit) and the profile metric each one feeds. */
const TIMED: readonly { key: keyof ReferenceMove; metric: keyof BaselineHitTargets; signed?: boolean }[] = [
  { key: 'startup', metric: 'startup' },
  { key: 'active', metric: 'active' },
  { key: 'recovery', metric: 'recovery' },
  { key: 'total', metric: 'total' },
  { key: 'hitstopAttacker', metric: 'hitstopAttacker' },
  { key: 'hitstopVictim', metric: 'hitstopVictim' },
  { key: 'hitstun', metric: 'hitstun' },
  { key: 'blockstun', metric: 'blockstun' },
  { key: 'advantageOnHit', metric: 'advantageOnHit', signed: true },
  { key: 'advantageOnBlock', metric: 'advantageOnBlock', signed: true },
  { key: 'realDuration', metric: 'realTicks' },
];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** One measured time in the source unit → 60 Hz frames (rounded). */
export function toFrames60(value: number, unit: 'frames' | 'seconds', fps = 60): number {
  return Math.round(unit === 'seconds' ? value * 60 : (value * 60) / fps);
}

/** A stable profile id from a name: `ref_<slug>`, suffixed when `taken` already has it. */
export function referenceProfileId(name: string, taken: readonly string[] = []): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'profile';
  let id = `ref_${slug}`;
  for (let i = 2; taken.includes(id); i++) id = `ref_${slug}_${i}`;
  return id;
}

/** Validates and converts measured values into a `reference` profile (pure). */
export function buildReferenceProfile(raw: unknown, takenIds: readonly string[] = []): ReferenceResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, error: 'reference data must be a JSON object' };
  const r = raw as Record<string, unknown>;
  if (r.format !== undefined && r.format !== REFERENCE_FORMAT) return { ok: false, error: `unknown format "${String(r.format)}" (expected ${REFERENCE_FORMAT})` };
  const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '';
  if (!name) return { ok: false, error: '"name" is required' };
  const unit = r.unit === 'seconds' ? 'seconds' : r.unit === undefined || r.unit === 'frames' ? 'frames' : null;
  if (!unit) return { ok: false, error: '"unit" must be "frames" or "seconds"' };
  const fps = r.fps === undefined ? 60 : r.fps;
  if (!isNum(fps) || fps <= 0 || fps > 1000) return { ok: false, error: '"fps" must be a positive number (frame rate of the measurement)' };
  const inherits = r.inherits === undefined ? undefined : (BASELINE_WEIGHT_CLASSES as readonly unknown[]).includes(r.inherits) ? (r.inherits as BaselineWeightClass) : null;
  if (inherits === null) return { ok: false, error: '"inherits" must be light, medium or heavy' };
  const tolF = r.toleranceFrames === undefined ? 2 : r.toleranceFrames;
  const tolP = r.tolerancePct === undefined ? 15 : r.tolerancePct;
  if (!isNum(tolF) || tolF < 0 || tolF > 60) return { ok: false, error: '"toleranceFrames" must be 0..60' };
  if (!isNum(tolP) || tolP < 0 || tolP > 100) return { ok: false, error: '"tolerancePct" must be 0..100' };
  if (!Array.isArray(r.moves) || r.moves.length === 0) return { ok: false, error: '"moves" must be a non-empty array of measured moves' };

  const warnings: string[] = [];
  const perRole = new Map<BaselineRole, Map<keyof BaselineHitTargets, number[]>>();
  const reactions = new Map<BaselineRole, Set<HitReactionType>>();
  const knock = new Map<BaselineRole, number[]>();
  const samples: Partial<Record<BaselineRole, number>> = {};
  const push = (role: BaselineRole, metric: keyof BaselineHitTargets, v: number) => {
    if (!perRole.has(role)) perRole.set(role, new Map());
    const m = perRole.get(role)!;
    if (!m.has(metric)) m.set(metric, []);
    m.get(metric)!.push(v);
  };

  r.moves.forEach((mv, i) => {
    const label = `moves[${i}]`;
    if (typeof mv !== 'object' || mv === null) {
      warnings.push(`${label}: not an object, skipped`);
      return;
    }
    const m = mv as Record<string, unknown>;
    if (!(BASELINE_ROLES as readonly unknown[]).includes(m.role)) {
      warnings.push(`${label}: role must be one of ${BASELINE_ROLES.join(', ')}; skipped`);
      return;
    }
    const role = m.role as BaselineRole;
    samples[role] = (samples[role] ?? 0) + 1;
    const vals: Record<string, unknown> = { ...m };
    if (isNum(m.hitstop)) {
      if (vals.hitstopAttacker === undefined) vals.hitstopAttacker = m.hitstop;
      if (vals.hitstopVictim === undefined) vals.hitstopVictim = m.hitstop;
    }
    for (const { key, metric, signed } of TIMED) {
      const v = vals[key];
      if (v === undefined) continue;
      if (!isNum(v) || (!signed && v < 0)) {
        warnings.push(`${label}.${key}: ${signed ? 'not a number' : 'must be a number ≥ 0'}, ignored`);
        continue;
      }
      push(role, metric, toFrames60(v, unit, fps));
    }
    if (m.knockbackMeters !== undefined) {
      if (isNum(m.knockbackMeters) && m.knockbackMeters >= 0) {
        if (!knock.has(role)) knock.set(role, []);
        knock.get(role)!.push(m.knockbackMeters);
      } else warnings.push(`${label}.knockbackMeters: must be a number ≥ 0, ignored`);
    }
    if (m.reaction !== undefined) {
      if ((REACTIONS as readonly unknown[]).includes(m.reaction)) {
        if (!reactions.has(role)) reactions.set(role, new Set());
        reactions.get(role)!.add(m.reaction as HitReactionType);
      } else warnings.push(`${label}.reaction: unknown reaction type, ignored`);
    }
  });
  if (Object.keys(samples).length === 0) return { ok: false, error: 'no usable measured move (each needs a valid "role")' };

  const tolFrames = (v: number) => Math.ceil(Math.max(tolF, (Math.abs(v) * tolP) / 100));
  const SIGNED: readonly string[] = ['advantageOnHit', 'advantageOnBlock'];
  const roles: BaselineProfile['roles'] = {};
  for (const role of BASELINE_ROLES) {
    const t: BaselineHitTargets = {};
    for (const [metric, vs] of perRole.get(role) ?? []) {
      const lo = Math.min(...vs);
      const hi = Math.max(...vs);
      let min = lo - tolFrames(lo);
      if (!SIGNED.includes(metric)) min = Math.max(metric === 'active' ? 1 : 0, min);
      (t as Record<string, BaselineRange>)[metric] = [min, hi + tolFrames(hi)];
    }
    const kb = knock.get(role);
    if (kb?.length) {
      const lo = Math.min(...kb);
      const hi = Math.max(...kb);
      const tol = (v: number) => Math.max(0.05, (v * tolP) / 100);
      t.knockback = [Math.round(Math.max(0, lo - tol(lo)) * 1000) / 1000, Math.round((hi + tol(hi)) * 1000) / 1000];
    }
    const rx = reactions.get(role);
    if (rx?.size) t.reactionTypes = REACTIONS.filter((x) => rx.has(x));
    if (Object.keys(t).length) roles[role] = t;
  }

  const profile: BaselineProfile = {
    id: referenceProfileId(name, takenIds),
    name,
    source: 'reference',
    description: `${typeof r.game === 'string' && r.game ? `${r.game}: ` : ''}measured ${Object.values(samples).reduce((a, b) => a + (b ?? 0), 0)} move(s), ±max(${tolF} f, ${tolP} %)`,
    roles,
    reference: {
      ...(typeof r.game === 'string' && r.game ? { game: r.game } : {}),
      sourceFps: unit === 'seconds' ? 60 : fps,
      sourceUnit: unit,
      toleranceFrames: tolF,
      tolerancePct: tolP,
      samples,
    },
  };
  if (inherits) profile.inherits = inherits;
  else warnings.push('no "inherits": metrics that were not measured (cues, hit shake, hit confirm, route escalation) are not checked');
  return { ok: true, profile, warnings };
}
