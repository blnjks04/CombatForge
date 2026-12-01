import { useRef } from 'react';
import { Toolbar } from './components/layout/Toolbar';
import { StudioLayout } from './components/layout/StudioLayout';
import { mainPanelDomId, mainTabDomId } from './components/layout/tabIds';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ShortcutHelp } from './components/ui/ShortcutHelp';
import { Toaster } from './components/ui/Toaster';
import { useDrawerFocus } from './components/ui/useDrawerFocus';
import { useHelpHotkey } from './components/ui/useHelpHotkey';
import { BalanceSimTab } from './features/simulator';
import { ComboGraphTab } from './features/combos';
import { DuelArenaTab } from './features/duel';
import { ExportTab } from './features/exporters';
import { LabDrawer } from './features/lab';
import { useTimelineHotkeys } from './features/timeline';
import { TABS } from './lib/constants';
import { useCombatStore } from './store/useCombatStore';
import { useLabStore } from './store/useLabStore';

export default function App() {
  const activeTab = useCombatStore((s) => s.activeTab);
  const labOpen = useLabStore((s) => s.labOpen);
  const labHostRef = useRef<HTMLDivElement>(null);
  useTimelineHotkeys();
  useHelpHotkey();
  useDrawerFocus(labOpen, labHostRef, '[data-testid="btn-lab"]');
  const tabLabel = TABS.find((t) => t.id === activeTab)?.label ?? activeTab;

  return (
    <div className="flex h-full min-w-[1024px] flex-col bg-forge-950 text-slate-200">
      <a
        href="#main-content"
        className="sr-only z-[100] rounded bg-forge-800 text-xs text-slate-100 focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:px-3 focus:py-1.5"
      >
        Skip to content
      </a>
      <Toolbar />
      <main id="main-content" className="relative min-h-0 flex-1 outline-none" tabIndex={-1}>
        <div
          className="h-full"
          role="tabpanel"
          id={mainPanelDomId(activeTab)}
          aria-labelledby={mainTabDomId(activeTab)}
          data-testid={`tab-panel-${activeTab}`}
        >
          <h2 className="sr-only">{tabLabel}</h2>
          {activeTab === 'studio' && (
            <ErrorBoundary key="studio" name="Studio" id="tab-studio">
              <StudioLayout />
            </ErrorBoundary>
          )}
          {activeTab === 'balance' && (
            <div className="h-full p-2">
              <ErrorBoundary key="balance" name="Balance Sim" id="tab-balance">
                <BalanceSimTab />
              </ErrorBoundary>
            </div>
          )}
          {activeTab === 'combo' && (
            <div className="h-full p-2">
              <ErrorBoundary key="combo" name="Combo Graph" id="tab-combo">
                <ComboGraphTab />
              </ErrorBoundary>
            </div>
          )}
          {activeTab === 'duel' && (
            <div className="h-full p-2">
              <ErrorBoundary key="duel" name="Duel Arena" id="tab-duel">
                <DuelArenaTab />
              </ErrorBoundary>
            </div>
          )}
          {activeTab === 'export' && (
            <div className="h-full p-2">
              <ErrorBoundary key="export" name="Export & Validate" id="tab-export">
                <ExportTab />
              </ErrorBoundary>
            </div>
          )}
        </div>
      </main>
      {labOpen && (
        // Fixed host right under the toolbar: the drawer (and its error fallback) overlay the right side.
        // Non-modal: focus moves in on open and back to the opener on close (useDrawerFocus); Esc closes (LabDrawer).
        <div ref={labHostRef} className="fixed top-12 right-0 bottom-0 z-[60] flex max-w-[100vw]">
          <ErrorBoundary name="Feel Lab" id="lab">
            <LabDrawer />
          </ErrorBoundary>
        </div>
      )}
      <Toaster />
      <ShortcutHelp />
    </div>
  );
}
