import { beforeEach, describe, expect, it } from 'vitest';
import {
  findHurtbox,
  resetCombatStore,
  selectActiveMove,
  selectSelectedHurtbox,
  useCombatStore,
} from './useCombatStore';
import { migrateProjectV1toV2, migrateProjectV2toV3, normalizeMove, parseProjectJSON, serializeProject } from '../lib/projectIO';
import { createDefaultProject } from '../data/presets/defaultPresets';
import {
  CANCEL_CONDITIONS,
  CANCEL_CONDITION_META,
  CUE_TRIGGERS,
  CUE_TRIGGER_META,
  FEEDBACK_CUE_META,
  FEEDBACK_CUE_TYPES,
  HIT_REACTION_META,
  HIT_REACTION_TYPES,
  HITSTOP_MODES,
  HITSTOP_MODE_META,
  INPUT_DIRECTIONS,
  INPUT_DIRECTION_META,
  PREVIEW_FPS_OPTIONS,
  WINDOW_TYPES,
  WINDOW_TYPE_META,
} from '../lib/constants';
import {
  cloneMoveWithNewIds,
  cloneWeaponWithNewIds,
  createAnimSpeedSegment,
  createChargeSettings,
  createFeedbackCue,
  createFeelOptions,
  createGuardSettings,
  createHitReaction,
  createHitstopSettings,
  createHurtbox,
  createHurtboxWindow,
  createMove,
  createTargetingSettings,
  createWarpSettings,
} from '../lib/factories';
import { applyTotalFrames } from '../lib/frames';
import { DEFAULT_FEEL_OPTIONS, FEEL_LIMITS, NEW_CHARGE, NEW_GUARD, NEW_HIT_REACTION, NEW_HITSTOP } from '../lib/feelDefaults';
import { PROJECT_SCHEMA_VERSION, type CombatProject, type MoveData } from '../types/combat';

const st = () => useCombatStore.getState();
const move = () => selectActiveMove(st())!;
const json = (p: unknown) => JSON.parse(JSON.stringify(p));

/** The default project as the v2 app wrote it (same data, version 2). */
function v2Raw() {
  const p = json(createDefaultProject());
  p.version = 2;
  return p;
}

/** A project that uses EVERY v3 field (valid values). */
function fullV3Project(): CombatProject {
  const p = createDefaultProject();
  const m = p.weapons[0].moves[0];
  const hb = m.hitboxes[0];
  m.windows[0].condition = 'always';
  m.windows.push({ id: 'win_mc', type: 'move_cancel', startFrame: 40, endFrame: m.totalFrames - 1, condition: 'on_hit' });
  m.windows.push({ id: 'win_jc', type: 'jump_cancel', startFrame: 44, endFrame: m.totalFrames - 1, condition: 'on_block' });
  m.hitstop = createHitstopSettings(m, { mode: 'slow', slowScale: 0.2, victimFrames: 9 });
  m.hitReaction = createHitReaction({ type: 'launch', launchHeightMeters: 1.2 });
  m.animSpeed = [createAnimSpeedSegment({ id: 'as_1', startFrame: 0, endFrame: 9, rate: 0.6 }), createAnimSpeedSegment({ id: 'as_2', startFrame: 10, endFrame: 14, rate: 2 })];
  m.clipBinding = { clipName: 'Attack_A', startTimeSec: 0.25 };
  m.charge = createChargeSettings({ holdFrame: 6 });
  m.inputBufferFrames = 14;
  m.targeting = createTargetingSettings({ warp: createWarpSettings({ endFrame: 10 }) });
  m.hurtboxWindows = [createHurtboxWindow({ id: 'hbw_1', startFrame: 3, endFrame: 12 })];
  m.feedbackCues = [
    ...(m.feedbackCues ?? []),
    createFeedbackCue({ id: 'cue_v3a', frame: 12, type: 'slow_mo', intensity: 1, durationFrames: 20, trigger: 'on_hit', delayFrames: 2, hitboxId: hb.id, timeScale: 0.3 }),
    createFeedbackCue({ id: 'cue_v3b', frame: 12, type: 'fov_kick', intensity: 1, durationFrames: 8, trigger: 'on_block', fovDeg: -6 }),
    createFeedbackCue({ id: 'cue_v3c', frame: 13, type: 'screen_flash', intensity: 0.5, durationFrames: 4, trigger: 'on_whiff', color: '#ffeeaa' }),
  ];
  m.nextCombos = m.nextCombos.map((l) => ({ ...l, condition: 'on_hit' as const, blendFrames: 4, direction: 'forward' as const }));
  const pat = p.enemies[0].patterns?.[0];
  if (pat) Object.assign(pat, { trackUntilFrame: 10, turnRateDegPerSec: 180, hitstopFrames: 6, playerHitstunFrames: 20, playerBlockstunFrames: 10, guardStaminaDamage: 15, knockbackMeters: 0.8 });
  p.enemies[0].hurtboxes = [createHurtbox({ id: 'hurt_e1' }), createHurtbox({ id: 'hurt_e2', name: 'Head', shape: 'sphere', damageMultiplier: 1.5, attachBone: 'head' })];
  p.player.guard = createGuardSettings();
  p.playerHurtboxes = [createHurtbox({ id: 'hurt_p1' })];
  p.feelOptions = createFeelOptions({ shakeScale: 0.5 });
  return p;
}

