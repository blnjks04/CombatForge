import { describe, expect, it } from 'vitest';
import { normalizeProject } from '../../lib/projectIO';
import type { CombatProject } from '../../types/combat';
import { run, runError, sessionFor } from '../testUtil';

/** Data written by the tools must already be normalized: loading it again changes nothing. */
function expectStable(project: CombatProject) {
  const res = normalizeProject(JSON.parse(JSON.stringify(project)));
  expect(res.ok).toBe(true);
  if (res.ok) expect(JSON.parse(JSON.stringify(res.project))).toEqual(JSON.parse(JSON.stringify(project)));
}

describe('weapon_edit', () => {
  it('create / update / duplicate / delete, last weapon refused', async () => {
    const s = sessionFor('blank_project');
    const c = await run(s, 'weapon_edit', { action: 'create', fields: { name: 'Spear', category: 'spear' } });
    expect(c.moveIds).toHaveLength(1);
    expect(s.project.weapons.find((w) => w.id === c.weaponId)).toMatchObject({ name: 'Spear', category: 'spear' });
    expect((await runError(s, 'weapon_edit', { action: 'create', fields: { category: 'banana' } }).catch((e) => e)).name).toBe('ZodError');
    const u = await run(s, 'weapon_edit', { action: 'update', weaponId: c.weaponId, fields: { name: 'Pike' } });
    expect(u.revision).toBe(2);
    expect(s.project.weapons.find((w) => w.id === c.weaponId)!.name).toBe('Pike');
    const d = await run(s, 'weapon_edit', { action: 'duplicate', weaponId: c.weaponId });
    expect(d.weaponId).not.toBe(c.weaponId);
    expect(s.project.weapons).toHaveLength(3);
    await run(s, 'weapon_edit', { action: 'delete', weaponId: d.weaponId });
    await run(s, 'weapon_edit', { action: 'delete', weaponId: c.weaponId });
    const e = await runError(s, 'weapon_edit', { action: 'delete', weaponId: s.project.weapons[0].id });
    expect(e.code).toBe('refused');
    expectStable(s.project);
  });

  it('unknown weapon → not_found listing the ids', async () => {
    const s = sessionFor('blank_project');
    const e = await runError(s, 'weapon_edit', { action: 'update', weaponId: 'wpn_nope', fields: { name: 'x' } });
    expect(e.code).toBe('not_found');
    expect(e.message).toContain(s.project.weapons[0].id);
  });
});

describe('move_create', () => {
  it('creates a full move from data, normalizes it and reports clamps', async () => {
    const s = sessionFor('soulslike_sample');
    const w = s.project.weapons[0];
    const r = await run(s, 'move_create', {
      weaponId: w.id,
      move: {
        name: 'Probe',
        totalFrames: 30,
        baseDamage: 40,
        windows: [
          { id: 'w1', type: 'startup', startFrame: 0, endFrame: 9 },
          { id: 'w2', type: 'active', startFrame: 10, endFrame: 12 },
          { id: 'w3', type: 'recovery', startFrame: 13, endFrame: 99 },
        ],
        hitstop: { attackerFrames: 6, victimFrames: 8, mode: 'freeze' },
        hitReaction: { type: 'flinch', hitstunFrames: 18, blockstunFrames: 12 },
        nextCombos: [{ targetMoveId: 'mv_missing', input: 'light' }],
      },
    });
    const m = s.project.weapons[0].moves.find((x) => x.id === r.moveId)!;
    expect(m.name).toBe('Probe');
    expect(m.windows.find((x) => x.id === 'w3')!.endFrame).toBe(29);
    expect(m.nextCombos).toHaveLength(0);
    expect(m.hitstop).toMatchObject({ attackerFrames: 6, victimFrames: 8 });
    const paths = r.adjustments.map((a: { path: string }) => a.path).join(' ');
    expect(paths).toContain('w3');
    expect(paths).toContain('nextCombos');
    expect(r.digest.startup).toBe(10);
    // the template hitbox follows the new active window
    expect(m.hitboxes.map((h) => [h.startFrame, h.endFrame])).toEqual([[10, 12]]);
    expect(s.project.activeMoveId).toBe(r.moveId);
    expectStable(s.project);
  });

  it('renames a colliding id and duplicates a move', async () => {
    const s = sessionFor('soulslike_sample');
    const src = s.project.weapons[0].moves[0];
    const r = await run(s, 'move_create', { move: { id: src.id, name: 'Clash', hitboxes: [{ ...src.hitboxes[0] }] } });
    expect(r.moveId).not.toBe(src.id);
    const d = await run(s, 'move_create', { duplicateOf: src.id });
    const copy = s.project.weapons[0].moves.find((x) => x.id === d.moveId)!;
    expect(copy.totalFrames).toBe(src.totalFrames);
    expect(copy.hitboxes.map((h) => h.id)).not.toEqual(src.hitboxes.map((h) => h.id));
    expectStable(s.project);
  });
});

