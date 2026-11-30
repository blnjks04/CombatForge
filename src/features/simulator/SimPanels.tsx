import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { EnemyProfile, PlayerStats } from '../../types/combat';
import { ENEMY_TIER_LABELS } from '../../lib/constants';
import { NumberField } from '../../components/ui/NumberField';
import { useCombatStore } from '../../store/useCombatStore';
import type { MoveEfficiencyRow, SimResult } from './simEngine';
import { RATING_META, fmtNum, fmtSec } from './chartTheme';

// ============================================================================ stat panel

type EnemyNumKey = 'maxHp' | 'maxPoise' | 'poiseRegenPerSec' | 'defense' | 'attackCadenceSec' | 'attackDamage';
type PlayerNumKey = keyof PlayerStats;

interface FieldSpec<K extends string> {
  key: K;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  integer?: boolean;
  title?: string;
}

const ENEMY_FIELDS: FieldSpec<EnemyNumKey>[] = [
  { key: 'maxHp', label: 'Max HP', min: 1, max: 20000, step: 10, integer: true },
  { key: 'maxPoise', label: 'Max poise', min: 0, max: 500, step: 1, integer: true, title: '0 = cannot be staggered' },
  { key: 'poiseRegenPerSec', label: 'Poise regen', min: 0, max: 200, step: 1, unit: '/s' },
  { key: 'defense', label: 'Defense', min: 0, max: 400, step: 1, title: 'final = raw × 100 / (100 + defense)' },
  { key: 'attackCadenceSec', label: 'Attack cadence', min: 0.2, max: 10, step: 0.1, unit: 's' },
  { key: 'attackDamage', label: 'Attack damage', min: 0, max: 1000, step: 1, integer: true },
];

const PLAYER_FIELDS: FieldSpec<PlayerNumKey>[] = [
  { key: 'attackPower', label: 'Attack power', min: 10, max: 300, step: 1, unit: '%', integer: true },
  { key: 'maxStamina', label: 'Max stamina', min: 0, max: 400, step: 1, integer: true },
  { key: 'staminaRegenPerSec', label: 'Stamina regen', min: 0, max: 200, step: 1, unit: '/s' },
  { key: 'staminaRegenDelaySec', label: 'Regen delay', min: 0, max: 3, step: 0.05, unit: 's' },
];

export function StatPanel({ enemy, player }: { enemy: EnemyProfile | undefined; player: PlayerStats }) {
  return (
    <section className="panel" data-testid="enemy-panel">
      <div className="panel-header justify-between">
        <span>Enemy</span>
        {enemy && (
          <span className="flex min-w-0 items-center gap-1.5 normal-case tracking-normal">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: enemy.color ?? '#64748b' }} />
            <span className="truncate text-slate-200">{enemy.name}</span>
            <span className="badge">{ENEMY_TIER_LABELS[enemy.tier] ?? enemy.tier}</span>
          </span>
        )}
      </div>
      <div className="panel-body flex flex-col gap-2.5 p-3">
        {enemy ? (
          ENEMY_FIELDS.map((f) => (
            <NumberField
              key={f.key}
              label={f.label}
              value={enemy[f.key]}
              min={f.min}
              max={f.max}
              step={f.step}
              unit={f.unit}
              integer={f.integer}
              title={f.title}
              slider
              testId={`enemy-${f.key}`}
              onChange={(v) =>
                useCombatStore.getState().updateEnemy(enemy.id, { [f.key]: v }, { coalesceKey: `sim-enemy-${enemy.id}-${f.key}` })
              }
            />
          ))
        ) : (
          <p className="text-xs text-slate-400">No enemy in this project. Add one to simulate.</p>
        )}
        <div className="section-title mt-2 border-t border-forge-700 pt-3">Player</div>
        {PLAYER_FIELDS.map((f) => (
          <NumberField
            key={f.key}
            label={f.label}
            value={player[f.key]}
            min={f.min}
            max={f.max}
            step={f.step}
            unit={f.unit}
            integer={f.integer}
            slider
            testId={`player-${f.key}`}
            onChange={(v) => useCombatStore.getState().updatePlayer({ [f.key]: v }, { coalesceKey: `sim-player-${f.key}` })}
          />
        ))}
      </div>
    </section>
  );
}

// ============================================================================ KPI cards

