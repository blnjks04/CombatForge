/**
 * Baseline tools (Phase 5, worker B): the per weapon class target table an agent tunes toward, and the
 * evaluator that says which numbers are off, by how much and which field to change. Pure logic lives in
 * `src/lib/baseline`; the Lab "Baseline" section shows the same evaluation.
 *
 * Agent loop: baseline_plan (draft) → edit the move → baseline_evaluate_move / _route → apply the `fix`
 * hints of the failing metrics → repeat until verdict "pass". Words like "heavier" / "snappier" go in
 * `adjustments` (or baseline_assign to store them on the weapon).
 */
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { BaselineRole, CombatProject, WeaponArchetype } from '../../types/combat';
import {
  BASELINE_ADJUSTMENTS,
  BASELINE_ROLES,
  BASELINE_WEIGHT_CLASSES,
  DEFAULT_PROFILE_IDS,
  REFERENCE_FORMAT,
  type BaselineOverride,
  type MoveEvaluation,
  type ResolvedBaseline,
  type RouteEvaluation,
  applyAdjustments,
  buildReferenceProfile,
  compactEvaluation,
  evaluateMoveAgainst,
  evaluateRoute,
  evaluateWeapon,
  findProfile,
  inferMoveRole,
  listProfiles,
  metricLine,
  planBaseline,
  removeProfile,
  resolveBaseline,
  setMoveRole,
  setWeaponBaseline,
  upsertProfile,
  weaponClass,
  weaponSetting,
} from '../../lib/baseline';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { ToolError, defineTool, type ToolModule } from '../toolkit';
import { requireMove, requireWeapon, revisionOf } from '../lookup';

const ROLE = z.enum(BASELINE_ROLES as unknown as [BaselineRole, ...BaselineRole[]]);
const ADJUSTMENT_WORDS = BASELINE_ADJUSTMENTS.map((a) => a.id).join(', ');

const tuningArgs = {
  profileId: z.string().optional().describe('Evaluate against this profile instead of the weapon\'s (default_light | default_medium | default_heavy or a stored id; see baseline_list_profiles).'),
  intensity: z.number().min(0.5).max(1.5).optional().describe('Weight / impact knob 0.5..1.5 (1 = as tabled): scales the hitstop, hit shake, knockback and camera shake ranges. Default: the weapon\'s stored value, else 1.'),
  tempo: z.number().min(0.5).max(1.5).optional().describe('Tempo knob 0.5..1.5 (> 1 = snappier): divides the startup / recovery / total / stun / real-time ranges. Default: the weapon\'s stored value, else 1.'),
  adjustments: z
    .array(z.string())
    .optional()
    .describe(`Designer words applied on top, in order: ${ADJUSTMENT_WORDS} (also "묵직하게", "빠르게", "타격감 강하게", …; the person's own phrase works too: degree words and request endings such as "더 묵직하게", "a bit snappier, please" are ignored, one step per entry). heavier = intensity +0.25 & tempo −0.1, snappier = tempo +0.2, more_impact = intensity +0.25.`),
};

function requireProfileId(project: CombatProject, id: string | undefined): void {
  if (id && !findProfile(project, id))
    throw new ToolError('not_found', `Baseline profile "${id}" does not exist. Profiles: ${listProfiles(project).map((p) => p.id).join(', ')}. Import one with baseline_import_reference.`);
}

/** Tool arguments → resolver override: stored weapon setting, explicit knobs, then the named adjustments. */
function overrideOf(project: CombatProject, weapon: WeaponArchetype | null, args: { profileId?: string; intensity?: number; tempo?: number; adjustments?: string[] }): BaselineOverride & { applied: string[] } {
  requireProfileId(project, args.profileId);
  const setting = weaponSetting(project, weapon?.id);
  const { tuning, applied, unknown } = applyAdjustments({ intensity: args.intensity ?? setting.intensity ?? 1, tempo: args.tempo ?? setting.tempo ?? 1 }, args.adjustments ?? []);
  if (unknown.length) throw new ToolError('invalid_argument', `Unknown adjustment(s): ${unknown.join(', ')}. Use ${ADJUSTMENT_WORDS}, or pass intensity / tempo numbers.`);
  return { ...(args.profileId ? { profileId: args.profileId } : {}), intensity: tuning.intensity, tempo: tuning.tempo, applied };
}

