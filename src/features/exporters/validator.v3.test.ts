import { describe, expect, it } from 'vitest';
import type { CombatProject, MoveData } from '../../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../../types/combat';
import {
  createComboLink,
  createEnemy,
  createEnemyPattern,
  createFeedbackCue,
  createHitReaction,
  createHitstopSettings,
  createMove,
  createPlayerStats,
  createRoute,
  createWeapon,
  createWindow,
} from '../../lib/factories';
import { PROJECT_PRESETS } from '../../data/presets/defaultPresets';
import {
  ALL_ISSUE_CODE_LABELS,
  V3_ISSUE_CODE_LABELS,
  issueCategory,
  issueCodeLabel,
  moveUsesFeelV3,
  validateMoveFeel,
  validateProject,
  type V3IssueCode,
  type ValidationIssue,
} from './validator';

/** Clean project (same shape as src/test/validator.codes.test.ts): 3 linked attacks + 1 move on a 2nd weapon. */
function clean(): CombatProject {
  const a = createMove({ id: 'mv_a', name: 'A', staminaCost: 15 });
  const b = createMove({ id: 'mv_b', name: 'B', staminaCost: 16 });
  const c = createMove({ id: 'mv_c', name: 'C', staminaCost: 17 });
  a.nextCombos = [{ ...createComboLink('mv_b', 'light'), id: 'lnk_ab' }];
  b.nextCombos = [{ ...createComboLink('mv_c', 'light'), id: 'lnk_bc' }];
  const w1 = createWeapon({ id: 'wpn_1', name: 'W1', moves: [a, b, c], comboRoutes: [{ ...createRoute('ABC', ['mv_a', 'mv_b', 'mv_c']), id: 'rt_abc' }] });
  const w2 = createWeapon({ id: 'wpn_2', name: 'W2', moves: [createMove({ id: 'mv_x', name: 'X' })], comboRoutes: [] });
  return {
    version: PROJECT_SCHEMA_VERSION,
    name: 'Clean',
    weapons: [w1, w2],
    enemies: [createEnemy({ id: 'enm_1' })],
    player: createPlayerStats({ maxStamina: 120 }),
    activeWeaponId: 'wpn_1',
    activeMoveId: 'mv_a',
    activeEnemyId: 'enm_1',
  };
}
const mv = (p: CombatProject, id: string) => p.weapons.flatMap((w) => w.moves).find((m) => m.id === id)!;
const codes = (p: CombatProject) => validateProject(p).map((i) => i.code);
const find = (p: CombatProject, code: V3IssueCode) => validateProject(p).filter((i) => i.code === code);
/** Opt the move into v3 (authored hitstop identical to the legacy value: no behaviour change). */
const optIn = (m: MoveData) => {
  m.hitstop = createHitstopSettings(m, { shakeAmplitude: 0 });
};

