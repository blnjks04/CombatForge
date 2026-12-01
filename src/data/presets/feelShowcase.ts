/**
 * Feel Showcase preset: one straight sword whose every move carries schema v3 hit-feel data, as a
 * worked example to read and copy from. The values are meant to be defensible, not maximal:
 *
 * - Hitstop escalates with the weight of the hit (Light 1 4f → Light 2 6f → Light 3 10f → heavies
 *   12–18f); only the multi-hit Whirl uses `slow` so the spin keeps moving through its two hits.
 * - Every attack has an authored hit reaction, so the app can compute frame advantage and true
 *   combos. Each chain link below was checked with lib/frameAdvantage (`classifyLink`): Light 1 → 2,
 *   Light 2 → 3, Light 2 → Launcher, Light 3 → Whirl / Finisher, Launcher → Finisher, Lunge → Light 2
 *   and Slide Cut → Light 2 are TRUE COMBOs; Light 1 / 2 → Heavy Cleaver is a deliberate GAP (a read).
 * - Follow-ups that need a hit are gated by `on_hit` (window or link) and leave at least 20 ticks to
 *   confirm (human reaction 13f). Unconditional cancels never open before the first contact.
 * - On block every attack is minus at its end (−14 … −29) and still −1 … −5 when it dodge-cancels
 *   out (Light 1 and the slow-hitstop Whirl: exactly 0), so a blocked heavy is punishable. Only Light 2 / Lunge keep an
 *   attack cancel on block (+8 / +6 to start the next move), which still leaves a gap: pressure,
 *   not a true block string. On hit everything is plus once it cancels (launcher / knockdown
 *   finisher are plus outright: +5 / +7).
 * - Impact SFX / sparks / flashes are on_hit / on_block cues, never frame cues (no "hit" sound on a whiff).
 *
 * 60 fps. Character faces +Z, the character's right is −X. Training dummy at z = 1.6.
 */
import type { CombatProject, EnemyAttackPattern, EnemyProfile, MoveData, WeaponArchetype } from '../../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../../types/combat';
import { createEnemy, createEnemyPattern, createGuardSettings, createHurtbox, createPlayerStats, createWeapon } from '../../lib/factories';
import { buildRoute, grid } from './presetBuilders';
import { buildEnemies } from './enemies';
import { buildShowcaseMove } from './showcaseBuilders';

export const FS = {
  l1: 'mv_fs_l1',
  l2: 'mv_fs_l2',
  l3: 'mv_fs_l3',
  heavy: 'mv_fs_heavy',
  launcher: 'mv_fs_launcher',
  finisher: 'mv_fs_finisher',
  whirl: 'mv_fs_whirl',
  charge: 'mv_fs_charge',
  lunge: 'mv_fs_lunge',
  slide: 'mv_fs_slide',
  step: 'mv_fs_step',
} as const;

/** Horizontal blade arc in front of the chest (capsule along X), like the katana slashes. */
const ARC = { shape: 'capsule' as const, rotation: [0, 0, 90] as [number, number, number] };
/** Forward thrust / overhead (capsule along Z). */
const THRUST = { shape: 'capsule' as const, rotation: [90, 0, 0] as [number, number, number] };

