import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react';
import { COMBO_INPUT_META } from '../../lib/constants';
import type { ComboLink } from '../../types/combat';
import type { LinkBadge } from './graphLogic';
import { useEdgeLabelOffset } from './edgeLabelLayout';

export type ComboEdgeData = {
  link: ComboLink;
  sourceMoveId: string;
  startFrame: number;
  hasOverride: boolean;
  inRoute: boolean;
  dimmed: boolean;
  /** Index among edges sharing the same (source, target) pair, and that group's size. */
  parallelIndex: number;
  parallelCount: number;
  onSelect: (linkId: string) => void;
  /** Compact condition / direction tag ("HIT ↑"), empty for legacy links. */
  tags?: string;
  /** True-combo classification of the link (frameAdvantage.classifyLink). */
  badge?: LinkBadge;
};

export type ComboFlowEdge = Edge<ComboEdgeData, 'combo'>;

interface PathResult {
  path: string;
  labelX: number;
  labelY: number;
}

/**
 * Cubic path between two handles. Parallel links between the same pair fan out
 * vertically; backwards links (target left of source) bow further out; self links loop
 * over the node.
 */
export function comboEdgePath(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  opts: { selfLoop: boolean; parallelIndex: number; parallelCount: number },
): PathResult {
  const spread = (opts.parallelIndex - (opts.parallelCount - 1) / 2) * 34;
  if (opts.selfLoop) {
    const lift = 110 + Math.abs(spread) + opts.parallelIndex * 26;
    const c1x = sx + 90;
    const c2x = tx - 90;
    const cy = Math.min(sy, ty) - lift;
    const path = `M ${sx} ${sy} C ${c1x} ${cy}, ${c2x} ${cy}, ${tx} ${ty}`;
    return { path, labelX: (sx + 3 * c1x + 3 * c2x + tx) / 8, labelY: (sy + 6 * cy + ty) / 8 };
  }
  const backwards = tx < sx + 16;
  const dy = Math.abs(ty - sy);
  const dx = backwards
    ? Math.min(110, Math.max(60, (sx - tx) * 0.2))
    : Math.max(24, (tx - sx) * 0.5, Math.min(70, dy * 0.25));
  // backwards links on (roughly) the same row arc over the nodes instead of crossing them
  const bow = backwards && dy < 70 ? 85 + Math.abs(spread) : 0;
  const c1x = sx + dx;
  const c1y = sy + spread - bow;
  const c2x = tx - dx;
  const c2y = ty + spread - bow;
  const path = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${tx} ${ty}`;
  // short, flat forward links: lift the label off the line so it doesn't cover the arrowhead
  const lift = !backwards && tx - sx < 90 && dy < 40 ? 13 : 0;
  return {
    path,
    labelX: (sx + 3 * c1x + 3 * c2x + tx) / 8,
    labelY: (sy + 3 * c1y + 3 * c2y + ty) / 8 - lift,
  };
}

function ComboEdgeImpl({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  selected,
  markerEnd,
}: EdgeProps<ComboFlowEdge>) {
  if (!data) return null;
  return (
    <ComboEdgeView
      id={id}
      source={source}
      target={target}
      sourceX={sourceX}
      sourceY={sourceY}
      targetX={targetX}
      targetY={targetY}
      data={data}
      selected={selected}
      markerEnd={markerEnd}
    />
  );
}

function ComboEdgeView({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  selected,
  markerEnd,
}: Pick<EdgeProps<ComboFlowEdge>, 'id' | 'source' | 'target' | 'sourceX' | 'sourceY' | 'targetX' | 'targetY' | 'selected' | 'markerEnd'> & {
  data: ComboEdgeData;
}) {
  const { link, startFrame, inRoute, dimmed, hasOverride } = data;
  const meta = COMBO_INPUT_META[link.input];
  const { path, labelX, labelY } = comboEdgePath(sourceX, sourceY, targetX, targetY, {
    selfLoop: source === target,
    parallelIndex: data.parallelIndex,
    parallelCount: data.parallelCount,
  });
  const width = selected ? 3.5 : inRoute ? 3 : 2;
  // Label box estimate (11px tabular text, 15px line + border) so crossing / parallel labels can be nudged apart.
  const text = `${meta.label}${data.tags ?? ''}@f${startFrame}${hasOverride ? '*' : ''}`;
  const labelW = Math.ceil(text.length * 6.6 + 14 + (data.tags ? 4 : 0) + (data.badge ? 10 : 0));
  const dy = useEdgeLabelOffset(id, { x: labelX, y: labelY, w: labelW, h: 17 });
  // Dimmed (not in the selected route) labels stay readable: muted text + faint border instead of opacity.
  const textColor = selected ? '#0b0f16' : dimmed ? '#8391ab' : meta.color;
  return (
    <>
      <BaseEdge
        path={path}
        markerEnd={markerEnd}
        interactionWidth={18}
        data-link-id={id}
        style={{
          stroke: meta.color,
          strokeWidth: width,
          opacity: dimmed ? 0.35 : 1,
          filter: selected ? `drop-shadow(0 0 4px ${meta.color})` : undefined,
        }}
      />
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan absolute cursor-pointer"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY + dy}px)`,
            pointerEvents: 'all',
            zIndex: selected ? 10 : inRoute ? 5 : 1,
          }}
          data-testid={`combo-edge-${id}`}
          data-input={link.input}
          data-in-route={inRoute}
          data-selected={!!selected}
          data-condition={link.condition ?? 'always'}
          data-direction={link.direction ?? 'any'}
          data-link-kind={data.badge?.kind}
          data-label-offset={dy || undefined}
          title={`${meta.label} → 소스 f${startFrame}에서 전환${hasOverride ? ' (오버라이드)' : ''}${
            data.badge ? ` · ${data.badge.label}: ${data.badge.reason}` : ''
          } · 클릭해서 편집`}
          onClick={(e) => {
            e.stopPropagation();
            data.onSelect(id);
          }}
        >
          <span
            className="num inline-flex items-center gap-1 rounded-full border px-1.5 text-[11px] leading-[15px] font-semibold whitespace-nowrap"
            style={{
              borderColor: dimmed && !selected ? `${meta.color}66` : meta.color,
              color: textColor,
              background: selected ? meta.color : 'rgba(11,15,22,0.92)',
              boxShadow: inRoute ? `0 0 0 2px rgba(249,115,22,0.45)` : undefined,
            }}
          >
            {data.badge && (
              <span
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{ background: data.badge.color, opacity: dimmed && !selected ? 0.6 : 1 }}
                data-testid={`edge-kind-${id}`}
              />
            )}
            {meta.label}
            {data.tags && <span data-testid={`edge-tags-${id}`}>{data.tags}</span>}
            <span>
              @f{startFrame}
              {hasOverride ? '*' : ''}
            </span>
          </span>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export const ComboEdge = memo(ComboEdgeImpl);
