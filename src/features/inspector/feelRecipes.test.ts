import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { createFeedbackCue, createMove } from '../../lib/factories';
import { FEEL_LIMITS } from '../../lib/feelDefaults';
import { getCueTrigger } from '../../lib/hitFeel';
import type { CombatProject, MoveData } from '../../types/combat';
import { validateProject } from '../exporters/validator';
import { runChecklist } from '../lab/checklist';
import {
  RECIPES,
  RECIPE_CUE_PREFIX,
  RECIPE_INTENSITIES,
  appliedRecipeId,
  applyFeelRecipe,
  canTakeRecipe,
  describeRecipeResult,
  isRecipeCue,
  type FeelRecipeId,
} from './feelRecipes';

/** Everything a recipe must not touch. */
const frameData = (m: MoveData) =>
  JSON.stringify({
    totalFrames: m.totalFrames,
    windows: m.windows,
    hitboxes: m.hitboxes,
    nextCombos: m.nextCombos,
    baseDamage: m.baseDamage,
    poiseDamage: m.poiseDamage,
    staminaCost: m.staminaCost,
    hitstopFrames: m.hitstopFrames,
    knockback: m.knockback,
    rootMotion: m.rootMotion,
  });

function withMove(project: CombatProject, weaponIdx: number, next: MoveData): CombatProject {
  const p = structuredClone(project);
  const w = p.weapons[weaponIdx];
  w.moves = w.moves.map((m) => (m.id === next.id ? next : m));
  return p;
}

const issuesOf = (p: CombatProject, moveId: string) =>
  validateProject(p)
    .filter((i) => i.moveId === moveId)
    .map((i) => `${i.code}:${i.targetId ?? ''}`);

const findingsOf = (move: MoveData, weaponMoves: readonly MoveData[], weaponId: string) =>
  runChecklist({ move, weaponMoves, weaponId }).map((f) => f.rule);

/** Default preset attack moves + a blank (factory) attack move in its own weapon slot. */
function cases(): { project: CombatProject; weaponIdx: number; move: MoveData }[] {
  const base = createDefaultProject();
  const out: { project: CombatProject; weaponIdx: number; move: MoveData }[] = [];
  base.weapons.forEach((w, wi) => w.moves.filter(canTakeRecipe).forEach((m) => out.push({ project: base, weaponIdx: wi, move: m })));
  const blank = createMove();
  const withBlank = structuredClone(base);
  withBlank.weapons[0].moves.push(blank);
  out.push({ project: withBlank, weaponIdx: 0, move: blank });
  return out;
}

describe('feel recipes: table', () => {
  it('every recipe has a Korean one-liner and values inside FEEL_LIMITS at every offered intensity', () => {
    expect(RECIPES.map((r) => r.id)).toEqual(['light', 'medium', 'heavy', 'launcher', 'finisher', 'multi']);
    for (const r of RECIPES) {
      expect(r.description).toMatch(/[가-힣]/);
      for (const k of RECIPE_INTENSITIES) {
        const { move } = applyFeelRecipe(createMove(), r.id, k);
        const h = move.hitstop!;
        const re = move.hitReaction!;
        for (const v of [h.attackerFrames, h.victimFrames]) expect(v).toBeGreaterThanOrEqual(1), expect(v).toBeLessThanOrEqual(FEEL_LIMITS.hitstopFrames.max);
        expect(h.shakeAmplitude).toBeLessThanOrEqual(FEEL_LIMITS.shakeAmplitude.max);
        expect(re.knockbackMeters).toBeLessThanOrEqual(FEEL_LIMITS.knockbackMeters.max);
        expect(re.hitstunFrames).toBeLessThanOrEqual(FEEL_LIMITS.hitstunFrames.max);
        if (k === 1) expect(Math.max(h.attackerFrames, h.victimFrames)).toBeLessThanOrEqual(12);
      }
    }
  });

  it('intensity scales hitstop frames, shake and knockback together', () => {
    const lo = applyFeelRecipe(createMove(), 'heavy', 0.5).move;
    const hi = applyFeelRecipe(createMove(), 'heavy', 1.5).move;
    expect(lo.hitstop!.attackerFrames).toBeLessThan(hi.hitstop!.attackerFrames);
    expect(lo.hitstop!.shakeAmplitude).toBeLessThan(hi.hitstop!.shakeAmplitude);
    expect(lo.hitReaction!.knockbackMeters).toBeLessThan(hi.hitReaction!.knockbackMeters);
  });
});

