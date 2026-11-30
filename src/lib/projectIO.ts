import type {
  ComboInput,
  ComboLink,
  ComboRoute,
  CombatProject,
  EnemyAttackPattern,
  EnemyProfile,
  EnemyTier,
  FeedbackCue,
  FeedbackCueType,
  FrameWindow,
  FrameWindowType,
  HitboxShape,
  HitboxVolume,
  MotionType,
  MoveData,
  PlayerStats,
  RootMotionEasing,
  RootMotionSegment,
  Vec3,
  WeaponArchetype,
  WeaponCategory,
} from '../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../types/combat';
import {
  COMBO_INPUTS,
  DEFAULT_FPS,
  ENEMY_TIERS,
  FEEDBACK_CUE_TYPES,
  HITBOX_SHAPES,
  MOTION_TYPES,
  ROOT_BONE,
  ROOT_MOTION_EASINGS,
  WEAPON_CATEGORIES,
  WINDOW_TYPES,
} from './constants';
import { createPlayerStats } from './factories';
import { createId } from './id';

/** Project (de)serialization with tolerant normalization of user-supplied JSON. */

export type ParseResult =
  | {
      ok: true;
      project: CombatProject;
      warnings: string[];
      /** Schema version of the source data when it was migrated (e.g. 1), else undefined. */
      migratedFrom?: number;
    }
  | { ok: false; error: string };

export function serializeProject(project: CombatProject): string {
  return JSON.stringify(project, null, 2);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d;
const vec3 = (v: unknown, d: Vec3): Vec3 =>
  Array.isArray(v) && v.length >= 3 ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])] : [...d];
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function normWindow(v: unknown): FrameWindow | null {
  if (!isObj(v)) return null;
  const startFrame = Math.round(num(v.startFrame, 0));
  return {
    id: str(v.id, createId('win')),
    type: oneOf<FrameWindowType>(v.type, WINDOW_TYPES, 'active'),
    startFrame,
    endFrame: Math.round(num(v.endFrame, startFrame)),
  };
}

function normHitbox(v: unknown): HitboxVolume | null {
  if (!isObj(v)) return null;
  return {
    id: str(v.id, createId('hb')),
    name: str(v.name, 'Hitbox'),
    shape: oneOf<HitboxShape>(v.shape, HITBOX_SHAPES, 'sphere'),
    startFrame: Math.round(num(v.startFrame, 0)),
    endFrame: Math.round(num(v.endFrame, 0)),
    position: vec3(v.position, [0, 1, 1]),
    rotation: vec3(v.rotation, [0, 0, 0]),
    scale: vec3(v.scale, [0.3, 0.3, 0.3]),
    damageMultiplier: num(v.damageMultiplier, 1),
    poiseMultiplier: num(v.poiseMultiplier, 1),
    ...(typeof v.attachBone === 'string' ? { attachBone: v.attachBone } : {}),
  };
}

function normRootMotion(v: unknown): RootMotionSegment | null {
  if (!isObj(v)) return null;
  const startFrame = Math.max(0, Math.round(num(v.startFrame, 0)));
  return {
    id: str(v.id, createId('rm')),
    startFrame,
    endFrame: Math.max(startFrame, Math.round(num(v.endFrame, startFrame))),
    forwardMeters: num(v.forwardMeters, 0),
    lateralMeters: num(v.lateralMeters, 0),
    yawDeg: num(v.yawDeg, 0),
    easing: oneOf<RootMotionEasing>(v.easing, ROOT_MOTION_EASINGS, 'linear'),
  };
}

function normCue(v: unknown): FeedbackCue | null {
  if (!isObj(v)) return null;
  const cue: FeedbackCue = {
    id: str(v.id, createId('cue')),
    frame: Math.max(0, Math.round(num(v.frame, 0))),
    type: oneOf<FeedbackCueType>(v.type, FEEDBACK_CUE_TYPES, 'sfx_swing'),
    intensity: Math.max(0, num(v.intensity, 0.6)),
  };
  if (typeof v.durationFrames === 'number' && Number.isFinite(v.durationFrames)) cue.durationFrames = Math.max(0, Math.round(v.durationFrames));
  if (typeof v.pitch === 'number' && Number.isFinite(v.pitch) && v.pitch > 0) cue.pitch = v.pitch;
  return cue;
}

