import { useCallback, useEffect, useMemo } from 'react';
import { Bot, Pause, Play, RotateCcw, StepForward, Swords, Volume2, VolumeX } from 'lucide-react';
import { findEnemy, findWeapon } from '../../lib/combatMath';
import { ENEMY_TIER_LABELS } from '../../lib/constants';
import { useCombatStore } from '../../store/useCombatStore';
import type { DuelConfig } from './duelEngine';
import { INPUT_BUFFER_FRAMES, resolveMoveSet } from './duelEngine';
import {
  DUEL_SPEEDS,
  getPendingDuelConfig,
  pauseDuel,
  queueDuelInput,
  resetDuel,
  setDuelAutoplay,
  setDuelBotAccuracy,
  setDuelSeed,
  setDuelSpeed,
  stepDuelOnce,
  syncDuelConfig,
  toggleDuel,
  useDuelStore,
} from './duelRuntime';
import { DuelScene } from './DuelScene';
import { DuelHud } from './DuelHud';
import { DuelLog } from './DuelLog';
import { DuelSummary } from './DuelSummary';
import { EnemyPatternEditor } from './EnemyPatternEditor';
import { useDuelControls, useDuelLoop } from './useDuelControls';
import { useDuelFeel } from './duelFeel';
import { resumeAudio, useAudioSettings } from '../feel/audioSynth';
import { getEnemyPatterns } from './patternMath';

function resetToLatest() {
  const cfg = getPendingDuelConfig();
  if (cfg) resetDuel(cfg);
}

function SetupPanel() {
  const project = useCombatStore((s) => s.project);
  const weapon = findWeapon(project, project.activeWeaponId) ?? project.weapons[0];
  const enemy = findEnemy(project, project.activeEnemyId) ?? project.enemies[0];
  const moves = useMemo(() => (weapon ? resolveMoveSet(weapon) : null), [weapon]);
  const patterns = enemy ? getEnemyPatterns(enemy) : [];
  return (
    <section className="panel shrink-0" aria-label="Duel setup">
      <div className="panel-header">
        <Swords size={13} /> Duel setup
      </div>
      <div className="flex flex-col gap-2.5 p-2.5">
        <div className="flex flex-col gap-1">
          <label className="label" htmlFor="duel-enemy-select">
            Enemy
          </label>
          <select
            id="duel-enemy-select"
            className="input"
            data-testid="duel-enemy-select"
            value={enemy?.id ?? ''}
            onChange={(e) => useCombatStore.getState().selectEnemy(e.target.value)}
          >
            {project.enemies.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} ({ENEMY_TIER_LABELS[e.tier] ?? e.tier})
              </option>
            ))}
          </select>
          {enemy && (
            <div className="num flex flex-wrap gap-x-2 text-[10px] text-forge-400">
              <span>HP {enemy.maxHp}</span>
              <span>Poise {enemy.maxPoise}</span>
              <span>DEF {enemy.defense}</span>
              <span>
                {patterns.length} pattern{patterns.length === 1 ? '' : 's'}
                {enemy.patterns?.length ? '' : ' (fallback)'}
              </span>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label className="label" htmlFor="duel-weapon-select">
            Player weapon
          </label>
          <select
            id="duel-weapon-select"
            className="input"
            data-testid="duel-weapon-select"
            value={weapon?.id ?? ''}
            onChange={(e) => useCombatStore.getState().selectWeapon(e.target.value)}
          >
            {project.weapons.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          {moves && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[10px]" data-testid="duel-weapon-info">
              <dt className="text-forge-400">Light (J)</dt>
              <dd className="truncate text-slate-300">{moves.light?.name ?? '—'}</dd>
              <dt className="text-forge-400">Heavy (K)</dt>
              <dd className="truncate text-slate-300">{moves.heavy?.name ?? '—'}</dd>
              <dt className="text-forge-400">Dodge (Space)</dt>
              <dd className="truncate text-slate-300">
                {moves.dodge.name}
                {moves.dodgeIsDefault && <span className="text-forge-400"> · built-in</span>}
              </dd>
              <dt className="text-forge-400">Parry (F)</dt>
              <dd className="truncate text-slate-300">
                {moves.parry.name}
                {moves.parryIsDefault && <span className="text-forge-400"> · built-in</span>}
              </dd>
              <dt className="text-forge-400">Player</dt>
              <dd className="num text-slate-300">
                ATK {project.player.attackPower}% · STA {project.player.maxStamina} (+{project.player.staminaRegenPerSec}/s)
              </dd>
            </dl>
          )}
        </div>
      </div>
    </section>
  );
}

