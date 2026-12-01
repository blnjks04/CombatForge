/**
 * editRules mirrors the store's editing actions. Each case runs the same edit through `useCombatStore` and through
 * the MCP session + editRules on the same preset, then compares the projects with generated ids canonicalized
 * (ids are random on both sides; structure, order, names, references and values must match).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { resetCombatStore, useCombatStore } from '../store/useCombatStore';
import type { CombatProject } from '../types/combat';
import * as rules from './editRules';
import { McpStudioSession } from './session';
import { presetProject } from './testUtil';

/** Replaces every id (value of an `id` key, in traversal order) and every reference to it by `#n`. */
function canon(project: CombatProject): unknown {
  const map = new Map<string, string>();
  const collect = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (k === 'id' && typeof x === 'string' && !map.has(x)) map.set(x, `#${map.size}`);
        collect(x);
      }
    }
  };
  const { weapons, enemies, player, activeWeaponId, activeMoveId, activeEnemyId } = project;
  const core = { weapons, enemies, player, activeWeaponId, activeMoveId, activeEnemyId };
  collect(core);
  return JSON.parse(JSON.stringify(core), (_k, v) => (typeof v === 'string' && map.has(v) ? map.get(v) : v));
}

const st = () => useCombatStore.getState();

function both(preset: string, viaStore: (p: CombatProject) => void, viaRules: (d: CombatProject) => void) {
  const base = presetProject(preset);
  resetCombatStore(structuredClone(base));
  viaStore(st().project);
  const session = new McpStudioSession(structuredClone(base));
  session.mutate('edit', (d) => void viaRules(d));
  expect(canon(session.project)).toEqual(canon(st().project));
}

describe('editRules ↔ useCombatStore parity', () => {
  beforeEach(() => resetCombatStore(presetProject('soulslike_sample')));

  it('addWeapon', () => both('soulslike_sample', () => st().addWeapon({ name: 'W' }), (d) => rules.addWeapon(d, { name: 'W' })));

  it('duplicateWeapon', () =>
    both(
      'soulslike_sample',
      (p) => st().duplicateWeapon(p.weapons[0].id),
      (d) => rules.duplicateWeapon(d, d.weapons[0].id),
    ));

  it('removeWeapon (and refusing the last one)', () => {
    both(
      'soulslike_sample',
      (p) => st().removeWeapon(p.weapons[0].id),
      (d) => rules.removeWeapon(d, d.weapons[0].id),
    );
    const s = new McpStudioSession(presetProject('blank_project'));
    expect(s.mutate('x', (d) => rules.removeWeapon(d, d.weapons[0].id))).toBe(false);
  });

  it('addMove with the store default move', () =>
    both(
      'soulslike_sample',
      (p) => st().addMove(p.weapons[0].id),
      (d) => rules.addMove(d, d.weapons[0].id, rules.newMoveFor(d.weapons[0])),
    ));

  it('duplicateMove', () =>
    both(
      'feel_showcase',
      (p) => st().duplicateMove(p.weapons[0].moves[1].id),
      (d) => rules.duplicateMove(d, d.weapons[0].moves[1].id),
    ));

  it('removeMove cleans links and routes', () => {
    const p = presetProject('soulslike_sample');
    const w = p.weapons[0];
    const target = w.moves.find((m) => w.moves.some((s) => s.nextCombos.some((l) => l.targetMoveId === m.id)) && w.comboRoutes.some((r) => r.moveIds.includes(m.id)))!;
    expect(target).toBeDefined();
    both(
      'soulslike_sample',
      () => st().removeMove(target.id),
      (d) => {
        const rep = rules.removeMove(d, target.id);
        expect(rep.removed).toBe(true);
        expect(rep.linksRemoved.length).toBeGreaterThan(0);
        expect(rep.routesChanged.length).toBeGreaterThan(0);
      },
    );
  });

  it('removeHitbox clears cue hitbox filters', () => {
    const p = presetProject('feel_showcase');
    const move = p.weapons[0].moves.find((m) => m.feedbackCues?.some((c) => c.hitboxId))!;
    expect(move).toBeDefined();
    const hb = move.feedbackCues!.find((c) => c.hitboxId)!.hitboxId!;
    both(
      'feel_showcase',
      () => st().removeHitbox(move.id, hb),
      (d) => {
        const m = rules.draftMove(d, move.id)!;
        expect(rules.removeHitbox(m, hb).length).toBeGreaterThan(0);
      },
    );
  });

  it('addComboLink / duplicate refused / removeComboLink', () => {
    const p = presetProject('soulslike_sample');
    const [a, b] = p.weapons[0].moves;
    both(
      'soulslike_sample',
      () => st().addComboLink(a.id, b.id, 'heavy', 20),
      (d) => expect(rules.addComboLink(d, a.id, b.id, 'heavy', 20)).not.toBeNull(),
    );
    const s = new McpStudioSession(p);
    s.mutate('x', (d) => void rules.addComboLink(d, a.id, b.id, 'heavy'));
    expect(s.mutate('y', (d) => rules.addComboLink(d, a.id, b.id, 'heavy'))).toBeNull();
    const link = a.nextCombos[0];
    both(
      'soulslike_sample',
      () => st().removeComboLink(a.id, link.id),
      (d) => expect(rules.removeComboLink(d, a.id, link.id)).toBe(true),
    );
  });

  it('addRoute / removeRoute', () => {
    const p = presetProject('soulslike_sample');
    const w = p.weapons[0];
    both(
      'soulslike_sample',
      () => st().addRoute(w.id, 'R', [w.moves[0].id, w.moves[1].id]),
      (d) => rules.addRoute(d, w.id, 'R', [w.moves[0].id, w.moves[1].id]),
    );
    both(
      'soulslike_sample',
      () => st().removeRoute(w.id, w.comboRoutes[0].id),
      (d) => rules.removeRoute(d, w.id, w.comboRoutes[0].id),
    );
  });

  it('addEnemy / duplicateEnemy / removeEnemy', () => {
    both('feel_showcase', () => st().addEnemy(), (d) => rules.addEnemy(d));
    both(
      'feel_showcase',
      (p) => st().duplicateEnemy(p.enemies[1].id),
      (d) => rules.duplicateEnemy(d, d.enemies[1].id),
    );
    both(
      'feel_showcase',
      (p) => st().removeEnemy(p.enemies[0].id),
      (d) => rules.removeEnemy(d, d.enemies[0].id),
    );
  });
});
