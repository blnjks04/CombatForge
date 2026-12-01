/**
 * Frame-safe edits (lib/phaseEdit ripple edits, lib/batchEdit) and feel recipes (features/inspector/feelRecipes):
 * the same pure functions the inspector phase buttons, the Lab batch edit and the recipe picker call.
 */
import { z } from 'zod';
import type { MoveData } from '../../types/combat';
import { findMove } from '../../lib/combatMath';
import { getPhaseLength, insertFrames, removeFrames, resizePhase, retimeFromSnapshot, setPhaseLength, type PhaseName } from '../../lib/phaseEdit';
import { previewBatch, selectMoves, type BatchEdit, type MoveFilter } from '../../lib/batchEdit';
import { RECIPES, RECIPE_IDS, applyFeelRecipe, canTakeRecipe, describeRecipeResult, getRecipe, type FeelRecipeId } from '../../features/inspector/feelRecipes';
import { ToolError, defineTool, type ToolContext, type ToolModule } from '../toolkit';
import { requireMove } from '../lookup';
import { analysisContext, moveDigest } from '../analysis';
import * as rules from '../editRules';
import { sanitizeMove, type Adjustment } from '../sanitize';

const phase = z.enum(['startup', 'active', 'recovery']);
const numberEdit = z
  .object({
    op: z.enum(['delta', 'set', 'percent']).describe('delta: value + x · set: x · percent: value × (1 + x/100)'),
    value: z.number().describe('x'),
  })
  .describe('A number edit.');

const RECIPE_LIST = RECIPES.map((r) => `${r.id} (${r.label}: hitstop ${r.hitstop.attackerFrames}/${r.hitstop.victimFrames}f ${r.hitstop.mode}, ${r.reaction.type} hitstun ${r.reaction.hitstunFrames}f, target on-hit ${r.onHitAdvantage >= 0 ? '+' : ''}${r.onHitAdvantage})`).join('; ');

/** Sanitizes and writes several whole moves as ONE undo step; returns the per-move adjustments. */
function writeMoves(ctx: ToolContext, label: string, moves: MoveData[]): Record<string, Adjustment[]> {
  const out: Record<string, Adjustment[]> = {};
  const values: MoveData[] = [];
  for (const m of moves) {
    const res = sanitizeMove(m, undefined, ctx.session.project, { replacingMoveId: m.id, reportDefaults: false });
    if (res.adjustments.length) out[m.id] = res.adjustments;
    values.push(res.value);
  }
  if (values.length) ctx.session.mutate(label, (d) => values.forEach((v) => rules.replaceMove(d, v.id, v)));
  return out;
}

const phases = (m: MoveData) => ({
  totalFrames: m.totalFrames,
  startup: getPhaseLength(m, 'startup'),
  active: getPhaseLength(m, 'active'),
  recovery: getPhaseLength(m, 'recovery'),
});

