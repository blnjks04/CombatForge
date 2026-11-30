/**
 * Pure helpers for enemy attack patterns (no React / three): invariant clamping for the editor,
 * pattern phase lookup, phase filtering and the synthetic MoveData that lets the shared
 * mannequin pose system animate an enemy pattern.
 */
import type { EnemyAttackPattern, EnemyProfile, HitboxVolume, MotionType, MoveData, Vec3 } from '../../types/combat';
import { deriveFallbackPattern } from '../../lib/factories';
import { DEFAULT_FPS } from '../../lib/constants';

/** Perfect parry = a press within the first PERFECT_PARRY_FRAMES frames of the parry window (offset 0..2). */
export const PERFECT_PARRY_FRAMES = 3;
export const MIN_PATTERN_FRAMES = 2;
export const MAX_PATTERN_FRAMES = 600;

/** Frame fields of a pattern, in invariant order (telegraph → active → recovery). */
export const ORDERED_FIELDS = ['telegraphStart', 'activeStart', 'activeEnd', 'recoveryEnd'] as const;
export type OrderedField = (typeof ORDERED_FIELDS)[number];
export type PatternFrameField = OrderedField | 'parryStart' | 'parryEnd' | 'totalFrames';
export type PatternNumberField = PatternFrameField | 'damage' | 'poiseDamage' | 'phaseThresholdHpPct';

const ri = (v: number, fallback = 0) => (Number.isFinite(v) ? Math.round(v) : fallback);
const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, ri(v, lo)));

/** True when the pattern satisfies the ARCHITECTURE §10.2 invariants. */
export function isPatternValid(p: EnemyAttackPattern): boolean {
  const last = p.totalFrames - 1;
  return (
    Number.isInteger(p.totalFrames) &&
    p.totalFrames >= 1 &&
    0 <= p.telegraphStart &&
    p.telegraphStart <= p.activeStart &&
    p.activeStart <= p.activeEnd &&
    p.activeEnd <= p.recoveryEnd &&
    p.recoveryEnd <= last &&
    0 <= p.parryStart &&
    p.parryStart <= p.parryEnd &&
    p.parryEnd <= last &&
    (p.phaseThresholdHpPct === undefined || (p.phaseThresholdHpPct >= 0 && p.phaseThresholdHpPct <= 100))
  );
}

type FramePatch = Pick<EnemyAttackPattern, PatternFrameField>;

function framesOf(p: EnemyAttackPattern): FramePatch {
  return {
    totalFrames: p.totalFrames,
    telegraphStart: p.telegraphStart,
    activeStart: p.activeStart,
    activeEnd: p.activeEnd,
    recoveryEnd: p.recoveryEnd,
    parryStart: p.parryStart,
    parryEnd: p.parryEnd,
  };
}

/** Clamps every frame field into the invariants, keeping the order (used for repair and after totalFrames edits). */
export function normalizePatternFrames(p: EnemyAttackPattern): FramePatch {
  const total = clampInt(p.totalFrames, MIN_PATTERN_FRAMES, MAX_PATTERN_FRAMES);
  const last = total - 1;
  const out = { ...framesOf(p), totalFrames: total };
  let prev = 0;
  for (const k of ORDERED_FIELDS) {
    out[k] = clampInt(out[k], prev, last);
    prev = out[k];
  }
  out.parryStart = clampInt(out.parryStart, 0, last);
  out.parryEnd = clampInt(out.parryEnd, out.parryStart, last);
  return out;
}

/**
 * Applies an edit of one frame field and returns the full set of frame fields that satisfy the
 * invariants: the edited value is clamped to [0, last]; neighbours are pushed so the order
 * telegraph ≤ activeStart ≤ activeEnd ≤ recoveryEnd and parryStart ≤ parryEnd always holds.
 */
export function applyFrameEdit(p: EnemyAttackPattern, field: PatternFrameField, value: number): FramePatch {
  if (field === 'totalFrames') return normalizePatternFrames({ ...p, totalFrames: value });
  const base = normalizePatternFrames(p);
  const last = base.totalFrames - 1;
  const v = clampInt(value, 0, last);
  if (field === 'parryStart') return { ...base, parryStart: v, parryEnd: Math.max(base.parryEnd, v) };
  if (field === 'parryEnd') return { ...base, parryEnd: v, parryStart: Math.min(base.parryStart, v) };
  const idx = ORDERED_FIELDS.indexOf(field);
  const out = { ...base, [field]: v };
  for (let j = idx - 1; j >= 0; j--) out[ORDERED_FIELDS[j]] = Math.min(out[ORDERED_FIELDS[j]], out[ORDERED_FIELDS[j + 1]]);
  for (let j = idx + 1; j < ORDERED_FIELDS.length; j++) out[ORDERED_FIELDS[j]] = Math.max(out[ORDERED_FIELDS[j]], out[ORDERED_FIELDS[j - 1]]);
  return out;
}

/** Only the keys whose value differs from `p` (keeps undo steps minimal). */
export function diffPatch<T extends object>(p: T, next: Partial<T>): Partial<T> {
  const patch: Partial<T> = {};
  for (const k of Object.keys(next) as (keyof T)[]) if (next[k] !== p[k]) patch[k] = next[k];
  return patch;
}

// ----------------------------------------------------------------------------- phases

export type PatternPhase = 'windup' | 'telegraph' | 'active' | 'recovery' | 'tail';

/**
 * Phase of a pattern at a pattern-relative frame:
 * windup [0, telegraphStart) · telegraph [telegraphStart, activeStart) · active [activeStart, activeEnd] ·
 * recovery (activeEnd, recoveryEnd] · tail (recoveryEnd, totalFrames-1].
 */
