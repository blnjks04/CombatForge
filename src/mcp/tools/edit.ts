/**
 * Editing tools: weapons, moves (create / update every field / delete / duplicate), combo links, routes, enemies and
 * patterns, project settings (player stats, guard, feel options, player hurtboxes).
 *
 * Every write goes through the file sanitizers (`normalizeMove`, `normalizeProject`, FEEL_LIMITS) and the store's
 * editing rules (`editRules.ts`); each result lists `adjustments` = what was clamped, dropped, defaulted or renamed.
 */
import { z } from 'zod';
import type { CombatProject, EnemyProfile, MoveData, PlayerStats } from '../../types/combat';
import { createEnemy, createEnemyPattern, createFeelOptions, createGuardSettings } from '../../lib/factories';
import { createId } from '../../lib/id';
import { findMove } from '../../lib/combatMath';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { enemyPatternProblem } from '../../features/exporters/validator';
import { nextRouteName } from '../../features/combos/graphLogic';
import { ToolError, defineTool, type ToolContext, type ToolModule } from '../toolkit';
import { requireEnemy, requireMove, requireWeapon } from '../lookup';
import { analysisContext, analyzeLink, analyzeRoute, moveDigest } from '../analysis';
import * as rules from '../editRules';
import { ITEM_COLLECTIONS, applyMovePatch, type ItemOp } from '../moveEdit';
import { collectProjectIds, sanitizeEnemy, sanitizeMove, sanitizeProjectSettings, sanitizeWeaponFields, type Adjustment, type ProjectSettings } from '../sanitize';
import { ENEMY_FIELDS_DOC, MOVE_FIELDS_DOC } from '../fieldDocs';

const json = z.record(z.string(), z.unknown());
const itemOp = z.object({
  collection: z.enum(ITEM_COLLECTIONS).describe('Which list of the move.'),
  op: z.enum(['add', 'update', 'remove']).describe('add = new item (value required; missing fields get the editor defaults), update = merge value into the item with `id` (null clears an optional field), remove = delete the item with `id`.'),
  id: z.string().optional().describe('Item id for update / remove.'),
  value: json.optional().describe('Item fields (see the MoveData field reference in move_create).'),
});

const invalid = (e: unknown): never => {
  if (e instanceof ToolError) throw e;
  throw new ToolError('invalid_argument', (e as Error).message);
};

/** Sanitizes `candidate` as the new version of `moveId`, writes it as one undo step, returns the report. */
function writeMove(ctx: ToolContext, moveId: string, candidate: MoveData, sent: unknown, label: string, extra: Adjustment[] = []) {
  let res;
  try {
    res = sanitizeMove(candidate, sent, ctx.session.project, { replacingMoveId: moveId, reportDefaults: false });
  } catch (e) {
    invalid(e);
  }
  const value = res!.value;
  ctx.session.mutate(label, (d) => rules.replaceMove(d, moveId, value));
  return { adjustments: [...extra, ...res!.adjustments] };
}

function digestOf(project: CombatProject, moveId: string) {
  const found = findMove(project, moveId);
  return found ? moveDigest(found.move, analysisContext(project)) : null;
}

// ----------------------------------------------------------------------------- weapons

const weaponFields = {
  name: z.string().optional().describe('Display name.'),
  category: z.enum(['greatsword', 'katana', 'twin_daggers', 'straight_sword', 'spear', 'custom']).optional().describe('Weapon class (used by the baseline tables and exporters).'),
  description: z.string().optional().describe('Free text.'),
  color: z.string().optional().describe('Accent hex color, e.g. "#f97316".'),
  bladeLength: z.number().optional().describe('Blade length in meters (viewport mesh / trail).'),
  dualWield: z.boolean().optional().describe('One copy in each hand.'),
};