const parseOk = (text: string) => {
  const res = parseProjectJSON(text);
  if (!res.ok) throw new Error(res.error);
  return res;
};

/** Parses a project whose first move is `patch`ed (raw JSON values). */
function parseWithMove(patch: Record<string, unknown>): MoveData {
  const p = json(createDefaultProject());
  Object.assign(p.weapons[0].moves[0], patch);
  return parseOk(JSON.stringify(p)).project.weapons[0].moves[0];
}

// =============================================================================== constants

describe('Phase 4-0 contract: constants', () => {
  it('appends the v3 window types and cue kinds without reordering the old ones', () => {
    expect(WINDOW_TYPES.slice(0, 7)).toEqual(['startup', 'active', 'recovery', 'dodge_cancel', 'attack_cancel', 'hyper_armor', 'iframe']);
    expect(WINDOW_TYPES.slice(7)).toEqual(['move_cancel', 'jump_cancel']);
    expect(FEEDBACK_CUE_TYPES.slice(0, 4)).toEqual(['camera_shake', 'sfx_swing', 'sfx_impact', 'vfx_spark']);
    expect(FEEDBACK_CUE_TYPES.slice(4)).toEqual(['rumble', 'hit_flash', 'screen_flash', 'fov_kick', 'slow_mo']);
  });

  it('every enum list has complete metadata and distinct window colors', () => {
    for (const t of WINDOW_TYPES) expect(WINDOW_TYPE_META[t]).toMatchObject({ label: expect.any(String), short: expect.any(String), color: expect.stringMatching(/^#/), description: expect.any(String) });
    expect(new Set(WINDOW_TYPES.map((t) => WINDOW_TYPE_META[t].color)).size).toBe(WINDOW_TYPES.length);
    for (const t of FEEDBACK_CUE_TYPES) expect(FEEDBACK_CUE_META[t].label).toBeTruthy();
    const pairs: [readonly string[], Record<string, { label: string }>][] = [
      [CANCEL_CONDITIONS, CANCEL_CONDITION_META],
      [CUE_TRIGGERS, CUE_TRIGGER_META],
      [HIT_REACTION_TYPES, HIT_REACTION_META],
      [HITSTOP_MODES, HITSTOP_MODE_META],
      [INPUT_DIRECTIONS, INPUT_DIRECTION_META],
    ];
    for (const [list, meta] of pairs) {
      expect(Object.keys(meta).sort()).toEqual([...list].sort());
      for (const k of list) expect(meta[k].label).toBeTruthy();
    }
    expect(PREVIEW_FPS_OPTIONS).toEqual([60, 30, 20]);
  });
});

// =============================================================================== factories

describe('Phase 4-0 contract: factories', () => {
  it('createHitstopSettings seeds both sides from the legacy hitstopFrames', () => {
    const m = createMove({ hitstopFrames: 7 });
    expect(createHitstopSettings(m)).toEqual({ attackerFrames: 7, victimFrames: 7, ...NEW_HITSTOP });
    expect(createHitstopSettings({ hitstopFrames: 999 }).attackerFrames).toBe(FEEL_LIMITS.hitstopFrames.max);
    expect(createHitReaction()).toEqual(NEW_HIT_REACTION);
    expect(createChargeSettings()).toEqual(NEW_CHARGE);
    expect(createGuardSettings()).toEqual(NEW_GUARD);
    expect(createFeelOptions()).toEqual(DEFAULT_FEEL_OPTIONS);
    expect(createTargetingSettings().warp).toBeUndefined();
    const hb = createHurtbox();
    expect(hb).toMatchObject({ shape: 'capsule', position: [0, 0.9, 0], scale: [0.35, 1.1, 0.35], damageMultiplier: 1 });
    expect(createAnimSpeedSegment().id).not.toBe(createAnimSpeedSegment().id);
    expect(createHurtboxWindow()).toMatchObject({ heightScale: 0.5, radiusScale: 1 });
  });

  it('cloneMoveWithNewIds regenerates v3 ids and remaps cue.hitboxId', () => {
    const src = fullV3Project().weapons[0].moves[0];
    const c = cloneMoveWithNewIds(src);
    expect(c.animSpeed!.map((a) => a.id)).not.toContain('as_1');
    expect(c.animSpeed!.map((a) => a.rate)).toEqual([0.6, 2]);
    expect(c.hurtboxWindows![0].id).not.toBe('hbw_1');
    const cue = c.feedbackCues!.find((x) => x.type === 'slow_mo')!;
    expect(cue.hitboxId).toBe(c.hitboxes[0].id);
    expect(cue.hitboxId).not.toBe(src.hitboxes[0].id);
    // deep copies: editing the clone does not touch the source
    c.hitstop!.victimFrames = 1;
    expect(src.hitstop!.victimFrames).toBe(9);
    const w = cloneWeaponWithNewIds(fullV3Project().weapons[0]);
    const wm = w.moves[0];
    expect(wm.feedbackCues!.find((x) => x.type === 'slow_mo')!.hitboxId).toBe(wm.hitboxes[0].id);
  });

  it('cloneMoveWithNewIds keeps the feel-recipe tag on recipe-made cues', () => {
    const src = structuredClone(fullV3Project().weapons[0].moves[0]);
    src.feedbackCues = [
      { id: 'cue_rcp_heavy_abc1', frame: 3, type: 'sfx_swing', intensity: 0.5 },
      { id: 'cue_user1', frame: 4, type: 'sfx_swing', intensity: 0.5 },
    ];
    const [recipeCue, userCue] = cloneMoveWithNewIds(src).feedbackCues!;
    expect(recipeCue.id).toMatch(/^cue_rcp_heavy_/);
    expect(recipeCue.id).not.toBe('cue_rcp_heavy_abc1');
    expect(userCue.id).toMatch(/^cue_/);
    expect(userCue.id).not.toMatch(/^cue_rcp_/);
    expect(userCue.id).not.toBe('cue_user1');
  });

  it('applyTotalFrames clamps v3 ranges and leaves absent fields absent', () => {
    const m = structuredClone(fullV3Project().weapons[0].moves[0]);
    applyTotalFrames(m, 8);
    expect(m.animSpeed!.every((a) => a.startFrame <= a.endFrame && a.endFrame <= 7)).toBe(true);
    expect(m.hurtboxWindows![0]).toMatchObject({ startFrame: 3, endFrame: 7 });
    expect(m.charge!.holdFrame).toBe(6);
    expect(m.targeting!.warp!.endFrame).toBe(7);
    const plain = createMove();
    applyTotalFrames(plain, 20);
    expect('animSpeed' in plain || 'hurtboxWindows' in plain || 'charge' in plain || 'targeting' in plain).toBe(false);
  });
});

// =============================================================================== migration

describe('Phase 4-0 contract: schema v3 & migration', () => {
  it('v2 files migrate by bumping the version only (migratedFrom 2)', () => {
    const raw = v2Raw();
    const res = parseOk(JSON.stringify(raw));
    expect(res.migratedFrom).toBe(2);
    expect(res.project.version).toBe(3);
    expect({ ...res.project, version: 2 }).toEqual(raw);
    // no v3 field injected anywhere
    const text = serializeProject(res.project);
    for (const k of ['hitstop', 'hitReaction', 'animSpeed', 'clipBinding', 'charge', 'inputBufferFrames', 'targeting', 'hurtboxWindows', 'condition', 'trigger', 'feelOptions', 'playerHurtboxes', 'guard', 'hurtboxes']) {
      expect(text).not.toContain(`"${k}"`);
    }
  });

  it('v1 files go v1 → v2 → v3 (migratedFrom 1, v2 defaults injected, no v3 fields)', () => {
    const raw = v2Raw();
    raw.version = 1;
    for (const w of raw.weapons) for (const m of w.moves) {
      delete m.rootMotion;
      delete m.feedbackCues;
      for (const h of m.hitboxes) delete h.attachBone;
    }
    const res = parseOk(JSON.stringify(raw));
    expect(res.migratedFrom).toBe(1);
    expect(res.project.version).toBe(3);
    const m = res.project.weapons[0].moves[0];
    expect(m.rootMotion).toEqual([]);
    expect(m.feedbackCues).toEqual([]);
    expect(m.hitstop).toBeUndefined();
  });

  it('migrateProjectV2toV3 is version-only and idempotent; V1toV2 never downgrades', () => {
    const p = createDefaultProject();
    expect(migrateProjectV2toV3(p)).toBe(p);
    const old = { ...p, version: 2 };
    expect(migrateProjectV2toV3(old)).toEqual(p);
    expect(migrateProjectV1toV2(p).version).toBe(PROJECT_SCHEMA_VERSION);
  });

  it('v3 data round-trips unchanged (every v3 field)', () => {
    const p = fullV3Project();
    const res = parseOk(serializeProject(p));
    expect(res.migratedFrom).toBeUndefined();
    expect(res.warnings).toEqual([]);
    expect(res.project).toEqual(p);
    const again = parseOk(serializeProject(res.project));
    expect(serializeProject(again.project)).toBe(serializeProject(res.project));
  });

  it('the presets are unchanged by a round-trip (no v3 field appears)', () => {
    const p = createDefaultProject();
    expect(serializeProject(parseOk(serializeProject(p)).project)).toBe(serializeProject(p));
  });
});

// =============================================================================== clamping (bug fix)

describe('Phase 4-0 contract: out-of-range frames are repaired on load', () => {
  it('window frames: 1e99 / negative / NaN / string never reach the UI', () => {
    const p = json(createDefaultProject());
    const m = p.weapons[0].moves[0];
    const T = m.totalFrames;
    m.windows = [
      { id: 'a', type: 'active', startFrame: 10, endFrame: 1e99 },
      { id: 'b', type: 'startup', startFrame: -40, endFrame: -3 },
      { id: 'c', type: 'recovery', startFrame: 'x', endFrame: null },
      { id: 'd', type: 'iframe', startFrame: 30, endFrame: 12 },
      { id: 'e', type: 'iframe', startFrame: 1e300, endFrame: 1e300 },
    ];
    // NaN does not survive JSON (null), so also normalize the raw object directly via normalizeMove
    const res = parseOk(JSON.stringify(p));
    const w = res.project.weapons[0].moves[0].windows;
    expect(w[0]).toMatchObject({ startFrame: 10, endFrame: T - 1 });
    expect(w[1]).toMatchObject({ startFrame: 0, endFrame: 0 });
    expect(w[2]).toMatchObject({ startFrame: 0, endFrame: 0 });
    expect(w[3]).toMatchObject({ startFrame: 30, endFrame: 30 });
    expect(w[4]).toMatchObject({ startFrame: T - 1, endFrame: T - 1 });
    const direct = normalizeMove({ ...m, windows: [{ id: 'n', type: 'active', startFrame: NaN, endFrame: Infinity }] })!;
    expect(direct.windows[0]).toMatchObject({ startFrame: 0, endFrame: 0 });
    for (const x of [...w, ...direct.windows]) {
      expect(Number.isInteger(x.startFrame) && Number.isInteger(x.endFrame)).toBe(true);
      expect(x.startFrame).toBeGreaterThanOrEqual(0);
      expect(x.startFrame).toBeLessThanOrEqual(x.endFrame);
      expect(x.endFrame).toBeLessThan(600);
    }
  });

  it('a stale but plausible frame (older build) is kept so the validator can still report it', () => {
    const m = parseWithMove({ windows: [{ id: 'rc', type: 'recovery', startFrame: 20, endFrame: 70 }] });
    expect(m.totalFrames).toBe(62);
    expect(m.windows[0].endFrame).toBe(70);
  });

  it('hitboxes, root motion, cues, link cancel frames and totalFrames get the same protection', () => {
    const m = parseWithMove({
      totalFrames: 1e9,
      hitboxes: [{ id: 'hb', startFrame: -2, endFrame: 1e99 }],
      rootMotion: [{ id: 'rm', startFrame: 1e50, endFrame: 'x' }],
      feedbackCues: [{ id: 'c', frame: 1e99, type: 'sfx_swing', intensity: 1 }, { id: 'd', frame: -9, type: 'rumble', intensity: 1 }],
      nextCombos: [{ id: 'l', targetMoveId: 'mv_gs_l2', input: 'light', cancelFrame: 1e99 }],
    });
    expect(m.totalFrames).toBe(600);
    expect(m.hitboxes[0]).toMatchObject({ startFrame: 0, endFrame: 599 });
    expect(m.rootMotion![0]).toMatchObject({ startFrame: 599, endFrame: 599 });
    expect(m.feedbackCues!.map((c) => c.frame)).toEqual([599, 0]);
    expect(m.nextCombos[0].cancelFrame).toBe(600);
  });

  it('v3 ranges are clamped strictly into [0, totalFrames-1]', () => {
    const m = parseWithMove({
      totalFrames: 30,
      animSpeed: [{ id: 'a', startFrame: 25, endFrame: 80, rate: 1 }, { id: 'b', startFrame: -5, endFrame: -1, rate: 1 }],
      hurtboxWindows: [{ id: 'h', startFrame: 40, endFrame: 10 }],
      charge: { holdFrame: 500 },
      targeting: { trackUntilFrame: -4, warp: { startFrame: 10, endFrame: 1e99 } },
    });
    expect(m.animSpeed!.map((a) => [a.startFrame, a.endFrame])).toEqual([[25, 29], [0, 0]]);
    expect(m.hurtboxWindows![0]).toMatchObject({ startFrame: 29, endFrame: 29 });
    expect(m.charge!.holdFrame).toBe(29);
    expect(m.targeting!.trackUntilFrame).toBe(0);
    expect(m.targeting!.warp).toMatchObject({ startFrame: 10, endFrame: 29 });
  });
});

// =============================================================================== hostile v3 values

describe('Phase 4-0 contract: hostile values for every v3 field', () => {
  it('move-level v3 fields: clamps, unknown enums, wrong types', () => {
    const m = parseWithMove({
      windows: [
        { id: 'w1', type: 'move_cancel', startFrame: 1, endFrame: 2, condition: 'sometimes' },
        { id: 'w2', type: 'jump_cancel', startFrame: 1, endFrame: 2, condition: 'on_whiff' },
        { id: 'w3', type: 'teleport_cancel', startFrame: 1, endFrame: 2 },
      ],
      hitstop: { attackerFrames: 999, victimFrames: -3, mode: 'rewind', slowScale: 9, shakeAmplitude: -1, attackerShakeAmplitude: 'big' },
      hitReaction: { type: 'explode', hitstunFrames: 1e6, blockstunFrames: -2, knockbackMeters: 99, knockbackFrames: 0, knockbackEasing: 'bounce', launchHeightMeters: -1, guardStaminaDamage: -50 },
      animSpeed: [{ id: 'a', startFrame: 0, endFrame: 3, rate: 100 }, { id: 'b', startFrame: 4, endFrame: 5, rate: 0 }, 'junk'],
      clipBinding: { clipName: '', startTimeSec: 2 },
      charge: { holdFrame: 2, maxHoldFrames: 0, damageScaleMax: 0.2, poiseScaleMax: 50, staminaPerSec: -1 },
      inputBufferFrames: 500,
      targeting: { turnRateDegPerSec: -10, trackUntilFrame: 5, warp: { startFrame: 0, endFrame: 5, maxMeters: 1e9, stopDistance: -2 } },
      hurtboxWindows: [{ id: 'h', startFrame: 0, endFrame: 3, heightScale: 0, radiusScale: 99 }, 7],
    });
    expect(m.windows.map((w) => w.condition)).toEqual([undefined, 'on_whiff', undefined]);
    expect('condition' in m.windows[0]).toBe(false);
    expect(m.windows[2].type).toBe('active');
    expect(m.hitstop).toEqual({ attackerFrames: 60, victimFrames: 0, mode: 'freeze', slowScale: 0.5, shakeAmplitude: 0, attackerShakeAmplitude: 0 });
    expect(m.hitReaction).toEqual({
      type: 'flinch',
      hitstunFrames: 180,
      blockstunFrames: 0,
      knockbackMeters: 10,
      knockbackFrames: 1,
      knockbackEasing: 'ease_out',
      launchHeightMeters: 0,
      guardStaminaDamage: 0,
    });
    expect(m.animSpeed!.map((a) => a.rate)).toEqual([4, 0.1]);
    expect(m.clipBinding).toBeUndefined();
    expect(m.charge).toEqual({ holdFrame: 2, maxHoldFrames: 1, damageScaleMax: 1, poiseScaleMax: 5, staminaPerSec: 0 });
    expect(m.inputBufferFrames).toBe(30);
    expect(m.targeting).toEqual({ turnRateDegPerSec: 0, trackUntilFrame: 5, warp: { startFrame: 0, endFrame: 5, maxMeters: 10, stopDistance: 0 } });
    expect(m.hurtboxWindows).toEqual([{ id: 'h', startFrame: 0, endFrame: 3, heightScale: 0.2, radiusScale: 1.5 }]);
  });

  it('non-object v3 values are dropped (field stays absent = legacy)', () => {
    const m = parseWithMove({ hitstop: 5, hitReaction: 'flinch', animSpeed: 'fast', clipBinding: ['x'], charge: true, inputBufferFrames: '10', targeting: null, hurtboxWindows: {} });
    for (const k of ['hitstop', 'hitReaction', 'animSpeed', 'clipBinding', 'charge', 'inputBufferFrames', 'targeting', 'hurtboxWindows'] as const) {
      expect(k in m, k).toBe(false);
    }
  });

  it('cue v3 fields: unknown trigger / type dropped, dangling hitboxId dropped, clamps, bad colors', () => {
    const p = json(createDefaultProject());
    const mv = p.weapons[0].moves[0];
    const hbId = mv.hitboxes[0].id;
    mv.feedbackCues = [
      { id: 'c1', frame: 5, type: 'slow_mo', intensity: 1, trigger: 'on_hit', delayFrames: 999, hitboxId: hbId, timeScale: 0, color: 'red' },
      { id: 'c2', frame: 5, type: 'fov_kick', intensity: 1, trigger: 'maybe', hitboxId: 'hb_gone', fovDeg: 90, color: '#abc' },
      { id: 'c3', frame: 5, type: 'laser', intensity: 1, delayFrames: -4, timeScale: 'slow', fovDeg: -99 },
    ];
    const cues = parseOk(JSON.stringify(p)).project.weapons[0].moves[0].feedbackCues!;
    expect(cues[0]).toEqual({ id: 'c1', frame: 5, type: 'slow_mo', intensity: 1, trigger: 'on_hit', delayFrames: 60, hitboxId: hbId, timeScale: 0.05 });
    expect(cues[1]).toEqual({ id: 'c2', frame: 5, type: 'fov_kick', intensity: 1, fovDeg: 30, color: '#abc' });
    expect(cues[2]).toEqual({ id: 'c3', frame: 5, type: 'sfx_swing', intensity: 1, delayFrames: 0, fovDeg: -30 });
  });

  it('link, pattern, enemy / player hurtboxes, guard and feel options', () => {
    const p = json(createDefaultProject());
    p.weapons[0].moves[0].nextCombos = [
      { id: 'l1', targetMoveId: 'mv_gs_l2', input: 'light', condition: 'on_block', blendFrames: 99, direction: 'up' },
      { id: 'l2', targetMoveId: 'mv_gs_l2', input: 'heavy', condition: 7, blendFrames: -3, direction: 'back' },
    ];
    p.enemies[0].patterns = [
      { id: 'p1', name: 'X', totalFrames: 40, trackUntilFrame: 99, turnRateDegPerSec: 1e6, hitstopFrames: -1, playerHitstunFrames: 999, playerBlockstunFrames: 3.6, guardStaminaDamage: -4, knockbackMeters: 50 },
      { id: 'p2', name: 'Y', totalFrames: 40, trackUntilFrame: 'soon', hitstopFrames: null },
    ];
    p.enemies[0].hurtboxes = [{ id: 'h1', shape: 'cone', position: [0, 'x', 0], damageMultiplier: -2, attachBone: 5 }, 'junk'];
    p.enemies[1].hurtboxes = 'none';
    p.player.guard = { stabilityPct: 200, chipDamagePct: -5, startupFrames: 1e9 };
    p.playerHurtboxes = [{ id: 'ph', name: 'Torso', attachBone: 'spine' }];
    p.feelOptions = { shakeScale: 9, flashScale: -1, hitstopScale: 'x', rumbleScale: 0.5 };
    const res = parseOk(JSON.stringify(p)).project;
    const links = res.weapons[0].moves[0].nextCombos;
    expect(links[0]).toEqual({ id: 'l1', targetMoveId: 'mv_gs_l2', input: 'light', condition: 'on_block', blendFrames: 30 });
    expect(links[1]).toEqual({ id: 'l2', targetMoveId: 'mv_gs_l2', input: 'heavy', blendFrames: 0, direction: 'back' });
    expect(res.enemies[0].patterns![0]).toMatchObject({ trackUntilFrame: 39, turnRateDegPerSec: 1440, hitstopFrames: 0, playerHitstunFrames: 180, playerBlockstunFrames: 4, guardStaminaDamage: 0, knockbackMeters: 10 });
    const p2 = res.enemies[0].patterns![1];
    expect('trackUntilFrame' in p2 || 'hitstopFrames' in p2).toBe(false);
    expect(res.enemies[0].hurtboxes).toEqual([{ id: 'h1', name: 'Hurtbox', shape: 'capsule', position: [0, 0.9, 0], rotation: [0, 0, 0], scale: [0.35, 1.1, 0.35], damageMultiplier: 0 }]);
    expect(res.enemies[1].hurtboxes).toBeUndefined();
    expect(res.player.guard).toEqual({ stabilityPct: 100, chipDamagePct: 0, startupFrames: 60 });
    expect(res.playerHurtboxes![0]).toMatchObject({ id: 'ph', name: 'Torso', attachBone: 'spine', damageMultiplier: 1 });
    expect(res.feelOptions).toEqual({ shakeScale: 2, flashScale: 0, hitstopScale: 1, rumbleScale: 0.5, slowMoScale: 1 });
  });
});

// =============================================================================== store actions

describe('Phase 4-0 contract: store v3 actions (undoable)', () => {
  beforeEach(() => resetCombatStore());

  it('hitstop: enable seeds from legacy, patches, coalesces, clears; undo/redo', () => {
    const id = move().id;
    const legacy = move().hitstopFrames;
    st().setHitstop(id);
    expect(move().hitstop).toEqual(createHitstopSettings({ hitstopFrames: legacy }));
    for (const v of [5, 6, 7]) st().setHitstop(id, { victimFrames: v }, { coalesceKey: `hs-v-${id}` });
    expect(move().hitstop!.victimFrames).toBe(7);
    expect(st().past).toHaveLength(2);
    st().clearHitstop(id);
    expect(move().hitstop).toBeUndefined();
    st().undo();
    expect(move().hitstop!.victimFrames).toBe(7);
    st().undo();
    expect(move().hitstop!.victimFrames).toBe(legacy);
    st().undo();
    expect(move().hitstop).toBeUndefined();
    st().redo();
    expect(move().hitstop).toBeDefined();
  });

  it('hit reaction, charge, input buffer, clip binding', () => {
    const id = move().id;
    st().setHitReaction(id, { type: 'knockdown' });
    expect(move().hitReaction).toEqual({ ...NEW_HIT_REACTION, type: 'knockdown' });
    st().clearHitReaction(id);
    expect(move().hitReaction).toBeUndefined();
    st().setCharge(id, { maxHoldFrames: 90 });
    expect(move().charge).toEqual({ ...NEW_CHARGE, maxHoldFrames: 90 });
    st().clearCharge(id);
    expect('charge' in move()).toBe(false);
    st().setInputBuffer(id, 16);
    expect(move().inputBufferFrames).toBe(16);
    st().setInputBuffer(id, null);
    expect('inputBufferFrames' in move()).toBe(false);
    st().setClipBinding(id, { clipName: 'Slash_A' });
    expect(move().clipBinding).toEqual({ clipName: 'Slash_A' });
    st().setClipBinding(id, { clipName: 'Slash_B', startTimeSec: 0.5 });
    expect(move().clipBinding).toEqual({ clipName: 'Slash_B', startTimeSec: 0.5 });
    st().clearClipBinding(id);
    expect('clipBinding' in move()).toBe(false);
    st().undo();
    expect(move().clipBinding!.clipName).toBe('Slash_B');
  });

  it('targeting + warp', () => {
    const id = move().id;
    st().setTargetingWarp(id, { maxMeters: 4 });
    expect(move().targeting).toMatchObject({ turnRateDegPerSec: 360, warp: { maxMeters: 4, stopDistance: 1.2 } });
    st().setTargeting(id, { turnRateDegPerSec: 90 });
    expect(move().targeting!.turnRateDegPerSec).toBe(90);
    expect(move().targeting!.warp).toBeDefined();
    st().clearTargetingWarp(id);
    expect(move().targeting!.warp).toBeUndefined();
    st().clearTargeting(id);
    expect(move().targeting).toBeUndefined();
    st().undo();
    st().undo();
    expect(move().targeting!.warp!.maxMeters).toBe(4);
  });

  it('anim speed CRUD + selection; selection cleared on delete / move change', () => {
    const id = move().id;
    st().setCurrentFrame(5);
    const a = st().addAnimSpeedSegment(id, { rate: 2 })!;
    expect(st().selectedAnimSpeedId).toBe(a);
    expect(move().animSpeed![0]).toMatchObject({ startFrame: 5, endFrame: 12, rate: 2 });
    st().updateAnimSpeedSegment(id, a, { rate: 0.5 });
    expect(move().animSpeed![0].rate).toBe(0.5);
    st().removeAnimSpeedSegment(id, a);
    expect(move().animSpeed).toEqual([]);
    expect(st().selectedAnimSpeedId).toBeNull();
    st().undo();
    expect(move().animSpeed).toHaveLength(1);
    st().selectAnimSpeed(a);
    const other = st().project.weapons[0].moves[1].id;
    st().selectMove(other);
    expect(st().selectedAnimSpeedId).toBeNull();
  });

  it('hurtbox windows CRUD + selection; drag batch is one undo step', () => {
    const id = move().id;
    const w = st().addHurtboxWindow(id, { startFrame: 2 })!;
    expect(st().selectedHurtboxWindowId).toBe(w);
    expect(move().hurtboxWindows![0]).toMatchObject({ startFrame: 2, endFrame: 13, heightScale: 0.5 });
    const before = st().past.length;
    st().beginBatch('Drag hurtbox window');
    for (const s of [3, 4, 5]) st().updateHurtboxWindow(id, w, { startFrame: s, endFrame: s + 5 });
    st().endBatch();
    expect(st().past.length).toBe(before + 1);
    expect(move().hurtboxWindows![0]).toMatchObject({ startFrame: 5, endFrame: 10 });
    st().undo();
    expect(move().hurtboxWindows![0].startFrame).toBe(2);
    st().removeHurtboxWindow(id, w);
    expect(st().selectedHurtboxWindowId).toBeNull();
  });

  it('window condition, cue v3 fields and link fields are set / cleared with undefined', () => {
    const m = move();
    const win = m.windows.find((x) => x.type === 'attack_cancel')!;
    st().updateWindow(m.id, win.id, { condition: 'on_hit' });
    expect(move().windows.find((x) => x.id === win.id)!.condition).toBe('on_hit');
    st().updateWindow(m.id, win.id, { condition: undefined });
    expect('condition' in move().windows.find((x) => x.id === win.id)!).toBe(false);

    const c = st().addFeedbackCue(m.id, { type: 'hit_flash' })!;
    st().updateFeedbackCue(m.id, c, { trigger: 'on_hit', delayFrames: 2, hitboxId: m.hitboxes[0].id, color: '#ff0000' });
    expect(move().feedbackCues!.find((x) => x.id === c)).toMatchObject({ trigger: 'on_hit', delayFrames: 2, color: '#ff0000' });
    st().updateFeedbackCue(m.id, c, { trigger: undefined, delayFrames: undefined, color: undefined });
    const cue = move().feedbackCues!.find((x) => x.id === c)!;
    expect('trigger' in cue || 'delayFrames' in cue || 'color' in cue).toBe(false);
    // deleting the filtered hitbox drops the dangling filter
    st().removeHitbox(m.id, m.hitboxes[0].id);
    expect('hitboxId' in move().feedbackCues!.find((x) => x.id === c)!).toBe(false);
    st().undo();
    expect(move().feedbackCues!.find((x) => x.id === c)!.hitboxId).toBe(m.hitboxes[0].id);

    const link = m.nextCombos[0];
    st().updateComboLink(m.id, link.id, { condition: 'on_hit', blendFrames: 6, direction: 'forward' });
    expect(move().nextCombos[0]).toMatchObject({ condition: 'on_hit', blendFrames: 6, direction: 'forward' });
    st().updateComboLink(m.id, link.id, { condition: undefined, blendFrames: undefined, direction: undefined });
    expect(move().nextCombos[0]).toEqual(link);
  });

  it('enemy / player hurtboxes: first = default body capsule, then weak points; selection + undo', () => {
    const e = st().project.enemies[0];
    const h1 = st().addEnemyHurtbox(e.id)!;
    const h2 = st().addEnemyHurtbox(e.id)!;
    expect(st().selectedHurtboxId).toBe(h2);
    const list = st().project.enemies[0].hurtboxes!;
    expect(list[0]).toMatchObject({ id: h1, shape: 'capsule', damageMultiplier: 1 });
    expect(list[1]).toMatchObject({ id: h2, shape: 'sphere', damageMultiplier: 1.5 });
    expect(selectSelectedHurtbox(st())).toEqual({ owner: { kind: 'enemy', enemyId: e.id }, hurtbox: list[1] });
    st().updateEnemyHurtbox(e.id, h2, { damageMultiplier: 2, attachBone: 'head' });
    st().updateEnemyHurtbox(e.id, h2, { attachBone: undefined });
    expect(st().project.enemies[0].hurtboxes![1]).toMatchObject({ damageMultiplier: 2 });
    expect('attachBone' in st().project.enemies[0].hurtboxes![1]).toBe(false);
    st().removeEnemyHurtbox(e.id, h2);
    expect(st().selectedHurtboxId).toBeNull();
    st().undo();
    expect(st().project.enemies[0].hurtboxes).toHaveLength(2);

    const p = st().addPlayerHurtbox({ name: 'Torso' });
    expect(findHurtbox(st().project, p)?.owner).toEqual({ kind: 'player' });
    st().updatePlayerHurtbox(p, { scale: [0.4, 1, 0.4] });
    expect(st().project.playerHurtboxes![0].scale).toEqual([0.4, 1, 0.4]);
    st().removePlayerHurtbox(p);
    expect(st().project.playerHurtboxes).toEqual([]);
    // duplicateEnemy gives hurtboxes fresh ids
    const dupId = st().duplicateEnemy(e.id)!;
    const dup = st().project.enemies.find((x) => x.id === dupId)!;
    expect(dup.hurtboxes!.map((h) => h.id)).not.toContain(h1);
  });

  it('player guard (set / clear via updatePlayer) and feel options', () => {
    st().updatePlayer({ guard: createGuardSettings({ chipDamagePct: 25 }) });
    expect(st().project.player.guard).toEqual({ ...NEW_GUARD, chipDamagePct: 25 });
    st().updatePlayer({ guard: undefined });
    expect('guard' in st().project.player).toBe(false);
    for (const v of [0.9, 0.8, 0.7]) st().setFeelOptions({ shakeScale: v }, { coalesceKey: 'feel-shake' });
    expect(st().project.feelOptions).toEqual({ ...DEFAULT_FEEL_OPTIONS, shakeScale: 0.7 });
    const steps = st().past.length;
    st().clearFeelOptions();
    expect(st().project.feelOptions).toBeUndefined();
    expect(st().past.length).toBe(steps + 1);
    st().undo();
    expect(st().project.feelOptions!.shakeScale).toBe(0.7);
  });

  it('enemy pattern v3 fields via updateEnemyPattern (undefined clears)', () => {
    const e = st().project.enemies[0];
    const pid = st().addEnemyPattern(e.id)!;
    st().updateEnemyPattern(e.id, pid, { trackUntilFrame: 12, turnRateDegPerSec: 200, playerHitstunFrames: 30, knockbackMeters: 1 });
    const pat = () => st().project.enemies[0].patterns!.find((x) => x.id === pid)!;
    expect(pat()).toMatchObject({ trackUntilFrame: 12, turnRateDegPerSec: 200, playerHitstunFrames: 30, knockbackMeters: 1 });
    st().updateEnemyPattern(e.id, pid, { trackUntilFrame: undefined, knockbackMeters: undefined });
    expect('trackUntilFrame' in pat() || 'knockbackMeters' in pat()).toBe(false);
  });

  it('replaceMove keeps the id and is one undo step; applyMoveBatch edits many moves in ONE step', () => {
    const m = move();
    const steps = st().past.length;
    const next = { ...structuredClone(m), id: 'something_else', baseDamage: 999 };
    expect(st().replaceMove(m.id, next, 'A/B swap')).toBe(true);
    expect(move()).toMatchObject({ id: m.id, baseDamage: 999 });
    expect(st().past.length).toBe(steps + 1);
    expect(st().past[st().past.length - 1].label).toBe('A/B swap');
    expect(st().replaceMove('nope', next)).toBe(false);
    st().undo();
    expect(move().baseDamage).toBe(m.baseDamage);

    const moves = st().project.weapons[0].moves;
    const edits = moves.map((x) => ({ moveId: x.id, move: { ...x, hitstopFrames: x.hitstopFrames + 2 } }));
    const before = st().past.length;
    expect(st().applyMoveBatch('Batch: hitstop +2', [...edits, { moveId: 'ghost', move: m }])).toBe(moves.length);
    expect(st().past.length).toBe(before + 1);
    expect(st().project.weapons[0].moves.map((x) => x.hitstopFrames)).toEqual(moves.map((x) => x.hitstopFrames + 2));
    st().undo();
    expect(st().project.weapons[0].moves).toBe(moves);
    expect(st().applyMoveBatch('nothing', [])).toBe(0);
    expect(st().past.length).toBe(before);
  });

  it('new selections are cleared by loadProject and do not touch the legacy selections', () => {
    const id = move().id;
    st().addAnimSpeedSegment(id);
    st().addHurtboxWindow(id);
    const hb = move().hitboxes[0].id;
    st().selectHitbox(hb);
    expect(st().selectedHitboxId).toBe(hb);
    expect(st().selectedWindowId).toBeNull();
    st().loadProject(createDefaultProject());
    expect([st().selectedAnimSpeedId, st().selectedHurtboxWindowId, st().selectedHurtboxId]).toEqual([null, null, null]);
  });

  it('the moves of a v3 project behave like the legacy ones when no v3 field is set (presets untouched)', () => {
    const p = createDefaultProject();
    const text = serializeProject(p);
    expect(text).not.toMatch(/"(hitstop|hitReaction|animSpeed|charge|targeting|hurtboxWindows|feelOptions|playerHurtboxes)"/);
    expect(p.version).toBe(PROJECT_SCHEMA_VERSION);
  });
});
