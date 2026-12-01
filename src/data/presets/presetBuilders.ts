/**
 * Small deterministic builders on top of `lib/factories` for hand-authored presets.
 * Every window / hitbox / link / route gets a stable explicit id derived from the
 * move id so `ProjectPreset.build()` always returns identical data.
 */
import type {
  ComboInput,
  ComboLink,
  ComboRoute,
  FrameWindow,
  FrameWindowType,
  HitboxVolume,
  MotionType,
  MoveData,
  Vec3,
} from '../../types/combat';
import { createComboLink, createHitbox, createMove, createRoute, createWindow } from '../../lib/factories';

const WINDOW_ID_SHORT: Record<FrameWindowType, string> = {
  startup: 'su',
  active: 'ac',
  recovery: 'rc',
  dodge_cancel: 'dc',
  attack_cancel: 'at',
  hyper_armor: 'ha',
  iframe: 'if',
  move_cancel: 'mc',
  jump_cancel: 'jc',
};

/** `[type, startFrame, endFrame]` (inclusive). */
export type WindowSpec = [FrameWindowType, number, number];

export interface HitboxSpec extends Partial<Omit<HitboxVolume, 'id'>> {
  /** Id suffix, e.g. `blade` -> `<moveId>_hb_blade`. */
  key: string;
  name: string;
  startFrame: number;
  endFrame: number;
}

/** `[targetMoveId, input, cancelFrame?]`. Link id = `<moveId>_lnk_<input>`. */
export type LinkSpec = [string, ComboInput] | [string, ComboInput, number];

export interface MoveSpec {
  id: string;
  name: string;
  totalFrames: number;
  staminaCost: number;
  poiseDamage: number;
  baseDamage: number;
  hitstopFrames: number;
  knockback: Vec3;
  motionType: MotionType;
  description: string;
  graph: [number, number];
  windows: WindowSpec[];
  hitboxes?: HitboxSpec[];
  links?: LinkSpec[];
}

/** Combo Graph layout grid: 300px columns, 170px rows (same spacing as the graph's Auto layout). */
export function grid(col: number, row: number): [number, number] {
  return [40 + col * 300, 40 + row * 170];
}

function buildWindows(moveId: string, specs: WindowSpec[]): FrameWindow[] {
  const counters = new Map<FrameWindowType, number>();
  return specs.map(([type, start, end]) => {
    const n = (counters.get(type) ?? 0) + 1;
    counters.set(type, n);
    const id = `${moveId}_win_${WINDOW_ID_SHORT[type]}${n > 1 ? n : ''}`;
    return { ...createWindow(type, start, end), id };
  });
}

function buildHitbox(moveId: string, spec: HitboxSpec): HitboxVolume {
  const { key, ...rest } = spec;
  const hb = createHitbox({ ...rest, id: `${moveId}_hb_${key}` });
  return {
    ...hb,
    position: [...hb.position] as Vec3,
    rotation: [...hb.rotation] as Vec3,
    scale: [...hb.scale] as Vec3,
  };
}

function buildLink(moveId: string, [target, input, cancelFrame]: LinkSpec): ComboLink {
  return { ...createComboLink(target, input, cancelFrame), id: `${moveId}_lnk_${input}` };
}

export function buildMove(spec: MoveSpec): MoveData {
  return createMove({
    id: spec.id,
    name: spec.name,
    totalFrames: spec.totalFrames,
    staminaCost: spec.staminaCost,
    poiseDamage: spec.poiseDamage,
    baseDamage: spec.baseDamage,
    hitstopFrames: spec.hitstopFrames,
    knockback: [...spec.knockback] as Vec3,
    motionType: spec.motionType,
    description: spec.description,
    graphPosition: { x: spec.graph[0], y: spec.graph[1] },
    windows: buildWindows(spec.id, spec.windows),
    hitboxes: (spec.hitboxes ?? []).map((h) => buildHitbox(spec.id, h)),
    nextCombos: (spec.links ?? []).map((l) => buildLink(spec.id, l)),
  });
}

export function buildRoute(id: string, name: string, moveIds: string[]): ComboRoute {
  return { ...createRoute(name, moveIds), id };
}
