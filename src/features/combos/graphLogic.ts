import { findLink, getLinkStartFrame, getRootMoves } from '../../lib/combatMath';
import { CANCEL_CONDITION_META, INPUT_DIRECTION_META } from '../../lib/constants';
import { computeRealTime, predictContacts, type ContactEvent } from '../../lib/feelTimeline';
import { classifyLink, type LinkClassification } from '../../lib/frameAdvantage';
import type { ComboInput, ComboLink, FeelOptions, MoveData, WeaponArchetype } from '../../types/combat';

export interface XY {
  x: number;
  y: number;
}

export const LAYOUT = {
  originX: 40,
  originY: 40,
  columnGap: 300,
  rowGap: 170,
};

/** Grid position for moves without a stored `graphPosition` (matches the store's addMove default). */
export function fallbackPosition(index: number): XY {
  return { x: 40 + (index % 4) * 240, y: 60 + Math.floor(index / 4) * 160 };
}

export function nodePosition(move: MoveData, index: number): XY {
  const p = move.graphPosition;
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : fallbackPosition(index);
}

/**
 * Layered (BFS) layout. Layer 0 = root moves (`getRootMoves`, or the first move when
 * every move is targeted by a link, e.g. a pure cycle). Each move is placed in the layer
 * of its shortest distance from any root; moves not reachable from the roots start new
 * BFS waves of their own. Layers become columns, vertically centred against the tallest one.
 */
export function computeAutoLayout(weapon: WeaponArchetype): Record<string, XY> {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const layerOf = new Map<string, number>();
  const layers: string[][] = [];

  const bfs = (seeds: string[]) => {
    let frontier = seeds.filter((id) => !layerOf.has(id));
    for (const id of frontier) layerOf.set(id, 0);
    let depth = 0;
    while (frontier.length) {
      (layers[depth] ??= []).push(...frontier);
      const next: string[] = [];
      for (const id of frontier) {
        for (const link of byId.get(id)?.nextCombos ?? []) {
          if (!byId.has(link.targetMoveId) || layerOf.has(link.targetMoveId)) continue;
          layerOf.set(link.targetMoveId, depth + 1);
          next.push(link.targetMoveId);
        }
      }
      frontier = next;
      depth++;
    }
  };

  const roots = getRootMoves(weapon).map((m) => m.id);
  bfs(roots.length ? roots : weapon.moves.slice(0, 1).map((m) => m.id));
  for (const m of weapon.moves) if (!layerOf.has(m.id)) bfs([m.id]);

  const tallest = Math.max(1, ...layers.map((l) => l.length));
  const out: Record<string, XY> = {};
  layers.forEach((ids, col) => {
    const offset = ((tallest - ids.length) * LAYOUT.rowGap) / 2;
    ids.forEach((id, row) => {
      out[id] = { x: LAYOUT.originX + col * LAYOUT.columnGap, y: Math.round(LAYOUT.originY + offset + row * LAYOUT.rowGap) };
    });
  });
  return out;
}

// ----------------------------------------------------------------------------- routes

/** Ids of the links actually taken by a route (consecutive pairs, same lookup as computeRouteStats). */
export function routeLinkIds(weapon: WeaponArchetype, moveIds: string[]): Set<string> {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const ids = new Set<string>();
  for (let i = 0; i < moveIds.length - 1; i++) {
    const a = byId.get(moveIds[i]);
    if (!a) continue;
    const link = findLink(a, moveIds[i + 1]);
    if (link) ids.add(link.id);
  }
  return ids;
}

