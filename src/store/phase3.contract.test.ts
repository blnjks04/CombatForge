import { beforeEach, describe, expect, it } from 'vitest';
import { resetCombatStore, selectActiveMove, useCombatStore } from './useCombatStore';
import { migrateProjectV1toV2, parseProjectJSON, serializeProject } from '../lib/projectIO';
import { createDefaultProject } from '../data/presets/defaultPresets';
import { getAttachBone, getCuesCrossed } from '../lib/combatMath';
import { deriveFallbackPattern } from '../lib/factories';
import { PROJECT_SCHEMA_VERSION } from '../types/combat';

const st = () => useCombatStore.getState();

/** A project as the v1 app wrote it: version 1 and none of the v2 fields. */
function v1Json(): string {
  const p = JSON.parse(serializeProject(createDefaultProject()));
  p.version = 1;
  for (const w of p.weapons) {
    for (const m of w.moves) {
      delete m.rootMotion;
      delete m.feedbackCues;
      delete m.ueMontagePath;
      for (const h of m.hitboxes) delete h.attachBone;
    }
  }
  for (const e of p.enemies) delete e.patterns;
  return JSON.stringify(p);
}

describe('Phase 3-0 contract: schema v2 & migration', () => {
  beforeEach(() => resetCombatStore());

  it('schema version is 3 (Phase 4 bumped it; was 2 in Phase 3)', () => {
    expect(PROJECT_SCHEMA_VERSION).toBe(3);
    expect(createDefaultProject().version).toBe(3);
  });

  it('migrates v1 files: keeps data, injects safe defaults, reports migratedFrom', () => {
    const res = parseProjectJSON(v1Json());
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.migratedFrom).toBe(1);
    expect(res.project.version).toBe(PROJECT_SCHEMA_VERSION);
    const original = createDefaultProject();
    const m0 = original.weapons[0].moves[0];
    const mm = res.project.weapons[0].moves[0];
    expect(mm.baseDamage).toBe(m0.baseDamage);
    expect(mm.windows).toEqual(m0.windows);
    expect(mm.rootMotion).toEqual([]);
    expect(mm.feedbackCues).toEqual([]);
    expect(mm.hitboxes.every((h) => h.attachBone === 'root')).toBe(true);
    expect(res.project.enemies.every((e) => Array.isArray(e.patterns))).toBe(true);
  });

  it('treats a file without a version as v1', () => {
    const raw = JSON.parse(v1Json());
    delete raw.version;
    const res = parseProjectJSON(JSON.stringify(raw));
    expect(res.ok && res.migratedFrom).toBe(1);
  });

  it('v2 files are not migrated and round-trip unchanged', () => {
    const p = createDefaultProject();
    const res = parseProjectJSON(serializeProject(p));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.migratedFrom).toBeUndefined();
    expect(serializeProject(res.project)).toBe(serializeProject(p));
  });

  it('migration is idempotent and preserves existing v2 values', () => {
    const p = createDefaultProject();
    p.weapons[0].moves[0].hitboxes[0].attachBone = 'hand_r';
    const once = migrateProjectV1toV2(p);
    expect(migrateProjectV1toV2(once)).toEqual(once);
    expect(once.weapons[0].moves[0].hitboxes[0].attachBone).toBe('hand_r');
  });

  it('normalizes v2 fields (bad easing / cue type / pattern defaults)', () => {
    const p = JSON.parse(serializeProject(createDefaultProject()));
    p.weapons[0].moves[0].rootMotion = [{ startFrame: 5, endFrame: 2, forwardMeters: 1, easing: 'bogus' }];
    p.weapons[0].moves[0].feedbackCues = [{ frame: -3, type: 'nope', intensity: 0.5, pitch: -1 }];
    p.enemies[0].patterns = [{ name: 'X', totalFrames: 40 }];
    const res = parseProjectJSON(JSON.stringify(p));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const m = res.project.weapons[0].moves[0];
    expect(m.rootMotion?.[0]).toMatchObject({ startFrame: 5, endFrame: 5, easing: 'linear', lateralMeters: 0, yawDeg: 0 });
    expect(m.feedbackCues?.[0]).toMatchObject({ frame: 0, type: 'sfx_swing' });
    expect(m.feedbackCues?.[0].pitch).toBeUndefined();
    expect(res.project.enemies[0].patterns?.[0]).toMatchObject({ name: 'X', totalFrames: 40, recoveryEnd: 39, unguardable: false });
  });
});

