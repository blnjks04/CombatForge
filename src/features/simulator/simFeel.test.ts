import { describe, expect, it } from 'vitest';
import type { ComboLink, EnemyProfile, FrameWindow, HitboxVolume, MoveData, PlayerStats, WeaponArchetype } from '../../types/combat';
import { NEW_HIT_REACTION } from '../../lib/feelDefaults';
import { buildFeelTimeline, computeRealTime, predictContacts, tickAtMoveFrame } from '../../lib/feelTimeline';
import { buildFeelShowcaseProject, FS } from '../../data/presets/feelShowcase';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { compareWeapons, computeMoveEfficiency, computeScalingCurves, createFeelPlanner, planRoute, simulateCombat } from './simEngine';
import { applyChargeLevel, attackerClock, computeMoveFeel, isGuardedHit, withHitstopFrames } from './simFeelCore';
import { analyzeRouteFeel, computeHitstopScaling } from './simFeel';

// ---------------------------------------------------------------- fixtures

const hb = (id: string, s: number, e: number, extra: Partial<HitboxVolume> = {}): HitboxVolume => ({
  id,
  name: id,
  shape: 'sphere',
  startFrame: s,
  endFrame: e,
  position: [0, 1, 1.2],
  rotation: [0, 0, 0],
  scale: [0.3, 0.3, 0.3],
  damageMultiplier: 1,
  poiseMultiplier: 1,
  ...extra,
});

/** Worked example 1 of docs/ARCHITECTURE.md §11.9: 30 f, hit on 8, hitstop 6/8, hitstun 20 / block 10, attack cancel 14–24. */
function source(p: Partial<MoveData> = {}, cancel: Partial<FrameWindow> = {}): MoveData {
  return {
    id: 'src',
    name: 'Source',
    totalFrames: 30,
    fps: 60,
    staminaCost: 0,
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
    nextCombos: [{ id: 'l', targetMoveId: 'tgt', input: 'light' }],
    hitstop: { attackerFrames: 6, victimFrames: 8, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 },
    hitReaction: { ...NEW_HIT_REACTION, hitstunFrames: 20, blockstunFrames: 10 },
    ...p,
  };
}
const target = (contact: number, p: Partial<MoveData> = {}): MoveData => ({
  ...source(),
  id: 'tgt',
  name: 'Target',
  hitboxes: [hb('t1', contact, contact + 2)],
  nextCombos: [],
  hitReaction: undefined,
  ...p,
});

const enemy = (p: Partial<EnemyProfile> = {}): EnemyProfile => ({
  id: 'e',
  name: 'Dummy',
  tier: 'mob',
  maxHp: 1e9,
  maxPoise: 0,
  poiseRegenPerSec: 0,
  defense: 0,
  attackCadenceSec: 0,
  attackDamage: 0,
  ...p,
});
const player = (p: Partial<PlayerStats> = {}): PlayerStats => ({ attackPower: 100, maxStamina: 1000, staminaRegenPerSec: 1000, staminaRegenDelaySec: 0, ...p });
const weaponOf = (moves: MoveData[]): WeaponArchetype => ({
  id: 'w',
  name: 'W',
  category: 'custom',
  description: '',
  color: '#fff',
  bladeLength: 1,
  dualWield: false,
  moves,
  comboRoutes: [],
});

// ---------------------------------------------------------------- legacy equivalence

