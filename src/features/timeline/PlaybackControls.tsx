import { memo, useMemo } from 'react';
import { Gamepad2, Hourglass, Timer } from 'lucide-react';
import type { MoveData } from '../../types/combat';
import { PREVIEW_FPS_OPTIONS } from '../../lib/constants';
import { useCombatStore } from '../../store/useCombatStore';
import { LAB_LIMITS, useLabStore } from '../../store/useLabStore';
import { usePlaybackFx } from '../../store/usePlaybackFx';
import { getStudioContacts, hasContactProvider } from '../../store/studioBridge';
import { countRumblePads } from '../feel/rumble';
import { describeRealTime, getStudioFeelTimeline } from './playbackEngine';
import { useStudioBridgeVersion } from './useStudioBridgeVersion';

/** Frame-drop percentages offered in the transport (the Lab drawer allows any 0..50). */
export const FRAME_DROP_STEPS = [0, 5, 10, 20, 30, 50] as const;

/** Real-time breakdown of the active move with the current Studio settings (memoized). */
export function useRealTime(move: MoveData) {
  const feel = useCombatStore((s) => s.project.feelOptions);
  const hitstopPlayback = useLabStore((s) => s.hitstopPlayback);
  // contacts depend on the dummy setup / hurtboxes / rig (viewport provider): key on the bridge version
  const bridgeVersion = useStudioBridgeVersion();
  return useMemo(() => {
    void bridgeVersion;
    const contacts = getStudioContacts(move);
    const tl = getStudioFeelTimeline(move, contacts, { feel, hitstopPlayback });
    const noSlow = hitstopPlayback ? getStudioFeelTimeline(move, contacts, { feel, hitstopPlayback }, { slowMo: false }) : tl;
    return { ...describeRealTime(tl, noSlow), contacts: tl.contacts.length, geometry: hasContactProvider() };
  }, [move, feel, hitstopPlayback, bridgeVersion]);
}