describe('Phase 3-0 contract: store v2 actions (undoable)', () => {
  beforeEach(() => resetCombatStore());

  it('root motion CRUD + undo/redo + selection', () => {
    const move = selectActiveMove(st())!;
    const id = st().addRootMotionSegment(move.id, { forwardMeters: 1.2 })!;
    expect(st().selectedRootMotionId).toBe(id);
    expect(selectActiveMove(st())!.rootMotion).toHaveLength(1);
    st().updateRootMotionSegment(move.id, id, { yawDeg: 45 });
    expect(selectActiveMove(st())!.rootMotion![0].yawDeg).toBe(45);
    st().undo();
    expect(selectActiveMove(st())!.rootMotion![0].yawDeg).toBe(0);
    st().removeRootMotionSegment(move.id, id);
    expect(selectActiveMove(st())!.rootMotion).toHaveLength(0);
    expect(st().selectedRootMotionId).toBeNull();
    st().undo();
    expect(selectActiveMove(st())!.rootMotion).toHaveLength(1);
  });

  it('feedback cue CRUD clamps the default frame to the move', () => {
    const move = selectActiveMove(st())!;
    st().setCurrentFrame(9999);
    const id = st().addFeedbackCue(move.id, { type: 'camera_shake', intensity: 0.8 })!;
    const cue = selectActiveMove(st())!.feedbackCues![0];
    expect(cue).toMatchObject({ id, type: 'camera_shake', frame: move.totalFrames - 1 });
    st().updateFeedbackCue(move.id, id, { pitch: 1.3, durationFrames: 10 });
    st().updateFeedbackCue(move.id, id, { pitch: undefined });
    expect(selectActiveMove(st())!.feedbackCues![0].pitch).toBeUndefined();
    expect(getCuesCrossed(selectActiveMove(st())!, cue.frame - 1, cue.frame)).toHaveLength(1);
    st().removeFeedbackCue(move.id, id);
    expect(selectActiveMove(st())!.feedbackCues).toHaveLength(0);
  });

  it('attachBone and montage path', () => {
    const move = selectActiveMove(st())!;
    const hb = move.hitboxes[0];
    expect(getAttachBone(hb)).toBe('root');
    st().setHitboxAttachBone(move.id, hb.id, 'hand_r');
    expect(selectActiveMove(st())!.hitboxes[0].attachBone).toBe('hand_r');
    st().setHitboxAttachBone(move.id, hb.id, null);
    expect(selectActiveMove(st())!.hitboxes[0].attachBone).toBe('root');
    st().setMoveMontagePath(move.id, '/Game/Combat/Montages/AM_Test');
    expect(selectActiveMove(st())!.ueMontagePath).toBe('/Game/Combat/Montages/AM_Test');
    st().setMoveMontagePath(move.id, '', { coalesceKey: 'other' });
    expect(selectActiveMove(st())!.ueMontagePath).toBeUndefined();
  });

  it('enemy pattern CRUD, duplicate (fresh id), reorder, undo', () => {
    const enemy = st().project.enemies[0];
    const before = enemy.patterns?.length ?? 0;
    const a = st().addEnemyPattern(enemy.id, { name: 'Slam', unguardable: true })!;
    const b = st().duplicateEnemyPattern(enemy.id, a)!;
    expect(b).not.toBe(a);
    let list = st().project.enemies[0].patterns!;
    expect(list).toHaveLength(before + 2);
    st().reorderEnemyPattern(enemy.id, list.length - 1, 0);
    list = st().project.enemies[0].patterns!;
    expect(list[0].id).toBe(b);
    st().updateEnemyPattern(enemy.id, a, { phaseThresholdHpPct: 50 });
    st().updateEnemyPattern(enemy.id, a, { phaseThresholdHpPct: undefined });
    expect(st().project.enemies[0].patterns!.find((p) => p.id === a)!.phaseThresholdHpPct).toBeUndefined();
    st().removeEnemyPattern(enemy.id, a);
    expect(st().project.enemies[0].patterns!.some((p) => p.id === a)).toBe(false);
    st().undo();
    expect(st().project.enemies[0].patterns!.some((p) => p.id === a)).toBe(true);
  });

  it('duplicateMove gives root motion / cues fresh ids', () => {
    const move = selectActiveMove(st())!;
    st().addRootMotionSegment(move.id);
    st().addFeedbackCue(move.id);
    const copyId = st().duplicateMove(move.id)!;
    const src = st().project.weapons[0].moves.find((m) => m.id === move.id)!;
    const copy = st().project.weapons[0].moves.find((m) => m.id === copyId)!;
    expect(copy.rootMotion![0].id).not.toBe(src.rootMotion![0].id);
    expect(copy.feedbackCues![0].id).not.toBe(src.feedbackCues![0].id);
  });

  it('fallback pattern derived from cadence is internally ordered', () => {
    const p = deriveFallbackPattern({ id: 'e', attackCadenceSec: 2.5, attackDamage: 60 });
    expect(p.totalFrames).toBe(150);
    expect(p.telegraphStart).toBeLessThanOrEqual(p.activeStart);
    expect(p.activeStart).toBeLessThanOrEqual(p.activeEnd);
    expect(p.activeEnd).toBeLessThanOrEqual(p.recoveryEnd);
    expect(p.recoveryEnd).toBe(p.totalFrames - 1);
    expect(p.damage).toBe(60);
  });
});
