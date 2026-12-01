import { describe, expect, it } from 'vitest';
import type { FeedbackCue, MoveData } from '../../types/combat';
import { createHitbox, createMove, createWindow } from '../../lib/factories';
import { NEW_HIT_REACTION } from '../../lib/feelDefaults';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import {
  type ChecklistContext,
  type RuleId,
  CHECKLIST_RULES,
  ruleActiveTooShort30,
  ruleCancelBeforeContact,
  ruleFlatHitstopRhythm,
  ruleHeavyNoHitstop,
  ruleHitConfirmTight,
  ruleImpactOnFrameTrigger,
  ruleLightLongHitstop,
  ruleMinusOnHit,
  ruleNoFeedbackCue,
  ruleNoReaction,
  ruleRecoveryNoCancel,
  ruleSlowResponse,
  ruleSlowStartupNoAnticipation,
  runChecklist,
} from './checklist';

const impactOnHit: FeedbackCue = { id: 'c_imp', frame: 12, type: 'sfx_impact', intensity: 0.7, trigger: 'on_hit' };

/** A 40f attack (contact 12, cancels at 28 / 30) with no checklist problem. */
function clean(partial: Partial<MoveData> = {}): MoveData {
  return createMove({
    name: 'Clean',
    feedbackCues: [impactOnHit],
    hitReaction: { ...NEW_HIT_REACTION, hitstunFrames: 30 },
    ...partial,
  });
}
const ctx = (move: MoveData, extra: Partial<ChecklistContext> = {}): ChecklistContext => ({ move, weaponMoves: [move], ...extra });
const rules = (move: MoveData, extra: Partial<ChecklistContext> = {}) => runChecklist(ctx(move, extra)).map((f) => f.rule);

