import { MarkerType } from '@xyflow/react';
import { COMBO_INPUT_META } from '../../lib/constants';
import { computeMoveOutput, getLinkStartFrame, getRootMoves, type DamageContext } from '../../lib/combatMath';
import { resolveFeelOptions } from '../../lib/hitFeel';
import type { FeelOptions, WeaponArchetype } from '../../types/combat';
import type { ComboFlowEdge } from './ComboEdge';
import type { MoveFlowNode } from './MoveNode';
import { linkBadge, linkTags, nodePosition, routeLinkIds, routeStepNumbers } from './graphLogic';

export interface FlowModelOptions {
  activeMoveId: string | null;
  routeMoveIds: string[];
  selectedEdgeId: string | null;
  measured: Record<string, { width: number; height: number }>;
  ctx: DamageContext;
  onSelectEdge: (linkId: string) => void;
  /** Project feel options (hitstop scale) used for the link classification. */
  feel?: FeelOptions | null;
}

/** Store -> React Flow nodes (derived every render; the store is the single source of truth). */
export function buildFlowNodes(weapon: WeaponArchetype, o: FlowModelOptions): MoveFlowNode[] {
  const roots = new Set(getRootMoves(weapon).map((m) => m.id));
  const steps = routeStepNumbers(o.routeMoveIds);
  return weapon.moves.map((move, i) => ({
    id: move.id,
    type: 'move' as const,
    position: nodePosition(move, i),
    selected: move.id === o.activeMoveId,
    measured: o.measured[move.id],
    data: {
      move,
      damage: computeMoveOutput(move, o.ctx).damage,
      isRoot: roots.has(move.id),
      isActive: move.id === o.activeMoveId,
      routeSteps: steps.get(move.id) ?? [],
      accent: weapon.color,
    },
  }));
}

/** Every `nextCombos` link of the weapon becomes one edge (id = link id). */
export function buildFlowEdges(weapon: WeaponArchetype, o: FlowModelOptions): ComboFlowEdge[] {
  const moveIds = new Set(weapon.moves.map((m) => m.id));
  const inRoute = routeLinkIds(weapon, o.routeMoveIds);
  const hasRoute = o.routeMoveIds.length >= 2;
  const pairCount = new Map<string, number>();
  for (const m of weapon.moves)
    for (const l of m.nextCombos) {
      const k = `${m.id}>${l.targetMoveId}`;
      pairCount.set(k, (pairCount.get(k) ?? 0) + 1);
    }
  const pairSeen = new Map<string, number>();
  const edges: ComboFlowEdge[] = [];
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const feel = resolveFeelOptions({ feelOptions: o.feel ?? undefined });
  for (const m of weapon.moves) {
    for (const link of m.nextCombos) {
      if (!moveIds.has(link.targetMoveId)) continue;
      const k = `${m.id}>${link.targetMoveId}`;
      const idx = pairSeen.get(k) ?? 0;
      pairSeen.set(k, idx + 1);
      const color = COMBO_INPUT_META[link.input].color;
      const routed = inRoute.has(link.id);
      edges.push({
        id: link.id,
        type: 'combo',
        source: m.id,
        target: link.targetMoveId,
        animated: routed,
        selected: link.id === o.selectedEdgeId,
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 18, height: 18, markerUnits: 'userSpaceOnUse' },
        data: {
          link,
          sourceMoveId: m.id,
          startFrame: getLinkStartFrame(m, link),
          hasOverride: typeof link.cancelFrame === 'number',
          inRoute: routed,
          dimmed: hasRoute && !routed && link.id !== o.selectedEdgeId,
          parallelIndex: idx,
          parallelCount: pairCount.get(k) ?? 1,
          onSelect: o.onSelectEdge,
          tags: linkTags(link),
          badge: linkBadge(m, link, byId.get(link.targetMoveId)!, feel),
        },
      });
    }
  }
  return edges;
}

/** Locates a link (and its source move) inside a weapon. */
export function findLinkById(weapon: WeaponArchetype | undefined, linkId: string | null) {
  if (!weapon || !linkId) return null;
  for (const move of weapon.moves) {
    const link = move.nextCombos.find((l) => l.id === linkId);
    if (link) return { move, link };
  }
  return null;
}