describe('Phase 4 sim rules: legacy equivalence', () => {
  const project = createDefaultProject();
  const foe = project.enemies[0];
  it('default options and explicit "off" options give bit-identical results for every preset route', () => {
    for (const w of project.weapons) {
      for (const route of [...w.comboRoutes.map((r) => r.moveIds), w.moves.map((m) => m.id)]) {
        const a = simulateCombat({ weapon: w, routeMoveIds: route, enemy: foe, player: project.player });
        const b = simulateCombat({ weapon: w, routeMoveIds: route, enemy: foe, player: project.player, countHitstop: false, guardShare: 0, chargeLevel: 0, feel: null });
        expect(b).toEqual(a);
        expect(a.feelRules).toBe(false);
        expect(a).toMatchObject({ guardedHits: 0, hitstopSec: 0, conditionBlocks: 0 });
      }
    }
  });

  it('the Phase 4 planner with no rule on reproduces planRoute step timing', () => {
    for (const w of project.weapons) {
      for (const r of w.comboRoutes) {
        const legacy = planRoute(w, r.moveIds, { enemy: foe, player: project.player });
        const fp = createFeelPlanner(w, r.moveIds, { enemy: foe, player: project.player }, {});
        expect(fp.firstCycle.steps.map((s) => [s.framesUsed, s.hits.map((h) => h.frame)])).toEqual(
          legacy.steps.map((s) => [s.framesUsed, s.hits.map((h) => h.frame)]),
        );
        expect(fp.firstCycle.cycleFrames).toBe(legacy.cycleFrames);
      }
    }
  });

  it('sweeps keep their legacy numbers when no option is passed', () => {
    const w = project.weapons[0];
    const ids = w.comboRoutes[0].moveIds;
    const a = compareWeapons(project, foe, project.player);
    const b = compareWeapons(project, foe, project.player, { guardShare: 0, chargeLevel: 0 });
    expect(b).toEqual(a);
    const c1 = computeScalingCurves(w, ids, foe, project.player);
    const c2 = computeScalingCurves(w, ids, foe, project.player, { countHitstop: false });
    expect(c2).toEqual(c1);
  });

  it('a preset route with hitstop counted is slower in real time and never deals more DPS', () => {
    const w = project.weapons[0];
    const ids = w.comboRoutes[0].moveIds;
    const a = simulateCombat({ weapon: w, routeMoveIds: ids, enemy: foe, player: project.player });
    const r = simulateCombat({ weapon: w, routeMoveIds: ids, enemy: foe, player: project.player, countHitstop: true });
    expect(r.feelRules).toBe(true);
    expect(r.cycleSec).toBeGreaterThan(a.cycleSec);
    expect(r.hitstopSec).toBeGreaterThan(0);
    expect(r.dps).toBeLessThanOrEqual(a.dps + 1e-9);
  });
});

// ---------------------------------------------------------------- attacker clock

describe('attackerClock matches the feel timeline', () => {
  const cases: MoveData[] = [
    source(),
    source({ hitstop: undefined, hitstopFrames: 9 }),
    source({ hitstop: { attackerFrames: 5, victimFrames: 5, mode: 'slow', slowScale: 0.25, shakeAmplitude: 0, attackerShakeAmplitude: 0 } }),
    source({ hitboxes: [hb('a', 8, 9), hb('b', 8, 10), hb('c', 12, 13), hb('d', 20, 21)] }),
    source({ hitboxes: [], hitstop: undefined, hitstopFrames: 0 }),
  ];
  it('full move: ticks = moveEndTick + 1; link at frame c: ticks = tickAtMoveFrame(c)', () => {
    for (const m of cases) {
      const hs = m.hitstop;
      const Na = hs ? hs.attackerFrames : m.hitstopFrames;
      const slow = hs?.mode === 'slow' ? hs.slowScale : 0;
      const contacts = predictContacts(m);
      const tl = buildFeelTimeline(m, contacts, { slowMo: false });
      const full = attackerClock(m.totalFrames, contacts.map((c) => c.frame), Na, slow, m.totalFrames);
      expect(full.ticks).toBe(tl.moveEndTick + 1);
      expect(full.hitstopTicks).toBe(tl.totalHitstopTicks);
      tl.contacts.forEach((c, i) => expect(full.contactTicks[i]).toBe(c.tick));
      for (const c of [14, 22]) {
        const before = contacts.filter((x) => x.frame < c);
        const tlc = buildFeelTimeline(m, before, { slowMo: false });
        expect(attackerClock(m.totalFrames, before.map((x) => x.frame), Na, slow, c).ticks).toBe(tickAtMoveFrame(tlc, c));
      }
    }
  });
  it('without hitstop ticks equal frames', () => {
    const c = attackerClock(40, [10, 20], 0, 0, 25);
    expect(c.ticks).toBe(25);
    expect(Array.from(c.frameAtTick)).toEqual(Array.from({ length: 25 }, (_, i) => i));
    expect(attackerClock(40, [10], 0, 0, 40).ticks).toBe(40);
  });
});