const weaponEdit = defineTool({
  name: 'weapon_edit',
  title: 'Create / update / duplicate / delete a weapon',
  description:
    'action=create: a new weapon (with one default 40-frame "Light Attack 1" move like the web UI, or none with emptyMoves) that becomes the active weapon. ' +
    'action=update: change header fields (name, category, description, color, bladeLength, dualWield); moves and routes are edited with the move_ / route_ tools. ' +
    'action=duplicate: deep copy with fresh ids (links and routes inside the weapon are remapped). action=delete: refused for the last weapon. Returns weaponId, revision and adjustments.',
  input: {
    action: z.enum(['create', 'update', 'duplicate', 'delete']).describe('What to do.'),
    weaponId: z.string().optional().describe('Target weapon (update / duplicate / delete).'),
    fields: z.object(weaponFields).optional().describe('Header fields to set (create / update).'),
    emptyMoves: z.boolean().optional().describe('create: start without the default move. Default false.'),
  },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    if (args.action === 'create') {
      const sent = args.fields ?? {};
      const header = sanitizeWeaponFields({ id: createId('wpn'), name: 'New Weapon', category: 'custom', description: '', color: '#f97316', bladeLength: 1, dualWield: false, ...sent }, sent);
      const w = ctx.session.mutate('Add weapon', (d) => rules.addWeapon(d, { ...header.value, ...(args.emptyMoves ? { moves: [] } : {}) }));
      return { weaponId: w.id, moveIds: w.moves.map((m) => m.id), revision: ctx.session.revision, adjustments: header.adjustments };
    }
    const weapon = requireWeapon(p, args.weaponId);
    if (args.action === 'update') {
      const sent = args.fields ?? {};
      const { moves: _m, comboRoutes: _r, ...cur } = weapon;
      void _m;
      void _r;
      const header = sanitizeWeaponFields({ ...cur, ...sent, id: weapon.id }, sent);
      ctx.session.mutate('Edit weapon', (d) => {
        const w = rules.draftWeapon(d, weapon.id)!;
        rules.assignPatch(w, { ...header.value, id: weapon.id });
      });
      return { weaponId: weapon.id, revision: ctx.session.revision, adjustments: header.adjustments };
    }
    if (args.action === 'duplicate') {
      const copy = ctx.session.mutate('Duplicate weapon', (d) => rules.duplicateWeapon(d, weapon.id));
      return { weaponId: copy?.id ?? null, moveIds: copy?.moves.map((m) => m.id) ?? [], routeIds: copy?.comboRoutes.map((r) => r.id) ?? [], revision: ctx.session.revision };
    }
    const ok = ctx.session.mutate('Delete weapon', (d) => rules.removeWeapon(d, weapon.id));
    if (!ok) throw new ToolError('refused', 'The last weapon cannot be deleted. Create another weapon first.');
    return { deleted: weapon.id, revision: ctx.session.revision };
  },
});

// ----------------------------------------------------------------------------- moves