describe('feel checklist', () => {
  it('a clean move has no finding', () => {
    expect(runChecklist(ctx(clean()))).toEqual([]);
  });

  it('heavy hit without hitstop', () => {
    const f = ruleHeavyNoHitstop(ctx(clean({ name: 'Heavy Slam', hitstopFrames: 0 })));
    expect(f?.severity).toBe('error');
    expect(f?.actions[0].action).toEqual({ kind: 'set_hitstop', frames: 8 });
    expect(ruleHeavyNoHitstop(ctx(clean({ name: 'Heavy Slam', hitstopFrames: 6 })))).toBeNull();
    expect(ruleHeavyNoHitstop(ctx(clean({ name: 'Light 1', hitstopFrames: 0 })))).toBeNull();
    // authored hitstop of 0 on both sides also counts
    const authored = clean({ name: 'Charged Slam', hitstopFrames: 10, hitstop: { attackerFrames: 0, victimFrames: 0, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 } });
    expect(ruleHeavyNoHitstop(ctx(authored))?.rule).toBe('heavy_no_hitstop');
  });

  it('impact SFX / spark on a frame trigger (fires on whiff)', () => {
    const m = clean({ feedbackCues: [{ id: 'i1', frame: 12, type: 'sfx_impact', intensity: 0.7 }, { id: 's1', frame: 12, type: 'vfx_spark', intensity: 1 }, { id: 'w1', frame: 9, type: 'sfx_swing', intensity: 0.6 }] });
    const f = ruleImpactOnFrameTrigger(ctx(m));
    expect(f?.actions[0].action).toEqual({ kind: 'cues_on_hit', cueIds: ['i1', 's1'] });
    expect(ruleImpactOnFrameTrigger(ctx(clean()))).toBeNull();
  });

  it('no feedback cue at all', () => {
    const f = ruleNoFeedbackCue(ctx(clean({ feedbackCues: [] })));
    expect(f?.actions[0].action).toMatchObject({ kind: 'add_cue', cue: { type: 'sfx_impact', trigger: 'on_hit', frame: 12 } });
    expect(ruleNoFeedbackCue(ctx(clean()))).toBeNull();
    // a non-attack (no hitbox, no active window) is not flagged
    const dodge = clean({ feedbackCues: [], hitboxes: [], windows: [createWindow('iframe', 2, 10)] });
    expect(ruleNoFeedbackCue(ctx(dodge))).toBeNull();
  });

  it('first cancel earlier than the first contact while not conditioned', () => {
    const early = createWindow('attack_cancel', 5, 30);
    const m = clean({ windows: [...clean().windows, early] });
    const f = ruleCancelBeforeContact(ctx(m));
    expect(f?.severity).toBe('warning');
    expect(f?.actions.map((a) => a.action)).toEqual([
      { kind: 'select_window', windowId: early.id },
      { kind: 'set_window_range', windowId: early.id, startFrame: 12 },
    ]);
    const cond = clean({ windows: [...clean().windows, { ...early, condition: 'on_hit' }] });
    expect(ruleCancelBeforeContact(ctx(cond))).toBeNull();
    const dodge = clean({ windows: [...clean().windows, createWindow('dodge_cancel', 3, 8)] });
    const d = ruleCancelBeforeContact(ctx(dodge));
    expect(d?.severity).toBe('info');
    // window closes before the contact: the fix is a condition, not a range
    expect(d?.actions[1].action).toMatchObject({ kind: 'set_window_condition', condition: 'on_hit' });
  });

  it('recovery with no cancel at all', () => {
    const m = clean({ windows: [createWindow('startup', 0, 11), createWindow('active', 12, 17), createWindow('recovery', 18, 39)] });
    const f = ruleRecoveryNoCancel(ctx(m));
    expect(f?.severity).toBe('warning');
    expect(f?.actions[0].action).toEqual({ kind: 'add_window', type: 'dodge_cancel', startFrame: 33, endFrame: 39 });
    expect(ruleRecoveryNoCancel(ctx(clean()))).toBeNull();
  });

  it('active window too short for 30 fps', () => {
    const active = createWindow('active', 12, 12);
    const m = clean({
      windows: [createWindow('startup', 0, 11), active, createWindow('recovery', 13, 39), createWindow('attack_cancel', 28, 39)],
      hitboxes: [createHitbox({ startFrame: 12, endFrame: 12 })],
    });
    const f = ruleActiveTooShort30(ctx(m));
    expect(f?.rule).toBe('active_too_short_30fps');
    expect(f?.actions.map((a) => a.action)).toEqual([
      { kind: 'select_window', windowId: active.id },
      { kind: 'set_window_range', windowId: active.id, endFrame: 13 },
    ]);
    expect(ruleActiveTooShort30(ctx(clean()))).toBeNull();
  });

  it('hit-confirm window too tight for an on-hit-only cancel', () => {
    const w = { ...createWindow('attack_cancel', 13, 15), condition: 'on_hit' as const };
    const m = clean({ windows: [createWindow('startup', 0, 11), createWindow('active', 12, 17), createWindow('recovery', 18, 39), w] });
    const f = ruleHitConfirmTight(ctx(m, { humanReactionFrames: 13 }));
    // window ticks = hitstop 4 + (15 − 12) = 7 < 13 → extend by 6
    expect(f?.detail).toContain('7f');
    expect(f?.actions[1].action).toEqual({ kind: 'set_window_range', windowId: w.id, endFrame: 21 });
    expect(ruleHitConfirmTight(ctx(m, { humanReactionFrames: 6 }))).toBeNull();
    const wide = clean({ windows: [createWindow('startup', 0, 11), createWindow('active', 12, 17), createWindow('recovery', 18, 39), { ...w, endFrame: 30 }] });
    expect(ruleHitConfirmTight(ctx(wide))).toBeNull();
  });

  it('minus on hit with a reaction authored', () => {
    const m = clean({ hitReaction: { ...NEW_HIT_REACTION, hitstunFrames: 5 } });
    const f = ruleMinusOnHit(ctx(m));
    // attacker ends 4 + (40 − 12) = 32, victim acts 4 + 5 + 1 = 10 → −22 ⇒ hitstun 5 + 23 = 28 makes it +1
    expect(f?.title).toContain('-22');
    expect(f?.actions[0].action).toEqual({ kind: 'set_hitstun', frames: 28 });
    expect(ruleMinusOnHit(ctx(clean()))).toBeNull();
    expect(ruleMinusOnHit(ctx(clean({ hitReaction: undefined })))).toBeNull();
  });

  it('no reaction authored (advantage unknown)', () => {
    expect(ruleNoReaction(ctx(clean({ hitReaction: undefined })))?.actions[0].action).toEqual({ kind: 'add_reaction' });
    expect(ruleNoReaction(ctx(clean()))).toBeNull();
  });

  it('long startup without an anticipation cue or root motion', () => {
    const m = clean({
      totalFrames: 50,
      windows: [createWindow('startup', 0, 23), createWindow('active', 24, 29), createWindow('recovery', 30, 49), createWindow('attack_cancel', 40, 49)],
      hitboxes: [createHitbox({ startFrame: 24, endFrame: 29 })],
      feedbackCues: [{ ...impactOnHit, frame: 24 }],
    });
    const f = ruleSlowStartupNoAnticipation(ctx(m));
    expect(f?.actions[0].action).toMatchObject({ kind: 'add_cue', cue: { type: 'sfx_swing', frame: 20 } });
    expect(ruleSlowStartupNoAnticipation(ctx({ ...m, feedbackCues: [...m.feedbackCues!, { id: 'sw', frame: 18, type: 'sfx_swing', intensity: 0.6 }] }))).toBeNull();
    expect(
      ruleSlowStartupNoAnticipation(ctx({ ...m, rootMotion: [{ id: 'rm', startFrame: 6, endFrame: 20, forwardMeters: 0.5, lateralMeters: 0, yawDeg: 0, easing: 'linear' }] })),
    ).toBeNull();
    expect(ruleSlowStartupNoAnticipation(ctx(clean()))).toBeNull();
  });

  it('hitstop longer than 12f on a light attack', () => {
    expect(ruleLightLongHitstop(ctx(clean({ name: 'Light 2', hitstopFrames: 14 })))?.actions[0].action).toEqual({ kind: 'set_hitstop', frames: 10 });
    expect(ruleLightLongHitstop(ctx(clean({ name: 'Light 2', hitstopFrames: 12 })))).toBeNull();
    expect(ruleLightLongHitstop(ctx(clean({ name: 'Heavy', hitstopFrames: 20 })))).toBeNull();
  });

  it('identical hitstop on every move of the weapon', () => {
    const a = clean({ name: 'A' });
    const b = clean({ name: 'B' });
    const c = clean({ name: 'C' });
    const f = ruleFlatHitstopRhythm({ move: a, weaponMoves: [a, b, c], weaponId: 'w1' });
    expect(f?.actions[0].action).toEqual({ kind: 'open_batch', weaponId: 'w1' });
    expect(ruleFlatHitstopRhythm({ move: a, weaponMoves: [a, b, { ...c, hitstopFrames: 9 }] })).toBeNull();
    expect(ruleFlatHitstopRhythm({ move: a, weaponMoves: [a, b] })).toBeNull();
  });

  it('no response in the first 3 frames (only when the viewport reports it)', () => {
    expect(ruleSlowResponse(ctx(clean(), { responseFrame: 6 }))?.rule).toBe('slow_response');
    expect(ruleSlowResponse(ctx(clean(), { responseFrame: 2 }))).toBeNull();
    expect(ruleSlowResponse(ctx(clean(), { responseFrame: null }))).toBeNull();
  });

  it('sorts by severity and survives a throwing rule', () => {
    const m = clean({ name: 'Heavy', hitstopFrames: 0, hitReaction: undefined, feedbackCues: [] });
    const out = runChecklist(ctx(m));
    expect(out[0].severity).toBe('error');
    expect(out.map((f) => f.rule)).toEqual(expect.arrayContaining<RuleId>(['heavy_no_hitstop', 'no_feedback_cue', 'no_reaction']));
    expect(CHECKLIST_RULES).toHaveLength(13);
  });

  it('lists real problems on the preset (Greatsword Light 1 has no cues)', () => {
    const p = createDefaultProject();
    const gs = p.weapons.find((w) => w.id === 'wpn_greatsword')!;
    const light1 = gs.moves.find((m) => m.name === 'Light 1')!;
    expect(rules(light1, { weaponMoves: gs.moves, weaponId: gs.id })).toEqual(expect.arrayContaining<RuleId>(['no_feedback_cue', 'no_reaction']));
    const light2 = gs.moves.find((m) => m.name === 'Light 2')!;
    expect(rules(light2, { weaponMoves: gs.moves })).toContain('impact_on_frame_trigger');
  });

  it('contactsOf (Studio geometry contacts of the active move) moves the contact frame the rules use; absent / empty = prediction', () => {
    const early = createWindow('attack_cancel', 10, 30);
    const m = clean({ windows: [...clean().windows, early] });
    // predicted contact 12 → the cancel at 10 is before it
    expect(ruleCancelBeforeContact(ctx(m))?.detail).toContain('첫 접촉 12f');
    // the blade really connects on 9 in the Studio: no longer before the contact
    expect(ruleCancelBeforeContact(ctx(m, { contactsOf: () => [{ frame: 9, hitboxId: 'h' }] }))).toBeNull();
    // a 3D whiff (no contact) or no provider keeps the prediction
    expect(ruleCancelBeforeContact(ctx(m, { contactsOf: () => [] }))?.detail).toContain('첫 접촉 12f');
    expect(ruleCancelBeforeContact(ctx(m, { contactsOf: () => null }))?.detail).toContain('첫 접촉 12f');
    // advantage: a later real contact shortens the attacker's remaining recovery
    const minus = clean({ hitReaction: { ...NEW_HIT_REACTION, hitstunFrames: 5 } });
    expect(ruleMinusOnHit(ctx(minus))?.title).toContain('-22');
    // with the real contact on 30 the advantage is recomputed from that frame and the finding goes away
    expect(ruleMinusOnHit(ctx(minus, { contactsOf: () => [{ frame: 30, hitboxId: 'h' }] }))).toBeNull();
    expect(ruleNoFeedbackCue(ctx(clean({ feedbackCues: [] }), { contactsOf: () => [{ frame: 15, hitboxId: 'h' }] }))?.detail).toBe('첫 접촉 15f');
  });
});
