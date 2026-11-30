import type {
  ComboLink,
  CombatProject,
  EnemyProfile,
  FrameWindow,
  FrameWindowType,
  HitboxVolume,
  MoveData,
  PlayerStats,
  WeaponArchetype,
} from '../types/combat';
import { DEFAULT_FPS, ROOT_BONE } from './constants';

/**
 * Shared, pure combat math. Every feature (timeline, viewport, inspector, combos,
 * simulator, exporters, validator) MUST use these helpers so numbers agree across
 * the whole app. Frame ranges are 0-based and inclusive on both ends.
 */

export interface DamageContext {
  enemy?: EnemyProfile | null;
  player?: PlayerStats | null;
}

// ---------------------------------------------------------------- frames & time

export function framesToSeconds(frames: number, fps: number = DEFAULT_FPS): number {
  return frames / (fps > 0 ? fps : DEFAULT_FPS);
}

export function secondsToFrames(seconds: number, fps: number = DEFAULT_FPS): number {
  return Math.round(seconds * (fps > 0 ? fps : DEFAULT_FPS));
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Last valid frame index of a move. */
export function lastFrame(move: Pick<MoveData, 'totalFrames'>): number {
  return Math.max(0, Math.round(move.totalFrames) - 1);
}

/** Number of frames covered by an inclusive range (0 when inverted). */
export function rangeLength(r: { startFrame: number; endFrame: number }): number {
  return Math.max(0, r.endFrame - r.startFrame + 1);
}

export function isFrameInRange(frame: number, r: { startFrame: number; endFrame: number }): boolean {
  return frame >= r.startFrame && frame <= r.endFrame;
}

export function getWindowsOfType(move: MoveData, type: FrameWindowType): FrameWindow[] {
  return move.windows.filter((w) => w.type === type).sort((a, b) => a.startFrame - b.startFrame);
}

export function getWindowsAtFrame(move: MoveData, frame: number): FrameWindow[] {
  return move.windows.filter((w) => isFrameInRange(frame, w));
}

export function hasWindowAtFrame(move: MoveData, type: FrameWindowType, frame: number): boolean {
  return move.windows.some((w) => w.type === type && isFrameInRange(frame, w));
}

export function getActiveHitboxesAtFrame(move: MoveData, frame: number): HitboxVolume[] {
  return move.hitboxes.filter((h) => isFrameInRange(frame, h));
}

/** Count of distinct frames covered by at least one window of `type` (overlaps counted once). */
export function coveredFrameCount(move: MoveData, type: FrameWindowType): number {
  const total = Math.max(0, Math.round(move.totalFrames));
  let count = 0;
  for (let f = 0; f < total; f++) if (hasWindowAtFrame(move, type, f)) count++;
  return count;
}

/** Earliest start frame among windows of `type`, or null when the move has none. */
export function firstWindowStart(move: MoveData, type: FrameWindowType): number | null {
  const ws = getWindowsOfType(move, type);
  return ws.length ? ws[0].startFrame : null;
}

/** Coarse phase at a frame, using startup/active/recovery windows. Active wins over the others. */
export function getPhaseAtFrame(move: MoveData, frame: number): 'startup' | 'active' | 'recovery' | 'neutral' {
  if (hasWindowAtFrame(move, 'active', frame)) return 'active';
  if (hasWindowAtFrame(move, 'startup', frame)) return 'startup';
  if (hasWindowAtFrame(move, 'recovery', frame)) return 'recovery';
  return 'neutral';
}

/**
 * Frame of the SOURCE move at which the link's target move starts
 * (i.e. how many source frames are actually played before transitioning).
 * Priority: explicit `cancelFrame` -> first matching cancel window -> totalFrames.
 * Result is clamped to [1, totalFrames].
 */
export function getLinkStartFrame(source: MoveData, link: Pick<ComboLink, 'input' | 'cancelFrame'>): number {
  const total = Math.max(1, Math.round(source.totalFrames));
  let frame: number | null = null;
  if (typeof link.cancelFrame === 'number' && Number.isFinite(link.cancelFrame)) {
    frame = link.cancelFrame;
  } else {
    frame = firstWindowStart(source, link.input === 'dodge' ? 'dodge_cancel' : 'attack_cancel');
  }
  if (frame === null) return total;
  return clamp(Math.round(frame), 1, total);
}

// ---------------------------------------------------------------- damage

export function attackScale(player?: PlayerStats | null): number {
  return player ? Math.max(0, player.attackPower) / 100 : 1;
}

export function defenseScale(enemy?: EnemyProfile | null): number {
  if (!enemy) return 1;
  return 100 / (100 + Math.max(0, enemy.defense));
}

/** Final damage of a single hitbox hit (after attack scaling and enemy defense). */
export function computeHitDamage(move: MoveData, hitbox: HitboxVolume, ctx: DamageContext = {}): number {
  const raw = move.baseDamage * hitbox.damageMultiplier * attackScale(ctx.player);
  return Math.max(0, raw * defenseScale(ctx.enemy));
}

/** Poise damage of a single hitbox hit (not affected by attack power or defense). */
export function computeHitPoise(move: MoveData, hitbox: HitboxVolume): number {
  return Math.max(0, move.poiseDamage * hitbox.poiseMultiplier);
}

export interface MoveOutput {
  damage: number;
  poise: number;
  hits: number;
}

/**
 * Total output of a move when every hitbox connects. When `untilFrame` is given,
 * only hitboxes whose startFrame < untilFrame are counted (the move was cancelled).
 */
export function computeMoveOutput(move: MoveData, ctx: DamageContext = {}, untilFrame?: number): MoveOutput {
  let damage = 0;
  let poise = 0;
  let hits = 0;
  for (const hb of move.hitboxes) {
    if (untilFrame !== undefined && hb.startFrame >= untilFrame) continue;
    damage += computeHitDamage(move, hb, ctx);
    poise += computeHitPoise(move, hb);
    hits++;
  }
  return { damage, poise, hits };
}

// ---------------------------------------------------------------- combo routes

export interface RouteStep {
  move: MoveData;
  /** Frames of this move actually played before the next step starts (full length for the last step). */
  framesUsed: number;
  /** Link taken from this step into the next one (null for the last step or a broken link). */
  link: ComboLink | null;
  /** Absolute frame (from route start) at which this step begins. */
  startFrame: number;
  damage: number;
  poise: number;
  hits: number;
  stamina: number;
}

export interface RouteStats {
  steps: RouteStep[];
  totalFrames: number;
  totalSeconds: number;
  totalDamage: number;
  totalPoise: number;
  totalStamina: number;
  totalHits: number;
  /** Damage per second over the route duration. */
  dps: number;
  /** False when a consecutive pair has no ComboLink or a move id is missing. */
  valid: boolean;
  /** Index of the first step whose link to the next step is missing, else null. */
  brokenAt: number | null;
  /** Move ids that could not be found in the weapon. */
  missingMoveIds: string[];
}

export function findLink(source: MoveData, targetMoveId: string): ComboLink | null {
  return source.nextCombos.find((l) => l.targetMoveId === targetMoveId) ?? null;
}

/**
 * Totals for executing `moveIds` in order inside `weapon`. When step i links to
 * step i+1 the step is cut at `getLinkStartFrame`; missing links fall back to
 * playing the whole move and mark the route invalid.
 */
export function computeRouteStats(weapon: WeaponArchetype, moveIds: string[], ctx: DamageContext = {}): RouteStats {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const missingMoveIds = moveIds.filter((id) => !byId.has(id));
  const moves = moveIds.map((id) => byId.get(id)).filter((m): m is MoveData => !!m);
  const steps: RouteStep[] = [];
  let cursor = 0;
  let brokenAt: number | null = null;
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const next = moves[i + 1];
    const link = next ? findLink(move, next.id) : null;
    if (next && !link && brokenAt === null) brokenAt = i;
    const total = Math.max(1, Math.round(move.totalFrames));
    const framesUsed = next && link ? getLinkStartFrame(move, link) : total;
    const out = computeMoveOutput(move, ctx, next && link ? framesUsed : undefined);
    steps.push({
      move,
      framesUsed,
      link,
      startFrame: cursor,
      damage: out.damage,
      poise: out.poise,
      hits: out.hits,
      stamina: move.staminaCost,
    });
    cursor += framesUsed;
  }
  const totalFrames = cursor;
  const fps = moves[0]?.fps ?? DEFAULT_FPS;
  const totalSeconds = framesToSeconds(totalFrames, fps);
  const totalDamage = steps.reduce((s, x) => s + x.damage, 0);
  return {
    steps,
    totalFrames,
    totalSeconds,
    totalDamage,
    totalPoise: steps.reduce((s, x) => s + x.poise, 0),
    totalStamina: steps.reduce((s, x) => s + x.stamina, 0),
    totalHits: steps.reduce((s, x) => s + x.hits, 0),
    dps: totalSeconds > 0 ? totalDamage / totalSeconds : 0,
    valid: missingMoveIds.length === 0 && brokenAt === null && moves.length > 0,
    brokenAt,
    missingMoveIds,
  };
}