const moveRetime = defineTool({
  name: 'move_retime',
  title: 'Frame-safe timing edit (ripple)',
  description:
    'Changes a move\'s timing while keeping every range valid (windows, hitboxes, root motion, anim speed, hurtbox windows, warp, cue frames, charge hold frame, tracking, link cancel frames), exactly like the inspector phase −/+ buttons and the timeline ripple: ' +
    'op=resize_phase (phase + delta frames at the phase END; + inserts frames, everything after shifts; − removes the phase\'s last frames, the phase keeps >= 1 frame), set_phase_length (phase + length), ' +
    'insert_frames (atFrame 0..totalFrames, count: frames inserted BEFORE atFrame; ranges spanning it stretch), remove_frames (fromFrame, count; items entirely inside are dropped), ' +
    'set_total_frames (totalFrames: the inspector Total frames field; ranges ending on the old last frame follow when growing). ' +
    'Phases: startup / active / recovery = the span of those windows (derived from the others when missing). Max 600 frames. Returns phase lengths before / after, revision and the digest (advantage, real time ...).',
  input: {
    moveId: z.string().describe('Move to edit.'),
    op: z.enum(['resize_phase', 'set_phase_length', 'insert_frames', 'remove_frames', 'set_total_frames']).describe('Edit kind.'),
    phase: phase.optional().describe('resize_phase / set_phase_length.'),
    delta: z.number().int().optional().describe('resize_phase: frames to add (+) or remove (−).'),
    length: z.number().int().min(1).optional().describe('set_phase_length: new phase length in frames.'),
    atFrame: z.number().int().min(0).optional().describe('insert_frames: insert before this frame. remove_frames: first frame removed (alias of fromFrame).'),
    fromFrame: z.number().int().min(0).optional().describe('remove_frames: first frame removed.'),
    count: z.number().int().min(1).optional().describe('insert_frames / remove_frames: number of frames.'),
    totalFrames: z.number().int().min(1).max(600).optional().describe('set_total_frames: new length.'),
  },
  handler: (args, ctx) => {
    const { move } = requireMove(ctx.session.project, args.moveId);
    const need = (v: unknown, what: string) => {
      if (v === undefined) throw new ToolError('invalid_argument', `op ${args.op} needs ${what}.`);
    };
    let next: MoveData;
    switch (args.op) {
      case 'resize_phase':
        need(args.phase, 'phase');
        need(args.delta, 'delta');
        next = resizePhase(move, args.phase as PhaseName, args.delta!);
        break;
      case 'set_phase_length':
        need(args.phase, 'phase');
        need(args.length, 'length');
        if (getPhaseLength(move, args.phase as PhaseName) === 0) throw new ToolError('invalid_argument', `The move has no ${args.phase} phase (no window and none can be derived). Add the window with move_update first.`);
        next = setPhaseLength(move, args.phase as PhaseName, args.length!);
        break;
      case 'insert_frames':
        need(args.atFrame, 'atFrame');
        need(args.count, 'count');
        next = insertFrames(move, args.atFrame!, args.count!);
        break;
      case 'remove_frames': {
        const from = args.fromFrame ?? args.atFrame;
        need(from, 'fromFrame');
        need(args.count, 'count');
        next = removeFrames(move, from!, args.count!);
        break;
      }
      case 'set_total_frames':
        need(args.totalFrames, 'totalFrames');
        next = retimeFromSnapshot(move, args.totalFrames!);
        break;
    }
    const adj = writeMoves(ctx, `Retime move (${args.op})`, [next]);
    const after = requireMove(ctx.session.project, move.id).move;
    return {
      moveId: move.id,
      revision: ctx.session.revision,
      before: phases(move),
      after: phases(after),
      adjustments: adj[move.id] ?? [],
      digest: moveDigest(after, analysisContext(ctx.session.project)),
    };
  },
});

const filterShape = z
  .object({
    weaponIds: z.array(z.string()).optional().describe('Only these weapons.'),
    moveIds: z.array(z.string()).optional().describe('Only these moves.'),
    motionTypes: z.array(z.enum(['horizontal_slash', 'vertical_slam', 'thrust', 'spin', 'dodge'])).optional().describe('Only these motion types.'),
    nameIncludes: z.string().optional().describe('Case-insensitive substring of the move name.'),
    nameRegex: z.string().optional().describe('Case-insensitive regular expression on the name.'),
    hasHitbox: z.boolean().optional().describe('true = attacks only (moves with a hitbox), false = moves without.'),
    hitstop: z.enum(['authored', 'legacy']).optional().describe('authored = has v3 hitstop, legacy = not.'),
    hasReaction: z.boolean().optional().describe('With / without an authored hit reaction.'),
  })
  .describe('Move filter (all criteria must match). Empty = every move.');

