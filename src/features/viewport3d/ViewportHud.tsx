import { useMemo } from 'react';
import { getPhaseAtFrame, getWindowsAtFrame, lastFrame } from '../../lib/combatMath';
import { MOTION_TYPE_LABELS, WINDOW_TYPES, WINDOW_TYPE_META } from '../../lib/constants';
import { useActiveEnemy, useActiveMove, useCombatStore } from '../../store/useCombatStore';
import { landedHits } from './hits';
import { HITBOX_COLORS } from './scene/Hitboxes';
import { useHitEvents } from './useViewportData';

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
  const frame = useCombatStore((s) => s.currentFrame);
  const events = useHitEvents();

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
    return { phase, chips, landed, damage, poise, impact, broken };
  }, [move, frame, events]);

  if (!move || !info) {
    return (
      <div
        className="pointer-events-none absolute top-2 left-2 z-40 rounded-md border border-forge-700 bg-forge-950/85 px-3 py-2 text-xs text-slate-400 backdrop-blur-sm"
        data-testid="viewport-hud"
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
      className="pointer-events-none absolute top-2 left-2 z-40 flex max-w-[60%] flex-col gap-1.5 rounded-md border border-forge-700 bg-forge-950/80 px-3 py-2 text-xs backdrop-blur-sm"
      data-testid="viewport-hud"
      data-frame={frame}
      data-phase={info.phase}
      data-hit={hit ? 'true' : 'false'}
      data-hit-count={info.landed.length}
    >
      <div className="flex items-baseline gap-2">
        <span className="truncate text-[13px] font-semibold text-slate-100">{move.name}</span>
        <span className="text-[10px] tracking-wide text-slate-400 uppercase">{MOTION_TYPE_LABELS[move.motionType]}</span>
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
            {info.impact ? <b className="text-orange-200">IMPACT </b> : 'HIT '}×{info.landed.length} · {Math.round(info.damage)} dmg ·{' '}
            {Math.round(info.poise)}
            {enemy ? `/${enemy.maxPoise}` : ''} poise
            {info.broken && <b className="ml-1 text-fuchsia-300">BREAK</b>}
          </span>
        ) : (
          <span className="text-slate-400">{events.length ? `no contact yet (${events.length} pending)` : 'no contact with dummy'}</span>
        )}
      </div>
    </div>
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
    <div className="pointer-events-none absolute bottom-2 left-2 z-40 flex flex-wrap gap-x-3 gap-y-1 rounded border border-forge-700/70 bg-forge-950/70 px-2 py-1 text-[10px] text-slate-400">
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