// ---------------------------------------------------------------- lookups

export function findWeapon(project: CombatProject, weaponId: string | null | undefined): WeaponArchetype | undefined {
  if (!weaponId) return undefined;
  return project.weapons.find((w) => w.id === weaponId);
}

export function findMove(
  project: CombatProject,
  moveId: string | null | undefined,
): { weapon: WeaponArchetype; move: MoveData } | undefined {
  if (!moveId) return undefined;
  for (const weapon of project.weapons) {
    const move = weapon.moves.find((m) => m.id === moveId);
    if (move) return { weapon, move };
  }
  return undefined;
}

export function findEnemy(project: CombatProject, enemyId: string | null | undefined): EnemyProfile | undefined {
  if (!enemyId) return undefined;
  return project.enemies.find((e) => e.id === enemyId);
}

/** Moves of a weapon that no other move links into (combo graph roots). */
export function getRootMoves(weapon: WeaponArchetype): MoveData[] {
  const targeted = new Set(weapon.moves.flatMap((m) => m.nextCombos.map((l) => l.targetMoveId)));
  return weapon.moves.filter((m) => !targeted.has(m.id));
}

// ---------------------------------------------------------------- v2 helpers

/** Bone a hitbox is attached to ('root' when unset or blank). */
export function getAttachBone(hb: Pick<HitboxVolume, 'attachBone'>): string {
  const b = hb.attachBone?.trim();
  return b ? b : ROOT_BONE;
}

/** Root motion segments sorted by start frame (empty when the move has none). */
export function getRootMotion(move: Pick<MoveData, 'rootMotion'>) {
  return [...(move.rootMotion ?? [])].sort((a, b) => a.startFrame - b.startFrame);
}

/** Feedback cues sorted by frame (empty when the move has none). */
export function getFeedbackCues(move: Pick<MoveData, 'feedbackCues'>) {
  return [...(move.feedbackCues ?? [])].sort((a, b) => a.frame - b.frame);
}

/** Cues whose frame lies in the half-open interval (fromFrame, toFrame] — used to fire cues during playback. */
export function getCuesCrossed(move: Pick<MoveData, 'feedbackCues'>, fromFrame: number, toFrame: number) {
  return (move.feedbackCues ?? []).filter((c) => c.frame > fromFrame && c.frame <= toFrame);
}