function ControlsBar() {
  const status = useDuelStore((s) => s.status);
  const autoplay = useDuelStore((s) => s.autoplay);
  const accuracy = useDuelStore((s) => s.botAccuracy);
  const speed = useDuelStore((s) => s.speed);
  const seed = useDuelStore((s) => s.seed);
  const stale = useDuelStore((s) => s.stale);
  const startLabel = status === 'running' ? 'Pause' : status === 'paused' ? 'Resume' : status === 'ended' ? 'Restart' : 'Start';
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-forge-700 px-2 py-1.5">
      <button type="button" className={`btn ${status === 'running' ? '' : 'btn-primary'}`} data-testid="btn-duel-start" onClick={() => {
          void resumeAudio();
          toggleDuel();
        }} title="Start / pause the fight">
        {status === 'running' ? <Pause size={13} /> : <Play size={13} />} {startLabel}
      </button>
      <button type="button" className="btn" data-testid="btn-duel-reset" onClick={resetToLatest} title="Reset the fight (R)">
        <RotateCcw size={13} /> Reset
      </button>
      <button
        type="button"
        className="btn"
        data-testid="btn-duel-step"
        disabled={status === 'running' || status === 'ended'}
        onClick={() => stepDuelOnce()}
        title="Advance one frame (while paused)"
      >
        <StepForward size={13} /> 1f
      </button>
      <div className="mx-1 h-5 w-px bg-forge-700" />
      <button
        type="button"
        className={`btn ${autoplay ? 'btn-active' : ''}`}
        data-testid="btn-duel-autoplay"
        aria-pressed={autoplay}
        onClick={() => {
          void resumeAudio();
          setDuelAutoplay(!autoplay);
        }}
        title="Let the bot play the player side (parries, dodges unguardables, punishes). Manual input is ignored while it plays."
      >
        <Bot size={13} /> Autoplay
      </button>
      <label className="flex items-center gap-1.5 text-[11px] text-slate-400" title="Chance that the bot times a parry / dodge correctly">
        Accuracy
        <input
          type="range"
          className="range w-20"
          min={0}
          max={100}
          step={5}
          value={Math.round(accuracy * 100)}
          data-testid="duel-bot-accuracy"
          onChange={(e) => setDuelBotAccuracy(Number(e.target.value) / 100)}
        />
        <span className="num w-8 text-slate-300">{Math.round(accuracy * 100)}%</span>
      </label>
      <div className="mx-1 h-5 w-px bg-forge-700" />
      <div className="flex items-center gap-0.5" role="group" aria-label="Simulation speed">
        {DUEL_SPEEDS.map((v) => (
          <button
            key={v}
            type="button"
            className={`btn h-6 px-1.5 text-[11px] ${speed === v ? 'btn-active' : 'btn-ghost'}`}
            data-testid={`duel-speed-${v}`}
            aria-pressed={speed === v}
            onClick={() => setDuelSpeed(v)}
            title={`${v}× real time (always 60 fixed steps per simulated second)`}
          >
            {v}×
          </button>
        ))}
      </div>
      <label className="flex items-center gap-1 text-[11px] text-slate-400" title="Seed of the enemy's pattern choice and the bot (applied on reset)">
        Seed
        <input
          type="number"
          className="input num h-6 w-14"
          min={0}
          value={seed}
          data-testid="duel-seed"
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) setDuelSeed(n);
          }}
        />
      </label>
      <DuelAudioToggle />
      {stale && (
        <span className="badge ml-auto bg-amber-900/50! text-amber-200!" data-testid="duel-stale" title="Weapon / enemy / pattern data changed since this fight started">
          Data changed — reset to apply
        </span>
      )}
    </div>
  );
}

/** Compact SFX mute for the fight (same runtime setting as the timeline's cue sound mute). */
function DuelAudioToggle() {
  const muted = useAudioSettings((s) => s.muted);
  const volume = useAudioSettings((s) => s.volume);
  const silent = muted || volume <= 0;
  return (
    <button
      type="button"
      className={`btn btn-icon h-6 w-6 ${muted ? 'btn-active' : 'btn-ghost'}`}
      data-testid="btn-duel-audio-mute"
      aria-pressed={muted}
      aria-label={muted ? 'Unmute duel sounds' : 'Mute duel sounds'}
      title={muted ? '전투 효과음 음소거 해제' : volume <= 0 ? '볼륨 0 (타임라인에서 조절) · 클릭: 음소거' : '전투 효과음 음소거'}
      onClick={() => {
        void resumeAudio();
        useAudioSettings.getState().toggleMuted();
      }}
    >
      {silent ? <VolumeX size={13} /> : <Volume2 size={13} />}
    </button>
  );
}

