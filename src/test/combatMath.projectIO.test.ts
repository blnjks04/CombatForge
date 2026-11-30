import { describe, expect, it } from 'vitest';
import type { CombatProject } from '../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../types/combat';
import {
  computeHitDamage,
  computeMoveOutput,
  computeRouteStats,
  coveredFrameCount,
  getLinkStartFrame,
  getPhaseAtFrame,
  getRootMoves,
  lastFrame,
  rangeLength,
  secondsToFrames,
  framesToSeconds,
} from '../lib/combatMath';
import { createComboLink, createEnemy, createHitbox, createMove, createPlayerStats, createWeapon, createWindow } from '../lib/factories';
import { normalizeProject, parseProjectJSON, sanitizeSelection, serializeProject } from '../lib/projectIO';
import { createDefaultProject } from '../data/presets/defaultPresets';

const base = () =>
  createMove({
    totalFrames: 50,
    windows: [createWindow('active', 10, 14), createWindow('attack_cancel', 30, 49), createWindow('attack_cancel', 22, 26), createWindow('dodge_cancel', 35, 49)],
  });

describe('combatMath: getLinkStartFrame priority & clamping', () => {
  it('explicit cancelFrame beats cancel windows', () => {
    expect(getLinkStartFrame(base(), { input: 'light', cancelFrame: 18 })).toBe(18);
    expect(getLinkStartFrame(base(), { input: 'dodge', cancelFrame: 5 })).toBe(5);
  });

  it('falls back to the EARLIEST matching window: dodge → dodge_cancel, others → attack_cancel', () => {
    expect(getLinkStartFrame(base(), { input: 'light' })).toBe(22);
    expect(getLinkStartFrame(base(), { input: 'heavy' })).toBe(22);
    expect(getLinkStartFrame(base(), { input: 'parry' })).toBe(22);
    expect(getLinkStartFrame(base(), { input: 'dodge' })).toBe(35);
  });

  it('without a window the whole move plays (totalFrames)', () => {
    const m = createMove({ totalFrames: 33, windows: [createWindow('active', 3, 5)] });
    expect(getLinkStartFrame(m, { input: 'jump' })).toBe(33);
    expect(getLinkStartFrame(m, { input: 'dodge' })).toBe(33);
  });

  it('clamps to [1, totalFrames], rounds, and ignores a non-finite override', () => {
    expect(getLinkStartFrame(base(), { input: 'light', cancelFrame: 0 })).toBe(1);
    expect(getLinkStartFrame(base(), { input: 'light', cancelFrame: -8 })).toBe(1);
    expect(getLinkStartFrame(base(), { input: 'light', cancelFrame: 500 })).toBe(50);
    expect(getLinkStartFrame(base(), { input: 'light', cancelFrame: 12.5 })).toBe(13);
    expect(getLinkStartFrame(base(), { input: 'light', cancelFrame: Number.NaN })).toBe(22);
    expect(getLinkStartFrame(createMove({ totalFrames: 0, windows: [] }), { input: 'light' })).toBe(1);
  });
});

