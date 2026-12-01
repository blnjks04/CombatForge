import { AlertCircle, AlertTriangle, CheckCircle2, Info, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { CombatProject } from '../../types/combat';
import { useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import {
  ISSUE_CATEGORIES,
  ISSUE_CATEGORY_META,
  countBySeverity,
  issueCategory,
  issueCodeLabel,
  type IssueCategory,
  type IssueSeverity,
  type ValidationIssue,
} from './validator';
import { useExportUiStore } from './exportUiStore';
import { navigateToIssue } from './navigateToIssue';

const SEVERITY_META: Record<IssueSeverity, { label: string; icon: typeof AlertCircle; text: string; chip: string; dot: string }> = {
  error: { label: '오류', icon: AlertCircle, text: 'text-red-400', chip: 'border-red-800/80 bg-red-950/50 text-red-300', dot: 'bg-red-500' },
  warning: { label: '경고', icon: AlertTriangle, text: 'text-amber-400', chip: 'border-amber-800/80 bg-amber-950/40 text-amber-300', dot: 'bg-amber-400' },
  info: { label: '정보', icon: Info, text: 'text-sky-400', chip: 'border-sky-800/80 bg-sky-950/40 text-sky-300', dot: 'bg-sky-400' },
};
const SEVERITIES: IssueSeverity[] = ['error', 'warning', 'info'];

function locationLabel(project: CombatProject, issue: ValidationIssue): string {
  if (issue.targetKind === 'player') return '플레이어 › 가드';
  if (issue.targetKind === 'feel') return '프로젝트 › Feel options (Lab)';
  if (issue.targetKind === 'hurtbox') {
    const enemy = issue.enemyId ? project.enemies.find((e) => e.id === issue.enemyId) : undefined;
    const list = enemy ? enemy.hurtboxes : project.playerHurtboxes;
    const hb = list?.find((h) => h.id === issue.targetId);
    return [enemy ? `적: ${enemy.name}` : '플레이어', hb ? `허트박스: ${hb.name}` : undefined].filter(Boolean).join(' › ');
  }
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

/** navigateToIssue + the v3 targets (anim speed / hurtbox window / hurtbox selection, guard → Duel, feel options → Lab). */
export function goToIssue(issue: ValidationIssue): void {
  const st = () => useCombatStore.getState();
  switch (issue.targetKind) {
    case 'player':
      // player.guard is edited in the Duel Arena
      st().setActiveTab('duel');
      return;
    case 'feel': {
      const lab = useLabStore.getState();
      lab.setLabSection('feel');
      lab.setLabOpen(true);
      return;
    }
    case 'hurtbox':
      // enemy hurtboxes: the Studio dummy stands in for the active enemy (inspector edits them)
      if (issue.enemyId) st().selectEnemy(issue.enemyId);
      if (issue.targetId) st().selectHurtbox(issue.targetId);
      st().setActiveTab('studio');
      return;
    default:
      break;
  }
  navigateToIssue(issue);
  if (issue.targetKind === 'animSpeed' && issue.targetId) st().selectAnimSpeed(issue.targetId);
  if (issue.targetKind === 'hurtboxWindow' && issue.targetId) st().selectHurtboxWindow(issue.targetId);
}

function navTitle(issue: ValidationIssue): string {
  switch (issue.targetKind) {
    case 'route':
      return 'Combo Graph에서 루트 열기';
    case 'enemy':
    case 'player':
      return 'Duel Arena에서 열기';
    case 'feel':
      return 'Lab에서 Feel options 열기';
    default:
      return 'Studio에서 해당 동작 열기';
  }
}

export function ValidatorPanel({ issues }: { issues: ValidationIssue[] }) {
  const project = useCombatStore((s) => s.project);
  const filter = useExportUiStore((s) => s.severityFilter);
  const toggleSeverity = useExportUiStore((s) => s.toggleSeverity);
  const [category, setCategory] = useState<IssueCategory | 'all'>('all');
  const counts = useMemo(() => countBySeverity(issues), [issues]);
  const categoryCounts = useMemo(() => {
    const out: Record<IssueCategory, number> = { frames: 0, combo: 0, feel: 0, data: 0, enemy: 0 };
    for (const i of issues) if (filter[i.severity]) out[issueCategory(i.code)]++;
    return out;
  }, [issues, filter]);
  const visible = useMemo(
    () => issues.filter((i) => filter[i.severity] && (category === 'all' || issueCategory(i.code) === category)),
    [issues, filter, category],
  );
  const moveCount = project.weapons.reduce((s, w) => s + w.moves.length, 0);

  return (
    <section className="panel h-full" data-testid="validator-panel" aria-labelledby="validator-title">
      <div className="panel-header">
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
        <h3 id="validator-title">Validator</h3>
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
              className={`inline-flex h-7 items-center gap-1.5 rounded border px-2 text-xs font-semibold transition-colors ${
                on ? meta.chip : 'border-dashed border-forge-600 text-slate-400'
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

      {issues.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-forge-700 px-3 py-1.5" role="group" aria-label="분류 필터" data-testid="validator-categories">
          {(['all', ...ISSUE_CATEGORIES] as const).map((cat) => {
            const on = category === cat;
            const n = cat === 'all' ? visibleCountAll(categoryCounts) : categoryCounts[cat];
            if (cat !== 'all' && n === 0 && !on) return null;
            return (
              <button
                key={cat}
                type="button"
                className={`inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] transition-colors ${
                  on ? 'border-ember-600/70 bg-ember-500/15 text-ember-200' : 'border-forge-600 text-slate-400 hover:text-slate-200'
                }`}
                aria-pressed={on}
                title={cat === 'all' ? '모든 분류' : ISSUE_CATEGORY_META[cat].description}
                onClick={() => setCategory(cat)}
                data-testid={`validator-category-${cat}`}
                data-count={n}
              >
                {cat === 'all' ? '전체' : ISSUE_CATEGORY_META[cat].label}
                <span className="num text-[11px] opacity-80">{n}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="panel-body">
        {issues.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center" data-testid="validator-success">
            <CheckCircle2 className="h-10 w-10 text-emerald-400" />
            <div className="text-sm font-semibold text-emerald-300">문제가 없습니다</div>
            <div className="text-xs text-forge-300">
              동작 {moveCount}개의 프레임 범위, 히트박스, 콤보 링크, 루트, 스태미나, 루트 모션, 피드백 큐, UE 몽타주 경로, 적 패턴과 히트 필 데이터(히트스톱,
              리액션, 캔슬 조건, 차지, 추적, 허트박스, 가드)를 모두 검사했습니다.
            </div>
          </div>
        ) : visible.length === 0 ? (
          <div className="p-6 text-center text-xs text-forge-300">필터에 해당하는 항목이 없습니다.</div>
        ) : (
          <ul className="divide-y divide-forge-800">
            {visible.map((issue) => {
              const meta = SEVERITY_META[issue.severity];
              const Icon = meta.icon;
              const cat = issueCategory(issue.code);
              return (
                <li key={issue.id}>
                  <button
                    className="group flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-forge-800"
                    onClick={() => goToIssue(issue)}
                    title={navTitle(issue)}
                    data-testid="validator-issue"
                    data-severity={issue.severity}
                    data-code={issue.code}
                    data-category={cat}
                    data-move-id={issue.moveId ?? ''}
                  >
                    <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${meta.text}`} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="badge font-mono normal-case">{issue.code}</span>
                        <span className="truncate text-[11px] text-forge-300">{issueCodeLabel(issue.code)}</span>
                        <span className="ml-auto shrink-0 text-[11px] text-forge-400">{ISSUE_CATEGORY_META[cat].label}</span>
                      </span>
                      <span className="mt-1 block text-xs leading-snug text-slate-200">{issue.message}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-forge-400 group-hover:text-ember-300">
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

function visibleCountAll(c: Record<IssueCategory, number>): number {
  return c.frames + c.combo + c.feel + c.data + c.enemy;
}
