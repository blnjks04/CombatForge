import { describe, expect, it } from 'vitest';
import type { ComboLink, FrameWindow, FrameWindowType, MoveData } from '../types/combat';
import { getLinkStartFrame, getWindowsOfType, isFrameInRange } from './combatMath';
import { DEFAULT_FEEL_OPTIONS, LEGACY_INPUT_BUFFER_FRAMES, NEW_HIT_REACTION } from './feelDefaults';
import {
  canTakeLinkAt,
  conditionAllows,
  getCancelWindowsAt,
  getCueDelay,
  getCueTrigger,
  getLinkWindow,
  isCancelWindowType,
  isLinkBlocked,
  mergeHitState,
  resolveFeelOptions,
  resolveHitReaction,
  resolveHitstop,
  resolveInputBuffer,
} from './hitFeel';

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
    windows: [],
    hitboxes: [],
    nextCombos: [],
    ...p,
  };
}
const win = (id: string, type: FrameWindowType, s: number, e: number, extra: Partial<FrameWindow> = {}): FrameWindow => ({ id, type, startFrame: s, endFrame: e, ...extra });

describe('resolveHitstop', () => {
  it('legacy (no move.hitstop) = hitstopFrames for both, freeze, no shake — same rounding as the Duel', () => {
    for (const [hs, want] of [
      [0, 0],
      [4, 4],
      [4.6, 5],
      [2.5, 3],
      [-3, 0],
      [NaN, 0],
    ] as const) {
      const r = resolveHitstop(mkMove({ hitstopFrames: hs }));
      expect(r).toEqual({ attackerFrames: want, victimFrames: want, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0, authored: false });
      if (Number.isFinite(hs)) expect(r.attackerFrames).toBe(Math.max(0, Math.round(hs)));
    }
  });
  it('legacy with default feel options is identical to no feel options', () => {
    expect(resolveHitstop(mkMove({ hitstopFrames: 7 }), DEFAULT_FEEL_OPTIONS)).toEqual(resolveHitstop(mkMove({ hitstopFrames: 7 })));
  });
  it('hitstopScale multiplies before rounding; shakeScale multiplies amplitudes', () => {
    expect(resolveHitstop(mkMove({ hitstopFrames: 7 }), { hitstopScale: 0.5, shakeScale: 1 }).attackerFrames).toBe(4);
    expect(resolveHitstop(mkMove({ hitstopFrames: 7 }), { hitstopScale: 0, shakeScale: 1 }).victimFrames).toBe(0);
    const m = mkMove({ hitstop: { attackerFrames: 6, victimFrames: 9, mode: 'slow', slowScale: 0.9, shakeAmplitude: 0.04, attackerShakeAmplitude: 0.01 } });
    const r = resolveHitstop(m, { hitstopScale: 2, shakeScale: 0.5 });
    expect(r).toMatchObject({ attackerFrames: 12, victimFrames: 18, mode: 'slow', slowScale: 0.5, authored: true });
    expect(r.shakeAmplitude).toBeCloseTo(0.02, 12);
    expect(r.attackerShakeAmplitude).toBeCloseTo(0.005, 12);
  });
});

describe('resolvers: reaction, feel options, buffer, cues', () => {
  it('absent hitReaction → null (legacy); authored → sanitized copy', () => {
    expect(resolveHitReaction(mkMove())).toBeNull();
    expect(resolveHitReaction(mkMove({ hitReaction: NEW_HIT_REACTION }))).toEqual(NEW_HIT_REACTION);
    const r = resolveHitReaction(mkMove({ hitReaction: { ...NEW_HIT_REACTION, hitstunFrames: 999, knockbackFrames: 0, knockbackMeters: -1 } }));
    expect(r).toMatchObject({ hitstunFrames: 180, knockbackFrames: 1, knockbackMeters: 0 });
  });
  it('feel options: absent → all 1 (fresh copy), values clamped 0..2, NaN → 1', () => {
    const a = resolveFeelOptions({});
    expect(a).toEqual(DEFAULT_FEEL_OPTIONS);
    expect(a).not.toBe(DEFAULT_FEEL_OPTIONS);
    expect(resolveFeelOptions(null)).toEqual(DEFAULT_FEEL_OPTIONS);
    expect(resolveFeelOptions({ feelOptions: { shakeScale: 5, flashScale: -1, hitstopScale: NaN, rumbleScale: 0.5, slowMoScale: 0 } })).toEqual({
      shakeScale: 2,
      flashScale: 0,
      hitstopScale: 1,
      rumbleScale: 0.5,
      slowMoScale: 0,
    });
  });
  it('input buffer: absent → 10 (legacy), else rounded + clamped 0..30', () => {
    expect(resolveInputBuffer(mkMove())).toBe(LEGACY_INPUT_BUFFER_FRAMES);
    expect(resolveInputBuffer(mkMove({ inputBufferFrames: 4.4 }))).toBe(4);
    expect(resolveInputBuffer(mkMove({ inputBufferFrames: 99 }))).toBe(30);
    expect(resolveInputBuffer(mkMove({ inputBufferFrames: 0 }))).toBe(0);
  });
  it('cue trigger / delay defaults', () => {
    expect(getCueTrigger({})).toBe('frame');
    expect(getCueTrigger({ trigger: 'on_whiff' })).toBe('on_whiff');
    expect(getCueDelay({})).toBe(0);
    expect(getCueDelay({ delayFrames: 99 })).toBe(60);
  });
});

