import { useMemo } from 'react';
import type { BaselineRole } from '../../types/combat';
import {
  BASELINE_ROLES,
  ROLE_LABEL,
  type MetricResult,
  type MoveEvaluation,
  type RouteEvaluation,
  type Verdict,
  evaluateMoveAgainst,
  evaluateRoute,
  inferMoveRole,
  listProfiles,
  metricLine,
  resolveBaseline,
  weaponClass,
} from '../../lib/baseline';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { useActiveMove, useActiveRoute, useActiveWeapon, useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { Help, Setting } from './labUi';

/*
 * Feel Lab "Baseline": the active move (and the selected combo route) held against the weapon's
 * baseline profile — the same evaluation the MCP tools `baseline_evaluate_move` / `_route` return
 * (lib/baseline, predicted contacts). The person can pick the weapon's profile, intensity and tempo
 * and the move's role; each change is one undo step (project.baseline).
 */

const KNOB_OPTIONS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5] as const;

const VERDICT_STYLE: Record<Verdict, string> = {
  pass: 'border-emerald-600/50 bg-emerald-900/20 text-emerald-300',
  fail: 'border-red-500/50 bg-red-500/15 text-red-300',
  incomplete: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  'n/a': 'border-forge-600 text-forge-300',
};
const STATUS_STYLE: Record<MetricResult['status'], string> = {
  pass: 'text-emerald-300',
  fail: 'text-red-300',
  missing: 'text-amber-300',
  'n/a': 'text-forge-400',
};
const VERDICT_LABEL: Record<Verdict, string> = { pass: 'PASS', fail: 'FAIL', incomplete: 'INCOMPLETE', 'n/a': 'N/A' };

const fmtValue = (m: MetricResult) => (m.value === null ? '—' : typeof m.value === 'number' ? String(m.value) : m.value);
const fmtRange = (m: MetricResult) => (m.allowed ? m.allowed.join(' / ') : `${m.min ?? '−∞'} … ${m.max ?? '∞'}`);
const fmtDelta = (m: MetricResult) => (m.status === 'fail' && m.delta ? (m.delta > 0 ? `+${m.delta}` : String(m.delta)) : m.status === 'pass' ? '✓' : m.status);

function VerdictChip({ verdict, testId }: { verdict: Verdict; testId: string }) {
  return (
    <span className={`rounded border px-1.5 text-[11px] leading-5 font-semibold ${VERDICT_STYLE[verdict]}`} data-testid={testId} data-verdict={verdict}>
      {VERDICT_LABEL[verdict]}
    </span>
  );
}

