import { describe, expect, it } from 'vitest';
import type { MoveData } from '../../types/combat';
import { getPresetById } from './defaultPresets';
import { FS, buildFeelShowcaseProject } from './feelShowcase';
import { validateProject } from '../../features/exporters/validator';
import { runChecklist } from '../../features/lab/checklist';
import { classifyLink, computeFrameAdvantage, computeHitConfirm } from '../../lib/frameAdvantage';
import { predictContacts } from '../../lib/feelTimeline';
import { parseProjectJSON, serializeProject } from '../../lib/projectIO';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../../lib/feelDefaults';
import { computeRouteStats } from '../../lib/combatMath';
import { proceduralResponseFrame } from '../../features/viewport3d/motionProbes';

const project = buildFeelShowcaseProject();
const weapon = project.weapons[0];
const moves = weapon.moves;
const move = (id: string): MoveData => moves.find((m) => m.id === id)!;
const attacks = moves.filter((m) => m.hitboxes.length > 0);
const cues = moves.flatMap((m) => m.feedbackCues ?? []);
const links = moves.flatMap((m) => m.nextCombos);
const windows = moves.flatMap((m) => m.windows);

function link(from: string, to: string, input?: string) {
  const l = move(from).nextCombos.find((x) => x.targetMoveId === to && (input === undefined || x.input === input));
  if (!l) throw new Error(`no link ${from} -> ${to}`);
  return classifyLink(move(from), l, move(to));
}