function header(r: ResolvedBaseline, applied: string[]) {
  return {
    profileId: r.profileId,
    profileName: r.profileName,
    source: r.source,
    intensity: r.tuning.intensity,
    tempo: r.tuning.tempo,
    ...(applied.length ? { adjustments: applied } : {}),
    ...(r.fallbackFrom ? { note: `assigned profile "${r.fallbackFrom}" no longer exists: using ${r.profileId}` } : {}),
  };
}

function compactMove(ev: MoveEvaluation, verbose: boolean) {
  return {
    moveId: ev.moveId,
    name: ev.moveName,
    role: ev.role,
    roleSource: ev.roleSource,
    counts: ev.counts,
    ...compactEvaluation(ev, verbose),
    ...(ev.note ? { note: ev.note } : {}),
  };
}

/** One line per failing / missing metric: "hitstun 12f [14, 32] → +2". */
function shortIssues(ev: { metrics: MoveEvaluation['metrics'] }, status: 'fail' | 'missing'): string[] {
  return ev.metrics.filter((m) => m.status === status).map((m) => (status === 'fail' && m.delta ? `${metricLine(m)} → ${m.delta > 0 ? '+' : ''}${m.delta}` : metricLine(m)));
}

function compactRoute(r: RouteEvaluation, verbose: boolean) {
  const { failing, missing, passed, notApplicable } = compactEvaluation(r, verbose);
  return {
    verdict: r.overall,
    routeVerdict: r.verdict,
    routeId: r.routeId,
    name: r.name,
    moveIds: r.moveIds,
    realTicks: r.realTicks,
    failing,
    missing,
    passed,
    notApplicable,
    links: r.links.map((l) => `${l.from}→${l.to} ${l.label}`),
    steps: r.steps.map((s) =>
      verbose
        ? compactMove(s, true)
        : { moveId: s.moveId, role: s.role, verdict: s.verdict, failing: shortIssues(s, 'fail'), missing: s.missing },
    ),
  };
}

// ------------------------------------------------------------------------------------ read

const listProfilesTool = defineTool({
  name: 'baseline_list_profiles',
  title: 'List baseline profiles and weapon assignments',
  description:
    'The target tables an evaluation can use: the built-in default_light / default_medium / default_heavy (twin daggers → light; katana, straight sword, spear, custom → medium; greatsword → heavy) plus stored custom / reference profiles. ' +
    'Per weapon: its default class, the assigned profile, intensity and tempo (1 = as tabled). Also lists the named adjustments (designer words → intensity / tempo deltas) and the roles (opener, followup, heavy, launcher, finisher, multi).',
  input: {},
  readOnly: true,
  handler: (_args, ctx) => {
    const p = ctx.session.project;
    return {
      profiles: listProfiles(p).map((x) => ({
        id: x.id,
        name: x.name,
        source: x.source,
        ...(x.inherits ? { inherits: x.inherits } : {}),
        roles: Object.keys(x.roles),
        ...(x.description ? { description: x.description } : {}),
      })),
      weapons: p.weapons.map((w) => {
        const r = resolveBaseline(p, w);
        return { weaponId: w.id, name: w.name, category: w.category, defaultClass: weaponClass(w), profileId: r.profileId, intensity: r.tuning.intensity, tempo: r.tuning.tempo, assigned: !!p.baseline?.weapons?.[w.id] };
      }),
      adjustments: BASELINE_ADJUSTMENTS.map((a) => ({ id: a.id, intensity: a.intensity, tempo: a.tempo, words: a.words })),
      roles: BASELINE_ROLES,
    };
  },
});

