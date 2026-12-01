import { beforeEach, describe, expect, it } from 'vitest';
import { createFeedbackCue, createHitbox, createMove, createWindow } from '../../lib/factories';
import { buildFeelTimeline, predictContacts } from '../../lib/feelTimeline';
import type { MoveData } from '../../types/combat';
import {
  __clearTimelineCache,
  advanceTickClock,
  contactsKey,
  cuesFiredBetween,
  cuesForTickStep,
  describeRealTime,
  getStudioFeelTimeline,
  playLengthTicks,
  presentedTick,
  remapTickPosition,
} from './playbackEngine';

function mkMove(patch: Partial<MoveData> = {}): MoveData {
  const m = createMove({ totalFrames: 30, hitstopFrames: 6 });
  return {
    ...m,
    windows: [createWindow('active', 8, 10)],
    hitboxes: [createHitbox({ startFrame: 8, endFrame: 10 })],
    ...patch,
  };
}

describe('advanceTickClock', () => {
  it('advances speed · dt · 60 ticks, wraps when looping, ends otherwise', () => {
    expect(advanceTickClock(0, 0.1, 1, 30, true)).toEqual({ pos: 6, wrapped: false, ended: false });
    expect(advanceTickClock(0, 0.1, 0.25, 30, true).pos).toBeCloseTo(1.5);
    const w = advanceTickClock(28, 0.1, 1, 30, true);
    expect(w.wrapped).toBe(true);
    expect(w.pos).toBeCloseTo(4);
    expect(advanceTickClock(28, 0.1, 1, 30, false)).toEqual({ pos: 29, wrapped: false, ended: true });
  });
});

describe('presentedTick (preview fps + frame drops)', () => {
  it('60 fps without drops shows every tick', () => {
    for (let t = 0; t < 20; t++) expect(presentedTick(t, 60, 0, 40)).toBe(t);
  });
  it('30 / 20 fps show only the shared tick schedule', () => {
    expect([0, 1, 2, 3, 4, 5].map((t) => presentedTick(t, 30, 0, 40))).toEqual([0, 0, 2, 2, 4, 4]);
    expect([0, 1, 2, 3, 4, 5, 6].map((t) => presentedTick(t, 20, 0, 40))).toEqual([0, 0, 0, 3, 3, 3, 6]);
  });
  it('dropped ticks are skipped and the next shown tick catches up (deterministic)', () => {
    const shown = Array.from({ length: 200 }, (_, t) => presentedTick(t, 60, 30, 200));
    const skipped = shown.filter((s, t) => s !== t).length;
    expect(skipped).toBeGreaterThan(20);
    expect(skipped).toBeLessThan(110);
    // monotonic and never ahead of real time
    shown.forEach((s, t) => {
      expect(s).toBeLessThanOrEqual(t);
      if (t > 0) expect(s).toBeGreaterThanOrEqual(shown[t - 1]);
    });
    expect(Array.from({ length: 200 }, (_, t) => presentedTick(t, 60, 30, 200))).toEqual(shown);
  });
});

describe('timeline cues per step', () => {
  it('fires (prev, next] and tail-then-head on wrap', () => {
    const cueA = createFeedbackCue({ frame: 2, type: 'sfx_swing' });
    const cueB = createFeedbackCue({ frame: 29, type: 'camera_shake' });
    const m = mkMove({ hitstopFrames: 0, feedbackCues: [cueA, cueB] });
    const tl = buildFeelTimeline(m, []);
    const L = playLengthTicks(tl);
    expect(L).toBe(30);
    expect(cuesFiredBetween(tl, -1, 2)).toEqual([cueA.id]);
    expect(cuesForTickStep(tl, 2, 2, false, L)).toEqual([]);
    expect(cuesForTickStep(tl, 27, 3, true, L)).toEqual([cueB.id, cueA.id]);
  });

  it('play length extends to a delayed cue past the move end (fires once per loop)', () => {
    const late = createFeedbackCue({ frame: 0, type: 'sfx_impact', trigger: 'on_hit', delayFrames: 40 });
    const m = mkMove({ feedbackCues: [late] });
    const tl = buildFeelTimeline(m, predictContacts(m));
    expect(tl.moveEndTick).toBe(29 + 6);
    const firing = tl.cueFirings.find((f) => f.cueId === late.id)!;
    expect(firing.tick).toBeGreaterThan(tl.moveEndTick);
    expect(playLengthTicks(tl)).toBe(firing.tick + 1);
    const L = playLengthTicks(tl);
    expect(cuesFiredBetween(tl, -1, L - 1).filter((id) => id === late.id)).toHaveLength(1);
  });
});

