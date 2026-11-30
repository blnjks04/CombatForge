import { Toolbar } from './components/layout/Toolbar';
import { StudioLayout } from './components/layout/StudioLayout';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ShortcutHelp } from './components/ui/ShortcutHelp';
import { Toaster } from './components/ui/Toaster';
import { useHelpHotkey } from './components/ui/useHelpHotkey';
import { BalanceSimTab } from './features/simulator';
import { ComboGraphTab } from './features/combos';
import { DuelArenaTab } from './features/duel';
import { ExportTab } from './features/exporters';
import { useTimelineHotkeys } from './features/timeline';
import { TABS } from './lib/constants';
import { useCombatStore } from './store/useCombatStore';

export default function App() {
  const activeTab = useCombatStore((s) => s.activeTab);
  useTimelineHotkeys();
  useHelpHotkey();
  const tabLabel = TABS.find((t) => t.id === activeTab)?.label ?? activeTab;

  return (
    <div className="flex h-full min-w-[1024px] flex-col bg-forge-950 text-slate-200">
      <Toolbar />
      <main className="min-h-0 flex-1" data-testid={`tab-panel-${activeTab}`} role="tabpanel" aria-label={tabLabel}>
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
      </main>
      <Toaster />
      <ShortcutHelp />
    </div>
  );
}
