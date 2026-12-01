/**
 * Test fixtures of the pipeline gate (used by src/lib/pipeline/*.test.ts and src/test/pipeline.*.test.ts only): build
 * a weapon from a brief with the ordinary MCP edit tools, the way the scripted agent of the acceptance run does.
 */
import { run } from '../../mcp/testUtil';
import type { McpStudioSession } from '../../mcp/session';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export async function newWeapon(s: McpStudioSession, name: string, category: string): Promise<string> {
  const w = await run(s, 'weapon_edit', { action: 'create', fields: { name, category }, emptyMoves: true });
  return w.weaponId;
}

/**
 * Authors the moves of a plan with the ordinary tools: windows from the suggested phase lengths, one blade hitbox on
 * the active frames, an on_hit attack_cancel right after the active frames on every hit but the last, the role's feel
 * recipe at the plan's intensity, then the plan's hitstop and reaction type; links (on_hit) and the route.
 */
export async function authorFromPlan(s: McpStudioSession, weaponId: string, plan: Json, names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const h of plan.hits) {
    const { startup: S, active: A, recovery: R } = h.suggested;
    const T = S + A + R;
    const last = h.index === plan.hits.length - 1;
    const windows: Json[] = [
      { type: 'startup', startFrame: 0, endFrame: S - 1 },
      { type: 'active', startFrame: S, endFrame: S + A - 1 },
      { type: 'recovery', startFrame: S + A, endFrame: T - 1 },
    ];
    if (!last) windows.push({ type: 'attack_cancel', startFrame: S + A, endFrame: Math.min(T - 1, S + A + 14), condition: 'on_hit' });
    const c = await run(s, 'move_create', {
      weaponId,
      move: {
        name: names[h.index],
        totalFrames: T,
        windows,
        baseDamage: 40 + h.index * 15,
        hitboxes: [{ name: 'blade', shape: 'capsule', startFrame: S, endFrame: S + A - 1, position: [0, 1, 1], rotation: [0, 0, 0], scale: [0.2, 1.4, 0] }],
      },
    });
    ids.push(c.moveId);
    await run(s, 'move_recipe', { moveIds: [c.moveId], recipe: h.recipe, intensity: Math.min(1.5, Math.max(0.5, h.recipeIntensity)) });
    await run(s, 'move_update', {
      moveId: c.moveId,
      patch: { hitstop: { attackerFrames: h.suggested.hitstopAttacker, victimFrames: h.suggested.hitstopVictim }, hitReaction: { type: h.suggested.reactionType } },
    });
  }
  for (let i = 0; i + 1 < ids.length; i++) await run(s, 'move_link', { action: 'add', sourceMoveId: ids[i], targetMoveId: ids[i + 1], input: 'light', condition: 'on_hit' });
  await run(s, 'route_edit', { action: 'create', weaponId, name: 'Main string', moveIds: ids });
  return ids;
}

/** One weapon of `category` authored from baseline_plan for the brief; returns the weapon, move ids and route id. */
export async function buildBrief(
  s: McpStudioSession,
  b: { category: string; hits: number; ending: string; names: string[]; adjustments?: string[] },
): Promise<{ weaponId: string; ids: string[]; routeId: string }> {
  const weaponId = await newWeapon(s, b.names[0].split(' ')[0], b.category);
  if (b.adjustments?.length) await run(s, 'baseline_assign', { weaponId, adjustments: b.adjustments });
  const plan = await run(s, 'baseline_plan', { weaponId, hits: b.hits, ending: b.ending });
  const ids = await authorFromPlan(s, weaponId, plan, b.names);
  const routeId = s.project.weapons.find((w) => w.id === weaponId)!.comboRoutes[0].id;
  return { weaponId, ids, routeId };
}

/** Applies every action of the gate's first stage until criteria 1 and 2 pass (no checks: see the acceptance test). */
export async function converge(s: McpStudioSession, weaponId: string, brief?: Json, max = 12): Promise<Json> {
  for (let round = 0; round <= max; round++) {
    const g = await run(s, 'pipeline_gate', { weaponId, ...(brief ? { brief } : {}) });
    if (g.criteria.baseline.pass && g.criteria.rules.pass) return g;
    for (const a of g.nextActions) if (a.apply && a.stage !== 'engine') await run(s, a.apply.tool, a.apply.args);
  }
  throw new Error('no convergence');
}

/**
 * Applies the gate's engine-stage actions that carry a ready call (the reach fixes of hits the studio's geometry says
 * miss) until none is left; returns the last gate result.
 */
export async function fixReach(s: McpStudioSession, weaponId: string, brief?: Json, max = 6): Promise<Json> {
  for (let round = 0; round <= max; round++) {
    const g = await run(s, 'pipeline_gate', { weaponId, ...(brief ? { brief } : {}), allStages: true });
    const acts = g.nextActions.filter((a: Json) => a.stage === 'engine' && a.apply);
    if (!acts.length) return g;
    for (const a of acts) await run(s, a.apply.tool, a.apply.args);
  }
  throw new Error('reach does not converge');
}
