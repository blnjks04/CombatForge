/**
 * Sanitizer of `CombatProject.baseline` for project files (called by lib/projectIO, like every v3
 * field): unknown keys / enum values are dropped, numbers must be finite, ranges are [min|null,
 * max|null] with min ≤ max, intensity / tempo are clamped to 0.5..1.5. Idempotent: sanitizing a
 * sanitized value returns a deep-equal value (project round trips are stable).
 *
 * Imports types and constants only (projectIO depends on it).
 */
import type {
  BaselineHitTargets,
  BaselineProfile,
  BaselineRange,
  BaselineReferenceInfo,
  BaselineRole,
  BaselineRouteTargets,
  BaselineSettings,
  BaselineWeaponSetting,
  BaselineWeightClass,
  HitReactionType,
} from '../../types/combat';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const ROLES: readonly BaselineRole[] = ['opener', 'followup', 'heavy', 'launcher', 'finisher', 'multi'];
const CLASSES: readonly BaselineWeightClass[] = ['light', 'medium', 'heavy'];
const REACTIONS: readonly HitReactionType[] = ['none', 'flinch', 'stagger', 'launch', 'knockdown'];
const DEFAULT_IDS = ['default_light', 'default_medium', 'default_heavy'];

/** Range keys of a hit row, in output order. */
const HIT_RANGE_KEYS = [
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
  'realTicks',
  'hitShake',
  'cueSwing',
  'cueImpact',
  'cueShake',
  'cueAccent',
] as const;
const ROUTE_RANGE_KEYS = ['hitstopRise', 'hitstopPeak', 'damageRise', 'reactionPeak', 'ticksPerAttack'] as const;

const KNOB = { min: 0.5, max: 1.5 };
const knob = (v: unknown): number | undefined => (isNum(v) ? Math.min(KNOB.max, Math.max(KNOB.min, v)) : undefined);

function normRange(v: unknown): BaselineRange | undefined {
  if (!Array.isArray(v) || v.length !== 2) return undefined;
  const a = v[0] === null ? null : isNum(v[0]) ? v[0] : undefined;
  const b = v[1] === null ? null : isNum(v[1]) ? v[1] : undefined;
  if (a === undefined || b === undefined || (a === null && b === null)) return undefined;
  return a !== null && b !== null && a > b ? [b, a] : [a, b];
}

function normHitTargets(v: unknown): BaselineHitTargets | undefined {
  if (!isObj(v)) return undefined;
  const out: BaselineHitTargets = {};
  for (const key of HIT_RANGE_KEYS) {
    const rg = normRange(v[key]);
    if (rg) out[key] = rg;
    if (key === 'knockback' && Array.isArray(v.reactionTypes)) {
      const types = REACTIONS.filter((t) => (v.reactionTypes as unknown[]).includes(t));
      if (types.length) out.reactionTypes = types;
    }
  }
  return out;
}

function normRouteTargets(v: unknown): BaselineRouteTargets | undefined {
  if (!isObj(v)) return undefined;
  const out: BaselineRouteTargets = {};
  for (const key of ROUTE_RANGE_KEYS) {
    const rg = normRange(v[key]);
    if (rg) out[key] = rg;
    if (key === 'reactionPeak' && typeof v.requireTrueCombos === 'boolean') out.requireTrueCombos = v.requireTrueCombos;
  }
  return out;
}

function normReference(v: unknown): BaselineReferenceInfo | undefined {
  if (!isObj(v)) return undefined;
  const samples: BaselineReferenceInfo['samples'] = {};
  if (isObj(v.samples)) for (const r of ROLES) if (isNum(v.samples[r]) && v.samples[r] >= 0) samples[r] = Math.round(v.samples[r] as number);
  const out: BaselineReferenceInfo = {
    sourceFps: isNum(v.sourceFps) && v.sourceFps > 0 ? v.sourceFps : 60,
    sourceUnit: v.sourceUnit === 'seconds' ? 'seconds' : 'frames',
    toleranceFrames: isNum(v.toleranceFrames) ? Math.min(60, Math.max(0, v.toleranceFrames)) : 2,
    tolerancePct: isNum(v.tolerancePct) ? Math.min(100, Math.max(0, v.tolerancePct)) : 15,
    samples,
  };
  return typeof v.game === 'string' && v.game ? { game: v.game, ...out } : out;
}

function normProfile(v: unknown): BaselineProfile | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id || DEFAULT_IDS.includes(v.id)) return null;
  const roles: BaselineProfile['roles'] = {};
  if (isObj(v.roles))
    for (const r of ROLES) {
      const t = normHitTargets(v.roles[r]);
      if (t) roles[r] = t;
    }
  const out: BaselineProfile = {
    id: v.id,
    name: typeof v.name === 'string' && v.name ? v.name : v.id,
    source: v.source === 'reference' ? 'reference' : 'custom',
    roles,
  };
  if ((CLASSES as readonly unknown[]).includes(v.inherits)) out.inherits = v.inherits as BaselineWeightClass;
  if (typeof v.description === 'string' && v.description) out.description = v.description;
  const route = normRouteTargets(v.route);
  if (route) out.route = route;
  const ref = normReference(v.reference);
  if (ref) out.reference = ref;
  return out;
}

function normWeaponSetting(v: unknown): BaselineWeaponSetting | null {
  if (!isObj(v)) return null;
  const out: BaselineWeaponSetting = {};
  if (typeof v.profileId === 'string' && v.profileId) out.profileId = v.profileId;
  const i = knob(v.intensity);
  if (i !== undefined) out.intensity = i;
  const t = knob(v.tempo);
  if (t !== undefined) out.tempo = t;
  return out;
}

/** `project.baseline` from unknown JSON; undefined when absent or not an object. */
export function normBaseline(v: unknown): BaselineSettings | undefined {
  if (!isObj(v)) return undefined;
  const out: BaselineSettings = {};
  if (Array.isArray(v.profiles)) {
    const seen = new Set<string>();
    out.profiles = [];
    for (const p of v.profiles.map(normProfile)) {
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      out.profiles.push(p);
    }
  }
  if (isObj(v.weapons)) {
    out.weapons = {};
    for (const [id, s] of Object.entries(v.weapons)) {
      const n = normWeaponSetting(s);
      if (n) out.weapons[id] = n;
    }
  }
  if (isObj(v.moveRoles)) {
    out.moveRoles = {};
    for (const [id, r] of Object.entries(v.moveRoles)) if ((ROLES as readonly unknown[]).includes(r)) out.moveRoles[id] = r as BaselineRole;
  }
  return out;
}
