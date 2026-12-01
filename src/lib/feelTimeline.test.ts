import { describe, expect, it } from 'vitest';
import type { FeedbackCue, HitReaction, HitstopSettings, MoveData } from '../types/combat';
import { evaluateCameraShake } from '../features/feel/cameraShake';
import { cuesAtFrame } from '../features/timeline/cuePlayback';
import { NEW_HIT_REACTION } from './feelDefaults';
import { buildFeelTimeline, computeRealTime, getWhiffFrame, predictContacts, realTimeOf, realTicksUntil, sampleFeelTimeline, tickAtMoveFrame } from './feelTimeline';
import { buildFeelShowcaseProject, FS } from '../data/presets/feelShowcase';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let cueN = 0;
const cue = (frame: number, p: Partial<FeedbackCue> = {}): FeedbackCue => ({ id: `c${cueN++}`, frame, type: 'sfx_impact', intensity: 1, ...p });

function mkMove(p: Partial<MoveData> = {}): MoveData {
  return {
    id: 'm',
    name: 'Move',
    totalFrames: 30,
    fps: 60,
    staminaCost: 10,
    poiseDamage: 10,
    baseDamage: 20,
    hitstopFrames: 0,
    knockback: [0, 0, 2],
    motionType: 'horizontal_slash',
    windows: [
      { id: 'su', type: 'startup', startFrame: 0, endFrame: 7 },
      { id: 'ac', type: 'active', startFrame: 8, endFrame: 10 },
      { id: 'rc', type: 'recovery', startFrame: 11, endFrame: 29 },
    ],
    hitboxes: [
      { id: 'h1', name: 'Blade', shape: 'sphere', startFrame: 8, endFrame: 10, position: [0, 1, 1.2], rotation: [0, 0, 0], scale: [0.3, 0.3, 0.3], damageMultiplier: 1, poiseMultiplier: 1 },
    ],
    nextCombos: [],
    ...p,
  };
}
const authored = (p: Partial<HitstopSettings>): HitstopSettings => ({ attackerFrames: 6, victimFrames: 6, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0, ...p });
const firedTicks = (tl: ReturnType<typeof buildFeelTimeline>, id: string) => tl.ticks.filter((t) => t.cuesFired.includes(id)).map((t) => t.tick);

describe('legacy move without hitstop: ticks are frames', () => {
  it('tick === frame, frame cues fire exactly like the v2 playback rule, duration = totalFrames', () => {
    const cues = [cue(0), cue(5), cue(5, { type: 'sfx_swing' }), cue(29), cue(40)];
    const move = mkMove({ feedbackCues: cues });
    const tl = buildFeelTimeline(move, predictContacts(move));
    expect(tl.durationTicks).toBe(30);
    expect(tl.moveEndTick).toBe(29);
    expect(tl.totalHitstopTicks).toBe(0);
    for (const tk of tl.ticks) {
      expect(tk.frame).toBe(tk.tick);
      expect(tk.timeScale).toBe(1);
      expect(tk.hitstop.active).toBe(false);
      expect(tk.cuesFired).toEqual(cuesAtFrame(move, tk.tick).map((c) => c.id));
    }
    expect(firedTicks(tl, cues[4].id)).toEqual([]); // out of range: never
  });
  it('camera shake equals the legacy frame-based evaluateCameraShake', () => {
    const move = mkMove({ hitstopFrames: 0, feedbackCues: [cue(3, { type: 'camera_shake', intensity: 0.8, durationFrames: 10 })] });
    const tl = buildFeelTimeline(move, predictContacts(move));
    for (const tk of tl.ticks) expect(tk.camera.shake).toEqual(evaluateCameraShake(move, tk.tick, { impactFrames: [8] }));
  });
  it('legacy reaction: no offset, victim idle right after the (zero) hitstop', () => {
    const tl = buildFeelTimeline(mkMove(), [{ frame: 8, hitboxId: 'h1' }]);
    expect(tl.reaction).toBeNull();
    expect(tl.contacts[0]).toMatchObject({ tick: 8, victimActionableTick: 9 });
    for (const tk of tl.ticks) {
      expect(tk.victim.offset).toEqual([0, 0, 0]);
      expect(tk.victim.reaction).toBeNull();
    }
  });
});