describe('combatMath: ranges, phases & damage', () => {
  it('rangeLength is inclusive and 0 when inverted', () => {
    expect(rangeLength({ startFrame: 5, endFrame: 5 })).toBe(1);
    expect(rangeLength({ startFrame: 0, endFrame: 39 })).toBe(40);
    expect(rangeLength({ startFrame: 9, endFrame: 3 })).toBe(0);
    expect(lastFrame({ totalFrames: 40 })).toBe(39);
    expect(lastFrame({ totalFrames: 0 })).toBe(0);
  });

  it('coveredFrameCount counts overlaps once; phase priority is active > startup > recovery', () => {
    const m = createMove({
      totalFrames: 30,
      windows: [createWindow('active', 5, 10), createWindow('active', 8, 12), createWindow('startup', 0, 9), createWindow('recovery', 13, 40)],
    });
    expect(coveredFrameCount(m, 'active')).toBe(8);
    expect(coveredFrameCount(m, 'recovery')).toBe(17); // clipped to totalFrames
    expect(getPhaseAtFrame(m, 6)).toBe('active');
    expect(getPhaseAtFrame(m, 2)).toBe('startup');
    expect(getPhaseAtFrame(m, 20)).toBe('recovery');
    expect(getPhaseAtFrame(createMove({ windows: [] }), 3)).toBe('neutral');
  });

  it('computeHitDamage = base × mult × AP/100 × 100/(100+def), never negative', () => {
    const m = createMove({ baseDamage: 80 });
    const hb = createHitbox({ damageMultiplier: 1.5 });
    expect(computeHitDamage(m, hb)).toBe(120);
    expect(computeHitDamage(m, hb, { player: createPlayerStats({ attackPower: 150 }), enemy: createEnemy({ defense: 50 }) })).toBeCloseTo(120, 9);
    expect(computeHitDamage(m, hb, { enemy: createEnemy({ defense: -50 }) })).toBe(120); // negative defense ignored
    expect(computeHitDamage(createMove({ baseDamage: -10 }), hb)).toBe(0);
  });

  it('computeMoveOutput with untilFrame drops hitboxes starting at or after the cut', () => {
    const m = createMove({ baseDamage: 10, poiseDamage: 5, hitboxes: [createHitbox({ startFrame: 4 }), createHitbox({ startFrame: 9, damageMultiplier: 2 })] });
    expect(computeMoveOutput(m)).toEqual({ damage: 30, poise: 10, hits: 2 });
    expect(computeMoveOutput(m, {}, 9)).toEqual({ damage: 10, poise: 5, hits: 1 });
    expect(computeMoveOutput(m, {}, 4)).toEqual({ damage: 0, poise: 0, hits: 0 });
  });

  it('frames ↔ seconds round-trip at 60 fps and guard a zero fps', () => {
    expect(framesToSeconds(90)).toBe(1.5);
    expect(secondsToFrames(1.5)).toBe(90);
    expect(framesToSeconds(30, 0)).toBe(0.5);
  });
});

describe('combatMath: computeRouteStats', () => {
  const a = createMove({ id: 'a', totalFrames: 40, baseDamage: 10 });
  const b = createMove({ id: 'b', totalFrames: 50, baseDamage: 20 });
  const c = createMove({ id: 'c', totalFrames: 60, baseDamage: 30 });
  a.nextCombos = [createComboLink('b', 'light')]; // attack_cancel at 28
  b.nextCombos = [createComboLink('c', 'dodge', 33)];
  const w = createWeapon({ moves: [a, b, c], comboRoutes: [] });

  it('a fully linked route sums the cut steps', () => {
    const s = computeRouteStats(w, ['a', 'b', 'c']);
    expect(s.valid).toBe(true);
    expect(s.steps.map((x) => [x.startFrame, x.framesUsed])).toEqual([
      [0, 28],
      [28, 33],
      [61, 60],
    ]);
    expect(s.totalFrames).toBe(121);
    expect(s.totalDamage).toBe(60);
    expect(s.totalStamina).toBe(45);
    expect(s.totalHits).toBe(3);
    expect(s.dps).toBeCloseTo(60 / (121 / 60), 9);
  });

  it('a missing link marks the first broken pair and plays the whole move', () => {
    const s = computeRouteStats(w, ['a', 'c', 'b']);
    expect(s.valid).toBe(false);
    expect(s.brokenAt).toBe(0);
    expect(s.steps[0].framesUsed).toBe(40);
    expect(s.steps[0].link).toBeNull();
    expect(s.totalFrames).toBe(40 + 60 + 50);
  });

  it('unknown move ids are reported and skipped', () => {
    const s = computeRouteStats(w, ['a', 'zzz', 'b']);
    expect(s.missingMoveIds).toEqual(['zzz']);
    expect(s.valid).toBe(false);
    expect(s.brokenAt).toBeNull(); // a → b is linked once the gap is skipped
    expect(s.totalFrames).toBe(28 + 50);
  });

  it('an empty route is invalid with zero totals', () => {
    const s = computeRouteStats(w, []);
    expect(s).toMatchObject({ valid: false, totalFrames: 0, totalDamage: 0, dps: 0, steps: [] });
  });

  it('getRootMoves returns moves no link points at', () => {
    expect(getRootMoves(w).map((m) => m.id)).toEqual(['a']);
  });
});

