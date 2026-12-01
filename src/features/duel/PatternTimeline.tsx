import { type KeyboardEvent, type PointerEvent, useRef } from 'react';
import type { EnemyAttackPattern } from '../../types/combat';
import { COMBO_INPUT_META, WINDOW_TYPE_META } from '../../lib/constants';
import { useCombatStore } from '../../store/useCombatStore';
import { type PatternFrameField, applyFrameEdit, diffPatch, perfectParryEnd } from './patternMath';
import { useDuelStore } from './duelRuntime';

const PARRY_COLOR = COMBO_INPUT_META.parry.color;
const SEG = {
  windup: '#263043',
  telegraph: WINDOW_TYPE_META.startup.color,
  active: WINDOW_TYPE_META.active.color,
  recovery: WINDOW_TYPE_META.recovery.color,
  tail: '#1b2331',
};

interface HandleSpec {
  field: PatternFrameField;
  /** 'start' handles sit on the left edge of their frame, 'end' handles on the right edge. */
  edge: 'start' | 'end';
  row: 'main' | 'parry';
  label: string;
}

const HANDLES: HandleSpec[] = [
  { field: 'telegraphStart', edge: 'start', row: 'main', label: 'Telegraph start' },
  { field: 'activeStart', edge: 'start', row: 'main', label: 'Active start' },
  { field: 'activeEnd', edge: 'end', row: 'main', label: 'Active end' },
  { field: 'recoveryEnd', edge: 'end', row: 'main', label: 'Recovery end' },
  { field: 'parryStart', edge: 'start', row: 'parry', label: 'Parry start' },
  { field: 'parryEnd', edge: 'end', row: 'parry', label: 'Parry end' },
];

function rulerStep(total: number): number {
  if (total <= 40) return 5;
  if (total <= 120) return 10;
  if (total <= 300) return 30;
  return 60;
}

const pct = (f: number, total: number) => `${(f / total) * 100}%`;

export interface PatternTimelineProps {
  pattern: EnemyAttackPattern;
  /** When set, edges can be dragged / nudged (undoable store edits). */
  enemyId?: string;
  /** Show the duel's current frame of this pattern as a playhead while it runs. */
  live?: boolean;
}

/** Playhead fed by the duel HUD (subscribes on its own so the editor does not re-render at HUD rate). */
function LivePlayhead({ patternId, total }: { patternId: string; total: number }) {
  const frame = useDuelStore((s) => (s.hud?.enemy.pattern?.id === patternId ? s.hud.enemy.patternFrame : -1));
  if (frame < 0 || frame >= total) return null;
  return (
    <div
      className="pointer-events-none absolute -top-1 bottom-0 w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.8)]"
      data-testid="pattern-playhead"
      data-frame={frame}
      style={{ left: pct(frame + 0.5, total) }}
    />
  );
}

/**
 * Visual frame timeline of an attack pattern: ruler, telegraph → active → recovery bar
 * (unguardable active frames striped red) and the parry window row with its perfect sub-window.
 * Edge handles are draggable (one undo step per drag) and keyboard-nudgeable (←/→, Shift ×5).
 */
