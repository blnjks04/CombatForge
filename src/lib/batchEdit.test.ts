import { describe, expect, it } from 'vitest';
import type { CombatProject, MotionType, MoveData, WeaponArchetype } from '../types/combat';
import { NEW_HIT_REACTION } from './feelDefaults';
import { resolveHitstop } from './hitFeel';
import { applyNumberEdit, compileNameMatcher, previewBatch, selectMoves } from './batchEdit';

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

function mv(id: string, name: string, motionType: MotionType, p: Partial<MoveData> = {}): MoveData {
  return {
    id,
    name,
    totalFrames: 30,
    fps: 60,
    staminaCost: 10,
    poiseDamage: 10,
    baseDamage: 20,
    hitstopFrames: 4,
    knockback: [0, 0, 2],
    motionType,
    windows: [
      { id: `${id}_su`, type: 'startup', startFrame: 0, endFrame: 7 },
      { id: `${id}_ac`, type: 'active', startFrame: 8, endFrame: 10 },
      { id: `${id}_rc`, type: 'recovery', startFrame: 11, endFrame: 29 },
    ],
    hitboxes: [
      { id: `${id}_h`, name: 'Blade', shape: 'sphere', startFrame: 8, endFrame: 10, position: [0, 1, 1], rotation: [0, 0, 0], scale: [0.3, 0.3, 0.3], damageMultiplier: 1, poiseMultiplier: 1 },
    ],
    nextCombos: [],
    ...p,
  };
}
const weapon = (id: string, moves: MoveData[]): WeaponArchetype => ({ id, name: id, category: 'custom', description: '', color: '#fff', bladeLength: 1, dualWield: false, moves, comboRoutes: [] });

const project = (): CombatProject =>
  deepFreeze({
    version: 3,
    name: 'P',
    weapons: [
      weapon('gs', [mv('gs1', 'Light (1)', 'horizontal_slash'), mv('gs2', 'Heavy Slam', 'vertical_slam', { hitReaction: NEW_HIT_REACTION }), mv('gsr', 'Roll', 'dodge', { hitboxes: [] })]),
      weapon('kt', [mv('kt1', 'Light 1', 'thrust'), mv('kt2', 'Spin Heavy', 'spin', { hitstop: { attackerFrames: 5, victimFrames: 7, mode: 'slow', slowScale: 0.2, shakeAmplitude: 0.04, attackerShakeAmplitude: 0 } })]),
    ],
    enemies: [],
    player: { attackPower: 100, maxStamina: 100, staminaRegenPerSec: 30, staminaRegenDelaySec: 0.5 },
    activeWeaponId: null,
    activeMoveId: null,
    activeEnemyId: null,
  });

const ids = (refs: { moveId: string }[]) => refs.map((r) => r.moveId);

describe('selectMoves', () => {
  it('filters by weapon, motion type, hitbox, hitstop / reaction authoring', () => {
    const p = project();
    expect(ids(selectMoves(p))).toEqual(['gs1', 'gs2', 'gsr', 'kt1', 'kt2']);
    expect(ids(selectMoves(p, { weaponIds: ['kt'] }))).toEqual(['kt1', 'kt2']);
    expect(ids(selectMoves(p, { motionTypes: ['dodge', 'spin'] }))).toEqual(['gsr', 'kt2']);
    expect(ids(selectMoves(p, { hasHitbox: false }))).toEqual(['gsr']);
    expect(ids(selectMoves(p, { hitstop: 'authored' }))).toEqual(['kt2']);
    expect(ids(selectMoves(p, { hasReaction: true }))).toEqual(['gs2']);
  });
  it('name substring is literal; regex is safe (invalid pattern → literal match)', () => {
    const p = project();
    expect(ids(selectMoves(p, { nameIncludes: '(1)' }))).toEqual(['gs1']);
    expect(ids(selectMoves(p, { nameIncludes: 'LIGHT' }))).toEqual(['gs1', 'kt1']);
    expect(ids(selectMoves(p, { nameRegex: '^(heavy|spin)' }))).toEqual(['gs2', 'kt2']);
    expect(ids(selectMoves(p, { nameRegex: 'Light (' }))).toEqual(['gs1']);
    expect(compileNameMatcher({ nameRegex: '[' })('a[b')).toBe(true);
  });
});