const moveCreate = defineTool({
  name: 'move_create',
  title: 'Create a move (full data) or duplicate one',
  description:
    'Adds a move to a weapon in ONE call with any fields, including every v3 hit-feel field. Fields you omit come from the web UI\'s "add move" template ' +
    '(40 frames: startup 0-11, active 12-17, recovery 18-39, attack_cancel 28-39, dodge_cancel 30-39, one blade hitbox 12-17, 40 dmg, 10 poise, 15 stamina, hitstopFrames 4); a list you pass (windows, hitboxes, ...) replaces the template\'s list. ' +
    'With duplicateOf the move is copied (fresh ids, inserted after the source) and `move` is applied to the copy as a patch (same rules as move_update). ' +
    'The data is sanitized like a loaded file (out-of-range values clamped, unknown fields / enums dropped, links to missing moves dropped, legacy ranges pulled into the move); `adjustments` lists every change. ' +
    'Returns moveId, revision, adjustments and `digest` (the move\'s key numbers, as project_summary rows). The new move becomes the active move. Next: analyze_move, move_recipe for hit feel, move_link to chain it. ' +
    MOVE_FIELDS_DOC,
  input: {
    weaponId: z.string().optional().describe('Weapon to add to. Default: the active weapon (duplicateOf: the source\'s weapon).'),
    move: json.optional().describe('MoveData fields (see the reference above). Ids may be omitted.'),
    duplicateOf: z.string().optional().describe('Copy this move id instead of starting from the template.'),
  },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    if (args.duplicateOf) {
      requireMove(p, args.duplicateOf);
      const copy = ctx.session.mutate('Duplicate move', (d) => rules.duplicateMove(d, args.duplicateOf!));
      if (!copy) throw new ToolError('not_found', `Move ${args.duplicateOf} does not exist.`);
      let adjustments: Adjustment[] = [];
      if (args.move && Object.keys(args.move).length) {
        const cur = requireMove(ctx.session.project, copy.id).move;
        const patched = applyMovePatch(cur, args.move, undefined);
        adjustments = writeMove(ctx, copy.id, patched.move, patched.sent, 'Edit move', patched.cleanup).adjustments;
      }
      return { moveId: copy.id, revision: ctx.session.revision, adjustments, digest: digestOf(ctx.session.project, copy.id) };
    }
    const weapon = requireWeapon(p, args.weaponId);
    const sent = args.move ?? {};
    const candidate = { ...rules.newMoveFor(weapon), ...sent } as MoveData;
    const extra: Adjustment[] = [];
    // Own windows but the template's hitbox: the hitbox follows the first active window (store addHitbox rule), so it
    // does not keep hitting on the template's frames 12-17.
    if (Array.isArray(sent.windows) && sent.hitboxes === undefined) {
      const active = (sent.windows as Partial<MoveData['windows'][number]>[]).find((w) => w?.type === 'active');
      if (active && Number.isFinite(active.startFrame) && Number.isFinite(active.endFrame)) {
        candidate.hitboxes = candidate.hitboxes.map((h) => ({ ...h, startFrame: active.startFrame!, endFrame: active.endFrame! }));
        extra.push({ path: 'hitboxes', note: `template hitbox aligned to the first active window ${active.startFrame}-${active.endFrame}` });
      } else {
        candidate.hitboxes = [];
        extra.push({ path: 'hitboxes', note: 'template hitbox dropped: the windows have no active window' });
      }
    }
    let res;
    try {
      res = sanitizeMove(candidate, sent, p, { reportDefaults: true });
    } catch (e) {
      invalid(e);
    }
    const value = res!.value;
    ctx.session.mutate('Add move', (d) => rules.addMove(d, weapon.id, value));
    return { moveId: value.id, weaponId: weapon.id, revision: ctx.session.revision, adjustments: [...extra, ...res!.adjustments], digest: digestOf(ctx.session.project, value.id) };
  },
});

const moveUpdate = defineTool({
  name: 'move_update',
  title: 'Change any field of a move',
  description:
    'Edits one move as ONE undo step. `patch` sets top-level fields (field reference: see move_create): scalars and lists are replaced; the v3 objects hitstop / hitReaction / charge / targeting (incl. targeting.warp) / clipBinding are MERGED into the current value ' +
    '(or into the default the editor writes when the feature is switched on, e.g. hitstop starts as attacker = victim = hitstopFrames, freeze, shake 0.04), so {"hitstop":{"victimFrames":10}} changes one number; null removes an optional field (back to the legacy behaviour, e.g. {"hitReaction":null}). ' +
    'totalFrames is applied like the inspector\'s Total frames field (non-destructive retime: ranges ending at the old last frame follow, others are clamped); to grow / shrink a phase use move_retime instead. ' +
    '`items` edits single list entries by id (add / update / remove a window, hitbox, link, cue, root motion segment, anim speed segment or hurtbox window); removing a hitbox also drops cue filters on it. ' +
    'Everything is sanitized like a loaded file; `adjustments` lists clamped / dropped values. Returns revision, createdIds (items added), adjustments and the updated digest.',
  input: {
    moveId: z.string().describe('Move to edit.'),
    patch: json.optional().describe('Top-level MoveData fields to set (null = remove an optional field).'),
    items: z.array(itemOp).max(100).optional().describe('Item operations, applied in order after the patch.'),
  },
  handler: (args, ctx) => {
    const { move } = requireMove(ctx.session.project, args.moveId);
    if (!args.patch && !args.items?.length) throw new ToolError('invalid_argument', 'Nothing to change: pass patch and / or items.');
    const patched = applyMovePatch(move, args.patch, args.items as ItemOp[] | undefined);
    const r = writeMove(ctx, move.id, patched.move, patched.sent, 'Edit move', patched.cleanup);
    return { moveId: move.id, revision: ctx.session.revision, createdIds: patched.createdIds, adjustments: r.adjustments, digest: digestOf(ctx.session.project, move.id) };
  },
});