export function PatternTimeline({ pattern: p, enemyId, live = false }: PatternTimelineProps) {
  const total = Math.max(1, p.totalFrames);
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ field: PatternFrameField; edge: 'start' | 'end'; pointerId: number } | null>(null);
  const editable = !!enemyId;

  const write = (field: PatternFrameField, value: number, coalesceKey?: string) => {
    if (!enemyId) return;
    const cur = useCombatStore.getState().project.enemies.find((e) => e.id === enemyId)?.patterns?.find((x) => x.id === p.id);
    if (!cur) return;
    const patch = diffPatch(cur, applyFrameEdit(cur, field, value));
    if (Object.keys(patch).length === 0) return;
    useCombatStore.getState().updateEnemyPattern(enemyId, p.id, patch, coalesceKey ? { coalesceKey } : undefined);
  };

  const frameAt = (clientX: number, edge: 'start' | 'end') => {
    const r = trackRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return 0;
    const x = ((clientX - r.left) / r.width) * total;
    return edge === 'start' ? Math.round(x) : Math.round(x) - 1;
  };

  const onPointerDown = (h: HandleSpec) => (e: PointerEvent<HTMLDivElement>) => {
    if (!editable || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { field: h.field, edge: h.edge, pointerId: e.pointerId };
    useCombatStore.getState().beginBatch(`Drag ${h.label.toLowerCase()}`);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const dr = drag.current;
    if (!dr || dr.pointerId !== e.pointerId) return;
    write(dr.field, frameAt(e.clientX, dr.edge));
  };
  const finish = (e: PointerEvent<HTMLDivElement>) => {
    const dr = drag.current;
    if (!dr || dr.pointerId !== e.pointerId) return;
    drag.current = null;
    useCombatStore.getState().endBatch();
  };
  const onKeyDown = (h: HandleSpec) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && drag.current) {
      drag.current = null;
      useCombatStore.getState().cancelBatch();
      return;
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = (e.shiftKey ? 5 : 1) * (e.key === 'ArrowLeft' ? -1 : 1);
    write(h.field, p[h.field] + step, `pat-${p.id}-${h.field}`);
  };

  const step = rulerStep(total);
  const ticks: number[] = [];
  for (let f = 0; f <= total; f += step) ticks.push(f);
  const pEnd = perfectParryEnd(p);
  const segs: { key: keyof typeof SEG; s: number; e: number; label: string }[] = [
    { key: 'windup', s: 0, e: p.telegraphStart - 1, label: 'Windup' },
    { key: 'telegraph', s: p.telegraphStart, e: p.activeStart - 1, label: 'Telegraph' },
    { key: 'active', s: p.activeStart, e: p.activeEnd, label: p.unguardable ? 'UNGUARDABLE' : 'Active' },
    { key: 'recovery', s: p.activeEnd + 1, e: p.recoveryEnd, label: 'Recovery' },
    { key: 'tail', s: p.recoveryEnd + 1, e: total - 1, label: '' },
  ];

  return (
    <div className="select-none" data-testid={`pattern-timeline-${p.id}`}>
      {/* ruler */}
      <div className="relative h-4 text-[11px] text-forge-400" data-testid="pattern-ruler">
        {ticks.map((f) => (
          <div key={f} className="absolute top-0 h-full" style={{ left: pct(f, total) }}>
            <div className="h-1.5 w-px bg-forge-500" />
            <span className="num absolute top-1.5 -translate-x-1/2">{f}</span>
          </div>
        ))}
      </div>
      <div ref={trackRef} className="relative mt-1" onPointerMove={onPointerMove} onPointerUp={finish} onPointerCancel={finish}>
        {/* main bar */}
        <div className="relative h-6 overflow-hidden rounded-sm bg-forge-950 ring-1 ring-forge-700">
          {segs
            .filter((sg) => sg.e >= sg.s)
            .map((sg) => (
              <div
                key={sg.key}
                className="absolute top-0 flex h-full items-center justify-center overflow-hidden text-[11px] font-semibold tracking-wide whitespace-nowrap"
                data-testid={`pattern-seg-${sg.key}`}
                title={`${sg.label || 'Idle tail'}: f${sg.s}–${sg.e} (${sg.e - sg.s + 1}f)`}
                style={{
                  left: pct(sg.s, total),
                  width: pct(sg.e - sg.s + 1, total),
                  background:
                    sg.key === 'active' && p.unguardable
                      ? 'repeating-linear-gradient(135deg, #ef4444 0 6px, #450a0a 6px 11px)'
                      : sg.key === 'telegraph' || sg.key === 'active' || sg.key === 'recovery'
                        ? `${SEG[sg.key]}cc`
                        : SEG[sg.key],
                  color: sg.key === 'telegraph' ? '#1c1405' : '#f8fafc',
                }}
              >
                {(sg.e - sg.s + 1) / total >= 0.12 ? sg.label : ''}
              </div>
            ))}
        </div>
        {/* parry row */}
        <div className="relative mt-1 h-4 rounded-sm bg-forge-950 ring-1 ring-forge-700">
          <div
            className="absolute top-0 flex h-full items-center overflow-hidden rounded-sm text-[11px] font-semibold whitespace-nowrap"
            data-testid="pattern-parry-band"
            title={p.unguardable ? 'Unguardable: parry is impossible' : `Parry window f${p.parryStart}–${p.parryEnd}, perfect f${p.parryStart}–${pEnd}`}
            style={{
              left: pct(p.parryStart, total),
              width: pct(p.parryEnd - p.parryStart + 1, total),
              background: p.unguardable ? 'repeating-linear-gradient(90deg, #36435c 0 4px, transparent 4px 8px)' : `${PARRY_COLOR}55`,
              color: p.unguardable ? '#7886a3' : '#fdf4ff',
            }}
          >
            {!p.unguardable && (
              <div
                className="absolute top-0 left-0 h-full"
                data-testid="pattern-perfect-band"
                style={{ width: `${((pEnd - p.parryStart + 1) / (p.parryEnd - p.parryStart + 1)) * 100}%`, background: PARRY_COLOR }}
              />
            )}
            <span className={`relative px-1 ${p.unguardable ? 'line-through' : ''}`}>PARRY</span>
          </div>
        </div>
        {p.trackUntilFrame !== undefined && (
          <div
            className="pointer-events-none absolute -top-1 bottom-0 border-l-2 border-dashed border-emerald-300"
            data-testid="pattern-track-marker"
            data-frame={p.trackUntilFrame}
            title={`Tracking stops after f${p.trackUntilFrame} (sidestep after this frame to make it whiff)`}
            style={{ left: pct(p.trackUntilFrame + 1, total) }}
          >
            <span className="absolute -top-3 left-0.5 text-[11px] font-semibold whitespace-nowrap text-emerald-300">TRACK</span>
          </div>
        )}
        {live && <LivePlayhead patternId={p.id} total={total} />}
        {editable &&
          HANDLES.map((h) => {
            const f = p[h.field];
            const x = h.edge === 'start' ? f : f + 1;
            return (
              <div
                key={h.field}
                role="slider"
                tabIndex={0}
                aria-label={h.label}
                aria-valuemin={0}
                aria-valuemax={total - 1}
                aria-valuenow={f}
                title={`${h.label}: f${f} (drag, or ←/→)`}
                data-testid={`pattern-handle-${h.field}`}
                className="group absolute z-10 flex w-2.5 -translate-x-1/2 cursor-col-resize justify-center outline-none"
                style={{ left: pct(x, total), top: h.row === 'main' ? 0 : 28, height: h.row === 'main' ? 24 : 16 }}
                onPointerDown={onPointerDown(h)}
                onKeyDown={onKeyDown(h)}
              >
                <div className="h-full w-0.5 rounded bg-white/60 group-hover:bg-white group-focus-visible:bg-ember-400" />
              </div>
            );
          })}
      </div>
    </div>
  );
}