/** Hitstop-playback switch + real-time readout + live HITSTOP / SLOW-MO chip + rumble indicator + preview fps / drops. */
export const FeelPlaybackBar = memo(function FeelPlaybackBar({ move }: { move: MoveData }) {
  const hitstopPlayback = useLabStore((s) => s.hitstopPlayback);
  const previewFps = useLabStore((s) => s.previewFps);
  const frameDropPct = useLabStore((s) => s.frameDropPct);
  const rt = useRealTime(move);
  const lab = useLabStore.getState;
  const dropOptions = useMemo(() => {
    const opts: number[] = [...FRAME_DROP_STEPS];
    if (!opts.includes(frameDropPct)) opts.push(frameDropPct);
    return opts.sort((a, b) => a - b);
  }, [frameDropPct]);

  return (
    <div
      className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-forge-700 bg-forge-900 px-2 py-1 text-[11px]"
      data-testid="timeline-feelbar"
    >
      <button
        type="button"
        className={`btn h-6 shrink-0 px-2 text-[11px] ${hitstopPlayback ? 'btn-active' : 'btn-ghost'}`}
        data-testid="btn-hitstop-playback"
        aria-pressed={hitstopPlayback}
        title={
          hitstopPlayback
            ? '히트스톱 재생 켜짐: 타격 시 재생 헤드가 멈추고(또는 느려지고) 슬로 모션 큐가 적용됩니다. 끄면 순수 프레임 데이터 재생'
            : '히트스톱 재생 꺼짐: 순수 프레임 데이터 재생 (1틱 = 1프레임)'
        }
        onClick={() => lab().setHitstopPlayback(!hitstopPlayback)}
      >
        <Hourglass size={12} /> Hitstop {hitstopPlayback ? 'on' : 'off'}
      </button>

      <span
        className="num flex shrink-0 items-center gap-1 font-mono text-slate-300"
        data-testid="playback-realtime"
        data-real-ticks={rt.realTicks}
        data-stop-ticks={rt.stopTicks}
        data-slow-ticks={rt.slowTicks}
        title={`실제 재생 시간 (히트스톱 / 슬로 모션 포함) · 접촉 ${rt.contacts}회 (${rt.geometry ? '뷰포트 판정' : '히트박스 첫 프레임 예측'})`}
      >
        <Timer size={12} className="text-forge-400" aria-hidden="true" />
        {rt.text}
      </span>

      <PlaybackStateChip />
      <RumbleIndicator />

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <span className="label" title="미리보기 프레임레이트: 낮은 fps 게임이 실제로 보여주는 틱만 표시">
          Preview
        </span>
        <div className="flex overflow-hidden rounded border border-forge-600" role="group" aria-label="Preview fps">
          {PREVIEW_FPS_OPTIONS.map((fps) => (
            <button
              key={fps}
              type="button"
              className={`num h-6 px-1.5 text-[11px] font-semibold ${
                previewFps === fps ? 'bg-ember-500/20 text-ember-300' : 'bg-forge-800 text-slate-400 hover:bg-forge-700 hover:text-slate-200'
              }`}
              data-testid={`preview-fps-${fps}`}
              aria-pressed={previewFps === fps}
              title={`${fps} fps 게임이 보여주는 틱만 재생`}
              onClick={() => lab().setPreviewFps(fps)}
            >
              {fps}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1" title="프레임 드랍 시뮬레이션: 드랍된 틱은 표시되지 않고 다음 틱이 따라잡습니다">
          <span className="label">Drop</span>
          <select
            className="input h-6 w-[4.75rem] py-0 text-[11px]"
            value={frameDropPct}
            data-testid="preview-frame-drop"
            aria-label="Frame drop percent"
            onChange={(e) => lab().setFrameDropPct(Math.min(LAB_LIMITS.frameDropPct.max, Number(e.target.value)))}
          >
            {dropOptions.map((p) => (
              <option key={p} value={p}>
                {p}%
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
});

/** Live state chip: HITSTOP (freeze / slow) or SLOW-MO while it happens during playback. */
export const PlaybackStateChip = memo(function PlaybackStateChip() {
  const playing = usePlaybackFx((s) => s.source === 'playing');
  const hitstop = usePlaybackFx((s) => s.hitstop.active);
  const mode = usePlaybackFx((s) => s.hitstop.mode);
  const slowMo = usePlaybackFx((s) => s.timeScale < 0.999);
  const scale = usePlaybackFx((s) => s.timeScale);
  const state = !playing ? 'idle' : hitstop ? 'hitstop' : slowMo ? 'slowmo' : 'playing';
  const label = state === 'hitstop' ? (mode === 'slow' ? 'HITSTOP · SLOW' : 'HITSTOP') : state === 'slowmo' ? `SLOW-MO ×${scale.toFixed(2)}` : '';
  const color = state === 'hitstop' ? '#f87171' : '#2dd4bf'; // red-400: ≥4.5:1 on its own tint
  return (
    <span
      className={`num shrink-0 rounded px-1.5 py-px font-mono text-[11px] font-bold tracking-wide transition-opacity ${label ? 'opacity-100' : 'opacity-0'}`}
      style={{ color, background: `${color}22`, boxShadow: `inset 0 0 0 1px ${color}66`, minWidth: 64 }}
      data-testid="playback-state"
      data-state={state}
      aria-live="off"
      aria-hidden={label ? undefined : true}
    >
      {label || 'HITSTOP'}
    </span>
  );
});

/** On-screen rumble meter (rumble cues are visible without a gamepad). */
export const RumbleIndicator = memo(function RumbleIndicator() {
  const level = usePlaybackFx((s) => s.camera.rumble);
  const odd = usePlaybackFx((s) => s.tick % 2 === 1);
  const active = level > 0.001;
  const pads = active ? countRumblePads() : 0;
  return (
    <span
      className="flex shrink-0 items-center gap-1"
      data-testid="rumble-indicator"
      data-level={level.toFixed(2)}
      data-active={active}
      data-pads={pads}
      title={active ? `진동 ${Math.round(level * 100)}% · 게임패드 ${pads}개` : '진동 (rumble 큐 재생 시 표시)'}
    >
      <Gamepad2
        size={13}
        aria-hidden="true"
        className={active ? 'text-violet-300' : 'text-forge-500'}
        style={active ? { transform: `translateX(${(odd ? 1 : -1) * 1.5 * level}px)` } : undefined}
      />
      <span className="h-1.5 w-10 overflow-hidden rounded-sm bg-forge-800">
        <span className="block h-full bg-violet-400" style={{ width: `${Math.round(level * 100)}%` }} />
      </span>
    </span>
  );
});
