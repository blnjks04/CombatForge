import { describe, expect, it } from 'vitest';
import type { ComboLink, FrameWindow, MoveData } from '../types/combat';
import { NEW_HIT_REACTION } from './feelDefaults';
import { buildFeelTimeline, predictContacts } from './feelTimeline';
import { attackerTickAt, classifyLink, computeFrameAdvantage, computeHitConfirm, effectiveStartup, firstActionableFrame } from './frameAdvantage';

const hb = (id: string, s: number, e: number) => ({
  id,
  name: id,
  shape: 'sphere' as const,
  startFrame: s,
  endFrame: e,
  position: [0, 1, 1.2] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
  scale: [0.3, 0.3, 0.3] as [number, number, number],
  damageMultiplier: 1,
  poiseMultiplier: 1,
});

/**
 * Hand-computed reference: 30 frames, hit on frame 8, attacker hitstop 6, victim hitstop 8,
 * hitstun 20 / blockstun 10, attack cancel 14–24.
 *   attacker end    = 6 + (30 − 8)   = 28 ticks after the contact tick
 *   victim (hit)    = 8 + 20 + 1     = 29  → on-hit  +1
 *   victim (block)  = 8 + 10 + 1     = 19  → on-block −9
 *   cancel at 14    = 6 + (14 − 8)   = 12  → on-hit +17 on cancel
 */
function source(p: Partial<MoveData> = {}, cancel: Partial<FrameWindow> = {}): MoveData {
  return {
    id: 'src',
    name: 'Source',
    totalFrames: 30,
    fps: 60,
    staminaCost: 10,
    poiseDamage: 10,
    baseDamage: 20,
    hitstopFrames: 4,
    knockback: [0, 0, 2],
    motionType: 'horizontal_slash',
    windows: [
      { id: 'su', type: 'startup', startFrame: 0, endFrame: 7 },
      { id: 'ac', type: 'active', startFrame: 8, endFrame: 10 },
      { id: 'rc', type: 'recovery', startFrame: 11, endFrame: 29 },
      { id: 'at', type: 'attack_cancel', startFrame: 14, endFrame: 24, ...cancel },
    ],
    hitboxes: [hb('h1', 8, 10)],
    nextCombos: [],
    hitstop: { attackerFrames: 6, victimFrames: 8, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 },
    hitReaction: { ...NEW_HIT_REACTION, hitstunFrames: 20, blockstunFrames: 10 },
    ...p,
  };
}
const target = (contact: number): MoveData => ({ ...source(), id: 'tgt', hitboxes: [hb('t1', contact, contact + 2)], hitReaction: undefined });
const link: ComboLink = { id: 'l', targetMoveId: 'tgt', input: 'light' };

describe('computeFrameAdvantage', () => {
  it('matches the hand-computed example', () => {
    const r = computeFrameAdvantage(source());
    expect(r.contactFrame).toBe(8);
    expect(r.onHit).toMatchObject({ attackerEndTick: 28, victimActionableTick: 29, advantage: 1, cancelFrame: 14, attackerCancelTick: 12, advantageOnCancel: 17 });
    expect(r.onBlock).toMatchObject({ victimStun: 10, victimActionableTick: 19, advantage: -9, advantageOnCancel: 7 });
    expect(r.firstActionableFrame).toEqual({ none: 14, hit: 14, blocked: 14 });
  });
  it('agrees with the feel timeline (same tick model)', () => {
    const m = source();
    const tl = buildFeelTimeline(m, predictContacts(m));
    const c = tl.contacts[0];
    const r = computeFrameAdvantage(m);
    expect(c.victimActionableTick - c.tick).toBe(r.onHit!.victimActionableTick);
    expect(tl.moveEndTick + 1 - c.tick).toBe(r.onHit!.attackerEndTick);
    const blocked = buildFeelTimeline(m, predictContacts(m, { blocked: true }));
    expect(blocked.contacts[0].victimActionableTick - blocked.contacts[0].tick).toBe(r.onBlock!.victimActionableTick);
  });
  it('legacy (no reaction) → advantage unknown (null), never invented; legacy hitstop used for both', () => {
    const r = computeFrameAdvantage(source({ hitReaction: undefined, hitstop: undefined }));
    expect(r.reactionAuthored).toBe(false);
    expect(r.onHit).toMatchObject({ attackerHitstop: 4, victimHitstop: 4, victimStun: null, advantage: null, advantageOnCancel: null, attackerEndTick: 26 });
  });
  it('cancel conditions change the first actionable frame per hit state', () => {
    const m = source({}, { condition: 'on_hit' });
    expect(firstActionableFrame(m, 'none')).toBe(30);
    expect(firstActionableFrame(m, 'hit')).toBe(14);
    expect(computeFrameAdvantage(m).onBlock!.cancelFrame).toBeNull();
  });
  it('a move that cannot hit has no contact', () => {
    expect(computeFrameAdvantage(source({ hitboxes: [], windows: [] })).onHit).toBeNull();
  });
});