const getTargetsTool = defineTool({
  name: 'baseline_get_targets',
  title: 'Read the target ranges of a profile',
  description:
    'The effective target ranges [min, max] (null = open) a weapon / profile is held to, after inheritance and the intensity / tempo knobs. Per role: startup, active (per contact), recovery, total (frames), hitstopAttacker / hitstopVictim (resolved frames), hitstopSplit (victim − attacker), hitstun, blockstun, ' +
    'advantageOnHit (after the earliest cancel; outright for launcher / finisher), advantageOnBlock (end of move), hitConfirm (ticks, on_hit follow-ups), knockback (m), reactionTypes, realTicks (ticks incl. hitstop / slow-mo), hitShake (m), cueSwing / cueImpact / cueShake (cue intensity), cueAccent (count of accent cue kinds on hit). ' +
    'route: hitstopRise / hitstopPeak (stop ticks of the last attack vs the first / the max earlier), damageRise (ratio last / first), reactionPeak, requireTrueCombos, ticksPerAttack.',
  input: {
    weaponId: z.string().optional().describe('Weapon whose assigned profile and knobs to use. Default: the active weapon.'),
    roles: z.array(ROLE).optional().describe('Only these roles. Default: all.'),
    ...tuningArgs,
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const weapon = requireWeapon(p, args.weaponId);
    const o = overrideOf(p, weapon, args);
    const r = resolveBaseline(p, weapon, o);
    const roles = Object.fromEntries(Object.entries(r.profile.roles).filter(([role]) => !args.roles || args.roles.includes(role as BaselineRole)));
    return { weaponId: weapon.id, ...header(r, o.applied), roles, route: r.profile.route ?? null };
  },
});

const planTool = defineTool({
  name: 'baseline_plan',
  title: 'Draft a target sheet for a brief',
  description:
    'Turns a brief ("greatsword, heavy, 3 hits, last one knocks down") into a target sheet per hit: role (1 hit → heavy; n hits → opener, followup…, ender: finisher / launcher), the feel recipe and recipeIntensity to apply (apply it with move_recipe), every target range, ' +
    'and suggested values (frame data mid-range; hitstop / hitstun / knockback / shake from the recipe scaled to the class and intensity, clamped into range, hitstop escalating along the string). links: the tick budget for each TRUE COMBO. Start from this, then evaluate with baseline_evaluate_move / _route.',
  input: {
    hits: z.number().int().min(1).max(12).describe('Number of hits (moves) in the string.'),
    ending: z.enum(['flinch', 'stagger', 'launch', 'knockdown']).optional().describe('How the last hit ends. Default: knockdown (n ≥ 2 hits) / stagger (1 hit).'),
    weaponId: z.string().optional().describe('Weapon whose profile / knobs to use. Default: the active weapon, unless weightClass is given.'),
    weightClass: z.enum(BASELINE_WEIGHT_CLASSES as unknown as ['light', 'medium', 'heavy']).optional().describe('Plan for a default class instead of a weapon (light | medium | heavy).'),
    ...tuningArgs,
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const weapon = args.weightClass ? null : requireWeapon(p, args.weaponId);
    const o = overrideOf(p, weapon, { ...args, profileId: args.profileId ?? (args.weightClass ? DEFAULT_PROFILE_IDS[args.weightClass] : undefined) });
    const r = resolveBaseline(p, weapon, o);
    return { ...(weapon ? { weaponId: weapon.id } : {}), ...header(r, o.applied), ...planBaseline(r, { hits: args.hits, ending: args.ending }) };
  },
});

const verboseArg = { verbose: z.boolean().optional().describe('Also return passing metrics with their ranges / notes (default: one-line strings).') };
const humanArg = { humanReactionFrames: z.number().int().min(1).max(60).optional().describe('Hit-confirm minimum in frames. Default 13 (Lab default).') };

