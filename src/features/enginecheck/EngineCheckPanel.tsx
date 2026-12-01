/**
 * Engine check: load a `.cftrace.jsonl` recorded by the Unreal plugin and show, for a person, the same report the
 * `trace_compare` MCP tool gives the AI agent (`compareEngineTrace`, src/lib/engineTrace). Store-driven (the current
 * project), no props. Mounted in the Export tab during integration.
 *
 * The expected exportId starts as the current project's UE export id (`computeExportId`, what `pipeline_gate` expects)
 * and follows the project until the person types another one; an empty field skips the stale-data check.
 */
import { AlertCircle, AlertTriangle, CheckCircle2, FileUp, Info, XCircle } from 'lucide-react';
import { useId, useMemo, useState, type ChangeEvent } from 'react';
import { useCombatStore } from '../../store/useCombatStore';
import { compareEngineTrace, ENGINE_TRACE_EXTENSION, parseEngineTrace, type CheckValue } from '../../lib/engineTrace';
import { computeExportId } from '../exporters/ueData';

const SEVERITY = {
  error: { icon: AlertCircle, text: 'text-red-400' },
  warning: { icon: AlertTriangle, text: 'text-amber-400' },
  info: { icon: Info, text: 'text-sky-400' },
} as const;

const show = (v: CheckValue) => (v === null ? '—' : String(v));
const signed = (n: number | null) => (n === null ? '' : n > 0 ? `+${n}` : String(n));

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}

