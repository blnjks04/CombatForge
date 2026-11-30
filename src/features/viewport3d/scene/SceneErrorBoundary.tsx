import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  /** Shown instead of the failed subtree (inside the Canvas: three.js elements or null). */
  fallback?: ReactNode;
  /** Changing it clears a caught error (e.g. a newly loaded model id). */
  resetKey?: unknown;
  /** Label for the warning. */
  name: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
  resetKey: unknown;
}

/**
 * Error boundary INSIDE the R3F canvas: a crash in an optional part of the scene (GLB rig,
 * hitbox gizmo, feel overlays) replaces only that part with `fallback` instead of taking the
 * whole viewport down (the outer ViewportErrorBoundary still catches canvas-level failures).
 */
export class SceneErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn(`[viewport3d] ${this.props.name} failed and was disabled:`, error, info.componentStack);
  }

  render() {
    if (this.state.error) return this.props.fallback ?? null;
    return this.props.children;
  }
}
