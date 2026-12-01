import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createHitbox, createMove, createWindow } from '../../lib/factories';
import type { MoveData } from '../../types/combat';
import { computeFeelSummary, findFreeSegmentSlot, formatAdvantage, segmentBounds } from './inspectorLogic';
import { assignMove, sameMove } from './gesture';

/** Worked example 1 of docs/ARCHITECTURE.md §11.9. */
function example1(): MoveData {
  return createMove({
    totalFrames: 30,
    hitstopFrames: 0,
    windows: [createWindow('active', 8, 10)],
    hitboxes: [createHitbox({ id: 'h1', startFrame: 8, endFrame: 10 })],
    nextCombos: [],
    hitstop: { attackerFrames: 6, victimFrames: 8, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0.04, attackerShakeAmplitude: 0 },
    hitReaction: {
      type: 'flinch',
      hitstunFrames: 20,
      blockstunFrames: 10,
      knockbackMeters: 0.35,
      knockbackFrames: 12,
      knockbackEasing: 'ease_out',
      launchHeightMeters: 0,
      guardStaminaDamage: 20,
    },
  });
}

describe('computeFeelSummary', () => {
  it('matches the worked example (+1 on hit, -9 on block, real length 36 ticks)', () => {
    const f = computeFeelSummary(example1());
    expect(f.reactionAuthored).toBe(true);
    expect(f.onHit).toBe(1);
    expect(f.onBlock).toBe(-9);
    expect(f.realTicks).toBe(36);
    expect(f.hitstopTicks).toBe(6);
    expect(f.hitConfirm.verdict).toBe('none');
    expect(f.inputBuffer).toBe(10);
    expect(f.inputBufferAuthored).toBe(false);
    expect(f.startupFrames).toBe(8);
  });

  it('legacy move: advantages unknown, real time = frames + legacy hitstop', () => {
    const m = example1();
    delete m.hitReaction;
    delete m.hitstop;
    m.hitstopFrames = 4;
    const f = computeFeelSummary(m);
    expect(f.onHit).toBeNull();
    expect(f.onBlock).toBeNull();
    expect(f.realTicks).toBe(30 + 4);
    expect(f.hitstopAuthored).toBe(false);
  });

  it('hit confirm verdict uses the human reaction frames', () => {
    const m = example1();
    m.windows.push(createWindow('attack_cancel', 12, 24));
    expect(computeFeelSummary(m, { humanReactionFrames: 13 }).hitConfirm).toMatchObject({ windowTicks: 6 + 16, verdict: 'ok' });
    expect(computeFeelSummary(m, { humanReactionFrames: 30 }).hitConfirm.verdict).toBe('tight');
  });

  it('30 fps risk: a 1-frame active window can be skipped without sweep', () => {
    const m = createMove({ totalFrames: 30, windows: [createWindow('active', 9, 9)], hitboxes: [createHitbox({ startFrame: 9, endFrame: 9 })] });
    expect(computeFeelSummary(m, { fps: 30, sweep: false }).tickRisk.risk).toBe('high');
  });

  it('formatAdvantage', () => {
    expect(formatAdvantage(3)).toBe('+3');
    expect(formatAdvantage(-9)).toBe('−9');
    expect(formatAdvantage(0)).toBe('0');
    expect(formatAdvantage(null)).toBe('—');
  });
});

describe('anim speed segment helpers', () => {
  const segs = [
    { id: 'a', startFrame: 0, endFrame: 7 },
    { id: 'b', startFrame: 12, endFrame: 15 },
  ];
  it('segmentBounds keeps a segment between its neighbours', () => {
    expect(segmentBounds(segs, 'a', 40)).toEqual({ min: 0, max: 11 });
    expect(segmentBounds(segs, 'b', 40)).toEqual({ min: 8, max: 39 });
    expect(segmentBounds(segs, 'x', 40)).toBeNull();
    expect(segmentBounds([...segs, { id: 'c', startFrame: 5, endFrame: 13 }], 'c', 40)).toBeNull(); // already overlapping
  });
  it('findFreeSegmentSlot skips covered frames and wraps', () => {
    expect(findFreeSegmentSlot(segs, 0, 8, 40)).toEqual({ startFrame: 8, endFrame: 11 });
    expect(findFreeSegmentSlot(segs, 20, 8, 40)).toEqual({ startFrame: 20, endFrame: 27 });
    expect(findFreeSegmentSlot(segs, 38, 8, 40)).toEqual({ startFrame: 38, endFrame: 39 });
    expect(findFreeSegmentSlot([{ startFrame: 0, endFrame: 9 }], 3, 4, 10)).toBeNull();
  });
});

describe('gesture helpers', () => {
  it('assignMove replaces every field (deleting absent ones) and keeps the id', () => {
    const a = createMove({ name: 'A', description: 'x' });
    const b = { ...createMove({ name: 'B' }), id: 'other' };
    const out = produce(a, (d) => assignMove(d, b));
    expect(out.id).toBe(a.id);
    expect(out.name).toBe('B');
    expect('description' in out).toBe(false);
    expect(sameMove(out, b)).toBe(true);
    expect(sameMove(out, a)).toBe(false);
  });
});