describe('attacker hitstop', () => {
  it('freeze: contact frame shown N+1 ticks (Duel rule), active on the N ticks after the contact', () => {
    const cues = [cue(0), cue(5), cue(9), cue(29)];
    const tl = buildFeelTimeline(mkMove({ hitstopFrames: 6, feedbackCues: cues }), [{ frame: 8, hitboxId: 'h1' }]);
    const frames = tl.ticks.map((t) => t.frame);
    expect(frames.slice(8, 15)).toEqual([8, 8, 8, 8, 8, 8, 8]);
    expect(frames[15]).toBe(9);
    expect(tl.ticks.filter((t) => t.hitstop.active).map((t) => t.tick)).toEqual([9, 10, 11, 12, 13, 14]);
    expect(tl.ticks[9].hitstop.progress).toBeCloseTo(1 / 6, 12);
    expect(tl.ticks[14].hitstop.progress).toBe(1);
    expect(tl.totalHitstopTicks).toBe(6);
    expect(tl.moveEndTick).toBe(35);
    expect(tl.durationTicks).toBe(36);
    expect(cues.map((c) => firedTicks(tl, c.id))).toEqual([[0], [5], [15], [35]]);
  });
  it('slow: advances slowScale frames per tick; frame cues still fire exactly once', () => {
    const cues = [cue(9), cue(10), cue(11)];
    const tl = buildFeelTimeline(mkMove({ hitstop: authored({ attackerFrames: 10, victimFrames: 10, mode: 'slow', slowScale: 0.2 }), feedbackCues: cues }), [
      { frame: 8, hitboxId: 'h1' },
    ]);
    for (let k = 0; k <= 10; k++) expect(tl.ticks[8 + k].frame).toBeCloseTo(8 + 0.2 * k, 9);
    expect(tl.ticks[19].frame).toBe(11);
    expect(tl.ticks[13].hitstop.mode).toBe('slow');
    expect(cues.map((c) => firedTicks(tl, c.id))).toEqual([[13], [18], [19]]);
  });
  it('hitstop: false (frame-data review) removes all hitstop', () => {
    const tl = buildFeelTimeline(mkMove({ hitstopFrames: 12 }), [{ frame: 8, hitboxId: 'h1' }], { hitstop: false });
    expect(tl.totalHitstopTicks).toBe(0);
    expect(tl.moveEndTick).toBe(29);
  });
  it('feel.hitstopScale scales the stop', () => {
    const tl = buildFeelTimeline(mkMove({ hitstopFrames: 8 }), [{ frame: 8, hitboxId: 'h1' }], { feel: { shakeScale: 1, flashScale: 1, hitstopScale: 0.5, rumbleScale: 1, slowMoScale: 1 } });
    expect(tl.totalHitstopTicks).toBe(4);
  });
});