const moveBatch = defineTool({
  name: 'move_batch',
  title: 'Batch edit moves (Lab batch edit)',
  description:
    'Applies number edits to every move matching a filter as ONE undo step, with exactly the Lab batch-edit rules (lib/batchEdit): startup / active / recovery phase lengths go through resizePhase (ripple, applied in that order), ' +
    'hitstopAttacker / hitstopVictim (on a legacy move an identical edit of both stays legacy and edits hitstopFrames; otherwise an authored freeze hitstop is created), baseDamage, poiseDamage, staminaCost, inputBufferFrames (absent counts as 10), hitstunFrames (moves without an authored reaction are skipped and noted). ' +
    'dryRun=true only previews. Returns per move the changed fields (before → after) and Korean notes about skipped parts, then changedCount and revision.',
  input: {
    filter: filterShape.optional(),
    edit: z
      .object({
        startup: numberEdit.optional(),
        active: numberEdit.optional(),
        recovery: numberEdit.optional(),
        hitstopAttacker: numberEdit.optional(),
        hitstopVictim: numberEdit.optional(),
        baseDamage: numberEdit.optional(),
        poiseDamage: numberEdit.optional(),
        staminaCost: numberEdit.optional(),
        inputBufferFrames: numberEdit.optional(),
        hitstunFrames: numberEdit.optional(),
      })
      .describe('Fields to edit (frames are 60 Hz).'),
    dryRun: z.boolean().optional().describe('true = preview only, nothing changes. Default false.'),
  },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const refs = selectMoves(p, (args.filter ?? {}) as MoveFilter);
    const preview = previewBatch(p, refs, args.edit as BatchEdit);
    const rows = preview.rows.map((r) => ({ moveId: r.moveId, name: r.name, changed: r.changed, diffs: r.diffs, notes: r.notes }));
    if (args.dryRun || !preview.moves.length) return { dryRun: !!args.dryRun, matched: refs.length, changedCount: preview.changedCount, rows, revision: ctx.session.revision };
    const adjustments = writeMoves(ctx, `Batch edit (${preview.moves.length} moves)`, preview.moves);
    return { dryRun: false, matched: refs.length, changedCount: preview.changedCount, rows, adjustments, revision: ctx.session.revision };
  },
});

const moveRecipe = defineTool({
  name: 'move_recipe',
  title: 'Apply a feel recipe',
  description:
    'Writes a complete hit feel onto attack moves in ONE undo step, exactly like the inspector recipe picker / Lab batch recipe: an authored hitstop, a hit reaction (hitstun raised until the hit is plus after its earliest cancel, or outright for launcher / finisher) and on_hit / on_block / on_whiff cues. ' +
    'Frame data, damage and links are never touched. Re-applying any recipe replaces only the previous recipe cues (ids cue_rcp_<recipe>_...); user cues survive (frame-triggered impact cues are switched to on_hit). Moves that cannot hit are skipped. ' +
    `intensity 0.5..1.5 scales the numbers (1 = table). Recipes: ${RECIPE_LIST}. ` +
    'dryRun=true previews. Returns per move the before → after hitstop / reaction, cue changes, resulting advantage and notes, plus the updated digests.',
  input: {
    moveIds: z.array(z.string()).min(1).max(100).describe('Moves to apply the recipe to.'),
    recipe: z.enum(RECIPE_IDS as unknown as [FeelRecipeId, ...FeelRecipeId[]]).describe('Recipe id.'),
    intensity: z.number().min(0.5).max(1.5).optional().describe('Strength multiplier. Default 1.'),
    dryRun: z.boolean().optional().describe('true = preview only. Default false.'),
  },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const recipe = getRecipe(args.recipe);
    const intensity = args.intensity ?? 1;
    const results: unknown[] = [];
    const skipped: { moveId: string; reason: string }[] = [];
    const next: MoveData[] = [];
    for (const id of args.moveIds) {
      const found = findMove(p, id);
      if (!found) {
        skipped.push({ moveId: id, reason: 'not_found' });
        continue;
      }
      if (!canTakeRecipe(found.move)) {
        skipped.push({ moveId: id, reason: 'cannot hit (no hitbox / active window)' });
        continue;
      }
      const r = applyFeelRecipe(found.move, args.recipe, intensity);
      next.push(r.move);
      const pv = describeRecipeResult(found.move, r);
      results.push({ moveId: id, name: found.move.name, hitstop: pv.hitstop, reaction: pv.reaction, cues: pv.cues, advantage: pv.advantage, notes: pv.notes, hitstunRaised: r.hitstunRaised });
    }
    if (args.dryRun || !next.length) return { dryRun: !!args.dryRun, recipe: recipe.id, intensity, results, skipped, revision: ctx.session.revision };
    const adjustments = writeMoves(ctx, `Feel recipe: ${recipe.label} (${next.length} moves)`, next);
    const actx = analysisContext(ctx.session.project);
    const digests = next.map((m) => findMove(ctx.session.project, m.id)).filter((x) => !!x).map((x) => moveDigest(x!.move, actx));
    return { dryRun: false, recipe: recipe.id, intensity, results, skipped, adjustments, digests, revision: ctx.session.revision };
  },
});

export const tools: ToolModule = [moveRetime, moveBatch, moveRecipe];