describe('move_update', () => {
  it('merges v3 objects, null removes, items add / update / remove', async () => {
    const s = sessionFor('feel_showcase');
    const m = s.project.weapons[0].moves[0];
    const before = m.hitstop!;
    let r = await run(s, 'move_update', { moveId: m.id, patch: { hitstop: { victimFrames: 10 } } });
    let after = s.project.weapons[0].moves[0];
    expect(after.hitstop).toEqual({ ...before, victimFrames: 10 });
    expect(r.revision).toBe(1);

    r = await run(s, 'move_update', { moveId: m.id, patch: { hitReaction: null } });
    expect(s.project.weapons[0].moves[0].hitReaction).toBeUndefined();
    expect(r.digest.onHit).toBeNull();

    const active = after.windows.find((w) => w.type === 'active')!;
    r = await run(s, 'move_update', {
      moveId: m.id,
      items: [
        { collection: 'hitboxes', op: 'add', value: { radius: 0.5 } },
        { collection: 'windows', op: 'update', id: active.id, value: { endFrame: active.endFrame + 1 } },
      ],
    });
    expect(r.createdIds).toHaveLength(1);
    after = s.project.weapons[0].moves[0];
    const hb = after.hitboxes.find((h) => h.id === r.createdIds[0])!;
    expect(hb.startFrame).toBe(active.startFrame);
    expect(after.windows.find((w) => w.id === active.id)!.endFrame).toBe(active.endFrame + 1);

    await run(s, 'move_update', { moveId: m.id, items: [{ collection: 'hitboxes', op: 'remove', id: hb.id }] });
    expect(s.project.weapons[0].moves[0].hitboxes.some((h) => h.id === hb.id)).toBe(false);
    expectStable(s.project);
    // one call = one undo step
    expect(s.history.undo).toHaveLength(4);
  });

  it('clamps out-of-range values into the reported adjustments', async () => {
    const s = sessionFor('soulslike_sample');
    const m = s.project.weapons[0].moves[0];
    const r = await run(s, 'move_update', { moveId: m.id, patch: { hitstop: { attackerFrames: 999 }, motionType: 'moonwalk', bogusField: 1 } });
    const after = s.project.weapons[0].moves[0];
    expect(after.hitstop!.attackerFrames).toBeLessThan(999);
    expect(['horizontal_slash', 'vertical_slam', 'thrust', 'spin', 'dodge']).toContain(after.motionType);
    expect('bogusField' in after).toBe(false);
    const paths = r.adjustments.map((a: { path: string }) => a.path);
    expect(paths).toContain('hitstop.attackerFrames');
    expect(paths).toContain('motionType');
    expect(paths).toContain('bogusField');
    expectStable(s.project);
  });

  it('refuses an empty edit and an unknown item id', async () => {
    const s = sessionFor('soulslike_sample');
    const m = s.project.weapons[0].moves[0];
    expect((await runError(s, 'move_update', { moveId: m.id })).code).toBe('invalid_argument');
    const e = await runError(s, 'move_update', { moveId: m.id, items: [{ collection: 'windows', op: 'remove', id: 'nope' }] });
    expect(e.code).toBe('not_found');
    expect(s.revision).toBe(0);
  });
});

