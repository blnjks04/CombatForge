import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { clipTimeForMove, hasAnimWarp } from '../animTime';
import { TimelineClipPlayer } from '../clipPlayer';
import { inPlaceSpecFor } from '../../../lib/motion/inPlace';
import { getDisplayFeel } from '../displayFeel';
import { getMoveClip, type LoadedModel, useModelStore } from '../modelStore';

/** Runs before the default (0) useFrame callbacks, so bone followers read the posed skeleton. */
export const MIXER_FRAME_PRIORITY = -1;

function CustomRigModel({ model }: { model: LoadedModel }) {
  const player = useMemo(() => new TimelineClipPlayer(model.scene), [model]);

  useEffect(() => {
    player.invalidate(); // re-apply on (re)mount
    return () => player.dispose();
  }, [player]);

  // Timeline-synced pose, read transiently (no React re-render). Clip = the move's clipBinding
  // (fallback: toolbar clip); time = sourceTimeAtFrame (anim speed warp; frame / 60 when absent).
  useFrame(() => {
    const d = getDisplayFeel();
    const clip = getMoveClip(useModelStore.getState(), d.move);
    const warped = !!d.move && (hasAnimWarp(d.move) || !!d.move.clipBinding);
    // Phase 5: clipBinding.rootMotionBone plays the clip in place (its travel is in move.rootMotion).
    player.update(clip, d.frame, warped && clip ? clipTimeForMove(d.move, d.frame, clip.duration) : undefined, inPlaceSpecFor(d.move, clip));
  }, MIXER_FRAME_PRIORITY);

  return <primitive object={model.scene} dispose={null} />;
}

/**
 * The imported GLB/GLTF character (custom rig mode). Normalization (fit to ~1.8 m, feet on y=0)
 * is baked into the model's wrapper at import time; this component only mounts it and drives an
 * AnimationMixer synced 1:1 to the timeline. Root motion is NOT applied here (CharacterRoot).
 */
export function CustomRig() {
  const model = useModelStore((s) => s.model);
  if (!model) return null;
  return <CustomRigModel key={model.id} model={model} />;
}
