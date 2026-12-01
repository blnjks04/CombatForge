import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { FlaskConical, Maximize2, Minimize2, X } from 'lucide-react';
import { ErrorBoundary } from '../../components/ui/ErrorBoundary';
import { LAB_SECTIONS, type LabSection, useLabStore } from '../../store/useLabStore';
import { ABSection } from './ABSection';
import { BaselineSection } from './BaselineSection';
import { BatchSection } from './BatchSection';
import { ChecklistSection, useChecklist } from './ChecklistSection';
import { ConditionsSection, DisplaySection, DuelSection, DummySection } from './ConditionsSections';
import { FeelOptionsSection } from './FeelOptionsSection';
import { GateSection } from './GateSection';
import { severityClass } from './labUi';
import { useLabUi } from './useLabUi';

/*
 * Feel Lab drawer. Opened from the toolbar (`btn-lab`); App.tsx mounts it (inside an ErrorBoundary)
 * in a fixed host under the toolbar on the right. Sections are tabs bound to `useLabStore.labSection`.
 * Esc closes it (Esc inside a text field only leaves the field). The drawer never stops key events,
 * so the app hotkeys keep working whenever focus is not in a field. Closed = nothing mounted.
 */
export function LabDrawer() {
  const open = useLabStore((s) => s.labOpen);
  if (!open) return null;
  return <LabDrawerPanel />;
}

const SECTION_LABEL: Record<LabSection, string> = {
  conditions: 'Conditions',
  dummy: 'Dummy',
  duel: 'Duel',
  display: 'Display',
  feel: 'Feel',
  ab: 'A/B',
  batch: 'Batch',
  checklist: 'Checklist',
  baseline: 'Baseline',
};

const SECTION_TITLE: Record<LabSection, string> = {
  conditions: '테스트 조건: fps, 프레임 드랍, 입력 지연, 스윕, 히트스톱 재생, 반응 시간',
  dummy: 'Studio 더미 배치와 행동',
  duel: 'Duel Arena 훈련 옵션',
  display: '표시 토글: 허트박스, 속도 그래프, A/B 고스트',
  feel: '피드백 배율 (편의·접근성 옵션)',
  ab: '현재 무브 A/B 스냅샷 비교 · 교체',
  batch: '여러 무브 일괄 편집',
  checklist: '현재 무브의 손맛 체크리스트',
  baseline: '기준선 평가와 무기 게이트 판정 (pipeline_gate와 같은 숫자)',
};

function isTypingTarget(t: EventTarget | null): t is HTMLElement {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true;
  return t instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'range'].includes(t.type);
}