describe('conditions & cancel windows', () => {
  it('conditionAllows truth table', () => {
    const states = ['none', 'hit', 'blocked'] as const;
    const table = {
      always: [true, true, true],
      on_hit: [false, true, false],
      on_block: [false, false, true],
      on_whiff: [true, false, false],
    } as const;
    for (const [cond, row] of Object.entries(table)) states.forEach((s, i) => expect(conditionAllows(cond as keyof typeof table, s)).toBe(row[i]));
    states.forEach((s) => expect(conditionAllows(undefined, s)).toBe(true));
    expect(mergeHitState('blocked', 'hit')).toBe('hit');
    expect(mergeHitState('none', 'blocked')).toBe('blocked');
  });
  it('isCancelWindowType + getCancelWindowsAt respect conditions', () => {
    expect(['dodge_cancel', 'attack_cancel', 'move_cancel', 'jump_cancel'].every((t) => isCancelWindowType(t as FrameWindowType))).toBe(true);
    expect(isCancelWindowType('active')).toBe(false);
    const m = mkMove({ windows: [win('a', 'attack_cancel', 10, 20, { condition: 'on_hit' }), win('d', 'dodge_cancel', 12, 25), win('x', 'active', 5, 15)] });
    expect(getCancelWindowsAt(m, 15, 'none').map((w) => w.id)).toEqual(['d']);
    expect(getCancelWindowsAt(m, 15, 'hit').map((w) => w.id)).toEqual(['a', 'd']);
    expect(getCancelWindowsAt(m, 15, 'hit', ['attack_cancel']).map((w) => w.id)).toEqual(['a']);
  });
});

/** Copy of the Duel's (pre-v3) canChainAt, the legacy reference. */
function canChainAtRef(move: MoveData, link: ComboLink, frame: number): boolean {
  const total = Math.max(1, Math.round(move.totalFrames));
  const start = getLinkStartFrame(move, link);
  if (start >= total || frame < start) return false;
  const type = link.input === 'dodge' ? 'dodge_cancel' : 'attack_cancel';
  const w = getWindowsOfType(move, type).find((x) => isFrameInRange(start, x));
  return w ? frame <= w.endFrame : true;
}

describe('getLinkWindow / canTakeLinkAt', () => {
  it('without conditions: start = getLinkStartFrame and usability = the Duel rule (seeded property)', () => {
    const r = rng(7);
    for (let run = 0; run < 300; run++) {
      const total = 10 + Math.floor(r() * 50);
      const windows: FrameWindow[] = [];
      const n = Math.floor(r() * 4);
      for (let i = 0; i < n; i++) {
        const s = Math.floor(r() * total);
        windows.push(win(`w${i}`, r() < 0.5 ? 'attack_cancel' : 'dodge_cancel', s, Math.min(total - 1, s + Math.floor(r() * 10))));
      }
      const m = mkMove({ totalFrames: total, windows });
      const link: ComboLink = {
        id: 'l',
        targetMoveId: 't',
        input: (['light', 'heavy', 'dodge', 'jump'] as const)[Math.floor(r() * 4)],
        ...(r() < 0.4 ? { cancelFrame: Math.floor(r() * (total + 4)) - 2 } : {}),
      };
      for (const hs of ['none', 'hit', 'blocked'] as const) {
        const lw = getLinkWindow(m, link, hs);
        expect(isLinkBlocked(lw)).toBe(false);
        if (!isLinkBlocked(lw)) expect(lw.startFrame).toBe(getLinkStartFrame(m, link));
        for (let f = 0; f < total; f++) expect(canTakeLinkAt(m, link, f, hs)).toBe(canChainAtRef(m, link, f));
      }
    }
  });
  it('end-of-move link is usable exactly at frame = totalFrames', () => {
    const m = mkMove({ totalFrames: 20 });
    const link: ComboLink = { id: 'l', targetMoveId: 't', input: 'light' };
    expect(getLinkWindow(m, link, 'none')).toMatchObject({ startFrame: 20, endFrame: 20, atMoveEnd: true });
    expect(canTakeLinkAt(m, link, 19, 'none')).toBe(false);
    expect(canTakeLinkAt(m, link, 20, 'none')).toBe(true);
  });
  it('window and link conditions combine (AND); the first ALLOWED window governs', () => {
    const m = mkMove({ windows: [win('h', 'attack_cancel', 10, 14, { condition: 'on_hit' }), win('a', 'attack_cancel', 18, 24)] });
    const link: ComboLink = { id: 'l', targetMoveId: 't', input: 'light' };
    expect(getLinkWindow(m, link, 'hit')).toMatchObject({ startFrame: 10, endFrame: 14 });
    expect(getLinkWindow(m, link, 'none')).toMatchObject({ startFrame: 18, endFrame: 24 });
    expect(getLinkWindow(m, { ...link, condition: 'on_block' }, 'hit')).toEqual({ blocked: 'link_condition' });
    const only = mkMove({ windows: [win('h', 'attack_cancel', 10, 14, { condition: 'on_hit' })] });
    expect(getLinkWindow(only, link, 'none')).toEqual({ blocked: 'window_condition' });
    expect(canTakeLinkAt(only, link, 12, 'hit')).toBe(true);
    expect(getLinkWindow(only, { ...link, cancelFrame: 12 }, 'blocked')).toEqual({ blocked: 'window_condition' });
  });
});
