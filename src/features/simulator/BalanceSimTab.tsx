import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { AlertTriangle, Activity, Sigma } from 'lucide-react';
import { useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { findEnemy, findWeapon } from '../../lib/combatMath';
import type { EnemyProfile, FeelOptions, PlayerStats, WeaponArchetype } from '../../types/combat';
import {
  DEFAULT_ATTACK_RANGE,
  DEFAULT_STAMINA_RANGE,
  compareWeapons,
  computeMoveEfficiency,
  computeScalingCurves,
  getDefaultRoute,
  simulateCombat,
  type RangeSpec,
  type StaminaRegenMode,
} from './simEngine';
import { HitstopScalingChart, ScalingChart, TimelineChart, WeaponCompareChart } from './SimCharts';
import { EfficiencyTable, KpiRow, StatPanel } from './SimPanels';
import { FeelKpiRow, SimFormulas } from './SimFeelPanels';
import { analyzeRouteFeel, computeHitstopScaling } from './simFeel';
import { CHARGE_LEVELS, type ChargeLevel } from './simFeelCore';

/** Route select value meaning "all of the weapon's moves, in order". */
const ALL_MOVES = '__all__';
const DURATIONS = [10, 20, 30] as const;
const GUARD_SHARES = [0, 0.25, 0.5, 0.75, 1] as const;

/** Widens a default sweep range so it always contains the current value. */
function rangeAround(base: RangeSpec, current: number): RangeSpec {
  const step = base.step;
  const min = Math.min(base.min, Math.floor(current / step) * step);
  const max = Math.max(base.max, Math.ceil(current / step) * step);
  return { min: Math.max(step, min), max, step };
}

export function BalanceSimTab() {
  const project = useCombatStore((s) => s.project);
  const activeRouteId = useCombatStore((s) => s.activeRouteId);

  const weapon = findWeapon(project, project.activeWeaponId) ?? project.weapons[0];
  const enemy = findEnemy(project, project.activeEnemyId) ?? project.enemies[0];
  const player = project.player;

  const [routeChoice, setRouteChoice] = useState<{ weaponId: string; key: string } | null>(null);
  const [durationSec, setDurationSec] = useState<number>(30);
  const [regenMode, setRegenMode] = useState<StaminaRegenMode>('after_action');
  // Phase 4 hit-feel rules (view settings of this tab, not project data)
  const [countHitstop, setCountHitstop] = useState(true);
  const [guardShare, setGuardShare] = useState<number>(0);
  const [chargeLevel, setChargeLevel] = useState<ChargeLevel>(0);
  const [scalingMode, setScalingMode] = useState<'stats' | 'hitstop'>('stats');
  const [showFormulas, setShowFormulas] = useState(false);
  const humanReactionFrames = useLabStore((s) => s.humanReactionFrames);
  const feel = project.feelOptions ?? null;

  // ---- effective route (local choice -> global active route -> first route -> all moves)
  const routeKey = useMemo(() => {
    if (!weapon) return ALL_MOVES;
    const valid = (k: string | null | undefined) => !!k && (k === ALL_MOVES || weapon.comboRoutes.some((r) => r.id === k));
    if (routeChoice && routeChoice.weaponId === weapon.id && valid(routeChoice.key)) return routeChoice.key;
    if (valid(activeRouteId)) return activeRouteId as string;
    return weapon.comboRoutes[0]?.id ?? ALL_MOVES;
  }, [weapon, routeChoice, activeRouteId]);

  const routeMoveIds = useMemo(() => {
    if (!weapon) return [];
    if (routeKey === ALL_MOVES) return getDefaultRoute(weapon);
    return weapon.comboRoutes.find((r) => r.id === routeKey)?.moveIds ?? getDefaultRoute(weapon);
  }, [weapon, routeKey]);

  // ---- simulations. A keystroke in the stat panel (or any project edit) must paint at once: every
  // result reads the DEFERRED inputs, so the urgent render only updates the field (the sims, charts and
  // tables re-render in a background, interruptible render; the charts / tables are React.memo'd and
  // skip the urgent render because their inputs have not changed yet).
  const live = useMemo<SimInputs>(
    () => ({ weapons: project.weapons, weapon, routeMoveIds, enemy, player, feel, durationSec, regenMode, guardShare, chargeLevel, countHitstop, humanReactionFrames, scalingMode }),
    [project.weapons, weapon, routeMoveIds, enemy, player, feel, durationSec, regenMode, guardShare, chargeLevel, countHitstop, humanReactionFrames, scalingMode],
  );
  const deferred = useDeferredValue(live);
  const stale = deferred !== live;
  const { result, real, routeFeel, hitstopScaling, compareRows, curves, efficiency } = useSimResults(deferred);
  const view = deferred;
  const vWeapon = view.weapon;
  const vEnemy = view.enemy;

  // ---- handlers
  const onWeapon = useCallback((id: string) => {
    setRouteChoice(null);
    useCombatStore.getState().selectWeapon(id);
  }, []);
  const vWeaponId = vWeapon?.id;
  const onCompareSelect = useCallback((id: string) => id !== vWeaponId && onWeapon(id), [vWeaponId, onWeapon]);
  const onRoute = (key: string) => {
    if (!weapon) return;
    setRouteChoice({ weaponId: weapon.id, key });
    if (key !== ALL_MOVES) useCombatStore.getState().setActiveRoute(key);
  };

  const routeMissing = weapon && routeKey !== ALL_MOVES ? routeMoveIds.filter((id) => !weapon.moves.some((m) => m.id === id)).length : 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2" data-testid="balance-sim">
      {/* ------------------------------------------------------------ controls */}
      <div className="panel relative shrink-0 flex-row flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
        <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          <Activity size={14} className="text-ember-400" />
          Balance Sim
        </div>
        <label className="flex items-center gap-2">
          <span className="label">Weapon</span>
          <select
            className="input w-44"
            data-testid="sim-weapon-select"
            value={weapon?.id ?? ''}
            onChange={(e) => onWeapon(e.target.value)}
            disabled={!weapon}
          >
            {project.weapons.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="label">Route</span>
          <select
            className="input w-52"
            data-testid="sim-route-select"
            value={routeKey}
            onChange={(e) => onRoute(e.target.value)}
            disabled={!weapon}
          >
            {weapon?.comboRoutes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.moveIds.length})
              </option>
            ))}
            <option value={ALL_MOVES}>All moves (default loop)</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="label">Enemy</span>
          <select
            className="input w-44"
            data-testid="sim-enemy-select"
            value={enemy?.id ?? ''}
            onChange={(e) => useCombatStore.getState().selectEnemy(e.target.value)}
            disabled={!enemy}
          >
            {project.enemies.map((en) => (
              <option key={en.id} value={en.id}>
                {en.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-2">
          <span className="label">Duration</span>
          <div className="flex gap-1" role="group" aria-label="Simulation duration">
            {DURATIONS.map((d) => (
              <button
                key={d}
                type="button"
                className={`btn px-2 ${durationSec === d ? 'btn-active' : ''}`}
                aria-pressed={durationSec === d}
                data-testid={`sim-duration-${d}`}
                onClick={() => setDurationSec(d)}
              >
                {d}s
              </button>
            ))}
          </div>
        </div>
        <label
          className="flex items-center gap-2"
          title="Soulslike: no stamina regen while a stamina-spending attack plays; the delay starts when it ends. Literal: the delay counts from the spend instant and regen continues mid-animation."
        >
          <span className="label">Stamina regen</span>
          <select
            className="input w-28"
            data-testid="sim-regen-mode"
            value={regenMode}
            onChange={(e) => setRegenMode(e.target.value as StaminaRegenMode)}
          >
            <option value="after_action">Soulslike</option>
            <option value="after_spend">Literal</option>
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-3 border-l border-forge-700 pl-3" data-testid="sim-feel-controls">
          <label
            className="flex min-h-6 cursor-pointer items-center gap-1.5"
            title="Count hitstop and slow-mo cues as real time in the Real DPS / Real TTK cards (the DPS card keeps the legacy number)."
          >
            <input
              type="checkbox"
              className="accent-orange-500"
              checked={countHitstop}
              onChange={(e) => setCountHitstop(e.target.checked)}
              data-testid="sim-count-hitstop"
            />
            <span className="label">Count hitstop</span>
          </label>
          <label
            className="flex items-center gap-2"
            title="Share of hits the dummy guards (evenly spread). Guarded hits deal no damage / poise and do not open on-hit cancels."
          >
            <span className="label">Guard</span>
            <select
              className="input w-20"
              data-testid="sim-guard-share"
              value={String(guardShare)}
              onChange={(e) => setGuardShare(Number(e.target.value))}
            >
              {GUARD_SHARES.map((g) => (
                <option key={g} value={String(g)}>
                  {Math.round(g * 100)}%
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-2" title="Charge level of moves with a charge setting (hold time, damage, poise, stamina).">
            <span className="label">Charge</span>
            <div className="flex gap-1" role="group" aria-label="Charge level">
              {CHARGE_LEVELS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`btn px-2 ${chargeLevel === c ? 'btn-active' : ''}`}
                  aria-pressed={chargeLevel === c}
                  data-testid={`sim-charge-${Math.round(c * 100)}`}
                  onClick={() => setChargeLevel(c)}
                >
                  {Math.round(c * 100)}%
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            className={`btn px-2 ${showFormulas ? 'btn-active' : ''}`}
            aria-expanded={showFormulas}
            title="Show the formulas behind every number"
            data-testid="sim-formulas-toggle"
            onClick={() => setShowFormulas((v) => !v)}
          >
            <Sigma size={12} /> Formulas
          </button>
        </div>
        {result && !result.empty && (
          <div className="ml-auto flex items-center gap-2 text-[11px] text-slate-400" data-testid="sim-route-summary">
            <span className="num">
              {routeMoveIds.length} steps · cycle {result.cycleSec.toFixed(2)}s
            </span>
            {result.brokenAt !== null && (
              <span
                className="badge"
                style={{ background: 'rgba(245,158,11,0.14)', color: '#fbbf24' }}
                title="A consecutive pair has no combo link; that step plays its full length."
                data-testid="sim-route-warning"
              >
                <AlertTriangle size={11} /> broken link at step {result.brokenAt + 1}
              </span>
            )}
            {routeMissing > 0 && (
              <span className="badge" style={{ background: 'rgba(239,68,68,0.14)', color: '#fca5a5' }}>
                {routeMissing} missing move{routeMissing > 1 ? 's' : ''}
              </span>
            )}
          </div>
        )}
        {showFormulas && <SimFormulas onClose={() => setShowFormulas(false)} />}
      </div>

      {!weapon || !enemy || !vWeapon || !vEnemy || !result || !real || !routeFeel || !curves ? (
        <div className="panel flex-1 items-center justify-center text-sm text-slate-400">
          {!weapon ? 'Add a weapon to run the balance simulation.' : 'Add an enemy profile to run the balance simulation.'}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[236px_minmax(0,1fr)] gap-2 2xl:grid-cols-[272px_minmax(0,1fr)]">
          <StatPanel enemy={enemy} player={player} />

          <div
            className="flex min-h-0 min-w-0 flex-col gap-2 transition-opacity duration-150"
            style={stale ? { opacity: 0.85 } : undefined}
            data-testid="sim-results"
            data-stale={stale ? 'true' : 'false'}
            aria-busy={stale}
          >
            <KpiRow result={result} enemy={vEnemy} />
            <FeelKpiRow result={result} real={real} route={routeFeel} countHitstop={view.countHitstop} />
            {result.empty && (
              <div className="shrink-0 rounded-md border border-amber-900/60 bg-amber-950/30 px-3 py-1.5 text-xs text-amber-200">
                The selected route has no playable moves. Pick another route or add moves to {vWeapon.name}.
              </div>
            )}
            <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] grid-rows-2 gap-2">
              <section className="panel">
                <div className="panel-header justify-between">
                  <span>Combat timeline · {vWeapon.name} vs {vEnemy.name}</span>
                  <span className="num normal-case tracking-normal text-slate-400">
                    {result.totalHits} hits · {result.poiseBreakCount} breaks · {fmtTaken(result.dodgeSafety.damageTaken)} dmg taken
                  </span>
                </div>
                <div className="min-h-0 flex-1 p-2">
                  <TimelineChart result={result} maxPoise={vEnemy.maxPoise} maxStamina={view.player.maxStamina} />
                </div>
              </section>

              <section className="panel">
                <div className="panel-header justify-between">
                  <span>Weapon comparison</span>
                  <span className="normal-case tracking-normal text-slate-400">click a bar to select</span>
                </div>
                <div className="min-h-0 flex-1 p-2">
                  <WeaponCompareChart
                    rows={compareRows}
                    selectedId={vWeapon.id}
                    durationSec={view.durationSec}
                    onSelect={onCompareSelect}
                  />
                </div>
              </section>

              <section className="panel">
                <div className="panel-header justify-between">
                  <span>Scaling · {vWeapon.name}</span>
                  <div className="flex rounded border border-forge-600 p-0.5" role="group" aria-label="Scaling chart" data-testid="sim-scaling-mode">
                    {(['stats', 'hitstop'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`inline-flex h-6 items-center rounded px-1.5 text-[11px] font-semibold tracking-wide uppercase ${
                          scalingMode === m ? 'bg-ember-500/20 text-ember-300' : 'text-slate-400 hover:text-slate-200'
                        }`}
                        aria-pressed={scalingMode === m}
                        data-testid={`sim-scaling-mode-${m}`}
                        onClick={() => setScalingMode(m)}
                      >
                        {m === 'stats' ? 'Stats' : 'Hitstop'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="min-h-0 flex-1 p-2">
                  {view.scalingMode === 'hitstop' && hitstopScaling ? (
                    <HitstopScalingChart scaling={hitstopScaling} dpsNoHitstop={result.dps} humanReactionFrames={view.humanReactionFrames} />
                  ) : (
                    <ScalingChart
                      curves={curves}
                      attackPower={view.player.attackPower}
                      maxStamina={view.player.maxStamina}
                      durationSec={view.durationSec}
                    />
                  )}
                </div>
              </section>

              <section className="panel">
                <div className="panel-header justify-between">
                  <span>Move efficiency</span>
                  <span className="normal-case tracking-normal text-slate-400">vs {vEnemy.name} · click headers to sort</span>
                </div>
                <div className="panel-body">
                  <EfficiencyTable rows={efficiency} routeMoveIds={view.routeMoveIds} />
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface SimInputs {
  weapons: WeaponArchetype[];
  weapon: WeaponArchetype | undefined;
  routeMoveIds: string[];
  enemy: EnemyProfile | undefined;
  player: PlayerStats;
  feel: FeelOptions | null;
  durationSec: number;
  regenMode: StaminaRegenMode;
  guardShare: number;
  chargeLevel: ChargeLevel;
  countHitstop: boolean;
  humanReactionFrames: number;
  scalingMode: 'stats' | 'hitstop';
}

/** Every Balance Sim computation, each memoized on exactly the inputs it reads. */
function useSimResults(i: SimInputs) {
  const { weapons, weapon, routeMoveIds, enemy, player, feel, durationSec, regenMode, guardShare, chargeLevel, countHitstop, humanReactionFrames, scalingMode } = i;
  // Legacy KPIs: hitstop is NOT counted here (guard share / charge / cancel conditions are, once set).
  const result = useMemo(
    () =>
      weapon && enemy
        ? simulateCombat({ weapon, routeMoveIds, enemy, player, durationSec, staminaRegenMode: regenMode, guardShare, chargeLevel })
        : null,
    [weapon, routeMoveIds, enemy, player, durationSec, regenMode, guardShare, chargeLevel],
  );
  // The same run with hitstop (and slow-mo) counted as real time, shown next to the legacy numbers.
  const real = useMemo(
    () =>
      weapon && enemy
        ? simulateCombat({
            weapon,
            routeMoveIds,
            enemy,
            player,
            durationSec,
            staminaRegenMode: regenMode,
            guardShare,
            chargeLevel,
            countHitstop,
            feel,
            sampleHz: 0,
          })
        : null,
    [weapon, routeMoveIds, enemy, player, durationSec, regenMode, guardShare, chargeLevel, countHitstop, feel],
  );
  const routeFeel = useMemo(
    () => (weapon && enemy ? analyzeRouteFeel(weapon, routeMoveIds, { enemy, player }, { feel, chargeLevel }) : null),
    [weapon, routeMoveIds, enemy, player, feel, chargeLevel],
  );
  const hitstopScaling = useMemo(
    () =>
      weapon && enemy && scalingMode === 'hitstop'
        ? computeHitstopScaling(weapon, routeMoveIds, enemy, player, {
            durationSec,
            staminaRegenMode: regenMode,
            guardShare,
            chargeLevel,
            feel,
            humanReactionFrames,
          })
        : null,
    [weapon, routeMoveIds, enemy, player, durationSec, regenMode, guardShare, chargeLevel, feel, humanReactionFrames, scalingMode],
  );
  const compareRows = useMemo(() => {
    if (!enemy) return [];
    const overrides = weapon ? { [weapon.id]: routeMoveIds } : undefined;
    return compareWeapons({ weapons }, enemy, player, {
      durationSec,
      staminaRegenMode: regenMode,
      routeOverrides: overrides,
      guardShare,
      chargeLevel,
    });
  }, [weapons, weapon, routeMoveIds, enemy, player, durationSec, regenMode, guardShare, chargeLevel]);
  const curves = useMemo(
    () =>
      weapon && enemy
        ? computeScalingCurves(weapon, routeMoveIds, enemy, player, {
            durationSec,
            staminaRegenMode: regenMode,
            attackPower: rangeAround(DEFAULT_ATTACK_RANGE, player.attackPower),
            maxStamina: rangeAround(DEFAULT_STAMINA_RANGE, player.maxStamina),
            guardShare,
            chargeLevel,
          })
        : null,
    [weapon, routeMoveIds, enemy, player, durationSec, regenMode, guardShare, chargeLevel],
  );
  const efficiency = useMemo(
    () => (weapon && enemy ? computeMoveEfficiency(weapon, enemy, player, { feel, humanReactionFrames }) : []),
    [weapon, enemy, player, feel, humanReactionFrames],
  );
  return { result, real, routeFeel, hitstopScaling, compareRows, curves, efficiency };
}

function fmtTaken(v: number): string {
  return Number.isFinite(v) ? Math.round(v).toString() : '0';
}
