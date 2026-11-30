import { Box, Ghost, Sparkles, Target } from 'lucide-react';
import type { ComponentType } from 'react';
import { CAMERA_PRESETS, CAMERA_PRESET_ORDER, useViewportUi } from './viewStore';

type ToggleKey = 'showHitboxes' | 'showGhosts' | 'showTrail' | 'showDummy';

const TOGGLES: { key: ToggleKey; label: string; testId: string; Icon: ComponentType<{ size?: number }> }[] = [
  { key: 'showHitboxes', label: 'Show hitboxes', testId: 'viewport-toggle-hitboxes', Icon: Box },
  { key: 'showGhosts', label: 'Show inactive (ghost) hitboxes', testId: 'viewport-toggle-ghosts', Icon: Ghost },
  { key: 'showTrail', label: 'Show sword trail', testId: 'viewport-toggle-trail', Icon: Sparkles },
  { key: 'showDummy', label: 'Show training dummy', testId: 'viewport-toggle-dummy', Icon: Target },
];

/** Top-right overlay: camera presets + display toggles. */
export function ViewportToolbar() {
  const ui = useViewportUi();
  return (
    <div className="absolute top-2 right-2 z-40 flex items-center gap-1.5">
      <div className="flex items-center gap-0.5 rounded-md border border-forge-700 bg-forge-950/80 p-0.5 backdrop-blur-sm">
        {CAMERA_PRESET_ORDER.map((id) => (
          <button
            key={id}
            type="button"
            className={`btn btn-ghost h-6 px-2 text-[11px] ${ui.cameraPreset === id ? 'btn-active' : ''}`}
            data-testid={`camera-preset-${id}`}
            aria-pressed={ui.cameraPreset === id}
            title={`${CAMERA_PRESETS[id].label} view`}
            onClick={() => ui.requestCamera(id)}
          >
            {CAMERA_PRESETS[id].label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-0.5 rounded-md border border-forge-700 bg-forge-950/80 p-0.5 backdrop-blur-sm">
        {TOGGLES.map(({ key, label, testId, Icon }) => {
          const on = ui[key];
          const disabled = key === 'showGhosts' && !ui.showHitboxes;
          return (
            <button
              key={key}
              type="button"
              className={`btn btn-ghost btn-icon h-6 w-6 ${on ? 'btn-active' : 'text-slate-400'}`}
              data-testid={testId}
              aria-pressed={on}
              aria-label={label}
              title={`${label} (${on ? 'on' : 'off'})`}
              disabled={disabled}
              onClick={() => ui.toggle(key)}
            >
              <Icon size={13} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