const moveDelete = defineTool({
  name: 'move_delete',
  title: 'Delete a move',
  description:
    'Deletes a move like the web UI: links from other moves of the same weapon to it are removed and it is taken out of the weapon\'s combo routes. Returns the removed link ids (sourceMoveId/linkId) and the changed route ids.',
  input: { moveId: z.string().describe('Move to delete.') },
  handler: (args, ctx) => {
    requireMove(ctx.session.project, args.moveId);
    const r = ctx.session.mutate('Delete move', (d) => rules.removeMove(d, args.moveId));
    return { deleted: args.moveId, linksRemoved: r.linksRemoved, routesChanged: r.routesChanged, revision: ctx.session.revision };
  },
});

const moveLink = defineTool({
  name: 'move_link',
  title: 'Add / update / remove a combo link',
  description:
    'Combo link source → target (stored in the source move\'s nextCombos). add: refused when the source already has a link with the same target and input. update / remove: by linkId. ' +
    'cancelFrame = source frame replaced by target frame 0 (1..source totalFrames; absent = the first attack_cancel window start, dodge_cancel for input dodge, else the source\'s end); ' +
    'condition always|on_hit|on_whiff|on_block (AND the governing cancel window\'s own condition), blendFrames 0..30 (visual only), direction any|neutral|forward|back|left|right. null clears an optional field. ' +
    'Returns the link and its classification (the combo editor badge): kind true_combo (gap <= 0: the follow-up connects before the victim can act) | link_gap (gapFrames = ticks the victim is free) | no_hit (movement link) | unreachable | unknown (source has no hit reaction), with the tick numbers behind it (predicted contacts).',
  input: {
    action: z.enum(['add', 'update', 'remove']).describe('What to do.'),
    sourceMoveId: z.string().describe('Move the link starts from.'),
    linkId: z.string().optional().describe('Link id (update / remove).'),
    targetMoveId: z.string().optional().describe('Target move (add; update may retarget).'),
    input: z.enum(['light', 'heavy', 'dodge', 'jump', 'parry']).optional().describe('Input that takes the link. add default: light.'),
    cancelFrame: z.number().int().nullable().optional().describe('Explicit transition frame (null = derive from cancel windows).'),
    condition: z.enum(['always', 'on_hit', 'on_whiff', 'on_block']).nullable().optional().describe('When the link may be taken (null = always).'),
    blendFrames: z.number().int().nullable().optional().describe('Visual cross-fade frames 0..30 (null = 0).'),
    direction: z.enum(['any', 'neutral', 'forward', 'back', 'left', 'right']).nullable().optional().describe('Required stick direction (null = any).'),
  },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const { move: source } = requireMove(p, args.sourceMoveId);
    const v3: Record<string, unknown> = {};
    for (const k of ['cancelFrame', 'condition', 'blendFrames', 'direction', 'targetMoveId', 'input'] as const) if (args[k] !== undefined) v3[k] = args[k];
    if (args.action === 'remove') {
      if (!args.linkId) throw new ToolError('invalid_argument', 'remove needs linkId.');
      const ok = ctx.session.mutate('Delete combo link', (d) => rules.removeComboLink(d, source.id, args.linkId!));
      if (!ok) throw new ToolError('not_found', `Link ${args.linkId} is not a link of ${source.id}. Its links: ${source.nextCombos.map((l) => l.id).join(', ') || '(none)'}.`);
      return { removed: args.linkId, revision: ctx.session.revision };
    }
    let linkId = args.linkId;
    let candidate: MoveData;
    let sent: Record<string, unknown>;
    let cleanup: Adjustment[] = [];
    if (args.action === 'add') {
      if (!args.targetMoveId) throw new ToolError('invalid_argument', 'add needs targetMoveId.');
      requireMove(p, args.targetMoveId);
      const input = args.input ?? 'light';
      const dup = source.nextCombos.find((l) => l.targetMoveId === args.targetMoveId && l.input === input);
      if (dup) throw new ToolError('conflict', `${source.id} already links to ${args.targetMoveId} with input ${input} (link ${dup.id}). Use action=update with that linkId.`);
      const patched = applyMovePatch(source, undefined, [{ collection: 'nextCombos', op: 'add', value: { ...v3, input } }]);
      linkId = patched.createdIds[0];
      candidate = patched.move;
      sent = patched.sent;
    } else {
      if (!linkId) throw new ToolError('invalid_argument', 'update needs linkId.');
      if (args.targetMoveId) requireMove(p, args.targetMoveId);
      const patched = applyMovePatch(source, undefined, [{ collection: 'nextCombos', op: 'update', id: linkId, value: v3 }]);
      candidate = patched.move;
      sent = patched.sent;
      cleanup = patched.cleanup;
    }
    const r = writeMove(ctx, source.id, candidate, sent, args.action === 'add' ? 'Add combo link' : 'Edit combo link', cleanup);
    const after = requireMove(ctx.session.project, source.id).move;
    const link = after.nextCombos.find((l) => l.id === linkId);
    if (!link) return { linkId: null, revision: ctx.session.revision, adjustments: r.adjustments };
    const target = findMove(ctx.session.project, link.targetMoveId)?.move;
    return {
      link,
      revision: ctx.session.revision,
      adjustments: r.adjustments,
      classification: target ? analyzeLink(after, link, target, resolveFeelOptions(ctx.session.project)) : null,
    };
  },
});