describe('getStudioFeelTimeline', () => {
  beforeEach(() => __clearTimelineCache());

  it('caches per move / contacts / feel / switch and honours hitstop playback off', () => {
    const m = mkMove();
    const cs = predictContacts(m);
    const a = getStudioFeelTimeline(m, cs, { hitstopPlayback: true });
    expect(getStudioFeelTimeline(m, [...cs], { hitstopPlayback: true })).toBe(a);
    expect(a.totalHitstopTicks).toBe(6);
    const off = getStudioFeelTimeline(m, cs, { hitstopPlayback: false });
    expect(off).not.toBe(a);
    expect(off.totalHitstopTicks).toBe(0);
    expect(off.moveEndTick).toBe(29); // pure frame playback: tick === frame
    expect(getStudioFeelTimeline(m, [], { hitstopPlayback: true })).not.toBe(a);
    expect(contactsKey(cs)).not.toBe(contactsKey([]));
    const scaled = getStudioFeelTimeline(m, cs, { hitstopPlayback: true, feel: { shakeScale: 1, flashScale: 1, hitstopScale: 2, rumbleScale: 1, slowMoScale: 1 } });
    expect(scaled.totalHitstopTicks).toBe(12);
  });
});

describe('remapTickPosition (rebuild without a visible jump)', () => {
  it('keeps the shown frame and the ticks already held in a hitstop', () => {
    const m = mkMove({ hitstopFrames: 6 });
    const tl = buildFeelTimeline(m, predictContacts(m));
    // tick 11 = 3 ticks into the hold on frame 8
    expect(tl.ticks[11].frame).toBe(8);
    const longer = buildFeelTimeline({ ...m, hitstopFrames: 10 }, predictContacts(m));
    const p = remapTickPosition(tl, longer, 11.5);
    expect(longer.ticks[Math.floor(p)].frame).toBe(8);
    expect(p).toBeCloseTo(11.5);
    // a shorter hold clamps to the last held tick, never jumps backwards in frames
    const shorter = buildFeelTimeline({ ...m, hitstopFrames: 1 }, predictContacts(m));
    const q = remapTickPosition(tl, shorter, 11);
    expect(shorter.ticks[Math.floor(q)].frame).toBe(8);
    // before any hitstop: identical tick
    expect(remapTickPosition(tl, longer, 5.25)).toBeCloseTo(5.25);
  });
});

describe('describeRealTime', () => {
  it('formats frames + stop (+ slow) = seconds', () => {
    const m = createMove({ totalFrames: 62, hitstopFrames: 9 });
    const mv = { ...m, windows: [createWindow('active', 20, 25)], hitboxes: [createHitbox({ startFrame: 20, endFrame: 25 })] };
    const tl = buildFeelTimeline(mv, predictContacts(mv));
    expect(describeRealTime(tl).text).toBe('62f + 9f stop = 1.18s');
    const none = buildFeelTimeline(mv, []);
    expect(describeRealTime(none).text).toBe('62f = 1.03s');
    const slowMo = { ...mv, feedbackCues: [createFeedbackCue({ frame: 30, type: 'slow_mo', timeScale: 0.5, durationFrames: 20 })] };
    const withSlow = buildFeelTimeline(slowMo, predictContacts(mv));
    const noSlow = buildFeelTimeline(slowMo, predictContacts(mv), { slowMo: false });
    const r = describeRealTime(withSlow, noSlow);
    expect(r.stopTicks).toBe(9);
    expect(r.slowTicks).toBeGreaterThan(5);
    expect(r.text).toMatch(/^62f \+ 9f stop \+ \d+f slow = \d\.\d\ds$/);
  });
});