export function getPatternPhase(p: EnemyAttackPattern, frame: number): PatternPhase {
  if (frame < p.telegraphStart) return 'windup';
  if (frame < p.activeStart) return 'telegraph';
  if (frame <= p.activeEnd) return 'active';
  if (frame <= p.recoveryEnd) return 'recovery';
  return 'tail';
}

export function isInParryWindow(p: EnemyAttackPattern, frame: number): boolean {
  return frame >= p.parryStart && frame <= p.parryEnd;
}

/** Last frame of the perfect sub-window (inclusive). */
export function perfectParryEnd(p: EnemyAttackPattern): number {
  return Math.min(p.parryEnd, p.parryStart + PERFECT_PARRY_FRAMES - 1);
}

/** The patterns an enemy uses (fallback derived from cadence/damage when it has none). */
export function getEnemyPatterns(enemy: EnemyProfile): EnemyAttackPattern[] {
  return enemy.patterns && enemy.patterns.length > 0 ? enemy.patterns : [deriveFallbackPattern(enemy)];
}

/** Patterns available at the given HP% (threshold patterns only while hpPct <= threshold). */
export function getAvailablePatterns(patterns: EnemyAttackPattern[], hpPct: number): EnemyAttackPattern[] {
  return patterns.filter((p) => p.phaseThresholdHpPct === undefined || hpPct <= p.phaseThresholdHpPct);
}

/** Highest phase threshold among the patterns (null = single-phase enemy). */
export function getPhaseThreshold(patterns: EnemyAttackPattern[]): number | null {
  const ts = patterns.map((p) => p.phaseThresholdHpPct).filter((t): t is number => typeof t === 'number');
  return ts.length ? Math.max(...ts) : null;
}

/** 1 = base phase; 2 = at least one threshold pattern is unlocked. */
export function getEnemyPhase(patterns: EnemyAttackPattern[], hpPct: number): 1 | 2 {
  const t = getPhaseThreshold(patterns);
  return t !== null && hpPct <= t ? 2 : 1;
}

// ----------------------------------------------------------------------------- synthetic move

/**
 * Enemy hit volume per motion family, in enemy-root space at scale 1 (same conventions as
 * HitboxVolume: capsule length along local +Y, rotation degrees). Scaled by the enemy body scale.
 */
const ENEMY_STRIKE: Record<MotionType, Pick<HitboxVolume, 'shape' | 'position' | 'rotation' | 'scale'>> = {
  horizontal_slash: { shape: 'capsule', position: [0, 1.15, 1.15], rotation: [0, 0, 90], scale: [0.35, 1.6, 0.35] },
  vertical_slam: { shape: 'capsule', position: [0, 0.9, 1.25], rotation: [90, 0, 0], scale: [0.32, 1.5, 0.32] },
  thrust: { shape: 'capsule', position: [0, 1.2, 1.4], rotation: [90, 0, 0], scale: [0.24, 1.9, 0.24] },
  spin: { shape: 'sphere', position: [0, 1.0, 0.2], rotation: [0, 0, 0], scale: [1.75, 1.75, 1.75] },
  dodge: { shape: 'sphere', position: [0, 1.0, 0.9], rotation: [0, 0, 0], scale: [0.9, 0.9, 0.9] },
};

/** The enemy's strike volume for a pattern (active frames = the pattern's active frames). */
export function getEnemyStrikeHitbox(p: EnemyAttackPattern, bodyScale = 1): HitboxVolume {
  const s = ENEMY_STRIKE[p.motionType] ?? ENEMY_STRIKE.horizontal_slash;
  const mul = (v: Vec3): Vec3 => [v[0] * bodyScale, v[1] * bodyScale, v[2] * bodyScale];
  return {
    id: `${p.id}_strike`,
    name: 'Strike',
    shape: s.shape,
    startFrame: p.activeStart,
    endFrame: p.activeEnd,
    position: mul(s.position),
    rotation: [...s.rotation] as Vec3,
    scale: mul(s.scale),
    damageMultiplier: 1,
    poiseMultiplier: 1,
  };
}

/**
 * MoveData built from a pattern so `computePose` animates the enemy: startup = telegraph
 * [telegraphStart, activeStart-1], active = [activeStart, activeEnd], recovery = (activeEnd, recoveryEnd].
 */
export function buildPatternMove(p: EnemyAttackPattern, bodyScale = 1): MoveData {
  const windows: MoveData['windows'] = [];
  if (p.activeStart > p.telegraphStart)
    windows.push({ id: `${p.id}_su`, type: 'startup', startFrame: p.telegraphStart, endFrame: p.activeStart - 1 });
  windows.push({ id: `${p.id}_ac`, type: 'active', startFrame: p.activeStart, endFrame: p.activeEnd });
  if (p.recoveryEnd > p.activeEnd)
    windows.push({ id: `${p.id}_rc`, type: 'recovery', startFrame: p.activeEnd + 1, endFrame: p.recoveryEnd });
  return {
    id: `${p.id}_move`,
    name: p.name,
    totalFrames: p.totalFrames,
    fps: DEFAULT_FPS,
    staminaCost: 0,
    poiseDamage: p.poiseDamage,
    baseDamage: p.damage,
    hitstopFrames: 0,
    knockback: [0, 0, 0],
    motionType: p.motionType,
    windows,
    hitboxes: [getEnemyStrikeHitbox(p, bodyScale)],
    nextCombos: [],
  };
}
