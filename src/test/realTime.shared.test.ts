/**
 * The Studio real-time readout (timeline `describeRealTime`) and the inspector "Real time" badge
 * (`computeFeelSummary`) go through the shared `realTimeOf` / `computeRealTime` of lib/feelTimeline
 * (the same figure as the combo route real time and the Balance Sim real DPS). This pins that the
 * switch changed no number: each case is compared with the formulas they used before (inlined here).
 */
import { describe, expect, it } from 'vitest';
import type { FeedbackCue, FeelOptions, MoveData } from '../types/combat';
import { createFeedbackCue, createHitbox, createHitReaction, createHitstopSettings, createMove, createWindow } from '../lib/factories';
import { buildFeelTimeline, computeRealTime, predictContacts, type ContactEvent, type FeelTimeline } from '../lib/feelTimeline';
import { describeRealTime } from '../features/timeline/playbackEngine';
import { computeFeelSummary } from '../features/inspector/inspectorLogic';
import { PROJECT_PRESETS } from '../data/presets/defaultPresets';

/** describeRealTime before the switch. */
function legacyDescribe(tl: Pick<FeelTimeline, 'moveFrames' | 'moveEndTick'>, noSlow?: Pick<FeelTimeline, 'moveEndTick'>) {
  const frames = tl.moveFrames;
  const realTicks = tl.moveEndTick + 1;
  const withoutSlow = noSlow ? noSlow.moveEndTick + 1 : realTicks;
  const stopTicks = Math.max(0, withoutSlow - frames);
  const slowTicks = Math.max(0, realTicks - withoutSlow);
  const seconds = realTicks / 60;
  let text = `${frames}f`;
  if (stopTicks > 0) text += ` + ${stopTicks}f stop`;
  if (slowTicks > 0) text += ` + ${slowTicks}f slow`;
  text += ` = ${seconds.toFixed(2)}s`;
  return { frames, stopTicks, slowTicks, realTicks, seconds, text };
}

function moveWith(i: number): MoveData {
  const total = 24 + (i % 5) * 13;
  const a0 = 5 + (i % 7);
  const a1 = Math.min(total - 2, a0 + 2 + (i % 3));
  const multi = i % 4 === 0;
  const hitboxes = [createHitbox({ id: `h${i}a`, startFrame: a0, endFrame: a1 })];
  if (multi) hitboxes.push(createHitbox({ id: `h${i}b`, startFrame: a1 + 1, endFrame: Math.min(total - 1, a1 + 3) }));
  const cues: FeedbackCue[] = [];
  if (i % 3 === 1) cues.push(createFeedbackCue({ frame: a0, type: 'slow_mo', timeScale: 0.3 + (i % 4) * 0.1, durationFrames: 10 + i }));
  if (i % 5 === 2) cues.push(createFeedbackCue({ frame: 0, type: 'slow_mo', trigger: 'on_hit', delayFrames: i % 3, timeScale: 0.5, durationFrames: 18 }));
  if (i % 2 === 0) cues.push(createFeedbackCue({ frame: a0, type: 'sfx_impact', trigger: 'on_hit' }));
  const base = createMove({ id: `m${i}`, totalFrames: total, hitstopFrames: i % 9 });
  const move: MoveData = {
    ...base,
    windows: [createWindow('startup', 0, a0 - 1), createWindow('active', a0, a1), createWindow('recovery', a1 + 1, total - 1)],
    hitboxes,
    feedbackCues: cues,
  };
  if (i % 3 !== 0) {
    move.hitstop = createHitstopSettings(move, {
      attackerFrames: (i * 3) % 14,
      victimFrames: (i * 5) % 16,
      mode: i % 2 ? 'slow' : 'freeze',
      slowScale: 0.1 + (i % 4) * 0.1,
    });
  }
  if (i % 4 === 1) move.hitReaction = createHitReaction({ type: 'stagger', hitstunFrames: 10 + i });
  return move;
}

const FEELS: (FeelOptions | null)[] = [
  null,
  { hitstopScale: 1.5, shakeScale: 1, flashScale: 1, slowMoScale: 0.5, rumbleScale: 1, fovScale: 1 } as FeelOptions,
  { hitstopScale: 0.5, shakeScale: 0, flashScale: 0, slowMoScale: 2, rumbleScale: 0, fovScale: 0 } as FeelOptions,
];

const CONTACT_SETS = (m: MoveData): ContactEvent[][] => [predictContacts(m), [], predictContacts(m, { blocked: true })];

/** Every preset move plus 60 generated ones (freeze / slow hitstop, slow-mo cues, multi-hit, reactions). */
const MOVES: MoveData[] = [
  ...PROJECT_PRESETS.flatMap((p) => p.build().weapons.flatMap((w) => w.moves)),
  ...Array.from({ length: 60 }, (_, i) => moveWith(i)),
];

describe('real time: shared realTimeOf == the former local formulas', () => {
  it('timeline describeRealTime (Studio readout) is unchanged for every case', () => {
    let cases = 0;
    let withSlow = 0;
    for (const m of MOVES)
      for (const feel of FEELS)
        for (const contacts of CONTACT_SETS(m)) {
          const tl = buildFeelTimeline(m, contacts, { feel });
          const noSlow = buildFeelTimeline(m, contacts, { feel, slowMo: false });
          expect(describeRealTime(tl, noSlow)).toEqual(legacyDescribe(tl, noSlow));
          expect(describeRealTime(tl)).toEqual(legacyDescribe(tl));
          // and it is the figure computeRealTime gives (route real time / Balance Sim real DPS)
          const shared = computeRealTime(m, contacts, { feel });
          expect(describeRealTime(tl, noSlow).realTicks).toBe(shared.realTicks);
          expect(describeRealTime(tl, noSlow).stopTicks).toBe(shared.hitstopTicks);
          expect(describeRealTime(tl, noSlow).slowTicks).toBe(shared.slowMoTicks);
          if (shared.slowMoTicks > 0) withSlow++;
          cases++;
        }
    expect(cases).toBeGreaterThan(300);
    expect(withSlow).toBeGreaterThan(10);
  });

  it('inspector computeFeelSummary.realTicks is unchanged (moveEndTick + 1 of the same timeline)', () => {
    for (const m of MOVES)
      for (const feel of FEELS) {
        const s = computeFeelSummary(m, { feel });
        const tl = buildFeelTimeline(m, s.basis.timelineContacts, { feel });
        expect(s.realTicks).toBe(tl.moveEndTick + 1);
        expect(s.realTicks).toBe(computeRealTime(m, s.basis.timelineContacts, { feel }).realTicks);
      }
  });
});