function Kpi({
  testId,
  label,
  value,
  sub,
  accent,
  dataValue,
  title,
  children,
}: {
  testId: string;
  title?: string;
  label: string;
  value: string;
  sub: ReactNode;
  accent?: string;
  dataValue?: number | null;
  children?: ReactNode;
}) {
  return (
    <div
      className="flex min-w-0 flex-col justify-center gap-0.5 rounded-md border border-forge-700 bg-forge-900 px-3 py-2"
      data-testid={testId}
      title={title}
      data-value={dataValue === null || dataValue === undefined ? '' : String(Math.round(dataValue * 1000) / 1000)}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="section-title">{label}</span>
        {children}
      </div>
      <div className="num truncate text-xl leading-tight font-semibold" style={{ color: accent ?? '#f1f5f9' }} data-testid={`${testId}-value`}>
        {value}
      </div>
      <div className="num truncate text-[11px] text-slate-400">{sub}</div>
    </div>
  );
}

export function KpiRow({ result, enemy }: { result: SimResult; enemy: EnemyProfile | undefined }) {
  const ds = result.dodgeSafety;
  const rating = RATING_META[ds.rating];
  const empty = result.empty;
  const idleSec = result.idleFrames / result.fps;
  return (
    <div className="grid shrink-0 grid-cols-5 gap-2">
      <Kpi
        testId="sim-dps"
        label="DPS"
        value={empty ? '—' : fmtNum(result.dps)}
        dataValue={result.dps}
        sub={empty ? 'no playable moves' : `sustained ${fmtNum(result.sustainedDps)} · ${result.totalHits} hits · ${result.movesExecuted} moves`}
      />
      <Kpi
        testId="sim-ttk"
        label="Time to kill"
        value={result.ttkSec !== null ? fmtSec(result.ttkSec) : '∞'}
        dataValue={result.ttkSec}
        accent={result.ttkSec !== null ? undefined : '#94a3b8'}
        sub={
          result.ttkSec !== null
            ? `${fmtNum(enemy?.maxHp ?? 0, 0)} HP enemy`
            : `not killed within ${result.durationSec}s · ${fmtNum(result.enemyHpAtEnd, 0)} HP left`
        }
      />
      <Kpi
        testId="sim-stamina-out"
        label="Stamina out"
        value={result.staminaDepletedAtSec !== null ? fmtSec(result.staminaDepletedAtSec) : 'never'}
        dataValue={result.staminaDepletedAtSec}
        accent={result.staminaDepletedAtSec !== null ? '#facc15' : undefined}
        sub={idleSec > 0 ? `${fmtNum(idleSec)}s idle waiting for stamina` : 'no stamina stalls'}
      />
      <Kpi
        testId="sim-poise-break"
        label="Poise break"
        value={result.firstPoiseBreakAtSec !== null ? fmtSec(result.firstPoiseBreakAtSec) : 'none'}
        dataValue={result.firstPoiseBreakAtSec}
        accent={result.firstPoiseBreakAtSec !== null ? '#c084fc' : '#94a3b8'}
        sub={`${result.poiseBreakCount} break${result.poiseBreakCount === 1 ? '' : 's'} in ${result.durationSec}s`}
      />
      <Kpi
        testId="sim-dodge-safety"
        label="Dodge safety"
        value={empty ? '—' : `${Math.round(ds.score * 100)}%`}
        dataValue={ds.score}
        accent={empty ? '#94a3b8' : rating.color}
        title={`Enemy attacks: ${ds.attacks} · evaded (i-frame) ${ds.evaded} · dodgeable ${ds.dodgeable} · armored ${ds.armored} · unsafe ${ds.unsafe} · damage taken ${Math.round(ds.damageTaken)} · longest committed run ${ds.longestCommitFrames}f`}
        sub={
          ds.attacks > 0
            ? `${ds.unsafe} unsafe / ${ds.attacks} attacks · ${ds.armored} armored`
            : `no enemy attacks · max commit ${ds.longestCommitFrames}f`
        }
      >
        {!empty && (
          <span
            className="rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase"
            style={{ color: rating.color, background: rating.bg }}
            data-testid="sim-dodge-rating"
            data-rating={ds.rating}
          >
            {rating.label}
          </span>
        )}
      </Kpi>
    </div>
  );
}

// ============================================================================ efficiency table

type SortKey = 'name' | 'damage' | 'poise' | 'stamina' | 'seconds' | 'dps' | 'damagePerStamina' | 'startupFrames' | 'activeFrames' | 'safety';