/** One crafted mutation per v3 code + the expected severity / target. */
const CASES: Record<V3IssueCode, { make: (p: CombatProject) => void; severity: string; target?: Partial<ValidationIssue> }> = {
  FEEL_VALUE_OUT_OF_RANGE: { make: (p) => (mv(p, 'mv_a').hitstop = { ...createHitstopSettings(mv(p, 'mv_a')), attackerFrames: 90 }), severity: 'warning', target: { moveId: 'mv_a', targetKind: 'move' } },
  FEEL_RANGE_OUT_OF_MOVE: {
    make: (p) => (mv(p, 'mv_a').animSpeed = [{ id: 'as_1', startFrame: 30, endFrame: 45, rate: 0.5 }]),
    severity: 'error',
    target: { moveId: 'mv_a', targetKind: 'animSpeed', targetId: 'as_1' },
  },
  ANIM_SPEED_OVERLAP: {
    make: (p) =>
      (mv(p, 'mv_a').animSpeed = [
        { id: 'as_1', startFrame: 0, endFrame: 10, rate: 0.5 },
        { id: 'as_2', startFrame: 8, endFrame: 14, rate: 2 },
      ]),
    severity: 'error',
    target: { moveId: 'mv_a', targetKind: 'animSpeed', targetId: 'as_2' },
  },
  CUE_HITBOX_MISSING: {
    make: (p) => (mv(p, 'mv_a').feedbackCues = [{ ...createFeedbackCue({ type: 'sfx_impact', frame: 12 }), id: 'cue_1', trigger: 'on_hit', hitboxId: 'hb_gone' }]),
    severity: 'error',
    target: { moveId: 'mv_a', targetKind: 'cue', targetId: 'cue_1' },
  },
  CONDITION_NEVER_SATISFIED: {
    make: (p) => {
      const m = mv(p, 'mv_a');
      m.windows = m.windows.map((w) => (w.type === 'attack_cancel' ? { ...w, id: 'win_ac', startFrame: 4, endFrame: 10, condition: 'on_hit' as const } : w));
    },
    severity: 'error',
    target: { moveId: 'mv_a', targetKind: 'window', targetId: 'win_ac' },
  },
  CANCEL_BEFORE_CONTACT: {
    make: (p) => {
      const m = mv(p, 'mv_a');
      m.windows = m.windows.map((w) => (w.type === 'attack_cancel' ? { ...w, id: 'win_ac', startFrame: 10, endFrame: 39, condition: 'on_hit' as const } : w));
    },
    severity: 'warning',
    target: { moveId: 'mv_a', targetKind: 'window', targetId: 'win_ac' },
  },
  CHARGE_HOLD_NOT_IN_STARTUP: {
    make: (p) => (mv(p, 'mv_a').charge = { holdFrame: 14, maxHoldFrames: 60, damageScaleMax: 1.8, poiseScaleMax: 1.6, staminaPerSec: 10 }),
    severity: 'warning',
    target: { moveId: 'mv_a', targetKind: 'move' },
  },
  TARGETING_ORDER: {
    make: (p) => (mv(p, 'mv_a').targeting = { turnRateDegPerSec: 360, trackUntilFrame: 10, warp: { startFrame: 0, endFrame: 8, maxMeters: 1, stopDistance: 1.2 } }),
    severity: 'warning',
    target: { moveId: 'mv_a', targetKind: 'move' },
  },
  MINUS_ON_HIT: {
    make: (p) => {
      const m = mv(p, 'mv_x'); // no links, cancels open at 28 / 30 → remove them
      m.windows = m.windows.filter((w) => w.type !== 'attack_cancel' && w.type !== 'dodge_cancel');
      m.hitReaction = createHitReaction({ hitstunFrames: 10 });
    },
    severity: 'info',
    target: { moveId: 'mv_x', targetKind: 'move' },
  },
  HIT_CONFIRM_TIGHT: {
    make: (p) => {
      const m = mv(p, 'mv_a');
      m.windows = m.windows.map((w) => (w.type === 'attack_cancel' ? { ...w, startFrame: 14, endFrame: 18, condition: 'on_hit' as const } : w));
    },
    severity: 'warning',
    target: { moveId: 'mv_a', targetKind: 'move' },
  },
  ACTIVE_TOO_SHORT_30FPS: {
    make: (p) => {
      const m = mv(p, 'mv_a');
      optIn(m);
      m.windows = m.windows.map((w) => (w.type === 'active' ? { ...w, startFrame: 12, endFrame: 12 } : w));
      m.hitboxes[0] = { ...m.hitboxes[0], startFrame: 12, endFrame: 12 };
    },
    severity: 'warning',
  },
  IMPACT_CUE_ON_WHIFF: {
    make: (p) => (mv(p, 'mv_a').feedbackCues = [{ ...createFeedbackCue({ type: 'sfx_impact', frame: 12 }), id: 'cue_1', trigger: 'frame' }]),
    severity: 'warning',
    target: { moveId: 'mv_a', targetKind: 'cue', targetId: 'cue_1' },
  },
  HEAVY_NO_HITSTOP: {
    make: (p) => {
      const m = mv(p, 'mv_c');
      m.baseDamage = 120;
      m.hitstopFrames = 0;
      m.hitReaction = createHitReaction({ type: 'stagger' });
    },
    severity: 'warning',
    target: { moveId: 'mv_c', targetKind: 'move' },
  },
  GUARD_OUT_OF_RANGE: { make: (p) => (p.player.guard = { stabilityPct: 140, chipDamagePct: 10, startupFrames: 4 }), severity: 'error', target: { targetKind: 'player' } },
  HURTBOX_INVALID: {
    make: (p) =>
      (p.enemies[0].hurtboxes = [{ id: 'hurt_1', name: 'Body', shape: 'capsule', position: [0, 0.9, 0], rotation: [0, 0, 0], scale: [0, 1.1, 0.35], damageMultiplier: 1 }]),
    severity: 'error',
    target: { targetKind: 'hurtbox', targetId: 'hurt_1', enemyId: 'enm_1' },
  },
  HURTBOX_SCALE_CLAMPED: {
    make: (p) =>
      (mv(p, 'mv_a').hurtboxWindows = [
        { id: 'hbw_1', startFrame: 0, endFrame: 20, heightScale: 0.4, radiusScale: 1 },
        { id: 'hbw_2', startFrame: 5, endFrame: 15, heightScale: 0.4, radiusScale: 1 },
      ]),
    severity: 'warning',
    target: { moveId: 'mv_a', targetKind: 'hurtboxWindow', targetId: 'hbw_2' },
  },
  PATTERN_TRACKS_DURING_HIT: {
    make: (p) => (p.enemies[0].patterns = [{ ...createEnemyPattern({ id: 'pat_1', activeStart: 30, activeEnd: 34, recoveryEnd: 50, trackUntilFrame: 32 }) }]),
    severity: 'warning',
    target: { targetKind: 'enemy', targetId: 'pat_1', enemyId: 'enm_1' },
  },
};

