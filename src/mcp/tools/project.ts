/**
 * Project tools: new / open / save, a compact summary, reading one entity as JSON, undo / redo.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { PROJECT_PRESETS, getPresetById } from '../../data/presets/defaultPresets';
import { findEnemy, findWeapon } from '../../lib/combatMath';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { ToolError, defineTool, type ToolModule } from '../toolkit';
import { McpStudioSession, asMcpSession } from '../session';
import { analysisContext, moveDigest, CONTACT_BASIS_NOTE } from '../analysis';
import { requireMove } from '../lookup';
import type { CombatProject } from '../../types/combat';

const PRESET_IDS = PROJECT_PRESETS.map((p) => p.id) as [string, ...string[]];
const PRESET_LIST = PROJECT_PRESETS.map((p) => `${p.id} (${p.name})`).join(', ');

/** Compact project overview: weapons with one key-data row per move, routes, enemies, player, feel options. */
export function projectSummary(project: CombatProject, opts: { weaponId?: string; includeMoves?: boolean; includeEnemies?: boolean } = {}) {
  const ctx = analysisContext(project);
  const weapons = project.weapons
    .filter((w) => !opts.weaponId || w.id === opts.weaponId)
    .map((w) => ({
      id: w.id,
      name: w.name,
      category: w.category,
      moveCount: w.moves.length,
      ...(opts.includeMoves === false ? { moveIds: w.moves.map((m) => m.id) } : { moves: w.moves.map((m) => moveDigest(m, ctx)) }),
      routes: w.comboRoutes.map((r) => ({ id: r.id, name: r.name, moveIds: r.moveIds })),
    }));
  const feel = resolveFeelOptions(project);
  return {
    name: project.name,
    schemaVersion: project.version,
    activeWeaponId: project.activeWeaponId,
    activeEnemyId: project.activeEnemyId,
    player: project.player,
    feelOptions: { ...feel, authored: !!project.feelOptions },
    playerHurtboxes: project.playerHurtboxes?.length ?? 0,
    weapons,
    enemies:
      opts.includeEnemies === false
        ? undefined
        : project.enemies.map((e) => ({
            id: e.id,
            name: e.name,
            tier: e.tier,
            maxHp: e.maxHp,
            maxPoise: e.maxPoise,
            poiseRegenPerSec: e.poiseRegenPerSec,
            defense: e.defense,
            attackCadenceSec: e.attackCadenceSec,
            patterns: (e.patterns ?? []).map((p) => p.id),
            hurtboxes: e.hurtboxes?.length ?? 0,
          })),
    note: `Move rows: damage / poise vs enemy ${ctx.enemy?.id ?? '—'} with player stats; advantage, hit confirm, realTicks as the inspector badges (${CONTACT_BASIS_NOTE}).`,
  };
}

function sessionInfo(session: { revision: number; projectPath: string | null }, extra?: { dirty?: boolean }) {
  return { revision: session.revision, path: session.projectPath, ...(extra ?? {}) };
}

