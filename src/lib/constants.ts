import type {
  CancelCondition,
  ComboInput,
  CueTrigger,
  EnemyTier,
  FeedbackCueType,
  FrameWindowType,
  HitboxShape,
  HitReactionType,
  HitstopMode,
  InputDirection,
  MotionType,
  RootMotionEasing,
  WeaponCategory,
} from '../types/combat';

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
  // v3 (appended so the existing row order is unchanged)
  'move_cancel',
  'jump_cancel',
];

export const WINDOW_TYPE_META: Record<FrameWindowType, WindowTypeMeta> = {
  startup: { label: 'Startup', short: 'SU', color: '#facc15', description: '선딜: 공격 판정 전 준비 구간' },
  active: { label: 'Active', short: 'AC', color: '#ef4444', description: '판정: 공격이 적중할 수 있는 구간' },
  recovery: { label: 'Recovery', short: 'RC', color: '#3b82f6', description: '후딜: 판정 후 복귀 구간' },
  dodge_cancel: { label: 'Dodge Cancel', short: 'DC', color: '#22c55e', description: '회피로 캔슬 가능한 구간' },
  attack_cancel: { label: 'Attack Cancel', short: 'AT', color: '#06b6d4', description: '다음 공격으로 캔슬 가능한 구간' },
  hyper_armor: { label: 'Hyper Armor', short: 'HA', color: '#a855f7', description: '슈퍼아머: 피격 경직 무시 구간' },
  iframe: { label: 'I-Frame', short: 'IF', color: '#f8fafc', description: '무적: 피해를 받지 않는 구간' },
  move_cancel: { label: 'Move Cancel', short: 'MC', color: '#6366f1', description: '이동 입력으로 캔슬 가능한 구간 (걷기·달리기로 후딜 탈출)' },
  jump_cancel: { label: 'Jump Cancel', short: 'JC', color: '#fb7185', description: '점프 입력으로 캔슬 가능한 구간' },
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

export type TabId = 'studio' | 'balance' | 'combo' | 'duel' | 'export';
export const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'studio', label: 'Studio' },
  { id: 'balance', label: 'Balance Sim' },
  { id: 'combo', label: 'Combo Graph' },
  { id: 'duel', label: 'Duel Arena' },
  { id: 'export', label: 'Export & Validate' },
];

/** Training dummy placement shared by the viewport (and anything that reasons about reach). */
export const DUMMY = {
  /** Dummy capsule base center on the ground plane, meters. Character faces +Z. */
  position: [0, 0, 1.6] as [number, number, number],
  radius: 0.35,
  height: 1.8,
};

// ----------------------------------------------------------------------------- v2 (Phase 3)

/** Bone name meaning "character root space" for HitboxVolume.attachBone. */
export const ROOT_BONE = 'root';

export const ROOT_MOTION_EASINGS: readonly RootMotionEasing[] = ['linear', 'ease_in', 'ease_out', 'ease_in_out'];
export const ROOT_MOTION_EASING_LABELS: Record<RootMotionEasing, string> = {
  linear: 'Linear',
  ease_in: 'Ease In',
  ease_out: 'Ease Out',
  ease_in_out: 'Ease In-Out',
};
/** Track color of the Root Motion timeline row. */
export const ROOT_MOTION_COLOR = '#f59e0b';

export const FEEDBACK_CUE_TYPES: readonly FeedbackCueType[] = [
  'camera_shake',
  'sfx_swing',
  'sfx_impact',
  'vfx_spark',
  // v3 (appended)
  'rumble',
  'hit_flash',
  'screen_flash',
  'fov_kick',
  'slow_mo',
];
export const FEEDBACK_CUE_META: Record<FeedbackCueType, { label: string; short: string; color: string; description: string }> = {
  camera_shake: { label: 'Camera Shake', short: 'CAM', color: '#f472b6', description: '카메라 셰이크 (트라우마 기반)' },
  sfx_swing: { label: 'Swing SFX', short: 'SWG', color: '#a3e635', description: '휘두르기 효과음 (필터드 노이즈)' },
  sfx_impact: { label: 'Impact SFX', short: 'IMP', color: '#fb923c', description: '타격 효과음 (저음 펀치 + 금속 배음)' },
  vfx_spark: { label: 'Spark VFX', short: 'VFX', color: '#fde047', description: '타격 스파크 이펙트' },
  rumble: { label: 'Rumble', short: 'RMB', color: '#a78bfa', description: '컨트롤러 진동 (Gamepad API + 화면 표시)' },
  hit_flash: { label: 'Hit Flash', short: 'HFL', color: '#fecaca', description: '피격 대상 머티리얼 번쩍임' },
  screen_flash: { label: 'Screen Flash', short: 'SFL', color: '#e2e8f0', description: '전체 화면 플래시' },
  fov_kick: { label: 'FOV Kick', short: 'FOV', color: '#38bdf8', description: '카메라 시야각 펀치 (+ = 넓어짐)' },
  slow_mo: { label: 'Slow Motion', short: 'SLO', color: '#2dd4bf', description: '전역 슬로 모션 (실제 60Hz 틱 기준 지속)' },
};