describe('projectIO', () => {
  const project = (): CombatProject => {
    const w1 = createWeapon({ id: 'w1', moves: [createMove({ id: 'm1' }), createMove({ id: 'm2' })] });
    const w2 = createWeapon({ id: 'w2', moves: [createMove({ id: 'm3' })] });
    return {
      version: PROJECT_SCHEMA_VERSION,
      name: 'P',
      weapons: [w1, w2],
      enemies: [createEnemy({ id: 'e1' }), createEnemy({ id: 'e2' })],
      player: createPlayerStats(),
      activeWeaponId: 'w1',
      activeMoveId: 'm2',
      activeEnemyId: 'e2',
    };
  };

  it('sanitizeSelection returns the same object when the selection is valid', () => {
    const p = project();
    expect(sanitizeSelection(p)).toBe(p);
  });

  it('sanitizeSelection follows a move into its real weapon', () => {
    const s = sanitizeSelection({ ...project(), activeWeaponId: 'w1', activeMoveId: 'm3' });
    expect(s).toMatchObject({ activeWeaponId: 'w2', activeMoveId: 'm3' });
  });

  it('sanitizeSelection falls back to first entities, or null when none exist', () => {
    expect(sanitizeSelection({ ...project(), activeWeaponId: 'x', activeMoveId: 'y', activeEnemyId: 'z' })).toMatchObject({
      activeWeaponId: 'w1',
      activeMoveId: 'm1',
      activeEnemyId: 'e1',
    });
    expect(sanitizeSelection({ ...project(), activeWeaponId: 'w2', activeMoveId: null })).toMatchObject({ activeWeaponId: 'w2', activeMoveId: 'm3' });
    expect(sanitizeSelection({ ...project(), weapons: [], enemies: [] })).toMatchObject({ activeWeaponId: null, activeMoveId: null, activeEnemyId: null });
  });

  it('normalizeProject rejects non-objects and missing weapons', () => {
    expect(normalizeProject(null).ok).toBe(false);
    expect(normalizeProject([]).ok).toBe(false);
    expect(normalizeProject('x').ok).toBe(false);
    expect(normalizeProject({ weapons: 'nope' }).ok).toBe(false);
    expect(normalizeProject({ weapons: [] }).ok).toBe(true); // the store rejects an empty list, not the parser
  });

  it('normalizeProject clamps totalFrames, rounds frames and drops invalid enums', () => {
    const res = normalizeProject({
      weapons: [{ moves: [{ totalFrames: -3, hitstopFrames: 2.6, motionType: 'moonwalk', knockback: [1, 'x', 3], windows: [{ type: 'iframe', startFrame: 1.4, endFrame: 7.5 }] }], category: 'laser' }],
      enemies: [{ tier: 'god', defense: 'high' }],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const m = res.project.weapons[0].moves[0];
    expect(m).toMatchObject({ totalFrames: 1, hitstopFrames: 3, motionType: 'horizontal_slash', knockback: [1, 0, 3] });
    expect(m.windows[0]).toMatchObject({ type: 'iframe', startFrame: 1, endFrame: 8 });
    expect(res.project.weapons[0].category).toBe('custom');
    expect(res.project.enemies[0]).toMatchObject({ tier: 'mob', defense: 0, maxHp: 500 });
    expect(res.warnings).toEqual([]);
  });

  it('serialize → parse is lossless for the sample project', () => {
    const p = createDefaultProject();
    const res = parseProjectJSON(serializeProject(p));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.project).toEqual(p);
  });
});