function buildMoves(): MoveData[] {
  return [
    buildShowcaseMove({
      id: FS.l1,
      name: 'Light 1',
      totalFrames: 34,
      staminaCost: 14,
      poiseDamage: 12,
      baseDamage: 50,
      knockback: [0, 0.2, 1.5],
      motionType: 'horizontal_slash',
      description: '짧은 히트스톱(4f) + flinch 14f. 공격 캔슬이 on_hit 전용이라 맞았을 때만 2타로 이어진다 (확인 창 20f, 확정 콤보). 헛치면 20f부터 회피만.',
      graph: grid(0, 0),
      windows: [
        ['startup', 0, 9],
        ['active', 10, 12],
        ['recovery', 13, 33],
        ['attack_cancel', 13, 26, 'on_hit'],
        ['dodge_cancel', 20, 33],
        ['move_cancel', 28, 33],
      ],
      hitboxes: [{ key: 'blade', name: 'Blade', ...ARC, startFrame: 10, endFrame: 12, position: [0, 1.2, 1.2], scale: [0.18, 1.1, 0.18] }],
      links: [
        { to: FS.l2, input: 'light', blendFrames: 4 },
        { to: FS.heavy, input: 'heavy', blendFrames: 6 },
        { to: FS.step, input: 'dodge', blendFrames: 2 },
      ],
      rootMotion: [{ startFrame: 3, endFrame: 11, forwardMeters: 0.15, easing: 'ease_out' }],
      cues: [
        { type: 'sfx_swing', frame: 7, intensity: 0.5, pitch: 1.15 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.6, pitch: 1.1 },
        { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.5, durationFrames: 10 },
      ],
      hitstop: { attackerFrames: 4, victimFrames: 4, shakeAmplitude: 0.02 },
      hitReaction: { type: 'flinch', hitstunFrames: 14, blockstunFrames: 9, knockbackMeters: 0.25, knockbackFrames: 8, guardStaminaDamage: 12 },
    }),
    buildShowcaseMove({
      id: FS.l2,
      name: 'Light 2',
      totalFrames: 38,
      staminaCost: 15,
      poiseDamage: 14,
      baseDamage: 58,
      knockback: [0, 0.2, 1.6],
      motionType: 'horizontal_slash',
      description: '중간 히트스톱(6f) + flinch 17f. 캔슬 창은 항상 열려 있고 3타 링크만 condition on_hit (헛치면 강공격·런처만). ↓+강 = 런처(방향 링크, 1f 여유 확정 콤보).',
      graph: grid(1, 0),
      windows: [
        ['startup', 0, 8],
        ['active', 9, 11],
        ['recovery', 12, 37],
        ['attack_cancel', 12, 26],
        ['dodge_cancel', 22, 37],
      ],
      hitboxes: [{ key: 'blade', name: 'Backhand', ...ARC, startFrame: 9, endFrame: 11, position: [0, 1.15, 1.2], rotation: [0, 0, 100], scale: [0.18, 1.1, 0.18] }],
      links: [
        { to: FS.l3, input: 'light', condition: 'on_hit', blendFrames: 5 },
        { to: FS.launcher, input: 'heavy', direction: 'back', blendFrames: 4 },
        { to: FS.heavy, input: 'heavy', blendFrames: 6 },
        { to: FS.step, input: 'dodge', blendFrames: 2 },
      ],
      rootMotion: [{ startFrame: 2, endFrame: 10, forwardMeters: 0.3, easing: 'ease_out' }],
      cues: [
        { type: 'sfx_swing', frame: 6, intensity: 0.55, pitch: 1.05 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.7 },
        { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.6, durationFrames: 10 },
      ],
      hitstop: { attackerFrames: 6, victimFrames: 6, shakeAmplitude: 0.03 },
      hitReaction: { type: 'flinch', hitstunFrames: 17, blockstunFrames: 10, knockbackMeters: 0.3, knockbackFrames: 10, guardStaminaDamage: 14 },
    }),
    buildShowcaseMove({
      id: FS.l3,
      name: 'Light 3',
      totalFrames: 48,
      staminaCost: 18,
      poiseDamage: 24,
      baseDamage: 75,
      knockback: [0, 0.5, 2.2],
      motionType: 'vertical_slam',
      description: '체인 마무리: 긴 freeze 히트스톱(10f, 공격자 흔들림 포함) + stagger 30f. 적중 시에만 휠(약)·피니셔(강)로 이어지는 큰 확정 콤보 창. 비교: Whirl은 slow 히트스톱.',
      graph: grid(2, 0),
      windows: [
        ['startup', 0, 11],
        ['active', 12, 15],
        ['recovery', 16, 47],
        ['attack_cancel', 16, 30, 'on_hit'],
        ['dodge_cancel', 28, 47],
      ],
      hitboxes: [{ key: 'blade', name: 'Overhead', ...THRUST, startFrame: 12, endFrame: 15, position: [0, 1.0, 1.3], scale: [0.2, 1.2, 0.2] }],
      links: [
        { to: FS.whirl, input: 'light', blendFrames: 4 },
        { to: FS.finisher, input: 'heavy', blendFrames: 6 },
        { to: FS.step, input: 'dodge', blendFrames: 2 },
      ],
      rootMotion: [{ startFrame: 4, endFrame: 13, forwardMeters: 0.35, easing: 'ease_in_out' }],
      cues: [
        { type: 'sfx_swing', frame: 8, intensity: 0.65, pitch: 0.95 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.85, pitch: 0.95 },
        { type: 'hit_flash', trigger: 'on_hit', intensity: 0.8, durationFrames: 8, color: '#ffe8b0' },
        { type: 'camera_shake', trigger: 'on_hit', intensity: 0.35, durationFrames: 12 },
        { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.8, durationFrames: 12 },
      ],
      hitstop: { attackerFrames: 10, victimFrames: 10, shakeAmplitude: 0.06, attackerShakeAmplitude: 0.01 },
      hitReaction: { type: 'stagger', hitstunFrames: 30, blockstunFrames: 14, knockbackMeters: 0.6, knockbackFrames: 14, guardStaminaDamage: 22 },
    }),
    buildShowcaseMove({
      id: FS.heavy,
      name: 'Heavy Cleaver',
      totalFrames: 80,
      staminaCost: 30,
      poiseDamage: 55,
      baseDamage: 150,
      knockback: [0, 0.6, 3.2],
      motionType: 'vertical_slam',
      description: '강공격: 30f 예비 동작(첫 3f는 즉시 반응, 이후 애니 0.6배로 늘림) → 1.8배 빠른 내려찍기 → 0.4배로 잡아두는 팔로스루. 12/16f freeze + 큰 흔들림, 적중 시 FOV·화면 플래시·진동, 헛치면 바람 소리, 가드되면 높은 금속음. 입력 버퍼 6f(연타 예약 방지).',
      graph: grid(0, 1),
      windows: [
        ['startup', 0, 29],
        ['active', 30, 34],
        ['recovery', 35, 79],
        ['hyper_armor', 8, 34],
        ['dodge_cancel', 56, 79],
      ],
      hitboxes: [{ key: 'blade', name: 'Cleaver', ...THRUST, startFrame: 30, endFrame: 34, position: [0, 1.5, 1.35], scale: [0.24, 1.4, 0.24] }],
      links: [{ to: FS.step, input: 'dodge', blendFrames: 3 }],
      rootMotion: [{ startFrame: 18, endFrame: 31, forwardMeters: 0.4, easing: 'ease_in' }],
      cues: [
        { type: 'sfx_swing', frame: 24, intensity: 0.8, pitch: 0.75 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 1, pitch: 0.8 },
        { type: 'vfx_spark', trigger: 'on_hit', intensity: 1.1, durationFrames: 16 },
        { type: 'camera_shake', trigger: 'on_hit', intensity: 0.7, durationFrames: 18 },
        { type: 'fov_kick', trigger: 'on_hit', intensity: 1, fovDeg: 6, durationFrames: 14 },
        { type: 'screen_flash', trigger: 'on_hit', intensity: 0.35, durationFrames: 5, color: '#fff4d6' },
        { type: 'rumble', trigger: 'on_hit', intensity: 0.8, durationFrames: 16 },
        { type: 'sfx_impact', trigger: 'on_block', intensity: 0.75, pitch: 1.45 },
        { type: 'rumble', trigger: 'on_block', intensity: 0.4, durationFrames: 8 },
        { type: 'sfx_swing', trigger: 'on_whiff', intensity: 0.7, pitch: 0.6 },
      ],
      hitstop: { attackerFrames: 12, victimFrames: 16, shakeAmplitude: 0.09, attackerShakeAmplitude: 0.015 },
      hitReaction: { type: 'stagger', hitstunFrames: 34, blockstunFrames: 16, knockbackMeters: 1.0, knockbackFrames: 16, guardStaminaDamage: 45 },
      animSpeed: [
        // frames 0-2 at full rate: the first pose change still lands inside 3f (Lab slow_response)
        [3, 21, 0.6],
        [22, 34, 1.8],
        [35, 47, 0.4],
      ],
      inputBufferFrames: 6,
    }),
    buildShowcaseMove({
      id: FS.launcher,
      name: 'Rising Launcher',
      totalFrames: 50,
      staminaCost: 20,
      poiseDamage: 20,
      baseDamage: 70,
      knockback: [0, 3, 0.8],
      motionType: 'vertical_slam',
      description: '띄우기(launch 1.4m, 경직 40f): 캔슬 없이도 +5. 적중 시에만 피니셔 공격 캔슬·점프 캔슬(공중 추격). 가드되면 회피 캔슬로도 −3.',
      graph: grid(2, 1),
      windows: [
        ['startup', 0, 12],
        ['active', 13, 16],
        ['recovery', 17, 49],
        ['attack_cancel', 20, 34, 'on_hit'],
        ['jump_cancel', 20, 32, 'on_hit'],
        ['dodge_cancel', 30, 49],
      ],
      hitboxes: [{ key: 'blade', name: 'Rising Cut', shape: 'capsule', startFrame: 13, endFrame: 16, position: [0, 1.0, 1.25], rotation: [20, 0, 0], scale: [0.2, 1.2, 0.2] }],
      links: [
        { to: FS.finisher, input: 'heavy', blendFrames: 5 },
        { to: FS.step, input: 'dodge', blendFrames: 2 },
      ],
      rootMotion: [{ startFrame: 3, endFrame: 14, forwardMeters: 0.25, easing: 'ease_out' }],
      cues: [
        { type: 'sfx_swing', frame: 11, intensity: 0.65, pitch: 1.1 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.8 },
        { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.8, durationFrames: 12 },
        { type: 'camera_shake', trigger: 'on_hit', intensity: 0.3, durationFrames: 10 },
      ],
      hitstop: { attackerFrames: 7, victimFrames: 8, shakeAmplitude: 0.05 },
      hitReaction: { type: 'launch', hitstunFrames: 40, blockstunFrames: 12, knockbackMeters: 0.4, knockbackFrames: 20, launchHeightMeters: 1.4, guardStaminaDamage: 18 },
    }),
    buildShowcaseMove({
      id: FS.finisher,
      name: 'Finisher: Ground Breaker',
      totalFrames: 70,
      staminaCost: 28,
      poiseDamage: 50,
      baseDamage: 130,
      knockback: [0, 0.5, 3.5],
      motionType: 'vertical_slam',
      description: 'knockdown 마무리. 공격자 8f / 피격자 18f로 분리한 히트스톱(내 손은 빨리 풀리고 상대만 오래 멈춤), 피격자 경직이 풀리는 순간(delayFrames 10) 짧은 슬로모(0.35배, 18틱)로 쓰러짐을 보여 주고, 22f 뒤 바닥 충돌음. 다운이라 +7.',
      graph: grid(3, 1),
      windows: [
        ['startup', 0, 15],
        ['active', 16, 20],
        ['recovery', 21, 69],
        ['hyper_armor', 4, 20],
        ['dodge_cancel', 46, 69],
      ],
      // vertical blade path: reaches a launched (airborne) target as well as a standing one
      hitboxes: [{ key: 'blade', name: 'Breaker', shape: 'capsule', startFrame: 16, endFrame: 20, position: [0, 1.5, 1.3], rotation: [0, 0, 0], scale: [0.26, 1.4, 0.26] }],
      links: [{ to: FS.step, input: 'dodge', blendFrames: 3 }],
      rootMotion: [{ startFrame: 6, endFrame: 17, forwardMeters: 0.35, easing: 'ease_in' }],
      cues: [
        { type: 'sfx_swing', frame: 12, intensity: 0.8, pitch: 0.85 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 1, pitch: 0.85 },
        { type: 'vfx_spark', trigger: 'on_hit', intensity: 1.2, durationFrames: 16 },
        { type: 'camera_shake', trigger: 'on_hit', intensity: 0.8, durationFrames: 20 },
        { type: 'slow_mo', trigger: 'on_hit', intensity: 1, timeScale: 0.35, durationFrames: 18, delayFrames: 10 },
        { type: 'rumble', trigger: 'on_hit', intensity: 1, durationFrames: 20 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.6, pitch: 0.6, delayFrames: 22 },
        { type: 'sfx_impact', trigger: 'on_block', intensity: 0.7, pitch: 1.4 },
      ],
      hitstop: { attackerFrames: 8, victimFrames: 18, shakeAmplitude: 0.1 },
      hitReaction: { type: 'knockdown', hitstunFrames: 50, blockstunFrames: 18, knockbackMeters: 1.6, knockbackFrames: 18, guardStaminaDamage: 40 },
    }),
    buildShowcaseMove({
      id: FS.whirl,
      name: 'Whirl Slash',
      totalFrames: 56,
      staminaCost: 22,
      poiseDamage: 10,
      baseDamage: 40,
      knockback: [0, 0.2, 1.4],
      motionType: 'spin',
      description: '2타 회전 베기: slow 히트스톱(0.25배)이라 칼이 멈추지 않고 대상을 통과한다 (Light 3의 freeze와 비교). 큐는 히트박스별로 묶어 1타는 가볍게, 2타는 묵직하게.',
      graph: grid(3, 0),
      windows: [
        ['startup', 0, 9],
        ['active', 10, 13],
        ['active', 20, 23],
        ['recovery', 24, 55],
        ['dodge_cancel', 34, 55],
      ],
      hitboxes: [
        { key: 'first', name: 'Spin 1', ...ARC, startFrame: 10, endFrame: 13, position: [0, 1.15, 1.2], scale: [0.2, 1.2, 0.2] },
        { key: 'second', name: 'Spin 2', ...ARC, startFrame: 20, endFrame: 23, position: [0, 1.05, 1.25], rotation: [0, 0, 80], scale: [0.2, 1.3, 0.2] },
      ],
      links: [{ to: FS.step, input: 'dodge', blendFrames: 2 }],
      rootMotion: [{ startFrame: 0, endFrame: 18, forwardMeters: 0.8, easing: 'ease_out' }],
      cues: [
        { type: 'sfx_swing', frame: 7, intensity: 0.55, pitch: 1.1 },
        { type: 'sfx_swing', frame: 17, intensity: 0.65, pitch: 0.95 },
        { type: 'sfx_impact', trigger: 'on_hit', hitbox: 'first', intensity: 0.55, pitch: 1.15 },
        { type: 'sfx_impact', trigger: 'on_hit', hitbox: 'second', intensity: 0.85, pitch: 0.9 },
        { type: 'vfx_spark', trigger: 'on_hit', hitbox: 'second', intensity: 0.9, durationFrames: 12 },
      ],
      hitstop: { attackerFrames: 6, victimFrames: 8, mode: 'slow', slowScale: 0.25, shakeAmplitude: 0.03 },
      hitReaction: { type: 'flinch', hitstunFrames: 18, blockstunFrames: 10, knockbackMeters: 0.3, knockbackFrames: 10, guardStaminaDamage: 12 },
    }),
    buildShowcaseMove({
      id: FS.charge,
      name: 'Charged Thrust',
      totalFrames: 64,
      staminaCost: 26,
      poiseDamage: 40,
      baseDamage: 110,
      knockback: [0, 0.3, 3],
      motionType: 'thrust',
      description: '홀드 차지: 14f(선딜 안)에서 최대 60f 멈추고 피해 ×1.8·강인도 ×2까지. 차지 중 진동으로 홀드를 알린다. 슈퍼아머 없음 = 차지가 곧 리스크.',
      graph: grid(1, 3),
      windows: [
        ['startup', 0, 21],
        ['active', 22, 26],
        ['recovery', 27, 63],
        ['dodge_cancel', 42, 63],
      ],
      hitboxes: [{ key: 'tip', name: 'Thrust Tip', ...THRUST, startFrame: 22, endFrame: 26, position: [0, 1.2, 1.45], scale: [0.16, 1.3, 0.16] }],
      links: [{ to: FS.step, input: 'dodge', blendFrames: 2 }],
      rootMotion: [{ startFrame: 18, endFrame: 26, forwardMeters: 0.6, easing: 'ease_in' }],
      cues: [
        { type: 'sfx_swing', frame: 12, intensity: 0.4, pitch: 0.8 },
        { type: 'rumble', frame: 14, intensity: 0.25, durationFrames: 20 },
        { type: 'sfx_swing', frame: 19, intensity: 0.75, pitch: 1.2 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.9 },
        { type: 'vfx_spark', trigger: 'on_hit', intensity: 1, durationFrames: 14 },
        { type: 'camera_shake', trigger: 'on_hit', intensity: 0.5, durationFrames: 14 },
      ],
      hitstop: { attackerFrames: 9, victimFrames: 11, shakeAmplitude: 0.06 },
      hitReaction: { type: 'stagger', hitstunFrames: 26, blockstunFrames: 16, knockbackMeters: 0.8, knockbackFrames: 14, guardStaminaDamage: 30 },
      charge: { holdFrame: 14, maxHoldFrames: 60, damageScaleMax: 1.8, poiseScaleMax: 2, staminaPerSec: 12 },
    }),
    buildShowcaseMove({
      id: FS.lunge,
      name: 'Lunge',
      totalFrames: 52,
      staminaCost: 20,
      poiseDamage: 18,
      baseDamage: 65,
      knockback: [0, 0.3, 2.5],
      motionType: 'thrust',
      description: '거리 좁히기: 12f까지 540°/s로 대상을 추적한 뒤 방향 고정(늦은 사이드스텝은 피함), 워프로 2.2m 전진을 대상 앞 1.1m에 멈추도록 보정 (최대 4.5m). 21f부터 Light 2로 확정 콤보.',
      graph: grid(1, 2),
      windows: [
        ['startup', 0, 15],
        ['active', 16, 20],
        ['recovery', 21, 51],
        ['attack_cancel', 21, 34],
        ['dodge_cancel', 30, 51],
      ],
      hitboxes: [{ key: 'tip', name: 'Lunge Tip', ...THRUST, startFrame: 16, endFrame: 20, position: [0, 1.2, 1.4], scale: [0.16, 1.2, 0.16] }],
      links: [
        { to: FS.l2, input: 'light', blendFrames: 4 },
        { to: FS.step, input: 'dodge', blendFrames: 2 },
      ],
      rootMotion: [{ startFrame: 2, endFrame: 15, forwardMeters: 2.2, easing: 'ease_in_out' }],
      cues: [
        { type: 'sfx_swing', frame: 3, intensity: 0.35, pitch: 1.3 },
        { type: 'sfx_swing', frame: 13, intensity: 0.6, pitch: 1.1 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.75 },
        { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.7, durationFrames: 12 },
      ],
      hitstop: { attackerFrames: 6, victimFrames: 6, shakeAmplitude: 0.04 },
      hitReaction: { type: 'flinch', hitstunFrames: 20, blockstunFrames: 10, knockbackMeters: 0.5, knockbackFrames: 12, guardStaminaDamage: 16 },
      targeting: { turnRateDegPerSec: 540, trackUntilFrame: 12, warp: { startFrame: 2, endFrame: 15, maxMeters: 4.5, stopDistance: 1.1 } },
    }),
    buildShowcaseMove({
      id: FS.slide,
      name: 'Slide Cut',
      totalFrames: 46,
      staminaCost: 18,
      poiseDamage: 16,
      baseDamage: 55,
      knockback: [0, 0.1, 1.5],
      motionType: 'horizontal_slash',
      description: '로우 프로필: 3–18f 허트박스 높이 0.5배로 낮춰 상단 공격 아래로 미끄러지며 다리를 벤다. stagger 24f, 적중 시에만 Light 2로 (확인 창 23f).',
      graph: grid(2, 3),
      windows: [
        ['startup', 0, 11],
        ['active', 12, 15],
        ['recovery', 16, 45],
        ['attack_cancel', 18, 30, 'on_hit'],
        ['dodge_cancel', 26, 45],
        ['move_cancel', 36, 45],
      ],
      hitboxes: [{ key: 'blade', name: 'Low Sweep', ...ARC, startFrame: 12, endFrame: 15, position: [0, 0.4, 0.85], scale: [0.2, 1.1, 0.2] }],
      links: [
        { to: FS.l2, input: 'light', blendFrames: 4 },
        { to: FS.step, input: 'dodge', blendFrames: 2 },
      ],
      rootMotion: [{ startFrame: 0, endFrame: 14, forwardMeters: 0.9, easing: 'ease_out' }],
      cues: [
        { type: 'sfx_swing', frame: 2, intensity: 0.35, pitch: 0.7 },
        { type: 'sfx_swing', frame: 9, intensity: 0.55, pitch: 1.05 },
        { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.7 },
        { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.6, durationFrames: 10 },
      ],
      hitstop: { attackerFrames: 5, victimFrames: 6, shakeAmplitude: 0.04 },
      hitReaction: { type: 'stagger', hitstunFrames: 24, blockstunFrames: 10, knockbackMeters: 0.3, knockbackFrames: 10, guardStaminaDamage: 14 },
      hurtboxWindows: [[3, 18, 0.5, 1]],
    }),
    buildShowcaseMove({
      id: FS.step,
      name: 'Quickstep',
      totalFrames: 30,
      staminaCost: 12,
      poiseDamage: 0,
      baseDamage: 0,
      knockback: [0, 0, 0],
      motionType: 'dodge',
      description: '짧은 백스텝: 3–12f 무적. 14f부터 →+약 = 런지(방향 링크), 약 = 슬라이드, 강 = 차지 찌르기. 20f부터 이동 입력으로 바로 걸어 나감(move cancel).',
      graph: grid(0, 3),
      windows: [
        ['startup', 0, 2],
        ['recovery', 3, 29],
        ['iframe', 3, 12],
        ['attack_cancel', 14, 24],
        ['move_cancel', 20, 29],
        ['dodge_cancel', 22, 29],
      ],
      links: [
        { to: FS.lunge, input: 'light', direction: 'forward', blendFrames: 3 },
        { to: FS.slide, input: 'light', blendFrames: 3 },
        { to: FS.charge, input: 'heavy', blendFrames: 4 },
      ],
      rootMotion: [{ startFrame: 2, endFrame: 14, forwardMeters: -1.1, easing: 'ease_out' }],
      cues: [{ type: 'sfx_swing', frame: 2, intensity: 0.3, pitch: 1.4 }],
    }),
  ];
}

