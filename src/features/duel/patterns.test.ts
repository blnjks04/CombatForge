import { describe, expect, it } from 'vitest';
import { buildEnemies } from '../../data/presets/enemies';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { parseProjectJSON, serializeProject } from '../../lib/projectIO';
import { createEnemyPattern } from '../../lib/factories';
import { getMotionTiming } from '../viewport3d/pose';
import {
  PERFECT_PARRY_FRAMES,
  applyFrameEdit,
  buildPatternMove,
  diffPatch,
  getAvailablePatterns,
  getEnemyPhase,
  getPatternPhase,
  isPatternValid,
  normalizePatternFrames,
  perfectParryEnd,
} from './patternMath';

describe('enemy presets: attack patterns', () => {
  const enemies = buildEnemies();
  const byId = Object.fromEntries(enemies.map((e) => [e.id, e]));

  it('every enemy has patterns that satisfy the invariants, with unique ids', () => {
    const ids = new Set<string>();
    for (const e of enemies) {
      expect(e.patterns?.length, e.id).toBeGreaterThan(0);
      for (const p of e.patterns!) {
        expect(isPatternValid(p), `${e.id}/${p.id}`).toBe(true);
        expect(p.parryEnd - p.parryStart + 1, p.id).toBeGreaterThanOrEqual(PERFECT_PARRY_FRAMES);
        // the parry window opens before the strike lands
        expect(p.parryStart, p.id).toBeLessThanOrEqual(p.activeStart);
        expect(ids.has(p.id)).toBe(false);
        ids.add(p.id);
      }
    }
  });

  it('grunt: 2 patterns, a slow overhead with a generous window and a quick jab', () => {
    const [overhead, jab] = byId.enm_grunt.patterns!;
    expect(byId.enm_grunt.patterns).toHaveLength(2);
    expect(overhead.motionType).toBe('vertical_slam');
    expect(overhead.parryEnd - overhead.parryStart + 1).toBeGreaterThanOrEqual(10);
    expect(jab.activeStart).toBeLessThan(overhead.activeStart / 2);
  });

  it('shield knight: bash, thrust and a delayed overhead', () => {
    const ps = byId.enm_shield_knight.patterns!;
    expect(ps.map((p) => p.name)).toEqual(['Shield Bash', 'Lance Thrust', 'Delayed Overhead']);
    expect(ps[2].activeStart).toBeGreaterThan(ps[0].activeStart * 2);
  });

  it('assassin: three fast attacks with tight windows, one delayed (feint)', () => {
    const ps = byId.enm_assassin.patterns!;
    expect(ps).toHaveLength(3);
    for (const p of ps) expect(p.parryEnd - p.parryStart + 1).toBeLessThanOrEqual(4);
    const feint = ps.find((p) => /feint|delay/i.test(p.name))!;
    expect(feint.activeStart - feint.telegraphStart).toBeGreaterThan(2 * (ps[0].activeStart - ps[0].telegraphStart));
  });

  it('world boss: 2 phases (threshold 50%), faster phase-2 attacks and an unguardable', () => {
    const ps = byId.enm_world_boss.patterns!;
    const p1 = ps.filter((p) => p.phaseThresholdHpPct === undefined);
    const p2 = ps.filter((p) => p.phaseThresholdHpPct === 50);
    expect(p1.length).toBeGreaterThan(0);
    expect(p2.length).toBeGreaterThan(0);
    expect(p1.length + p2.length).toBe(ps.length);
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(avg(p2.map((p) => p.totalFrames))).toBeLessThan(avg(p1.map((p) => p.totalFrames)));
    expect(ps.some((p) => p.unguardable)).toBe(true);
    expect(getAvailablePatterns(ps, 100)).toEqual(p1);
    expect(getAvailablePatterns(ps, 50)).toHaveLength(ps.length);
    expect(getEnemyPhase(ps, 51)).toBe(1);
    expect(getEnemyPhase(ps, 50)).toBe(2);
  });

  it('presets round-trip through project IO unchanged', () => {
    const p = createDefaultProject();
    const res = parseProjectJSON(serializeProject(p));
    expect(res.ok).toBe(true);
    if (res.ok) expect(serializeProject(res.project)).toBe(serializeProject(p));
  });
});

describe('patternMath', () => {
  const p = createEnemyPattern({ totalFrames: 60, telegraphStart: 5, activeStart: 24, activeEnd: 29, recoveryEnd: 59, parryStart: 20, parryEnd: 27 });

  it('phases and perfect sub-window', () => {
    expect(getPatternPhase(p, 0)).toBe('windup');
    expect(getPatternPhase(p, 5)).toBe('telegraph');
    expect(getPatternPhase(p, 24)).toBe('active');
    expect(getPatternPhase(p, 30)).toBe('recovery');
    expect(getPatternPhase({ ...p, recoveryEnd: 50 }, 55)).toBe('tail');
    expect(perfectParryEnd(p)).toBe(22);
    expect(perfectParryEnd({ ...p, parryEnd: 21 })).toBe(21);
  });

  it('applyFrameEdit pushes neighbours and clamps to the move length', () => {
    expect(applyFrameEdit(p, 'telegraphStart', 40)).toMatchObject({ telegraphStart: 40, activeStart: 40, activeEnd: 40, recoveryEnd: 59 });
    expect(applyFrameEdit(p, 'recoveryEnd', 3)).toMatchObject({ telegraphStart: 3, activeStart: 3, activeEnd: 3, recoveryEnd: 3 });
    expect(applyFrameEdit(p, 'parryEnd', 10)).toMatchObject({ parryStart: 10, parryEnd: 10 });
    expect(applyFrameEdit(p, 'activeEnd', 999)).toMatchObject({ activeEnd: 59, recoveryEnd: 59 });
    const shrunk = applyFrameEdit(p, 'totalFrames', 20);
    expect(shrunk).toMatchObject({ totalFrames: 20, activeStart: 19, activeEnd: 19, recoveryEnd: 19, parryStart: 19, parryEnd: 19 });
    expect(isPatternValid({ ...p, ...shrunk })).toBe(true);
    expect(normalizePatternFrames({ ...p, totalFrames: 0 }).totalFrames).toBe(2);
    expect(diffPatch(p, applyFrameEdit(p, 'activeStart', 26))).toEqual({ activeStart: 26 });
  });

  it('buildPatternMove maps the pattern onto startup / active / recovery so the pose system follows it', () => {
    const m = buildPatternMove(p, 1.45);
    const t = getMotionTiming(m);
    expect(t).toMatchObject({ startupStart: 5, activeStart: 24, activeEnd: 29, recoveryEnd: 59, hasActiveWindow: true });
    expect(m.hitboxes[0]).toMatchObject({ startFrame: 24, endFrame: 29 });
    expect(m.hitboxes[0].position[2]).toBeCloseTo(1.15 * 1.45, 6);
  });
});
