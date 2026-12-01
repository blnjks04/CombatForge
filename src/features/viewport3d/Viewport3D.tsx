import { Component, type ErrorInfo, type ReactNode, useEffect, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { PCFShadowMap } from 'three';
import { Scene } from './scene/Scene';
import { CAMERA_PRESETS } from './viewStore';
import { ViewportHud, ViewportLegend } from './ViewportHud';
import { HitPopupsOverlay } from './HitPopupsOverlay';
import { RootMotionRuler } from './RootMotionRuler';
import { ViewportToolbar } from './ViewportToolbar';
import { useModelDropzone } from './ViewportDropzone';
import { useGizmoHotkeys } from './useGizmoHotkeys';
import { ScreenFlashOverlay } from './ScreenFlashOverlay';
import { useViewportBridge } from './viewportBridge';
import { restoreCachedModel } from './modelLoader';

function detectWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function ViewportFallback({ title, detail, onRetry }: { title: string; detail?: string; onRetry?: () => void }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-6" data-testid="viewport-fallback">
      <div className="max-w-md rounded-md border border-forge-600 bg-forge-850 p-4 text-center">
        <div className="text-sm font-semibold text-slate-200">{title}</div>
        <p className="mt-1.5 text-xs text-slate-400">
          The rest of CombatForge keeps working: frame data, hitboxes and combos can still be edited in the timeline and inspector.
        </p>
        {detail && <pre className="mt-2 max-h-24 overflow-auto rounded bg-forge-950 p-2 text-left text-[11px] whitespace-pre-wrap text-red-300">{detail}</pre>}
        {onRetry && (
          <button type="button" className="btn mt-3" onClick={onRetry}>
            Retry 3D viewport
          </button>
        )}
      </div>
    </div>
  );
}

interface BoundaryState {
  error: Error | null;
}

/** Keeps a WebGL / scene failure inside the viewport instead of crashing the app. */
class ViewportErrorBoundary extends Component<{ children: ReactNode; onRetry: () => void }, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('[viewport3d] 3D viewport failed:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <ViewportFallback
          title="3D viewport could not start"
          detail={this.state.error.message}
          onRetry={() => {
            this.setState({ error: null });
            this.props.onRetry();
          }}
        />
      );
    }
    return this.props.children;
  }
}

/**
 * The WebGL canvas is a picture for assistive tech: role="img" with a short name, and the HUD text
 * (move, frame, phase, hit state; `#viewport-hud`) as its live description.
 */
function labelCanvas(canvas: HTMLCanvasElement) {
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '3D preview of the selected move: character, weapon, hitboxes and training dummy');
  canvas.setAttribute('aria-describedby', 'viewport-hud');
}

/** 3D action preview: procedural mannequin or imported GLB rig, weapon, trail, hitboxes + gizmo, dummy + HUD. */
export function Viewport3D() {
  const [webgl] = useState(detectWebGL);
  const [attempt, setAttempt] = useState(0);
  const iso = CAMERA_PRESETS.iso;
  const drop = useModelDropzone();
  useGizmoHotkeys();
  // Phase 4: geometry providers for the Studio clock (contacts / tip speed / response frame).
  useViewportBridge();
  // Phase 4: bring back the GLB of the last session (IndexedDB; no-op without it).
  useEffect(() => {
    if (webgl) void restoreCachedModel();
  }, [webgl]);

  return (
    <section className="panel relative isolate h-full" data-testid="viewport3d" aria-labelledby="viewport3d-title" {...drop.handlers}>
      <h3 id="viewport3d-title" className="sr-only">
        3D Viewport
      </h3>
      <div className="@container relative min-h-0 flex-1">
        {webgl ? (
          <ViewportErrorBoundary onRetry={() => setAttempt((a) => a + 1)}>
            <div className="absolute inset-0">
              <Canvas
                key={attempt}
                shadows={{ enabled: true, type: PCFShadowMap }}
                dpr={[1, 2]}
                camera={{ position: iso.position, fov: 40, near: 0.05, far: 120 }}
                gl={{ antialias: true, powerPreference: 'high-performance' }}
                onCreated={({ gl }) => labelCanvas(gl.domElement)}
              >
                <Scene />
              </Canvas>
            </div>
          </ViewportErrorBoundary>
        ) : (
          <ViewportFallback
            title="WebGL is not available"
            detail="Your browser or GPU driver did not provide a WebGL context, so the 3D preview is disabled."
          />
        )}
        {webgl && <ScreenFlashOverlay />}
        {webgl && <HitPopupsOverlay />}
        {webgl && <RootMotionRuler />}
        <ViewportHud />
        <ViewportToolbar />
        <ViewportLegend />
        <div className="pointer-events-none absolute right-2 bottom-2 hidden rounded bg-forge-950/75 px-1.5 py-0.5 text-[11px] text-slate-300 @4xl:block">
          Drag: orbit · Right-drag: pan · Wheel: zoom · Click a hitbox / hurtbox to select · W/E/R: move/rotate/scale gizmo
        </div>
        {drop.overlay}
      </div>
    </section>
  );
}