// ---------------------------------------------------------------- count hitstop

describe('count hitstop', () => {
  const single = (hitstopFrames: number): MoveData =>
    source({ id: 'solo', nextCombos: [], hitstop: undefined, hitReaction: undefined, hitstopFrames, totalFrames: 60, windows: [{ id: 'a', type: 'active', startFrame: 10, endFrame: 12 }], hitboxes: [hb('x', 10, 12)] });
  it('each contact holds the attacker: a 60 f move with 10 f hitstop takes 70 ticks', () => {
    const w = weaponOf([single(10)]);
    const legacy = simulateCombat({ weapon: w, routeMoveIds: ['solo'], enemy: enemy(), player: player(), durationSec: 7 });
    const real = simulateCombat({ weapon: w, routeMoveIds: ['solo'], enemy: enemy(), player: player(), durationSec: 7, countHitstop: true });
    expect(legacy.cycleSec).toBeCloseTo(1, 9);
    expect(real.cycleSec).toBeCloseTo(70 / 60, 9);
    expect(legacy.totalHits).toBe(7);
    expect(real.totalHits).toBe(6);
    expect(real.dps).toBeLessThan(legacy.dps);
    expect(real.hitstopSec).toBeCloseTo((6 * 10) / 60, 9);
  });
  it('FeelOptions.hitstopScale scales the counted hitstop; 0 hitstop = legacy timing', () => {
    const w = weaponOf([single(10)]);
    const half = simulateCombat({ weapon: w, routeMoveIds: ['solo'], enemy: enemy(), player: player(), durationSec: 7, countHitstop: true, feel: { shakeScale: 1, flashScale: 1, hitstopScale: 0.5, rumbleScale: 1, slowMoScale: 1 } });
    expect(half.cycleSec).toBeCloseTo(65 / 60, 9);
    const zero = simulateCombat({ weapon: weaponOf([single(0)]), routeMoveIds: ['solo'], enemy: enemy(), player: player(), durationSec: 7, countHitstop: true });
    const legacy = simulateCombat({ weapon: weaponOf([single(0)]), routeMoveIds: ['solo'], enemy: enemy(), player: player(), durationSec: 7 });
    expect(zero.totalDamage).toBe(legacy.totalDamage);
    expect(zero.cycleSec).toBe(legacy.cycleSec);
  });
  it('a link starts later in real time by the hitstop of the hits before it', () => {
    const w = weaponOf([source(), target(16)]);
    const fp = createFeelPlanner(w, ['src', 'tgt'], { enemy: enemy(), player: player() }, { countHitstop: true });
    expect(fp.firstCycle.steps[0].moveFramesUsed).toBe(14);
    expect(fp.firstCycle.steps[0].framesUsed).toBe(14 + 6);
  });
});

// ---------------------------------------------------------------- guard share + cancel conditions

