import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { useCombatStore } from '../../../store/useCombatStore';
import { TimelineClipPlayer } from '../clipPlayer';
import { getActiveClip, type LoadedModel, useModelStore } from '../modelStore';

/** Runs before the default (0) useFrame callbacks, so bone followers read the posed skeleton. */
export const MIXER_FRAME_PRIORITY = -1;

function CustomRigModel({ model }: { model: LoadedModel }) {
  const player = useMemo(() => new TimelineClipPlayer(model.scene), [model]);

  useEffect(() => {
    player.invalidate(); // re-apply on (re)mount
    return () => player.dispose();
  }, [player]);

  // Timeline-synced pose: clip time = currentFrame / 60, read transiently (no React re-render).
  useFrame(() => {
    player.update(getActiveClip(useModelStore.getState()), useCombatStore.getState().currentFrame);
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
