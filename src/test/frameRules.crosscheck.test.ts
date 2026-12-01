/**
 * Frame-rule cross-check (Phase 4-2, worker F): the three implementations of "when can the victim
 * act again / does the follow-up hit before that" must tell the same story, tick for tick:
 *
 *   lib/frameAdvantage  (`classifyLink`, `computeFrameAdvantage`) — inspector badges, combo route
 *                        panel, Balance Sim route table, validator / Lab checklist
 *   lib/feelTimeline    (`buildFeelTimeline` → `contacts[i].victimActionableTick`) — Studio playback
 *   features/duel       (`duelEngine`, authored reaction path) — what the Duel actually does
 *
 * Contract (docs/ARCHITECTURE.md §11.2): contact on tick T; the victim is in hitstop on
 * T..T+Nv, in hit/blockstun on the next S ticks and first able to act on tick T+Nv+S+1. A follow-up
 * whose contact tick is < T+Nv+S+1 is a TRUE COMBO (gap ≤ 0).
 *
 * Every tick below is relative to the source contact tick T (= 0).
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ComboLink, EnemyProfile, HitstopSettings, MoveData } from '../types/combat';
import {
  createEnemy,
  createEnemyPattern,
  createHitReaction,
  createHitbox,
  createHitstopSettings,
  createMove,
  createPlayerStats,
  createWeapon,
  createWindow,
} from '../lib/factories';
import { classifyLink, computeFrameAdvantage } from '../lib/frameAdvantage';
import { buildFeelTimeline, predictContacts, tickAtMoveFrame } from '../lib/feelTimeline';
import { type DuelEngine, createDuel, getPlayerMove, stepDuel } from '../features/duel/duelEngine';
import { buildFeelShowcaseProject, FS } from '../data/presets/feelShowcase';
import { createDefaultProject } from '../data/presets/defaultPresets';

// ----------------------------------------------------------------------------- fixtures

/** Wide box in front of the player: reaches a target 1.4 m ahead and the flanks of a 1 : N line. */
const sweep = (id: string, start: number, end: number) =>
  createHitbox({ id, name: 'Sweep', shape: 'box', startFrame: start, endFrame: end, position: [0, 1.0, 1.3], rotation: [0, 0, 0], scale: [3.2, 1.0, 1.2] });

interface Case {
  na: number;
  nv: number;
  mode: 'freeze' | 'slow';
  slowScale?: number;
  stun: number;
  block: number;
  /** First frame of the source's attack_cancel window. */
  cancel: number;
  /** Target's first hitbox frame (G). */
  g: number;
}

const SRC_CONTACT = 8;

function source(c: Case): MoveData {
  const hitstop: HitstopSettings = createHitstopSettings({ hitstopFrames: 0 }, { attackerFrames: c.na, victimFrames: c.nv, mode: c.mode, slowScale: c.slowScale ?? 0.25 });
  return createMove({
    id: 'src',
    name: 'Source',
    totalFrames: 40,
    baseDamage: 10,
    poiseDamage: 0,
    staminaCost: 0,
    hitstopFrames: 0,
    knockback: [0, 0, 0],
    windows: [createWindow('startup', 0, 7), createWindow('active', 8, 10), createWindow('recovery', 11, 39), createWindow('attack_cancel', c.cancel, 36)],
    hitboxes: [sweep('hb_src', SRC_CONTACT, 10)],
    nextCombos: [{ id: 'lk', targetMoveId: 'tgt', input: 'light' }],
    hitstop,
    hitReaction: createHitReaction({ type: 'flinch', hitstunFrames: c.stun, blockstunFrames: c.block, knockbackMeters: 0 }),
  });
}

function target(c: Case): MoveData {
  return createMove({
    id: 'tgt',
    name: 'Target',
    totalFrames: Math.max(40, c.g + 20),
    baseDamage: 10,
    poiseDamage: 0,
    staminaCost: 0,
    hitstopFrames: 0,
    knockback: [0, 0, 0],
    windows: [createWindow('active', c.g, c.g + 2), createWindow('recovery', c.g + 3, Math.max(39, c.g + 19))],
    hitboxes: [sweep('hb_tgt', c.g, c.g + 2)],
    nextCombos: [],
    hitReaction: createHitReaction({ type: 'flinch', hitstunFrames: 10, blockstunFrames: 6, knockbackMeters: 0 }),
  });
}

function enemy(): EnemyProfile {
  return createEnemy({
    id: 'enm_x',
    name: 'Dummy',
    tier: 'mob',
    maxHp: 1e6,
    maxPoise: 1e6,
    poiseRegenPerSec: 0,
    defense: 0,
    attackCadenceSec: 2,
    attackDamage: 0,
    patterns: [createEnemyPattern({ id: 'pat', name: 'Swing', totalFrames: 60, telegraphStart: 5, parryStart: 20, parryEnd: 27, activeStart: 24, activeEnd: 29, recoveryEnd: 59, damage: 0, poiseDamage: 0 })],
  });
}