describe('feel_showcase preset', () => {
  it('is registered before blank_project and builds deterministically', () => {
    const preset = getPresetById('feel_showcase')!;
    expect(preset.name).toBe('Feel Showcase');
    expect(JSON.stringify(preset.build())).toBe(JSON.stringify(preset.build()));
    expect(JSON.stringify(preset.build())).toBe(JSON.stringify(project));
    expect(project.activeWeaponId).toBe('wpn_fs_longsword');
    expect(project.activeMoveId).toBe(FS.l1);
    expect(project.activeEnemyId).toBe('enm_fs_gate_knight');
  });

  it('validates with no issue at all (incl. info) and passes the Lab checklist on every move', () => {
    expect(validateProject(project)).toEqual([]);
    // responseFrame = the procedural rig's first visible pose change (what the Lab passes in the Studio)
    for (const m of moves) expect(runChecklist({ move: m, weaponMoves: moves, weaponId: weapon.id, responseFrame: proceduralResponseFrame(m) }), m.name).toEqual([]);
  });

  it('round-trips export → import byte-identical (no warnings, no migration)', () => {
    const json = serializeProject(project);
    const back = parseProjectJSON(json);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.warnings).toEqual([]);
    expect(back.migratedFrom).toBeUndefined();
    expect(serializeProject(back.project)).toBe(json);
  });

  it('uses every v3 feature at least once', () => {
    // moves
    expect(attacks.every((m) => m.hitstop && m.hitReaction && m.description)).toBe(true);
    expect(new Set(attacks.map((m) => m.hitstop!.mode))).toEqual(new Set(['freeze', 'slow']));
    expect(attacks.some((m) => m.hitstop!.attackerFrames !== m.hitstop!.victimFrames)).toBe(true);
    expect(attacks.some((m) => m.hitstop!.shakeAmplitude > 0 && m.hitstop!.attackerShakeAmplitude > 0)).toBe(true);
    expect(new Set(attacks.map((m) => m.hitReaction!.type))).toEqual(new Set(['flinch', 'stagger', 'launch', 'knockdown']));
    expect(moves.some((m) => (m.animSpeed?.length ?? 0) >= 3)).toBe(true);
    expect(moves.some((m) => m.charge)).toBe(true);
    expect(moves.some((m) => m.inputBufferFrames !== undefined)).toBe(true);
    expect(moves.some((m) => m.targeting?.warp)).toBe(true);
    expect(moves.some((m) => (m.hurtboxWindows?.length ?? 0) > 0)).toBe(true);
    // windows & links
    expect(windows.some((w) => w.condition === 'on_hit')).toBe(true);
    expect(windows.some((w) => w.type === 'move_cancel')).toBe(true);
    expect(windows.some((w) => w.type === 'jump_cancel')).toBe(true);
    expect(links.some((l) => l.condition === 'on_hit')).toBe(true);
    expect(links.some((l) => (l.blendFrames ?? 0) > 0)).toBe(true);
    expect(links.some((l) => l.direction && l.direction !== 'any')).toBe(true);
    // cues
    for (const t of ['on_hit', 'on_block', 'on_whiff', 'frame'] as const) expect(cues.some((c) => (c.trigger ?? 'frame') === t), t).toBe(true);
    for (const t of ['rumble', 'hit_flash', 'screen_flash', 'fov_kick', 'slow_mo'] as const) expect(cues.some((c) => c.type === t), t).toBe(true);
    expect(cues.some((c) => c.delayFrames !== undefined && c.delayFrames > 0)).toBe(true);
    expect(cues.some((c) => c.type === 'hit_flash' && c.color)).toBe(true);
    expect(cues.some((c) => c.type === 'fov_kick' && c.fovDeg)).toBe(true);
    expect(cues.some((c) => c.type === 'slow_mo' && c.timeScale)).toBe(true);
    const multi = moves.find((m) => m.hitboxes.length > 1)!;
    expect(new Set((multi.feedbackCues ?? []).map((c) => c.hitboxId).filter(Boolean)).size).toBe(multi.hitboxes.length);
    // enemies / player
    const knight = project.enemies.find((e) => e.id === 'enm_fs_gate_knight')!;
    const v3PatternKeys = ['trackUntilFrame', 'turnRateDegPerSec', 'hitstopFrames', 'playerHitstunFrames', 'playerBlockstunFrames', 'guardStaminaDamage', 'knockbackMeters'] as const;
    for (const p of knight.patterns!) for (const k of v3PatternKeys) expect(p[k], `${p.name}.${k}`).toBeDefined();
    const brute = project.enemies.find((e) => e.id === 'enm_fs_brute')!;
    expect(brute.hurtboxes!.some((h) => h.damageMultiplier > 1)).toBe(true);
    expect(project.player.guard).toEqual({ stabilityPct: 60, chipDamagePct: 10, startupFrames: 4 });
    expect(project.feelOptions).toBeUndefined();
  });

  it('light chain: hitstop escalates, flinch → flinch → stagger, hit-confirmable true combos', () => {
    const chain = [FS.l1, FS.l2, FS.l3].map(move);
    expect(chain.map((m) => m.hitstop!.attackerFrames)).toEqual([4, 6, 10]);
    expect(chain.map((m) => m.hitReaction!.type)).toEqual(['flinch', 'flinch', 'stagger']);
    expect(link(FS.l1, FS.l2)).toMatchObject({ kind: 'true_combo', onlyOnHit: true, gapFrames: -2 });
    expect(link(FS.l2, FS.l3)).toMatchObject({ kind: 'true_combo', onlyOnHit: true, gapFrames: -2 });
    expect(link(FS.l2, FS.launcher)).toMatchObject({ kind: 'true_combo', onlyOnHit: false, gapFrames: -1 });
    expect(link(FS.l3, FS.finisher)).toMatchObject({ kind: 'true_combo', onlyOnHit: true });
    expect(link(FS.l3, FS.whirl)).toMatchObject({ kind: 'true_combo', onlyOnHit: true });
    expect(link(FS.launcher, FS.finisher)).toMatchObject({ kind: 'true_combo', onlyOnHit: true });
    expect(link(FS.lunge, FS.l2)).toMatchObject({ kind: 'true_combo' });
    expect(link(FS.slide, FS.l2)).toMatchObject({ kind: 'true_combo', onlyOnHit: true });
    // the heavy after a light is a read, not a combo
    expect(link(FS.l2, FS.heavy, 'heavy').kind).toBe('link_gap');
    for (const m of [...chain, move(FS.launcher), move(FS.slide)]) {
      const hc = computeHitConfirm(m);
      expect(hc.hitOnlyWindowTicks!, m.name).toBeGreaterThanOrEqual(DEFAULT_HUMAN_REACTION_FRAMES + 5);
    }
  });

  it('frame advantage table (hit / hit after cancel / block / block after cancel)', () => {
    const table = Object.fromEntries(
      attacks.map((m) => {
        const a = computeFrameAdvantage(m);
        return [m.name, [a.onHit!.advantage, a.onHit!.advantageOnCancel, a.onBlock!.advantage, a.onBlock!.advantageOnCancel]];
      }),
    );
    expect(table).toEqual({
      'Light 1': [-9, 12, -14, 0],
      'Light 2': [-11, 15, -18, 8],
      'Light 3': [-5, 27, -21, -1],
      'Heavy Cleaver': [-11, 13, -29, -5],
      'Rising Launcher': [5, 35, -23, -3],
      'Finisher: Ground Breaker': [7, 31, -25, -1],
      // slow hitstop (0.25×): the attacker clock gains 1 frame during its 6-tick stop (feelTimeline / Duel clock)
      'Whirl Slash': [-14, 8, -22, 0],
      'Charged Thrust': [-13, 9, -23, -1],
      Lunge: [-15, 16, -25, 6],
      'Slide Cut': [-8, 20, -22, -2],
    });
  });

  it('cue hints sit on the predicted contact / whiff frame and impact cues never fire on a whiff', () => {
    for (const m of attacks) {
      const contacts = predictContacts(m);
      for (const c of m.feedbackCues ?? []) {
        if (['sfx_impact', 'vfx_spark', 'hit_flash'].includes(c.type)) expect(c.trigger === 'on_hit' || c.trigger === 'on_block', `${m.name} ${c.id}`).toBe(true);
        if (c.trigger === 'on_hit' || c.trigger === 'on_block') {
          const f = c.hitboxId ? contacts.find((x) => x.hitboxId === c.hitboxId)!.frame : contacts[0].frame;
          expect(c.frame, c.id).toBe(f);
        }
      }
    }
  });

  it('combo routes are valid and the duel entry moves are the chain / heavy / dodge', () => {
    for (const r of weapon.comboRoutes) expect(computeRouteStats(weapon, r.moveIds).valid, r.name).toBe(true);
    expect(weapon.comboRoutes[0].moveIds[0]).toBe(FS.l1);
    expect(move(FS.l1).nextCombos.find((l) => l.input === 'heavy')!.targetMoveId).toBe(FS.heavy);
    expect(move(FS.l1).nextCombos.find((l) => l.input === 'dodge')!.targetMoveId).toBe(FS.step);
    expect(move(FS.step).motionType).toBe('dodge');
  });
});
