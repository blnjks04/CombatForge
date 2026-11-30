import { AlertCircle, AlertTriangle, CheckCircle2, Info, ShieldCheck } from 'lucide-react';
import { useMemo } from 'react';
import type { CombatProject } from '../../types/combat';
import { useCombatStore } from '../../store/useCombatStore';
import { countBySeverity, issueCodeLabel, type IssueSeverity, type ValidationIssue } from './validator';
import { useExportUiStore } from './exportUiStore';
import { navigateToIssue } from './navigateToIssue';

const SEVERITY_META: Record<IssueSeverity, { label: string; icon: typeof AlertCircle; text: string; chip: string; dot: string }> = {
  error: { label: '오류', icon: AlertCircle, text: 'text-red-400', chip: 'border-red-800/80 bg-red-950/50 text-red-300', dot: 'bg-red-500' },
  warning: { label: '경고', icon: AlertTriangle, text: 'text-amber-400', chip: 'border-amber-800/80 bg-amber-950/40 text-amber-300', dot: 'bg-amber-400' },
  info: { label: '정보', icon: Info, text: 'text-sky-400', chip: 'border-sky-800/80 bg-sky-950/40 text-sky-300', dot: 'bg-sky-400' },
};
const SEVERITIES: IssueSeverity[] = ['error', 'warning', 'info'];

function locationLabel(project: CombatProject, issue: ValidationIssue): string {
  const weapon = project.weapons.find((w) => w.id === issue.weaponId);
  const move = weapon?.moves.find((m) => m.id === issue.moveId);
  if (issue.targetKind === 'enemy') {
    const enemy = project.enemies.find((e) => e.id === issue.enemyId);
    const pattern = enemy?.patterns?.find((p) => p.id === issue.targetId);
    return [enemy ? `적: ${enemy.name}` : undefined, pattern ? `패턴: ${pattern.name}` : undefined].filter(Boolean).join(' › ');
  }
  const route = issue.targetKind === 'route' ? weapon?.comboRoutes.find((r) => r.id === issue.targetId) : undefined;
  return [weapon?.name, move?.name, route ? `루트: ${route.name}` : undefined].filter(Boolean).join(' › ');
}

export function ValidatorPanel({ issues }: { issues: ValidationIssue[] }) {
  const project = useCombatStore((s) => s.project);
  const filter = useExportUiStore((s) => s.severityFilter);
  const toggleSeverity = useExportUiStore((s) => s.toggleSeverity);
  const counts = useMemo(() => countBySeverity(issues), [issues]);
  const visible = useMemo(() => issues.filter((i) => filter[i.severity]), [issues, filter]);
  const moveCount = project.weapons.reduce((s, w) => s + w.moves.length, 0);

  return (
    <section className="panel h-full" data-testid="validator-panel">
      <div className="panel-header">
        <ShieldCheck className="h-3.5 w-3.5" /> Validator
        <span className="ml-auto font-normal tracking-normal normal-case text-forge-300">
          무기 {project.weapons.length} · 동작 {moveCount}
        </span>
      </div>

      <div
        className="flex shrink-0 items-center gap-1.5 border-b border-forge-700 px-3 py-2"
        data-testid="validator-summary"
        data-errors={counts.error}
        data-warnings={counts.warning}
        data-infos={counts.info}
      >
        {SEVERITIES.map((sev) => {
          const meta = SEVERITY_META[sev];
          const Icon = meta.icon;
          const on = filter[sev];
          return (
            <button
              key={sev}
              className={`inline-flex h-7 items-center gap-1.5 rounded border px-2 text-xs font-semibold transition-opacity ${meta.chip} ${
                on ? '' : 'opacity-40'
              }`}
              aria-pressed={on}
              title={`${meta.label} ${on ? '숨기기' : '표시'}`}
              onClick={() => toggleSeverity(sev)}
              data-testid={`validator-filter-${sev}`}
            >
              <Icon className="h-3.5 w-3.5" />
              {meta.label}
              <span className="num">{counts[sev]}</span>
            </button>
          );
        })}
      </div>

      <div className="panel-body">
        {issues.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center" data-testid="validator-success">
            <CheckCircle2 className="h-10 w-10 text-emerald-400" />
            <div className="text-sm font-semibold text-emerald-300">문제가 없습니다</div>
            <div className="text-xs text-forge-300">
              동작 {moveCount}개의 프레임 범위, 히트박스, 콤보 링크, 루트, 스태미나, 루트 모션, 피드백 큐, UE 몽타주 경로와 적 패턴을 모두 검사했습니다.
            </div>
          </div>
        ) : visible.length === 0 ? (
          <div className="p-6 text-center text-xs text-forge-300">필터에 해당하는 항목이 없습니다.</div>
        ) : (
          <ul className="divide-y divide-forge-800">
            {visible.map((issue) => {
              const meta = SEVERITY_META[issue.severity];
              const Icon = meta.icon;
              return (
                <li key={issue.id}>
                  <button
                    className="group flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-forge-800"
                    onClick={() => navigateToIssue(issue)}
                    title={
                      issue.targetKind === 'route'
                        ? 'Combo Graph에서 루트 열기'
                        : issue.targetKind === 'enemy'
                          ? 'Duel Arena에서 적 패턴 열기'
                          : 'Studio에서 해당 동작 열기'
                    }
                    data-testid="validator-issue"
                    data-severity={issue.severity}
                    data-code={issue.code}
                    data-move-id={issue.moveId ?? ''}
                  >
                    <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${meta.text}`} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="badge font-mono normal-case">{issue.code}</span>
                        <span className="truncate text-[10px] text-forge-300">{issueCodeLabel(issue.code)}</span>
                      </span>
                      <span className="mt-1 block text-xs leading-snug text-slate-200">{issue.message}</span>
                      <span className="mt-0.5 block truncate text-[10px] text-forge-400 group-hover:text-ember-300">
                        {locationLabel(project, issue)} →
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
