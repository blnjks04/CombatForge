import { describe, expect, it, vi } from 'vitest';
import type { MoveData } from '../../types/combat';
import { createDuel, getPlayerMove, stepDuel } from './duelEngine';
import { createEnemy, createEnemyPattern, createMove, createPlayerStats, createRootMotionSegment, createWeapon } from '../../lib/factories';

// Root motion is evaluated through feel's contract (`evaluateRootMotion`); a deterministic stand-in
// makes the player's displacement observable regardless of the feel implementation state.
vi.mock('../feel', () => ({
  evaluateRootMotion: (move: Pick<MoveData, 'rootMotion'>, frame: number) =>
    move.rootMotion?.length ? { offset: [0, 0, Math.min(frame, 10) * 0.05], yawDeg: 0 } : { offset: [0, 0, 0], yawDeg: 0 },
}));


describe('duel engine: root motion', () => {
  it('moves the player along its facing by the evaluated root motion (rotated by the start yaw)', () => {
    const lunge = createMove({ id: 'lunge', name: 'Lunge', hitboxes: [], rootMotion: [createRootMotionSegment({ startFrame: 0, endFrame: 10, forwardMeters: 0.5 })] });
    const weapon = createWeapon({ moves: [{ ...lunge, hitboxes: [{ ...createMove().hitboxes[0], position: [0, 1, 0.2], scale: [0.05, 0.05, 0.05], shape: 'sphere' }] }] });
    const enemy = createEnemy({ patterns: [createEnemyPattern()] });
    // enemy straight ahead on +X: the player turns to face +X, so forward motion is along +X
    const d = createDuel({ weapon, enemy, player: createPlayerStats(), startDistance: 6, initialEnemyWait: 1e6 });
    d.state.enemy.x = 6;
    d.state.enemy.z = 0;
    stepDuel(d, { light: true });
    expect(getPlayerMove(d)?.move.id).toBe('lunge');
    for (let i = 0; i < 10; i++) stepDuel(d);
    expect(d.state.player.x).toBeCloseTo(0.5, 6);
    expect(Math.abs(d.state.player.z)).toBeLessThan(1e-9);
  });
});
