import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Footprints, Play, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  FEEDBACK_CUE_META,
  FEEDBACK_CUE_TYPES,
  ROOT_MOTION_COLOR,
  ROOT_MOTION_EASINGS,
  ROOT_MOTION_EASING_LABELS,
} from '../../lib/constants';
import { getFeedbackCues, getRootMotion } from '../../lib/combatMath';
import { useCombatStore } from '../../store/useCombatStore';
import type { FeedbackCue, FeedbackCueType, MoveData, RootMotionEasing, RootMotionSegment } from '../../types/combat';
import { evaluateRootMotion, toCharacterSpace, totalRootMotion } from '../feel/rootMotion';
import { evaluateCameraShake, SHAKE_DEFAULT_DURATION } from '../feel/cameraShake';
import { isSoundCue } from '../feel/audioSynth';
import { previewCue } from '../feel/cuePreview';
import { markSelected } from '../timeline/selectionFocus';
import { editRangeEdge } from './inspectorLogic';
import { MiniNumberInput, Section } from './ui';

const st = () => useCombatStore.getState();
const signed = (v: number, digits = 2) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`;

/** Scrolls a list item into view when it becomes selected (timeline -> inspector sync). */
function useScrollIntoViewWhen(selected: boolean) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  return ref;
}

// ----------------------------------------------------------------------------- root motion

/** Root motion segments of the move: list editor + total displacement and a top-down path preview. */
export function RootMotionSection({ move }: { move: MoveData }) {
  const selectedId = useCombatStore((s) => s.selectedRootMotionId);
  const segments = useMemo(() => getRootMotion(move), [move]);
  const total = useMemo(() => toCharacterSpace(totalRootMotion(move)), [move]);

  return (
    <Section
      title={`Root motion (${segments.length})`}
      icon={<Footprints className="h-3 w-3" />}
      testId="rootmotion-editor"
      right={
        <button
          className="btn h-6 px-2"
          data-testid="btn-add-rootmotion"
          title="플레이헤드 위치에 루트 모션 구간 추가 (12f, 전진 0.5m)"
          onClick={() => {
            st().addRootMotionSegment(move.id);
            markSelected('rootMotion');
          }}
        >
          <Plus className="h-3 w-3" /> Add
        </button>
      }
    >
      <div className="flex items-stretch gap-2 rounded border border-forge-700 bg-forge-850 p-2" data-testid="rootmotion-total">
        <PathPreview move={move} />
        <div className="grid min-w-0 flex-1 grid-cols-[auto_1fr] items-baseline gap-x-2 gap-y-0.5 text-[11px]">
          <span className="text-[9.5px] font-semibold tracking-wider text-forge-300 uppercase col-span-2">Total @ f{Math.max(0, move.totalFrames - 1)}</span>
          <span className="text-forge-300">Forward</span>
          <span className="num font-semibold text-slate-100" data-testid="rootmotion-total-forward">
            {signed(total.forward)} m
          </span>
          <span className="text-forge-300">Right</span>
          <span className="num font-semibold text-slate-100" data-testid="rootmotion-total-right">
            {signed(total.right)} m
          </span>
          <span className="text-forge-300">Yaw</span>
          <span className="num font-semibold text-slate-100" data-testid="rootmotion-total-yaw">
            {signed(total.yawDeg, 1)}°
          </span>
        </div>
      </div>

      {segments.length === 0 ? (
        <div className="rounded border border-dashed border-forge-600 px-2 py-3 text-center text-[11px] text-forge-300">
          루트 모션이 없습니다 (제자리 모션). Add 또는 타임라인 Root Motion 트랙 클릭으로 전진·측면·회전 구간을 추가하세요.
        </div>
      ) : (
        <ul className="space-y-1">
          {segments.map((seg) => (
            <RootMotionItem key={seg.id} move={move} seg={seg} selected={seg.id === selectedId} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function RootMotionItem({ move, seg, selected }: { move: MoveData; seg: RootMotionSegment; selected: boolean }) {
  const ref = useScrollIntoViewWhen(selected);
  const last = Math.max(0, move.totalFrames - 1);
  const update = (patch: Partial<Omit<RootMotionSegment, 'id'>>, key: string) =>
    st().updateRootMotionSegment(move.id, seg.id, patch, { coalesceKey: `rm-${key}-${seg.id}` });
  return (
    <li
      ref={ref}
      data-testid={`rootmotion-item-${seg.id}`}
      aria-selected={selected}
      onClick={() => {
        st().selectRootMotion(seg.id);
        markSelected('rootMotion');
      }}
      className={`cursor-pointer space-y-1 rounded border px-1.5 py-1 transition-colors ${
        selected ? 'border-ember-500/60 bg-ember-500/10' : 'border-forge-700/60 hover:bg-forge-800'
      }`}
      style={{ boxShadow: `inset 2px 0 0 ${ROOT_MOTION_COLOR}` }}
    >
      <div className="flex items-center gap-1.5">
        <span className="w-6 shrink-0 font-mono text-[10px]" style={{ color: ROOT_MOTION_COLOR }}>
          RM
        </span>
        <MiniNumberInput
          ariaLabel="Root motion start frame"
          testId={`rootmotion-start-${seg.id}`}
          value={seg.startFrame}
          min={0}
          max={last}
          onChange={(v) => v !== null && update(editRangeEdge(seg, 'start', v, move.totalFrames), 'start')}
        />
        <span className="text-[10px] text-forge-400">–</span>
        <MiniNumberInput
          ariaLabel="Root motion end frame"
          testId={`rootmotion-end-${seg.id}`}
          value={seg.endFrame}
          min={0}
          max={last}
          onChange={(v) => v !== null && update(editRangeEdge(seg, 'end', v, move.totalFrames), 'end')}
        />
        <select
          className="input h-6 min-w-0 flex-1 px-1 text-[11px]"
          aria-label="Root motion easing"
          data-testid={`rootmotion-easing-${seg.id}`}
          value={seg.easing}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => st().updateRootMotionSegment(move.id, seg.id, { easing: e.target.value as RootMotionEasing })}
        >
          {ROOT_MOTION_EASINGS.map((e) => (
            <option key={e} value={e}>
              {ROOT_MOTION_EASING_LABELS[e]}
            </option>
          ))}
        </select>
        <button
          className="btn btn-ghost btn-icon h-5 w-5 hover:text-red-300"
          title="루트 모션 구간 삭제"
          aria-label="Delete root motion segment"
          data-testid={`btn-delete-rootmotion-${seg.id}`}
          onClick={(e) => {
            e.stopPropagation();
            st().removeRootMotionSegment(move.id, seg.id);
          }}
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5 pl-[30px]">
        <LabeledMini label="Fwd" unit="m" title="전진 거리 (캐릭터 정면, 음수 = 후퇴)">
          <MiniNumberInput
            ariaLabel="Forward meters"
            testId={`rootmotion-forward-${seg.id}`}
            value={seg.forwardMeters}
            min={-20}
            max={20}
            step={0.05}
            integer={false}
            className="w-full"
            onChange={(v) => v !== null && update({ forwardMeters: v }, 'fwd')}
          />
        </LabeledMini>
        <LabeledMini label="Right" unit="m" title="측면 이동 (+ = 캐릭터 오른쪽)">
          <MiniNumberInput
            ariaLabel="Lateral meters"
            testId={`rootmotion-lateral-${seg.id}`}
            value={seg.lateralMeters}
            min={-20}
            max={20}
            step={0.05}
            integer={false}
            className="w-full"
            onChange={(v) => v !== null && update({ lateralMeters: v }, 'lat')}
          />
        </LabeledMini>
        <LabeledMini label="Yaw" unit="°" title="회전 (+ = 오른쪽으로 회전, 위에서 봤을 때 시계 방향)">
          <MiniNumberInput
            ariaLabel="Yaw degrees"
            testId={`rootmotion-yaw-${seg.id}`}
            value={seg.yawDeg}
            min={-720}
            max={720}
            step={1}
            integer={false}
            className="w-full"
            onChange={(v) => v !== null && update({ yawDeg: v }, 'yaw')}
          />
        </LabeledMini>
      </div>
    </li>
  );
}

function LabeledMini({ label, unit, title, children }: { label: string; unit: string; title: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-0.5" title={title}>
      <span className="flex justify-between text-[9.5px] font-semibold tracking-wide text-slate-400 uppercase">
        <span>{label}</span>
        <span className="font-normal text-forge-400 normal-case">{unit}</span>
      </span>
      {children}
    </label>
  );
}

/** Top-down path of the root over the move (forward = up, character right = right). */
function PathPreview({ move }: { move: MoveData }) {
  const size = 64;
  const { d, end, heading } = useMemo(() => {
    const last = Math.max(0, move.totalFrames - 1);
    const pts: { x: number; y: number }[] = [];
    const n = Math.min(120, Math.max(2, last));
    for (let i = 0; i <= n; i++) {
      const c = toCharacterSpace(evaluateRootMotion(move, (i / n) * last));
      pts.push({ x: c.right, y: c.forward });
    }
    const ext = Math.max(0.5, ...pts.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))));
    const k = (size / 2 - 6) / ext;
    const map = (p: { x: number; y: number }) => ({ x: size / 2 + p.x * k, y: size / 2 - p.y * k });
    const mp = pts.map(map);
    return {
      d: mp.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' '),
      end: mp[mp.length - 1],
      heading: evaluateRootMotion(move, last).yawDeg,
    };
  }, [move]);
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0 rounded bg-forge-950"
      role="img"
      aria-label="Root motion path (top view)"
    >
      <line x1={size / 2} y1={4} x2={size / 2} y2={size - 4} stroke="rgba(86,99,126,0.5)" strokeWidth={1} />
      <line x1={4} y1={size / 2} x2={size - 4} y2={size / 2} stroke="rgba(86,99,126,0.5)" strokeWidth={1} />
      <path d={d} fill="none" stroke={ROOT_MOTION_COLOR} strokeWidth={1.6} strokeLinejoin="round" />
      <circle cx={size / 2} cy={size / 2} r={2.2} fill="#94a3b8" />
      <g transform={`translate(${end.x} ${end.y}) rotate(${heading})`}>
        <path d="M0 -5 L3.5 3 L0 1.5 L-3.5 3 Z" fill="#fde68a" />
      </g>
    </svg>
  );
}

// ----------------------------------------------------------------------------- feedback cues

/** Camera shake / SFX / VFX cues: list editor with a working preview per cue. */
export function FeedbackCueSection({ move }: { move: MoveData }) {
  const selectedId = useCombatStore((s) => s.selectedCueId);
  const cues = useMemo(() => getFeedbackCues(move), [move]);
  const [newType, setNewType] = useState<FeedbackCueType>('sfx_swing');

  return (
    <Section title={`Feedback cues (${cues.length})`} icon={<Sparkles className="h-3 w-3" />} testId="cue-editor">
      <div className="flex items-center gap-1.5">
        <select
          className="input h-6 flex-1 text-[11px]"
          aria-label="New cue type"
          data-testid="select-new-cue-type"
          value={newType}
          onChange={(e) => setNewType(e.target.value as FeedbackCueType)}
        >
          {FEEDBACK_CUE_TYPES.map((t) => (
            <option key={t} value={t}>
              {FEEDBACK_CUE_META[t].label}
            </option>
          ))}
        </select>
        <button
          className="btn h-6 px-2"
          data-testid="btn-add-cue"
          title="플레이헤드 위치에 큐 추가"
          onClick={() => {
            st().addFeedbackCue(move.id, { type: newType, ...(newType === 'camera_shake' ? { durationFrames: SHAKE_DEFAULT_DURATION } : {}) });
            markSelected('cue');
          }}
        >
          <Plus className="h-3 w-3" /> Add
        </button>
      </div>
      {cues.length === 0 ? (
        <div className="rounded border border-dashed border-forge-600 px-2 py-3 text-center text-[11px] text-forge-300">
          큐가 없습니다. 휘두르기/타격 효과음, 카메라 셰이크, 스파크 VFX 타이밍을 추가하세요. 재생 중 SFX가 자동으로 울립니다.
        </div>
      ) : (
        <ul className="space-y-1">
          {cues.map((c) => (
            <CueItem key={c.id} move={move} cue={c} selected={c.id === selectedId} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function CueItem({ move, cue, selected }: { move: MoveData; cue: FeedbackCue; selected: boolean }) {
  const ref = useScrollIntoViewWhen(selected);
  const markRef = useRef<HTMLSpanElement>(null);
  const raf = useRef(0);
  const [flash, setFlash] = useState(0);
  const meta = FEEDBACK_CUE_META[cue.type];
  const last = Math.max(0, move.totalFrames - 1);
  const sound = isSoundCue(cue.type);
  const usesDuration = cue.type === 'camera_shake' || cue.type === 'vfx_spark';
  const update = (patch: Partial<Omit<FeedbackCue, 'id'>>, key: string) =>
    st().updateFeedbackCue(move.id, cue.id, patch, { coalesceKey: `cue-${key}-${cue.id}` });

  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(0), 450);
    return () => clearTimeout(t);
  }, [flash]);

  /** Shakes the cue's marker with the real trauma model (same curve the viewport camera gets). */
  const runShake = () => {
    const el = markRef.current;
    if (!el || typeof requestAnimationFrame !== 'function') return;
    cancelAnimationFrame(raf.current);
    const dur = cue.durationFrames ?? SHAKE_DEFAULT_DURATION;
    const solo = { feedbackCues: [{ ...cue, frame: 0 }], hitstopFrames: 0 };
    const t0 = performance.now();
    const step = (now: number) => {
      const f = ((now - t0) / 1000) * 60;
      const s = evaluateCameraShake(solo, f, { seed: 1 });
      el.style.transform = `translate(${(s.offset[0] * 140).toFixed(2)}px, ${(s.offset[1] * 140).toFixed(2)}px) rotate(${(
        (s.rotation[2] * 180) /
        Math.PI *
        4
      ).toFixed(2)}deg)`;
      if (f < dur) raf.current = requestAnimationFrame(step);
      else el.style.transform = '';
    };
    raf.current = requestAnimationFrame(step);
  };

  const preview = () => {
    if (sound) void previewCue(cue);
    else if (cue.type === 'camera_shake') runShake();
    setFlash((n) => n + 1);
  };

  return (
    <li
      ref={ref}
      data-testid={`cue-item-${cue.id}`}
      aria-selected={selected}
      onClick={() => {
        st().selectCue(cue.id);
        markSelected('cue');
      }}
      className={`cursor-pointer space-y-1 rounded border px-1.5 py-1 transition-colors ${
        selected ? 'border-ember-500/60 bg-ember-500/10' : 'border-forge-700/60 hover:bg-forge-800'
      }`}
      style={{ boxShadow: `inset 2px 0 0 ${meta.color}` }}
    >
      <div className="flex items-center gap-1.5">
        <span ref={markRef} className="relative flex w-6 shrink-0 items-center justify-center" title={meta.description}>
          <span className="block h-2.5 w-2.5 rotate-45 rounded-[2px]" style={{ background: meta.color, boxShadow: `0 0 5px ${meta.color}88` }} />
          {flash > 0 && (
            <span
              key={flash}
              className="pointer-events-none absolute inset-0 m-auto h-2.5 w-2.5 animate-ping rounded-full"
              style={{ background: meta.color }}
              data-testid={`cue-preview-flash-${cue.id}`}
            />
          )}
        </span>
        <span className="text-[10px] text-forge-400">f</span>
        <MiniNumberInput
          ariaLabel="Cue frame"
          testId={`cue-frame-${cue.id}`}
          value={cue.frame}
          min={0}
          max={last}
          onChange={(v) => v !== null && update({ frame: v }, 'frame')}
        />
        <select
          className="input h-6 min-w-0 flex-1 px-1 text-[11px]"
          aria-label="Cue type"
          data-testid={`cue-type-${cue.id}`}
          value={cue.type}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => st().updateFeedbackCue(move.id, cue.id, { type: e.target.value as FeedbackCueType })}
        >
          {FEEDBACK_CUE_TYPES.map((t) => (
            <option key={t} value={t}>
              {FEEDBACK_CUE_META[t].label}
            </option>
          ))}
        </select>
        <button
          className="btn btn-ghost btn-icon h-5 w-5 hover:text-ember-300"
          title={sound ? '미리 듣기' : cue.type === 'camera_shake' ? '셰이크 미리보기 (트라우마 커브)' : '스파크 미리보기'}
          aria-label={`Preview ${meta.label} cue`}
          data-testid={`btn-preview-cue-${cue.id}`}
          onClick={(e) => {
            e.stopPropagation();
            preview();
          }}
        >
          <Play className="h-3 w-3" />
        </button>
        <button
          className="btn btn-ghost btn-icon h-5 w-5 hover:text-red-300"
          title="큐 삭제"
          aria-label={`Delete ${meta.label} cue`}
          data-testid={`btn-delete-cue-${cue.id}`}
          onClick={(e) => {
            e.stopPropagation();
            st().removeFeedbackCue(move.id, cue.id);
          }}
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5 pl-[30px]">
        <LabeledMini label="Intensity" unit="0–2" title="세기 (게인/트라우마). 1 초과는 과장된 연출용">
          <MiniNumberInput
            ariaLabel="Cue intensity"
            testId={`cue-intensity-${cue.id}`}
            value={cue.intensity}
            min={0}
            max={2}
            step={0.05}
            integer={false}
            className="w-full"
            onChange={(v) => v !== null && update({ intensity: v }, 'intensity')}
          />
        </LabeledMini>
        <LabeledMini
          label="Duration"
          unit="f"
          title={usesDuration ? `지속 프레임 (비우면 ${cue.type === 'camera_shake' ? `기본 ${SHAKE_DEFAULT_DURATION}f` : '엔진 기본값'})` : 'SFX에는 지속 시간이 없습니다 (사운드 길이는 고정)'}
        >
          <MiniNumberInput
            ariaLabel="Cue duration frames"
            testId={`cue-duration-${cue.id}`}
            value={cue.durationFrames ?? null}
            min={1}
            max={600}
            allowEmpty
            disabled={!usesDuration}
            placeholder={cue.type === 'camera_shake' ? String(SHAKE_DEFAULT_DURATION) : '—'}
            className="w-full"
            onChange={(v) => update({ durationFrames: v ?? undefined }, 'duration')}
          />
        </LabeledMini>
        <LabeledMini label="Pitch" unit="×" title={sound ? '피치 배율 (1 = 기본, 비우면 1)' : '피치는 SFX 큐에만 적용됩니다'}>
          <MiniNumberInput
            ariaLabel="Cue pitch"
            testId={`cue-pitch-${cue.id}`}
            value={cue.pitch ?? null}
            min={0.25}
            max={4}
            step={0.05}
            integer={false}
            allowEmpty
            disabled={!sound}
            placeholder="1"
            className="w-full"
            onChange={(v) => update({ pitch: v ?? undefined }, 'pitch')}
          />
        </LabeledMini>
      </div>
    </li>
  );
}
