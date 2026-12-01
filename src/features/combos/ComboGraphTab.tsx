import { useCallback, useEffect, useMemo, useState } from 'react';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './comboGraph.css';
import { LayoutGrid, Maximize2, Network, Plus } from 'lucide-react';
import { COMBO_INPUTS, COMBO_INPUT_META } from '../../lib/constants';
import { useActiveRoute, useActiveWeapon, useCombatStore } from '../../store/useCombatStore';
import type { ComboInput } from '../../types/combat';
import { ComboGraphCanvas } from './ComboGraphCanvas';
import { EdgeEditor } from './EdgeEditor';
import { RoutePanel } from './RoutePanel';
import { findLinkById } from './flowModel';
import { legibleOnDark } from '../inspector/ui';
import { computeAutoLayout } from './graphLogic';

const st = () => useCombatStore.getState();
const EMPTY: string[] = [];

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

/** "Combo Graph" tab: node graph of the active weapon's combo links + route editor. */
export function ComboGraphTab() {
  return (
    <ReactFlowProvider>
      <ComboGraphTabInner />
    </ReactFlowProvider>
  );
}

function ComboGraphTabInner() {
  const weapon = useActiveWeapon();
  const weapons = useCombatStore((s) => s.project.weapons);
  const activeTab = useCombatStore((s) => s.activeTab);
  const route = useActiveRoute();
  const [linkInput, setLinkInput] = useState<ComboInput>('light');
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const { fitView } = useReactFlow();

  const selected = useMemo(() => findLinkById(weapon, selectedEdgeId), [weapon, selectedEdgeId]);
  const routeMoveIds = route?.moveIds ?? EMPTY;
  const onSelectEdge = useCallback((id: string | null) => setSelectedEdgeId(id), []);

  const fit = useCallback(() => {
    requestAnimationFrame(() => void fitView({ padding: 0.2, maxZoom: 1.1, duration: 250 }));
  }, [fitView]);

  // Re-fit once the freshly mounted graph has measured its nodes (the initial `fitView` prop can
  // run before node sizes are known and clip the rightmost column after a weapon switch).
  const weaponId = weapon?.id;
  useEffect(() => {
    if (!weaponId) return;
    const t = setTimeout(() => void fitView({ padding: 0.2, maxZoom: 1.1 }), 80);
    return () => clearTimeout(t);
  }, [weaponId, fitView]);

  // Delete / Backspace removes the selected link (only while this tab is active and not typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || st().activeTab !== 'combo' || isTypingTarget(e.target)) return;
      if (e.key === 'Escape') {
        setSelectedEdgeId(null);
        return;
      }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (!selected) return;
      e.preventDefault();
      st().removeComboLink(selected.move.id, selected.link.id);
      setSelectedEdgeId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  const autoLayout = () => {
    if (!weapon) return;
    const pos = computeAutoLayout(weapon);
    st().mutate('Auto layout combo graph', (d) => {
      const w = d.weapons.find((x) => x.id === weapon.id);
      if (!w) return;
      for (const m of w.moves) {
        const p = pos[m.id];
        if (p) m.graphPosition = { x: p.x, y: p.y };
      }
    });
    fit();
  };

  const linkCount = weapon?.moves.reduce((n, m) => n + m.nextCombos.length, 0) ?? 0;

  return (
    <section className="panel h-full" data-testid="combo-graph" data-active={activeTab === 'combo'}>
      <div className="panel-header gap-2 normal-case">
        <Network className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="tracking-wider uppercase">Combo Graph</span>
        <select
          className="input ml-2 h-6 w-44 text-[11px] font-medium tracking-normal"
          aria-label="Weapon"
          data-testid="combo-weapon-select"
          value={weapon?.id ?? ''}
          onChange={(e) => {
            st().selectWeapon(e.target.value);
            setSelectedEdgeId(null);
          }}
        >
          {weapons.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name} ({w.moves.length})
            </option>
          ))}
        </select>
        <span className="ml-2 text-[11px] font-medium tracking-normal text-forge-300">New link input</span>
        <div
          className="flex gap-0.5"
          role="radiogroup"
          aria-label="Link input for new connections"
          data-testid="combo-link-input"
          onKeyDown={(e) => {
            // radio group: arrows move the choice (and focus), Home / End jump to the ends
            const i = COMBO_INPUTS.indexOf(linkInput);
            const n = COMBO_INPUTS.length;
            const next =
              e.key === 'ArrowRight' || e.key === 'ArrowDown'
                ? (i + 1) % n
                : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                  ? (i - 1 + n) % n
                  : e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? n - 1
                      : null;
            if (next === null) return;
            e.preventDefault();
            setLinkInput(COMBO_INPUTS[next]);
            e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=radio]')[next]?.focus();
          }}
        >
          {COMBO_INPUTS.map((i) => {
            const on = i === linkInput;
            const c = COMBO_INPUT_META[i].color;
            return (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                data-testid={`link-input-${i}`}
                className="btn h-6 px-1.5 text-[11px] tracking-normal normal-case"
                style={on ? { borderColor: c, color: '#0b0f16', background: c } : { color: legibleOnDark(c) }}
                title={`새 연결을 ${COMBO_INPUT_META[i].label} 입력으로 생성`}
                onClick={() => setLinkInput(i)}
              >
                {COMBO_INPUT_META[i].label}
              </button>
            );
          })}
        </div>
        <span className="ml-auto hidden text-[11px] font-normal tracking-normal text-forge-400 xl:inline">
          핸들 드래그: 연결 · 더블클릭: Studio 편집 · Del: 링크 삭제
        </span>
        <span className="num text-[11px] font-medium tracking-normal text-forge-300">
          {weapon?.moves.length ?? 0} moves · {linkCount} links
        </span>
        <button className="btn h-6 px-2 tracking-normal normal-case" data-testid="btn-auto-layout" disabled={!weapon} onClick={autoLayout} title="루트 모션부터 BFS 계층 배치 (Undo 가능)">
          <LayoutGrid className="h-3 w-3" /> Auto layout
        </button>
        <button className="btn h-6 px-2 tracking-normal normal-case" data-testid="btn-fit-view" onClick={fit} title="전체 보기">
          <Maximize2 className="h-3 w-3" /> Fit
        </button>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_360px]">
        <div className="relative min-h-0 min-w-0 border-r border-forge-700">
          {weapon && weapon.moves.length > 0 ? (
            <ComboGraphCanvas
              key={weapon.id}
              weapon={weapon}
              routeMoveIds={routeMoveIds}
              linkInput={linkInput}
              selectedEdgeId={selected ? selectedEdgeId : null}
              onSelectEdge={onSelectEdge}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <div className="text-sm font-semibold text-slate-300">이 무기에는 모션이 없습니다</div>
              <button className="btn btn-primary" disabled={!weapon} onClick={() => weapon && st().addMove(weapon.id)}>
                <Plus className="h-3.5 w-3.5" /> Add move
              </button>
            </div>
          )}
        </div>
        <aside className="min-h-0 space-y-3 overflow-auto bg-forge-900 p-3">
          {weapon && selected && (
            <EdgeEditor weapon={weapon} source={selected.move} link={selected.link} onClose={() => setSelectedEdgeId(null)} />
          )}
          {weapon && <RoutePanel weapon={weapon} />}
        </aside>
      </div>
    </section>
  );
}