function MetricTable({ metrics, testId }: { metrics: readonly MetricResult[]; testId: string }) {
  return (
    <table className="num w-full text-[11px]" data-testid={testId}>
      <thead>
        <tr className="text-left text-forge-400">
          <th className="font-normal">Metric</th>
          <th className="font-normal">Value</th>
          <th className="font-normal">Target</th>
          <th className="font-normal">Δ</th>
        </tr>
      </thead>
      <tbody>
        {metrics.map((m) => (
          <tr
            key={m.metric}
            className="border-t border-forge-800 align-top"
            data-testid="lab-baseline-row"
            data-metric={m.metric}
            data-status={m.status}
            title={m.fix ? `${m.fix.hint}\n(${m.fix.fields.join(', ')})` : (m.note ?? metricLine(m))}
          >
            <td className="pr-1 text-slate-200">{m.metric}</td>
            <td className="pr-1 text-slate-100">
              {fmtValue(m)}
              {m.unit && m.unit !== 'x' && m.value !== null ? <span className="text-forge-400"> {m.unit}</span> : null}
            </td>
            <td className="pr-1 text-forge-300">{fmtRange(m)}</td>
            <td className={STATUS_STYLE[m.status]}>{fmtDelta(m)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Evaluation of the active move and the active route (recomputed on every data change). */
function useBaselineEvaluation(): { move: MoveEvaluation | null; route: RouteEvaluation | null } {
  const project = useCombatStore((s) => s.project);
  const move = useActiveMove();
  const weapon = useActiveWeapon();
  const route = useActiveRoute();
  const human = useLabStore((s) => s.humanReactionFrames);
  return useMemo(() => {
    if (!move || !weapon) return { move: null, route: null };
    const resolved = resolveBaseline(project, weapon);
    const feel = resolveFeelOptions(project);
    const inf = inferMoveRole(weapon, move, project.baseline?.moveRoles);
    const moveEv = evaluateMoveAgainst(move, inf.role, resolved, { feel, humanReactionFrames: human, roleSource: inf.source });
    let routeEv: RouteEvaluation | null = null;
    if (route && route.moveIds.length && route.moveIds.every((id) => weapon.moves.some((m) => m.id === id))) {
      routeEv = evaluateRoute(project, weapon.id, { routeId: route.id, humanReactionFrames: human });
    }
    return { move: moveEv, route: routeEv };
  }, [project, move, weapon, route, human]);
}

export function BaselineSection() {
  const project = useCombatStore((s) => s.project);
  const move = useActiveMove();
  const weapon = useActiveWeapon();
  const { move: ev, route: routeEv } = useBaselineEvaluation();
  const st = useCombatStore.getState;

  if (!move || !weapon || !ev) {
    return (
      <div className="space-y-2" data-testid="lab-section-baseline">
        <p className="text-xs text-forge-300">선택된 무브가 없습니다.</p>
      </div>
    );
  }
  const resolved = resolveBaseline(project, weapon);
  const profiles = listProfiles(project);
  const explicitRole = project.baseline?.moveRoles?.[move.id] ?? '';

  return (
    <div className="space-y-2" data-testid="lab-section-baseline">
      <Help>
        무기 등급별 기준표(목표 범위)와 비교한 결과입니다. AI 에이전트가 MCP로 보는 것과 같은 숫자입니다 (예측 접촉 기준). 행에 마우스를 올리면 고칠 필드와
        방향이 보입니다. 설정 변경은 Ctrl+Z로 되돌릴 수 있습니다.
      </Help>
      <Setting title="Profile" help={`기본: 무기 분류(${weapon.category}) → ${weaponClass(weapon)} 등급. Intensity = 묵직함(히트스톱·흔들림·넉백 범위 배율), Tempo = 빠르기(1보다 크면 시동·후딜 범위가 짧아짐).`}>
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            className="input h-6 min-w-0 flex-1 basis-full text-[11px]"
            aria-label="Baseline profile"
            data-testid="lab-baseline-profile"
            value={resolved.profileId}
            onChange={(e) => st().setBaselineWeapon(weapon.id, { profileId: e.target.value })}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.source === 'default' ? p.id.replace('default_', '') : p.source})
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1 text-[11px] text-forge-300">
            Intensity
            <select
              className="input h-6 w-24 text-[11px]"
              data-testid="lab-baseline-intensity"
              value={String(resolved.tuning.intensity)}
              onChange={(e) => st().setBaselineWeapon(weapon.id, { intensity: Number(e.target.value) })}
            >
              {[...new Set([...KNOB_OPTIONS, resolved.tuning.intensity])].sort((a, b) => a - b).map((v) => (
                <option key={v} value={String(v)}>
                  ×{v}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1 text-[11px] text-forge-300">
            Tempo
            <select
              className="input h-6 w-24 text-[11px]"
              data-testid="lab-baseline-tempo"
              value={String(resolved.tuning.tempo)}
              onChange={(e) => st().setBaselineWeapon(weapon.id, { tempo: Number(e.target.value) })}
            >
              {[...new Set([...KNOB_OPTIONS, resolved.tuning.tempo])].sort((a, b) => a - b).map((v) => (
                <option key={v} value={String(v)}>
                  ×{v}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Setting>

      <div className="space-y-1 rounded border border-forge-700/70 bg-forge-900/40 px-2.5 py-2" data-testid="lab-baseline-move">
        <div className="flex items-center gap-2">
          <span className="truncate text-xs font-medium text-slate-200">{move.name}</span>
          <VerdictChip verdict={ev.verdict} testId="lab-baseline-verdict" />
          <select
            className="input ml-auto h-6 text-[11px]"
            aria-label="Baseline role"
            title="이 무브의 역할 (Auto = 이름·히트 수·루트 위치·피해량으로 추정)"
            data-testid="lab-baseline-role"
            value={explicitRole}
            onChange={(e) => st().setBaselineMoveRole(move.id, (e.target.value || null) as BaselineRole | null)}
          >
            <option value="">Auto{!explicitRole && ev.role ? ` (${ROLE_LABEL[ev.role]})` : ''}</option>
            {BASELINE_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </div>
        <p className="num text-[10px] text-forge-400" data-testid="lab-baseline-counts">
          {ev.note ?? `pass ${ev.counts.pass} · fail ${ev.counts.fail} · missing ${ev.counts.missing} · n/a ${ev.counts.na} — ${resolved.profileId} ×${resolved.tuning.intensity} / tempo ×${resolved.tuning.tempo}`}
        </p>
        {ev.metrics.length > 0 && <MetricTable metrics={ev.metrics} testId="lab-baseline-table" />}
      </div>

      {routeEv && (
        <div className="space-y-1 rounded border border-forge-700/70 bg-forge-900/40 px-2.5 py-2" data-testid="lab-baseline-route">
          <div className="flex items-center gap-2">
            <span className="truncate text-xs font-medium text-slate-200">Route: {routeEv.name}</span>
            <VerdictChip verdict={routeEv.overall} testId="lab-baseline-route-verdict" />
          </div>
          <p className="num text-[10px] text-forge-400">
            {routeEv.realTicks} ticks · {routeEv.links.map((l) => l.label).join(' → ') || '—'}
            {routeEv.steps.some((s) => s.verdict === 'fail') ? ` · 실패한 단계: ${routeEv.steps.filter((s) => s.verdict === 'fail').map((s) => s.moveName).join(', ')}` : ''}
          </p>
          <MetricTable metrics={routeEv.metrics} testId="lab-baseline-route-table" />
        </div>
      )}
    </div>
  );
}
