import { useCallback, useEffect, useMemo } from 'react';
import { Bot, FlaskConical, Pause, Play, RotateCcw, Shield, StepForward, Swords, Volume2, VolumeX } from 'lucide-react';
import { findEnemy, findWeapon } from '../../lib/combatMath';
import { ENEMY_TIER_LABELS, PREVIEW_FPS_OPTIONS, type PreviewFps } from '../../lib/constants';
import { createGuardSettings } from '../../lib/factories';
import { type DuelEnemyCount, useLabStore } from '../../store/useLabStore';
import { NumberField } from '../../components/ui/NumberField';
import { useCombatStore } from '../../store/useCombatStore';
import type { DuelConfig } from './duelEngine';
import { INPUT_BUFFER_FRAMES, resolveMoveSet } from './duelEngine';
import type { GuardSettings } from '../../types/combat';
import {
  DUEL_SPEEDS,
  getPendingDuelConfig,
  pauseDuel,
  queueDuelInput,
  resetDuel,
  setDuelAutoplay,
  setDuelBotAccuracy,
  setDuelEnemyGuards,
  setDuelHeld,
  setDuelSeed,
  setDuelSimultaneous,
  setDuelSpeed,
  stepDuelOnce,
  syncDuelConfig,
  syncDuelLab,
  toggleDuel,
  useDuelStore,
} from './duelRuntime';
import { DuelScene } from './DuelScene';
import { DuelHud } from './DuelHud';
import { DuelCueOverlay } from './DuelCueOverlay';
import { DuelLog } from './DuelLog';
import { DuelSummary } from './DuelSummary';
import { EnemyPatternEditor } from './EnemyPatternEditor';
import { useDuelControls, useDuelLoop } from './useDuelControls';
import { useDuelFeel } from './duelFeel';
import { resumeAudio, useAudioSettings } from '../feel/audioSynth';
import { getEnemyPatterns } from './patternMath';

/**
 * The two Duel-only training toggles (attack token off = "Simultaneous", "Enemy guards") live in the
 * duel runtime store, which is not persisted; remember them per browser like the Lab options.
 */
const TRAINING_STORAGE_KEY = 'combatforge3d.duelTraining.v1';
let trainingRestored = false;

function useDuelTrainingPersistence() {
  useEffect(() => {
    if (!trainingRestored) {
      trainingRestored = true;
      try {
        const raw = localStorage.getItem(TRAINING_STORAGE_KEY);
        const v = raw ? (JSON.parse(raw) as { simultaneous?: unknown; enemyGuards?: unknown }) : null;
        if (v?.simultaneous === true) setDuelSimultaneous(true);
        if (v?.enemyGuards === true) setDuelEnemyGuards(true);
      } catch {
        /* corrupt / blocked storage: defaults */
      }
    }
    return useDuelStore.subscribe((s, prev) => {
      if (s.simultaneous === prev.simultaneous && s.enemyGuards === prev.enemyGuards) return;
      try {
        localStorage.setItem(TRAINING_STORAGE_KEY, JSON.stringify({ simultaneous: s.simultaneous, enemyGuards: s.enemyGuards }));
      } catch {
        /* storage full / disabled: not remembered */
      }
    });
  }, []);
}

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
    <section className="panel shrink-0" aria-labelledby="duel-setup-title">
      <div className="panel-header">
        <Swords size={13} aria-hidden="true" />
        <h3 id="duel-setup-title">Duel setup</h3>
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
            <div className="num flex flex-wrap gap-x-2 text-[11px] text-forge-400">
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
            <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]" data-testid="duel-weapon-info">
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
              <dt className="text-forge-400">Jump (I)</dt>
              <dd className="truncate text-slate-300">
                {moves.jump.name}
                <span className="text-forge-400"> · built-in</span>
              </dd>
              <dt className="text-forge-400">Guard (hold L)</dt>
              <dd className="truncate text-slate-300">{project.player.guard ? `stability ${project.player.guard.stabilityPct}% · chip ${project.player.guard.chipDamagePct}%` : 'off'}</dd>
              <dt className="text-forge-400">Player</dt>
              <dd className="num text-slate-300">
                ATK {project.player.attackPower}% · STA {project.player.maxStamina} (+{project.player.staminaRegenPerSec}/s)
              </dd>
            </dl>
          )}
        </div>
        <GuardSetup guard={project.player.guard} />
      </div>
    </section>
  );
}

