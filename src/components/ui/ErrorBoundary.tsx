import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';
import { AlertOctagon, RotateCcw, RefreshCw } from 'lucide-react';
import { DEFAULT_PRESET_ID } from '../../data/presets/defaultPresets';
import { notify } from '../../lib/notify';
import { useCombatStore } from '../../store/useCombatStore';

export interface ErrorBoundaryProps {
  /** Human readable panel name shown in the fallback ("Timeline", "Combo Graph"…). */
  name: string;
  /** Stable id used for `data-testid="error-boundary-<id>"`. */
  id: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  /** Bumped by "Retry" so the subtree is re-mounted from scratch. */
  attempt: number;
}

/**
 * Keeps a crash inside one panel: the rest of the app stays usable. The fallback shows the
 * error, a "Retry" button (re-mounts the subtree) and "Reset project to sample".
 * While the fallback is shown, any change of the project (undo / redo, preset, file load, an
 * edit in another panel) retries automatically, so fixing the bad data elsewhere brings the
 * panel back without a click. A retry that crashes again just shows the fallback again.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  private unsubscribe: (() => void) | null = null;

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[CombatForge] "${this.props.name}" panel crashed:`, error, info.componentStack);
    this.watchProject();
  }

  componentWillUnmount(): void {
    this.stopWatching();
  }

  /** Auto-retry on the next project change (e.g. Ctrl+Z that removes the bad data). */
  private watchProject() {
    if (this.unsubscribe) return;
    this.unsubscribe = useCombatStore.subscribe((s, prev) => {
      if (s.project !== prev.project) this.retry();
    });
  }

  private stopWatching() {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private retry = () => {
    this.stopWatching();
    this.setState((s) => (s.error ? { error: null, attempt: s.attempt + 1 } : null));
  };

  private resetProject = () => {
    const ok = useCombatStore.getState().loadPreset(DEFAULT_PRESET_ID);
    if (ok) notify('success', '샘플 프로젝트로 초기화됨', 'Ctrl+Z로 이전 프로젝트로 되돌릴 수 있습니다.');
    else notify('error', '초기화 실패', `프리셋 "${DEFAULT_PRESET_ID}"을 찾을 수 없습니다.`);
    this.retry();
  };

  render() {
    const { error, attempt } = this.state;
    if (!error) return <Fragment key={attempt}>{this.props.children}</Fragment>;
    return (
      <div
        role="alert"
        className="panel h-full items-center justify-center p-4"
        data-testid={`error-boundary-${this.props.id}`}
      >
        <div className="flex max-w-md flex-col items-center gap-2 text-center">
          <AlertOctagon className="h-7 w-7 text-red-400" aria-hidden="true" />
          <div className="text-sm font-semibold text-slate-100">{this.props.name} 패널에 오류가 발생했습니다</div>
          <p className="text-xs text-slate-300">
            나머지 화면은 계속 사용할 수 있습니다. 다시 시도하거나, 데이터가 원인이라면 샘플 프로젝트로 초기화하세요.
          </p>
          <pre className="max-h-28 w-full overflow-auto rounded border border-red-900/60 bg-forge-950 p-2 text-left font-mono text-[11px] whitespace-pre-wrap text-red-300">
            {error.message || String(error)}
          </pre>
          <div className="mt-1 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn btn-primary" onClick={this.retry} data-testid="btn-error-retry">
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
            <button type="button" className="btn" onClick={this.resetProject} data-testid="btn-error-reset" title="기본 샘플 프로젝트를 불러옵니다 (Undo 가능)">
              <RotateCcw className="h-3.5 w-3.5" /> Reset project to sample
            </button>
          </div>
        </div>
      </div>
    );
  }
}