// ----------------------------------------------------------------------------- routes

const routeEdit = defineTool({
  name: 'route_edit',
  title: 'Create / update / delete a combo route',
  description:
    'A combo route is a named, ordered chain of move ids inside one weapon (consecutive moves should be linked; Balance Sim loops it). create (name defaults to "Route N"), update (name and / or moveIds), delete. ' +
    'Returns the route and its analysis (same numbers as analyze_route: validity, broken link, totals incl. real time and true combos, per-step link class).',
  input: {
    action: z.enum(['create', 'update', 'delete']).describe('What to do.'),
    weaponId: z.string().optional().describe('Weapon of the route. Default: the active weapon.'),
    routeId: z.string().optional().describe('Route id (update / delete).'),
    name: z.string().optional().describe('Route name.'),
    moveIds: z.array(z.string()).optional().describe('Ordered move ids (moves of this weapon).'),
  },
  handler: (args, ctx) => {
    const weapon = requireWeapon(ctx.session.project, args.weaponId);
    const unknown = (args.moveIds ?? []).filter((id) => !weapon.moves.some((m) => m.id === id));
    if (unknown.length)
      throw new ToolError('not_found', `Not moves of ${weapon.id}: ${unknown.join(', ')}. Its moves: ${weapon.moves.map((m) => m.id).join(', ')}.`);
    if (args.action === 'create') {
      const name = args.name ?? nextRouteName(weapon);
      const route = ctx.session.mutate('Add combo route', (d) => rules.addRoute(d, weapon.id, name, args.moveIds ?? []))!;
      return routeResult(ctx, weapon.id, route.id);
    }
    if (!args.routeId || !weapon.comboRoutes.some((r) => r.id === args.routeId))
      throw new ToolError('not_found', `Route "${args.routeId}" is not a route of ${weapon.id}. Routes: ${weapon.comboRoutes.map((r) => r.id).join(', ') || '(none)'}.`);
    if (args.action === 'delete') {
      ctx.session.mutate('Delete combo route', (d) => rules.removeRoute(d, weapon.id, args.routeId!));
      return { deleted: args.routeId, revision: ctx.session.revision };
    }
    ctx.session.mutate('Edit combo route', (d) => {
      const r = rules.draftWeapon(d, weapon.id)!.comboRoutes.find((x) => x.id === args.routeId)!;
      if (args.name !== undefined) r.name = args.name;
      if (args.moveIds !== undefined) r.moveIds = [...args.moveIds];
    });
    return routeResult(ctx, weapon.id, args.routeId);
  },
});

function routeResult(ctx: ToolContext, weaponId: string, routeId: string) {
  const p = ctx.session.project;
  const w = requireWeapon(p, weaponId);
  const route = w.comboRoutes.find((r) => r.id === routeId)!;
  const enemy = requireEnemy(p, null);
  return { route, revision: ctx.session.revision, analysis: analyzeRoute(w, route.moveIds, p, enemy) };
}

// ----------------------------------------------------------------------------- enemies