/** v3 player guard (player.guard): enable + stability / chip / startup. */
function GuardSetup({ guard }: { guard: GuardSettings | undefined }) {
  const update = (patch: Partial<GuardSettings>) => {
    if (!guard) return;
    useCombatStore.getState().updatePlayer({ guard: { ...guard, ...patch } }, { coalesceKey: `duel-guard-${Object.keys(patch)[0]}` });
  };
  return (
    <div className="flex flex-col gap-1.5 rounded border border-forge-700 p-1.5" data-testid="duel-guard-setup">
      <label className="flex min-h-6 items-center gap-1.5 text-[11px] text-slate-300" title="플레이어 가드(L 홀드)를 켭니다. 끄면 가드가 없는 기존(legacy) 전투와 같습니다.">
        <input
          type="checkbox"
          data-testid="duel-guard-enabled"
          checked={!!guard}
          onChange={(e) => useCombatStore.getState().updatePlayer({ guard: e.target.checked ? createGuardSettings() : undefined })}
        />
        <Shield size={12} /> Player guard (hold L)
      </label>
      {guard && (
        <div className="grid grid-cols-3 gap-1">
          <NumberField label="Stability" unit="%" value={guard.stabilityPct} min={0} max={100} integer testId="guard-input-stabilityPct" title="막을 때 스태미나 피해를 이 비율만큼 흡수합니다." onChange={(v) => update({ stabilityPct: v })} />
          <NumberField label="Chip" unit="%" value={guard.chipDamagePct} min={0} max={100} integer testId="guard-input-chipDamagePct" title="막아도 들어오는 피해 비율(칩 대미지)입니다." onChange={(v) => update({ chipDamagePct: v })} />
          <NumberField label="Startup" unit="f" value={guard.startupFrames} min={0} max={30} integer testId="guard-input-startupFrames" title="가드 키를 누른 뒤 가드가 실제로 서기까지의 프레임입니다." onChange={(v) => update({ startupFrames: v })} />
        </div>
      )}
    </div>
  );
}