describe('feel recipes: every recipe × every attack move of the default preset + a blank move', () => {
  const all = cases();

  it('covers the whole preset', () => {
    expect(all.length).toBeGreaterThan(15);
  });

  for (const r of RECIPES) {
    it(`${r.label}: valid, no new validator issue, no new Lab checklist finding, frame data untouched`, () => {
      for (const { project, weaponIdx, move } of all) {
        const weapon = project.weapons[weaponIdx];
        const res = applyFeelRecipe(move, r.id);
        const next = res.move;
        const ctx = `${r.id} on ${weapon.name} / ${move.name}`;

        expect(frameData(next), ctx).toBe(frameData(move));
        expect(next.id).toBe(move.id);
        expect(next.hitstop, ctx).toBeDefined();
        expect(next.hitReaction?.type, ctx).toBe(r.reaction.type);

        // validator: nothing new for this move (the default preset is clean, so: nothing at all)
        const before = issuesOf(project, move.id);
        const after = issuesOf(withMove(project, weaponIdx, next), move.id);
        expect(after.filter((x) => !before.includes(x)), ctx).toEqual([]);

        // Lab checklist: no rule fires because of the recipe
        const wmNext = weapon.moves.map((m) => (m.id === move.id ? next : m));
        const fBefore = findingsOf(move, weapon.moves, weapon.id);
        const fAfter = findingsOf(next, wmNext, weapon.id);
        expect(fAfter.filter((x) => !fBefore.includes(x)), ctx).toEqual([]);
        // and the ones a recipe is for are gone
        for (const gone of ['no_reaction', 'no_feedback_cue', 'impact_on_frame_trigger', 'minus_on_hit', 'heavy_no_hitstop'])
          expect(fAfter, ctx).not.toContain(gone);

        // cues: in range, recipe cues tagged, impact cues never on a frame trigger
        const last = next.totalFrames - 1;
        for (const c of next.feedbackCues ?? []) {
          expect(c.frame, ctx).toBeGreaterThanOrEqual(0);
          expect(c.frame, ctx).toBeLessThanOrEqual(last);
          if (['sfx_impact', 'vfx_spark', 'hit_flash'].includes(c.type)) expect(getCueTrigger(c), ctx).not.toBe('frame');
        }
        expect(res.added.every((c) => c.id.startsWith(`${RECIPE_CUE_PREFIX}${r.id}_`))).toBe(true);
        expect(appliedRecipeId(next)).toBe(res.added.length ? r.id : null);
      }
    });
  }
});