const enemyEdit = defineTool({
  name: 'enemy_edit',
  title: 'Create / update / duplicate / delete an enemy and its attack patterns',
  description:
    'Enemies are the Balance Sim dummy and the Duel Arena opponents. create (starts from the web UI default: 500 HP, 50 poise, defense 20, "Enemy N"; becomes the active enemy), update (patch fields; lists replace), duplicate (fresh pattern / hurtbox ids), delete (refused for the last enemy). ' +
    '`patternOps` add / update / remove single attack patterns by id (new patterns start from the editor default: 60 frames, active 24-29, parry 20-27, 50 damage). ' +
    'Sanitized with the file rules; `adjustments` lists changes; `patternProblems` lists frame-order problems the validator would report. ' +
    ENEMY_FIELDS_DOC,
  input: {
    action: z.enum(['create', 'update', 'duplicate', 'delete']).describe('What to do.'),
    enemyId: z.string().optional().describe('Target enemy (update / duplicate / delete).'),
    patch: json.optional().describe('EnemyProfile fields to set (null removes an optional field such as hurtboxes).'),
    patternOps: z
      .array(
        z.object({
          op: z.enum(['add', 'update', 'remove']).describe('add needs value; update merges value; remove deletes.'),
          id: z.string().optional().describe('Pattern id (update / remove).'),
          value: json.optional().describe('Pattern fields.'),
        }),
      )
      .max(50)
      .optional()
      .describe('Single pattern edits, applied after patch.'),
  },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    if (args.action === 'duplicate' || args.action === 'delete') {
      const e = requireEnemy(p, args.enemyId);
      if (args.action === 'duplicate') {
        const copy = ctx.session.mutate('Duplicate enemy', (d) => rules.duplicateEnemy(d, e.id));
        return { enemyId: copy?.id ?? null, revision: ctx.session.revision };
      }
      const ok = ctx.session.mutate('Delete enemy', (d) => rules.removeEnemy(d, e.id));
      if (!ok) throw new ToolError('refused', 'The last enemy cannot be deleted. Create another enemy first.');
      return { deleted: e.id, revision: ctx.session.revision };
    }
    const base: EnemyProfile =
      args.action === 'create'
        ? createEnemy({ name: `Enemy ${p.enemies.length + 1}` })
        : (JSON.parse(JSON.stringify(requireEnemy(p, args.enemyId))) as EnemyProfile);
    const cand = base as unknown as Record<string, unknown>;
    const sent: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(args.patch ?? {})) {
      if (k === 'id' || v === undefined) continue;
      if (v === null) delete cand[k];
      else {
        cand[k] = v;
        sent[k] = v;
      }
    }
    const patterns = [...(base.patterns ?? [])] as unknown as Record<string, unknown>[];
    const taken = collectProjectIds(p);
    const sentPatterns: Record<string, unknown>[] = [];
    const createdIds: string[] = [];
    for (const op of args.patternOps ?? []) {
      if (op.op === 'add') {
        if (!op.value) throw new ToolError('invalid_argument', 'patternOps add needs value.');
        const pat = { ...createEnemyPattern(), ...op.value } as Record<string, unknown>;
        if (typeof pat.id !== 'string' || taken.has(pat.id) || patterns.some((x) => x.id === pat.id)) pat.id = createId('pat');
        patterns.push(pat);
        createdIds.push(pat.id as string);
        sentPatterns.push({ ...op.value, id: pat.id });
        continue;
      }
      const idx = patterns.findIndex((x) => x.id === op.id);
      if (idx < 0) throw new ToolError('not_found', `Pattern ${op.id} is not a pattern of ${base.id}. Patterns: ${patterns.map((x) => x.id).join(', ') || '(none)'}.`);
      if (op.op === 'remove') patterns.splice(idx, 1);
      else {
        const next = { ...patterns[idx] };
        for (const [k, v] of Object.entries(op.value ?? {})) {
          if (k === 'id' || v === undefined) continue;
          if (v === null) delete next[k];
          else next[k] = v;
        }
        patterns[idx] = next;
        sentPatterns.push({ ...(op.value ?? {}), id: op.id });
      }
    }
    if (args.patternOps?.length) {
      cand.patterns = patterns;
      if (sentPatterns.length) sent.patterns = [...((sent.patterns as unknown[]) ?? []), ...sentPatterns];
    }
    let res;
    try {
      res = sanitizeEnemy(cand, sent);
    } catch (e) {
      invalid(e);
    }
    const value = res!.value;
    if (args.action === 'create') ctx.session.mutate('Add enemy', (d) => rules.addEnemy(d, value));
    else
      ctx.session.mutate('Edit enemy', (d) => {
        const idx = d.enemies.findIndex((e) => e.id === value.id);
        d.enemies[idx] = value;
      });
    const patternProblems = (value.patterns ?? []).map((pt) => ({ patternId: pt.id, problem: enemyPatternProblem(pt) })).filter((x) => x.problem);
    return { enemyId: value.id, revision: ctx.session.revision, createdPatternIds: createdIds, adjustments: res!.adjustments, patternProblems };
  },
});