describe('cue triggers', () => {
  it('on_hit vs on_whiff are exclusive; hitboxId filter; on_block only for guarded contacts', () => {
    const hit = cue(0, { trigger: 'on_hit' });
    const hitH2 = cue(0, { trigger: 'on_hit', hitboxId: 'h2' });
    const whiff = cue(0, { trigger: 'on_whiff' });
    const block = cue(0, { trigger: 'on_block' });
    const move = mkMove({ feedbackCues: [hit, hitH2, whiff, block] });
    const onHit = buildFeelTimeline(move, [{ frame: 8, hitboxId: 'h1' }]);
    expect(firedTicks(onHit, hit.id)).toEqual([8]);
    expect(firedTicks(onHit, hitH2.id)).toEqual([]);
    expect(firedTicks(onHit, whiff.id)).toEqual([]);
    expect(firedTicks(onHit, block.id)).toEqual([]);
    const onWhiff = buildFeelTimeline(move, []);
    expect(getWhiffFrame(move)).toBe(11);
    expect(firedTicks(onWhiff, whiff.id)).toEqual([11]);
    expect(firedTicks(onWhiff, hit.id)).toEqual([]);
    const onBlock = buildFeelTimeline(move, [{ frame: 8, hitboxId: 'h1', blocked: true }]);
    expect(firedTicks(onBlock, block.id)).toEqual([8]);
    expect(firedTicks(onBlock, hit.id)).toEqual([]);
    expect(firedTicks(onBlock, whiff.id)).toEqual([]);
  });
  it('delay is measured on the move clock: hitstop does not consume it', () => {
    const delayed = cue(0, { trigger: 'on_hit', delayFrames: 2 });
    const frameDelayed = cue(7, { delayFrames: 3 });
    const tl = buildFeelTimeline(mkMove({ hitstopFrames: 6, feedbackCues: [delayed, frameDelayed] }), [{ frame: 8, hitboxId: 'h1' }]);
    expect(firedTicks(tl, delayed.id)).toEqual([8 + 6 + 2]);
    expect(firedTicks(tl, frameDelayed.id)).toEqual([16]); // frame 10 is shown on tick 16
  });
  it('a delayed cue past the end still fires once (virtual clock keeps running)', () => {
    const late = cue(29, { delayFrames: 5 });
    const tl = buildFeelTimeline(mkMove({ feedbackCues: [late] }), []);
    expect(firedTicks(tl, late.id)).toEqual([34]);
    expect(tl.ticks[34].frame).toBe(29);
  });
  it('seeded property: every in-range frame cue fires exactly once, at the first tick showing its frame', () => {
    const r = rng(11);
    for (let run = 0; run < 60; run++) {
      const total = 20 + Math.floor(r() * 40);
      const cues = Array.from({ length: 8 }, () => cue(Math.floor(r() * total)));
      const slowMo = r() < 0.5 ? [cue(Math.floor(r() * total), { type: 'slow_mo', timeScale: 0.05 + r() * 0.9, durationFrames: 5 + Math.floor(r() * 30) })] : [];
      const move = mkMove({
        totalFrames: total,
        windows: [{ id: 'a', type: 'active', startFrame: 3, endFrame: 5 }],
        hitboxes: [],
        hitstop: authored({ attackerFrames: Math.floor(r() * 12), victimFrames: Math.floor(r() * 12), mode: r() < 0.5 ? 'slow' : 'freeze', slowScale: 0.02 + r() * 0.48 }),
        feedbackCues: [...cues, ...slowMo],
      });
      const contacts = [{ frame: 3 + Math.floor(r() * 3), hitboxId: '' }];
      const tl = buildFeelTimeline(move, contacts);
      for (const c of cues) {
        const ticks = firedTicks(tl, c.id);
        expect(ticks.length).toBe(1);
        const first = tl.ticks.find((t) => t.frame >= c.frame - 1e-9)!;
        expect(ticks[0]).toBe(first.tick);
      }
    }
  });
});

