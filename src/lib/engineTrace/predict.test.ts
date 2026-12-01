import { describe, expect, it } from 'vitest';
import type { MoveData } from '../../types/combat';
import { buildFeelTimeline, predictContacts } from '../feelTimeline';
import { attackerTickAt, classifyLink } from '../frameAdvantage';
import { resolveHitstop } from '../hitFeel';
import { buildFeelShowcaseProject, FS } from '../../data/presets/feelShowcase';
import { assembleTrace, predictExecution, predictTransition } from './predict';
import { predictScenarioTrace } from './scenario';
import type { TraceEvent, TraceScenario } from './schema';
import { cue, example1, example2, hitbox, mkMove, projectOf } from './testMoves';

const scenario = (steps: TraceScenario['steps'], mode: TraceScenario['victim']['mode'] = 'hit'): TraceScenario => ({
  format: 'combatforge.scenario.v1',
  name: 't',
  victim: { mode },
  contacts: 'forced',
  steps,
});
const of = <T extends TraceEvent['type']>(evs: TraceEvent[], type: T) => evs.filter((e) => e.type === type) as Extract<TraceEvent, { type: T }>[];
const single = (move: MoveData, contacts = predictContacts(move)) =>
  assembleTrace([{ actor: 'player', exec: 0, startTick: 0, victim: 'dummy', prediction: predictExecution(move, contacts) }]);
const ticksOf = (evs: TraceEvent[], type: TraceEvent['type']) => evs.filter((e) => e.type === type).map((e) => e.tick);

describe('§11.9 example 1 (single hit, hitstop 6 / 8, flinch 20 / 10)', () => {
  it('hit: contact 8, attacker stop ends 15 (held 6), victim stop ends 17 (held 8), move end 35, actionable 37', () => {
    const evs = single(example1());
    expect(of(evs, 'contact')).toMatchObject([{ tick: 8, frame: 8, hitboxId: 'h1', blocked: false }]);
    expect(of(evs, 'hitstop_end')).toMatchObject([
      { tick: 15, side: 'attacker', contactTick: 8, startTick: 8, heldTicks: 6, mode: 'freeze' },
      { tick: 17, side: 'victim', subject: 'dummy', contactTick: 8, heldTicks: 8 },
    ]);
    expect(of(evs, 'victim_actionable')).toMatchObject([{ tick: 37, contactTick: 8, reaction: 'flinch' }]);
    expect(of(evs, 'move_end')).toMatchObject([{ tick: 35, frame: 29, reason: 'finished' }]);
    expect(of(evs, 'cue').map((c) => [c.cueId, c.tick, c.trigger])).toEqual([
      ['sfx_swing', 6, 'frame'],
      ['sfx_impact', 8, 'on_hit'],
    ]);
  });

  it('block: no on_hit cue, on_block cue fires, actionable 8 + 8 + 10 + 1 = 27 (blockstun)', () => {
    const move = example1({ feedbackCues: [...example1().feedbackCues!, cue('sfx_block', 0, { trigger: 'on_block', delayFrames: 2 })] });
    const evs = single(move, predictContacts(move, { blocked: true }));
    expect(of(evs, 'contact')[0].blocked).toBe(true);
    expect(of(evs, 'victim_actionable')).toMatchObject([{ tick: 27, reaction: 'blockstun' }]);
    // delay 2 on the move clock: frame 10 shows on tick 8 + 6 + 2 = 16
    expect(of(evs, 'cue').map((c) => [c.cueId, c.tick])).toEqual([
      ['sfx_swing', 6],
      ['sfx_block', 16],
    ]);
  });

  it('whiff: no contact → on_whiff cue on last active frame + 1, no hitstop, no victim events, tick === frame', () => {
    const move = example1({ feedbackCues: [cue('whoosh', 0, { trigger: 'on_whiff', type: 'sfx_swing' }), cue('sfx_impact', 0, { trigger: 'on_hit' })] });
    const evs = single(move, []);
    expect(of(evs, 'cue').map((c) => [c.cueId, c.tick, c.trigger])).toEqual([['whoosh', 11, 'on_whiff']]);
    expect(ticksOf(evs, 'hitstop_end')).toEqual([]);
    expect(ticksOf(evs, 'victim_actionable')).toEqual([]);
    expect(of(evs, 'move_end')).toMatchObject([{ tick: 29, frame: 29 }]);
  });

  it('no authored reaction: actionable T + N_v + 1, reaction "none"; N = 0 writes no hitstop_end', () => {
    const legacy = mkMove({ hitstopFrames: 5 });
    expect(of(single(legacy), 'victim_actionable')).toMatchObject([{ tick: 8 + 5 + 1, reaction: 'none' }]);
    const none = mkMove({ hitstopFrames: 0 });
    const evs = single(none);
    expect(ticksOf(evs, 'hitstop_end')).toEqual([]);
    expect(of(evs, 'victim_actionable')).toMatchObject([{ tick: 9, reaction: 'none' }]);
  });

  it('contact on the last frame: move_end (T + N_a) comes one tick before the attacker hitstop_end (T + N_a + 1)', () => {
    const move = mkMove({ hitboxes: [hitbox('h1', 29, 29)], hitstop: { attackerFrames: 6, victimFrames: 6, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 } });
    const evs = single(move);
    expect(of(evs, 'move_end')[0].tick).toBe(35);
    expect(of(evs, 'hitstop_end').find((e) => e.side === 'attacker')!.tick).toBe(36);
  });
});