const evaluateMoveTool = defineTool({
  name: 'baseline_evaluate_move',
  title: 'Evaluate a move against the baseline',
  description:
    'Holds one move against its weapon\'s profile in its role (inferred: explicit role > name (launcher / finisher / heavy words) > ≥2 contacts = multi > route position > damage; override with role). ' +
    'verdict: pass | fail (a metric is out of range) | incomplete (v3 data missing, e.g. no hit reaction: advantage is never invented) | n/a (the move cannot hit). ' +
    'failing[]: {metric, value, min, max, delta (add this to value to reach the range), fix (what to change, by how much), fields (authored MoveData paths)}; missing[]: what to author; passed: one-liners. ' +
    'Values are the shared-lib numbers with predicted contacts (= inspector badges, route panel, validator).',
  input: {
    moveId: z.string().describe('Move to evaluate.'),
    role: ROLE.optional().describe('Evaluate in this role instead of the inferred one.'),
    ...tuningArgs,
    ...humanArg,
    ...verboseArg,
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const { weapon, move } = requireMove(p, args.moveId);
    const o = overrideOf(p, weapon, args);
    const r = resolveBaseline(p, weapon, o);
    const inf = inferMoveRole(weapon, move, p.baseline?.moveRoles);
    const ev = evaluateMoveAgainst(move, args.role ?? inf.role, r, {
      feel: resolveFeelOptions(p),
      humanReactionFrames: args.humanReactionFrames,
      roleSource: args.role ? 'override' : inf.source,
    });
    return { ...header(r, o.applied), ...compactMove(ev, !!args.verbose) };
  },
});

const evaluateRouteTool = defineTool({
  name: 'baseline_evaluate_route',
  title: 'Evaluate a combo route against the baseline',
  description:
    'A combo route (routeId) or ad-hoc chain (moveIds) of one weapon: route metrics (links: every attack → attack link a TRUE COMBO; hitstopRise / hitstopPeak: the last attack stops longer than the first and at least as long as any earlier; damageRise; reactionPeak for a heavy / launcher / finisher ender; ticksPerAttack) ' +
    'plus every step against its own role. verdict = route metrics AND steps; routeVerdict = route metrics only. Same real time as the route panel. Default: the weapon\'s first route.',
  input: {
    weaponId: z.string().optional().describe('Weapon. Default: the active weapon.'),
    routeId: z.string().optional().describe('Stored route id.'),
    moveIds: z.array(z.string()).optional().describe('Ad-hoc chain instead of a stored route.'),
    ...tuningArgs,
    ...humanArg,
    ...verboseArg,
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const weapon = requireWeapon(p, args.weaponId);
    const o = overrideOf(p, weapon, args);
    let routeId = args.routeId;
    if (!routeId && !args.moveIds?.length) {
      routeId = weapon.comboRoutes[0]?.id;
      if (!routeId) throw new ToolError('invalid_argument', `Weapon ${weapon.id} has no stored route: pass moveIds.`);
    }
    if (routeId && !weapon.comboRoutes.some((r) => r.id === routeId))
      throw new ToolError('not_found', `Route "${routeId}" is not a route of ${weapon.id}. Routes: ${weapon.comboRoutes.map((r) => r.id).join(', ') || '(none)'}.`);
    const missing = (args.moveIds ?? []).filter((id) => !weapon.moves.some((m) => m.id === id));
    if (!routeId && missing.length) throw new ToolError('not_found', `Not moves of ${weapon.id}: ${missing.join(', ')}.`);
    const ev = evaluateRoute(p, weapon.id, { ...o, routeId, moveIds: args.moveIds, humanReactionFrames: args.humanReactionFrames });
    return { weaponId: weapon.id, ...header(resolveBaseline(p, weapon, o), o.applied), ...compactRoute(ev, !!args.verbose) };
  },
});