describe('move_delete / move_link / route_edit', () => {
  it('delete cleans links and routes', async () => {
    const s = sessionFor('soulslike_sample');
    const w = s.project.weapons[0];
    const target = w.moves.find((m) => w.moves.some((x) => x.nextCombos.some((l) => l.targetMoveId === m.id)))!;
    const r = await run(s, 'move_delete', { moveId: target.id });
    expect(r.linksRemoved.length).toBeGreaterThan(0);
    for (const m of s.project.weapons[0].moves) expect(m.nextCombos.some((l) => l.targetMoveId === target.id)).toBe(false);
    expectStable(s.project);
  });

  it('link add → classification, duplicate conflict, update, remove', async () => {
    const s = sessionFor('feel_showcase');
    const [a, b] = s.project.weapons[0].moves;
    const add = await run(s, 'move_link', { action: 'add', sourceMoveId: b.id, targetMoveId: a.id, input: 'heavy', condition: 'on_hit' });
    expect(add.link.condition).toBe('on_hit');
    expect(['true_combo', 'link_gap', 'no_hit', 'unreachable', 'unknown']).toContain(add.classification.kind);
    const dup = await runError(s, 'move_link', { action: 'add', sourceMoveId: b.id, targetMoveId: a.id, input: 'heavy' });
    expect(dup.code).toBe('conflict');
    await run(s, 'move_link', { action: 'update', sourceMoveId: b.id, linkId: add.link.id, condition: null, blendFrames: 4 });
    const l = s.project.weapons[0].moves[1].nextCombos.find((x) => x.id === add.link.id)!;
    expect(l.condition).toBeUndefined();
    expect(l.blendFrames).toBe(4);
    await run(s, 'move_link', { action: 'remove', sourceMoveId: b.id, linkId: add.link.id });
    expect(s.project.weapons[0].moves[1].nextCombos.some((x) => x.id === add.link.id)).toBe(false);
    expectStable(s.project);
  });

  it('route create / update / delete with analysis', async () => {
    const s = sessionFor('soulslike_sample');
    const w = s.project.weapons[0];
    const c = await run(s, 'route_edit', { action: 'create', weaponId: w.id, moveIds: [w.moves[0].id, w.moves[1].id] });
    expect(c.route.moveIds).toHaveLength(2);
    expect(c.analysis.totals.frames).toBeGreaterThan(0);
    const bad = await runError(s, 'route_edit', { action: 'update', weaponId: w.id, routeId: c.route.id, moveIds: ['nope'] });
    expect(bad.code).toBe('not_found');
    await run(s, 'route_edit', { action: 'update', weaponId: w.id, routeId: c.route.id, name: 'Renamed' });
    expect(s.project.weapons[0].comboRoutes.find((r) => r.id === c.route.id)!.name).toBe('Renamed');
    await run(s, 'route_edit', { action: 'delete', weaponId: w.id, routeId: c.route.id });
    expect(s.project.weapons[0].comboRoutes.some((r) => r.id === c.route.id)).toBe(false);
  });
});

describe('enemy_edit / project_update', () => {
  it('enemy create with patterns, update, duplicate, delete', async () => {
    const s = sessionFor('soulslike_sample');
    const c = await run(s, 'enemy_edit', { action: 'create', patch: { name: 'Golem', maxHp: 900 }, patternOps: [{ op: 'add', value: { name: 'Smash', damage: 40 } }] });
    const e = s.project.enemies.find((x) => x.id === c.enemyId)!;
    expect(e.name).toBe('Golem');
    expect(e.maxHp).toBe(900);
    expect(c.createdPatternIds).toHaveLength(1);
    await run(s, 'enemy_edit', { action: 'update', enemyId: e.id, patch: { defense: 5 }, patternOps: [{ op: 'update', id: c.createdPatternIds[0], value: { damage: 55 } }] });
    const e2 = s.project.enemies.find((x) => x.id === c.enemyId)!;
    expect(e2.defense).toBe(5);
    expect(e2.patterns!.find((p) => p.id === c.createdPatternIds[0])!.damage).toBe(55);
    const d = await run(s, 'enemy_edit', { action: 'duplicate', enemyId: e.id });
    expect(d.enemyId).not.toBe(e.id);
    await run(s, 'enemy_edit', { action: 'delete', enemyId: d.enemyId });
    expectStable(s.project);
  });

  it('project_update: name, player guard merge, feel options merge and removal', async () => {
    const s = sessionFor('soulslike_sample');
    await run(s, 'project_update', { name: 'P', player: { maxStamina: 777 }, feelOptions: { hitstopScale: 1.2 } });
    expect(s.project.name).toBe('P');
    expect(s.project.player.maxStamina).toBe(777);
    expect(s.project.feelOptions?.hitstopScale).toBe(1.2);
    await run(s, 'project_update', { feelOptions: null });
    expect(s.project.feelOptions).toBeUndefined();
    expectStable(s.project);
  });
});