describe('multi-hit stops', () => {
  const hs = (p: Partial<NonNullable<MoveData['hitstop']>>) => ({ attackerFrames: 4, victimFrames: 4, mode: 'freeze' as const, slowScale: 0.5, shakeAmplitude: 0, attackerShakeAmplitude: 0, ...p });

  it('two hitboxes on the same frame: ONE attacker stop and ONE victim stop', () => {
    const move = mkMove({ hitboxes: [hitbox('h1', 8, 10), hitbox('h2', 8, 10)], hitstop: hs({}) });
    const evs = single(move);
    expect(of(evs, 'contact').map((c) => c.tick)).toEqual([8, 8]);
    expect(of(evs, 'hitstop_end').map((e) => [e.side, e.tick, e.contactTick, e.startTick, e.heldTicks])).toEqual([
      ['attacker', 13, 8, 8, 4],
      ['victim', 13, 8, 8, 4],
    ]);
  });

  it('slow stop, second contact inside it: one stop extended to the later contact, heldTicks = whole stop', () => {
    // s = 0.5: frame 9 shows 2 ticks after the contact on frame 8 (tick 10), while the stop (ticks 9..12) still runs
    const move = mkMove({ hitboxes: [hitbox('h1', 8, 8), hitbox('h2', 9, 10)], hitstop: hs({ mode: 'slow' }) });
    const evs = single(move);
    expect(of(evs, 'contact').map((c) => c.tick)).toEqual([8, 10]);
    const att = of(evs, 'hitstop_end').filter((e) => e.side === 'attacker');
    expect(att).toMatchObject([{ tick: 15, contactTick: 10, startTick: 8, heldTicks: 6, mode: 'slow' }]);
    // the timeline holds / slows the attacker exactly on ticks 9..14
    const tl = buildFeelTimeline(move, predictContacts(move), { effects: false });
    expect(tl.ticks.filter((t) => t.hitstop.active).map((t) => t.tick)).toEqual([9, 10, 11, 12, 13, 14]);
    expect(of(evs, 'hitstop_end').filter((e) => e.side === 'victim')).toMatchObject([{ tick: 15, contactTick: 10, startTick: 8, heldTicks: 6 }]);
  });

  it('freeze, contacts on frames 8 and 14: two separate stops, each N_a', () => {
    const move = mkMove({ hitboxes: [hitbox('h1', 8, 8), hitbox('h2', 14, 14)], hitstop: hs({ attackerFrames: 3, victimFrames: 2 }) });
    const evs = single(move);
    expect(of(evs, 'contact').map((c) => c.tick)).toEqual([8, 17]);
    expect(of(evs, 'hitstop_end').map((e) => [e.side, e.tick, e.heldTicks])).toEqual([
      ['victim', 11, 2],
      ['attacker', 12, 3],
      ['victim', 20, 2],
      ['attacker', 21, 3],
    ]);
  });

  it('victim stun interrupted by a later contact: only the last contact writes victim_actionable', () => {
    const move = mkMove({
      hitboxes: [hitbox('h1', 8, 8), hitbox('h2', 14, 14)],
      hitstop: hs({ attackerFrames: 3, victimFrames: 2 }),
      hitReaction: { type: 'flinch', hitstunFrames: 20, blockstunFrames: 10, knockbackMeters: 0, knockbackFrames: 1, knockbackEasing: 'linear', launchHeightMeters: 0, guardStaminaDamage: 0 },
    });
    const evs = single(move);
    const tl = buildFeelTimeline(move, predictContacts(move), { effects: false });
    expect(of(evs, 'victim_actionable')).toMatchObject([{ tick: tl.contacts[1].victimActionableTick, contactTick: 17 }]);
    expect(tl.contacts[1].victimActionableTick).toBe(17 + 2 + 20 + 1);
  });
});