const evaluateWeaponTool = defineTool({
  name: 'baseline_evaluate_weapon',
  title: 'Evaluate every move and route of a weapon',
  description:
    'Scorecard of a weapon against its profile: verdict, counts of moves / routes per verdict, and per move {moveId, role, verdict, failing ("metric value [min, max] → delta"), missing} and per route {routeId, verdict, failing}. Drill down with baseline_evaluate_move / _route.',
  input: {
    weaponId: z.string().optional().describe('Weapon. Default: the active weapon.'),
    ...tuningArgs,
    ...humanArg,
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const weapon = requireWeapon(p, args.weaponId);
    const o = overrideOf(p, weapon, args);
    const ev = evaluateWeapon(p, weapon.id, { ...o, humanReactionFrames: args.humanReactionFrames });
    return {
      weaponId: weapon.id,
      ...header(resolveBaseline(p, weapon, o), o.applied),
      verdict: ev.verdict,
      summary: ev.summary,
      moves: ev.moves.map((m) => ({ moveId: m.moveId, name: m.moveName, role: m.role, verdict: m.verdict, failing: shortIssues(m, 'fail'), missing: m.missing })),
      routes: ev.routes.map((r) => ({
        routeId: r.routeId,
        name: r.name,
        verdict: r.overall,
        failing: shortIssues(r, 'fail'),
        missing: r.missing,
        failingSteps: r.steps.filter((s) => s.verdict === 'fail').map((s) => s.moveId),
      })),
    };
  },
});

// ------------------------------------------------------------------------------------ write

const assignTool = defineTool({
  name: 'baseline_assign',
  title: 'Assign profile / intensity / tempo / move roles',
  description:
    'Stores on the project (one undo step): a weapon\'s profile (null = back to its category default), intensity and tempo (null = 1; adjustments are applied relative to the stored values, e.g. ["heavier"] → intensity +0.25, tempo −0.1), and explicit move roles (role null = infer again). ' +
    'Use when the designer\'s words should persist ("this greatsword should feel heavier") or a role cannot be inferred. Returns the resulting setting and revision.',
  input: {
    weaponId: z.string().optional().describe('Weapon to configure. Default: the active weapon.'),
    profileId: z.string().nullable().optional().describe('Profile id to hold the weapon to; null = its default class.'),
    intensity: z.number().min(0.5).max(1.5).nullable().optional().describe('Weight / impact knob; null = 1.'),
    tempo: z.number().min(0.5).max(1.5).nullable().optional().describe('Tempo knob (> 1 snappier); null = 1.'),
    adjustments: tuningArgs.adjustments,
    moveRoles: z
      .array(z.object({ moveId: z.string().describe('Move id.'), role: ROLE.nullable().describe('Role, or null to infer it again.') }))
      .optional()
      .describe('Explicit roles of moves (any weapon).'),
  },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const weapon = requireWeapon(p, args.weaponId);
    if (args.profileId) requireProfileId(p, args.profileId);
    for (const r of args.moveRoles ?? []) requireMove(p, r.moveId);
    const setting = weaponSetting(p, weapon.id);
    const base = { intensity: args.intensity === null ? 1 : (args.intensity ?? setting.intensity ?? 1), tempo: args.tempo === null ? 1 : (args.tempo ?? setting.tempo ?? 1) };
    const { tuning, applied, unknown } = applyAdjustments(base, args.adjustments ?? []);
    if (unknown.length) throw new ToolError('invalid_argument', `Unknown adjustment(s): ${unknown.join(', ')}. Use ${ADJUSTMENT_WORDS}.`);
    const touchTuning = args.intensity !== undefined || args.tempo !== undefined || applied.length > 0;
    ctx.session.mutate('Baseline: assign', (d) => {
      if (args.profileId !== undefined || touchTuning)
        setWeaponBaseline(d, weapon.id, {
          ...(args.profileId !== undefined ? { profileId: args.profileId } : {}),
          ...(touchTuning ? { intensity: tuning.intensity, tempo: tuning.tempo } : {}),
        });
      for (const r of args.moveRoles ?? []) setMoveRole(d, r.moveId, r.role);
    });
    const after = ctx.session.project;
    const r = resolveBaseline(after, after.weapons.find((w) => w.id === weapon.id));
    return {
      ...revisionOf(ctx),
      weaponId: weapon.id,
      profileId: r.profileId,
      intensity: r.tuning.intensity,
      tempo: r.tuning.tempo,
      ...(applied.length ? { adjustments: applied } : {}),
      moveRoles: after.baseline?.moveRoles ?? {},
    };
  },
});