export function buildShowcaseSword(): WeaponArchetype {
  return createWeapon({
    id: 'wpn_fs_longsword',
    name: 'Showcase Longsword',
    category: 'straight_sword',
    description: 'v3 타격감 예제 장검. 히트스톱·피격 리액션·조건부 캔슬·큐 트리거가 모두 작성되어 있다.',
    color: '#facc15',
    bladeLength: 1.1,
    dualWield: false,
    moves: buildMoves(),
    comboRoutes: [
      buildRoute('rt_fs_chain', 'Light 1-2-3 → Finisher', [FS.l1, FS.l2, FS.l3, FS.finisher]),
      buildRoute('rt_fs_launch', 'Light 1-2 → Launcher → Finisher', [FS.l1, FS.l2, FS.launcher, FS.finisher]),
      buildRoute('rt_fs_whirl', 'Light 1-2-3 → Whirl', [FS.l1, FS.l2, FS.l3, FS.whirl]),
      buildRoute('rt_fs_step', 'Quickstep → Lunge → Light 2-3', [FS.step, FS.lunge, FS.l2, FS.l3]),
    ],
  });
}

// ----------------------------------------------------------------------------- enemies

function pattern(p: Omit<EnemyAttackPattern, 'unguardable'> & { unguardable?: boolean }): EnemyAttackPattern {
  return createEnemyPattern({ ...p, unguardable: p.unguardable ?? false });
}