/** The enemies in a row 1.4 m in front of the player, facing it (same as duelEngine.multi.test). */
function lineUp(d: DuelEngine): void {
  const xs = [0, -0.9, 0.9];
  d.state.enemies.forEach((e, i) => {
    e.x = xs[i];
    e.z = 1.4;
    e.yaw = Math.atan2(-e.x, -e.z);
  });
}

interface DuelProbe {
  /** Absolute tick of the source contact. */
  contact: number;
  /** Ticks rel. to the contact. */
  targetStart: number | null;
  targetContact: number | null;
  /** First tick the enemy is out of its reaction (source only, no follow-up). */
  enemyFree: number;
  /** Combo counter of E1 right after the second contact. */
  comboAtSecondHit: number | null;
  /** Hits (or blocks) on every enemy at the first contact (1 : N). */
  victims: number;
}

/**
 * Runs the Duel twice with the same fixture: (A) the source alone → first tick the enemy leaves its
 * reaction; (B) source → buffered link into the target → target start / contact ticks, combo count.
 */
function probeDuel(c: Case, opts: { blocked?: boolean; enemyCount?: number } = {}): DuelProbe {
  const run = (follow: boolean) => {
    const src = source(c);
    const tgt = target(c);
    const weapon = createWeapon({ id: 'wpn_x', moves: [src, tgt], comboRoutes: [{ id: 'r', name: 'r', moveIds: ['src', 'tgt'] }] });
    const d = createDuel({
      weapon,
      enemy: enemy(),
      player: createPlayerStats(),
      seed: 1,
      startDistance: 1.4,
      initialEnemyWait: 1e6,
      enemyCount: opts.enemyCount ?? 1,
      lab: { passiveEnemy: true, enemyGuards: !!opts.blocked },
    });
    lineUp(d);
    const landed = () => d.state.stats.hitsLanded + d.state.stats.enemyBlocks;
    let contact = -1;
    let victims = 0;
    let targetStart: number | null = null;
    let targetContact: number | null = null;
    let enemyFree = -1;
    let comboAtSecondHit: number | null = null;
    for (let i = 0; i < 260; i++) {
      const t = d.state.frame;
      const before = landed();
      const inTarget = getPlayerMove(d)?.move.id === 'tgt';
      stepDuel(d, t === 0 ? { light: true } : follow && contact >= 0 && !inTarget && targetStart === null ? { light: true } : {});
      const pm = getPlayerMove(d);
      if (contact < 0 && landed() > before) {
        contact = t;
        victims = landed() - before;
      } else if (contact >= 0 && targetContact === null && landed() > before && pm?.move.id === 'tgt') {
        targetContact = t - contact;
        comboAtSecondHit = d.state.enemy.combo?.count ?? 0;
      }
      if (targetStart === null && pm?.move.id === 'tgt') {
        expect(pm.frame).toBe(0);
        targetStart = t - contact;
      }
      if (!follow && contact >= 0 && enemyFree < 0 && t > contact && d.state.enemy.ai.kind !== 'reaction') enemyFree = t - contact;
    }
    return { contact, victims, targetStart, targetContact, enemyFree, comboAtSecondHit };
  };
  const a = run(false);
  const b = run(true);
  expect(a.contact, 'source connects').toBeGreaterThanOrEqual(0);
  expect(b.contact).toBe(a.contact);
  return { contact: a.contact, targetStart: b.targetStart, targetContact: b.targetContact, enemyFree: a.enemyFree, comboAtSecondHit: b.comboAtSecondHit, victims: a.victims };
}

/** Victim actionable tick of the source contact in the Studio feel timeline (relative to the contact). */
function timelineActionable(c: Case, blocked = false): number {
  const src = source(c);
  const tl = buildFeelTimeline(src, predictContacts(src, { blocked }));
  const k = tl.contacts[0];
  return k.victimActionableTick - k.tick;
}

/** Tick (rel. to the contact) at which the Studio timeline's attacker clock first shows source frame `frame`. */
function timelineFrameTick(c: Case, frame: number): number {
  const src = source(c);
  const tl = buildFeelTimeline(src, predictContacts(src));
  return tickAtMoveFrame(tl, frame) - tl.contacts[0].tick;
}

const link = (): ComboLink => ({ id: 'lk', targetMoveId: 'tgt', input: 'light' });

