import { ShieldOff } from 'lucide-react';
import { COMBO_INPUT_META, WINDOW_TYPE_META } from '../../lib/constants';
import { INPUT_BUFFER_FRAMES, type DuelAction } from './duelEngine';
import { type DuelHud as Hud, useDuelStore } from './duelRuntime';
import { perfectParryEnd } from './patternMath';

const pct = (v: number, max: number) => `${max > 0 ? Math.max(0, Math.min(100, (v / max) * 100)) : 0}%`;

function StatBar({ testId, label, value, max, color, height = 'h-2.5' }: { testId: string; label: string; value: number; max: number; color: string; height?: string }) {
  return (
    <div
      className="flex flex-col gap-0.5"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(value)}
      data-testid={testId}
      data-value={Math.round(value)}
      data-max={Math.round(max)}
    >
      <div className="flex justify-between text-[10px] font-semibold tracking-wide text-slate-300 uppercase">
        <span>{label}</span>
        <span className="num text-slate-400">
          {Math.round(value)} / {Math.round(max)}
        </span>
      </div>
      <div className={`${height} overflow-hidden rounded-sm bg-forge-950/80 ring-1 ring-white/10`}>
        <div className="h-full transition-[width] duration-100" style={{ width: pct(value, max), background: color }} />
      </div>
    </div>
  );
}

const BUFFER_KEYS: { action: DuelAction; key: string; label: string; color: string }[] = [
  { action: 'light', key: 'J', label: 'Light', color: COMBO_INPUT_META.light.color },
  { action: 'heavy', key: 'K', label: 'Heavy', color: COMBO_INPUT_META.heavy.color },
  { action: 'dodge', key: '␣', label: 'Dodge', color: COMBO_INPUT_META.dodge.color },
  { action: 'parry', key: 'F', label: 'Parry', color: COMBO_INPUT_META.parry.color },
];

function InputBuffer({ buffer }: { buffer: Hud['player']['buffer'] }) {
  return (
    <div
      className="flex items-center gap-1.5"
      data-testid="duel-input-buffer"
      data-action={buffer?.action ?? 'none'}
      data-frames-left={buffer?.framesLeft ?? 0}
      title={`Input buffer: a press is kept for ${INPUT_BUFFER_FRAMES} frames until the move can transition`}
    >
      <span className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Buffer</span>
      {BUFFER_KEYS.map((k) => {
        const on = buffer?.action === k.action;
        return (
          <span
            key={k.action}
            className={`relative flex h-5 min-w-7 items-center justify-center overflow-hidden rounded border px-1 font-mono text-[10px] ${on ? 'text-white' : 'border-forge-600 text-forge-400'}`}
            style={on ? { borderColor: k.color, background: `${k.color}33` } : undefined}
            title={k.label}
          >
            {k.key}
            {on && buffer && (
              <span className="absolute bottom-0 left-0 h-0.5" style={{ width: pct(buffer.framesLeft, INPUT_BUFFER_FRAMES), background: k.color }} />
            )}
          </span>
        );
      })}
    </div>
  );
}

const PHASE_COLOR: Record<string, string> = {
  startup: WINDOW_TYPE_META.startup.color,
  active: WINDOW_TYPE_META.active.color,
  recovery: WINDOW_TYPE_META.recovery.color,
  idle: '#64748b',
};

function PlayerPanel({ hud, weaponName }: { hud: Hud; weaponName: string }) {
  const p = hud.player;
  return (
    <div className="pointer-events-none absolute top-2 left-2 flex w-64 flex-col gap-1.5 rounded-md border border-white/10 bg-forge-950/75 p-2 backdrop-blur-sm">
      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-200">
        <span>Player</span>
        <span className="truncate text-[10px] font-normal text-slate-400">{weaponName}</span>
      </div>
      <StatBar testId="duel-player-hp" label="HP" value={p.hp} max={p.maxHp} color="linear-gradient(90deg,#16a34a,#4ade80)" />
      <StatBar testId="duel-player-stamina" label="Stamina" value={p.stamina} max={p.maxStamina} color="linear-gradient(90deg,#ca8a04,#facc15)" height="h-1.5" />
      <div className="flex items-center gap-1.5 text-[10px]" data-testid="duel-player-move" data-phase={p.phase}>
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: PHASE_COLOR[p.phase] }} />
        <span className="truncate text-slate-200">
          {p.state === 'hitstun' ? 'Hit stun' : p.state === 'dead' ? 'Down' : (p.moveName ?? 'Ready')}
        </span>
        {p.moveName && (
          <span className="num text-slate-400">
            f{p.moveFrame}/{p.moveTotal} · {p.phase}
          </span>
        )}
        {p.invulnerable && <span className="badge bg-slate-100/15! text-white!">I-frame</span>}
        {p.armored && <span className="badge bg-purple-500/25! text-purple-200!">Armor</span>}
      </div>
      <InputBuffer buffer={p.buffer} />
    </div>
  );
}