describe('previewBatch', () => {
  it('never touches the project; returns per-move diffs and only the changed moves', () => {
    const p = project();
    const prev = previewBatch(p, selectMoves(p, { weaponIds: ['gs'] }), { baseDamage: { op: 'percent', value: 10 }, poiseDamage: { op: 'set', value: 25 } });
    expect(prev.rows.map((r) => r.moveId)).toEqual(['gs1', 'gs2', 'gsr']);
    expect(prev.changedCount).toBe(3);
    const gs1 = prev.rows[0];
    expect(gs1.diffs).toEqual([
      { field: 'baseDamage', before: 20, after: 22 },
      { field: 'poiseDamage', before: 10, after: 25 },
    ]);
    expect(gs1.after.baseDamage).toBe(22);
    expect(p.weapons[0].moves[0].baseDamage).toBe(20);
  });
  it('phase lengths go through resizePhase (ripple, totals follow)', () => {
    const p = project();
    const prev = previewBatch(p, ['kt1'], { startup: { op: 'delta', value: 2 }, recovery: { op: 'set', value: 10 } });
    const row = prev.rows[0];
    expect(row.after.windows.map((w) => [w.startFrame, w.endFrame])).toEqual([
      [0, 9],
      [10, 12],
      [13, 22],
    ]);
    expect(row.after.hitboxes[0]).toMatchObject({ startFrame: 10, endFrame: 12 });
    expect(row.diffs).toEqual(
      expect.arrayContaining([
        { field: 'totalFrames', before: 30, after: 23 },
        { field: 'startup', before: 8, after: 10 },
        { field: 'recovery', before: 19, after: 10 },
      ]),
    );
  });
  it('hitstop: identical edit on a legacy move stays legacy; a split edit materialises a legacy-looking authored hitstop', () => {
    const p = project();
    const same = previewBatch(p, ['gs1'], { hitstopAttacker: { op: 'delta', value: 2 }, hitstopVictim: { op: 'delta', value: 2 } }).rows[0].after;
    expect(same.hitstop).toBeUndefined();
    expect(same.hitstopFrames).toBe(6);
    const split = previewBatch(p, ['gs1'], { hitstopVictim: { op: 'set', value: 9 } }).rows[0].after;
    expect(split.hitstop).toEqual({ attackerFrames: 4, victimFrames: 9, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 });
    expect(resolveHitstop(split).attackerFrames).toBe(4);
    const authored = previewBatch(p, ['kt2'], { hitstopAttacker: { op: 'delta', value: -10 } }).rows[0].after;
    expect(authored.hitstop).toMatchObject({ attackerFrames: 0, victimFrames: 7, mode: 'slow' });
  });
  it('input buffer from the legacy 10; hitstun skipped (noted) without a reaction; unknown ids ignored', () => {
    const p = project();
    const prev = previewBatch(p, ['gs1', 'gs2', 'nope', 'gs1'], { inputBufferFrames: { op: 'delta', value: 2 }, hitstunFrames: { op: 'percent', value: 50 } });
    expect(prev.rows.map((r) => r.moveId)).toEqual(['gs1', 'gs2']);
    expect(prev.rows[0].after.inputBufferFrames).toBe(12);
    expect(prev.rows[0].notes).toEqual(['피격 리액션 없음 — 경직 편집 건너뜀']);
    expect(prev.rows[1].after.hitReaction!.hitstunFrames).toBe(24);
    const noop = previewBatch(p, ['gs1'], { inputBufferFrames: { op: 'set', value: 10 } });
    expect(noop.rows[0].changed).toBe(false);
    expect(noop.moves).toEqual([]);
    expect(noop.rows[0].after.inputBufferFrames).toBeUndefined();
  });
  it('applyNumberEdit', () => {
    expect(applyNumberEdit(10, { op: 'delta', value: -3 })).toBe(7);
    expect(applyNumberEdit(10, { op: 'set', value: 3 })).toBe(3);
    expect(applyNumberEdit(10, { op: 'percent', value: -50 })).toBe(5);
  });
});