describe('victim', () => {
  const reaction = (p: Partial<HitReaction>): HitReaction => ({ ...NEW_HIT_REACTION, ...p });
  it('hitstop → hitstun → idle at T+Nv+S+1; knockback integral = knockbackMeters along +Z', () => {
    const move = mkMove({
      hitstop: authored({ attackerFrames: 4, victimFrames: 6, shakeAmplitude: 0.05 }),
      hitReaction: reaction({ type: 'flinch', hitstunFrames: 12, knockbackMeters: 0.5, knockbackFrames: 10, knockbackEasing: 'ease_out' }),
    });
    const tl = buildFeelTimeline(move, [{ frame: 8, hitboxId: 'h1' }]);
    const phases = tl.ticks.map((t) => t.victim.phase);
    expect(phases.slice(0, 8).every((p) => p === 'idle')).toBe(true);
    expect(phases.slice(8, 15).every((p) => p === 'hitstop')).toBe(true);
    expect(phases.slice(15, 27).every((p) => p === 'hitstun')).toBe(true);
    expect(phases[27]).toBe('idle');
    expect(tl.contacts[0].victimActionableTick).toBe(27);
    // shake: full at the contact, 0 when the victim hitstop ends
    expect(Math.hypot(...tl.ticks[8].victim.shake)).toBeGreaterThan(0);
    expect(tl.ticks[14].victim.shake).toEqual([0, 0, 0]);
    // knockback: monotonic, exactly knockbackMeters after knockbackFrames
    let prev = 0;
    for (const tk of tl.ticks) {
      expect(tk.victim.offset[2]).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = tk.victim.offset[2];
    }
    expect(tl.ticks[24].victim.offset[2]).toBeCloseTo(0.5, 12);
    expect(tl.ticks[23].victim.offset[2]).toBeLessThan(0.5);
    expect(sampleFeelTimeline(tl, 1e6).victim.offset).toEqual([0, 0, 0.5]);
  });
  it('blocked contact → blockstun with blockstunFrames, no launch', () => {
    const move = mkMove({ hitstop: authored({ victimFrames: 2 }), hitReaction: reaction({ type: 'launch', blockstunFrames: 5, launchHeightMeters: 2 }) });
    const tl = buildFeelTimeline(move, [{ frame: 8, hitboxId: 'h1', blocked: true }]);
    expect(tl.ticks.slice(11, 16).every((t) => t.victim.phase === 'blockstun')).toBe(true);
    expect(tl.contacts[0].victimActionableTick).toBe(8 + 2 + 5 + 1);
    expect(Math.max(...tl.ticks.map((t) => t.victim.offset[1]))).toBe(0);
  });
  it('launch arc reaches launchHeightMeters mid-air and lands at the end of the stun', () => {
    const move = mkMove({ hitstop: authored({ victimFrames: 0, attackerFrames: 0 }), hitReaction: reaction({ type: 'launch', hitstunFrames: 20, launchHeightMeters: 2, knockbackMeters: 0 }) });
    const tl = buildFeelTimeline(move, [{ frame: 8, hitboxId: 'h1' }]);
    expect(tl.ticks[8 + 10].victim.offset[1]).toBeCloseTo(2, 12);
    expect(tl.ticks[8 + 10].victim.phase).toBe('launch');
    expect(tl.ticks[8 + 20].victim.offset[1]).toBe(0);
    expect(tl.ticks[8 + 21].victim.phase).toBe('idle');
  });
  it('multi-hit: the second contact restarts the reaction, hitstop counted per contact', () => {
    const move = mkMove({
      hitboxes: [
        { ...mkMove().hitboxes[0], id: 'h1', startFrame: 5, endFrame: 6 },
        { ...mkMove().hitboxes[0], id: 'h2', startFrame: 12, endFrame: 13 },
      ],
      hitstop: authored({ attackerFrames: 3, victimFrames: 3 }),
      hitReaction: reaction({ hitstunFrames: 20, knockbackMeters: 0.4, knockbackFrames: 4, knockbackEasing: 'linear' }),
    });
    const tl = buildFeelTimeline(move, predictContacts(move));
    expect(tl.contacts.map((c) => c.tick)).toEqual([5, 15]);
    expect(tl.contacts[1].interruptedReaction).toBe(true);
    expect(tl.totalHitstopTicks).toBe(6);
    expect(tl.contacts.map((c) => c.victimActionableTick)).toEqual([39, 39]);
    expect(tl.ticks[15].victim.contactIndex).toBe(1);
    expect(sampleFeelTimeline(tl, 1e6).victim.offset[2]).toBeCloseTo(0.8, 12);
  });
});

describe('slow motion', () => {
  it('slow_mo scales every step for durationFrames REAL ticks; slowMoScale 0 disables', () => {
    const sm = cue(0, { type: 'slow_mo', timeScale: 0.5, durationFrames: 20 });
    const move = mkMove({ feedbackCues: [sm], hitboxes: [] });
    const tl = buildFeelTimeline(move, []);
    expect(tl.ticks[10].frame).toBe(5);
    expect(tl.ticks[20].frame).toBe(10);
    expect(tl.ticks[21].frame).toBe(11);
    expect(tl.ticks[1].timeScale).toBe(0.5);
    expect(tl.ticks[21].timeScale).toBe(1);
    const off = buildFeelTimeline(move, [], { feel: { shakeScale: 1, flashScale: 1, hitstopScale: 1, rumbleScale: 1, slowMoScale: 0 } });
    expect(off.ticks[10].frame).toBe(10);
    const half = buildFeelTimeline(move, [], { feel: { shakeScale: 1, flashScale: 1, hitstopScale: 1, rumbleScale: 1, slowMoScale: 0.5 } });
    expect(half.ticks[1].timeScale).toBe(0.75);
  });
  it('composes with hitstop: a 6-frame freeze lasts 12 ticks at time scale 0.5', () => {
    const sm = cue(0, { type: 'slow_mo', timeScale: 0.5, durationFrames: 60 });
    const move = mkMove({ hitstopFrames: 6, feedbackCues: [sm], hitboxes: [{ ...mkMove().hitboxes[0], startFrame: 4, endFrame: 4 }] });
    const tl = buildFeelTimeline(move, predictContacts(move));
    expect(tl.contacts[0].tick).toBe(8);
    expect(tl.totalHitstopTicks).toBe(12);
    expect(tl.ticks[20].frame).toBe(4);
    expect(tl.ticks[21].frame).toBe(4.5);
  });
});