function normPattern(v: unknown): EnemyAttackPattern | null {
  if (!isObj(v)) return null;
  const totalFrames = Math.max(1, Math.round(num(v.totalFrames, 60)));
  const f = (x: unknown, d: number) => Math.round(num(x, d));
  const p: EnemyAttackPattern = {
    id: str(v.id, createId('pat')),
    name: str(v.name, 'Attack'),
    totalFrames,
    telegraphStart: f(v.telegraphStart, 0),
    parryStart: f(v.parryStart, 0),
    parryEnd: f(v.parryEnd, 0),
    activeStart: f(v.activeStart, 0),
    activeEnd: f(v.activeEnd, 0),
    recoveryEnd: f(v.recoveryEnd, totalFrames - 1),
    unguardable: typeof v.unguardable === 'boolean' ? v.unguardable : false,
    damage: num(v.damage, 0),
    poiseDamage: num(v.poiseDamage, 0),
    motionType: oneOf<MotionType>(v.motionType, MOTION_TYPES, 'horizontal_slash'),
  };
  if (typeof v.phaseThresholdHpPct === 'number' && Number.isFinite(v.phaseThresholdHpPct)) p.phaseThresholdHpPct = v.phaseThresholdHpPct;
  return p;
}

function normLink(v: unknown): ComboLink | null {
  if (!isObj(v) || typeof v.targetMoveId !== 'string') return null;
  const link: ComboLink = {
    id: str(v.id, createId('lnk')),
    targetMoveId: v.targetMoveId,
    input: oneOf<ComboInput>(v.input, COMBO_INPUTS, 'light'),
  };
  if (typeof v.cancelFrame === 'number' && Number.isFinite(v.cancelFrame)) link.cancelFrame = Math.round(v.cancelFrame);
  return link;
}

function normMove(v: unknown): MoveData | null {
  if (!isObj(v)) return null;
  const move: MoveData = {
    id: str(v.id, createId('mv')),
    name: str(v.name, 'Move'),
    totalFrames: Math.max(1, Math.round(num(v.totalFrames, 40))),
    fps: num(v.fps, DEFAULT_FPS),
    staminaCost: num(v.staminaCost, 0),
    poiseDamage: num(v.poiseDamage, 0),
    baseDamage: num(v.baseDamage, 0),
    hitstopFrames: Math.round(num(v.hitstopFrames, 0)),
    knockback: vec3(v.knockback, [0, 0, 0]),
    motionType: oneOf<MotionType>(v.motionType, MOTION_TYPES, 'horizontal_slash'),
    windows: arr(v.windows).map(normWindow).filter((x): x is FrameWindow => !!x),
    hitboxes: arr(v.hitboxes).map(normHitbox).filter((x): x is HitboxVolume => !!x),
    nextCombos: arr(v.nextCombos).map(normLink).filter((x): x is ComboLink => !!x),
  };
  if (typeof v.description === 'string') move.description = v.description;
  if (typeof v.gameplayTag === 'string') move.gameplayTag = v.gameplayTag;
  if (isObj(v.graphPosition)) move.graphPosition = { x: num(v.graphPosition.x, 0), y: num(v.graphPosition.y, 0) };
  if (Array.isArray(v.rootMotion)) move.rootMotion = v.rootMotion.map(normRootMotion).filter((x): x is RootMotionSegment => !!x);
  if (Array.isArray(v.feedbackCues)) move.feedbackCues = v.feedbackCues.map(normCue).filter((x): x is FeedbackCue => !!x);
  if (typeof v.ueMontagePath === 'string') move.ueMontagePath = v.ueMontagePath;
  return move;
}

function normRoute(v: unknown): ComboRoute | null {
  if (!isObj(v)) return null;
  return {
    id: str(v.id, createId('route')),
    name: str(v.name, 'Route'),
    moveIds: arr(v.moveIds).filter((x): x is string => typeof x === 'string'),
  };
}

function normWeapon(v: unknown): WeaponArchetype | null {
  if (!isObj(v)) return null;
  return {
    id: str(v.id, createId('wpn')),
    name: str(v.name, 'Weapon'),
    category: oneOf<WeaponCategory>(v.category, WEAPON_CATEGORIES, 'custom'),
    description: str(v.description, ''),
    color: str(v.color, '#f97316'),
    bladeLength: num(v.bladeLength, 1),
    dualWield: typeof v.dualWield === 'boolean' ? v.dualWield : false,
    moves: arr(v.moves).map(normMove).filter((x): x is MoveData => !!x),
    comboRoutes: arr(v.comboRoutes).map(normRoute).filter((x): x is ComboRoute => !!x),
  };
}

function normEnemy(v: unknown): EnemyProfile | null {
  if (!isObj(v)) return null;
  const e: EnemyProfile = {
    id: str(v.id, createId('enm')),
    name: str(v.name, 'Enemy'),
    tier: oneOf<EnemyTier>(v.tier, ENEMY_TIERS, 'mob'),
    maxHp: num(v.maxHp, 500),
    maxPoise: num(v.maxPoise, 50),
    poiseRegenPerSec: num(v.poiseRegenPerSec, 10),
    defense: num(v.defense, 0),
    attackCadenceSec: num(v.attackCadenceSec, 2.5),
    attackDamage: num(v.attackDamage, 50),
  };
  if (typeof v.description === 'string') e.description = v.description;
  if (typeof v.color === 'string') e.color = v.color;
  if (Array.isArray(v.patterns)) e.patterns = v.patterns.map(normPattern).filter((x): x is EnemyAttackPattern => !!x);
  return e;
}

