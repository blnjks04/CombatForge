import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { MOTION_TYPE_LABELS, WINDOW_TYPE_META } from '../../lib/constants';
import { firstWindowStart, framesToSeconds } from '../../lib/combatMath';
import type { FrameWindowType, MoveData } from '../../types/combat';

export type MoveNodeData = {
  move: MoveData;
  damage: number;
  isRoot: boolean;
  isActive: boolean;
  /** 1-based step numbers of the selected route at which this move appears. */
  routeSteps: number[];
  accent: string;
};

export type MoveFlowNode = Node<MoveNodeData, 'move'>;

export const NODE_WIDTH = 184;

const BAR_TYPES: FrameWindowType[] = ['startup', 'active', 'recovery'];

/** Startup / active / recovery proportions of a move, drawn at their real frame positions. */
export function FrameBar({ move, height = 6 }: { move: MoveData; height?: number }) {
  const total = Math.max(1, move.totalFrames);
  const atk = firstWindowStart(move, 'attack_cancel');
  const dodge = firstWindowStart(move, 'dodge_cancel');
  const pct = (f: number) => `${(Math.max(0, Math.min(total, f)) / total) * 100}%`;
  return (
    <div className="relative w-full overflow-hidden rounded-sm bg-forge-950" style={{ height }} data-role="frame-bar">
      {move.windows
        .filter((w) => BAR_TYPES.includes(w.type))
        .sort((a, b) => BAR_TYPES.indexOf(a.type) - BAR_TYPES.indexOf(b.type))
        .map((w) => (
          <div
            key={w.id}
            className="absolute top-0 bottom-0"
            style={{
              left: pct(w.startFrame),
              width: pct(w.endFrame - w.startFrame + 1),
              background: WINDOW_TYPE_META[w.type].color,
              opacity: w.type === 'active' ? 1 : 0.75,
            }}
          />
        ))}
      {atk !== null && (
        <div
          className="absolute top-0 bottom-0 w-[2px]"
          style={{ left: pct(atk), background: WINDOW_TYPE_META.attack_cancel.color }}
          title={`Attack cancel f${atk}`}
        />
      )}
      {dodge !== null && (
        <div
          className="absolute top-0 bottom-0 w-[2px]"
          style={{ left: pct(dodge), background: WINDOW_TYPE_META.dodge_cancel.color }}
          title={`Dodge cancel f${dodge}`}
        />
      )}
    </div>
  );
}

function MoveNodeImpl({ data, selected }: NodeProps<MoveFlowNode>) {
  const { move, damage, isRoot, isActive, routeSteps, accent } = data;
  const inRoute = routeSteps.length > 0;
  const ring = isActive || selected
    ? 'border-ember-400 shadow-[0_0_0_1px_rgba(251,146,60,0.6),0_6px_20px_rgba(0,0,0,0.45)]'
    : inRoute
      ? 'border-ember-500/50 shadow-[0_6px_18px_rgba(0,0,0,0.4)]'
      : 'border-forge-600 shadow-[0_4px_14px_rgba(0,0,0,0.35)]';
  return (
    <div
      className={`rounded-md border bg-forge-850 text-left transition-colors ${ring}`}
      style={{ width: NODE_WIDTH }}
      data-testid={`combo-node-${move.id}`}
      data-active={isActive}
      data-in-route={inRoute}
      title="클릭: 선택 · 더블클릭: Studio에서 편집 · 드래그: 이동"
    >
      <Handle
        type="target"
        position={Position.Left}
        className="cf-handle cf-handle-target"
        title="여기로 연결 (입력)"
      />
      <div className="flex items-center gap-1.5 rounded-t-md border-b border-forge-700 px-2 py-1" style={{ boxShadow: `inset 3px 0 0 ${accent}` }}>
        <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-slate-100" title={move.name}>{move.name}</span>
        {isRoot && (
          <span
            className="rounded bg-forge-600 px-1 py-px text-[11px] font-semibold tracking-wide text-slate-200 uppercase"
            title="다른 모션에서 이어지지 않는 시작 모션"
          >
            Root
          </span>
        )}
        {routeSteps.map((n) => (
          <span
            key={n}
            className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-ember-700 px-1 text-[11px] font-bold text-white"
            title={`선택된 루트의 ${n}번째 단계`}
          >
            {n}
          </span>
        ))}
      </div>
      <div className="space-y-1 px-2 pt-1 pb-1.5">
        <div className="flex items-center justify-between text-[10px] text-forge-300">
          <span>{MOTION_TYPE_LABELS[move.motionType]}</span>
          <span className="num">
            {move.totalFrames}f · {framesToSeconds(move.totalFrames, move.fps).toFixed(2)}s
          </span>
        </div>
        <FrameBar move={move} height={5} />
        <div className="num flex items-center gap-2 text-[10px]">
          <span className="text-red-300" title="총 피해 (선택된 적 기준)">
            {Math.round(damage)} dmg
          </span>
          <span className="text-emerald-300" title="스태미나 소모">
            {Math.round(move.staminaCost)} st
          </span>
          <span className="ml-auto text-forge-300" title="히트 수">
            {move.hitboxes.length} hit{move.hitboxes.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>
      <Handle type="source" position={Position.Right} className="cf-handle cf-handle-source" title="드래그해서 콤보 연결" />
    </div>
  );
}

export const MoveNode = memo(MoveNodeImpl);