function LabDrawerPanel() {
  const setLabOpen = useLabStore((s) => s.setLabOpen);
  const section = useLabStore((s) => s.labSection);
  const wide = useLabUi((s) => s.wide);
  const findings = useChecklist();

  useEffect(() => {
    // Bubble phase, registered after the app hotkeys: other Esc handlers (drag cancel, gizmo revert,
    // deselect) keep working; a handler that consumed the key (preventDefault) keeps the drawer open.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.repeat) return;
      if (isTypingTarget(e.target) && e.target.closest('[data-testid="lab-drawer"]')) {
        e.target.blur();
        return;
      }
      setLabOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setLabOpen]);

  const worst = findings[0]?.severity;

  // Section tabs: roving tabindex, ←/→ (also ↑/↓ when wrapped) / Home / End move focus and select
  // (automatic activation: sections are light, unlike the main tabs).
  const tabRefs = useRef<Partial<Record<LabSection, HTMLButtonElement | null>>>({});
  const onTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, id: LabSection) => {
    const i = LAB_SECTIONS.indexOf(id);
    const n = LAB_SECTIONS.length;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % n;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + n) % n;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    if (next === null) return;
    e.preventDefault(); // keeps the Studio frame-step / Home / End hotkeys from firing
    const target = LAB_SECTIONS[next];
    useLabStore.getState().setLabSection(target);
    tabRefs.current[target]?.focus();
  };

  return (
    <aside
      className={`panel h-full max-w-[100vw] rounded-none border-y-0 border-r-0 shadow-2xl shadow-black/60 ${wide ? 'w-[720px]' : 'w-[400px]'}`}
      data-testid="lab-drawer"
      data-wide={wide}
      aria-label="Feel Lab"
    >
      <div className="panel-header h-10 text-slate-300">
        <FlaskConical className="h-4 w-4 text-ember-400" aria-hidden="true" />
        <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">Feel Lab</h2>
        <span className="truncate text-[11px] font-normal tracking-normal text-forge-300 normal-case">테스트 조건 · A/B · 일괄 편집</span>
        <button
          type="button"
          className="btn btn-ghost btn-icon ml-auto"
          onClick={() => useLabUi.getState().setWide(!wide)}
          title={wide ? '좁게 (400px)' : '넓게 (표 보기 편하게, 720px)'}
          aria-label={wide ? 'Narrow drawer' : 'Widen drawer'}
          aria-pressed={wide}
          data-testid="lab-btn-wide"
        >
          {wide ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          onClick={() => setLabOpen(false)}
          title="닫기 (Esc)"
          aria-label="Close Feel Lab"
          data-testid="btn-close-lab"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-forge-700 px-2 py-1.5" role="tablist" aria-label="Feel Lab sections">
        {LAB_SECTIONS.map((s) => (
          <button
            key={s}
            ref={(el) => {
              tabRefs.current[s] = el;
            }}
            type="button"
            role="tab"
            id={`lab-tab-${s}`}
            aria-selected={section === s}
            aria-controls={section === s ? 'lab-tabpanel' : undefined}
            tabIndex={section === s ? 0 : -1}
            title={SECTION_TITLE[s]}
            data-testid={`lab-tab-${s}`}
            className={`btn h-6 gap-1 px-2 text-[11px] ${section === s ? 'btn-active' : 'btn-ghost'}`}
            onClick={() => useLabStore.getState().setLabSection(s)}
            onKeyDown={(e) => onTabKeyDown(e, s)}
          >
            {SECTION_LABEL[s]}
            {s === 'checklist' && (
              <span
                className={`rounded border px-1 text-[11px] leading-4 font-semibold ${worst ? severityClass(worst) : 'border-emerald-600/50 text-emerald-300'}`}
                data-testid="lab-checklist-count"
                data-count={findings.length}
              >
                {findings.length}
              </span>
            )}
          </button>
        ))}
      </div>
      <div
        className="panel-body min-h-0 flex-1 overflow-auto p-3"
        data-testid="lab-drawer-body"
        role="tabpanel"
        id="lab-tabpanel"
        aria-labelledby={`lab-tab-${section}`}
        tabIndex={0}
      >
        <ErrorBoundary key={section} name={`Feel Lab · ${SECTION_LABEL[section]}`} id={`lab-${section}`}>
          {renderSection(section)}
        </ErrorBoundary>
      </div>
    </aside>
  );
}

function renderSection(section: LabSection): ReactNode {
  switch (section) {
    case 'conditions':
      return <ConditionsSection />;
    case 'dummy':
      return <DummySection />;
    case 'duel':
      return <DuelSection />;
    case 'display':
      return <DisplaySection />;
    case 'feel':
      return <FeelOptionsSection />;
    case 'ab':
      return <ABSection />;
    case 'batch':
      return <BatchSection />;
    case 'checklist':
      return <ChecklistSection />;
    case 'baseline':
      return (
        <div className="space-y-3">
          <BaselineSection />
          <section className="space-y-2 border-t border-forge-700 pt-2" aria-label="Gate">
            <h3 className="text-[11px] font-semibold tracking-wider text-slate-300 uppercase">Gate</h3>
            <GateSection />
          </section>
        </div>
      );
  }
}