/** Target first-hit frame that puts the follow-up `want` ticks after the victim becomes actionable (gap = want). */
function gForGap(c: Omit<Case, 'g'>, want: number, blocked = false): number {
  const probe = classifyLink(source({ ...c, g: 10 }), link(), target({ ...c, g: 10 }), { blocked });
  // gap = (start + G) − actionable + 1
  return probe.victimActionableTick! - 1 + want - probe.targetStartTick!;
}

// ----------------------------------------------------------------------------- the grid

const HITSTOPS: Pick<Case, 'na' | 'nv' | 'mode' | 'slowScale'>[] = [
  { na: 0, nv: 0, mode: 'freeze' },
  { na: 4, nv: 4, mode: 'freeze' },
  { na: 6, nv: 10, mode: 'freeze' },
  { na: 9, nv: 5, mode: 'freeze' },
  { na: 6, nv: 8, mode: 'slow', slowScale: 0.25 },
  { na: 8, nv: 8, mode: 'slow', slowScale: 0.5 },
];
const STUNS = [8, 17];
const CANCELS = [9, 14];

function grid(blocked: boolean): Case[] {
  const out: Case[] = [];
  for (const hs of HITSTOPS)
    for (const stun of STUNS)
      for (const cancel of CANCELS)
        for (const want of [-1, 0, 1]) {
          const base = { ...hs, stun, block: Math.max(4, stun - 6), cancel };
          const g = gForGap(base, want, blocked);
          if (g >= 1) out.push({ ...base, g });
        }
  return out;
}

describe('frame rules: classifyLink == feelTimeline == Duel', () => {
  it.runIf(!!process.env.FRAME_DUMP)('dump (FRAME_DUMP=<file>)', () => {
    const out: string[] = [];
    for (const blocked of [false, true]) {
      const rows: string[] = [];
      for (const c of grid(blocked)) {
        const lib = classifyLink(source(c), link(), target(c), { blocked });
        const tl = timelineActionable(c, blocked);
        const duel = probeDuel(c, { blocked });
        const hs = `${c.mode === 'slow' ? `slow${c.slowScale}` : 'frz'} Na${c.na} Nv${c.nv}`;
        rows.push(
          `${blocked ? 'BLK' : 'HIT'} ${hs.padEnd(18)} S${blocked ? c.block : c.stun} c${c.cancel} G${c.g} | lib start ${lib.targetStartTick} hit ${lib.targetContactTick} act ${lib.victimActionableTick} gap ${lib.gapFrames} ${lib.kind} | tl act ${tl} | duel start ${duel.targetStart} hit ${duel.targetContact} free ${duel.enemyFree} combo ${duel.comboAtSecondHit}`,
        );
      }
      out.push(...rows);
    }
    writeFileSync(process.env.FRAME_DUMP!, out.join('\n'));
  });

  it('on hit: victim actionable tick, follow-up timing and the Duel combo counter agree', () => {
    const rows: string[] = [];
    const cases = grid(false);
    expect(cases.length).toBeGreaterThan(40);
    for (const c of cases) {
      const lib = classifyLink(source(c), link(), target(c));
      const adv = computeFrameAdvantage(source(c), { contactFrame: SRC_CONTACT }).onHit!;
      const tl = timelineActionable(c);
      const duel = probeDuel(c);
      const label = JSON.stringify(c);
      rows.push(`${label} lib start ${lib.targetStartTick} hit ${lib.targetContactTick} act ${lib.victimActionableTick} gap ${lib.gapFrames} | tl act ${tl} | duel start ${duel.targetStart} hit ${duel.targetContact} free ${duel.enemyFree} combo ${duel.comboAtSecondHit}`);
      expect(adv.victimActionableTick, label).toBe(lib.victimActionableTick);
      expect(tl, label).toBe(lib.victimActionableTick);
      expect(timelineFrameTick(c, lib.transitionFrame!), label).toBe(lib.targetStartTick);
      expect(adv.attackerCancelTick, label).toBe(lib.targetStartTick);
      expect(duel.enemyFree, label).toBe(lib.victimActionableTick);
      expect(duel.targetStart, label).toBe(lib.targetStartTick);
      expect(duel.targetContact, label).toBe(lib.targetContactTick);
      expect(duel.comboAtSecondHit, label).toBe(lib.kind === 'true_combo' ? 2 : 1);
    }
    expect(rows.length).toBe(cases.length);
  });

  it('on block: blockstun ends on the same tick everywhere (training guard in the Duel)', () => {
    for (const c of grid(true)) {
      const lib = classifyLink(source(c), link(), target(c), { blocked: true });
      const adv = computeFrameAdvantage(source(c), { contactFrame: SRC_CONTACT }).onBlock!;
      const label = JSON.stringify(c);
      expect(adv.victimActionableTick, label).toBe(lib.victimActionableTick);
      expect(timelineActionable(c, true), label).toBe(lib.victimActionableTick);
      const duel = probeDuel(c, { blocked: true });
      expect(duel.enemyFree, label).toBe(lib.victimActionableTick);
      expect(duel.targetStart, label).toBe(lib.targetStartTick);
      expect(duel.targetContact, label).toBe(lib.targetContactTick);
    }
  });

  it('1 : N: every victim gets its own hitstop and is freed on the same tick as in 1 : 1', () => {
    for (const hs of HITSTOPS)
      for (const stun of STUNS) {
        const base = { ...hs, stun, block: 6, cancel: 14 };
        const c = { ...base, g: gForGap(base, 0) };
        if (c.g < 1) continue;
        const lib = classifyLink(source(c), link(), target(c));
        const label = JSON.stringify(c);
        const multi = probeDuel(c, { enemyCount: 3 });
        expect(multi.victims, label).toBe(3);
        expect(multi.enemyFree, label).toBe(lib.victimActionableTick);
        expect(multi.targetContact, label).toBe(lib.targetContactTick);
        expect(multi.comboAtSecondHit, label).toBe(2);
      }
  });
});

