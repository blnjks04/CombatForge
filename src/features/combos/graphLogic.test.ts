import { describe, expect, it } from 'vitest';
import { createComboLink, createMove, createWeapon } from '../../lib/factories';
import type { ComboInput, MoveData, WeaponArchetype } from '../../types/combat';
import { comboEdgePath } from './ComboEdge';
import { buildFlowEdges, buildFlowNodes, findLinkById } from './flowModel';
import {
  LAYOUT,
  appendStep,
  computeAutoLayout,
  fallbackPosition,
  linkedNextSteps,
  moveStep,
  nextRouteName,
  nodePosition,
  poiseBreakStep,
  removeStepAt,
  routeLinkIds,
  routeStepNumbers,
  suggestRoute,
  unlinkedNextSteps,
} from './graphLogic';

/** a -> b -> c, a -(dodge)-> d, d -> b ; e isolated */
function fixture(): WeaponArchetype {
  const mk = (id: string, links: [string, ComboInput][] = []): MoveData =>
    createMove({ id, name: id.toUpperCase(), nextCombos: links.map(([t, i]) => createComboLink(t, i)) });
  return createWeapon({
    moves: [mk('a', [['b', 'light'], ['d', 'dodge']]), mk('b', [['c', 'light']]), mk('c'), mk('d', [['b', 'light']]), mk('e')],
  });
}