describe('computeHitConfirm', () => {
  it('window = attacker hitstop + (last cancel frame − contact frame); verdict vs human reaction (13)', () => {
    expect(computeHitConfirm(source({}, { condition: 'on_hit' }))).toMatchObject({ windowTicks: 22, hitOnlyWindowTicks: 22, verdict: 'ok', lastInputFrame: 24 });
    expect(computeHitConfirm(source({}, { endFrame: 15 })).verdict).toBe('ok'); // 6 + 7 = 13
    expect(computeHitConfirm(source({}, { endFrame: 14 }))).toMatchObject({ windowTicks: 12, hitOnlyWindowTicks: null, verdict: 'tight' });
    expect(computeHitConfirm(source({}, { endFrame: 14 }), { humanReactionFrames: 10 }).verdict).toBe('ok');
    expect(computeHitConfirm(source({}, { type: 'iframe' })).verdict).toBe('none');
  });
});

describe('classifyLink', () => {
  it('true combo on one side of the boundary, 1-frame gap on the other', () => {
    // target starts at tick 6 + (14 − 8) = 12, victim actionable at 29 → gap = G − 16
    const tc = classifyLink(source(), link, target(16));
    expect(tc).toMatchObject({ kind: 'true_combo', gapFrames: 0, transitionFrame: 14, targetStartTick: 12, targetContactTick: 28, victimActionableTick: 29, label: 'TRUE COMBO' });
    const gap = classifyLink(source(), link, target(17));
    expect(gap).toMatchObject({ kind: 'link_gap', gapFrames: 1, label: 'GAP 1f' });
  });
  it('agrees with the timeline: the true-combo hit lands while the victim is still stunned', () => {
    const tl = buildFeelTimeline(source(), predictContacts(source()));
    const c = classifyLink(source(), link, target(16));
    expect(tl.ticks[tl.contacts[0].tick + c.targetContactTick!].victim.phase).toBe('hitstun');
    expect(tl.ticks[tl.contacts[0].tick + c.targetContactTick! + 1].victim.phase).toBe('idle');
  });
  it('block strings use blockstun', () => {
    expect(classifyLink(source(), link, target(6), { blocked: true })).toMatchObject({ kind: 'true_combo', gapFrames: 0 });
    expect(classifyLink(source(), link, target(7), { blocked: true })).toMatchObject({ kind: 'link_gap', gapFrames: 1 });
  });
  it('only-on-hit, unknown and unreachable cases', () => {
    const hitOnly = classifyLink(source(), { ...link, condition: 'on_hit' }, target(10));
    expect(hitOnly.onlyOnHit).toBe(true);
    expect(hitOnly.label).toBe('TRUE COMBO · HIT ONLY');
    expect(classifyLink(source(), { ...link, condition: 'on_hit' }, target(10), { blocked: true }).kind).toBe('unreachable');
    expect(classifyLink(source({ hitReaction: undefined }), link, target(10))).toMatchObject({ kind: 'unknown', gapFrames: null, targetContactTick: 22 });
    expect(classifyLink(source({}, { startFrame: 3, endFrame: 5 }), link, target(10)).kind).toBe('unreachable'); // window closed before the hit
  });
  it('a window that opens before the hit and outlasts it: hit-confirmed cancel on contact + 1', () => {
    // contact 8, window 3–24 → c = 9, target start 6 + 1 = 7
    expect(classifyLink(source({}, { startFrame: 3 }), link, target(10))).toMatchObject({ sourceContactFrame: 8, transitionFrame: 9, targetStartTick: 7, kind: 'true_combo' });
  });
});