/**
 * Gate Knight: every attack uses the v3 pattern fields. Tracking always stops 8+ frames before the
 * strike (a late sidestep works, the attack never curves into you mid-swing), heavier attacks hit
 * the player for longer and push further, the shield bash is cheap on HP but expensive on guard.
 */
function gateKnightPatterns(): EnemyAttackPattern[] {
  return [
    pattern({
      id: 'pat_fs_gk_thrust',
      name: 'Tracking Thrust',
      totalFrames: 66,
      telegraphStart: 8,
      parryStart: 26,
      parryEnd: 32,
      activeStart: 30,
      activeEnd: 34,
      recoveryEnd: 65,
      damage: 80,
      poiseDamage: 30,
      motionType: 'thrust',
      trackUntilFrame: 22,
      turnRateDegPerSec: 240,
      hitstopFrames: 8,
      playerHitstunFrames: 20,
      playerBlockstunFrames: 14,
      guardStaminaDamage: 30,
      knockbackMeters: 0.6,
    }),
    pattern({
      id: 'pat_fs_gk_bash',
      name: 'Shield Bash',
      totalFrames: 54,
      telegraphStart: 4,
      parryStart: 16,
      parryEnd: 22,
      activeStart: 20,
      activeEnd: 24,
      recoveryEnd: 53,
      damage: 45,
      poiseDamage: 40,
      motionType: 'thrust',
      trackUntilFrame: 12,
      turnRateDegPerSec: 360,
      hitstopFrames: 6,
      playerHitstunFrames: 16,
      playerBlockstunFrames: 18,
      guardStaminaDamage: 50,
      knockbackMeters: 1.0,
    }),
    pattern({
      id: 'pat_fs_gk_cleave',
      name: 'Overhead Cleave',
      totalFrames: 96,
      telegraphStart: 6,
      parryStart: 50,
      parryEnd: 56,
      activeStart: 54,
      activeEnd: 59,
      recoveryEnd: 95,
      damage: 120,
      poiseDamage: 50,
      motionType: 'vertical_slam',
      trackUntilFrame: 40,
      turnRateDegPerSec: 180,
      hitstopFrames: 12,
      playerHitstunFrames: 30,
      playerBlockstunFrames: 20,
      guardStaminaDamage: 60,
      knockbackMeters: 1.4,
    }),
  ];
}