export const tools: ToolModule = [
  defineTool({
    name: 'project_new',
    title: 'New project',
    description:
      `Replaces the session's project with a fresh one built from a preset (undo history is cleared; unsaved changes are lost, save first with project_save). Presets: ${PRESET_LIST}. ` +
      'soulslike_sample and the three *_only presets are pre-v3 data (no authored hitstop / reactions); feel_showcase is the worked example of every v3 hit-feel field; blank_project = one default weapon with one 40-frame attack + a training dummy. ' +
      'Returns the project summary (same as project_summary). Next: edit with move_create / move_update, inspect with analyze_move.',
    input: {
      preset: z.enum(PRESET_IDS).optional().describe('Preset id. Default blank_project.'),
      name: z.string().min(1).optional().describe('Project name. Default: the preset name.'),
    },
    handler: (args, ctx) => {
      const preset = getPresetById(args.preset ?? 'blank_project');
      if (!preset) throw new ToolError('invalid_argument', `Unknown preset. Use one of: ${PRESET_LIST}.`);
      const project = preset.build();
      if (args.name) project.name = args.name;
      ctx.session.load(project, null);
      return { ...sessionInfo(ctx.session), preset: preset.id, summary: projectSummary(ctx.session.project) };
    },
  }),
  defineTool({
    name: 'project_open',
    title: 'Open project file',
    description:
      'Loads a CombatForge project JSON file (the web app\'s Save / Load format, *.combatforge.json) into the session, replacing the current project and clearing undo history. ' +
      'Older files (schema v1 / v2) are migrated to v3 exactly like the web app does; unknown fields are dropped and values are clamped by the same sanitizer. ' +
      'Returns migratedFrom (1 / 2, absent when the file was v3), sanitizer warnings and the project summary.',
    input: {
      path: z.string().min(1).describe('File path; relative paths resolve against the server working directory.'),
    },
    handler: async (args, ctx) => {
      const path = ctx.resolvePath(args.path);
      let text: string;
      try {
        text = await readFile(path, 'utf8');
      } catch (e) {
        throw new ToolError('io_error', `Cannot read ${path}: ${(e as Error).message}. Check the path.`);
      }
      const res = McpStudioSession.parse(text);
      if (!res.ok) throw new ToolError('invalid_file', `${path} is not a usable project: ${res.error}`);
      ctx.session.load(res.project, path);
      return {
        ...sessionInfo(ctx.session),
        migratedFrom: res.migratedFrom ?? null,
        warnings: res.warnings,
        summary: projectSummary(ctx.session.project),
      };
    },
  }),
  defineTool({
    name: 'project_save',
    title: 'Save project file',
    description:
      'Writes the session project as JSON, byte-for-byte what the web app\'s Save produces (loadable by its Load). ' +
      'Without path it overwrites the file the project was opened from / last saved to; a new project needs a path. Parent folders are created. Returns the absolute path and size in bytes.',
    input: {
      path: z.string().min(1).optional().describe('Target file (e.g. out/greatsword.combatforge.json). Default: the current project path.'),
    },
    handler: async (args, ctx) => {
      const target = args.path ? ctx.resolvePath(args.path) : ctx.session.projectPath;
      if (!target) throw new ToolError('no_path', 'This project has never been saved: pass path (e.g. "my_project.combatforge.json").');
      const own = asMcpSession(ctx.session);
      const text = own ? own.serialize() : JSON.stringify(ctx.session.project, null, 2);
      try {
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, text, 'utf8');
      } catch (e) {
        throw new ToolError('io_error', `Cannot write ${target}: ${(e as Error).message}`);
      }
      own?.markSaved(target);
      return { path: target, bytes: Buffer.byteLength(text, 'utf8'), revision: ctx.session.revision };
    },
  }),
  defineTool({
    name: 'project_summary',
    title: 'Project summary',
    description:
      'Compact overview to orient yourself and get ids: every weapon with one row per move (id, name, motion, totalFrames, startup = first contact frame, active / recovery phase lengths, hits, damage, poise, stamina, ' +
      'hitstop "attacker/victim mode" or "N legacy", reaction "type hitstun/blockstun" or null, onHit / onBlock advantage in frames (null = no authored reaction), onHitCancel, hitConfirm window ticks, realTicks = real 60 Hz ticks incl. hitstop, earliest attack / dodge cancel frame, links "input->targetMoveId"), ' +
      'combo routes, enemies (hp, poise, defense, pattern ids), player stats and feel options. All frames / ticks are 60 Hz. Use project_get for the full JSON of one entity, analyze_move for every number of one move.',
    input: {
      weaponId: z.string().optional().describe('Only this weapon. Default: all weapons.'),
      includeMoves: z.boolean().optional().describe('false = only move ids per weapon (cheaper). Default true.'),
      includeEnemies: z.boolean().optional().describe('false = omit the enemy list. Default true.'),
    },
    readOnly: true,
    handler: (args, ctx) => {
      const own = asMcpSession(ctx.session);
      return { ...sessionInfo(ctx.session, { dirty: own?.dirty }), ...projectSummary(ctx.session.project, args) };
    },
  }),
  defineTool({
    name: 'project_get',
    title: 'Read one entity as JSON',
    description:
      'Returns the stored JSON of one entity, exactly as it is in the project file: kind=move (full MoveData incl. every v3 field), weapon (header + routes + move ids; set includeMoves for full moves), enemy (incl. patterns, hurtboxes), settings (name, player stats + guard, feelOptions, playerHurtboxes). ' +
      'Read a move before a large move_update so you patch the right ids.',
    input: {
      kind: z.enum(['move', 'weapon', 'enemy', 'settings']).describe('What to read.'),
      id: z.string().optional().describe('Id of the move / weapon / enemy (not needed for settings; weapon / enemy default to the active one).'),
      includeMoves: z.boolean().optional().describe('kind=weapon: inline the full moves. Default false.'),
    },
    readOnly: true,
    handler: (args, ctx) => {
      const p = ctx.session.project;
      switch (args.kind) {
        case 'move': {
          if (!args.id) throw new ToolError('invalid_argument', 'kind=move needs id (a move id from project_summary).');
          const { weapon, move } = requireMove(p, args.id);
          return { weaponId: weapon.id, move };
        }
        case 'weapon': {
          const w = findWeapon(p, args.id ?? p.activeWeaponId);
          if (!w) throw new ToolError('not_found', `Weapon "${args.id}" does not exist. Call project_summary for ids.`);
          const { moves, ...header } = w;
          return args.includeMoves ? { weapon: w } : { weapon: { ...header, moves: moves.map((m) => ({ id: m.id, name: m.name })) } };
        }
        case 'enemy': {
          const e = findEnemy(p, args.id ?? p.activeEnemyId);
          if (!e) throw new ToolError('not_found', `Enemy "${args.id}" does not exist. Call project_summary for ids.`);
          return { enemy: e };
        }
        case 'settings':
          return { name: p.name, player: p.player, feelOptions: p.feelOptions ?? null, playerHurtboxes: p.playerHurtboxes ?? null };
      }
    },
  }),
  defineTool({
    name: 'project_history',
    title: 'Undo / redo',
    description:
      'Undo or redo whole tool edits (every mutating tool call is exactly one step; loading a project clears the history), or list the step labels. Returns how many steps were applied, the remaining labels and the revision.',
    input: {
      action: z.enum(['undo', 'redo', 'list']).describe('undo = revert the last edit, redo = re-apply an undone edit, list = only show the history.'),
      steps: z.number().int().min(1).max(50).optional().describe('How many steps to undo / redo. Default 1.'),
    },
    handler: (args, ctx) => {
      let applied = 0;
      const n = args.action === 'list' ? 0 : (args.steps ?? 1);
      for (let i = 0; i < n; i++) {
        const ok = args.action === 'undo' ? ctx.session.undo() : ctx.session.redo();
        if (!ok) break;
        applied++;
      }
      const own = asMcpSession(ctx.session);
      return { applied, revision: ctx.session.revision, history: own?.history ?? null };
    },
  }),
];
