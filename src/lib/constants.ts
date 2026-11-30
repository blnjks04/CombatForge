import type { ComboInput, EnemyTier, FrameWindowType, HitboxShape, MotionType, WeaponCategory } from '../types/combat';

export const DEFAULT_FPS = 60;
export const STORAGE_KEY = 'combatforge3d.project.v1';
export const HISTORY_LIMIT = 200;
export const PLAYBACK_SPEEDS = [0.25, 0.5, 1] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export interface WindowTypeMeta {
  label: string;
  short: string;
  /** Track color (hex). */
  color: string;
  description: string;
}

/** Ordered as the timeline rows are drawn (top to bottom). */
export const WINDOW_TYPES: readonly FrameWindowType[] = [
  'startup',
  'active',
  'recovery',
  'dodge_cancel',
  'attack_cancel',
  'hyper_armor',
  'iframe',
];

export const WINDOW_TYPE_META: Record<FrameWindowType, WindowTypeMeta> = {
  startup: { label: 'Startup', short: 'SU', color: '#facc15', description: '선딜: 공격 판정 전 준비 구간' },
  active: { label: 'Active', short: 'AC', color: '#ef4444', description: '판정: 공격이 적중할 수 있는 구간' },
  recovery: { label: 'Recovery', short: 'RC', color: '#3b82f6', description: '후딜: 판정 후 복귀 구간' },
  dodge_cancel: { label: 'Dodge Cancel', short: 'DC', color: '#22c55e', description: '회피로 캔슬 가능한 구간' },
  attack_cancel: { label: 'Attack Cancel', short: 'AT', color: '#06b6d4', description: '다음 공격으로 캔슬 가능한 구간' },
  hyper_armor: { label: 'Hyper Armor', short: 'HA', color: '#a855f7', description: '슈퍼아머: 피격 경직 무시 구간' },
  iframe: { label: 'I-Frame', short: 'IF', color: '#f8fafc', description: '무적: 피해를 받지 않는 구간' },
};

export const MOTION_TYPES: readonly MotionType[] = ['horizontal_slash', 'vertical_slam', 'thrust', 'spin', 'dodge'];
export const MOTION_TYPE_LABELS: Record<MotionType, string> = {
  horizontal_slash: 'Horizontal Slash',
  vertical_slam: 'Vertical Slam',
  thrust: 'Thrust',
  spin: 'Spin',
  dodge: 'Dodge',
};

export const HITBOX_SHAPES: readonly HitboxShape[] = ['sphere', 'capsule', 'box'];
export const HITBOX_SHAPE_LABELS: Record<HitboxShape, string> = { sphere: 'Sphere', capsule: 'Capsule', box: 'Box' };

export const COMBO_INPUTS: readonly ComboInput[] = ['light', 'heavy', 'dodge', 'jump', 'parry'];
export const COMBO_INPUT_META: Record<ComboInput, { label: string; color: string }> = {
  light: { label: 'Light', color: '#38bdf8' },
  heavy: { label: 'Heavy', color: '#f97316' },
  dodge: { label: 'Dodge', color: '#22c55e' },
  jump: { label: 'Jump', color: '#eab308' },
  parry: { label: 'Parry', color: '#e879f9' },
};

export const ENEMY_TIERS: readonly EnemyTier[] = ['mob', 'elite', 'boss'];
export const ENEMY_TIER_LABELS: Record<EnemyTier, string> = { mob: 'Mob', elite: 'Elite', boss: 'Boss' };

export const WEAPON_CATEGORIES: readonly WeaponCategory[] = [
  'greatsword',
  'katana',
  'twin_daggers',
  'straight_sword',
  'spear',
  'custom',
];
export const WEAPON_CATEGORY_LABELS: Record<WeaponCategory, string> = {
  greatsword: 'Greatsword',
  katana: 'Katana',
  twin_daggers: 'Twin Daggers',
  straight_sword: 'Straight Sword',
  spear: 'Spear',
  custom: 'Custom',
};

export type TabId = 'studio' | 'balance' | 'combo' | 'export';
export const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'studio', label: 'Studio' },
  { id: 'balance', label: 'Balance Sim' },
  { id: 'combo', label: 'Combo Graph' },
  { id: 'export', label: 'Export & Validate' },
];

/** Training dummy placement shared by the viewport (and anything that reasons about reach). */
export const DUMMY = {
  /** Dummy capsule base center on the ground plane, meters. Character faces +Z. */
  position: [0, 0, 1.6] as [number, number, number],
  radius: 0.35,
  height: 1.8,
};
