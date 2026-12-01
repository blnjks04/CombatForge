// @vitest-environment node
/**
 * Compiled UE data (`combatforge.ue.v1`, src/features/exporters/ueData.ts): structure, resolver values, exportId,
 * §11.9 numbers, and the UE5 export's appended files. The plugin side of the same numbers is tested by the plugin's
 * self test (`-run=CombatForgeScenario -SelfTest`) and by the golden traces in ue5Golden.test.ts.

 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROJECT_PRESETS, getPresetById } from '../data/presets/defaultPresets';
import { KNOCKDOWN_GETUP_FRAMES } from '../features/duel/duelEngine';
import { exportUE5 } from '../features/exporters/exportUE5';
import { generateExport } from '../features/exporters/exporters';
import {
  DUEL_KNOCKDOWN_GETUP_FRAMES,
  UE_DATA_FILENAME,
  UE_DATA_FORMAT,
  compileUEData,
  computeExportId,
  fnv1a64,
  generateUEDataFile,
} from '../features/exporters/ueData';
import { getLinkWindow, resolveFeelOptions, resolveHitReaction, resolveHitstop, resolveInputBuffer } from '../lib/hitFeel';
import { buildFeelTimeline, predictContacts } from '../lib/feelTimeline';
import { example1, example2, projectOf } from '../lib/engineTrace/testMoves';
import type { CombatProject } from '../types/combat';
import { computeHitDamage, computeHitPoise } from '../lib/combatMath';
import { UE_DAMAGE_FILENAME, buildDamageExpectations } from '../features/exporters/ueDamage';

const showcase = () => getPresetById('feel_showcase')!.build();
const LEGACY_PRESETS = ['soulslike_sample', 'greatsword_only', 'katana_only', 'twin_daggers_only'];

describe('compiled UE data: document', () => {
  it('feel_showcase: header, every weapon / move / enemy, valid JSON without holes', () => {
    const p = showcase();
    const doc = compileUEData(p);
    expect(doc.format).toBe(UE_DATA_FORMAT);
    expect(doc.tickRate).toBe(60);
    expect(doc.exportId).toMatch(/^cf1-[0-9a-f]{16}$/);
    expect(doc.moves.map((m) => m.id)).toEqual(p.weapons.flatMap((w) => w.moves.map((m) => m.id)));
    expect(doc.weapons.map((w) => w.id)).toEqual(p.weapons.map((w) => w.id));
    expect(doc.enemies.map((e) => e.id)).toEqual(p.enemies.map((e) => e.id));
    const text = generateUEDataFile(p);
    expect(text).not.toMatch(/\bundefined\b|\bNaN\b|Infinity/);
    expect(JSON.parse(text)).toEqual(doc);
    expect(doc.feel.authored).toBe(!!p.feelOptions);
  });

  it('duel get-up constant matches the Duel engine', () => {
    expect(DUEL_KNOCKDOWN_GETUP_FRAMES).toBe(KNOCKDOWN_GETUP_FRAMES);
    expect(compileUEData(showcase()).duelKnockdownGetupFrames).toBe(KNOCKDOWN_GETUP_FRAMES);
  });
});

describe('compiled UE data: values are the studio resolvers', () => {
  const projects: [string, CombatProject][] = [['feel_showcase', showcase()], ...LEGACY_PRESETS.map((id) => [id, getPresetById(id)!.build()] as [string, CombatProject])];
  for (const [id, p] of projects) {
    it(`${id}: hitstop, reaction, contacts, links, buffer, cue order`, () => {
      const doc = compileUEData(p);
      const feel = resolveFeelOptions(p);
      const moves = p.weapons.flatMap((w) => w.moves);
      for (const m of moves) {
        const c = doc.moves.find((x) => x.id === m.id)!;
        const hs = resolveHitstop(m, feel);
        expect(c.hitstop.attackerTicks, m.id).toBe(hs.attackerFrames);
        expect(c.hitstop.victimTicks, m.id).toBe(hs.victimFrames);
        expect(c.hitstop.mode).toBe(hs.mode);
        expect(c.hitstop.authored).toBe(!!m.hitstop);
        const r = resolveHitReaction(m);
        expect(c.reaction?.hitstunFrames ?? null).toBe(r?.hitstunFrames ?? null);
        expect(c.reaction?.blockstunFrames ?? null).toBe(r?.blockstunFrames ?? null);
        expect(c.contacts).toEqual(predictContacts(m).map((x) => ({ frame: x.frame, hitboxId: x.hitboxId })));
        expect(c.inputBufferFrames).toBe(resolveInputBuffer(m));
        for (const l of m.nextCombos) {
          const cl = c.links.find((x) => x.id === l.id)!;
          for (const s of ['none', 'hit', 'blocked'] as const) {
            const w = getLinkWindow(m, l, s);
            if ('blocked' in w) expect(cl.windows[s], `${l.id} ${s}`).toEqual({ blocked: w.blocked });
            else expect(cl.windows[s], `${l.id} ${s}`).toMatchObject({ startFrame: w.startFrame, endFrame: w.endFrame });
          }
        }
        // cue order = buildFeelTimeline's order of the cues that can fire (hit run, so on_hit cues fire)
        const tl = buildFeelTimeline(m, predictContacts(m), { feel });
        const fired = tl.cueFirings.map((x) => x.cueId);
        const compiledFiring = c.cues.filter((x) => fired.includes(x.id)).map((x) => x.id);
        expect([...compiledFiring].sort()).toEqual([...new Set(fired)].sort());
      }
    });
  }

  it('legacy presets: no v3 field reaches Unreal as anything but the legacy value', () => {
    for (const id of LEGACY_PRESETS) {
      const p = getPresetById(id)!.build();
      const doc = compileUEData(p);
      for (const m of p.weapons.flatMap((w) => w.moves)) {
        const c = doc.moves.find((x) => x.id === m.id)!;
        if (!m.hitstop) {
          expect(c.hitstop.authored).toBe(false);
          expect(c.hitstop.mode).toBe('freeze');
          expect(c.hitstop.attackerTicks).toBe(c.hitstop.victimTicks);
        }
        if (!m.hitReaction) expect(c.reaction).toBeNull();
        if (!m.animSpeed?.length) expect(c.montageTimeByFrame).toBeNull();
        if (!m.rootMotion?.length) expect(c.rootMotionByFrame).toBeNull();
        if (!m.hurtboxWindows?.length) expect(c.hurtboxScaleByFrame).toBeNull();
        if (!m.charge) expect(c.charge).toBeNull();
        if (!m.targeting) expect(c.targeting).toBeNull();
        for (const cue of c.cues) if (!m.feedbackCues?.find((x) => x.id === cue.id)?.trigger) expect(cue.trigger).toBe('frame');
      }
    }
  });
});

describe('compiled UE data: §11.9 worked examples', () => {
  it('example 1: N_a 6, N_v 8 freeze, flinch 20 / 10, contact frame 8, swing @6, impact on_hit', () => {
    const doc = compileUEData(projectOf([example1()]));
    const m = doc.moves[0];
    expect(m.hitstop).toMatchObject({ attackerTicks: 6, victimTicks: 8, mode: 'freeze', authored: true });
    expect(m.reaction).toMatchObject({ type: 'flinch', hitstunFrames: 20, blockstunFrames: 10 });
    expect(m.contacts).toEqual([{ frame: 8, hitboxId: 'h1' }]);
    expect(m.totalFrames).toBe(30);
    expect(m.cues.map((c) => [c.id, c.trigger, c.frame])).toEqual([
      ['sfx_swing', 'frame', 6],
      ['sfx_impact', 'on_hit', 9],
    ]);
    expect(m.cues[0].gameplayCueTag).toBe('GameplayCue.CombatForge.SfxSwing');
    // the studio's timeline for the same move: contact tick 8, attacker stop ends on 15, victim on 17, actionable 37
    const tl = buildFeelTimeline(example1(), predictContacts(example1()));
    expect(tl.contacts[0].tick).toBe(8);
  });

  it('example 2: the link window is 14-24 under every hit state, the target contacts on 16', () => {
    const { source, target } = example2();
    const doc = compileUEData(projectOf([source, target], ['mv_ex2_s', 'mv_ex2_t']));
    const link = doc.moves[0].links[0];
    expect(link.targetMoveId).toBe('mv_ex2_t');
    expect(link.windows.hit).toMatchObject({ startFrame: 14, endFrame: 24 });
    expect(link.windows.none).toMatchObject({ startFrame: 14, endFrame: 24 });
    expect(doc.moves[1].contacts).toEqual([{ frame: 16, hitboxId: 't1' }]);
  });

  it('slow hitstop keeps its scale (0.1) and a 1.5x project hitstop scale rounds like resolveHitstop', () => {
    const slow = example1({ hitstop: { attackerFrames: 10, victimFrames: 10, mode: 'slow', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 } });
    const p = projectOf([slow], undefined, { feelOptions: { shakeScale: 1, flashScale: 1, hitstopScale: 1.5, rumbleScale: 1, slowMoScale: 1 } } as Partial<CombatProject>);
    const m = compileUEData(p).moves[0];
    const hs = resolveHitstop(slow, resolveFeelOptions(p));
    expect(m.hitstop).toMatchObject({ mode: 'slow', slowScale: 0.1, scale: 1.5, attackerTicks: hs.attackerFrames, victimTicks: hs.victimFrames });
    expect(hs.attackerFrames).toBe(15);
  });
});

describe('compiled UE data: exportId', () => {
  it('is stable across builds and independent of key order / UI state', () => {
    const a = computeExportId(showcase());
    expect(computeExportId(showcase())).toBe(a);
    const p = showcase();
    p.activeMoveId = p.weapons[0].moves[3].id; // UI selection is not compiled
    expect(computeExportId(p)).toBe(a);
    expect(compileUEData(showcase()).exportId).toBe(a);
  });

  it('changes with any compiled number', () => {
    const a = computeExportId(showcase());
    const p = showcase();
    p.weapons[0].moves[0].hitstop!.attackerFrames += 1;
    expect(computeExportId(p)).not.toBe(a);
    const q = showcase();
    q.weapons[0].moves[0].windows[0].endFrame += 1;
    expect(computeExportId(q)).not.toBe(a);
  });

  it('a weapon-scoped export has its own id', () => {
    const p = getPresetById('soulslike_sample')!.build();
    const one = { weaponIds: [p.weapons[0].id] };
    expect(computeExportId(p, one)).not.toBe(computeExportId(p));
    expect(compileUEData(p, one).weapons).toHaveLength(1);
  });

  it('clipBinding.rootMotionBone reaches Unreal only when set (existing exports keep their id)', () => {
    const p = showcase();
    const move = p.weapons[0].moves[0];
    move.clipBinding = { clipName: 'Attack_01', startTimeSec: 0.25 };
    const plain = compileUEData(p);
    const compiled = plain.moves.find((m) => m.id === move.id)!;
    expect(compiled.clipBinding).toEqual({ clipName: 'Attack_01', startTimeSec: 0.25 });
    expect('rootMotionBone' in compiled.clipBinding!).toBe(false);
    move.clipBinding = { clipName: 'Attack_01', startTimeSec: 0.25, rootMotionBone: 'root' };
    const withBone = compileUEData(p);
    expect(withBone.moves.find((m) => m.id === move.id)!.clipBinding).toEqual({ clipName: 'Attack_01', startTimeSec: 0.25, rootMotionBone: 'root' });
    expect(withBone.exportId).not.toBe(plain.exportId);
    // an empty bone is "not set": same document as before the field existed
    move.clipBinding = { clipName: 'Attack_01', startTimeSec: 0.25, rootMotionBone: '' };
    expect(computeExportId(p)).toBe(plain.exportId);
  });

  it('fnv1a64 is the FNV-1a 64-bit hash (known vectors)', () => {
    expect(fnv1a64('')).toBe('cbf29ce484222325');
    expect(fnv1a64('a')).toBe('af63dc4c8601ec8c');
    expect(fnv1a64('foobar')).toBe('85944171f73967e8');
  });
});

describe('UE5 export: pre-v3 files unchanged, compiled files appended', () => {
  for (const preset of PROJECT_PRESETS.filter((x) => x.id !== 'blank_project')) {
    it(`${preset.id}`, () => {
      const p = preset.build();
      const legacy = exportUE5(p);
      const all = generateExport('ue5', p);
      expect(all.slice(0, legacy.length)).toEqual(legacy);
      const extra = all.slice(legacy.length);
      expect(extra[0].filename).toBe(UE_DATA_FILENAME);
      expect(extra[0].content).toBe(generateUEDataFile(p));
      const plugin = extra.filter((f) => f.filename.startsWith('Plugins/CombatForge/'));
      expect(plugin.map((f) => f.filename)).toContain('Plugins/CombatForge/CombatForge.uplugin');
      expect(extra.slice(extra.length - plugin.length)).toEqual(plugin);
      for (const f of extra.slice(1, extra.length - plugin.length)) {
        expect(f.filename).toMatch(/^Scenarios\/[a-z0-9_-]+\.cfscenario\.json$/);
        const s = JSON.parse(f.content);
        expect(s.format).toBe('combatforge.scenario.v1');
        expect(s.exportId).toBe(computeExportId(p));
      }
    });
  }

  it('feel_showcase ships a scenario per playable route', () => {
    const p = showcase();
    const scen = generateExport('ue5', p).filter((f) => f.filename.startsWith('Scenarios/'));
    expect(scen.length).toBeGreaterThan(0);
    expect(scen.length).toBeLessThanOrEqual(p.weapons.reduce((n, w) => n + w.comboRoutes.length, 0));
  });
});

describe('compiled UE data: damage in Unreal is the studio damage', () => {
  // The plugin's damage test (-DamageTest, CombatForgeDamageTest.cpp) checks what the victim's attributes lose in Unreal
  // against this file. It must stay what the studio computes now: regenerate it with CF_UE_FIXTURE_DIR when this fails.
  const fixture = path.resolve(__dirname, '../../unreal/Fixtures/feel_showcase', UE_DAMAGE_FILENAME);

  it('the checked-in expectations equal computeHitDamage / computeHitPoise and the Duel rules today', () => {
    expect(JSON.parse(readFileSync(fixture, 'utf8'))).toEqual(buildDamageExpectations(showcase()));
  });

  it('covers every showcase enemy (hit, charged, guarded), a weak point, attack power and the player guard', () => {
    const p = showcase();
    const x = buildDamageExpectations(p);
    expect(x.exportId).toBe(computeExportId(p));
    for (const e of p.enemies) {
      for (const kind of ['hit', 'charged', 'guarded']) expect(x.cases.some((c) => c.id === `${kind}_${e.id}`)).toBe(true);
    }
    const ids = x.cases.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['weakpoint_enm_fs_brute', 'attack150_enm_fs_gate_knight', 'hit_player', 'guarded_player']));
    expect(x.constants).toEqual({ poiseBreakTicks: 100, poiseRegenDelayTicks: 60, staminaRegenPerSec: 40, staminaRegenDelayTicks: 36 });
  });

  it('the numbers are the formula: defense lowers the compiled hitbox damage, weak point x1.5, charge x scaleMax', () => {
    const p = showcase();
    const x = buildDamageExpectations(p);
    const data = compileUEData(p);
    const jab = p.weapons[0].moves.find((m) => m.id === 'mv_fs_l1')!;
    const hb = jab.hitboxes[0];
    const compiledDamage = data.moves.find((m) => m.id === jab.id)!.hitboxes[0].damage; // before the victim's defense
    for (const e of p.enemies) {
      const hit = x.cases.find((c) => c.id === `hit_${e.id}`)!;
      expect(hit.expect.health).toBeCloseTo(compiledDamage * (100 / (100 + e.defense)), 5);
      expect(hit.expect.health).toBeCloseTo(computeHitDamage(jab, hb, { player: p.player, enemy: e }), 5);
      expect(hit.expect.poiseDamage).toBe(computeHitPoise(jab, hb));
      const guarded = x.cases.find((c) => c.id === `guarded_${e.id}`)!;
      expect(guarded.expect.health).toBe(0);
      const charged = x.cases.find((c) => c.id === `charged_${e.id}`)!;
      expect(charged.expect.poise).toBe(Math.min(e.maxPoise, charged.expect.poiseDamage));
    }
    // a 35-defense gate knight takes 50 x 100 / 135 per jab: 30 jabs to kill 1100 HP, not 22
    const knight = x.cases.find((c) => c.id === 'hit_enm_fs_gate_knight')!;
    expect(knight.expect.health).toBeCloseTo(37.037037, 5);
    const weak = x.cases.find((c) => c.id === 'weakpoint_enm_fs_brute')!;
    expect(weak.expect.hurtMultiplier).toBe(1.5);
    expect(weak.contact).toBe('geometry');
    const guardedPlayer = x.cases.find((c) => c.id === 'guarded_player')!;
    expect(guardedPlayer.expect).toMatchObject({ health: 5, poise: 0, stamina: 4.8 });
  });
});