describe('guard share and cancel conditions', () => {
  const onHitRoute = () => weaponOf([source({}, { condition: 'on_hit' }), target(16)]);
  it('isGuardedHit spreads the share evenly and deterministically', () => {
    expect(Array.from({ length: 8 }, (_, k) => isGuardedHit(k, 0))).toEqual(Array(8).fill(false));
    expect(Array.from({ length: 8 }, (_, k) => isGuardedHit(k, 1))).toEqual(Array(8).fill(true));
    expect(Array.from({ length: 8 }, (_, k) => isGuardedHit(k, 0.5)).filter(Boolean).length).toBe(4);
    expect(Array.from({ length: 8 }, (_, k) => isGuardedHit(k, 0.25)).filter(Boolean).length).toBe(2);
  });
  it('an on-hit-only cancel is taken after a clean hit', () => {
    const r = simulateCombat({ weapon: onHitRoute(), routeMoveIds: ['src', 'tgt'], enemy: enemy(), player: player(), durationSec: 10 });
    expect(r.feelRules).toBe(true);
    expect(r.conditionBlocks).toBe(0);
    expect(r.cycleSec).toBeCloseTo((14 + 30) / 60, 9);
  });
  it('when every hit is guarded the on-hit cancel is never taken and guarded hits deal nothing', () => {
    const r = simulateCombat({ weapon: onHitRoute(), routeMoveIds: ['src', 'tgt'], enemy: enemy(), player: player(), durationSec: 10, guardShare: 1 });
    expect(r.totalDamage).toBe(0);
    expect(r.totalHits).toBe(0);
    expect(r.guardedHits).toBeGreaterThan(0);
    expect(r.conditionBlocks).toBeGreaterThan(0);
    expect(r.cycleSec).toBeCloseTo((30 + 30) / 60, 9);
  });
  it('half guarded: half the hits connect, blocked executions play the source to the end', () => {
    const r = simulateCombat({ weapon: onHitRoute(), routeMoveIds: ['src', 'tgt'], enemy: enemy(), player: player(), durationSec: 10, guardShare: 0.5 });
    expect(r.guardedHits).toBeGreaterThan(0);
    expect(r.totalHits).toBeGreaterThan(0);
    expect(Math.abs(r.guardedHits - r.totalHits)).toBeLessThanOrEqual(1);
  });
  it('an on-block cancel is only taken when the hit was guarded', () => {
    const w = weaponOf([source({}, { condition: 'on_block' }), target(16)]);
    const clean = createFeelPlanner(w, ['src', 'tgt'], { enemy: enemy(), player: player() }, {});
    expect(clean.firstCycle.steps[0]).toMatchObject({ framesUsed: 30, linkBlocked: true });
    const guarded = createFeelPlanner(w, ['src', 'tgt'], { enemy: enemy(), player: player() }, { guardShare: 1 });
    expect(guarded.firstCycle.steps[0]).toMatchObject({ framesUsed: 14, linkBlocked: false });
  });
});

// ---------------------------------------------------------------- charge

describe('charge level', () => {
  const charged = () =>
    source({ id: 'ch', nextCombos: [], staminaCost: 10, charge: { holdFrame: 4, maxHoldFrames: 60, damageScaleMax: 1.8, poiseScaleMax: 1.6, staminaPerSec: 12 } });
  it('applyChargeLevel inserts the held frames after holdFrame and scales damage / poise / stamina', () => {
    const m = charged();
    expect(applyChargeLevel(m, 0)).toBe(m);
    const full = applyChargeLevel(m, 1);
    expect(full.totalFrames).toBe(90);
    expect(full.hitboxes[0].startFrame).toBe(68);
    expect(full.baseDamage).toBeCloseTo(36, 9);
    expect(full.poiseDamage).toBeCloseTo(16, 9);
    expect(full.staminaCost).toBeCloseTo(10 + 12, 9);
    const half = applyChargeLevel(m, 0.5);
    expect(half.totalFrames).toBe(60);
    expect(half.baseDamage).toBeCloseTo(28, 9);
    expect(m.totalFrames).toBe(30); // input untouched
  });
  it('the sim uses the charged move (time and damage)', () => {
    const w = weaponOf([charged()]);
    const r0 = simulateCombat({ weapon: w, routeMoveIds: ['ch'], enemy: enemy(), player: player(), durationSec: 9 });
    const r1 = simulateCombat({ weapon: w, routeMoveIds: ['ch'], enemy: enemy(), player: player(), durationSec: 9, chargeLevel: 1 });
    expect(r0.feelRules).toBe(false);
    expect(r1.feelRules).toBe(true);
    expect(r0.cycleSec).toBeCloseTo(0.5, 9);
    expect(r1.cycleSec).toBeCloseTo(1.5, 9);
    expect(r1.totalDamage / r1.totalHits).toBeCloseTo((r0.totalDamage / r0.totalHits) * 1.8, 6);
  });
  it('moves without charge ignore the level', () => {
    const w = weaponOf([source({ id: 'plain', nextCombos: [] })]);
    expect(simulateCombat({ weapon: w, routeMoveIds: ['plain'], enemy: enemy(), player: player(), chargeLevel: 1 }).feelRules).toBe(false);
  });
});

// ---------------------------------------------------------------- route classification