// ----------------------------------------------------------------------------- v3 (Phase 4)

/** Backup key for an autosave that could not be read on boot (raw string, never parsed). */
export const CORRUPT_STORAGE_KEY = `${STORAGE_KEY}.corrupt`;
/** Feel Lab settings (useLabStore). Not part of the project file. */
export const LAB_STORAGE_KEY = 'combatforge3d.lab.v1';

interface EnumMeta {
  label: string;
  short: string;
  color: string;
  description: string;
}

/** When a cancel window / combo link may fire. Undefined on the data = 'always'. */
export const CANCEL_CONDITIONS: readonly CancelCondition[] = ['always', 'on_hit', 'on_whiff', 'on_block'];
export const CANCEL_CONDITION_META: Record<CancelCondition, EnumMeta> = {
  always: { label: 'Always', short: 'ANY', color: '#94a3b8', description: '항상 (적중 여부 무관)' },
  on_hit: { label: 'On Hit', short: 'HIT', color: '#ef4444', description: '이번 동작이 가드되지 않은 대상에 적중했을 때만' },
  on_whiff: { label: 'On Whiff', short: 'WHF', color: '#64748b', description: '아직 아무것도 맞히지 못했을 때만 (헛침)' },
  on_block: { label: 'On Block', short: 'BLK', color: '#38bdf8', description: '가드당했을 때만' },
};

/** What fires a feedback cue. Undefined on the data = 'frame'. */
export const CUE_TRIGGERS: readonly CueTrigger[] = ['frame', 'on_hit', 'on_whiff', 'on_block'];
export const CUE_TRIGGER_META: Record<CueTrigger, EnumMeta> = {
  frame: { label: 'Frame', short: 'F', color: '#94a3b8', description: '재생 헤드가 지정 프레임을 지날 때' },
  on_hit: { label: 'On Hit', short: 'HIT', color: '#ef4444', description: '히트박스가 적중한 순간 (+ 지연)' },
  on_whiff: { label: 'On Whiff', short: 'WHF', color: '#64748b', description: '마지막 판정 프레임까지 아무것도 맞히지 못했을 때' },
  on_block: { label: 'On Block', short: 'BLK', color: '#38bdf8', description: '가드당한 순간 (+ 지연)' },
};

export const HIT_REACTION_TYPES: readonly HitReactionType[] = ['none', 'flinch', 'stagger', 'launch', 'knockdown'];
export const HIT_REACTION_META: Record<HitReactionType, EnumMeta> = {
  none: { label: 'None', short: '—', color: '#64748b', description: '경직 모션 없음 (수치만 적용)' },
  flinch: { label: 'Flinch', short: 'FLN', color: '#fbbf24', description: '가벼운 움찔 (짧은 경직)' },
  stagger: { label: 'Stagger', short: 'STG', color: '#f97316', description: '크게 휘청임 (긴 경직)' },
  launch: { label: 'Launch', short: 'LCH', color: '#38bdf8', description: '공중으로 띄움 (launchHeightMeters)' },
  knockdown: { label: 'Knockdown', short: 'KD', color: '#ef4444', description: '넘어뜨림 (다운)' },
};

export const HITSTOP_MODES: readonly HitstopMode[] = ['freeze', 'slow'];
export const HITSTOP_MODE_META: Record<HitstopMode, EnumMeta> = {
  freeze: { label: 'Freeze', short: 'FRZ', color: '#e2e8f0', description: '완전 정지 (기존 방식)' },
  slow: { label: 'Slow', short: 'SLW', color: '#2dd4bf', description: '느리게 재생 (slowScale 배속)' },
};

export const INPUT_DIRECTIONS: readonly InputDirection[] = ['any', 'neutral', 'forward', 'back', 'left', 'right'];
export const INPUT_DIRECTION_META: Record<InputDirection, EnumMeta> = {
  any: { label: 'Any', short: '*', color: '#94a3b8', description: '방향 무관' },
  neutral: { label: 'Neutral', short: '●', color: '#cbd5e1', description: '방향키 입력 없음' },
  forward: { label: 'Forward', short: '↑', color: '#22c55e', description: '앞 (캐릭터가 보는 방향)' },
  back: { label: 'Back', short: '↓', color: '#f97316', description: '뒤' },
  left: { label: 'Left', short: '←', color: '#38bdf8', description: '왼쪽' },
  right: { label: 'Right', short: '→', color: '#e879f9', description: '오른쪽' },
};

/** Studio / Duel preview tick rates (useLabStore.previewFps). 60 = the tool's native rate. */
export const PREVIEW_FPS_OPTIONS = [60, 30, 20] as const;
export type PreviewFps = (typeof PREVIEW_FPS_OPTIONS)[number];