describe('screen / camera effects', () => {
  it('flash, fov kick and rumble follow their cues, scaled by FeelOptions', () => {
    const move = mkMove({
      feedbackCues: [
        cue(0, { type: 'screen_flash', trigger: 'on_hit', intensity: 0.8, durationFrames: 4, color: '#ff0000' }),
        cue(0, { type: 'hit_flash', trigger: 'on_hit', intensity: 1, durationFrames: 5 }),
        cue(0, { type: 'fov_kick', trigger: 'on_hit', fovDeg: 10, durationFrames: 10 }),
        cue(0, { type: 'rumble', trigger: 'on_hit', intensity: 0.6, durationFrames: 3 }),
      ],
    });
    const tl = buildFeelTimeline(move, [{ frame: 8, hitboxId: 'h1' }]);
    expect(tl.ticks[8].camera.screenFlash).toEqual({ opacity: 0.8, color: '#ff0000' });
    expect(tl.ticks[10].camera.screenFlash.opacity).toBeCloseTo(0.4, 12);
    expect(tl.ticks[12].camera.screenFlash.opacity).toBe(0);
    expect(tl.ticks[8].victim.flash).toBe(1);
    expect(tl.ticks[8].camera.fovKickDeg).toBe(10);
    expect(tl.ticks[13].camera.fovKickDeg).toBeCloseTo(2.5, 12);
    expect(tl.ticks.slice(8, 11).map((t) => t.camera.rumble)).toEqual([0.6, 0.6, 0.6]);
    expect(tl.ticks[11].camera.rumble).toBe(0);
    const comfort = buildFeelTimeline(move, [{ frame: 8, hitboxId: 'h1' }], { feel: { shakeScale: 0, flashScale: 0.5, hitstopScale: 1, rumbleScale: 0, slowMoScale: 1 } });
    expect(comfort.ticks[8].camera.screenFlash.opacity).toBeCloseTo(0.4, 12);
    expect(comfort.ticks[8].camera.fovKickDeg).toBe(0);
    expect(comfort.ticks[8].camera.rumble).toBe(0);
    expect(comfort.ticks.every((t) => t.camera.shake.trauma === 0)).toBe(true);
  });
});

describe('helpers & determinism', () => {
  it('predictContacts: one per hitbox at its first frame, else first active frame', () => {
    expect(predictContacts(mkMove())).toEqual([{ frame: 8, hitboxId: 'h1' }]);
    expect(predictContacts(mkMove({ hitboxes: [] }))).toEqual([{ frame: 8, hitboxId: '' }]);
    expect(predictContacts(mkMove({ hitboxes: [], windows: [] }))).toEqual([]);
    expect(predictContacts(mkMove(), { blocked: true })).toEqual([{ frame: 8, hitboxId: 'h1', blocked: true }]);
  });
  it('same input → identical timeline; tickAtMoveFrame finds the playback start tick', () => {
    const move = mkMove({ hitstop: authored({ shakeAmplitude: 0.05, attackerShakeAmplitude: 0.01 }), hitReaction: NEW_HIT_REACTION, feedbackCues: [cue(3, { type: 'camera_shake' })] });
    const a = buildFeelTimeline(move, predictContacts(move));
    const b = buildFeelTimeline(structuredClone(move), predictContacts(move));
    expect(a).toEqual(b);
    expect(tickAtMoveFrame(a, 9)).toBe(15);
    expect(sampleFeelTimeline(a, -5).tick).toBe(0);
  });
});

