import { useMemo, useState } from 'react';
import { AlertTriangle, Activity } from 'lucide-react';
import { useCombatStore } from '../../store/useCombatStore';
import { findEnemy, findWeapon } from '../../lib/combatMath';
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
import { ScalingChart, TimelineChart, WeaponCompareChart } from './SimCharts';
import { EfficiencyTable, KpiRow, StatPanel } from './SimPanels';

/** Route select value meaning "all of the weapon's moves, in order". */
const ALL_MOVES = '__all__';
const DURATIONS = [10, 20, 30] as const;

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

  // ---- simulations (all memoized on their inputs; cheap enough to rerun on every slider tick)
  const result = useMemo(
    () =>
      weapon && enemy
        ? simulateCombat({ weapon, routeMoveIds, enemy, player, durationSec, staminaRegenMode: regenMode })
        : null,
    [weapon, routeMoveIds, enemy, player, durationSec, regenMode],
  );

  const weapons = project.weapons;
  const compareRows = useMemo(() => {
    if (!enemy) return [];
    const overrides = weapon ? { [weapon.id]: routeMoveIds } : undefined;
    return compareWeapons({ weapons }, enemy, player, {
      durationSec,
      staminaRegenMode: regenMode,
      routeOverrides: overrides,
    });
  }, [weapons, weapon, routeMoveIds, enemy, player, durationSec, regenMode]);

  const curves = useMemo(
    () =>
      weapon && enemy
        ? computeScalingCurves(weapon, routeMoveIds, enemy, player, {
            durationSec,
            staminaRegenMode: regenMode,
            attackPower: rangeAround(DEFAULT_ATTACK_RANGE, player.attackPower),
            maxStamina: rangeAround(DEFAULT_STAMINA_RANGE, player.maxStamina),
          })
        : null,
    [weapon, routeMoveIds, enemy, player, durationSec, regenMode],
  );

  const efficiency = useMemo(
    () => (weapon && enemy ? computeMoveEfficiency(weapon, enemy, player) : []),
    [weapon, enemy, player],
  );

  // ---- handlers
  const onWeapon = (id: string) => {
    setRouteChoice(null);
    useCombatStore.getState().selectWeapon(id);
  };
  const onRoute = (key: string) => {
    if (!weapon) return;
    setRouteChoice({ weaponId: weapon.id, key });
    if (key !== ALL_MOVES) useCombatStore.getState().setActiveRoute(key);
  };

  const routeMissing = weapon && routeKey !== ALL_MOVES ? routeMoveIds.filter((id) => !weapon.moves.some((m) => m.id === id)).length : 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2" data-testid="balance-sim">
      {/* ------------------------------------------------------------ controls */}
      <div className="panel shrink-0 flex-row flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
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
      </div>

      {!weapon || !enemy || !result || !curves ? (
        <div className="panel flex-1 items-center justify-center text-sm text-slate-400">
          {!weapon ? 'Add a weapon to run the balance simulation.' : 'Add an enemy profile to run the balance simulation.'}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[236px_minmax(0,1fr)] gap-2 2xl:grid-cols-[272px_minmax(0,1fr)]">
          <StatPanel enemy={enemy} player={player} />

          <div className="flex min-h-0 min-w-0 flex-col gap-2">
            <KpiRow result={result} enemy={enemy} />
            {result.empty && (
              <div className="shrink-0 rounded-md border border-amber-900/60 bg-amber-950/30 px-3 py-1.5 text-xs text-amber-200">
                The selected route has no playable moves. Pick another route or add moves to {weapon.name}.
              </div>
            )}
            <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] grid-rows-2 gap-2">
              <section className="panel">
                <div className="panel-header justify-between">
                  <span>Combat timeline · {weapon.name} vs {enemy.name}</span>
                  <span className="num normal-case tracking-normal text-slate-400">
                    {result.totalHits} hits · {result.poiseBreakCount} breaks · {fmtTaken(result.dodgeSafety.damageTaken)} dmg taken
                  </span>
                </div>
                <div className="min-h-0 flex-1 p-2">
                  <TimelineChart result={result} maxPoise={enemy.maxPoise} maxStamina={player.maxStamina} />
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
                    selectedId={weapon.id}
                    durationSec={durationSec}
                    onSelect={(id) => id !== weapon.id && onWeapon(id)}
                  />
                </div>
              </section>

              <section className="panel">
                <div className="panel-header">Scaling · {weapon.name}</div>
                <div className="min-h-0 flex-1 p-2">
                  <ScalingChart
                    curves={curves}
                    attackPower={player.attackPower}
                    maxStamina={player.maxStamina}
                    durationSec={durationSec}
                  />
                </div>
              </section>

              <section className="panel">
                <div className="panel-header justify-between">
                  <span>Move efficiency</span>
                  <span className="normal-case tracking-normal text-slate-400">vs {enemy.name} · click headers to sort</span>
                </div>
                <div className="panel-body">
                  <EfficiencyTable rows={efficiency} routeMoveIds={routeMoveIds} />
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function fmtTaken(v: number): string {
  return Number.isFinite(v) ? Math.round(v).toString() : '0';
}