const importReferenceTool = defineTool({
  name: 'baseline_import_reference',
  title: 'Import measured values of a reference game',
  description:
    `Builds a "reference" profile from measured moves and stores it on the project (format ${REFERENCE_FORMAT}). Give either path (a JSON file) or data (the object). ` +
    '{name, game?, unit: "frames" | "seconds", fps (of the measurement, frames only; default 60), inherits? (light | medium | heavy: unmeasured metrics come from that default class), toleranceFrames? (2), tolerancePct? (15), moves: [{name?, role, startup?, active?, recovery?, total?, hitstop? | hitstopAttacker? / hitstopVictim?, hitstun?, blockstun?, advantageOnHit?, advantageOnBlock?, realDuration?, knockbackMeters?, reaction?}]}. ' +
    'Times are converted to 60 Hz frames (seconds × 60; frames × 60 / fps); each role\'s range = [min − tol, max + tol] over its measured moves, tol = max(toleranceFrames, |v| × pct). ' +
    'assignToWeaponId stores it as that weapon\'s profile. replace=true overwrites a stored profile with the same generated id instead of adding a suffix.',
  input: {
    path: z.string().optional().describe('JSON file with the measurements (resolved against the server cwd).'),
    data: z.record(z.string(), z.unknown()).optional().describe('The measurements as an object (instead of path).'),
    assignToWeaponId: z.string().optional().describe('Also make it this weapon\'s profile.'),
    replace: z.boolean().optional().describe('Overwrite an existing profile with the same id (default: add a numbered copy).'),
  },
  handler: async (args, ctx) => {
    if (!args.path === !args.data) throw new ToolError('invalid_argument', 'Pass exactly one of path or data.');
    let raw: unknown = args.data;
    if (args.path) {
      const file = ctx.resolvePath(args.path);
      try {
        raw = JSON.parse(await readFile(file, 'utf8'));
      } catch (e) {
        throw new ToolError('io_error', `Cannot read ${file} as JSON: ${(e as Error).message}`);
      }
    }
    const p = ctx.session.project;
    if (args.assignToWeaponId) requireWeapon(p, args.assignToWeaponId);
    const taken = args.replace ? [] : (p.baseline?.profiles ?? []).map((x) => x.id);
    const res = buildReferenceProfile(raw, taken);
    if (!res.ok) throw new ToolError('invalid_argument', `${res.error}. Expected format: see this tool's description.`);
    const stored = ctx.session.mutate('Baseline: import reference', (d) => {
      const s = upsertProfile(d, res.profile);
      if (args.assignToWeaponId) setWeaponBaseline(d, args.assignToWeaponId, { profileId: s.id });
      return s;
    });
    return {
      ...revisionOf(ctx),
      profileId: stored.id,
      name: stored.name,
      ...(stored.inherits ? { inherits: stored.inherits } : {}),
      samples: stored.reference?.samples ?? {},
      roles: stored.roles,
      ...(args.assignToWeaponId ? { assignedTo: args.assignToWeaponId } : {}),
      warnings: res.warnings,
    };
  },
});

const removeProfileTool = defineTool({
  name: 'baseline_remove_profile',
  title: 'Remove a stored baseline profile',
  description: 'Deletes a stored custom / reference profile; weapons assigned to it go back to their category default. The built-in default_* profiles cannot be removed.',
  input: { profileId: z.string().describe('Stored profile id.') },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    if (!p.baseline?.profiles?.some((x) => x.id === args.profileId))
      throw new ToolError('not_found', `No stored profile "${args.profileId}". Stored: ${(p.baseline?.profiles ?? []).map((x) => x.id).join(', ') || '(none)'}.`);
    ctx.session.mutate('Baseline: remove profile', (d) => void removeProfile(d, args.profileId));
    return { ...revisionOf(ctx), removed: args.profileId };
  },
});

export const tools: ToolModule = [
  listProfilesTool,
  getTargetsTool,
  planTool,
  evaluateMoveTool,
  evaluateRouteTool,
  evaluateWeaponTool,
  assignTool,
  importReferenceTool,
  removeProfileTool,
];
