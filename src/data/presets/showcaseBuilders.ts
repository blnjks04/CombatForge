/**
 * Deterministic builders for presets that carry schema v3 hit-feel data (used by the Feel Showcase).
 * They sit on top of `buildMove` (same window / hitbox ids) and add what the v2 helpers cannot
 * express: window conditions, several links with the same input (direction), link blend / condition,
 * cues with trigger / delay / hitbox filter / new kinds, and the v3 move fields.
 *
 * Every object is written with its keys in the order `lib/projectIO` normalises them, so a preset
 * survives export → import byte-identical. Ids are derived from the move id (stable).
 */
import type {
  AnimSpeedSegment,
  CancelCondition,
  ChargeSettings,
  ComboInput,
  ComboLink,
  FeedbackCue,
  FeedbackCueType,
  FrameWindowType,
  HitReaction,
  HitstopSettings,
  HurtboxWindow,
  InputDirection,
  MoveData,
  TargetingSettings,
} from '../../types/combat';
import { createHitReaction, createHitstopSettings } from '../../lib/factories';
import { getWhiffFrame, predictContacts } from '../../lib/feelTimeline';
import { type HitboxSpec, type MoveSpec, buildMove } from './presetBuilders';
import { CUE_SHORT, type RootMotionSpec, withFeel } from './presetFeel';

/** `[type, startFrame, endFrame, condition?]` (inclusive). The condition only means something on cancel windows. */
export type ShowcaseWindowSpec = [FrameWindowType, number, number] | [FrameWindowType, number, number, CancelCondition];

export interface ShowcaseLinkSpec {
  to: string;
  input: ComboInput;
  condition?: CancelCondition;
  blendFrames?: number;
  direction?: InputDirection;
}

export interface ShowcaseCueSpec {
  type: FeedbackCueType;
  intensity: number;
  /**
   * Frame for `trigger: 'frame'` (required then). For on_hit / on_block / on_whiff it is only the
   * editor hint; omit it and the predicted contact (of `hitbox`, else the first) / whiff frame is used.
   */
  frame?: number;
  durationFrames?: number;
  pitch?: number;
  trigger?: 'frame' | 'on_hit' | 'on_block' | 'on_whiff';
  delayFrames?: number;
  /** Hitbox key (as in `HitboxSpec.key`): the cue only reacts to that hitbox. */
  hitbox?: string;
  timeScale?: number;
  fovDeg?: number;
  color?: string;
}

export interface ShowcaseMoveSpec extends Omit<MoveSpec, 'windows' | 'links' | 'hitstopFrames'> {
  windows: ShowcaseWindowSpec[];
  hitboxes?: HitboxSpec[];
  links?: ShowcaseLinkSpec[];
  rootMotion?: RootMotionSpec[];
  cues?: ShowcaseCueSpec[];
  /** Authored hitstop (attacks). The legacy `hitstopFrames` mirrors the longer of the two stops (0 without). */
  hitstop?: Pick<HitstopSettings, 'attackerFrames' | 'victimFrames'> & Partial<HitstopSettings>;
  hitReaction?: Partial<HitReaction> & Pick<HitReaction, 'type' | 'hitstunFrames' | 'blockstunFrames'>;
  /** `[startFrame, endFrame, rate]`. */
  animSpeed?: [number, number, number][];
  charge?: ChargeSettings;
  inputBufferFrames?: number;
  targeting?: TargetingSettings;
  /** `[startFrame, endFrame, heightScale, radiusScale]`. */
  hurtboxWindows?: [number, number, number, number][];
}

const LINK_DIR_SHORT: Record<InputDirection, string> = { any: 'any', neutral: 'neu', forward: 'fwd', back: 'back', left: 'left', right: 'right' };

function buildShowcaseLink(moveId: string, spec: ShowcaseLinkSpec): ComboLink {
  const dir = spec.direction && spec.direction !== 'any' ? `_${LINK_DIR_SHORT[spec.direction]}` : '';
  const link: ComboLink = { id: `${moveId}_lnk_${spec.input}${dir}`, targetMoveId: spec.to, input: spec.input };
  if (spec.condition !== undefined) link.condition = spec.condition;
  if (spec.blendFrames !== undefined) link.blendFrames = spec.blendFrames;
  if (spec.direction !== undefined) link.direction = spec.direction;
  return link;
}