/** Hollow Brute: legacy (pre-v3) patterns on purpose, for comparison; v3 hurtboxes with a weak head. */
function bruteHurtboxes() {
  return [
    createHurtbox({ id: 'hurt_fs_brute_body', name: 'Body' }),
    createHurtbox({ id: 'hurt_fs_brute_head', name: 'Head (weak point)', shape: 'sphere', position: [0, 1.62, 0.05], scale: [0.2, 0.2, 0.2], damageMultiplier: 1.5 }),
  ];
}

function brutePatterns(): EnemyAttackPattern[] {
  return [
    pattern({
      id: 'pat_fs_brute_swing',
      name: 'Wide Swing',
      totalFrames: 80,
      telegraphStart: 8,
      parryStart: 36,
      parryEnd: 44,
      activeStart: 40,
      activeEnd: 46,
      recoveryEnd: 79,
      damage: 70,
      poiseDamage: 30,
      motionType: 'horizontal_slash',
    }),
    pattern({
      id: 'pat_fs_brute_stomp',
      name: 'Stomp',
      totalFrames: 60,
      telegraphStart: 6,
      parryStart: 22,
      parryEnd: 28,
      activeStart: 26,
      activeEnd: 30,
      recoveryEnd: 59,
      damage: 55,
      poiseDamage: 35,
      motionType: 'vertical_slam',
    }),
  ];
}