// ----------------------------------------------------------------------------- project settings

const projectUpdate = defineTool({
  name: 'project_update',
  title: 'Project name, player stats, guard, feel options, player hurtboxes',
  description:
    'Sets project-level data in one undo step. player: attackPower (% damage multiplier, 100 = baseline), maxStamina, staminaRegenPerSec, staminaRegenDelaySec, guard {stabilityPct 0..100 (guard stamina damage absorbed), chipDamagePct 0..100, startupFrames 0..60} (merged; null = no guard, the legacy behaviour). ' +
    'feelOptions {shakeScale, flashScale, hitstopScale, rumbleScale, slowMoScale} each 0..2 (1 = as authored; hitstopScale multiplies every hitstop length in every number), merged; null = all 1. ' +
    'playerHurtboxes: list of hurtbox volumes (null = the default body capsule). Returns revision and adjustments.',
  input: {
    name: z.string().min(1).optional().describe('Project name.'),
    player: json.optional().describe('PlayerStats fields to set (guard merges; guard: null removes it).'),
    feelOptions: json.nullable().optional().describe('FeelOptions fields to set (merged), or null to remove (= all 1).'),
    playerHurtboxes: z.array(json).nullable().optional().describe('Player body volumes, or null for the default capsule.'),
  },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const cur: ProjectSettings = JSON.parse(JSON.stringify({ name: p.name, player: p.player, feelOptions: p.feelOptions, playerHurtboxes: p.playerHurtboxes }));
    const sent: Record<string, unknown> = {};
    if (args.name !== undefined) cur.name = sent.name = args.name;
    if (args.player) {
      const player = { ...cur.player } as Record<string, unknown>;
      const sp: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(args.player)) {
        if (v === undefined) continue;
        if (k === 'guard') {
          if (v === null) delete player.guard;
          else if (typeof v === 'object') {
            player.guard = { ...(player.guard as object | undefined ?? createGuardSettings()), ...(v as object) };
            sp.guard = v;
          }
          continue;
        }
        if (v === null) continue;
        player[k] = sp[k] = v;
      }
      cur.player = player as unknown as PlayerStats;
      sent.player = sp;
    }
    if (args.feelOptions === null) delete cur.feelOptions;
    else if (args.feelOptions) {
      cur.feelOptions = { ...(cur.feelOptions ?? createFeelOptions()), ...(args.feelOptions as object) };
      sent.feelOptions = args.feelOptions;
    }
    if (args.playerHurtboxes === null) delete cur.playerHurtboxes;
    else if (args.playerHurtboxes) {
      const list = args.playerHurtboxes.map((h) => ({ ...h, id: typeof h.id === 'string' ? h.id : createId('hurt') }));
      cur.playerHurtboxes = list as never;
      sent.playerHurtboxes = list;
    }
    let res;
    try {
      res = sanitizeProjectSettings(cur, sent);
    } catch (e) {
      invalid(e);
    }
    const v = res!.value;
    ctx.session.mutate('Edit project settings', (d) => {
      d.name = v.name;
      d.player = v.player;
      if (v.feelOptions) d.feelOptions = v.feelOptions;
      else delete d.feelOptions;
      if (v.playerHurtboxes) d.playerHurtboxes = v.playerHurtboxes;
      else delete d.playerHurtboxes;
    });
    return { revision: ctx.session.revision, settings: v, adjustments: res!.adjustments };
  },
});

export const tools: ToolModule = [weaponEdit, moveCreate, moveUpdate, moveDelete, moveLink, routeEdit, enemyEdit, projectUpdate];