/** Training / Lab conditions for the fight (shared with the Feel Lab: same lab store fields). */
function TrainingPanel() {
  const duel = useLabStore((s) => s.duel);
  const latency = useLabStore((s) => s.inputLatencyFrames);
  const fps = useLabStore((s) => s.previewFps);
  const drops = useLabStore((s) => s.frameDropPct);
  const sweep = useLabStore((s) => s.sweepHits);
  const enemyGuards = useDuelStore((s) => s.enemyGuards);
  const simultaneous = useDuelStore((s) => s.simultaneous);
  const lab = useLabStore.getState();
  return (
    <section className="panel shrink-0" aria-labelledby="duel-training-title">
      <div className="panel-header">
        <FlaskConical size={13} aria-hidden="true" />
        <h3 id="duel-training-title">Training &amp; test conditions</h3>
      </div>
      <div className="flex flex-col gap-1.5 p-2.5 text-[11px] text-slate-300">
        <div className="flex flex-wrap items-center gap-x-1.5" data-testid="duel-enemy-count" data-value={duel.enemyCount}>
          <span className="label" title="같은 적 프로필을 N명 복제해 1:N으로 싸웁니다. 진행 중인 판에는 리셋해야 적용됩니다.">Enemies</span>
          <div className="flex gap-0.5" role="group" aria-label="Enemy count">
            {([1, 2, 3] as const satisfies readonly DuelEnemyCount[]).map((n) => (
              <button
                key={n}
                type="button"
                className={`btn h-6 px-2 text-[11px] ${duel.enemyCount === n ? 'btn-active' : 'btn-ghost'}`}
                data-testid={`duel-enemy-count-${n}`}
                aria-pressed={duel.enemyCount === n}
                title={n === 1 ? '1:1 대결 (기존과 동일)' : `1:${n} — 공격 토큰으로 한 번에 한 명씩 공격합니다 (Q로 타겟 전환)`}
                onClick={() => lab.setDuelOptions({ enemyCount: n })}
              >
                {n === 1 ? '1:1' : `1:${n}`}
              </button>
            ))}
          </div>
          <label
            className={`ml-auto flex min-h-6 items-center gap-1.5 ${duel.enemyCount === 1 ? 'text-forge-400' : ''}`}
            title="공격 토큰을 끕니다: 적 여러 명이 동시에 공격할 수 있습니다(1:N 전용, 진행 중인 판에도 바로 적용)."
          >
            <input
              type="checkbox"
              data-testid="duel-training-simultaneous"
              checked={simultaneous}
              disabled={duel.enemyCount === 1}
              onChange={(e) => setDuelSimultaneous(e.target.checked)}
            />
            Simultaneous
          </label>
        </div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-1">
          <label className="flex min-h-6 items-center gap-1.5" title="적이 공격하지 않습니다(접근·피격 반응만). 콤보 연습용입니다.">
            <input type="checkbox" data-testid="duel-training-passive" checked={duel.passiveEnemy} onChange={(e) => lab.setDuelOptions({ passiveEnemy: e.target.checked })} />
            Passive enemy
          </label>
          <label className="flex min-h-6 items-center gap-1.5" title="양쪽 HP가 1 아래로 내려가지 않고, 90f 동안 맞지 않으면 다시 가득 찹니다.">
            <input type="checkbox" data-testid="duel-training-infinite-hp" checked={duel.infiniteHp} onChange={(e) => lab.setDuelOptions({ infiniteHp: e.target.checked })} />
            Infinite HP
          </label>
          <label className="flex min-h-6 items-center gap-1.5" title="적이 접근 중일 때 플레이어의 공격을 막습니다(on_block 캔슬 테스트용).">
            <input type="checkbox" data-testid="duel-training-enemy-guard" checked={enemyGuards} onChange={(e) => setDuelEnemyGuards(e.target.checked)} />
            Enemy guards
          </label>
          <label className="flex min-h-6 items-center gap-1.5" title="전투 중 데이터를 수정하면 안전할 때 바로 적용합니다(무기·적 변경, 진행 중인 동작 삭제/단축 시에는 리셋 필요).">
            <input type="checkbox" data-testid="duel-hot-apply" checked={duel.hotApply} onChange={(e) => lab.setDuelOptions({ hotApply: e.target.checked })} />
            Hot apply edits
          </label>
        </div>
        <div className="grid grid-cols-3 gap-1">
          <NumberField label="Latency" unit="f" value={latency} min={0} max={12} integer testId="duel-lab-latency" title="입력이 이 프레임 수만큼 늦게 엔진에 도착합니다(봇 입력 포함)." onChange={(v) => lab.setInputLatencyFrames(v)} />
          <label className="flex flex-col gap-0.5" title="이 fps의 샘플 틱에서만 입력·충돌을 처리합니다(60 = 매 프레임).">
            <span className="label">Sim fps</span>
            <select className="input h-6" data-testid="duel-lab-fps" value={fps} onChange={(e) => lab.setPreviewFps(Number(e.target.value) as PreviewFps)}>
              {PREVIEW_FPS_OPTIONS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <NumberField label="Drops" unit="%" value={drops} min={0} max={50} integer testId="duel-lab-drops" title="시드 기반으로 이 비율의 샘플 틱을 건너뜁니다(결정적)." onChange={(v) => lab.setFrameDropPct(v)} />
        </div>
        <label className="flex min-h-6 items-center gap-1.5" title="켜면 샘플 틱이 아니어도 매 프레임 충돌을 검사합니다(스윕). 끄면 건너뛴 프레임의 타격은 놓칩니다.">
          <input type="checkbox" data-testid="duel-lab-sweep" checked={sweep} onChange={(e) => lab.setSweepHits(e.target.checked)} />
          Sweep hits between samples
        </label>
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
  const hotApply = useDuelStore((s) => s.hotApply);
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
      {hotApply?.ok && !stale && (
        <span className="badge ml-auto bg-emerald-900/50! text-emerald-200!" data-testid="duel-hot-applied" data-frame={hotApply.frame} title="수정한 데이터가 진행 중인 전투에 바로 적용되었습니다.">
          Hot applied @f{hotApply.frame}
        </span>
      )}
      {stale && (
        <span className="badge ml-auto bg-amber-900/50! text-amber-200!" data-testid="duel-stale" data-reason={hotApply && !hotApply.ok ? hotApply.reason : ''} title={hotApply && !hotApply.ok ? `핫 적용 불가: ${hotApply.reason ?? ''}` : 'Weapon / enemy / pattern data changed since this fight started'}>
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
  const count = useLabStore((s) => s.duel.enemyCount);
  return (
    <div className="pointer-events-none absolute right-2 bottom-2 flex flex-wrap items-center justify-end gap-x-2 gap-y-1 rounded bg-forge-950/70 px-2 py-1 text-[11px] text-slate-400" data-testid="duel-controls-legend">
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
        <kbd className="kbd">I</kbd> jump
      </span>
      <span>
        hold <kbd className="kbd">L</kbd> guard
      </span>
      <span>
        <kbd className="kbd">WASD</kbd> move
      </span>
      <span>hold J/K charge</span>
      {count > 1 && (
        <span data-testid="duel-legend-target">
          <kbd className="kbd">Q</kbd>/<kbd className="kbd">R3</kbd> next target
        </span>
      )}
      <span>
        <kbd className="kbd">R</kbd> reset
      </span>
      <span className="text-forge-400">buffer {INPUT_BUFFER_FRAMES}f (default)</span>
    </div>
  );
}

function StatusOverlay() {
  const status = useDuelStore((s) => s.status);
  const result = useDuelStore((s) => s.telemetry?.result ?? null);
  const count = useDuelStore((s) => s.hud?.enemies.length ?? 1);
  if (status === 'running') return null;
  const text =
    status === 'idle'
      ? { title: 'Ready', sub: 'Press Start, or Autoplay to let the bot fight' }
      : status === 'paused'
        ? { title: 'Paused', sub: 'Resume, or step frame by frame' }
        : result === 'ko'
          ? { title: 'K.O.', sub: `${count > 1 ? `All ${count} enemies` : 'Enemy'} defeated — see the telemetry` }
          : result === 'death'
            ? { title: 'YOU DIED', sub: 'See where the hits came from in the telemetry' }
            : { title: 'Time out', sub: 'Fight cap reached' };
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[38%] flex flex-col items-center gap-0.5" data-testid="duel-status-overlay" data-state={status} id="duel-status-text">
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

  const feel = project.feelOptions;
  const playerHurtboxes = project.playerHurtboxes;
  const enemyCount = useLabStore((s) => s.duel.enemyCount);
  const config = useMemo<DuelConfig | null>(
    () => (weapon && enemy ? { weapon, enemy, player, feel: feel ?? null, playerHurtboxes, enemyCount } : null),
    [weapon, enemy, player, feel, playerHurtboxes, enemyCount],
  );
  useEffect(() => {
    if (config) syncDuelConfig(config);
  }, [config]);
  // Lab conditions (latency / fps / drops / training) apply to the running fight immediately.
  useEffect(() => useLabStore.subscribe(() => syncDuelLab()), []);
  // Leaving the tab pauses the fight (the loop only runs while the tab is mounted).
  useEffect(() => () => pauseDuel(), []);

  useDuelTrainingPersistence();
  useDuelLoop(status === 'running');
  const onReset = useCallback(() => resetToLatest(), []);
  useDuelControls(onReset);
  useDuelFeel();

  const weaponLook = useMemo(
    () => (weapon ? { category: weapon.category, bladeLength: weapon.bladeLength, color: weapon.color, dualWield: weapon.dualWield } : null),
    [weapon],
  );

  return (
    <section
      className="grid h-full min-h-0 grid-cols-[256px_minmax(0,1fr)_300px] gap-2 xl:grid-cols-[300px_minmax(0,1fr)_330px]"
      data-testid="duel-arena"
      aria-label="Duel Arena" data-state={status} data-enemy-count={enemyCount}>
      {/* left column scrolls as a whole on short / narrow screens instead of squeezing the pattern editor */}
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto">
        <SetupPanel />
        <TrainingPanel />
        <EnemyPatternEditor />
      </div>

      <section className="panel min-h-0" aria-labelledby="duel-fight-title">
        <h3 id="duel-fight-title" className="sr-only">
          Fight
        </h3>
        <ControlsBar />
        <div
          className="relative isolate min-h-0 flex-1 cursor-crosshair"
          data-testid="duel-canvas"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.button === 0) {
              queueDuelInput('light');
              setDuelHeld('light', true, 'mouse');
            } else if (e.button === 2) {
              queueDuelInput('heavy');
              setDuelHeld('heavy', true, 'mouse');
            }
          }}
          onPointerUp={(e) => {
            if (e.button === 0) setDuelHeld('light', false, 'mouse');
            else if (e.button === 2) setDuelHeld('heavy', false, 'mouse');
          }}
          onPointerLeave={() => {
            setDuelHeld('light', false, 'mouse');
            setDuelHeld('heavy', false, 'mouse');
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
          {config && <DuelCueOverlay />}
          {config && <StatusOverlay />}
          <Legend />
        </div>
      </section>

      <div className="flex min-h-0 flex-col gap-2">
        <DuelLog />
        <DuelSummary />
      </div>
    </section>
  );
}
