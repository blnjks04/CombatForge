import { memo, useEffect, useState } from 'react';
import { Crosshair, Footprints, Gauge, Minus, PersonStanding, Play, Plus, Trash2 } from 'lucide-react';
import type { CancelCondition, CueTrigger, FeedbackCueType, FrameWindowType, MoveData, RootMotionEasing } from '../../types/combat';
import {
  CANCEL_CONDITION_META,
  CANCEL_CONDITIONS,
  CUE_TRIGGER_META,
  CUE_TRIGGERS,
  FEEDBACK_CUE_META,
  FEEDBACK_CUE_TYPES,
  ROOT_MOTION_COLOR,
  ROOT_MOTION_EASINGS,
  ROOT_MOTION_EASING_LABELS,
  WINDOW_TYPES,
  WINDOW_TYPE_META,
} from '../../lib/constants';
import { framesToSeconds } from '../../lib/combatMath';
import { FEEL_LIMITS } from '../../lib/feelDefaults';
import { isCancelWindowType, resolveFeelOptions } from '../../lib/hitFeel';
import { getPhaseLength, getPhaseSpan, resizePhase, type PhaseName } from '../../lib/phaseEdit';
import { useCombatStore } from '../../store/useCombatStore';
import { constrainToGap, lastFrameIndex, resizeRangeEnd, resizeRangeStart } from './timelineMath';
import { ANIM_SPEED_COLOR, HURTBOX_WINDOW_COLOR } from './ExtraTracks';
import { HITBOX_COLOR } from './layout';
import { deleteFocusedSelection, useFocusedSelection } from './selectionFocus';
import { describeRootMotion } from './FeelTracks';
import { previewCue } from '../feel/cuePreview';

interface FrameInputProps {
  label: string;
  value: number;
  min: number;
  max: number;
  testId: string;
  onCommit: (v: number) => void;
}

/** Compact integer frame input; valid keystrokes commit immediately (clamped). */
function FrameInput({ label, value, min, max, testId, onCommit }: FrameInputProps) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);

  return (
    <label className="flex items-center gap-1.5">
      <span className="label">{label}</span>
      <input
        type="number"
        className="input num w-16 font-mono"
        value={text}
        min={min}
        max={max}
        step={1}
        data-testid={testId}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setText(String(value));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() === '' || !Number.isFinite(n)) return;
          const v = Math.max(min, Math.min(max, Math.round(n)));
          if (v !== value) onCommit(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

interface DecimalInputProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  testId: string;
  title?: string;
  onCommit: (v: number) => void;
}