/** For each move id, the 1-based step numbers at which it appears in the route. */
export function routeStepNumbers(moveIds: string[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  moveIds.forEach((id, i) => {
    const list = map.get(id) ?? [];
    list.push(i + 1);
    map.set(id, list);
  });
  return map;
}

export interface StepCandidate {
  move: MoveData;
  /** Link from the last step to this move (null when appending breaks the route). */
  input: ComboInput | null;
  startFrame: number | null;
}

/**
 * Moves that can follow the route's last step through a combo link (unique targets,
 * first link wins, same as `findLink`). For an empty route: the weapon's root moves
 * (or all moves when there is no root).
 */
export function linkedNextSteps(weapon: WeaponArchetype, moveIds: string[]): StepCandidate[] {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  if (moveIds.length === 0) {
    const roots = getRootMoves(weapon);
    return (roots.length ? roots : weapon.moves).map((m) => ({ move: m, input: null, startFrame: null }));
  }
  const last = byId.get(moveIds[moveIds.length - 1]);
  if (!last) return [];
  const seen = new Set<string>();
  const out: StepCandidate[] = [];
  for (const link of last.nextCombos) {
    const target = byId.get(link.targetMoveId);
    if (!target || seen.has(target.id)) continue;
    seen.add(target.id);
    out.push({ move: target, input: link.input, startFrame: getLinkStartFrame(last, link) });
  }
  return out;
}

/** Moves NOT linked from the last step (appending them marks the route broken). */
export function unlinkedNextSteps(weapon: WeaponArchetype, moveIds: string[]): MoveData[] {
  if (moveIds.length === 0) return [];
  const linked = new Set(linkedNextSteps(weapon, moveIds).map((c) => c.move.id));
  return weapon.moves.filter((m) => !linked.has(m.id));
}

export function appendStep(moveIds: string[], moveId: string): string[] {
  return [...moveIds, moveId];
}

export function removeStepAt(moveIds: string[], index: number): string[] {
  if (index < 0 || index >= moveIds.length) return [...moveIds];
  return [...moveIds.slice(0, index), ...moveIds.slice(index + 1)];
}

export function moveStep(moveIds: string[], index: number, delta: -1 | 1): string[] {
  const to = index + delta;
  if (index < 0 || index >= moveIds.length || to < 0 || to >= moveIds.length) return [...moveIds];
  const next = [...moveIds];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/**
 * Starting chain for a new route: begins at `startId` and greedily follows links
 * (preferring `light`, then the first link) without revisiting a move, up to `maxSteps`.
 */
export function suggestRoute(weapon: WeaponArchetype, startId: string, maxSteps = 6): string[] {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  if (!byId.has(startId)) return [];
  const ids = [startId];
  const seen = new Set(ids);
  while (ids.length < maxSteps) {
    const cur = byId.get(ids[ids.length - 1]);
    if (!cur) break;
    const links = cur.nextCombos.filter((l) => byId.has(l.targetMoveId) && !seen.has(l.targetMoveId));
    const pick = links.find((l) => l.input === 'light') ?? links[0];
    if (!pick) break;
    ids.push(pick.targetMoveId);
    seen.add(pick.targetMoveId);
  }
  return ids;
}

/** Next free "Route N" name. */
export function nextRouteName(weapon: WeaponArchetype): string {
  const names = new Set(weapon.comboRoutes.map((r) => r.name));
  let n = weapon.comboRoutes.length + 1;
  while (names.has(`Route ${n}`)) n++;
  return `Route ${n}`;
}

/** Index of the first step at which cumulative poise reaches `maxPoise`, else null. */
export function poiseBreakStep(stepPoise: number[], maxPoise: number | undefined): number | null {
  if (!maxPoise || maxPoise <= 0) return null;
  let sum = 0;
  for (let i = 0; i < stepPoise.length; i++) {
    sum += stepPoise[i];
    if (sum >= maxPoise) return i;
  }
  return null;
}

// ----------------------------------------------------------------------------- v3: link feel

export interface LinkBadge {
  kind: LinkClassification['kind'];
  /** "TRUE COMBO", "LINK · GAP 3f", "MOVE LINK", "UNREACHABLE", "NO STUN DATA" (+ " · ON HIT ONLY"). */
  label: string;
  /** Korean explanation for tooltips. */
  reason: string;
  onlyOnHit: boolean;
  gapFrames: number | null;
  color: string;
}

const KIND_COLOR: Record<LinkClassification['kind'], string> = {
  true_combo: '#22c55e',
  link_gap: '#f59e0b',
  /** neutral: a movement / cancel link (dodge → attack, attack → dodge) is neither a combo nor broken */
  no_hit: '#cbd5e1',
  unreachable: '#ef4444',
  /** readable grey (≥ 4.5:1 on the dark panels; slate-500 was 3.4:1) */
  unknown: '#94a3b8',
};

/** Real contacts for `linkBadge` (absent / null / empty = the geometry-free prediction). */
export interface LinkBadgeContacts {
  /** e.g. the Studio's geometry contacts when the source is the active move (agrees with the inspector badges). */
  source?: readonly ContactEvent[] | null;
  target?: readonly ContactEvent[] | null;
}

/**
 * UI wording of `classifyLink` (frameAdvantage) for a source → link → target step. `contacts` swaps the
 * predicted contact frames for real ones (the Balance Sim and the validator never pass any).
 */
export function linkBadge(source: MoveData, link: ComboLink, target: MoveData, feel?: FeelOptions | null, contacts?: LinkBadgeContacts): LinkBadge {
  const c = classifyLink(source, link, target, { feel, sourceContacts: contacts?.source ?? undefined, targetContacts: contacts?.target ?? undefined });
  const base =
    c.kind === 'true_combo'
      ? 'TRUE COMBO'
      : c.kind === 'link_gap'
        ? `LINK · GAP ${c.gapFrames}f`
        : c.kind === 'no_hit'
          ? 'MOVE LINK'
          : c.kind === 'unreachable'
            ? 'UNREACHABLE'
            : 'NO STUN DATA';
  const reason =
    c.kind === 'unknown'
      ? `${c.reason}. 선행 기술의 Hit reaction을 켜면 진짜 콤보 여부를 판정합니다.`
      : c.kind === 'link_gap'
        ? `${c.reason}: 상대가 경직에서 풀린 뒤 ${c.gapFrames}f 후에 적중 (끊김).`
        : c.reason;
  return {
    kind: c.kind,
    label: base + (c.onlyOnHit ? ' · ON HIT ONLY' : ''),
    reason: c.onlyOnHit ? `${reason} 적중했을 때만 이어집니다 (헛치면 불가).` : reason,
    onlyOnHit: c.onlyOnHit,
    gapFrames: c.gapFrames,
    color: KIND_COLOR[c.kind],
  };
}

/** Compact edge tag: condition short + direction glyph, e.g. "HIT ↑" (empty for legacy links). */
export function linkTags(link: Pick<ComboLink, 'condition' | 'direction' | 'blendFrames'>): string {
  const parts: string[] = [];
  if (link.direction && link.direction !== 'any') parts.push(INPUT_DIRECTION_META[link.direction].short);
  if (link.condition && link.condition !== 'always') parts.push(CANCEL_CONDITION_META[link.condition].short);
  return parts.join(' ');
}

export interface RouteFeelStep {
  /** Real 60 Hz ticks this step occupies (hitstop / slow-mo included) until the transition. */
  realTicks: number;
  /** Extra ticks from the attacker hitstop (`MoveRealTime.hitstopTicks`). */
  hitstopTicks: number;
  /** Extra ticks from slow_mo cues (`MoveRealTime.slowMoTicks`); realTicks = framesUsed + hitstopTicks + slowMoTicks. */
  slowMoTicks: number;
  /** Classification of the link into the NEXT step (null for the last step / broken link). */
  next: LinkBadge | null;
}

/**
 * Per-step real time and link classification of a route. A step that transitions at source
 * frame c plays frames 0..c−1: its real length is the first tick of the feel timeline that shows
 * frame c (= the move's real end when the link waits for the whole move): `computeRealTime`, the
 * same figure as the Studio readout and the Balance Sim real DPS.
 */
export function computeRouteFeel(
  weapon: WeaponArchetype,
  moveIds: string[],
  feel?: FeelOptions | null,
): { steps: RouteFeelStep[]; totalRealTicks: number; totalHitstopTicks: number; totalSlowMoTicks: number } {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const steps: RouteFeelStep[] = [];
  for (let i = 0; i < moveIds.length; i++) {
    const move = byId.get(moveIds[i]);
    if (!move) {
      steps.push({ realTicks: 0, hitstopTicks: 0, slowMoTicks: 0, next: null });
      continue;
    }
    const nextMove = i + 1 < moveIds.length ? byId.get(moveIds[i + 1]) : undefined;
    const link = nextMove ? findLink(move, nextMove.id) : undefined;
    const total = Math.max(1, Math.round(move.totalFrames));
    const used = link ? Math.min(total, getLinkStartFrame(move, link)) : total;
    const rt = computeRealTime(move, predictContacts(move), { feel, untilFrame: used });
    steps.push({
      realTicks: rt.realTicks,
      hitstopTicks: rt.hitstopTicks,
      slowMoTicks: rt.slowMoTicks,
      next: link && nextMove ? linkBadge(move, link, nextMove, feel) : null,
    });
  }
  const totalRealTicks = steps.reduce((s, x) => s + x.realTicks, 0);
  return {
    steps,
    totalRealTicks,
    totalHitstopTicks: steps.reduce((s, x) => s + x.hitstopTicks, 0),
    totalSlowMoTicks: steps.reduce((s, x) => s + x.slowMoTicks, 0),
  };
}
