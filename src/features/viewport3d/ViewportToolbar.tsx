import {
  Bone,
  Box,
  Footprints,
  Ghost,
  Globe,
  LoaderCircle,
  MousePointer2,
  Move3d,
  PersonStanding,
  Rotate3d,
  Ruler,
  Scale3d,
  Shield,
  Sparkles,
  Target,
  TriangleAlert,
  Upload,
  Vibrate,
  X,
} from 'lucide-react';
import { type ComponentType, type ReactNode, useRef } from 'react';
import { selectActiveMove, useActiveMove, useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import type { GizmoMode } from './gizmoMath';
import { clipDurationToFrames } from './gltfImport';
import { fitActiveMoveToClip, importModelFile, loadSampleRig, unloadModel } from './modelLoader';
import { getMoveClip, useModelStore } from './modelStore';
import { CAMERA_PRESETS, CAMERA_PRESET_ORDER, useViewportUi } from './viewStore';
import { hasRootMotion } from './rootMotionFrame';
import { plural } from '../../components/ui/format';

type ToggleKey = 'showHitboxes' | 'showGhosts' | 'showTrail' | 'showDummy';

const TOGGLES: { key: ToggleKey; label: string; testId: string; Icon: ComponentType<{ size?: number }> }[] = [
  { key: 'showHitboxes', label: 'Show hitboxes', testId: 'viewport-toggle-hitboxes', Icon: Box },
  { key: 'showGhosts', label: 'Show inactive (ghost) hitboxes', testId: 'viewport-toggle-ghosts', Icon: Ghost },
  { key: 'showTrail', label: 'Show sword trail', testId: 'viewport-toggle-trail', Icon: Sparkles },
  { key: 'showDummy', label: 'Show training dummy', testId: 'viewport-toggle-dummy', Icon: Target },
];

/** Feel preview toggles (Phase 3-2): root motion (+ ghost / ruler) and camera shake. */
const FEEL_TOGGLES: { key: 'showRootMotion' | 'cameraShake'; label: string; testId: string; Icon: ComponentType<{ size?: number }> }[] = [
  { key: 'showRootMotion', label: 'Apply root motion (origin ghost + distance ruler); off = in-place preview', testId: 'btn-toggle-rootmotion', Icon: Footprints },
  { key: 'cameraShake', label: 'Camera feedback: shake (camera_shake cues + landed hits) and FOV kick', testId: 'btn-toggle-shake', Icon: Vibrate },
];

const GROUP = 'flex items-center gap-0.5 rounded-md border border-forge-700 bg-forge-950/80 p-0.5 backdrop-blur-sm';

const GIZMO_BUTTONS: { mode: GizmoMode | 'off'; label: string; key?: string; Icon: ComponentType<{ size?: number }> }[] = [
  { mode: 'translate', label: '이동 (Move)', key: 'W', Icon: Move3d },
  { mode: 'rotate', label: '회전 (Rotate)', key: 'E', Icon: Rotate3d },
  { mode: 'scale', label: '크기 (Scale)', key: 'R', Icon: Scale3d },
  { mode: 'off', label: '기즈모 끄기 (클릭 선택만)', Icon: MousePointer2 },
];

/** Translate / rotate / scale / off + world/local axis space for the selected hitbox's gizmo. */
function GizmoControls() {
  const mode = useViewportUi((s) => s.gizmoMode);
  const space = useViewportUi((s) => s.gizmoSpace);
  const setMode = useViewportUi((s) => s.setGizmoMode);
  const toggleSpace = useViewportUi((s) => s.toggleGizmoSpace);
  const spaceFixed = mode === 'scale' || mode === 'off';
  return (
    <div className={GROUP} role="group" aria-label="Hitbox gizmo">
      {GIZMO_BUTTONS.map(({ mode: m, label, key, Icon }) => (
        <button
          key={m}
          type="button"
          className={`btn btn-ghost h-6 gap-1 px-1.5 text-[11px] ${mode === m ? 'btn-active' : 'text-slate-400'}`}
          data-testid={`gizmo-mode-${m}`}
          aria-pressed={mode === m}
          aria-label={label}
          title={`히트박스 기즈모: ${label}${key ? ` (${key})` : ''}. 히트박스를 클릭해 선택하면 표시됩니다.`}
          onClick={() => setMode(m)}
        >
          <Icon size={13} />
          {key && <span className="font-mono text-[11px] text-slate-400">{key}</span>}
        </button>
      ))}
      <span className="mx-0.5 h-4 w-px bg-forge-700" aria-hidden />
      <button
        type="button"
        className="btn btn-ghost h-6 gap-1 px-1.5 text-[11px] text-slate-300"
        data-testid="gizmo-space"
        data-space={space}
        disabled={spaceFixed}
        title={spaceFixed ? '크기 조절은 항상 로컬 축 기준입니다' : `축 기준: ${space === 'world' ? 'World (캐릭터 공간)' : 'Local (히트박스 축)'} — 클릭해 전환`}
        onClick={toggleSpace}
      >
        {space === 'world' ? <Globe size={12} /> : <Box size={12} />}
        {space === 'world' ? 'World' : 'Local'}
      </button>
    </div>
  );
}

/** GLB import, sample rig, rig mode, clip selection, fit-to-clip and unload. */
function RigControls() {
  const inputRef = useRef<HTMLInputElement>(null);
  const model = useModelStore((s) => s.model);
  const mode = useModelStore((s) => s.mode);
  const activeClipName = useModelStore((s) => s.activeClipName);
  const status = useModelStore((s) => s.status);
  const setMode = useModelStore((s) => s.setMode);
  const setActiveClip = useModelStore((s) => s.setActiveClip);
  const move = useActiveMove();
  // Phase 4: the clip shown for the active move = its clipBinding (when the model has it), else the toolbar clip.
  const clip = getMoveClip({ model, activeClipName }, move);
  const bound = !!move?.clipBinding && clip?.name === move.clipBinding.clipName;
  const clipFrames = clip ? clipDurationToFrames(clip.duration) : 0;
  const custom = mode === 'custom' && !!model;

  return (
    <div className={GROUP} role="group" aria-label="Character rig">
      <input
        ref={inputRef}
        type="file"
        accept=".glb,.gltf"
        className="hidden"
        data-testid="viewport-model-input"
        aria-label="GLB / GLTF 파일 선택"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = ''; // allow re-importing the same file
          if (file) void importModelFile(file);
        }}
      />
      <button
        type="button"
        className="btn btn-ghost h-6 gap-1 px-1.5 text-[11px]"
        data-testid="viewport-model-import"
        title="GLB / GLTF 캐릭터 불러오기 (뷰포트에 파일을 끌어다 놓아도 됩니다)"
        disabled={status === 'loading'}
        onClick={() => inputRef.current?.click()}
      >
        <Upload size={12} />
        GLB
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-icon h-6 w-6"
        data-testid="btn-load-sample-rig"
        aria-label="Load sample rig"
        title="샘플 리그 불러오기 (5본 스킨드 메시 + Slash/Idle 클립, hand_r 본 포함)"
        disabled={status === 'loading'}
        onClick={() => void loadSampleRig()}
      >
        <PersonStanding size={13} />
      </button>
      <span className="mx-0.5 h-4 w-px bg-forge-700" aria-hidden />
      <button
        type="button"
        className={`btn btn-ghost h-6 gap-1 px-1.5 text-[11px] ${custom ? 'btn-active' : 'text-slate-300'}`}
        data-testid="viewport-rig-mode"
        data-mode={custom ? 'custom' : 'procedural'}
        aria-pressed={custom}
        disabled={!model}
        title={
          model
            ? custom
              ? '절차적 마네킹으로 전환 (모델은 유지)'
              : `불러온 리그(${model.fileName})로 전환`
            : 'GLB를 불러오면 커스텀 리그로 전환할 수 있습니다'
        }
        onClick={() => setMode(custom ? 'procedural' : 'custom')}
      >
        <Bone size={12} />
        {custom ? 'GLB rig' : 'Mannequin'}
      </button>
      {model && (
        <>
          <select
            className="input h-6 w-36 py-0 text-[11px]"
            data-testid="viewport-clip-select"
            data-bound={bound ? 'true' : 'false'}
            aria-label="Animation clip"
            title={
              bound
                ? `이 무브에 바인딩된 클립 (move.clipBinding). 시간 = 애니 속도 반영 소스 시간`
                : '타임라인에 동기화할 애니메이션 클립 (시간 = 프레임 / 60). 선택하면 현재 무브에 클립 바인딩이 저장됩니다.'
            }
            value={clip ? clip.name : ''}
            onChange={(e) => selectClipForActiveMove(e.currentTarget.value || null, setActiveClip)}
          >
            <option value="">Bind pose</option>
            {model.clips.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} · {c.duration.toFixed(2)}s
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-ghost btn-icon h-6 w-6"
            data-testid="btn-fit-move-to-clip"
            aria-label="Fit move length to clip"
            disabled={!clip || !move || clipFrames === move.totalFrames}
            title={
              clip && move
                ? clipFrames === move.totalFrames
                  ? `무브 길이가 이미 클립과 같습니다 (${clipFrames}f)`
                  : `무브 총 프레임을 클립 길이에 맞춤: ${move.totalFrames}f → ${clipFrames}f`
                : '클립을 선택하면 무브 길이를 맞출 수 있습니다'
            }
            onClick={() => fitActiveMoveToClip()}
          >
            <Ruler size={13} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon h-6 w-6 text-slate-400"
            data-testid="btn-unload-model"
            aria-label="Unload model"
            title="모델 언로드 (절차적 마네킹으로 복귀)"
            onClick={unloadModel}
          >
            <X size={13} />
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Toolbar clip choice (Phase 4): writes the active move's `clipBinding` through the store (one undo
 * step; "Bind pose" clears it) and keeps the toolbar clip in sync, so moves WITHOUT a binding keep
 * following the last chosen clip exactly as before.
 */
export function selectClipForActiveMove(name: string | null, setActiveClip: (name: string | null) => void): void {
  const st = useCombatStore.getState();
  const move = selectActiveMove(st);
  setActiveClip(name);
  if (!move) return;
  if (name) {
    if (move.clipBinding?.clipName !== name) {
      st.setClipBinding(move.id, move.clipBinding?.startTimeSec !== undefined ? { clipName: name, startTimeSec: move.clipBinding.startTimeSec } : { clipName: name });
    }
  } else if (move.clipBinding) {
    st.clearClipBinding(move.id);
  }
}

/** Loading / ready / error state of the imported model. */
function ModelStatus() {
  const model = useModelStore((s) => s.model);
  const mode = useModelStore((s) => s.mode);
  const status = useModelStore((s) => s.status);
  const error = useModelStore((s) => s.error);
  let content: ReactNode;
  let title: string;
  let tone = 'text-slate-400';
  if (status === 'loading') {
    content = (
      <>
        <LoaderCircle size={11} className="animate-spin" /> 모델 불러오는 중…
      </>
    );
    title = 'GLB / GLTF 파싱 중';
  } else if (status === 'error') {
    tone = 'text-red-300 border-red-900/70';
    content = (
      <>
        <TriangleAlert size={11} /> <span className="truncate">{error ?? '불러오기 실패'}</span>
      </>
    );
    title = error ?? '불러오기 실패';
  } else if (model) {
    const bones = model.bones.filter((b) => b.isBone).length;
    tone = mode === 'custom' ? 'text-emerald-300' : 'text-slate-400';
    content = (
      <span className="truncate">
        {model.fileName} · {plural(bones, 'bone')} · {plural(model.clips.length, 'clip')}{mode === 'custom' ? '' : ' (hidden)'}
      </span>
    );
    title = `${model.fileName}: ${plural(model.bones.length, 'node')} (${plural(bones, 'bone')}), ${plural(model.clips.length, 'clip')}, scale ×${model.fitScale.toFixed(3)}`;
  } else {
    content = <span className="truncate">Procedural mannequin · GLB 드래그 앤 드롭</span>;
    title = '.glb / .gltf 파일을 뷰포트에 끌어다 놓거나 GLB 버튼으로 불러오세요';
  }
  return (
    <div
      className={`flex max-w-80 items-center gap-1 rounded border border-forge-700/70 bg-forge-950/70 px-1.5 py-0.5 text-[11px] ${tone}`}
      data-testid="viewport-model-status"
      data-status={status}
      role="status"
      title={title}
    >
      {content}
    </div>
  );
}

/** Top-right overlay: camera presets + display toggles, gizmo modes, rig import / clip controls. */
export function ViewportToolbar() {
  const ui = useViewportUi();
  const moveHasRootMotion = hasRootMotion(useActiveMove());
  const showHurtboxes = useLabStore((s) => s.showHurtboxes);
  return (
    <div className="absolute top-2 right-2 z-40 flex flex-col items-end gap-1.5">
      <div className="flex items-center gap-1.5">
        <div className={GROUP}>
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
        <div className={GROUP}>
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
          <button
            type="button"
            className={`btn btn-ghost btn-icon h-6 w-6 ${showHurtboxes ? 'btn-active' : 'text-slate-400'}`}
            data-testid="viewport-toggle-hurtboxes"
            aria-pressed={showHurtboxes}
            aria-label="Show hurtboxes"
            title={`Show hurtboxes: player body (low-profile windows reshape it) + dummy / weak points (${showHurtboxes ? 'on' : 'off'}). 클릭해 선택, 기즈모로 편집`}
            onClick={() => useLabStore.getState().setDisplay({ showHurtboxes: !showHurtboxes })}
          >
            <Shield size={13} />
          </button>
          <span className="mx-0.5 h-4 w-px bg-forge-700" aria-hidden />
          {FEEL_TOGGLES.map(({ key, label, testId, Icon }) => {
            const on = ui[key];
            const note = key === 'showRootMotion' && !moveHasRootMotion ? ' — this move has no root motion' : '';
            return (
              <button
                key={key}
                type="button"
                className={`btn btn-ghost btn-icon h-6 w-6 ${on ? 'btn-active' : 'text-slate-400'}`}
                data-testid={testId}
                aria-pressed={on}
                aria-label={label}
                title={`${label} (${on ? 'on' : 'off'})${note}`}
                onClick={() => ui.toggle(key)}
              >
                <Icon size={13} />
              </button>
            );
          })}
        </div>
      </div>
      <GizmoControls />
      <RigControls />
      <ModelStatus />
    </div>
  );
}