// ----------------------------------------------------------------------------- the reported case

describe('feel_showcase: Light 2 (hitstun 16) → back + heavy Rising Launcher', () => {
  it('classifyLink says TRUE COMBO with gap 0 and the Duel counts the launcher in the combo', () => {
    const project = buildFeelShowcaseProject();
    const weapon = project.weapons[0];
    const l2 = weapon.moves.find((m) => m.id === FS.l2)!;
    l2.hitReaction = { ...l2.hitReaction!, hitstunFrames: 16 };
    const launcher = weapon.moves.find((m) => m.id === FS.launcher)!;
    const lk = l2.nextCombos.find((l) => l.targetMoveId === FS.launcher)!;
    const lib = classifyLink(l2, lk, launcher);
    expect(lib).toMatchObject({ kind: 'true_combo', gapFrames: 0, victimActionableTick: 23, targetContactTick: 22 });

    // Duel: L1 → (light) L2 → (back + heavy) launcher on a passive dummy.
    const d = createDuel({ weapon, enemy: project.enemies.find((e) => e.id === 'enm_fs_gate_knight')!, player: project.player, seed: 1, startDistance: 1.6, initialEnemyWait: 1e6, lab: { passiveEnemy: true } });
    const contacts: { t: number; move: string; combo: number }[] = [];
    for (let i = 0; i < 240 && contacts.length < 3; i++) {
      const t = d.state.frame;
      const pm = getPlayerMove(d);
      const before = d.state.stats.hitsLanded;
      const input =
        t === 0
          ? { light: true }
          : pm?.move.id === FS.l1 && contacts.length >= 1
            ? { light: true }
            : pm?.move.id === FS.l2 && contacts.length >= 2
              ? { heavy: true, stick: { x: 0, y: -1 } }
              : {};
      stepDuel(d, input);
      if (d.state.stats.hitsLanded > before) contacts.push({ t, move: getPlayerMove(d)!.move.id, combo: d.state.enemy.combo?.count ?? 0 });
    }
    expect(contacts.map((c) => c.move)).toEqual([FS.l1, FS.l2, FS.launcher]);
    expect(contacts[2].t - contacts[1].t).toBe(lib.targetContactTick);
    expect(contacts.map((c) => c.combo)).toEqual([1, 2, 3]);
  });
});

// ----------------------------------------------------------------------------- movement links in the presets

describe('preset dodge → attack links are MOVE LINKs (no_hit), never unreachable', () => {
  const cases: [string, MoveData[], string, string][] = [
    ['feel_showcase', buildFeelShowcaseProject().weapons.flatMap((w) => w.moves), 'Quickstep', 'Lunge'],
    ['default', createDefaultProject().weapons.flatMap((w) => w.moves), 'Roll', 'Rolling Attack'],
    ['default', createDefaultProject().weapons.flatMap((w) => w.moves), 'Sidestep', 'Dash Slash'],
  ];
  it.each(cases)('%s: %s → %s', (_p, moves, from, to) => {
    const src = moves.find((m) => m.name === from)!;
    const tgt = moves.find((m) => m.name === to)!;
    const lk = src.nextCombos.find((l) => l.targetMoveId === tgt.id)!;
    expect(lk).toBeTruthy();
    for (const blocked of [false, true]) {
      const c = classifyLink(src, lk, tgt, { blocked });
      expect(c).toMatchObject({ kind: 'no_hit', label: 'MOVE LINK' });
      expect(c.transitionFrame).not.toBeNull();
      expect(c.linkWindow).toBeTruthy();
    }
  });
});