describe('slow-mode hitstop and slow-mo cues', () => {
  it('slow hitstop: frame F + k shows on T + attackerTickAt(k); move end follows the same clock', () => {
    const move = example1({ hitstop: { attackerFrames: 6, victimFrames: 6, mode: 'slow', slowScale: 0.25, shakeAmplitude: 0, attackerShakeAmplitude: 0 } });
    const evs = single(move);
    const hs = resolveHitstop(move);
    expect(of(evs, 'move_end')[0].tick).toBe(8 + attackerTickAt(hs, 29 - 8));
    expect(of(evs, 'hitstop_end')[0]).toMatchObject({ side: 'attacker', tick: 15, heldTicks: 6, mode: 'slow' });
  });

  it('a slow_mo on_hit cue stretches the stops in real ticks (game-time stop, real-time trace)', () => {
    const plain = example1();
    const slow = example1({ feedbackCues: [cue('slow', 0, { type: 'slow_mo', trigger: 'on_hit', timeScale: 0.5, durationFrames: 30 })] });
    const a = single(plain);
    const b = single(slow);
    const tl = buildFeelTimeline(slow, predictContacts(slow), { effects: false });
    const att = of(b, 'hitstop_end').find((e) => e.side === 'attacker')!;
    expect(att.heldTicks).toBeGreaterThan(6);
    expect(att.tick).toBe(tl.ticks.find((t) => t.tick > 8 && !t.hitstop.active)!.tick);
    expect(of(b, 'victim_actionable')[0].tick).toBe(tl.contacts[0].victimActionableTick);
    expect(of(b, 'victim_actionable')[0].tick).toBeGreaterThan(of(a, 'victim_actionable')[0].tick);
    expect(of(b, 'move_end')[0].tick).toBe(tl.moveEndTick);
  });
});

