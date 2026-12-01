import { useMemo } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { MoveData } from '../../types/combat';
import { getPhaseAtFrame, getWindowsAtFrame, lastFrame } from '../../lib/combatMath';
import { MOTION_TYPE_LABELS, WINDOW_TYPES, WINDOW_TYPE_META } from '../../lib/constants';
import { hurtboxScaleAt } from '../../lib/hurtbox';
import { useActiveEnemy, useActiveMove, useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { usePlaybackFx } from '../../store/usePlaybackFx';
import { getDisplayFeel, useDisplayFrameInt } from './displayFeel';
import { type HitEvent, landedHits } from './hits';
import { getResponseFrame } from './motionProbes';
import { useModelStore } from './modelStore';
import { HITBOX_COLORS } from './scene/Hitboxes';
import { DISPLACED_EPS_M, victimDisplacement } from './scene/Hurtboxes';
import type { HitAnalysis } from './studioHits';
import { useHitAnalysis } from './useViewportData';

const PHASE_COLOR: Record<string, string> = {
  startup: WINDOW_TYPE_META.startup.color,
  active: WINDOW_TYPE_META.active.color,
  recovery: WINDOW_TYPE_META.recovery.color,
  neutral: '#64748b',
};

/** Top-left DOM overlay: move, frame, phase, active window chips and hit indicator. */
export function ViewportHud() {
  const move = useActiveMove();
  const enemy = useActiveEnemy();
  const currentFrame = useCombatStore((s) => s.currentFrame);
  const frame = useDisplayFrameInt();
  const analysis = useHitAnalysis();
  const events = analysis?.events ?? NO_EVENTS;

  const info = useMemo(() => {
    if (!move) return null;
    const phase = getPhaseAtFrame(move, frame);
    const present = new Set(getWindowsAtFrame(move, frame).map((w) => w.type));
    // The phase badge already shows startup/active/recovery: list only the extra windows here.
    const chips = WINDOW_TYPES.filter((t) => present.has(t) && t !== phase);
    const landed = landedHits(events, frame);
    const damage = landed.reduce((s, e) => s + e.damage, 0);
    const poise = landed.length ? landed[landed.length - 1].cumulativePoise : 0;
    const impact = landed.some((e) => frame - e.contactFrame <= Math.max(0, move.hitstopFrames));
    const broken = landed.some((e) => e.poiseBreak);
    const blocked = landed.some((e) => e.blocked);
    return { phase, chips, landed, damage, poise, impact, broken, blocked };
  }, [move, frame, events]);

  if (!move || !info) {
    return (
      <div
        className="pointer-events-none absolute top-2 left-2 z-40 @max-2xl:top-auto @max-2xl:bottom-12 rounded-md border border-forge-700 bg-forge-950/85 px-3 py-2 text-xs text-slate-400 backdrop-blur-sm"
        data-testid="viewport-hud"
        id="viewport-hud"
        data-frame={0}
        data-phase="neutral"
        data-hit="false"
      >
        <div className="font-semibold text-slate-300">No move selected</div>
        <div className="mt-0.5 text-[11px]">Pick a move in the list on the left to preview it.</div>
      </div>
    );
  }

  const hit = info.landed.length > 0;
  return (
    <div
      className="pointer-events-none absolute top-2 left-2 z-40 @max-2xl:top-auto @max-2xl:bottom-12 flex max-w-[60%] flex-col gap-1.5 rounded-md border border-forge-700 bg-forge-950/80 px-3 py-2 text-xs backdrop-blur-sm"
      data-testid="viewport-hud"
      id="viewport-hud"
      data-frame={currentFrame}
      data-phase={info.phase}
      data-hit={hit ? 'true' : 'false'}
      data-hit-count={info.landed.length}
      data-blocked={info.blocked ? 'true' : 'false'}
    >
      <div className="flex items-baseline gap-2">
        <span className="truncate text-[13px] font-semibold text-slate-100">{move.name}</span>
        <span className="text-[11px] tracking-wide text-slate-400 uppercase">{MOTION_TYPE_LABELS[move.motionType]}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className="num mr-1 font-mono text-[12px] text-slate-200">
          F {frame}
          <span className="text-slate-400">/{lastFrame(move)}</span>
        </span>
        <span
          className="badge"
          title="Current phase"
          style={{ background: `${PHASE_COLOR[info.phase]}26`, color: PHASE_COLOR[info.phase], border: `1px solid ${PHASE_COLOR[info.phase]}66` }}
        >
          {info.phase}
        </span>
        {info.chips.map((t) => {
          const m = WINDOW_TYPE_META[t];
          return (
            <span
              key={t}
              className="badge"
              title={m.description}
              style={{ background: `${m.color}22`, color: m.color, border: `1px solid ${m.color}55` }}
            >
              {m.label}
            </span>
          );
        })}
      </div>
      <div className="flex items-center gap-2 text-[11px]">
        <span
          className={`inline-block h-2 w-2 rounded-full ${info.impact ? 'animate-pulse' : ''}`}
          style={{ background: hit ? (info.impact ? '#fff1e6' : HITBOX_COLORS.activeSolid) : '#334155' }}
        />
        {hit ? (
          <span className="num text-slate-200">
            {info.blocked && <b className="mr-1 text-sky-300">GUARD</b>}
            {info.impact ? <b className="text-orange-200">IMPACT </b> : 'HIT '}×{info.landed.length} · {Math.round(info.damage)} dmg ·{' '}
            {Math.round(info.poise)}
            {enemy ? `/${enemy.maxPoise}` : ''} poise
            {info.broken && <b className="ml-1 text-fuchsia-300">BREAK</b>}
          </span>
        ) : (
          <span className="text-slate-400">{events.length ? `no contact yet (${events.length} pending)` : 'no contact with dummy'}</span>
        )}
      </div>
      <FeelHudLines move={move} frame={frame} analysis={analysis} />
    </div>
  );
}

const NO_EVENTS: HitEvent[] = [];

/** Phase 4 HUD lines: victim state, low-profile hurtbox, response frame + latency, tick-rate honesty. */
function FeelHudLines({ move, frame, analysis }: { move: MoveData; frame: number; analysis: HitAnalysis | null }) {
  const latency = useLabStore((s) => s.inputLatencyFrames);
  // Re-render on rig / playback changes that move the response frame or the victim state.
  const model = useModelStore((s) => s.model);
  const mode = useModelStore((s) => s.mode);
  const clip = useModelStore((s) => s.activeClipName);
  usePlaybackFx((s) => s.victim.phase);
  const response = useMemo(() => getResponseFrame(move), [move, model, mode, clip]);
  const scale = hurtboxScaleAt(move, frame);
  const victim = getDisplayFeel().tick.victim;
  const showHurtboxes = useLabStore((s) => s.showHurtboxes);
  const displaced = victimDisplacement(victim);
  const sampling = analysis?.sampling;
  const honest = !!sampling && (sampling.fps < 60 || sampling.frameDropPct > 0);
  const missed = analysis?.missed ?? [];
  return (
    <>
      {victim.phase !== 'idle' && (
        <div className="text-[11px] text-slate-300" data-testid="viewport-victim-state" data-phase={victim.phase} data-reaction={victim.reaction ?? 'legacy'}>
          Victim <b className="text-amber-200 uppercase">{victim.phase}</b>
          {victim.reaction && <span className="text-slate-400"> · {victim.reaction}</span>}
          {victim.phase !== 'hitstop' && <span className="text-slate-400"> {Math.round(victim.phaseProgress * 100)}%</span>}
        </div>
      )}
      {showHurtboxes && displaced > DISPLACED_EPS_M && (
        <div
          className="num text-[11px] text-lime-300/80"
          data-testid="viewport-hurtbox-rest"
          data-displaced={displaced.toFixed(2)}
          title="Studio 판정은 더미의 정지 위치에서 계산합니다. 넉백으로 밀려난 더미 대신 흐리게 그린 허트박스 위치가 판정 위치입니다."
        >
          Dummy hurtboxes = hit-test position (rest) · dummy pushed {displaced.toFixed(2)} m
        </div>
      )}
      {(scale.heightScale !== 1 || scale.radiusScale !== 1) && (
        <div
          className="text-[11px] text-cyan-300"
          data-testid="viewport-hurtbox-scale"
          data-height-scale={scale.heightScale.toFixed(2)}
          data-radius-scale={scale.radiusScale.toFixed(2)}
          title="이 프레임에 허트박스 윈도우가 플레이어 허트박스를 변형합니다 (로우 프로파일 등)"
        >
          Hurtbox ×{scale.heightScale.toFixed(2)} height · ×{scale.radiusScale.toFixed(2)} radius
        </div>
      )}
      <div
        className="num text-[11px] text-slate-400"
        data-testid="viewport-response"
        data-response-frame={response ?? ''}
        data-latency={latency}
        title="반응 프레임: 포즈가 0프레임과 눈에 띄게 달라지는 첫 프레임. 입력 지연(Lab)을 더하면 플레이어가 입력 후 변화를 보는 시점입니다."
      >
        Response {response === null ? '—' : `F${response}`} · input latency {latency}f
        {response !== null && latency > 0 && <span className="text-slate-300"> → visible F{response + latency}</span>}
      </div>
      {honest && sampling && (
        <div
          className="text-[11px] text-slate-300"
          data-testid="viewport-tickrate"
          data-fps={sampling.fps}
          data-mode={sampling.sweep ? 'swept' : 'discrete'}
          data-drop={sampling.frameDropPct}
          data-missed={missed.length}
          title={
            sampling.sweep
              ? '스윕 판정: 틱 사이의 60Hz 프레임을 보간해 검사합니다 (히트는 그 다음 틱에 등록).'
              : '이산 판정: 시뮬레이션 틱 프레임에서만 히트를 검사합니다. 짧은 판정은 통째로 건너뛸 수 있습니다.'
          }
        >
          Sim {sampling.fps} fps{sampling.frameDropPct > 0 ? ` · ${sampling.frameDropPct}% drops` : ''} ·{' '}
          {sampling.sweep ? 'swept hits' : 'discrete hits (ticks only)'}
        </div>
      )}
      {honest && sampling && missed.length > 0 && (
        <div
          className="flex items-start gap-1 rounded border border-amber-700/70 bg-amber-950/60 px-1.5 py-1 text-[11px] text-amber-200"
          data-testid="viewport-tickrate-missed"
          data-count={missed.length}
          role="alert"
        >
          <TriangleAlert size={12} className="mt-px shrink-0" />
          <span>
            MISSED {missed.length} hit{missed.length > 1 ? 's' : ''} at {sampling.fps} fps ({sampling.sweep ? 'swept' : 'discrete'}):{' '}
            {missed.map((e) => `${e.hitbox.name || e.hitbox.id} (60 fps lands F${e.contactFrame})`).join(', ')}
          </span>
        </div>
      )}
    </>
  );
}

/** Small color legend (bottom-left). */
export function ViewportLegend() {
  const items: { label: string; color: string; ring?: boolean }[] = [
    { label: 'Active hitbox', color: HITBOX_COLORS.activeSolid },
    { label: 'Inactive', color: HITBOX_COLORS.ghostWire, ring: true },
    { label: 'Selected', color: HITBOX_COLORS.selected },
    { label: 'I-frame', color: '#bfe6ff' },
    { label: 'Hyper armor', color: WINDOW_TYPE_META.hyper_armor.color },
  ];
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 z-40 flex flex-wrap gap-x-3 gap-y-1 rounded border border-forge-700/70 bg-forge-950/80 px-2 py-1 text-[11px] text-slate-400">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1">
          <span
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={i.ring ? { border: `1px solid ${i.color}` } : { background: i.color, opacity: 0.85 }}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}