describe('classifyLink: movement / cancel links (no_hit)', () => {
  const dodge = (p: Partial<MoveData> = {}): MoveData =>
    source({
      id: 'dodge',
      motionType: 'dodge',
      hitboxes: [],
      windows: [
        { id: 'su', type: 'startup', startFrame: 0, endFrame: 2 },
        { id: 'if', type: 'iframe', startFrame: 3, endFrame: 12 },
        { id: 'at', type: 'attack_cancel', startFrame: 14, endFrame: 24 },
      ],
      hitstop: undefined,
      hitReaction: undefined,
      ...p,
    });
  it('a source without hitbox → attack is a MOVE LINK that reports when it can be taken (not UNREACHABLE)', () => {
    const r = classifyLink(dodge(), { ...link, blendFrames: 3 }, target(10));
    expect(r).toMatchObject({
      kind: 'no_hit',
      label: 'MOVE LINK',
      onlyOnHit: false,
      transitionFrame: 14,
      targetStartTick: 14,
      targetContactFrame: 10,
      targetContactTick: 24,
      victimActionableTick: null,
      gapFrames: null,
      linkWindow: { startFrame: 14, endFrame: 24, atMoveEnd: false },
      blendFrames: 3,
    });
    expect(r.reason).toContain('프레임 14');
    // guarded or not makes no difference: the dodge never hits
    expect(classifyLink(dodge(), link, target(10), { blocked: true }).kind).toBe('no_hit');
    // end-of-move link (no attack_cancel window) is still takeable
    expect(classifyLink(dodge({ windows: [] }), link, target(10))).toMatchObject({ kind: 'no_hit', transitionFrame: 30, linkWindow: { atMoveEnd: true } });
  });
  it('stays UNREACHABLE when the link can never be taken from a move that cannot hit (on_hit / on_block conditions)', () => {
    expect(classifyLink(dodge(), { ...link, condition: 'on_hit' }, target(10))).toMatchObject({ kind: 'unreachable', onlyOnHit: false });
    const onBlockWindow = dodge({ windows: [{ id: 'at', type: 'attack_cancel', startFrame: 14, endFrame: 24, condition: 'on_block' }] });
    expect(classifyLink(onBlockWindow, link, target(10)).kind).toBe('unreachable');
    expect(classifyLink(dodge(), { ...link, condition: 'on_whiff' }, target(10)).kind).toBe('no_hit');
  });
  it('attack → a target without hitbox (dodge out) is a MOVE LINK with the source timing', () => {
    const r = classifyLink(source(), link, { ...target(10), hitboxes: [], windows: [] });
    expect(r).toMatchObject({ kind: 'no_hit', label: 'MOVE LINK', transitionFrame: 14, targetStartTick: 12, victimActionableTick: 29, targetContactTick: null, gapFrames: null });
  });
});

describe('attackerTickAt (attacker clock after the contact, same as feelTimeline / Duel)', () => {
  const hs = (attackerFrames: number, mode: 'freeze' | 'slow' = 'freeze', slowScale = 0.25) => ({ attackerFrames, mode, slowScale });
  it('freeze: N_a + k', () => {
    expect([0, 1, 5].map((k) => attackerTickAt(hs(6), k))).toEqual([0, 7, 11]);
    expect(attackerTickAt(hs(0), 4)).toBe(4);
  });
  it('slow: frames reached inside the stop at ⌈k / scale⌉, later ones at N_a + ⌈k − N_a·scale⌉', () => {
    // 6 ticks × 0.25 = 1.5 frames gained
    expect([1, 2, 3].map((k) => attackerTickAt(hs(6, 'slow'), k))).toEqual([4, 7, 8]);
    // 8 × 0.5 = 4 frames gained exactly
    expect([1, 4, 5].map((k) => attackerTickAt(hs(8, 'slow', 0.5), k))).toEqual([2, 8, 9]);
    // no floating drift on 0.1 steps
    expect(attackerTickAt(hs(40, 'slow', 0.1), 3)).toBe(30);
  });
  it('matches the feel timeline clock tick for tick (slow hitstop)', () => {
    const m = source({ hitstop: { attackerFrames: 7, victimFrames: 8, mode: 'slow', slowScale: 0.3, shakeAmplitude: 0, attackerShakeAmplitude: 0 } });
    const tl = buildFeelTimeline(m, predictContacts(m));
    const T = tl.contacts[0].tick;
    for (let k = 1; k < 22; k++) {
      const first = tl.ticks.find((t) => t.frame >= 8 + k - 1e-9)!.tick;
      expect(attackerTickAt({ attackerFrames: 7, mode: 'slow', slowScale: 0.3 }, k), `k=${k}`).toBe(first - T);
    }
    expect(computeFrameAdvantage(m).onHit!.attackerEndTick).toBe(tl.moveEndTick + 1 - T);
  });
});

describe('effectiveStartup', () => {
  it('blend is visual only: perceived startup = max(startup, blend)', () => {
    expect(effectiveStartup(target(16), { blendFrames: 4 })).toEqual({ startupFrames: 16, blendFrames: 4, perceivedStartupFrames: 16, blendHidesStartup: false });
    expect(effectiveStartup(target(16), { blendFrames: 20 })).toEqual({ startupFrames: 16, blendFrames: 20, perceivedStartupFrames: 20, blendHidesStartup: true });
    expect(effectiveStartup(target(16)).blendFrames).toBe(0);
  });
});