export function EngineCheckPanel() {
  const project = useCombatStore((s) => s.project);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const currentExportId = useMemo(() => computeExportId(project), [project]);
  /** null = follow the current project's exportId; a string = what the person typed. */
  const [typedExportId, setExportId] = useState<string | null>(null);
  const exportId = typedExportId ?? currentExportId;
  const [tolerance, setTolerance] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const titleId = useId();

  const parsed = useMemo(() => (file ? parseEngineTrace(file.text) : null), [file]);
  const report = useMemo(
    () =>
      parsed?.ok && parsed.trace
        ? compareEngineTrace(project, parsed.trace, {
            expectedExportId: exportId.trim() || undefined,
            toleranceTicks: tolerance,
            lines: parsed.lines,
            parseProblems: parsed.problems,
          })
        : null,
    [parsed, project, exportId, tolerance],
  );

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile({ name: f.name, text: await readFileText(f) });
    e.target.value = '';
  };

  const rows = report ? report.executions.flatMap((x) => x.checks.filter((c) => showAll || !c.ok).map((c) => ({ x, c }))) : [];
  const s = report?.summary;

  return (
    <section className="panel h-full" data-testid="enginecheck-panel" aria-labelledby={titleId}>
      <div className="panel-header">
        <span id={titleId}>Engine check</span>
        <span className="ml-auto font-normal tracking-normal normal-case text-forge-300" title="엔진(언리얼 플러그인)이 기록한 트레이스를 스튜디오의 타이밍 규칙 예측과 틱 단위로 비교합니다.">
          {file ? file.name : 'no trace loaded'}
        </span>
      </div>
      <div className="flex shrink-0 flex-wrap items-end gap-2 border-b border-forge-700 px-3 py-2">
        <label className="btn" title={`언리얼 플러그인이 기록한 ${ENGINE_TRACE_EXTENSION} 파일을 불러옵니다`}>
          <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
          Load trace
          <input type="file" accept=".jsonl,.json" className="sr-only" data-testid="enginecheck-file" onChange={onFile} />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="label">Expected export id</span>
          <input
            className="input h-7 w-44 text-xs"
            value={exportId}
            placeholder="(not checked)"
            title="현재 프로젝트를 UE로 내보낸 데이터의 exportId (기본값). 트레이스 헤더와 다르면 엔진이 이전 데이터를 쓴 것입니다. 비우면 검사하지 않습니다."
            data-testid="enginecheck-export-id"
            onChange={(e) => setExportId(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="label">Tolerance (ticks)</span>
          <input
            type="number"
            min={0}
            max={10}
            className="input num h-7 w-16 text-xs"
            value={tolerance}
            title="틱 값이 이만큼 달라도 통과로 봅니다. 계약 기준은 0입니다."
            data-testid="enginecheck-tolerance"
            onChange={(e) => setTolerance(Math.max(0, Math.min(10, Math.round(Number(e.target.value) || 0))))}
          />
        </label>
        {report && (
          <button
            type="button"
            className={`btn btn-ghost ml-auto ${showAll ? 'btn-active' : ''}`}
            aria-pressed={showAll}
            data-testid="enginecheck-show-all"
            title="통과한 검사까지 모두 표시합니다"
            onClick={() => setShowAll((v) => !v)}
          >
            Show passing
          </button>
        )}
      </div>

      <div className="panel-body text-xs">
        {!file && (
          <div className="p-6 text-center text-forge-300" data-testid="enginecheck-empty">
            언리얼 플러그인이 기록한 트레이스({ENGINE_TRACE_EXTENSION})를 불러오면 히트 시각, 히트스톱 길이, 경직 해제, 큐, 연계 전환을 스튜디오 예측과 비교합니다.
          </div>
        )}

        {parsed && !parsed.ok && (
          <div className="p-3" data-testid="enginecheck-parse-errors">
            <div className="mb-2 flex items-center gap-1.5 font-semibold text-red-300">
              <XCircle className="h-4 w-4" aria-hidden="true" /> 트레이스 형식 오류 (combatforge.trace.v1)
            </div>
            <ul className="space-y-1">
              {parsed.problems
                .filter((p) => p.severity === 'error')
                .slice(0, 30)
                .map((p, i) => (
                  <li key={i} className="text-red-300" data-testid="enginecheck-parse-error" data-line={p.line}>
                    <span className="num text-forge-300">line {p.line}</span> {p.code}: {p.message}
                  </li>
                ))}
            </ul>
          </div>
        )}

        {report && s && (
          <>
            <div
              className={`flex items-center gap-2 border-b border-forge-700 px-3 py-2 ${report.ok ? 'text-emerald-300' : 'text-red-300'}`}
              data-testid="enginecheck-headline"
              data-ok={report.ok ? 'true' : 'false'}
            >
              {report.ok ? <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> : <XCircle className="h-5 w-5" aria-hidden="true" />}
              <span className="text-sm font-semibold">{report.ok ? 'PASS — the engine matches the studio' : `FAIL — ${s.failedChecks} of ${s.checks} checks off`}</span>
              <span className="ml-auto text-forge-300" data-testid="enginecheck-summary">
                <span className="num">{s.executions}</span> executions · rules <span className="num">{s.checks - s.failedChecks}/{s.checks}</span> · contacts{' '}
                <span className="num">{s.contactDifferences}</span> diff · <span className="num">{s.errors}</span> errors · <span className="num">{s.warnings}</span> warnings
              </span>
            </div>

            {report.findings.length > 0 && (
              <ul className="divide-y divide-forge-800 border-b border-forge-700">
                {report.findings.map((f, i) => {
                  const Icon = SEVERITY[f.severity].icon;
                  return (
                    <li key={i} className="flex items-start gap-2 px-3 py-1.5" data-testid="enginecheck-finding" data-code={f.code} data-severity={f.severity}>
                      <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${SEVERITY[f.severity].text}`} aria-hidden="true" />
                      <span>
                        <span className="font-semibold">{f.code}</span> {f.message}
                        {f.line ? <span className="num text-forge-400"> (line {f.line})</span> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}

            {report.contactPrediction.differences.length > 0 && (
              <div className="border-b border-forge-700 px-3 py-2">
                <div className="section-title" title="엔진이 보고한 접촉이 스튜디오 예측(또는 시나리오)과 다른 곳. 지오메트리 문제이며 타이밍 규칙 위반과는 별개입니다.">
                  Contact prediction ({report.contactPrediction.source})
                </div>
                <ul className="mt-1 space-y-0.5">
                  {report.contactPrediction.differences.map((d, i) => (
                    <li key={i} data-testid="enginecheck-contact-diff" data-kind={d.kind} data-severity={d.severity} className={SEVERITY[d.severity].text}>
                      {d.actor}#{d.exec} {d.moveId}: {d.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {rows.length === 0 ? (
              <div className="p-4 text-center text-forge-300" data-testid="enginecheck-no-failures">
                {s.checks === 0 ? '비교할 실행이 없습니다.' : '모든 규칙 검사가 통과했습니다. "Show passing"으로 전체 검사를 볼 수 있습니다.'}
              </div>
            ) : (
              <table className="w-full border-collapse" data-testid="enginecheck-table">
                <thead>
                  <tr className="text-left text-forge-300">
                    <th className="px-2 py-1 font-semibold">Exec</th>
                    <th className="px-2 py-1 font-semibold">Move</th>
                    <th className="px-2 py-1 font-semibold">Metric</th>
                    <th className="px-2 py-1 font-semibold">Subject</th>
                    <th className="px-2 py-1 text-right font-semibold" title="스튜디오 예측">Studio</th>
                    <th className="px-2 py-1 text-right font-semibold" title="엔진 기록">Engine</th>
                    <th className="px-2 py-1 text-right font-semibold">Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ x, c }, i) => (
                    <tr
                      key={i}
                      className={`border-t border-forge-800 ${c.ok ? 'text-forge-200' : 'text-red-300'}`}
                      data-testid="enginecheck-row"
                      data-ok={c.ok ? 'true' : 'false'}
                      data-metric={c.metric}
                      data-exec={x.exec}
                      title={c.note ?? (c.line ? `trace line ${c.line}` : undefined)}
                    >
                      <td className="num px-2 py-0.5">
                        {x.actor}#{x.exec}
                      </td>
                      <td className="px-2 py-0.5">{x.moveId}</td>
                      <td className="px-2 py-0.5">{c.metric}</td>
                      <td className="px-2 py-0.5">{c.subject}</td>
                      <td className="num px-2 py-0.5 text-right">{show(c.expected)}</td>
                      <td className="num px-2 py-0.5 text-right">{show(c.actual)}</td>
                      <td className="num px-2 py-0.5 text-right">{c.delta !== null ? signed(c.delta) : (c.note ?? '')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>
    </section>
  );
}