describe('analyzeRouteFeel', () => {
  const ctx = { enemy: enemy(), player: player() };
  it('classifies the worked example as a true combo and reports the guaranteed chain', () => {
    const w = weaponOf([source(), target(16)]);
    const r = analyzeRouteFeel(w, ['src', 'tgt'], ctx);
    expect(r.steps[0]).toMatchObject({ kind: 'true_combo', label: 'TRUE COMBO', gapFrames: 0, onlyOnHit: false, onWhiff: false });
    expect(r.steps[1]).toMatchObject({ kind: 'loop' });
    expect(r.trueCombos).toBe(1);
    expect(r.longestChain).toMatchObject({ startIndex: 0, moves: 2, moveIds: ['src', 'tgt'], damage: 40 });
  });
  it('a later target is a link gap; no reaction = unknown; no link = no_link', () => {
    expect(analyzeRouteFeel(weaponOf([source(), target(17)]), ['src', 'tgt'], ctx).steps[0]).toMatchObject({ kind: 'link_gap', label: 'GAP 1f', gapFrames: 1 });
    expect(analyzeRouteFeel(weaponOf([source({ hitReaction: undefined }), target(16)]), ['src', 'tgt'], ctx).steps[0].kind).toBe('unknown');
    const r = analyzeRouteFeel(weaponOf([source({ nextCombos: [] }), target(16)]), ['src', 'tgt'], ctx);
    expect(r.steps[0].kind).toBe('no_link');
    expect(r.longestChain).toBeNull();
  });
  it('flags on-hit-only and whiff-only links', () => {
    const hitOnly = analyzeRouteFeel(weaponOf([source({}, { condition: 'on_hit' }), target(16)]), ['src', 'tgt'], ctx).steps[0];
    expect(hitOnly).toMatchObject({ onlyOnHit: true, kind: 'true_combo' });
    expect(hitOnly.label).toContain('HIT ONLY');
    const link: ComboLink = { id: 'l', targetMoveId: 'tgt', input: 'light', condition: 'on_whiff' };
    const whiff = analyzeRouteFeel(weaponOf([source({ nextCombos: [link] }), target(16)]), ['src', 'tgt'], ctx);
    expect(whiff.steps[0]).toMatchObject({ onWhiff: true, kind: 'unreachable' });
    expect(whiff.whiffOnly).toBe(1);
  });
  it('a chain of three true combos is found with its damage', () => {
    const a = source({ id: 'a', nextCombos: [{ id: 'l1', targetMoveId: 'b', input: 'light' }] });
    const b = source({ id: 'b', nextCombos: [{ id: 'l2', targetMoveId: 'c', input: 'light' }], hitboxes: [hb('hb2', 8, 10)] });
    const c = target(16, { id: 'c', hitboxes: [hb('hc', 16, 18)] });
    const r = analyzeRouteFeel(weaponOf([a, b, c]), ['a', 'b', 'c'], ctx);
    expect(r.steps.map((s) => s.kind)).toEqual(['true_combo', 'true_combo', 'loop']);
    expect(r.longestChain).toMatchObject({ moves: 3, damage: 60 });
  });
  it('a dodge → attack step is a neutral MOVE LINK, not unreachable, and does not break the chain after it', () => {
    const dodge = source({
      id: 'dodge',
      hitboxes: [],
      hitReaction: undefined,
      windows: [{ id: 'dc', type: 'attack_cancel', startFrame: 14, endFrame: 24 }],
      nextCombos: [{ id: 'd', targetMoveId: 'src', input: 'light' }],
    });
    const r = analyzeRouteFeel(weaponOf([dodge, source(), target(16)]), ['dodge', 'src', 'tgt'], ctx);
    expect(r.steps.map((s) => s.kind)).toEqual(['no_hit', 'true_combo', 'loop']);
    expect(r.steps[0].label).toBe('MOVE LINK');
    expect(r).toMatchObject({ moveLinks: 1, unreachable: 0, trueCombos: 1 });
    expect(r.longestChain).toMatchObject({ startIndex: 1, moves: 2, moveIds: ['src', 'tgt'] });
  });
});

// ---------------------------------------------------------------- per-move numbers + hitstop scaling