describe('validator v3 rules', () => {
  it('the case table covers every v3 code and every code has a label + category', () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(V3_ISSUE_CODE_LABELS).sort());
    for (const code of Object.keys(ALL_ISSUE_CODE_LABELS) as V3IssueCode[]) {
      expect(issueCodeLabel(code).length).toBeGreaterThan(1);
      expect(issueCategory(code)).toMatch(/^(frames|combo|feel|data|enemy)$/);
    }
  });

  it('the clean fixture has no issue at all', () => {
    expect(validateProject(clean())).toEqual([]);
  });

  for (const [code, c] of Object.entries(CASES) as [V3IssueCode, (typeof CASES)[V3IssueCode]][]) {
    it(`${code} fires with severity ${c.severity} and a navigable target`, () => {
      const p = clean();
      c.make(p);
      const hit = find(p, code);
      expect(hit.length).toBeGreaterThanOrEqual(1);
      expect(hit[0].severity).toBe(c.severity);
      expect(hit[0].message).toMatch(/[가-힣]/);
      if (c.target) expect(hit[0]).toMatchObject(c.target);
    });
  }
});

describe('validator v3 rules: do NOT fire', () => {
  it('presets: zero issues of any kind (legacy result unchanged)', () => {
    for (const preset of PROJECT_PRESETS) expect(validateProject(preset.build())).toEqual([]);
  });

  it('legacy moves are never linted by the feel rules (impact cue on frame, heavy without hitstop, 1-frame active)', () => {
    const p = clean();
    const m = mv(p, 'mv_c');
    m.baseDamage = 120;
    m.hitstopFrames = 0;
    m.feedbackCues = [createFeedbackCue({ type: 'sfx_impact', frame: 12 })];
    m.windows = m.windows.map((w) => (w.type === 'active' ? { ...w, startFrame: 12, endFrame: 12 } : w));
    m.hitboxes[0] = { ...m.hitboxes[0], startFrame: 12, endFrame: 12 };
    expect(moveUsesFeelV3(m)).toBe(false);
    const got = codes(p);
    for (const code of ['IMPACT_CUE_ON_WHIFF', 'HEAVY_NO_HITSTOP', 'ACTIVE_TOO_SHORT_30FPS']) expect(got).not.toContain(code);
  });

  it('valid v3 data stays silent', () => {
    const p = clean();
    const a = mv(p, 'mv_a');
    a.hitstop = createHitstopSettings(a);
    a.hitReaction = createHitReaction({ hitstunFrames: 30 });
    a.animSpeed = [
      { id: 'as_1', startFrame: 0, endFrame: 5, rate: 0.5 },
      { id: 'as_2', startFrame: 6, endFrame: 11, rate: 2 },
    ];
    a.charge = { holdFrame: 6, maxHoldFrames: 60, damageScaleMax: 1.8, poiseScaleMax: 1.6, staminaPerSec: 10 };
    a.targeting = { turnRateDegPerSec: 360, trackUntilFrame: 10, warp: { startFrame: 0, endFrame: 10, maxMeters: 3, stopDistance: 1.2 } };
    a.hurtboxWindows = [{ id: 'hbw_1', startFrame: 0, endFrame: 11, heightScale: 0.5, radiusScale: 1 }];
    a.feedbackCues = [{ ...createFeedbackCue({ type: 'sfx_impact', frame: 12 }), trigger: 'on_hit', hitboxId: a.hitboxes[0].id }];
    a.windows = a.windows.map((w) => (w.type === 'attack_cancel' ? { ...w, startFrame: 18, endFrame: 39, condition: 'on_hit' as const } : w));
    p.player.guard = { stabilityPct: 50, chipDamagePct: 10, startupFrames: 4 };
    p.feelOptions = { shakeScale: 1, flashScale: 1, hitstopScale: 1, rumbleScale: 1, slowMoScale: 1 };
    p.enemies[0].patterns = [createEnemyPattern({ activeStart: 30, activeEnd: 34, recoveryEnd: 50, trackUntilFrame: 20 })];
    expect(validateProject(p)).toEqual([]);
  });

  it('on-whiff conditions on a move that cannot hit are fine; on-hit ones are not', () => {
    const p = clean();
    const roll = mv(p, 'mv_x');
    roll.hitboxes = [];
    roll.windows = [createWindow('recovery', 0, 39), { ...createWindow('attack_cancel', 20, 39), condition: 'on_whiff' }];
    roll.baseDamage = 0;
    expect(codes(p)).not.toContain('CONDITION_NEVER_SATISFIED');
    roll.windows[1].condition = 'on_hit';
    expect(codes(p)).toContain('CONDITION_NEVER_SATISFIED');
  });

  it('a link whose own condition contradicts its window is never usable', () => {
    const p = clean();
    const a = mv(p, 'mv_a');
    a.windows = a.windows.map((w) => (w.type === 'attack_cancel' ? { ...w, condition: 'on_whiff' as const } : w));
    a.nextCombos[0].condition = 'on_hit';
    const hit = find(p, 'CONDITION_NEVER_SATISFIED').filter((i) => i.targetKind === 'link');
    expect(hit).toHaveLength(1);
    expect(hit[0].targetId).toBe('lnk_ab');
  });

  it('MINUS_ON_HIT stays quiet when a cancel follows the hit or the move is plus', () => {
    const p = clean();
    const m = mv(p, 'mv_a'); // has cancels after the hit
    m.hitReaction = createHitReaction({ hitstunFrames: 5 });
    expect(codes(p)).not.toContain('MINUS_ON_HIT');
    const x = mv(p, 'mv_x');
    x.windows = x.windows.filter((w) => w.type !== 'attack_cancel' && w.type !== 'dodge_cancel');
    x.hitReaction = createHitReaction({ hitstunFrames: 40 });
    expect(codes(p)).not.toContain('MINUS_ON_HIT');
  });

  it('HIT_CONFIRM_TIGHT uses the human reaction option', () => {
    const p = clean();
    const m = mv(p, 'mv_a');
    m.windows = m.windows.map((w) => (w.type === 'attack_cancel' ? { ...w, startFrame: 14, endFrame: 18, condition: 'on_hit' as const } : w));
    // window = 4 (hitstop) + (18 − 12) = 10 ticks
    expect(validateProject(p, { humanReactionFrames: 10 }).map((i) => i.code)).not.toContain('HIT_CONFIRM_TIGHT');
    expect(validateProject(p, { humanReactionFrames: 11 }).map((i) => i.code)).toContain('HIT_CONFIRM_TIGHT');
  });

  it('validateMoveFeel never hangs on a broken length', () => {
    const m = createMove({ totalFrames: Number.NaN });
    m.hitstop = createHitstopSettings({ hitstopFrames: 4 });
    expect(Array.isArray(validateMoveFeel(m, { damageMedian: 0, poiseMedian: 0, humanReactionFrames: 13 }))).toBe(true);
  });

  it('stays fast on a 25-move project with v3 data on every move', () => {
    const p = clean();
    const moves: MoveData[] = [];
    for (let i = 0; i < 25; i++) {
      const m = createMove({ name: `M${i}` });
      m.hitstop = createHitstopSettings(m);
      m.hitReaction = createHitReaction();
      m.windows = m.windows.map((w) => (w.type === 'attack_cancel' ? { ...w, condition: 'on_hit' as const } : w));
      m.feedbackCues = [createFeedbackCue({ type: 'sfx_impact', frame: 12 })];
      moves.push(m);
    }
    p.weapons[0].moves.push(...moves);
    const t0 = performance.now();
    for (let k = 0; k < 10; k++) validateProject(p);
    expect((performance.now() - t0) / 10).toBeLessThan(40);
  });
});
