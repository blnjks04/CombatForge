import type { Vec3 } from '../../types/combat';

/**
 * Additive offset applied by the duel's follow camera (`DuelCameraRig` in DuelScene.tsx) AFTER it
 * computes the third-person shot, every animation frame. Integration slot for camera shake:
 * mutate it in place each frame (meters, world space), e.g. from `evaluateCameraShake` driven by
 * `subscribeDuelEvents`. Reset it to zeros when the shake ends.
 */
export const duelCameraOffset: { position: Vec3; lookAt: Vec3 } = { position: [0, 0, 0], lookAt: [0, 0, 0] };
