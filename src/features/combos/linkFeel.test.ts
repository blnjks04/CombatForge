import { describe, expect, it } from 'vitest';
import { createHitbox, createMove, createWeapon, createWindow } from '../../lib/factories';
import type { MoveData } from '../../types/combat';
import { buildFlowEdges } from './flowModel';
import { computeRouteFeel, linkBadge, linkTags } from './graphLogic';

/** Worked example 2 of docs/ARCHITECTURE.md §11.9. */
const src = (): MoveData =>
  createMove({
    id: 'src',
    totalFrames: 30,
    hitstopFrames: 0,
    windows: [createWindow('active', 8, 10), createWindow('attack_cancel', 14, 24)],
    hitboxes: [createHitbox({ startFrame: 8, endFrame: 10 })],
    hitstop: { attackerFrames: 6, victimFrames: 8, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 },
    hitReaction: {
      type: 'flinch',
      hitstunFrames: 20,
      blockstunFrames: 10,
      knockbackMeters: 0,
      knockbackFrames: 12,
      knockbackEasing: 'linear',
      launchHeightMeters: 0,
      guardStaminaDamage: 0,
    },
    nextCombos: [{ id: 'l1', targetMoveId: 'tgt', input: 'light' }],
  });
const tgt = (startup: number): MoveData =>
  createMove({
    id: 'tgt',
    totalFrames: 40,
    hitstopFrames: 0,
    windows: [createWindow('active', startup, startup + 2)],
    hitboxes: [createHitbox({ startFrame: startup, endFrame: startup + 2 })],
    nextCombos: [],
  });

describe('link feel (combos)', () => {
  it('linkBadge wording follows classifyLink (worked example 2)', () => {
    const s = src();
    expect(linkBadge(s, s.nextCombos[0], tgt(16))).toMatchObject({ kind: 'true_combo', label: 'TRUE COMBO' });
    expect(linkBadge(s, s.nextCombos[0], tgt(17))).toMatchObject({ kind: 'link_gap', label: 'LINK · GAP 1f', gapFrames: 1 });
    const onHit = { ...s.nextCombos[0], condition: 'on_hit' as const };
    expect(linkBadge(s, onHit, tgt(16)).label).toBe('TRUE COMBO · ON HIT ONLY');
    const noReaction = { ...s, hitReaction: undefined };
    expect(linkBadge(noReaction, s.nextCombos[0], tgt(16)).kind).toBe('unknown');
    // a target without hitbox (dodge out) is a movement link, shown neutrally — not UNREACHABLE
    expect(linkBadge(s, s.nextCombos[0], createMove({ id: 'tgt', hitboxes: [], windows: [] }))).toMatchObject({ kind: 'no_hit', label: 'MOVE LINK' });
    expect(linkBadge(s, { ...s.nextCombos[0], condition: 'on_whiff' }, tgt(16)).label).toBe('UNREACHABLE');
  });

  it('linkBadge takes real (Studio) contacts when given; absent / empty = the prediction', () => {
    const s = src();
    // predicted source contact 8 → target contact on 17 is a 1f gap
    expect(linkBadge(s, s.nextCombos[0], tgt(17))).toMatchObject({ kind: 'link_gap', gapFrames: 1 });
    // the blade really connects on 10: the cancel at 14 comes 2 ticks sooner after the hit → true combo
    expect(linkBadge(s, s.nextCombos[0], tgt(17), null, { source: [{ frame: 10, hitboxId: 'h' }] })).toMatchObject({ kind: 'true_combo', gapFrames: -1 });
    expect(linkBadge(s, s.nextCombos[0], tgt(17), null, { source: [] })).toMatchObject({ kind: 'link_gap', gapFrames: 1 });
    expect(linkBadge(s, s.nextCombos[0], tgt(17), null, { source: null, target: [{ frame: 15, hitboxId: 't' }] })).toMatchObject({ kind: 'true_combo', gapFrames: -1 });
  });

  it('linkTags shows only authored condition / direction', () => {
    expect(linkTags({})).toBe('');
    expect(linkTags({ condition: 'always', direction: 'any' })).toBe('');
    expect(linkTags({ condition: 'on_hit', direction: 'forward' })).toBe('↑ HIT');
  });

  it('computeRouteFeel adds hitstop to the real time and classifies each step', () => {
    const w = createWeapon({ moves: [src(), tgt(16)] });
    const r = computeRouteFeel(w, ['src', 'tgt']);
    // source transitions at frame 14 after one contact: 6 hitstop ticks + 14 frames
    expect(r.steps[0]).toMatchObject({ realTicks: 20, hitstopTicks: 6 });
    expect(r.steps[0].next?.kind).toBe('true_combo');
    expect(r.steps[1]).toMatchObject({ realTicks: 40, hitstopTicks: 0, next: null });
    expect(r.totalRealTicks).toBe(60);
    expect(r.totalHitstopTicks).toBe(6);
  });

  it('flow edges carry tags and the classification', () => {
    const s = src();
    s.nextCombos[0] = { ...s.nextCombos[0], condition: 'on_hit', direction: 'back' };
    const w = createWeapon({ moves: [s, tgt(16)] });
    const [edge] = buildFlowEdges(w, {
      activeMoveId: null,
      routeMoveIds: [],
      selectedEdgeId: null,
      measured: {},
      ctx: {},
      onSelectEdge: () => {},
    });
    expect(edge.data!.tags).toBe('↓ HIT');
    expect(edge.data!.badge!.kind).toBe('true_combo');
  });
});
