import { Crosshair, Shield, ShieldOff } from 'lucide-react';
import { COMBO_INPUT_META, HIT_REACTION_META, WINDOW_TYPE_META } from '../../lib/constants';
import { useLabStore } from '../../store/useLabStore';
import type { DuelAction } from './duelEngine';
import { type DuelEnemyHud, type DuelHud as Hud, useDuelStore } from './duelRuntime';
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
      <div className="flex justify-between text-[11px] font-semibold tracking-wide text-slate-300 uppercase">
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
  { action: 'jump', key: 'I', label: 'Jump', color: COMBO_INPUT_META.jump.color },
];

function InputBuffer({ buffer, max }: { buffer: Hud['player']['buffer']; max: number }) {
  return (
    <div
      className="flex flex-wrap items-center gap-1"
      data-testid="duel-input-buffer"
      data-action={buffer?.action ?? 'none'}
      data-frames-left={buffer?.framesLeft ?? 0}
      data-max={max}
      title={`Input buffer: a press is kept for ${max} frames until the move can transition (per move, legacy 10)`}
    >
      <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Buffer</span>
      {BUFFER_KEYS.map((k) => {
        const on = buffer?.action === k.action;
        return (
          <span
            key={k.action}
            className={`relative flex h-5 min-w-6 items-center justify-center overflow-hidden rounded border px-1 font-mono text-[11px] ${on ? 'text-white' : 'border-forge-600 text-forge-400'}`}
            style={on ? { borderColor: k.color, background: `${k.color}33` } : undefined}
            title={k.label}
          >
            {k.key}
            {on && buffer && (
              <span className="absolute bottom-0 left-0 h-0.5" style={{ width: pct(buffer.framesLeft, max), background: k.color }} />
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

const GUARD_LABEL: Record<Hud['player']['guard'], string> = {
  off: 'No guard',
  down: 'Guard (hold L)',
  startup: 'Raising guard',
  raised: 'GUARD',
  blockstun: 'Blockstun',
  broken: 'GUARD BROKEN',
};

const HIT_STATE_COLOR: Record<Hud['player']['hitState'], string> = { none: '#94a3b8', hit: '#4ade80', blocked: '#93c5fd' };

/** v3 strip: guard state, charge bar, hit state of the current move, hitstop. */
function PlayerV3Strip({ p, freeze }: { p: Hud['player']; freeze: number }) {
  const charge = p.charge;
  const stop = Math.max(freeze, p.hitstop);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        <span
          className={`badge ${p.guard === 'raised' || p.guard === 'blockstun' ? 'bg-sky-500/30! text-sky-100!' : p.guard === 'broken' ? 'bg-red-600/40! text-red-100!' : p.guard === 'off' ? 'text-slate-400!' : ''}`}
          data-testid="duel-guard-state"
          data-state={p.guard}
          title="Guard (player.guard): hold L / gamepad LB"
        >
          <Shield size={10} /> {GUARD_LABEL[p.guard]}
        </span>
        <span
          className="badge"
          data-testid="duel-hit-state"
          data-state={p.hitState}
          style={{ color: HIT_STATE_COLOR[p.hitState] }}
          title="Hit state of the current move execution (drives on_hit / on_block / on_whiff cancels)"
        >
          {p.hitState === 'none' ? 'no contact' : p.hitState === 'hit' ? 'ON HIT' : 'ON BLOCK'}
        </span>
        <span
          className={`badge ${stop > 0 ? 'bg-amber-500/30! text-amber-100!' : 'text-slate-400!'}`}
          data-testid="duel-hitstop"
          data-freeze={freeze}
          data-player={p.hitstop}
          data-active={stop > 0 ? 'true' : 'false'}
          title="Hitstop: world freeze (both fighters) + the attacker's own extra stop"
        >
          HITSTOP {stop > 0 ? `${stop}f` : '—'}
        </span>
        {p.airborne && <span className="badge bg-yellow-500/25! text-yellow-100!">Air</span>}
      </div>
      <div
        className="flex items-center gap-1.5"
        data-testid="duel-charge-bar"
        data-held={charge?.held ?? 0}
        data-max={charge?.max ?? 0}
        data-active={charge?.active ? 'true' : 'false'}
        title="Charge: hold the attack button at the move's hold frame"
      >
        <span className="w-12 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Charge</span>
        <div className={`h-1.5 flex-1 overflow-hidden rounded-sm bg-forge-950/80 ring-1 ring-white/10 ${charge ? '' : 'opacity-40'}`}>
          <div className="h-full" style={{ width: pct(charge?.held ?? 0, charge?.max ?? 1), background: charge && charge.held === charge.max ? '#f97316' : '#fdba74' }} />
        </div>
        <span className="num w-10 text-right text-[11px] text-slate-400">{charge ? `${charge.held}/${charge.max}` : '—'}</span>
      </div>
    </div>
  );
}

function PlayerPanel({ hud, weaponName }: { hud: Hud; weaponName: string }) {
  const p = hud.player;
  return (
    <div id="duel-hud-player" className="pointer-events-none absolute top-2 left-2 flex w-[min(16rem,calc(50%-12px))] flex-col gap-1.5 rounded-md border border-white/10 bg-forge-950/75 p-2 backdrop-blur-sm">
      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-200">
        <span>Player</span>
        <span className="truncate text-[11px] font-normal text-slate-400">{weaponName}</span>
      </div>
      <StatBar testId="duel-player-hp" label="HP" value={p.hp} max={p.maxHp} color="linear-gradient(90deg,#16a34a,#4ade80)" />
      <StatBar testId="duel-player-stamina" label="Stamina" value={p.stamina} max={p.maxStamina} color="linear-gradient(90deg,#ca8a04,#facc15)" height="h-1.5" />
      <div className="flex items-center gap-1.5 text-[11px]" data-testid="duel-player-move" data-phase={p.phase} data-state={p.state}>
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: PHASE_COLOR[p.phase] }} />
        <span className="truncate text-slate-200">
          {p.state === 'hitstun' ? (p.guard === 'broken' ? 'Guard broken' : 'Hit stun') : p.state === 'dead' ? 'Down' : p.state === 'guard' ? 'Guarding' : p.state === 'blockstun' ? 'Blockstun' : (p.moveName ?? 'Ready')}
        </span>
        {p.moveName && (
          <span className="num text-slate-400">
            f{p.moveFrame}/{p.moveTotal} · {p.phase}
          </span>
        )}
        {p.invulnerable && <span className="badge bg-slate-100/15! text-white!">I-frame</span>}
        {p.armored && <span className="badge bg-purple-500/25! text-purple-200!">Armor</span>}
      </div>
      <InputBuffer buffer={p.buffer} max={p.bufferMax} />
      <PlayerV3Strip p={p} freeze={hud.freeze} />
    </div>
  );
}

const AI_SHORT: Record<DuelEnemyHud['ai'], string> = { approach: 'spacing', attack: 'attack', parried: 'parried', stagger: 'stagger', reaction: 'hit', dead: 'down' };

/** 1 : N: one compact HP + poise row per enemy, the lock-on target marked. */
function EnemyRow({ e, target }: { e: DuelEnemyHud; target: boolean }) {
  const n = e.index + 1;
  const dead = e.ai === 'dead';
  return (
    <div
      className={`flex flex-col gap-0.5 rounded px-1 py-0.5 ${target ? 'bg-cyan-500/15 ring-1 ring-cyan-400/60' : ''} ${dead ? 'opacity-45' : ''}`}
      data-testid={`duel-enemy-row-${n}`}
      data-target={target ? 'true' : 'false'}
      data-ai={e.ai}
      data-token={e.token ? 'true' : 'false'}
    >
      <div className="flex items-center gap-1 text-[11px]">
        <span className={`w-5 font-bold ${target ? 'text-cyan-300' : 'text-slate-300'}`}>E{n}</span>
        {target && <Crosshair size={10} className="text-cyan-300" aria-label="target" />}
        <span className={`truncate ${e.ai === 'attack' ? (e.pattern?.unguardable ? 'text-red-300' : 'text-amber-200') : 'text-slate-400'}`}>
          {e.ai === 'attack' && e.pattern ? `${e.pattern.name} f${e.patternFrame}` : AI_SHORT[e.ai]}
          {e.stunLeft > 0 && e.ai !== 'attack' ? ` ${e.stunLeft}f` : ''}
        </span>
        {e.token && !dead && <span className="badge ml-auto px-1! py-0! text-[11px] text-amber-200!" title="Holds the attack token (only this enemy may attack)">token</span>}
        <span className={`num ${e.token ? '' : 'ml-auto'} text-slate-400`}>{Math.round(e.hp)}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-sm bg-forge-950/80 ring-1 ring-white/10" data-testid={`duel-enemy-hp-${n}`} data-value={Math.round(e.hp)} data-max={Math.round(e.maxHp)}>
        <div className="h-full" style={{ width: pct(e.hp, e.maxHp), background: 'linear-gradient(90deg,#b91c1c,#f87171)' }} />
      </div>
      <div className="h-1 overflow-hidden rounded-sm bg-forge-950/80" data-testid={`duel-enemy-poise-${n}`} data-value={Math.round(e.poise)} data-max={Math.round(e.maxPoise)}>
        <div className="h-full" style={{ width: pct(e.poise, e.maxPoise), background: 'linear-gradient(90deg,#7e22ce,#c084fc)' }} />
      </div>
    </div>
  );
}

function EnemyPanel({ hud, name }: { hud: Hud; name: string }) {
  const e = hud.enemy;
  const multi = hud.enemies.length > 1;
  return (
    <div
      className="pointer-events-none absolute top-2 right-2 flex w-[min(16rem,calc(50%-12px))] flex-col gap-1.5 rounded-md border border-white/10 bg-forge-950/75 p-2 backdrop-blur-sm"
      data-testid="duel-enemy-panel"
      id="duel-hud-enemy"
      data-count={hud.enemies.length}
      data-target={hud.target + 1}
    >
      <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-200">
        <span className="truncate">
          {multi && <span className="text-cyan-300">E{hud.target + 1} · </span>}
          {name}
          {multi && <span className="font-normal text-slate-400"> ×{hud.enemies.length}</span>}
        </span>
        <span className={`badge ${e.phase === 2 ? 'bg-red-900/60! text-red-200!' : ''}`} data-testid="duel-enemy-phase" data-phase={e.phase}>
          Phase {e.phase}
        </span>
      </div>
      <StatBar testId="duel-enemy-hp" label="HP" value={e.hp} max={e.maxHp} color="linear-gradient(90deg,#b91c1c,#f87171)" />
      <StatBar testId="duel-enemy-poise" label="Poise" value={e.poise} max={e.maxPoise} color="linear-gradient(90deg,#7e22ce,#c084fc)" height="h-1.5" />
      <div className="flex items-center gap-1.5 text-[11px] text-slate-400" data-testid="duel-enemy-state" data-ai={e.ai} data-reaction={e.reaction ?? ''} data-stun-left={e.stunLeft}>
        {e.ai === 'approach' && 'Spacing'}
        {e.ai === 'attack' && (
          <span>
            {e.pattern?.name ?? 'Attacking'}
            {e.pattern?.trackUntilFrame !== undefined && <span className={e.tracking ? 'text-emerald-300' : 'text-slate-400'}> · {e.tracking ? 'tracking' : 'committed'}</span>}
          </span>
        )}
        {e.ai === 'parried' && <span className="text-sky-300">Parried — punish {e.stunLeft}f</span>}
        {e.ai === 'stagger' && <span className="text-purple-300">Staggered — {e.stunLeft}f</span>}
        {e.ai === 'reaction' &&
          (e.blocking ? (
            <span className="text-sky-300">Blocking — {e.stunLeft}f</span>
          ) : (
            <span style={{ color: e.reaction ? HIT_REACTION_META[e.reaction].color : undefined }}>
              {e.reaction ? HIT_REACTION_META[e.reaction].label : 'Reaction'} — {e.stunLeft}f{e.invulnerable ? ' · getting up' : ''}
            </span>
          ))}
        {e.ai === 'dead' && <span className="text-ember-300">Defeated</span>}
        {e.hitstop > 0 && <span className="badge bg-amber-500/30! text-amber-100!">stop {e.hitstop}f</span>}
      </div>
      <div className={`text-[11px] font-black tracking-wider ${hud.combo >= 2 ? 'text-yellow-300' : 'text-slate-600'}`} data-testid="duel-combo" data-count={hud.combo}>
        {hud.combo >= 2 ? `${hud.combo} HIT COMBO` : 'combo —'}
      </div>
      {multi && (
        <div className="flex flex-col gap-1 border-t border-white/10 pt-1.5" data-testid="duel-enemy-list">
          {hud.enemies.map((x) => (
            <EnemyRow key={x.index} e={x} target={x.index === hud.target} />
          ))}
          <div className="text-[11px] text-slate-400">Q / R3: next target</div>
        </div>
      )}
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
  // The most imminent attacker (1 : N), else the target (= the only enemy in a 1 : 1 duel).
  const e = hud.threat ?? hud.enemy;
  const multi = hud.enemies.length > 1;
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
      data-enemy={multi ? e.index + 1 : undefined}
    >
      <div className="mb-1 flex items-center gap-2 text-[11px]">
        {p ? (
          <>
            <span className={`font-semibold ${p.unguardable ? 'text-red-300' : 'text-slate-100'}`}>
              {multi && <span className={e.index === hud.target ? 'text-cyan-300' : 'text-amber-300'}>E{e.index + 1} · </span>}
              {p.name}
            </span>
            {p.unguardable && (
              <span className="badge bg-red-950! text-red-300!">
                <ShieldOff size={10} /> Unguardable — evade
              </span>
            )}
            <span className="ml-auto num text-[11px] text-slate-400">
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
            {p.trackUntilFrame !== undefined && (
              <div className="absolute inset-y-0 w-px bg-emerald-300" data-testid="duel-telegraph-track" style={{ left: pct(p.trackUntilFrame + 1, total) }} title={`Tracking stops after f${p.trackUntilFrame}`} />
            )}
            <div className="absolute -inset-y-0.5 w-0.5 bg-white" style={{ left: pct(e.patternFrame + 0.5, total) }} />
          </>
        )}
      </div>
    </div>
  );
}

/** Active Lab test conditions (only shown when something differs from a clean 60 Hz fight). */
function LabBadge({ hud }: { hud: Hud }) {
  const latency = useLabStore((s) => s.inputLatencyFrames);
  const fps = useLabStore((s) => s.previewFps);
  const drops = useLabStore((s) => s.frameDropPct);
  const sweep = useLabStore((s) => s.sweepHits);
  const passive = useLabStore((s) => s.duel.passiveEnemy);
  const infinite = useLabStore((s) => s.duel.infiniteHp);
  const parts: string[] = [];
  if (latency > 0) parts.push(`latency ${latency}f`);
  if (fps !== 60) parts.push(`${fps} fps${sweep ? ' · sweep' : ' · no sweep'}`);
  if (drops > 0) parts.push(`drops ${drops}%`);
  if (passive) parts.push('passive enemy');
  if (infinite) parts.push('∞ HP');
  if (parts.length === 0) return null;
  return (
    <div
      className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded border border-amber-400/30 bg-amber-950/70 px-2 py-0.5 text-[11px] text-amber-200"
      data-testid="duel-lab-badge"
      data-latency={latency}
      data-fps={fps}
      data-sampled={hud.sampled ? 'true' : 'false'}
      title="Lab test conditions applied to this fight (Feel Lab / duel training toggles)"
    >
      LAB · {parts.join(' · ')}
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
      <LabBadge hud={hud} />
    </>
  );
}