function Legend() {
  return (
    <div className="pointer-events-none absolute right-2 bottom-2 flex flex-wrap items-center justify-end gap-x-2 gap-y-1 rounded bg-forge-950/70 px-2 py-1 text-[10px] text-slate-400" data-testid="duel-controls-legend">
      <span>
        <kbd className="kbd">J</kbd>/<kbd className="kbd">LMB</kbd> light
      </span>
      <span>
        <kbd className="kbd">K</kbd>/<kbd className="kbd">RMB</kbd> heavy
      </span>
      <span>
        <kbd className="kbd">Space</kbd> dodge
      </span>
      <span>
        <kbd className="kbd">F</kbd>/<kbd className="kbd">Shift</kbd> parry
      </span>
      <span>
        <kbd className="kbd">R</kbd> reset
      </span>
      <span className="text-forge-400">buffer {INPUT_BUFFER_FRAMES}f</span>
    </div>
  );
}

function StatusOverlay() {
  const status = useDuelStore((s) => s.status);
  const result = useDuelStore((s) => s.telemetry?.result ?? null);
  if (status === 'running') return null;
  const text =
    status === 'idle'
      ? { title: 'Ready', sub: 'Press Start, or Autoplay to let the bot fight' }
      : status === 'paused'
        ? { title: 'Paused', sub: 'Resume, or step frame by frame' }
        : result === 'ko'
          ? { title: 'K.O.', sub: 'Enemy defeated — see the telemetry' }
          : result === 'death'
            ? { title: 'YOU DIED', sub: 'See where the hits came from in the telemetry' }
            : { title: 'Time out', sub: 'Fight cap reached' };
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[38%] flex flex-col items-center gap-0.5" data-testid="duel-status-overlay" data-state={status}>
      <div className={`text-2xl font-black tracking-widest drop-shadow ${status === 'ended' && result === 'death' ? 'text-red-400' : status === 'ended' ? 'text-ember-300' : 'text-slate-100/90'}`}>
        {text.title}
      </div>
      <div className="text-[11px] text-slate-300/90">{text.sub}</div>
    </div>
  );
}

/** Duel Arena: enemy pattern editor + real-time 3D parry / dodge playtest with judgement log and telemetry. */
export function DuelArenaTab() {
  const project = useCombatStore((s) => s.project);
  const weapon = findWeapon(project, project.activeWeaponId) ?? project.weapons[0];
  const enemy = findEnemy(project, project.activeEnemyId) ?? project.enemies[0];
  const player = project.player;
  const status = useDuelStore((s) => s.status);

  const config = useMemo<DuelConfig | null>(() => (weapon && enemy ? { weapon, enemy, player } : null), [weapon, enemy, player]);
  useEffect(() => {
    if (config) syncDuelConfig(config);
  }, [config]);
  // Leaving the tab pauses the fight (the loop only runs while the tab is mounted).
  useEffect(() => () => pauseDuel(), []);

  useDuelLoop(status === 'running');
  const onReset = useCallback(() => resetToLatest(), []);
  useDuelControls(onReset);
  useDuelFeel();

  const weaponLook = useMemo(
    () => (weapon ? { category: weapon.category, bladeLength: weapon.bladeLength, color: weapon.color, dualWield: weapon.dualWield } : null),
    [weapon],
  );

  return (
    <section className="grid h-full min-h-0 grid-cols-[300px_minmax(0,1fr)_330px] gap-2" data-testid="duel-arena" data-state={status}>
      <div className="flex min-h-0 flex-col gap-2">
        <SetupPanel />
        <EnemyPatternEditor />
      </div>

      <div className="panel min-h-0">
        <ControlsBar />
        <div
          className="relative isolate min-h-0 flex-1 cursor-crosshair"
          data-testid="duel-canvas"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.button === 0) queueDuelInput('light');
            else if (e.button === 2) queueDuelInput('heavy');
          }}
        >
          {config ? (
            <div className="absolute inset-0">
              <DuelScene weapon={weaponLook} enemyColor={enemy?.color ?? '#94a3b8'} enemyTier={enemy?.tier ?? 'mob'} />
            </div>
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-xs text-slate-400">This project needs at least one weapon and one enemy to duel.</div>
          )}
          {config && <DuelHud weaponName={weapon?.name ?? ''} enemyName={enemy?.name ?? ''} />}
          {config && <StatusOverlay />}
          <Legend />
        </div>
      </div>

      <div className="flex min-h-0 flex-col gap-2">
        <DuelLog />
        <DuelSummary />
      </div>
    </section>
  );
}