describe('ARCHITECTURE §11.9 worked example 1', () => {
  it('single hit, authored hitstop 6/8 freeze + flinch 20f, 0.35 m knockback', () => {
    const swing = cue(6, { type: 'sfx_swing' });
    const impact = cue(0, { type: 'sfx_impact', trigger: 'on_hit' });
    const move = mkMove({
      hitstop: authored({ attackerFrames: 6, victimFrames: 8, shakeAmplitude: 0.04 }),
      hitReaction: { ...NEW_HIT_REACTION, type: 'flinch', hitstunFrames: 20, blockstunFrames: 10, knockbackMeters: 0.35, knockbackFrames: 12, knockbackEasing: 'ease_out' },
      feedbackCues: [swing, impact],
    });
    const tl = buildFeelTimeline(move, predictContacts(move));
    expect(firedTicks(tl, swing.id)).toEqual([6]);
    expect(firedTicks(tl, impact.id)).toEqual([8]);
    expect(tl.ticks.filter((t) => t.hitstop.active).map((t) => t.tick)).toEqual([9, 10, 11, 12, 13, 14]);
    expect(tl.ticks[15].frame).toBe(9);
    expect(tl.ticks.filter((t) => t.victim.phase === 'hitstop').map((t) => t.tick)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(tl.ticks.filter((t) => t.victim.phase === 'hitstun').length).toBe(20);
    expect(tl.contacts[0].victimActionableTick).toBe(37);
    expect(tl.ticks[28].victim.offset[2]).toBeCloseTo(0.35, 12);
    expect(tl.moveEndTick).toBe(35);
    expect(tl.totalHitstopTicks).toBe(6);
    expect(tl.durationTicks).toBe(38);
  });
});

describe('real time (computeRealTime: the one figure for the Studio readout, route real time and Balance Sim real DPS)', () => {
  const fin = () => buildFeelShowcaseProject().weapons[0].moves.find((m) => m.id === FS.finisher)!;
  it('showcase Finisher: 70f + 8f stop + 12f slow = 90 ticks = 1.50 s', () => {
    const m = fin();
    expect(computeRealTime(m, predictContacts(m))).toEqual({ frames: 70, realTicks: 90, hitstopTicks: 8, slowMoTicks: 12, seconds: 1.5 });
    expect(computeRealTime(m, predictContacts(m), { slowMo: false })).toMatchObject({ realTicks: 78, hitstopTicks: 8, slowMoTicks: 0 });
    expect(computeRealTime(m, predictContacts(m), { hitstop: false, slowMo: false })).toMatchObject({ realTicks: 70, hitstopTicks: 0, slowMoTicks: 0 });
  });
  it('equals the full timeline (move end, and a link hand-over via tickAtMoveFrame)', () => {
    const m = fin();
    const tl = buildFeelTimeline(m, predictContacts(m));
    expect(computeRealTime(m, predictContacts(m)).realTicks).toBe(tl.moveEndTick + 1);
    for (const f of [5, 16, 17, 30, 45, 69]) {
      expect(computeRealTime(m, predictContacts(m), { untilFrame: f }).realTicks).toBe(tickAtMoveFrame(tl, f));
      expect(realTicksUntil(tl, f)).toBe(tickAtMoveFrame(tl, f));
    }
    const rt = realTimeOf(tl, buildFeelTimeline(m, predictContacts(m), { slowMo: false }), 30);
    expect(rt.frames + rt.hitstopTicks + rt.slowMoTicks).toBe(rt.realTicks);
  });
  it('effects: false keeps every timing field', () => {
    const m = fin();
    const a = buildFeelTimeline(m, predictContacts(m));
    const b = buildFeelTimeline(m, predictContacts(m), { effects: false });
    expect(b.ticks.map((t) => [t.frame, t.timeScale, t.hitstop.active, t.victim.phase])).toEqual(a.ticks.map((t) => [t.frame, t.timeScale, t.hitstop.active, t.victim.phase]));
    expect({ ...b, ticks: 0 }).toEqual({ ...a, ticks: 0 });
  });
});