describe('per-move feel numbers', () => {
  it('matches the worked example: on hit +1, on block −9, 36 real ticks', () => {
    const f = computeMoveFeel(source());
    expect(f).toMatchObject({ onHitAdv: 1, onBlockAdv: -9, onHitAdvCancel: 17, realFrames: 36, confirm: 'ok' });
  });
  it('legacy moves keep unknown advantages (null), real time = frames + hitstop', () => {
    const m = source({ hitReaction: undefined, hitstop: undefined, hitstopFrames: 5 });
    const f = computeMoveFeel(m);
    expect(f.onHitAdv).toBeNull();
    expect(f.onBlockAdv).toBeNull();
    expect(f.realFrames).toBe(35);
  });
  it('computeMoveEfficiency carries the feel columns; a 1-frame hitbox is a 30 fps risk', () => {
    const m = source({ hitboxes: [hb('one', 8, 8)], windows: [{ id: 'ac', type: 'active', startFrame: 8, endFrame: 8 }] });
    const [row] = computeMoveEfficiency(weaponOf([m]), enemy(), player());
    expect(row.risk30).toBe('high');
    expect(row.onHitAdv).not.toBeNull();
    expect(row.realSeconds).toBeCloseTo(36 / 60, 9);
    const [safe] = computeMoveEfficiency(weaponOf([source()]), enemy(), player());
    expect(safe.risk30).not.toBe('high');
  });
  it('hitstop scaling: real DPS falls, confirm window grows, equal hitstop keeps the advantage', () => {
    const w = weaponOf([source(), target(16)]);
    const s = computeHitstopScaling(w, ['src', 'tgt'], enemy(), player(), { durationSec: 10 });
    expect(s.points[0].hitstopFrames).toBe(0);
    expect(s.points.length).toBeGreaterThanOrEqual(13);
    for (let i = 1; i < s.points.length; i++) {
      expect(s.points[i].realDps).toBeLessThanOrEqual(s.points[i - 1].realDps + 1e-9);
      expect(s.points[i].confirmTicks!).toBeGreaterThan(s.points[i - 1].confirmTicks!);
      expect(s.points[i].onHitAdv).toBe(s.points[0].onHitAdv);
    }
    expect(s.current).toBe(6);
  });
  it('withHitstopFrames keeps the victim offset of authored hitstop', () => {
    const m = withHitstopFrames(source(), 10);
    expect(m.hitstop).toMatchObject({ attackerFrames: 10, victimFrames: 12 });
    expect(withHitstopFrames(source({ hitstop: undefined }), 3).hitstopFrames).toBe(3);
  });
});

// ---------------------------------------------------------------- slow-mo counted in real time

describe('real DPS counts slow_mo cues through the shared computeRealTime', () => {
  const project = buildFeelShowcaseProject();
  const w = project.weapons[0];
  const fin = w.moves.find((m) => m.id === FS.finisher)!;
  const noSlowW = { ...w, moves: w.moves.map((m) => (m.id === FS.finisher ? { ...m, feedbackCues: (m.feedbackCues ?? []).filter((c) => c.type !== 'slow_mo') } : m)) };
  const ctx = { enemy: project.enemies[0], player: project.player };
  it('the Finisher step lasts the Studio real time (90 ticks = 70f + 8f stop + 12f slow)', () => {
    const fp = createFeelPlanner(w, [FS.finisher], ctx, { countHitstop: true });
    expect(fp.firstCycle.steps[0]).toMatchObject({ framesUsed: computeRealTime(fin, predictContacts(fin)).realTicks, slowMoTicks: 12, moveFramesUsed: 70 });
    expect(fp.firstCycle.steps[0].framesUsed).toBe(90);
    expect(computeMoveFeel(fin).realFrames).toBe(90);
  });
  it('real DPS drops with the slow-mo cue; the legacy DPS does not move', () => {
    const run = (weapon: typeof w, countHitstop: boolean) => simulateCombat({ weapon, routeMoveIds: [FS.finisher], ...ctx, countHitstop, lean: true });
    const withSlow = run(w, true);
    const without = run(noSlowW, true);
    expect(withSlow.dps).toBeLessThan(without.dps);
    expect(withSlow.slowMoSec).toBeGreaterThan(0);
    expect(without.slowMoSec).toBe(0);
    expect(run(w, false).dps).toBe(run(noSlowW, false).dps);
  });
});