function buildShowcaseCues(move: MoveData, specs: ShowcaseCueSpec[]): FeedbackCue[] {
  const contacts = predictContacts(move);
  const whiff = getWhiffFrame(move);
  const counters = new Map<string, number>();
  const hint = (c: ShowcaseCueSpec): number => {
    if (c.frame !== undefined) return c.frame;
    if (c.trigger === 'on_whiff') return whiff ?? 0;
    const hbId = c.hitbox ? `${move.id}_hb_${c.hitbox}` : null;
    return (hbId ? contacts.find((x) => x.hitboxId === hbId) : contacts[0])?.frame ?? 0;
  };
  return specs
    .map((c) => ({ c, frame: hint(c) }))
    .sort((a, b) => a.frame - b.frame)
    .map(({ c, frame }) => {
      const short = `cue_${CUE_SHORT[c.type]}`;
      const n = (counters.get(short) ?? 0) + 1;
      counters.set(short, n);
      const cue: FeedbackCue = { id: `${move.id}_${short}${n}`, frame, type: c.type, intensity: c.intensity };
      if (c.durationFrames !== undefined) cue.durationFrames = c.durationFrames;
      if (c.pitch !== undefined) cue.pitch = c.pitch;
      if (c.trigger !== undefined) cue.trigger = c.trigger;
      if (c.delayFrames !== undefined) cue.delayFrames = c.delayFrames;
      if (c.hitbox !== undefined) cue.hitboxId = `${move.id}_hb_${c.hitbox}`;
      if (c.timeScale !== undefined) cue.timeScale = c.timeScale;
      if (c.fovDeg !== undefined) cue.fovDeg = c.fovDeg;
      if (c.color !== undefined) cue.color = c.color;
      return cue;
    });
}

/** A move with v3 hit-feel data. Window / hitbox ids follow `buildMove`; links, cues and v3 lists get ids from the move id. */
export function buildShowcaseMove(spec: ShowcaseMoveSpec): MoveData {
  const hitstopFrames = spec.hitstop ? Math.max(spec.hitstop.attackerFrames, spec.hitstop.victimFrames) : 0;
  const base = buildMove({
    ...spec,
    hitstopFrames,
    windows: spec.windows.map(([type, s, e]) => [type, s, e]),
    links: [],
  });
  spec.windows.forEach((w, i) => {
    if (w[3] !== undefined) base.windows[i].condition = w[3];
  });
  base.nextCombos = (spec.links ?? []).map((l) => buildShowcaseLink(spec.id, l));
  // root motion through withFeel (same ids / defaults as the other presets); cues are built here
  const move: MoveData = withFeel(base, { rootMotion: spec.rootMotion });
  const cues = buildShowcaseCues(move, spec.cues ?? []);
  if (cues.length) move.feedbackCues = cues;
  if (spec.hitstop) move.hitstop = createHitstopSettings({ hitstopFrames }, spec.hitstop);
  if (spec.hitReaction) move.hitReaction = createHitReaction(spec.hitReaction);
  if (spec.animSpeed) {
    move.animSpeed = spec.animSpeed.map(([startFrame, endFrame, rate], i): AnimSpeedSegment => ({ id: `${spec.id}_as${i + 1}`, startFrame, endFrame, rate }));
  }
  if (spec.charge) move.charge = { ...spec.charge };
  if (spec.inputBufferFrames !== undefined) move.inputBufferFrames = spec.inputBufferFrames;
  if (spec.targeting) move.targeting = { ...spec.targeting, ...(spec.targeting.warp ? { warp: { ...spec.targeting.warp } } : {}) };
  if (spec.hurtboxWindows) {
    move.hurtboxWindows = spec.hurtboxWindows.map(
      ([startFrame, endFrame, heightScale, radiusScale], i): HurtboxWindow => ({ id: `${spec.id}_hbw${i + 1}`, startFrame, endFrame, heightScale, radiusScale }),
    );
  }
  return move;
}