const COLUMNS: { key: SortKey; label: string; title: string; render: (r: MoveEfficiencyRow) => string }[] = [
  { key: 'name', label: 'Move', title: 'Move name', render: (r) => r.name },
  { key: 'damage', label: 'Dmg', title: 'Damage of the full move vs this enemy', render: (r) => fmtNum(r.damage) },
  { key: 'poise', label: 'Poise', title: 'Poise damage', render: (r) => fmtNum(r.poise, 0) },
  { key: 'stamina', label: 'Stam', title: 'Stamina cost', render: (r) => fmtNum(r.stamina, 0) },
  { key: 'seconds', label: 'Time', title: 'Full move duration (s)', render: (r) => r.seconds.toFixed(2) },
  { key: 'dps', label: 'DPS', title: 'Damage / full duration', render: (r) => fmtNum(r.dps) },
  { key: 'damagePerStamina', label: 'D/Stam', title: 'Damage per stamina', render: (r) => fmtNum(r.damagePerStamina, 2) },
  { key: 'startupFrames', label: 'Start', title: 'Startup frames (frames before the first active frame)', render: (r) => `${r.startupFrames}f` },
  { key: 'activeFrames', label: 'Act', title: 'Active frames', render: (r) => `${r.activeFrames}f` },
  { key: 'safety', label: 'Safe', title: 'Fraction of frames with Dodge Cancel or I-Frame', render: (r) => `${Math.round(r.safety * 100)}%` },
];

export function EfficiencyTable({ rows, routeMoveIds }: { rows: MoveEfficiencyRow[]; routeMoveIds: string[] }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const inRoute = useMemo(() => new Set(routeMoveIds), [routeMoveIds]);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const val = (r: MoveEfficiencyRow): number | string => {
      const v = r[sort.key];
      return v === null ? -Infinity : v;
    };
    return [...rows].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      const c = typeof va === 'string' && typeof vb === 'string' ? va.localeCompare(vb) : Number(va) - Number(vb);
      return c * sort.dir;
    });
  }, [rows, sort]);
  const best = useMemo(() => {
    const m: Partial<Record<SortKey, number>> = {};
    for (const k of ['dps', 'damagePerStamina', 'safety'] as const) {
      const vals = rows.map((r) => r[k]).filter((v): v is number => v !== null && Number.isFinite(v));
      if (vals.length > 1) m[k] = Math.max(...vals);
    }
    return m;
  }, [rows]);

  const toggle = (key: SortKey) =>
    setSort((s) => (s && s.key === key ? (s.dir === -1 ? { key, dir: 1 } : null) : { key, dir: key === 'name' ? 1 : -1 }));

  if (rows.length === 0) return <p className="p-3 text-xs text-slate-400">This weapon has no moves.</p>;

  return (
    <table className="num w-full border-collapse text-[11px]" data-testid="sim-efficiency-table">
      <thead className="sticky top-0 z-10 bg-forge-850">
        <tr>
          {COLUMNS.map((c) => (
            <th
              key={c.key}
              className={`border-b border-forge-700 px-1.5 py-1.5 font-semibold text-slate-400 ${c.key === 'name' ? 'text-left' : 'text-right'}`}
              title={c.title}
              aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
            >
              <button
                type="button"
                className={`inline-flex cursor-pointer items-center gap-0.5 hover:text-slate-200 ${sort?.key === c.key ? 'text-ember-300' : ''}`}
                onClick={() => toggle(c.key)}
                data-testid={`sim-eff-sort-${c.key}`}
              >
                {c.label}
                {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp size={10} /> : <ArrowDown size={10} />)}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => (
          <tr
            key={r.moveId}
            className={`border-b border-forge-800 hover:bg-forge-800/60 ${inRoute.has(r.moveId) ? '' : 'text-slate-400'}`}
            data-testid={`sim-eff-row-${r.moveId}`}
          >
            {COLUMNS.map((c) => {
              const v = c.key === 'name' ? null : (r[c.key] as number | null);
              const isBest = v !== null && best[c.key] !== undefined && v === best[c.key];
              return (
                <td
                  key={c.key}
                  className={`px-1.5 py-1 whitespace-nowrap ${c.key === 'name' ? 'max-w-36 truncate text-left' : 'text-right'} ${
                    isBest ? 'font-semibold text-ember-300' : ''
                  }`}
                  title={c.key === 'name' ? (inRoute.has(r.moveId) ? `${r.name} (in route)` : r.name) : undefined}
                >
                  {c.key === 'name' && (
                    <span
                      className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle ${inRoute.has(r.moveId) ? 'bg-ember-400' : 'bg-forge-500'}`}
                    />
                  )}
                  {c.render(r)}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
