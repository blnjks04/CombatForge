import { useState } from 'react';
import { Wand2 } from 'lucide-react';
import { notify } from '../../lib/notify';
import { applyExtractedRootMotion } from '../../lib/motion/applyClip';
import { extractClipRootMotion, motionAssetFromRig, type RootMotionExtraction } from '../../lib/motion/motionAsset';
import { useCombatStore } from '../../store/useCombatStore';
import type { MoveData } from '../../types/combat';
import { getMoveClip, selectUsesCustomRig, useModelStore } from '../viewport3d/modelStore';

const cm = (m: number) => `${(m * 100).toFixed(1)} cm`;

/**
 * Phase 5: extracts the root motion of the move's clip of the loaded GLB rig (lib/motion, the same code as the
 * `motion_*` MCP tools) into the move's root motion, without changing its length. One undo step. The clip is the
 * move's `clipBinding` clip when the model has it, else the toolbar clip (which then becomes the binding).
 * Returns the extraction (null when there is no model / clip); writes nothing for an in-place clip.
 */
export function extractRootMotionFromLoadedClip(moveId: string): RootMotionExtraction | null {
  const s = useCombatStore.getState();
  const move = s.project.weapons.flatMap((w) => w.moves).find((m) => m.id === moveId);
  const ms = useModelStore.getState();
  const model = ms.model;
  const clip = move && model ? getMoveClip(ms, move) : null;
  if (!move || !model || !clip) return null;
  const asset = motionAssetFromRig(model.fileName, model);
  const rm = extractClipRootMotion(asset, clip.name, {
    move: { totalFrames: move.totalFrames, animSpeed: move.animSpeed, clipBinding: move.clipBinding?.clipName === clip.name ? move.clipBinding : { clipName: clip.name } },
  });
  if (rm.inPlace || !rm.bone) {
    notify('info', '추출할 루트 모션이 없습니다', `${clip.name}: ${rm.reason}`);
    return rm;
  }
  const next = applyExtractedRootMotion(move, clip.name, rm.bone, rm.segments);
  s.replaceMove(move.id, next, `Extract root motion from "${clip.name}"`);
  const e = rm.error!;
  notify(
    'success',
    '클립에서 루트 모션을 추출했습니다',
    `${clip.name} · ${rm.bone} · ${rm.segments.length}구간 · 오차 최대 ${cm(e.maxMeters)} / ${e.maxYawDeg.toFixed(1)}°${rm.warnings.length ? ` · ${rm.warnings[0]}` : ''}`,
    5000,
  );
  return rm;
}

/** "From clip" button of the root motion editor + the last extraction's fit error. */
export function ExtractRootMotionButton({ move }: { move: MoveData }) {
  const model = useModelStore((st) => st.model);
  const mode = useModelStore((st) => st.mode);
  const activeClipName = useModelStore((st) => st.activeClipName);
  const clip = selectUsesCustomRig({ mode, model }) ? getMoveClip({ model, activeClipName }, move) : null;
  const [last, setLast] = useState<{ moveId: string; rm: RootMotionExtraction } | null>(null);
  const shown = last && last.moveId === move.id ? last.rm : null;
  return (
    <span className="flex items-center gap-1">
      {shown && (
        <span
          className="num text-[10px] text-forge-300"
          data-testid="rootmotion-extract-fit"
          title="추출한 구간을 다시 계산한 경로와 클립 경로의 차이 (최대 / RMS)"
        >
          {shown.inPlace || !shown.error ? '제자리' : `±${cm(shown.error.maxMeters)} · ${shown.error.maxYawDeg.toFixed(1)}°`}
        </span>
      )}
      <button
        type="button"
        className="btn h-6 px-2"
        data-testid="btn-extract-rootmotion"
        disabled={!clip}
        title={
          clip
            ? `불러온 모델의 클립 "${clip.name}"에서 루트(없으면 골반) 이동·회전을 구간으로 추출합니다. 기존 루트 모션은 교체되고, 클립은 제자리로 재생됩니다.`
            : 'GLB 모델을 불러오고 클립을 연결하면 클립의 루트 모션을 추출할 수 있습니다.'
        }
        onClick={() => {
          const rm = extractRootMotionFromLoadedClip(move.id);
          if (rm) setLast({ moveId: move.id, rm });
        }}
      >
        <Wand2 className="h-3 w-3" /> From clip
      </button>
    </span>
  );
}
