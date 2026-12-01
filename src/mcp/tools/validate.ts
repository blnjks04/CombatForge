/**
 * Validation tools: the Export tab's validator (features/exporters/validator `validateProject`) and the Lab feel
 * checklist (features/lab/checklist `runChecklist`), geometry-free like the web app outside the Studio viewport.
 */
import { z } from 'zod';
import type { MoveData, WeaponArchetype } from '../../types/combat';
import { ISSUE_CATEGORIES, countBySeverity, issueCategory, validateProject, type ValidationIssue } from '../../features/exporters/validator';
import { runChecklist, type Finding } from '../../features/lab/checklist';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../../lib/feelDefaults';
import { defineTool, type ToolModule } from '../toolkit';
import { requireMove, requireWeapon } from '../lookup';

const SEVERITIES = ['error', 'warning', 'info'] as const;
const sevRank = { error: 0, warning: 1, info: 2 } as const;

const validateProjectTool = defineTool({
  name: 'validate_project',
  title: 'Run the project validator',
  description:
    'The Export tab validator: frame windows / hitboxes out of range or overlapping, broken links / routes, stamina, ids, enemy pattern order, and the v3 hit-feel rules (FEEL_VALUE_OUT_OF_RANGE, CANCEL_BEFORE_CONTACT, MINUS_ON_HIT, HIT_CONFIRM_TIGHT, ACTIVE_TOO_SHORT_30FPS, IMPACT_CUE_ON_WHIFF, HEAVY_NO_HITSTOP, CONDITION_NEVER_SATISFIED, ...). ' +
    'Geometry-free (predicted contacts). Returns counts by severity and category, then the issues (code, severity, category, message, weaponId, moveId, targetId = the window / hitbox / link / cue / pattern id to fix), most severe first. ' +
    'Done means errors = 0 and the warnings you accept. Filter with weaponId / moveId / minSeverity; limit caps the list (counts are always complete).',
  input: {
    weaponId: z.string().optional().describe('Only issues of this weapon (enemy / project issues are kept unless moveId is set).'),
    moveId: z.string().optional().describe('Only issues of this move.'),
    minSeverity: z.enum(SEVERITIES).optional().describe('error = errors only, warning = errors + warnings. Default info (everything).'),
    humanReactionFrames: z.number().int().min(1).max(60).optional().describe('Human reaction time for HIT_CONFIRM_TIGHT. Default 13.'),
    limit: z.number().int().min(1).max(500).optional().describe('Max issues listed. Default 100.'),
  },
  readOnly: true,
  handler: (args, ctx) => {
    const all = validateProject(ctx.session.project, { humanReactionFrames: args.humanReactionFrames ?? DEFAULT_HUMAN_REACTION_FRAMES });
    const min = sevRank[args.minSeverity ?? 'info'];
    const sel = all.filter(
      (i: ValidationIssue) =>
        sevRank[i.severity] <= min && (!args.moveId || i.moveId === args.moveId) && (!args.weaponId || i.weaponId === args.weaponId || (!i.moveId && !!i.enemyId)),
    );
    sel.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);
    const byCategory = Object.fromEntries(ISSUE_CATEGORIES.map((c) => [c, all.filter((i) => issueCategory(i.code) === c).length]));
    const limit = args.limit ?? 100;
    return {
      total: all.length,
      counts: countBySeverity(all),
      byCategory,
      matched: sel.length,
      issues: sel.slice(0, limit).map((i) => ({
        code: i.code,
        severity: i.severity,
        category: issueCategory(i.code),
        message: i.message,
        weaponId: i.weaponId || undefined,
        moveId: i.moveId,
        enemyId: i.enemyId,
        targetKind: i.targetKind,
        targetId: i.targetId,
      })),
      truncated: sel.length > limit,
    };
  },
});

function checklistFor(move: MoveData, weapon: WeaponArchetype, human: number): Finding[] {
  return runChecklist({ move, weaponMoves: weapon.moves, weaponId: weapon.id, humanReactionFrames: human });
}

const compactFinding = (f: Finding) => ({
  rule: f.rule,
  severity: f.severity,
  title: f.title,
  detail: f.detail,
  why: f.why,
  // what the Lab's Fix buttons would do (machine-readable; apply them with move_update / move_retime)
  fixes: f.actions.filter((a) => a.fix).map((a) => ({ label: a.label, action: a.action })),
});

const validateChecklistTool = defineTool({
  name: 'validate_checklist',
  title: 'Feel checklist (Lab)',
  description:
    'The Lab feel checklist (13 rules that hurt hit feel: heavy_no_hitstop, impact_on_frame_trigger, no_feedback_cue, cancel_before_contact, recovery_no_cancel, active_too_short_30fps, hit_confirm_tight, minus_on_hit, no_reaction, slow_startup_no_anticipation, light_long_hitstop, flat_hitstop_rhythm, slow_response) ' +
    'for one move (moveId), every move of a weapon (weaponId) or every move (neither). Each finding: rule, severity, title, detail (numbers), why (Korean) and `fixes` = the Lab Fix buttons as data (e.g. {kind:"set_hitstop", frames:8}, {kind:"cues_on_hit", cueIds:[...]}, {kind:"add_window", type, startFrame, endFrame}, {kind:"set_hitstun", frames}); apply them with move_update. ' +
    'Geometry-free: contacts are predicted and slow_response (needs the 3D rig) never fires. Moves without findings are listed in `clean`.',
  input: {
    moveId: z.string().optional().describe('One move.'),
    weaponId: z.string().optional().describe('Every move of this weapon.'),
    humanReactionFrames: z.number().int().min(1).max(60).optional().describe('Human reaction time (Lab setting). Default 13.'),
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const human = args.humanReactionFrames ?? DEFAULT_HUMAN_REACTION_FRAMES;
    const targets: { move: MoveData; weapon: WeaponArchetype }[] = [];
    if (args.moveId) targets.push(requireMove(p, args.moveId));
    else {
      const weapons = args.weaponId ? [requireWeapon(p, args.weaponId)] : p.weapons;
      for (const w of weapons) for (const m of w.moves) targets.push({ move: m, weapon: w });
    }
    const moves: { moveId: string; name: string; findings: ReturnType<typeof compactFinding>[] }[] = [];
    const clean: string[] = [];
    const counts = { error: 0, warning: 0, info: 0 };
    for (const t of targets) {
      const f = checklistFor(t.move, t.weapon, human);
      for (const x of f) counts[x.severity]++;
      if (f.length) moves.push({ moveId: t.move.id, name: t.move.name, findings: f.map(compactFinding) });
      else clean.push(t.move.id);
    }
    return { checked: targets.length, counts, moves, clean };
  },
});

export const tools: ToolModule = [validateProjectTool, validateChecklistTool];