export function buildShowcaseEnemies(): EnemyProfile[] {
  return [
    createEnemy({
      id: 'enm_fs_gate_knight',
      name: 'Gate Knight',
      tier: 'elite',
      maxHp: 1100,
      maxPoise: 90,
      poiseRegenPerSec: 20,
      defense: 35,
      attackCadenceSec: 2.6,
      attackDamage: 80,
      description: 'v3 패턴 예제: 판정 8f 전에 추적을 멈추고, 공격마다 히트스톱·플레이어 경직·가드 스태미나·넉백이 다르다.',
      color: '#a3e635',
      patterns: gateKnightPatterns(),
    }),
    createEnemy({
      id: 'enm_fs_brute',
      name: 'Hollow Brute',
      tier: 'mob',
      maxHp: 800,
      maxPoise: 60,
      poiseRegenPerSec: 12,
      defense: 15,
      attackCadenceSec: 3,
      attackDamage: 65,
      description: '허트박스 예제: 머리가 약점(피해 ×1.5). Heavy Cleaver·Rising Launcher·Finisher처럼 높게 들어가는 공격이 머리에 맞는다.',
      color: '#fb7185',
      patterns: brutePatterns(),
      hurtboxes: bruteHurtboxes(),
    }),
  ];
}

/** The Feel Showcase project: one weapon, the two showcase enemies + the four reference enemies. */
export function buildFeelShowcaseProject(): CombatProject {
  const weapon = buildShowcaseSword();
  const enemies = [...buildShowcaseEnemies(), ...buildEnemies()];
  return {
    version: PROJECT_SCHEMA_VERSION,
    name: 'Feel Showcase',
    weapons: [weapon],
    enemies,
    // Guard: 60% of the guard-stamina damage is absorbed, 10% chip, raised 4 frames after the press.
    player: createPlayerStats({ guard: createGuardSettings({ stabilityPct: 60, chipDamagePct: 10, startupFrames: 4 }) }),
    activeWeaponId: weapon.id,
    activeMoveId: weapon.moves[0].id,
    activeEnemyId: enemies[0].id,
  };
}