/** Compact decimal input (rates, scales); valid keystrokes commit immediately (clamped). */
function DecimalInput({ label, value, min, max, step, testId, title, onCommit }: DecimalInputProps) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  return (
    <label className="flex items-center gap-1.5" title={title}>
      <span className="label">{label}</span>
      <input
        type="number"
        className="input num w-16 font-mono"
        value={text}
        min={min}
        max={max}
        step={step}
        data-testid={testId}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setText(String(value));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() === '' || !Number.isFinite(n)) return;
          const v = Math.max(min, Math.min(max, Math.round(n * 1000) / 1000));
          if (v !== value) onCommit(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

const PHASES: readonly PhaseName[] = ['startup', 'active', 'recovery'];
const PHASE_SHORT: Record<PhaseName, string> = { startup: 'S', active: 'A', recovery: 'R' };

/** Ripple a phase by ±1 frame (lib/phaseEdit.resizePhase: everything after it shifts). One undo step per click. */
export function nudgePhase(move: MoveData, phase: PhaseName, delta: number): boolean {
  if (!getPhaseSpan(move, phase)) return false;
  const next = resizePhase(move, phase, delta);
  if (next.totalFrames === move.totalFrames && getPhaseLength(next, phase) === getPhaseLength(move, phase)) return false;
  return useCombatStore.getState().replaceMove(move.id, next, `${WINDOW_TYPE_META[phase].label} ${delta > 0 ? '+' : ''}${delta}f`);
}

/** Startup / active / recovery length with −1 / +1 ripple buttons. */
export function PhaseQuickButtons({ move, only }: { move: MoveData; only?: PhaseName }) {
  return (
    <div className="flex shrink-0 items-center gap-2" role="group" aria-label="Phase lengths (ripple)" data-testid="phase-quick">
      {(only ? [only] : PHASES).map((p) => {
        const span = getPhaseSpan(move, p);
        const len = span ? span.endFrame - span.startFrame + 1 : 0;
        const color = WINDOW_TYPE_META[p].color;
        return (
          <span key={p} className="flex items-center gap-0.5" title={`${WINDOW_TYPE_META[p].label} 길이 ±1f (리플: 뒤쪽 전부 이동)`}>
            <span className="font-mono text-[11px] font-bold" style={{ color }}>
              {PHASE_SHORT[p]}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon h-6 w-6"
              data-testid={`phase-${p}-dec`}
              aria-label={`${WINDOW_TYPE_META[p].label} −1 frame`}
              disabled={!span || len <= 1}
              onClick={() => nudgePhase(move, p, -1)}
            >
              <Minus size={11} />
            </button>
            <span className="num min-w-[2.5ch] text-center font-mono text-[11px] text-slate-200" data-testid={`phase-${p}-len`}>
              {span ? len : '–'}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon h-6 w-6"
              data-testid={`phase-${p}-inc`}
              aria-label={`${WINDOW_TYPE_META[p].label} +1 frame`}
              disabled={!span}
              onClick={() => nudgePhase(move, p, 1)}
            >
              <Plus size={11} />
            </button>
          </span>
        );
      })}
    </div>
  );
}

/** Inline editor for the selected window (or hitbox range), plus usage hints when nothing is selected. */
export const SelectionStrip = memo(function SelectionStrip({ move }: { move: MoveData }) {
  const focus = useFocusedSelection(move);
  const win = focus?.kind === 'window' ? move.windows.find((w) => w.id === focus.id) : undefined;
  const hb = focus?.kind === 'hitbox' ? move.hitboxes.find((h) => h.id === focus.id) : undefined;
  const seg = focus?.kind === 'rootMotion' ? move.rootMotion?.find((r) => r.id === focus.id) : undefined;
  const cue = focus?.kind === 'cue' ? move.feedbackCues?.find((c) => c.id === focus.id) : undefined;
  const anim = focus?.kind === 'animSpeed' ? move.animSpeed?.find((a) => a.id === focus.id) : undefined;
  const hbw = focus?.kind === 'hurtboxWindow' ? move.hurtboxWindows?.find((h) => h.id === focus.id) : undefined;
  const total = move.totalFrames;
  const last = lastFrameIndex(total);
  const st = useCombatStore.getState;

  const base = 'flex h-9 shrink-0 items-center gap-3 overflow-x-auto overflow-y-hidden border-t border-forge-700 bg-forge-850 px-3 text-xs';

  if (win) {
    const meta = WINDOW_TYPE_META[win.type];
    const len = win.endFrame - win.startFrame + 1;
    return (
      <div className={base} data-testid="timeline-selection">
        <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: meta.color }} />
        <select
          className="input w-36"
          value={win.type}
          aria-label="Window type"
          data-testid="timeline-window-type"
          onChange={(e) => st().updateWindow(move.id, win.id, { type: e.target.value as FrameWindowType })}
        >
          {WINDOW_TYPES.map((t) => (
            <option key={t} value={t}>
              {WINDOW_TYPE_META[t].label}
            </option>
          ))}
        </select>
        <FrameInput
          label="Start"
          value={win.startFrame}
          min={0}
          max={Math.min(win.endFrame, last)}
          testId="timeline-window-start"
          onCommit={(v) =>
            st().updateWindow(move.id, win.id, resizeRangeStart(win, v, total), { coalesceKey: `tl-win-start-${win.id}` })
          }
        />
        <FrameInput
          label="End"
          value={win.endFrame}
          min={Math.max(0, win.startFrame)}
          max={last}
          testId="timeline-window-end"
          onCommit={(v) =>
            st().updateWindow(move.id, win.id, resizeRangeEnd(win, v, total), { coalesceKey: `tl-win-end-${win.id}` })
          }
        />
        <span className="num shrink-0 text-forge-300">
          {len}f · {framesToSeconds(len, move.fps).toFixed(3)}s
        </span>
        {isCancelWindowType(win.type) && (
          <label className="flex shrink-0 items-center gap-1.5" title="캔슬 조건: 이 창이 열리는 조건">
            <span className="label">When</span>
            <select
              className="input w-24"
              value={win.condition ?? 'always'}
              aria-label="Cancel condition"
              data-testid="timeline-window-condition"
              onChange={(e) => {
                const c = e.target.value as CancelCondition;
                st().updateWindow(move.id, win.id, { condition: c === 'always' ? undefined : c });
              }}
            >
              {CANCEL_CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {CANCEL_CONDITION_META[c].label}
                </option>
              ))}
            </select>
          </label>
        )}
        {(win.type === 'startup' || win.type === 'active' || win.type === 'recovery') && <PhaseQuickButtons move={move} only={win.type} />}
        {(win.startFrame < 0 || win.endFrame > last) && (
          <span className="shrink-0 rounded bg-red-950 px-1.5 py-0.5 text-[11px] font-semibold text-red-300 uppercase" title="Range exceeds the move length">
            out of range
          </span>
        )}
        <span className="hidden truncate text-forge-400 xl:inline">{meta.description}</span>
        <button
          type="button"
          className="btn btn-danger ml-auto"
          data-testid="btn-delete-window"
          title="Delete window (Delete)"
          onClick={() => {
            st().removeWindow(move.id, win.id);
            st().selectWindow(null);
          }}
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
    );
  }

  if (hb) {
    const len = hb.endFrame - hb.startFrame + 1;
    return (
      <div className={base} data-testid="timeline-selection">
        <Crosshair size={13} style={{ color: HITBOX_COLOR }} className="shrink-0" />
        <span className="max-w-40 truncate font-semibold text-slate-100" title={hb.name}>
          {hb.name}
        </span>
        <span className="badge shrink-0">{hb.shape}</span>
        <FrameInput
          label="Start"
          value={hb.startFrame}
          min={0}
          max={Math.min(hb.endFrame, last)}
          testId="timeline-hitbox-start"
          onCommit={(v) =>
            st().updateHitbox(move.id, hb.id, resizeRangeStart(hb, v, total), { coalesceKey: `tl-hb-start-${hb.id}` })
          }
        />
        <FrameInput
          label="End"
          value={hb.endFrame}
          min={Math.max(0, hb.startFrame)}
          max={last}
          testId="timeline-hitbox-end"
          onCommit={(v) =>
            st().updateHitbox(move.id, hb.id, resizeRangeEnd(hb, v, total), { coalesceKey: `tl-hb-end-${hb.id}` })
          }
        />
        <span className="num shrink-0 text-forge-300">
          {len}f · {framesToSeconds(len, move.fps).toFixed(3)}s
        </span>
        <span className="ml-auto shrink-0 text-forge-400">Shape, transform & damage: Inspector</span>
      </div>
    );
  }

  if (seg) {
    const len = seg.endFrame - seg.startFrame + 1;
    return (
      <div className={base} data-testid="timeline-selection">
        <Footprints size={13} style={{ color: ROOT_MOTION_COLOR }} className="shrink-0" />
        <span className="shrink-0 font-semibold text-slate-100">Root motion</span>
        <FrameInput
          label="Start"
          value={seg.startFrame}
          min={0}
          max={Math.min(seg.endFrame, last)}
          testId="timeline-rootmotion-start"
          onCommit={(v) =>
            st().updateRootMotionSegment(move.id, seg.id, resizeRangeStart(seg, v, total), { coalesceKey: `tl-rm-start-${seg.id}` })
          }
        />
        <FrameInput
          label="End"
          value={seg.endFrame}
          min={Math.max(0, seg.startFrame)}
          max={last}
          testId="timeline-rootmotion-end"
          onCommit={(v) =>
            st().updateRootMotionSegment(move.id, seg.id, resizeRangeEnd(seg, v, total), { coalesceKey: `tl-rm-end-${seg.id}` })
          }
        />
        <select
          className="input w-28"
          value={seg.easing}
          aria-label="Root motion easing"
          data-testid="timeline-rootmotion-easing"
          onChange={(e) => st().updateRootMotionSegment(move.id, seg.id, { easing: e.target.value as RootMotionEasing })}
        >
          {ROOT_MOTION_EASINGS.map((e) => (
            <option key={e} value={e}>
              {ROOT_MOTION_EASING_LABELS[e]}
            </option>
          ))}
        </select>
        <span className="num shrink-0 font-mono text-slate-200">{describeRootMotion(seg)}</span>
        <span className="num shrink-0 text-forge-300">
          {len}f · {framesToSeconds(len, move.fps).toFixed(3)}s
        </span>
        <span className="ml-auto hidden shrink-0 text-forge-400 xl:inline">Distance & yaw: Inspector</span>
        <button
          type="button"
          className="btn btn-danger ml-auto xl:ml-0"
          data-testid="btn-delete-rootmotion"
          title="Delete root motion segment (Delete)"
          onClick={() => deleteFocusedSelection()}
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
    );
  }

  if (cue) {
    const meta = FEEDBACK_CUE_META[cue.type];
    return (
      <div className={base} data-testid="timeline-selection">
        <span className="ml-0.5 h-2.5 w-2.5 shrink-0 rotate-45 rounded-[2px]" style={{ background: meta.color }} />
        <select
          className="input w-36"
          value={cue.type}
          aria-label="Cue type"
          data-testid="timeline-cue-type"
          onChange={(e) => st().updateFeedbackCue(move.id, cue.id, { type: e.target.value as FeedbackCueType })}
        >
          {FEEDBACK_CUE_TYPES.map((t) => (
            <option key={t} value={t}>
              {FEEDBACK_CUE_META[t].label}
            </option>
          ))}
        </select>
        <select
          className="input w-24"
          value={cue.trigger ?? 'frame'}
          aria-label="Cue trigger"
          title={CUE_TRIGGER_META[cue.trigger ?? 'frame'].description}
          data-testid="timeline-cue-trigger"
          onChange={(e) => {
            const t = e.target.value as CueTrigger;
            st().updateFeedbackCue(move.id, cue.id, { trigger: t === 'frame' ? undefined : t });
          }}
        >
          {CUE_TRIGGERS.map((t) => (
            <option key={t} value={t}>
              {CUE_TRIGGER_META[t].label}
            </option>
          ))}
        </select>
        <FrameInput
          label={(cue.trigger ?? 'frame') === 'frame' ? 'Frame' : 'Hint F'}
          value={cue.frame}
          min={0}
          max={last}
          testId="timeline-cue-frame"
          onCommit={(v) => st().updateFeedbackCue(move.id, cue.id, { frame: v }, { coalesceKey: `tl-cue-frame-${cue.id}` })}
        />
        <FrameInput
          label="Delay"
          value={cue.delayFrames ?? 0}
          min={FEEL_LIMITS.cueDelayFrames.min}
          max={FEEL_LIMITS.cueDelayFrames.max}
          testId="timeline-cue-delay"
          onCommit={(v) =>
            st().updateFeedbackCue(move.id, cue.id, { delayFrames: v === 0 && cue.delayFrames === undefined ? undefined : v }, { coalesceKey: `tl-cue-delay-${cue.id}` })
          }
        />
        <span className="num shrink-0 text-forge-300">
          {framesToSeconds(cue.frame, move.fps).toFixed(3)}s · intensity {cue.intensity}
        </span>
        <button
          type="button"
          className="btn shrink-0"
          data-testid="timeline-cue-preview"
          title="플레이헤드를 큐 프레임으로 옮기고 미리보기 (소리 · 진동 · 플래시 · FOV · 슬로 모션 · 셰이크)"
          onClick={() => {
            if ((cue.trigger ?? 'frame') === 'frame') st().setCurrentFrame(cue.frame);
            void previewCue(cue, { feel: resolveFeelOptions(st().project) });
          }}
        >
          <Play size={12} /> Preview
        </button>
        <span className="hidden truncate text-forge-400 xl:inline">{meta.description}</span>
        <button
          type="button"
          className="btn btn-danger ml-auto"
          data-testid="btn-delete-cue"
          title="Delete cue (Delete)"
          onClick={() => deleteFocusedSelection()}
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
    );
  }

  if (anim) {
    const others = (move.animSpeed ?? []).filter((a) => a.id !== anim.id);
    const len = anim.endFrame - anim.startFrame + 1;
    return (
      <div className={base} data-testid="timeline-selection">
        <Gauge size={13} style={{ color: ANIM_SPEED_COLOR }} className="shrink-0" />
        <span className="shrink-0 font-semibold text-slate-100">Anim speed</span>
        <FrameInput
          label="Start"
          value={anim.startFrame}
          min={0}
          max={Math.min(anim.endFrame, last)}
          testId="timeline-animspeed-start"
          onCommit={(v) =>
            st().updateAnimSpeedSegment(move.id, anim.id, constrainToGap(resizeRangeStart(anim, v, total), anim, others, 'start', total), {
              coalesceKey: `tl-as-start-${anim.id}`,
            })
          }
        />
        <FrameInput
          label="End"
          value={anim.endFrame}
          min={Math.max(0, anim.startFrame)}
          max={last}
          testId="timeline-animspeed-end"
          onCommit={(v) =>
            st().updateAnimSpeedSegment(move.id, anim.id, constrainToGap(resizeRangeEnd(anim, v, total), anim, others, 'end', total), {
              coalesceKey: `tl-as-end-${anim.id}`,
            })
          }
        />
        <DecimalInput
          label="Rate"
          value={anim.rate}
          min={FEEL_LIMITS.animRate.min}
          max={FEEL_LIMITS.animRate.max}
          step={0.05}
          testId="timeline-animspeed-rate"
          title="재생 속도 배율 (1 = 원본, 0.5 = 절반 속도로 늘림, 2 = 두 배로 빠르게)"
          onCommit={(v) => st().updateAnimSpeedSegment(move.id, anim.id, { rate: v }, { coalesceKey: `tl-as-rate-${anim.id}` })}
        />
        <span className="num shrink-0 text-forge-300">
          {len}f → {((len * anim.rate) / 60).toFixed(3)}s of clip
        </span>
        <button
          type="button"
          className="btn btn-danger ml-auto"
          data-testid="btn-delete-animspeed"
          title="Delete anim speed segment (Delete)"
          onClick={() => deleteFocusedSelection()}
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
    );
  }

  if (hbw) {
    const len = hbw.endFrame - hbw.startFrame + 1;
    return (
      <div className={base} data-testid="timeline-selection">
        <PersonStanding size={13} style={{ color: HURTBOX_WINDOW_COLOR }} className="shrink-0" />
        <span className="shrink-0 font-semibold text-slate-100">Hurtbox window</span>
        <FrameInput
          label="Start"
          value={hbw.startFrame}
          min={0}
          max={Math.min(hbw.endFrame, last)}
          testId="timeline-hurtboxwindow-start"
          onCommit={(v) => st().updateHurtboxWindow(move.id, hbw.id, resizeRangeStart(hbw, v, total), { coalesceKey: `tl-hbw-start-${hbw.id}` })}
        />
        <FrameInput
          label="End"
          value={hbw.endFrame}
          min={Math.max(0, hbw.startFrame)}
          max={last}
          testId="timeline-hurtboxwindow-end"
          onCommit={(v) => st().updateHurtboxWindow(move.id, hbw.id, resizeRangeEnd(hbw, v, total), { coalesceKey: `tl-hbw-end-${hbw.id}` })}
        />
        <DecimalInput
          label="Height ×"
          value={hbw.heightScale}
          min={FEEL_LIMITS.hurtboxScale.min}
          max={FEEL_LIMITS.hurtboxScale.max}
          step={0.05}
          testId="timeline-hurtboxwindow-height"
          onCommit={(v) => st().updateHurtboxWindow(move.id, hbw.id, { heightScale: v }, { coalesceKey: `tl-hbw-h-${hbw.id}` })}
        />
        <DecimalInput
          label="Radius ×"
          value={hbw.radiusScale}
          min={FEEL_LIMITS.hurtboxScale.min}
          max={FEEL_LIMITS.hurtboxScale.max}
          step={0.05}
          testId="timeline-hurtboxwindow-radius"
          onCommit={(v) => st().updateHurtboxWindow(move.id, hbw.id, { radiusScale: v }, { coalesceKey: `tl-hbw-r-${hbw.id}` })}
        />
        <span className="num shrink-0 text-forge-300">{len}f</span>
        <button
          type="button"
          className="btn btn-danger ml-auto"
          data-testid="btn-delete-hurtboxwindow"
          title="Delete hurtbox window (Delete)"
          onClick={() => deleteFocusedSelection()}
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
    );
  }

  return (
    <div className={`${base} text-forge-400`} data-testid="timeline-selection">
      <PhaseQuickButtons move={move} />
      <span className="h-4 w-px shrink-0 bg-forge-700" aria-hidden="true" />
      <Hint k="Click">empty track: add window / root motion / cue</Hint>
      <Hint k="Drag">block: move · edges: resize</Hint>
      <Hint k="Alt+Drag">edge: ripple</Hint>
      <Hint k="Space">play</Hint>
      <Hint k=", .">step (Shift ×10)</Hint>
      <Hint k="Del">delete</Hint>
      <Hint k="Ctrl+Wheel">zoom</Hint>
    </div>
  );
});

function Hint({ k, children }: { k: string; children: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      <span className="kbd">{k}</span>
      <span>{children}</span>
    </span>
  );
}