describe('feel recipes: cue ownership', () => {
  const userMove = () => {
    const m = createMove({ name: 'Test' });
    m.feedbackCues = [
      createFeedbackCue({ id: 'cue_user_swing', type: 'sfx_swing', frame: 9 }),
      createFeedbackCue({ id: 'cue_user_impact', type: 'sfx_impact', frame: 12, intensity: 0.4 }),
      createFeedbackCue({ id: 'cue_user_rumble', type: 'rumble', frame: 30, trigger: 'on_hit', intensity: 0.2 }),
    ];
    return m;
  };

  it('keeps user cues, switches frame-triggered impact cues to on_hit and skips roles the user already covers', () => {
    const m = userMove();
    const r = applyFeelRecipe(m, 'heavy');
    const ids = (r.move.feedbackCues ?? []).map((c) => c.id);
    expect(ids).toContain('cue_user_swing');
    expect(ids).toContain('cue_user_impact');
    expect(ids).toContain('cue_user_rumble');
    const impact = r.move.feedbackCues!.find((c) => c.id === 'cue_user_impact')!;
    expect(impact.trigger).toBe('on_hit');
    expect(impact.intensity).toBe(0.4); // the user's own value
    expect(r.converted.map((c) => c.id)).toEqual(['cue_user_impact']);
    // the user's swing / impact / on_hit rumble play those roles: no recipe duplicate
    expect(r.added.some((c) => c.type === 'sfx_swing' && getCueTrigger(c) === 'frame')).toBe(false);
    expect(r.added.some((c) => c.type === 'sfx_impact' && getCueTrigger(c) === 'on_hit' && !c.delayFrames)).toBe(false);
    expect(r.added.some((c) => c.type === 'rumble' && getCueTrigger(c) === 'on_hit')).toBe(false);
    expect(r.skipped).toEqual(expect.arrayContaining(['sfx_swing', 'sfx_impact', 'rumble']));
    // block / whiff / camera cues still come from the recipe
    expect(r.added.some((c) => c.type === 'fov_kick')).toBe(true);
    expect(r.added.some((c) => getCueTrigger(c) === 'on_block')).toBe(true);
    expect(r.added.some((c) => getCueTrigger(c) === 'on_whiff')).toBe(true);
  });

  it('re-applying another recipe replaces only the previous recipe cues', () => {
    const first = applyFeelRecipe(userMove(), 'heavy').move;
    const userCount = first.feedbackCues!.filter((c) => !isRecipeCue(c)).length;
    const second = applyFeelRecipe(first, 'light');
    expect(second.removed.length).toBe(first.feedbackCues!.filter(isRecipeCue).length);
    expect(second.move.feedbackCues!.filter((c) => !isRecipeCue(c)).length).toBe(userCount);
    expect(second.move.feedbackCues!.filter(isRecipeCue).every((c) => c.id.startsWith('cue_rcp_light_'))).toBe(true);
    expect(appliedRecipeId(second.move)).toBe('light');
    expect(second.move.hitReaction!.type).toBe('flinch');
    // applying the same recipe twice is stable (same cue set, fresh ids)
    const again = applyFeelRecipe(second.move, 'light').move;
    const sig = (m: MoveData) => JSON.stringify((m.feedbackCues ?? []).map((c) => ({ ...c, id: isRecipeCue(c) ? 'r' : c.id })));
    expect(sig(again)).toBe(sig(second.move));
  });

  it('derives cue frames from the move: on_hit at the contact, whiff after the active window, swing before contact', () => {
    const m = createMove(); // active 12–17, hitbox 12–17
    m.feedbackCues = [];
    const r = applyFeelRecipe(m, 'finisher');
    const onHit = r.added.filter((c) => getCueTrigger(c) === 'on_hit');
    expect(onHit.every((c) => c.frame === 12)).toBe(true);
    expect(r.added.find((c) => getCueTrigger(c) === 'on_whiff')!.frame).toBe(18);
    expect(r.added.find((c) => c.type === 'sfx_swing' && getCueTrigger(c) === 'frame')!.frame).toBe(12 - 4);
    // slow-mo when the victim's freeze ends (victim 12 − attacker 8), floor thud on landing (+ knockback 18f)
    expect(r.added.find((c) => c.type === 'slow_mo')!.delayFrames).toBe(4);
    expect(r.added.find((c) => c.type === 'sfx_impact' && c.delayFrames)!.delayFrames).toBe(22);
  });

  it('multi-hit puts one ramping impact per hitbox and the spark on the last one', () => {
    const p = createDefaultProject();
    const flurry = p.weapons[2].moves.find((m) => m.name === 'Spin Flurry')!;
    const r = applyFeelRecipe({ ...flurry, feedbackCues: [] }, 'multi');
    const impacts = r.added.filter((c) => c.type === 'sfx_impact' && getCueTrigger(c) === 'on_hit');
    expect(impacts.map((c) => c.hitboxId)).toEqual(flurry.hitboxes.map((h) => h.id));
    expect(impacts[0].intensity).toBeLessThan(impacts[impacts.length - 1].intensity);
    expect(r.added.find((c) => c.type === 'vfx_spark')!.hitboxId).toBe(flurry.hitboxes[flurry.hitboxes.length - 1].id);
    expect(r.move.hitstop!.mode).toBe('slow');
  });

  it('raises the hitstun only as far as needed to be plus on hit, and says so in the preview', () => {
    const m = createMove(); // cancel at 28: light tap is +1 on cancel with the table hitstun or a little more
    const r = applyFeelRecipe(m, 'launcher'); // outright +5 on a 40f move needs more than 40f? no: computed
    const text = describeRecipeResult(m, r);
    expect(text.hitstop.after).toMatch(/^7\/8f freeze/);
    expect(text.cues).toMatch(/^\+\d+ recipe/);
    if (r.hitstunRaised) expect(text.notes.join(' ')).toMatch(/경직/);
    const ids: FeelRecipeId[] = ['light', 'medium', 'heavy', 'launcher', 'finisher', 'multi'];
    for (const id of ids) expect(applyFeelRecipe(m, id).move.hitReaction!.hitstunFrames).toBeGreaterThanOrEqual(RECIPES.find((x) => x.id === id)!.reaction.hitstunFrames);
  });

  it('a move that cannot hit is not a recipe target', () => {
    const p = createDefaultProject();
    const roll = p.weapons[0].moves.find((m) => m.name === 'Roll')!;
    expect(canTakeRecipe(roll)).toBe(false);
  });
});