describe('computeAutoLayout', () => {
  it('places roots in column 0 and each move at its BFS depth', () => {
    const w = fixture();
    const pos = computeAutoLayout(w);
    const col = (id: string) => Math.round((pos[id].x - LAYOUT.originX) / LAYOUT.columnGap);
    expect(col('a')).toBe(0);
    expect(col('e')).toBe(0);
    expect(col('b')).toBe(1);
    expect(col('d')).toBe(1);
    expect(col('c')).toBe(2);
    expect(Object.keys(pos).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    // no two moves share a slot
    const slots = new Set(Object.values(pos).map((p) => `${p.x},${p.y}`));
    expect(slots.size).toBe(5);
  });

  it('handles pure cycles (no roots) and unreachable components', () => {
    const w = createWeapon({
      moves: [
        createMove({ id: 'x', nextCombos: [createComboLink('y')] }),
        createMove({ id: 'y', nextCombos: [createComboLink('x')] }),
        createMove({ id: 'p', nextCombos: [createComboLink('q')] }),
        createMove({ id: 'q', nextCombos: [createComboLink('p')] }),
      ],
    });
    const pos = computeAutoLayout(w);
    expect(Object.keys(pos)).toHaveLength(4);
    expect(pos.x.x).toBeLessThan(pos.y.x);
    expect(pos.p.x).toBeLessThan(pos.q.x);
  });

  it('ignores links to missing moves', () => {
    const w = createWeapon({ moves: [createMove({ id: 'a', nextCombos: [createComboLink('ghost')] })] });
    expect(computeAutoLayout(w)).toEqual({ a: { x: LAYOUT.originX, y: LAYOUT.originY } });
  });
});

describe('node positions', () => {
  it('falls back to a grid when graphPosition is missing', () => {
    const m = createMove();
    delete m.graphPosition;
    expect(nodePosition(m, 5)).toEqual(fallbackPosition(5));
    expect(nodePosition({ ...m, graphPosition: { x: 7, y: 9 } }, 5)).toEqual({ x: 7, y: 9 });
  });
});

describe('route helpers', () => {
  it('step list operations are pure', () => {
    const ids = ['a', 'b', 'c'];
    expect(appendStep(ids, 'd')).toEqual(['a', 'b', 'c', 'd']);
    expect(removeStepAt(ids, 1)).toEqual(['a', 'c']);
    expect(removeStepAt(ids, 9)).toEqual(ids);
    expect(moveStep(ids, 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveStep(ids, 0, -1)).toEqual(ids);
    expect(ids).toEqual(['a', 'b', 'c']);
  });

  it('linked / unlinked next-step candidates', () => {
    const w = fixture();
    expect(linkedNextSteps(w, []).map((c) => c.move.id)).toEqual(['a', 'e']);
    const next = linkedNextSteps(w, ['a']);
    expect(next.map((c) => [c.move.id, c.input])).toEqual([
      ['b', 'light'],
      ['d', 'dodge'],
    ]);
    expect(next[0].startFrame).toBe(28); // attack cancel of the default move
    expect(next[1].startFrame).toBe(30); // dodge cancel
    expect(unlinkedNextSteps(w, ['a']).map((m) => m.id)).toEqual(['a', 'c', 'e']);
    expect(unlinkedNextSteps(w, [])).toEqual([]);
  });

  it('routeLinkIds / routeStepNumbers highlight the taken links', () => {
    const w = fixture();
    const [a, b] = w.moves;
    const ids = routeLinkIds(w, ['a', 'b', 'c', 'e']);
    expect(ids).toEqual(new Set([a.nextCombos[0].id, b.nextCombos[0].id]));
    expect(routeStepNumbers(['a', 'b', 'a']).get('a')).toEqual([1, 3]);
  });

  it('suggestRoute follows light links without cycles', () => {
    const w = fixture();
    expect(suggestRoute(w, 'a')).toEqual(['a', 'b', 'c']);
    expect(suggestRoute(w, 'd')).toEqual(['d', 'b', 'c']);
    expect(suggestRoute(w, 'nope')).toEqual([]);
    expect(suggestRoute(w, 'a', 2)).toEqual(['a', 'b']);
  });

  it('nextRouteName and poiseBreakStep', () => {
    const w = fixture();
    expect(nextRouteName(w)).toBe('Route 1');
    w.comboRoutes = [{ id: 'r', name: 'Route 2', moveIds: [] }];
    expect(nextRouteName(w)).toBe('Route 3');
    expect(poiseBreakStep([10, 20, 30], 30)).toBe(1);
    expect(poiseBreakStep([10, 5], 30)).toBeNull();
    expect(poiseBreakStep([10], undefined)).toBeNull();
  });
});

describe('flow model', () => {
  it('derives nodes and edges from the weapon', () => {
    const w = fixture();
    const a = w.moves[0];
    const opts = {
      activeMoveId: 'b',
      routeMoveIds: ['a', 'b'],
      selectedEdgeId: a.nextCombos[1].id,
      measured: {},
      ctx: {},
      onSelectEdge: () => {},
    };
    const nodes = buildFlowNodes(w, opts);
    expect(nodes.map((n) => n.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(nodes.find((n) => n.id === 'b')!.selected).toBe(true);
    expect(nodes.find((n) => n.id === 'a')!.data.isRoot).toBe(true);
    expect(nodes.find((n) => n.id === 'b')!.data.routeSteps).toEqual([2]);

    const edges = buildFlowEdges(w, opts);
    expect(edges).toHaveLength(4);
    const ab = edges.find((e) => e.id === a.nextCombos[0].id)!;
    expect(ab).toMatchObject({ source: 'a', target: 'b', animated: true });
    expect(ab.data!.startFrame).toBe(28);
    const ad = edges.find((e) => e.id === a.nextCombos[1].id)!;
    expect(ad.selected).toBe(true);
    expect(ad.data!.dimmed).toBe(false);
    const bc = edges.find((e) => e.source === 'b')!;
    expect(bc.data!.dimmed).toBe(true);
    expect(findLinkById(w, ad.id)?.move.id).toBe('a');
    expect(findLinkById(w, 'missing')).toBeNull();
  });

  it('fans out parallel links and loops self links', () => {
    const p0 = comboEdgePath(0, 0, 200, 0, { selfLoop: false, parallelIndex: 0, parallelCount: 2 });
    const p1 = comboEdgePath(0, 0, 200, 0, { selfLoop: false, parallelIndex: 1, parallelCount: 2 });
    expect(p0.labelY).toBeLessThan(p1.labelY);
    const loop = comboEdgePath(200, 50, 0, 50, { selfLoop: true, parallelIndex: 0, parallelCount: 1 });
    expect(loop.labelY).toBeLessThan(0);
  });
});