function EnemyPanel({ hud, name }: { hud: Hud; name: string }) {
  const e = hud.enemy;
  return (
    <div className="pointer-events-none absolute top-2 right-2 flex w-64 flex-col gap-1.5 rounded-md border border-white/10 bg-forge-950/75 p-2 backdrop-blur-sm">
      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-200">
        <span className="truncate">{name}</span>
        <span className={`badge ${e.phase === 2 ? 'bg-red-900/60! text-red-200!' : ''}`} data-testid="duel-enemy-phase" data-phase={e.phase}>
          Phase {e.phase}
        </span>
      </div>
      <StatBar testId="duel-enemy-hp" label="HP" value={e.hp} max={e.maxHp} color="linear-gradient(90deg,#b91c1c,#f87171)" />
      <StatBar testId="duel-enemy-poise" label="Poise" value={e.poise} max={e.maxPoise} color="linear-gradient(90deg,#7e22ce,#c084fc)" height="h-1.5" />
      <div className="text-[10px] text-slate-400" data-testid="duel-enemy-state" data-ai={e.ai}>
        {e.ai === 'approach' && 'Spacing'}
        {e.ai === 'attack' && (e.pattern?.name ?? 'Attacking')}
        {e.ai === 'parried' && <span className="text-sky-300">Parried — punish {e.stunLeft}f</span>}
        {e.ai === 'stagger' && <span className="text-purple-300">Staggered — {e.stunLeft}f</span>}
        {e.ai === 'dead' && <span className="text-ember-300">Defeated</span>}
      </div>
    </div>
  );
}

const TELEGRAPH_LABEL: Record<string, string> = {
  windup: 'Wind-up',
  telegraph: 'Telegraph',
  active: 'Active',
  recovery: 'Recovery',
  tail: 'Recovering',
  none: '',
};

function TelegraphBar({ hud }: { hud: Hud }) {
  const e = hud.enemy;
  const p = e.pattern;
  const total = p?.totalFrames ?? 1;
  return (
    <div
      className="pointer-events-none absolute bottom-9 left-1/2 w-[min(520px,70%)] -translate-x-1/2 rounded-md border border-white/10 bg-forge-950/75 px-2.5 py-1.5 backdrop-blur-sm"
      data-testid="duel-telegraph"
      data-pattern-id={p?.id ?? ''}
      data-phase={e.patternPhase}
      data-enemy-phase={e.phase}
      data-unguardable={p?.unguardable ? 'true' : 'false'}
      data-frame={p ? e.patternFrame : -1}
    >
      <div className="mb-1 flex items-center gap-2 text-[11px]">
        {p ? (
          <>
            <span className={`font-semibold ${p.unguardable ? 'text-red-300' : 'text-slate-100'}`}>{p.name}</span>
            {p.unguardable && (
              <span className="badge bg-red-950! text-red-300!">
                <ShieldOff size={10} /> Unguardable — evade
              </span>
            )}
            <span className="ml-auto num text-[10px] text-slate-400">
              f{e.patternFrame}/{p.totalFrames} · {TELEGRAPH_LABEL[e.patternPhase]}
            </span>
            {e.inParryWindow && !p.unguardable && <span className="badge bg-fuchsia-500/30! text-fuchsia-100!">Parry!</span>}
          </>
        ) : (
          <span className="text-slate-400">{e.ai === 'parried' || e.ai === 'stagger' ? 'Punish window' : e.ai === 'dead' ? 'Fight over' : 'No attack in progress'}</span>
        )}
      </div>
      <div className="relative h-2 overflow-hidden rounded-sm bg-forge-900 ring-1 ring-white/10">
        {p && (
          <>
            <div className="absolute inset-y-0" style={{ left: pct(p.telegraphStart, total), width: pct(p.activeStart - p.telegraphStart, total), background: `${WINDOW_TYPE_META.startup.color}aa` }} />
            <div className="absolute inset-y-0" style={{ left: pct(p.activeStart, total), width: pct(p.activeEnd - p.activeStart + 1, total), background: WINDOW_TYPE_META.active.color }} />
            <div className="absolute inset-y-0" style={{ left: pct(p.activeEnd + 1, total), width: pct(p.recoveryEnd - p.activeEnd, total), background: `${WINDOW_TYPE_META.recovery.color}aa` }} />
            {!p.unguardable && (
              <>
                <div className="absolute bottom-0 h-1" style={{ left: pct(p.parryStart, total), width: pct(p.parryEnd - p.parryStart + 1, total), background: `${COMBO_INPUT_META.parry.color}99` }} />
                <div className="absolute bottom-0 h-1" style={{ left: pct(p.parryStart, total), width: pct(perfectParryEnd(p) - p.parryStart + 1, total), background: COMBO_INPUT_META.parry.color }} />
              </>
            )}
            <div className="absolute -inset-y-0.5 w-0.5 bg-white" style={{ left: pct(e.patternFrame + 0.5, total) }} />
          </>
        )}
      </div>
    </div>
  );
}

/** HUD overlay on top of the arena canvas (re-renders at the throttled HUD rate only). */
export function DuelHud({ weaponName, enemyName }: { weaponName: string; enemyName: string }) {
  const hud = useDuelStore((s) => s.hud);
  if (!hud) return null;
  return (
    <>
      <PlayerPanel hud={hud} weaponName={weaponName} />
      <EnemyPanel hud={hud} name={enemyName} />
      <TelegraphBar hud={hud} />
    </>
  );
}
