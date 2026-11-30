import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createComboLink, createHitbox, createMove, createWindow } from '../../lib/factories';
import { createEnemy, createPlayerStats } from '../../lib/factories';
import {
  applyTotalFrames,
  computeMoveSummary,
  convertHitboxScale,
  defaultWindowRange,
  deriveGameplayTag,
  editRangeEdge,
  formatCancelPoints,
  tagSegment,
} from './inspectorLogic';

describe('applyTotalFrames', () => {
  it('clamps windows and hitboxes into the shorter move and drops windows that fall outside', () => {
    const move = createMove({
      totalFrames: 40,
      windows: [
        createWindow('startup', 0, 11),
        createWindow('active', 12, 17),
        createWindow('recovery', 18, 39),
        createWindow('dodge_cancel', 30, 39),
      ],
      hitboxes: [createHitbox({ startFrame: 12, endFrame: 17 }), createHitbox({ startFrame: 25, endFrame: 30 })],
      nextCombos: [createComboLink('x', 'light', 35)],
    });
    const next = produce(move, (d) => applyTotalFrames(d, 20));
    expect(next.totalFrames).toBe(20);
    expect(next.windows.map((w) => [w.type, w.startFrame, w.endFrame])).toEqual([
      ['startup', 0, 11],
      ['active', 12, 17],
      ['recovery', 18, 19],
    ]);
    // hitbox entirely outside is clamped to the last frame (kept, not deleted)
    expect(next.hitboxes.map((h) => [h.startFrame, h.endFrame])).toEqual([
      [12, 17],
      [19, 19],
    ]);
    expect(next.nextCombos[0].cancelFrame).toBe(20);
    // every range valid
    for (const r of [...next.windows, ...next.hitboxes]) {
      expect(r.startFrame).toBeGreaterThanOrEqual(0);
      expect(r.startFrame).toBeLessThanOrEqual(r.endFrame);
      expect(r.endFrame).toBeLessThanOrEqual(19);
    }
  });

  it('extends windows anchored to the old last frame when the move grows', () => {
    const move = createMove({ totalFrames: 40 });
    const next = produce(move, (d) => applyTotalFrames(d, 50));
    const recovery = next.windows.find((w) => w.type === 'recovery')!;
    const active = next.windows.find((w) => w.type === 'active')!;
    expect(recovery.endFrame).toBe(49);
    expect(active.endFrame).toBe(17);
  });

  it('clamps the requested length to 1..600 and rounds', () => {
    const move = createMove();
    expect(produce(move, (d) => applyTotalFrames(d, 0)).totalFrames).toBe(1);
    expect(produce(move, (d) => applyTotalFrames(d, 9999)).totalFrames).toBe(600);
    expect(produce(move, (d) => applyTotalFrames(d, 33.6)).totalFrames).toBe(34);
    const one = produce(move, (d) => applyTotalFrames(d, 1));
    expect(one.windows.every((w) => w.startFrame === 0 && w.endFrame === 0)).toBe(true);
  });
});

describe('range helpers', () => {
  it('editRangeEdge keeps start <= end and stays inside the move', () => {
    expect(editRangeEdge({ startFrame: 10, endFrame: 20 }, 'start', 25, 40)).toEqual({ startFrame: 25, endFrame: 25 });
    expect(editRangeEdge({ startFrame: 10, endFrame: 20 }, 'end', 5, 40)).toEqual({ startFrame: 5, endFrame: 5 });
    expect(editRangeEdge({ startFrame: 10, endFrame: 20 }, 'end', 99, 40)).toEqual({ startFrame: 10, endFrame: 39 });
    expect(editRangeEdge({ startFrame: 10, endFrame: 20 }, 'start', -4, 40)).toEqual({ startFrame: 0, endFrame: 20 });
  });

  it('defaultWindowRange starts at the playhead; cancel windows run to the end', () => {
    expect(defaultWindowRange('active', 40, 12)).toEqual({ startFrame: 12, endFrame: 17 });
    expect(defaultWindowRange('attack_cancel', 40, 28)).toEqual({ startFrame: 28, endFrame: 39 });
    expect(defaultWindowRange('recovery', 40, 35)).toEqual({ startFrame: 35, endFrame: 39 });
    expect(defaultWindowRange('active', 40, 100)).toEqual({ startFrame: 39, endFrame: 39 });
  });
});

describe('summary', () => {
  it('computes badges from shared combat math', () => {
    const move = createMove({ totalFrames: 60, staminaCost: 30, baseDamage: 50 });
    const s = computeMoveSummary(move, { enemy: createEnemy({ defense: 0 }), player: createPlayerStats() });
    expect(s.totalSeconds).toBeCloseTo(1);
    expect(s.staminaPerSecond).toBeCloseTo(30);
    expect(s.activeFrames).toBe(6);
    expect(s.activeMs).toBeCloseTo(100);
    expect(s.startupFrames).toBe(12);
    expect(s.damage).toBeCloseTo(50);
    expect(s.damagePerStamina).toBeCloseTo(50 / 30);
    expect(formatCancelPoints(s)).toBe('ATK f28 · DODGE f30');
    expect(formatCancelPoints({ attackCancelFrame: null, dodgeCancelFrame: 4 })).toBe('ATK — · DODGE f4');
  });
});

describe('gameplay tag & shape conversion', () => {
  it('derives Combat.Move.<Weapon>.<Move>', () => {
    expect(tagSegment('light attack 1')).toBe('LightAttack1');
    expect(tagSegment('  ')).toBe('Unnamed');
    expect(deriveGameplayTag('Great sword', 'Charged Slam!')).toBe('Combat.Move.GreatSword.ChargedSlam');
  });

  it('keeps the rough envelope when switching shapes', () => {
    expect(convertHitboxScale('capsule', 'box', [0.2, 1, 0.2])).toEqual([0.4, 1.4, 0.4]);
    expect(convertHitboxScale('box', 'capsule', [0.4, 1.4, 0.4])).toEqual([0.2, 1, 0.2]);
    expect(convertHitboxScale('sphere', 'sphere', [0.5, 0, 0])).toEqual([0.5, 0, 0]);
    const s = convertHitboxScale('box', 'sphere', [0.6, 0.6, 0.6]);
    expect(s[0]).toBeCloseTo(0.3);
  });
});
