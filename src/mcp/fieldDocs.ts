/**
 * Field references embedded in tool descriptions (the agent's only manual). Keep them in sync with
 * `src/types/combat.ts` and `lib/feelDefaults.ts` FEEL_LIMITS.
 */

export const MOVE_FIELDS_DOC =
  'MoveData fields. Frames are 60 Hz, 0-based; ranges are inclusive startFrame..endFrame inside 0..totalFrames-1. ' +
  'Scalars: name, totalFrames (1..600), staminaCost, baseDamage and poiseDamage (per hit, before hitbox multiplier / attack power / enemy defense), hitstopFrames (legacy stop for both fighters, used while `hitstop` is absent), ' +
  'knockback [x,y,z] m/s (legacy recoil), motionType horizontal_slash|vertical_slam|thrust|spin|dodge, description, gameplayTag, ueMontagePath. ' +
  'windows[] {id?, type startup|active|recovery|dodge_cancel|attack_cancel|hyper_armor|iframe|move_cancel|jump_cancel, startFrame, endFrame, condition? always|on_hit|on_whiff|on_block (cancel windows only)}. ' +
  'hitboxes[] {id?, name, shape sphere|capsule|box, startFrame, endFrame, position [x,y,z] m in root space (+Z forward, +Y up), rotation [x,y,z] deg, scale (sphere: [radius,_,_]; capsule: [radius, segment length along local Y, _]; box: full size), damageMultiplier, poiseMultiplier, attachBone?}; each hitbox lands at most one hit per execution. ' +
  'nextCombos[] (links FROM this move) {id?, targetMoveId, input light|heavy|dodge|jump|parry, cancelFrame? 1..totalFrames (source frame replaced by target frame 0; absent = start of the first attack_cancel window, dodge_cancel for input dodge, else the move end), condition?, blendFrames? 0..30 (visual only), direction? any|neutral|forward|back|left|right}. ' +
  'feedbackCues[] {id?, frame, type camera_shake|sfx_swing|sfx_impact|vfx_spark|rumble|hit_flash|screen_flash|fov_kick|slow_mo, intensity (0..1 typical), durationFrames?, pitch?, trigger? frame|on_hit|on_whiff|on_block (absent = frame), delayFrames? 0..60, hitboxId? (on_hit / on_block filter), timeScale? 0.05..1 (slow_mo), fovDeg? -30..30 (fov_kick), color? "#rrggbb"}. ' +
  'rootMotion[] {id?, startFrame, endFrame, forwardMeters, lateralMeters, yawDeg (+ = turn right), easing linear|ease_in|ease_out|ease_in_out}. ' +
  'v3 hit-feel fields (absent = the exact pre-v3 behaviour): hitstop {attackerFrames 0..60, victimFrames 0..60, mode freeze|slow, slowScale 0.02..0.5, shakeAmplitude 0..0.3 m (victim), attackerShakeAmplitude 0..0.3 m}; ' +
  'hitReaction {type none|flinch|stagger|launch|knockdown, hitstunFrames 0..180, blockstunFrames 0..180, knockbackMeters 0..10, knockbackFrames 1..120, knockbackEasing, launchHeightMeters 0..5, guardStaminaDamage} (without it advantage is unknown = null); ' +
  'charge {holdFrame, maxHoldFrames 1..240, damageScaleMax 1..5, poiseScaleMax 1..5, staminaPerSec}; inputBufferFrames 0..30 (absent = 10); ' +
  'targeting {turnRateDegPerSec 0..1440, trackUntilFrame, warp? {startFrame, endFrame, maxMeters 0..10, stopDistance 0..10}}; animSpeed[] {id?, startFrame, endFrame, rate 0.1..4} (visual source-time warp, no overlap); ' +
  'hurtboxWindows[] {id?, startFrame, endFrame, heightScale 0.2..1.5, radiusScale 0.2..1.5} (low profile); clipBinding {clipName, startTimeSec?}. ' +
  'Missing ids are generated; ids must be unique project-wide (colliding ones are renamed and reported).';

export const ENEMY_FIELDS_DOC =
  'EnemyProfile fields: name, tier mob|elite|boss, maxHp, maxPoise, poiseRegenPerSec, defense (damage × 100/(100+defense)), attackCadenceSec, attackDamage, description, color, ' +
  'patterns[] {id?, name, totalFrames, telegraphStart <= activeStart <= activeEnd <= recoveryEnd <= totalFrames-1, parryStart, parryEnd, unguardable, damage, poiseDamage, motionType, phaseThresholdHpPct? 0..100 (only used at or below that HP %), ' +
  'v3: trackUntilFrame?, turnRateDegPerSec?, hitstopFrames? 0..60, playerHitstunFrames? (absent 22), playerBlockstunFrames? (absent 12), guardStaminaDamage?, knockbackMeters?} (Duel Arena attacks; none = one attack derived from cadence / damage), ' +
  'hurtboxes[] {id?, name, shape, position, rotation, scale, damageMultiplier (weak point > 1)} (absent = one default body capsule).';
