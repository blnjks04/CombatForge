import { FlaskConical, FolderOpen, History, Keyboard, Redo2, Save, Swords, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { TABS, type TabId } from '../../lib/constants';
import { notify } from '../../lib/notify';
import { PROJECT_PRESETS } from '../../data/presets/defaultPresets';
import { selectCanRedo, selectCanUndo, useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { useHelpStore } from '../ui/useHelpHotkey';
import { mainPanelDomId, mainTabDomId } from './tabIds';

function formatAgo(ts: number | null, now: number): string {
  if (!ts) return '저장 안 됨';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 5) return '방금 자동 저장됨';
  if (s < 60) return `${s}초 전 자동 저장`;
  return `${Math.round(s / 60)}분 전 자동 저장`;
}

export function Toolbar() {
  const activeTab = useCombatStore((s) => s.activeTab);
  const setActiveTab = useCombatStore((s) => s.setActiveTab);
  const canUndo = useCombatStore(selectCanUndo);
  const canRedo = useCombatStore(selectCanRedo);
  const undo = useCombatStore((s) => s.undo);
  const redo = useCombatStore((s) => s.redo);
  const undoLabel = useCombatStore((s) => s.past[s.past.length - 1]?.label);
  const redoLabel = useCombatStore((s) => s.future[0]?.label);
  const projectName = useCombatStore((s) => s.project.name);
  const renameProject = useCombatStore((s) => s.renameProject);
  const saveProjectToFile = useCombatStore((s) => s.saveProjectToFile);
  const openProjectFile = useCombatStore((s) => s.openProjectFile);
  const loadPreset = useCombatStore((s) => s.loadPreset);
  const lastSavedAt = useCombatStore((s) => s.lastSavedAt);
  const helpOpen = useHelpStore((s) => s.open);
  const toggleHelp = useHelpStore((s) => s.toggle);
  const labOpen = useLabStore((s) => s.labOpen);
  const toggleLab = useLabStore((s) => s.toggleLab);
  const [presetId, setPresetId] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  // Tabs: roving tabindex, ←/→/Home/End move focus, Enter/Space activate (manual activation:
  // switching mounts heavy panels such as the 3D viewports, so arrows alone do not switch).
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const [focusTab, setFocusTab] = useState<TabId | null>(null);
  const rovingTab = focusTab ?? activeTab;
  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, id: TabId) => {
    const i = TABS.findIndex((t) => t.id === id);
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') {
      // preventDefault also keeps the Studio Space (play) hotkey from firing.
      e.preventDefault();
      setActiveTab(id);
      setFocusTab(null);
      return;
    }
    if (next === null) return;
    e.preventDefault(); // Home / End would otherwise jump the timeline playhead
    const target = TABS[next].id;
    setFocusTab(target);
    tabRefs.current[target]?.focus();
  };

  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-forge-700 bg-forge-900 px-2 xl:gap-2 xl:px-3 2xl:gap-3" data-testid="toolbar">
      <div className="flex shrink-0 items-center gap-2 xl:pr-1">
        <div className="flex h-7 w-7 items-center justify-center rounded bg-ember-600/20 text-ember-400" aria-hidden="true">
          <Swords className="h-4 w-4" />
        </div>
        {/* Below 1280px only the logo shows; the name stays in the heading outline. */}
        <div className="sr-only leading-tight xl:not-sr-only">
          <h1 className="text-[13px] font-bold tracking-wide text-slate-100">
            CombatForge <span className="text-ember-400">3D</span>
          </h1>
          <div className="hidden text-[11px] text-forge-300 2xl:block">Frame · Hitbox · Balance Studio</div>
        </div>
      </div>

      <input
        className="input w-28 shrink-0 xl:w-32 2xl:w-44"
        value={projectName}
        onChange={(e) => renameProject(e.target.value)}
        aria-label="Project name"
        data-testid="project-name"
        title="프로젝트 이름"
      />

      <div className="flex items-center gap-1">
        <button className="btn" onClick={saveProjectToFile} title="프로젝트 JSON 저장 (Ctrl+S)" aria-label="저장" data-testid="btn-save">
          <Save className="h-3.5 w-3.5" /> <span className="hidden 2xl:inline">저장</span>
        </button>
        <button className="btn" onClick={() => void openProjectFile()} title="프로젝트 JSON 불러오기 (Ctrl+O)" aria-label="불러오기" data-testid="btn-load">
          <FolderOpen className="h-3.5 w-3.5" /> <span className="hidden 2xl:inline">불러오기</span>
        </button>
      </div>

      <div className="flex items-center gap-1">
        <button
          className="btn btn-icon"
          onClick={undo}
          disabled={!canUndo}
          title={canUndo ? `실행 취소: ${undoLabel} (Ctrl+Z)` : '실행 취소 (Ctrl+Z)'}
          aria-label="Undo"
          data-testid="btn-undo"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          className="btn btn-icon"
          onClick={redo}
          disabled={!canRedo}
          title={canRedo ? `다시 실행: ${redoLabel} (Ctrl+Y)` : '다시 실행 (Ctrl+Y)'}
          aria-label="Redo"
          data-testid="btn-redo"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <select
        className="input w-32 shrink-0 xl:w-40 2xl:w-52"
        value={presetId}
        data-testid="preset-select"
        aria-label="Load preset"
        title="샘플 프리셋 불러오기 (Ctrl+Z로 되돌리기 가능)"
        onChange={(e) => {
          const id = e.target.value;
          if (!id) return;
          const p = PROJECT_PRESETS.find((x) => x.id === id);
          if (loadPreset(id)) notify('success', `프리셋 로드: ${p?.name ?? id}`, 'Ctrl+Z로 이전 프로젝트로 되돌릴 수 있습니다.');
          else notify('error', '프리셋 로드 실패', `알 수 없는 프리셋: ${id}`);
          setPresetId('');
        }}
      >
        <option value="">프리셋 불러오기…</option>
        {PROJECT_PRESETS.map((p) => (
          <option key={p.id} value={p.id} title={p.description}>
            {p.name}
          </option>
        ))}
      </select>

      <nav className="ml-auto shrink-0" aria-label="Main">
        <div
          className="flex items-center gap-0.5 rounded-md border border-forge-700 bg-forge-950 p-0.5"
          role="tablist"
          aria-label="Main tabs"
          onBlur={(e) => {
            // leaving the tab list: the roving tab stop goes back to the selected tab
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusTab(null);
          }}
        >
          {TABS.map((t) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                type="button"
                role="tab"
                id={mainTabDomId(t.id)}
                aria-selected={selected}
                aria-controls={selected ? mainPanelDomId(t.id) : undefined}
                tabIndex={rovingTab === t.id ? 0 : -1}
                data-testid={`tab-${t.id}`}
                onClick={() => {
                  setActiveTab(t.id);
                  setFocusTab(null);
                }}
                onKeyDown={(e) => onTabKeyDown(e, t.id)}
                className={`h-7 rounded px-2 text-xs font-semibold whitespace-nowrap transition-colors xl:px-2.5 2xl:px-3 ${
                  selected ? 'seg-active' : 'text-slate-300 hover:bg-forge-800 hover:text-slate-100'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </nav>

      <div
        className="flex w-6 shrink-0 items-center justify-center text-forge-300 xl:block xl:w-24 xl:truncate xl:text-right xl:text-[11px] 2xl:w-28"
        data-testid="autosave-status"
        title={`${formatAgo(lastSavedAt, now)} · 프로젝트는 브라우저(localStorage)에 자동 저장됩니다`}
      >
        <History className="h-3.5 w-3.5 xl:hidden" aria-hidden="true" />
        <span className="sr-only xl:not-sr-only">{formatAgo(lastSavedAt, now)}</span>
      </div>

      <button
        type="button"
        className={`btn btn-icon ${labOpen ? 'btn-active' : ''}`}
        onClick={toggleLab}
        title="Feel Lab: 테스트 조건 · A/B 비교 · 일괄 편집"
        aria-label="Feel Lab"
        aria-expanded={labOpen}
        data-testid="btn-lab"
      >
        <FlaskConical className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        className={`btn btn-icon ${helpOpen ? 'btn-active' : ''}`}
        onClick={toggleHelp}
        title="단축키 도움말 (?)"
        aria-label="Keyboard shortcuts"
        aria-haspopup="dialog"
        aria-expanded={helpOpen}
        data-testid="btn-help"
      >
        <Keyboard className="h-3.5 w-3.5" />
      </button>
    </header>
  );
}
