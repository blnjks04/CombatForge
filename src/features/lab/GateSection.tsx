import { useMemo } from 'react';
import { computeExportId } from '../exporters/ueData';
import { runGate, type GateResult, type EngineUnitStatus } from '../../lib/pipeline';
import { useActiveWeapon, useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { Help } from './labUi';

/*
 * Feel Lab "Baseline" tab, gate part: the verdict of `runGate` for the active weapon (every route of the
 * weapon, threshold info, the Lab's human reaction frames, the current exportId), i.e. the same numbers the
 * MCP tool `pipeline_gate {weaponId}` returns without traces. Read-only: the actions are what an agent would
 * apply next; the person reads them here.
 */

const MAX_ACTIONS = 8;

const UNIT_STYLE: Record<EngineUnitStatus, string> = {
  verified: 'text-emerald-300',
  not_run: 'text-forge-300',
  stale: 'text-amber-300',
  mismatch: 'text-red-300',
  stand_in: 'text-amber-300',
  not_verified: 'text-forge-300',
  timing_only: 'text-amber-300',
  placement_mismatch: 'text-red-300',
  misses: 'text-red-300',
  not_predictable: 'text-amber-300',
};

function PassChip({ pass, testId }: { pass: boolean; testId: string }) {
  return (
    <span
      className={`rounded border px-1.5 text-[11px] leading-5 font-semibold ${
        pass ? 'border-emerald-600/50 bg-emerald-900/20 text-emerald-300' : 'border-red-500/50 bg-red-500/15 text-red-300'
      }`}
      data-testid={testId}
      data-pass={pass ? 'true' : 'false'}
    >
      {pass ? 'PASS' : 'FAIL'}
    </span>
  );
}

/** The gate for the active weapon, as the Lab shows it. Exported for the tests. */
export function useGate(): GateResult | null {
  const project = useCombatStore((s) => s.project);
  const weapon = useActiveWeapon();
  const human = useLabStore((s) => s.humanReactionFrames);
  return useMemo(() => {
    if (!weapon) return null;
    let expectedExportId: string | null = null;
    try {
      expectedExportId = computeExportId(project);
    } catch {
      expectedExportId = null;
    }
    try {
      return runGate(project, { weaponId: weapon.id, humanReactionFrames: human, engine: { expectedExportId } });
    } catch {
      return null;
    }
  }, [project, weapon, human]);
}

export function GateSection() {
  const g = useGate();
  if (!g) {
    return (
      <div className="space-y-2" data-testid="lab-gate">
        <p className="text-xs text-forge-300">선택된 무기가 없습니다.</p>
      </div>
    );
  }
  const { baseline: b, rules: r, engine: e } = g.criteria;
  const stageActions = g.nextActions.filter((a) => a.stage === g.nextStage);
  return (
    <div className="space-y-2" data-testid="lab-gate" data-done={g.done ? 'true' : 'false'} data-ready={g.readyForPerson ? 'true' : 'false'}>
      <div className="flex items-center gap-2 text-xs">
        <span className="font-semibold text-slate-100">{g.weaponName}</span>
        <span
          className={`rounded border px-1.5 text-[11px] leading-5 font-semibold ${
            g.done ? 'border-emerald-600/50 bg-emerald-900/20 text-emerald-300' : 'border-forge-600 text-forge-200'
          }`}
          data-testid="lab-gate-done"
          data-done={g.done ? 'true' : 'false'}
        >
          {g.readyForPerson ? 'READY' : g.done ? 'DONE (stand-in)' : 'NOT DONE'}
        </span>
      </div>
      <Help>
        무기의 모든 루트를 세 기준으로 판정합니다: 기준선(목표 범위), 규칙(검증기 + 체크리스트, info 이상이 위반), 엔진(Unreal 트레이스).
        엔진 트레이스는 에이전트가 <code>pipeline_gate</code>에 넘기므로 여기서는 항상 미검증입니다. 엔진 기준은 타이밍(forced 또는
        geometry 실행의 규칙 검사)과 배치(geometry 실행의 접촉이 스튜디오의 기하 예측과 같고 루트의 모든 타격이 실제로 맞음)를 따로
        판정하며, 둘 다 검증되어야 통과입니다.
      </Help>

      <table className="num w-full text-[11px]" data-testid="lab-gate-criteria">
        <tbody>
          <tr className="border-t border-forge-800 align-top" data-testid="lab-gate-criterion" data-criterion="baseline" data-pass={String(b.pass)}>
            <td className="pr-1 text-slate-200">기준선</td>
            <td className="pr-1">
              <PassChip pass={b.pass} testId="lab-gate-baseline" />
            </td>
            <td className="text-forge-200" data-testid="lab-gate-baseline-counts">
              moves {b.moves.pass}/{b.moves.pass + b.moves.fail + b.moves.incomplete} · routes {b.routes.pass}/
              {b.routes.pass + b.routes.fail + b.routes.incomplete} · fail {b.failingMetrics} · missing {b.missingMetrics}
              <div className="text-forge-400">
                {b.profileId} · ×{b.intensity} · tempo ×{b.tempo}
              </div>
            </td>
          </tr>
          <tr className="border-t border-forge-800 align-top" data-testid="lab-gate-criterion" data-criterion="rules" data-pass={String(r.pass)}>
            <td className="pr-1 text-slate-200">규칙</td>
            <td className="pr-1">
              <PassChip pass={r.pass} testId="lab-gate-rules" />
            </td>
            <td className="text-forge-200" data-testid="lab-gate-rules-counts">
              validator {r.validator.error}/{r.validator.warning}/{r.validator.info} · checklist {r.checklist.error}/{r.checklist.warning}/
              {r.checklist.info} · violations {r.validator.violations + r.checklist.violations}
              {r.rulesNotRun.length > 0 && (
                <div className="text-forge-400" title={r.rulesNotRun.map((x) => `${x.rule}: ${x.why}`).join('\n')}>
                  실행 안 함: {r.rulesNotRun.map((x) => x.rule).join(', ')}
                </div>
              )}
            </td>
          </tr>
          <tr className="border-t border-forge-800 align-top" data-testid="lab-gate-criterion" data-criterion="engine" data-pass={String(e.pass)}>
            <td className="pr-1 text-slate-200">엔진</td>
            <td className="pr-1">
              <PassChip pass={e.pass} testId="lab-gate-engine" />
            </td>
            <td className="text-forge-200">
              <div className="text-forge-400" data-testid="lab-gate-export-id">
                exportId {e.expectedExportId ?? '—'}
              </div>
              {e.units.map((u) => (
                <div
                  key={u.id}
                  data-testid="lab-gate-unit"
                  data-unit={u.id}
                  data-status={u.status}
                  data-timing={u.timing}
                  data-placement={u.placement}
                  title={[u.note, ...(u.placementDetail ?? [])].filter(Boolean).join('\n')}
                >
                  {u.kind} {u.id}: <span className={UNIT_STYLE[u.status]}>{u.status}</span>
                  <span className="text-forge-400" title="타이밍 = 규칙 검사, 배치 = geometry 실행에서 타격이 스튜디오 예측대로 맞는지">
                    {' '}
                    · timing {u.timing} · placement {u.placement}
                  </span>
                </div>
              ))}
              <div
                className="text-forge-400"
                data-testid="lab-gate-not-judged"
                title={`배치 검증이 다루지 않는 것:\n${e.notJudged.map((x) => `- ${x}`).join('\n')}`}
              >
                Not judged: {e.notJudged.length} item(s)
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <div className="text-xs" data-testid="lab-gate-next" data-stage={g.nextStage ?? ''} data-total={g.nextActions.length}>
        <span className="text-forge-300">다음 단계: </span>
        <span className="font-semibold text-slate-100">{g.nextStage ?? '—'}</span>
        <span className="text-forge-400"> · 전체 조치 {g.nextActions.length}</span>
      </div>
      {stageActions.length > 0 && (
        <ol className="space-y-1 text-[11px]" data-testid="lab-gate-actions">
          {stageActions.slice(0, MAX_ACTIONS).map((a) => (
            <li
              key={a.key}
              className="rounded border border-forge-800 px-1.5 py-1"
              data-testid="lab-gate-action"
              data-key={a.key}
              data-tool={a.apply?.tool ?? ''}
              title={[a.hint, ...a.because, ...(a.unmet ?? []).map((u) => `unmet: ${u}`)].join('\n')}
            >
              <span className="text-forge-400">{a.step}. </span>
              <span className="text-slate-200">{a.change}</span>
              {!a.apply && <span className="text-amber-300"> (수동)</span>}
            </li>
          ))}
          {stageActions.length > MAX_ACTIONS && <li className="text-forge-400">… {stageActions.length - MAX_ACTIONS}개 더</li>}
        </ol>
      )}
      {g.stuck.length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-amber-300" data-testid="lab-gate-stuck">
          {g.stuck.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