function normPlayer(v: unknown): PlayerStats {
  const d = createPlayerStats();
  if (!isObj(v)) return d;
  return {
    attackPower: num(v.attackPower, d.attackPower),
    maxStamina: num(v.maxStamina, d.maxStamina),
    staminaRegenPerSec: num(v.staminaRegenPerSec, d.staminaRegenPerSec),
    staminaRegenDelaySec: num(v.staminaRegenDelaySec, d.staminaRegenDelaySec),
  };
}

/** Makes sure active ids point at existing entities (falls back to the first available). */
export function sanitizeSelection(project: CombatProject): CombatProject {
  let weapon = project.weapons.find((w) => w.id === project.activeWeaponId);
  let move = weapon?.moves.find((m) => m.id === project.activeMoveId);
  if (!move && project.activeMoveId) {
    for (const w of project.weapons) {
      const m = w.moves.find((x) => x.id === project.activeMoveId);
      if (m) {
        weapon = w;
        move = m;
        break;
      }
    }
  }
  if (!weapon) weapon = project.weapons[0];
  if (!move) move = weapon?.moves[0];
  const enemy = project.enemies.find((e) => e.id === project.activeEnemyId) ?? project.enemies[0];
  const activeWeaponId = weapon?.id ?? null;
  const activeMoveId = move?.id ?? null;
  const activeEnemyId = enemy?.id ?? null;
  if (
    activeWeaponId === project.activeWeaponId &&
    activeMoveId === project.activeMoveId &&
    activeEnemyId === project.activeEnemyId
  ) {
    return project;
  }
  return { ...project, activeWeaponId, activeMoveId, activeEnemyId };
}

/** Normalizes an unknown value (parsed JSON) into a valid CombatProject. */
export function normalizeProject(raw: unknown): ParseResult {
  if (!isObj(raw)) return { ok: false, error: '프로젝트 JSON 최상위는 객체여야 합니다.' };
  if (!Array.isArray(raw.weapons)) return { ok: false, error: '"weapons" 배열이 없습니다.' };
  const warnings: string[] = [];
  // A file without a version predates schema versioning, i.e. v1.
  const version = num(raw.version, 1);
  if (version > PROJECT_SCHEMA_VERSION) warnings.push(`더 높은 스키마 버전(${version})의 파일입니다. 일부 필드가 무시될 수 있습니다.`);
  const weapons = raw.weapons.map(normWeapon).filter((x): x is WeaponArchetype => !!x);
  const enemies = arr(raw.enemies).map(normEnemy).filter((x): x is EnemyProfile => !!x);
  const project: CombatProject = {
    version: PROJECT_SCHEMA_VERSION,
    name: str(raw.name, 'Imported Project'),
    weapons,
    enemies,
    player: normPlayer(raw.player),
    activeWeaponId: typeof raw.activeWeaponId === 'string' ? raw.activeWeaponId : null,
    activeMoveId: typeof raw.activeMoveId === 'string' ? raw.activeMoveId : null,
    activeEnemyId: typeof raw.activeEnemyId === 'string' ? raw.activeEnemyId : null,
  };
  if (version < 2) {
    return { ok: true, project: sanitizeSelection(migrateProjectV1toV2(project)), warnings, migratedFrom: version };
  }
  return { ok: true, project: sanitizeSelection(project), warnings };
}

/**
 * v1 -> v2 migration. Keeps every existing field and injects safe v2 defaults:
 * hitbox.attachBone = 'root', move.rootMotion = [], move.feedbackCues = [], enemy.patterns = [].
 * Values already present are preserved (idempotent). `ueMontagePath` stays unset (exporters derive it).
 */
export function migrateProjectV1toV2(project: CombatProject): CombatProject {
  return {
    ...project,
    version: PROJECT_SCHEMA_VERSION,
    weapons: project.weapons.map((w) => ({
      ...w,
      moves: w.moves.map((m) => ({
        ...m,
        hitboxes: m.hitboxes.map((h) => ({ ...h, attachBone: h.attachBone ?? ROOT_BONE })),
        rootMotion: m.rootMotion ?? [],
        feedbackCues: m.feedbackCues ?? [],
      })),
    })),
    enemies: project.enemies.map((e) => ({ ...e, patterns: e.patterns ?? [] })),
  };
}

export function parseProjectJSON(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `JSON 파싱 실패: ${(e as Error).message}` };
  }
  return normalizeProject(raw);
}