describe('link transitions (§4.1 rules 1–7)', () => {
  it('§11.9 example 2: target starts on 20 (= 8 + 6 + 14 − 8), connects on 36 before the victim acts (37): no victim_actionable in between', () => {
    const { source, target } = example2(16);
    const r = predictScenarioTrace(projectOf([source, target]), scenario([{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }]));
    expect(r.ok).toBe(true);
    const evs = r.trace!.events;
    expect(of(evs, 'move_end')[0]).toMatchObject({ tick: 20, frame: 13, reason: 'cancelled', exec: 0 });
    expect(of(evs, 'move_start')[1]).toMatchObject({ tick: 20, exec: 1, from: { exec: 0, moveId: source.id, linkId: 'lk_1', frame: 14 } });
    expect(of(evs, 'contact').map((c) => c.tick)).toEqual([8, 36]);
    expect(of(evs, 'victim_actionable').map((e) => [e.exec, e.contactTick])).toEqual([[1, 36]]);
    // same tick: move_end before move_start (rule 2)
    const i = evs.findIndex((e) => e.type === 'move_end');
    expect(evs[i + 1].type).toBe('move_start');
  });

  it('target startup 17 (gap 1): victim_actionable IS written on 37, before the contact of that tick (rule 10)', () => {
    const { source, target } = example2(17);
    const r = predictScenarioTrace(projectOf([source, target]), scenario([{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }]));
    const evs = r.trace!.events;
    const act = of(evs, 'victim_actionable');
    expect(act[0]).toMatchObject({ tick: 37, exec: 0, contactTick: 8 });
    const at37 = evs.filter((e) => e.tick === 37).map((e) => e.type);
    expect(at37.indexOf('victim_actionable')).toBeLessThan(at37.indexOf('contact'));
  });

  it('agrees with classifyLink on every link of the Feel Showcase routes (target contact tick, true combo ⇔ no victim_actionable between)', () => {
    const project = buildFeelShowcaseProject();
    const moves = new Map(project.weapons.flatMap((w) => w.moves).map((m) => [m.id, m]));
    let checked = 0;
    for (const route of project.weapons.flatMap((w) => w.comboRoutes)) {
      const steps = route.moveIds.map((id, i) => {
        if (i === 0) return { moveId: id };
        const prev = moves.get(route.moveIds[i - 1])!;
        return { moveId: id, linkId: prev.nextCombos.find((l) => l.targetMoveId === id)!.id };
      });
      const r = predictScenarioTrace(project, scenario(steps));
      expect(r.ok, JSON.stringify(r.problems)).toBe(true);
      const evs = r.trace!.events;
      for (let i = 1; i < steps.length; i++) {
        const src = moves.get(steps[i - 1].moveId)!;
        const tgt = moves.get(steps[i].moveId)!;
        const link = src.nextCombos.find((l) => l.id === steps[i].linkId)!;
        const srcContacts = of(evs, 'contact').filter((c) => c.exec === i - 1);
        const tgtContacts = of(evs, 'contact').filter((c) => c.exec === i);
        if (!srcContacts.length || !tgtContacts.length) continue;
        const cl = classifyLink(src, link, tgt, { sourceContactFrame: srcContacts[srcContacts.length - 1].frame });
        const T = srcContacts[srcContacts.length - 1].tick;
        expect(of(evs, 'move_start')[i].tick - T).toBe(cl.targetStartTick);
        expect(tgtContacts[0].tick - T).toBe(cl.targetContactTick);
        const between = of(evs, 'victim_actionable').filter((e) => e.tick > T && e.tick <= tgtContacts[0].tick);
        if (cl.kind === 'true_combo') expect(between).toEqual([]);
        if (cl.kind === 'link_gap') expect(between.length).toBe(1);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(4);
  });

  it('an always-link whose window opens before the first contact transitions at the window start: the source never hits', () => {
    const link = { id: 'lk', targetMoveId: 'mv_t', input: 'light' as const };
    const source = mkMove({ id: 'mv_s', windows: [...mkMove().windows, { id: 'cw', type: 'attack_cancel', startFrame: 5, endFrame: 20 }], nextCombos: [link] });
    const tr = predictTransition(source, link, predictContacts(source));
    expect(tr).toMatchObject({ ok: true, transitionFrame: 5, hitState: 'none' });
    const onHit = predictTransition(source, { ...link, condition: 'on_hit' }, predictContacts(source));
    expect(onHit).toMatchObject({ ok: true, transitionFrame: 9, hitState: 'hit' });
    expect(predictTransition(source, { ...link, condition: 'on_hit' }, [])).toMatchObject({ ok: false });
  });

  it('source cues not fired by the hand-over are dropped (rule 3)', () => {
    const { source, target } = example2(16);
    source.feedbackCues = [cue('early', 12, { type: 'sfx_swing' }), cue('late', 14, { type: 'sfx_swing' }), cue('delayed_hit', 0, { trigger: 'on_hit', delayFrames: 6 }), cue('quick_hit', 0, { trigger: 'on_hit', delayFrames: 5 })];
    const r = predictScenarioTrace(projectOf([source, target]), scenario([{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }]));
    const ids = of(r.trace!.events, 'cue').filter((c) => c.exec === 0).map((c) => c.cueId);
    expect(ids).toEqual(['early', 'quick_hit']); // c = 14: frame 13 is the last shown; 'late' (14) and 8 + 6 = 14 never come
  });

  it('a slow_mo started by the source ends at the hand-over: the victim runs at scale 1 afterwards (rule 4)', () => {
    const { source, target } = example2(30);
    target.hitboxes = [];
    target.windows = target.windows.filter((w) => w.type !== 'active');
    source.feedbackCues = [cue('slow', 0, { type: 'slow_mo', trigger: 'on_hit', timeScale: 0.5, durationFrames: 40 })];
    const r = predictScenarioTrace(projectOf([source, target]), scenario([{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }]));
    const evs = r.trace!.events;
    const handover = of(evs, 'move_start')[1].tick;
    const untruncated = buildFeelTimeline(source, predictContacts(source), { effects: false }).contacts[0].victimActionableTick;
    const act = of(evs, 'victim_actionable')[0].tick;
    expect(act).toBeLessThan(untruncated);
    // after the hand-over the victim's remaining stun runs one tick per tick
    const tlUntil = buildFeelTimeline(source, predictContacts(source), { effects: false });
    expect(tlUntil.ticks[handover].timeScale).toBeLessThan(1);
    expect(act).toBeGreaterThan(handover);
  });

  it('victim stop restarted by the target contact: the source stop never writes hitstop_end (rule 6)', () => {
    const { source, target } = example2(2);
    source.hitstop = { attackerFrames: 2, victimFrames: 20, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 };
    const r = predictScenarioTrace(projectOf([source, target]), scenario([{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }]));
    const evs = r.trace!.events;
    const tc = of(evs, 'contact')[1].tick;
    expect(tc).toBeLessThan(8 + 20 + 1);
    const vic = of(evs, 'hitstop_end').filter((e) => e.side === 'victim');
    expect(vic).toMatchObject([{ exec: 1, contactTick: tc, startTick: tc, heldTicks: 4, tick: tc + 5 }]);
  });

  for (const [s, Na, G, cueFrame] of [
    [0.1, 20, 3, 1],
    [0.3, 10, 4, 2],
    [0.5, 6, 5, 1],
  ] as const) {
    it(`slow stop (slowScale ${s}) still running at the hand-over carries into the target = attackerTickAt (rule 9)`, () => {
      const link = { id: 'lk', targetMoveId: 'mv_t', input: 'light' as const };
      const source = mkMove({
        id: 'mv_s',
        hitboxes: [hitbox('h1', 8, 8)],
        windows: [...mkMove().windows, { id: 'cw', type: 'attack_cancel', startFrame: 9, endFrame: 20, condition: 'on_hit' }],
        hitstop: { attackerFrames: Na, victimFrames: 30, mode: 'slow', slowScale: s, shakeAmplitude: 0, attackerShakeAmplitude: 0 },
        nextCombos: [link],
      });
      const target = mkMove({ id: 'mv_t', hitboxes: [hitbox('t1', G, G + 1)], windows: [{ id: 'ac', type: 'active', startFrame: G, endFrame: G + 1 }], feedbackCues: [cue('tc', cueFrame, { type: 'sfx_swing' }), cue('late', 10, { type: 'sfx_swing' })] });
      const r = predictScenarioTrace(projectOf([source, target]), scenario([{ moveId: source.id }, { moveId: target.id, linkId: 'lk' }]), { frames: true });
      expect(r.ok).toBe(true);
      const evs = r.trace!.events;
      const hs = resolveHitstop(source);
      const T = 8;
      expect(of(evs, 'move_start')[1].tick).toBe(T + attackerTickAt(hs, 1));
      expect(of(evs, 'contact')[1].tick).toBe(T + attackerTickAt(hs, 1 + G));
      expect(of(evs, 'cue').find((c) => c.cueId === 'tc')!.tick).toBe(T + attackerTickAt(hs, 1 + cueFrame));
      expect(of(evs, 'cue').find((c) => c.cueId === 'late')!.tick).toBe(T + attackerTickAt(hs, 1 + 10));
      const cl = classifyLink(source, link, target);
      expect(of(evs, 'contact')[1].tick - T).toBe(cl.targetContactTick);
      // the source's attacker stop ends when it really ends, written with the source's exec and its whole length
      expect(of(evs, 'hitstop_end').find((e) => e.side === 'attacker' && e.exec === 0)).toMatchObject({ tick: T + Na + 1, heldTicks: Na, contactTick: T });
      // frame samples of the target follow the carried clock
      const frames = of(evs, 'frame').filter((f) => f.exec === 1);
      const firstAtG = frames.find((f) => f.frame >= G - 1e-9)!;
      expect(firstAtG.tick).toBe(T + attackerTickAt(hs, 1 + G));
      expect(r.problems.filter((p) => p.code === 'not_modelled')).toEqual([]);
    });
  }
});

describe('scenario-level', () => {
  it('victim absent: no contacts, on_whiff path, link conditions evaluated under "none"', () => {
    const { source, target } = example2(16);
    const r = predictScenarioTrace(projectOf([source, target]), scenario([{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }], 'absent'));
    expect(r.ok).toBe(true);
    expect(of(r.trace!.events, 'contact')).toEqual([]);
    expect(of(r.trace!.events, 'move_start')[1]).toMatchObject({ tick: 14, from: { frame: 14 } });
  });

  it('a link whose condition never holds is a scenario error, not a silent skip', () => {
    const { source, target } = example2(16);
    source.nextCombos = [{ ...source.nextCombos[0], condition: 'on_hit' }];
    const r = predictScenarioTrace(projectOf([source, target]), scenario([{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }], 'absent'));
    expect(r.ok).toBe(false);
    expect(r.problems.map((p) => p.code)).toContain('link_never_allowed');
  });

  it('Feel Showcase Whirl (two hits, slow hitstop) and every route predict without not-modelled warnings', () => {
    const project = buildFeelShowcaseProject();
    const whirl = project.weapons[0].moves.find((m) => m.id === FS.whirl)!;
    const p = predictExecution(whirl, predictContacts(whirl));
    expect(p.contacts.length).toBe(2);
    expect(p.warnings).toEqual([]);
  });
});
