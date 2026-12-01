import { beforeEach, describe, expect, it } from 'vitest';
import { resetCombatStore, selectActiveMove, useCombatStore } from './useCombatStore';
import { DEFAULT_HURTBOX_ID, defaultHurtbox, resolveHurtboxes, testHitboxAgainstHurtboxes, DUMMY_HURTBOX_PLACEMENT } from '../lib/hurtbox';
import { resizePhase } from '../lib/phaseEdit';
import type { HitboxVolume, HurtboxVolume } from '../types/combat';

/* Phase 4-2 store changes: first hurtbox add keeps the implicit body; replaceMove coalescing. */

const st = () => useCombatStore.getState();
const geometry = (v: HurtboxVolume) => ({ shape: v.shape, position: v.position, rotation: v.rotation, scale: v.scale, damageMultiplier: v.damageMultiplier });

/** A sphere hitbox in front of the dummy's belly (hits the body, far from a head weak point). */
const bellyHit: HitboxVolume = {
  id: 'hb',
  name: 'probe',
  shape: 'sphere',
  position: [0, 0.8, 1.25],
  rotation: [0, 0, 0],
  scale: [0.15, 0.15, 0.15],
  startFrame: 0,
  endFrame: 0,
  damageMultiplier: 1,
} as HitboxVolume;

describe('addEnemyHurtbox / addPlayerHurtbox first add', () => {
  beforeEach(() => resetCombatStore());

  it('a plain first add is the body capsule only (hits unchanged vs the implicit default)', () => {
    const e = st().project.enemies[0];
    expect(e.hurtboxes ?? []).toHaveLength(0);
    const id = st().addEnemyHurtbox(e.id)!;
    const list = st().project.enemies[0].hurtboxes!;
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(id);
    expect(geometry(list[0])).toEqual(geometry(defaultHurtbox()));
  });

  it('a first add that is NOT the body materialises the default body first (body hits keep landing)', () => {
    const e = st().project.enemies[0];
    const before = testHitboxAgainstHurtboxes(bellyHit, resolveHurtboxes(e.hurtboxes), DUMMY_HURTBOX_PLACEMENT).best;
    expect(before?.volume.id).toBe(DEFAULT_HURTBOX_ID);

    const pastLen = st().past.length;
    const id = st().addEnemyHurtbox(e.id, { name: 'Head', shape: 'sphere', position: [0, 1.6, 0], scale: [0.15, 0.15, 0.15], damageMultiplier: 1.5 })!;
    const list = st().project.enemies[0].hurtboxes!;
    expect(list).toHaveLength(2);
    expect(geometry(list[0])).toEqual(geometry(defaultHurtbox()));
    expect(list[0].name).toBe('Body');
    expect(list[1]).toMatchObject({ id, name: 'Head', shape: 'sphere', damageMultiplier: 1.5 });
    expect(st().selectedHurtboxId).toBe(id);
    expect(st().past.length).toBe(pastLen + 1); // one undo step

    const after = testHitboxAgainstHurtboxes(bellyHit, resolveHurtboxes(list), DUMMY_HURTBOX_PLACEMENT).best;
    expect(after).not.toBeNull();
    expect(after!.volume.id).toBe(list[0].id);
    expect(after!.result.point).toEqual(before!.result.point);

    st().undo();
    expect(st().project.enemies[0].hurtboxes ?? []).toHaveLength(0);
  });

  it('a renamed body (only the name differs) stays a single volume', () => {
    const p = st().addPlayerHurtbox({ name: 'Torso' });
    expect(st().project.playerHurtboxes).toHaveLength(1);
    expect(st().project.playerHurtboxes![0]).toMatchObject({ id: p, name: 'Torso' });
  });

  it('player: a non-body first add materialises the body too; later adds append only', () => {
    const w = st().addPlayerHurtbox({ shape: 'box', position: [0, 0.5, 0], scale: [0.6, 1, 0.4] });
    expect(st().project.playerHurtboxes!.map((h) => h.shape)).toEqual(['capsule', 'box']);
    expect(st().project.playerHurtboxes![1].id).toBe(w);
    st().addPlayerHurtbox({ shape: 'sphere' });
    expect(st().project.playerHurtboxes).toHaveLength(3);
  });
});

describe('replaceMove coalesceKey', () => {
  beforeEach(() => resetCombatStore());

  it('rapid replaceMove calls with the same coalesceKey are one undo step', () => {
    const m0 = selectActiveMove(st())!;
    const pastLen = st().past.length;
    let cur = m0;
    for (let i = 0; i < 4; i++) {
      cur = resizePhase(cur, 'startup', 1);
      expect(st().replaceMove(m0.id, cur, 'Resize startup', { coalesceKey: `phase-startup-${m0.id}` })).toBe(true);
    }
    expect(selectActiveMove(st())!.totalFrames).toBe(m0.totalFrames + 4);
    expect(st().past.length).toBe(pastLen + 1);
    st().undo();
    expect(selectActiveMove(st())).toEqual(m0);
  });

  it('without a key every call is its own step (unchanged default)', () => {
    const m0 = selectActiveMove(st())!;
    const pastLen = st().past.length;
    st().replaceMove(m0.id, resizePhase(m0, 'active', 1));
    st().replaceMove(m0.id, resizePhase(selectActiveMove(st())!, 'active', 1));
    expect(st().past.length).toBe(pastLen + 2);
    expect(st().replaceMove('nope', m0)).toBe(false);
  });
});
