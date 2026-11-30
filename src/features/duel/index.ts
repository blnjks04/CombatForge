export { DuelArenaTab } from './DuelArenaTab';
/** Combat event hook for audio / camera shake (Phase 3-2): see duelEvents.ts. */
export { subscribeDuelEvents, type DuelEvent, type DuelEventType, type DuelEventListener } from './duelEvents';
/** Additive camera offset applied after the duel follow camera (camera shake slot): see duelCamera.ts / DuelScene.tsx. */
export { duelCameraOffset } from './duelCamera';
export { createDuel, stepDuel, getDuelTelemetry, type DuelConfig, type DuelEngine, type DuelTelemetry } from './duelEngine';
