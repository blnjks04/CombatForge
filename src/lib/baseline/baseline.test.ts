import { describe, expect, it } from 'vitest';
import type { BaselineRole, BaselineWeightClass, CombatProject, MoveData } from '../../types/combat';
import { PROJECT_PRESETS } from '../../data/presets/defaultPresets';
import { applyFeelRecipe, getRecipe } from '../../features/inspector/feelRecipes';
import { LIGHT_HITSTOP_MAX } from '../../features/lab/checklist';
import { computeRouteFeel } from '../../features/combos/graphLogic';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../feelDefaults';
import { resolveFeelOptions } from '../hitFeel';
import {
  BASELINE_ROLES,
  BASELINE_WEIGHT_CLASSES,
  CLASS_RECIPE_INTENSITY,
  LIGHT_STRING_ROLES,
  ROLE_RECIPE,
  type MoveEvaluation,
  applyAdjustments,
  defaultProfile,
  evaluateMove,
  evaluateMoveAgainst,
  evaluateRoute,
  evaluateWeapon,
  findAdjustment,
  inferMoveRole,
  planBaseline,
  resolveBaseline,
  tuneProfile,
} from './index';

const preset = (id: string): CombatProject => PROJECT_PRESETS.find((p) => p.id === id)!.build();
const metric = (ev: Pick<MoveEvaluation, 'metrics'>, id: string) => ev.metrics.find((m) => m.metric === id)!;
const moveOf = (p: CombatProject, id: string): MoveData => p.weapons.flatMap((w) => w.moves).find((m) => m.id === id)!;
const withMove = (p: CombatProject, move: MoveData): CombatProject => ({
  ...p,
  weapons: p.weapons.map((w) => ({ ...w, moves: w.moves.map((m) => (m.id === move.id ? move : m)) })),
});

// ------------------------------------------------------------------------------------ default table

describe('default table sanity', () => {
  it.each(BASELINE_WEIGHT_CLASSES)('%s: every role has well-formed ranges', (cls) => {
    const p = defaultProfile(cls);
    expect(Object.keys(p.roles).sort()).toEqual([...BASELINE_ROLES].sort());
    for (const role of BASELINE_ROLES) {
      const t = p.roles[role]!;
      for (const [key, rg] of Object.entries(t)) {
        if (key === 'reactionTypes') continue;
        const [lo, hi] = rg as [number | null, number | null];
        if (lo !== null && hi !== null) expect(lo, `${cls}.${role}.${key}`).toBeLessThanOrEqual(hi);
      }
      // checklist agreement
      expect(t.active![0]).toBeGreaterThanOrEqual(2); // active_too_short_30fps
      expect(t.hitConfirm![0]).toBe(DEFAULT_HUMAN_REACTION_FRAMES); // hit_confirm_tight
      expect(t.advantageOnHit![0]).toBe(getRecipe(ROLE_RECIPE[role]).onHitAdvantage); // recipe target = minimum
      expect(t.advantageOnHit![0]).toBeGreaterThanOrEqual(0); // minus_on_hit
      if (LIGHT_STRING_ROLES.includes(role)) {
        expect(t.hitstopAttacker![1]).toBeLessThanOrEqual(LIGHT_HITSTOP_MAX); // light_long_hitstop
        expect(t.hitstopVictim![1]).toBeLessThanOrEqual(LIGHT_HITSTOP_MAX);
      }
      if (role === 'heavy') expect(t.hitstopAttacker![0]).toBeGreaterThan(0); // heavy_no_hitstop
      // startup / total grow with the weight class
    }
    expect(p.route?.requireTrueCombos).toBe(true);
  });

  it('heavier classes are slower and stop longer', () => {
    const [l, m, h] = BASELINE_WEIGHT_CLASSES.map(defaultProfile);
    for (const role of BASELINE_ROLES) {
      expect(l.roles[role]!.startup![1]!).toBeLessThanOrEqual(m.roles[role]!.startup![1]!);
      expect(m.roles[role]!.startup![1]!).toBeLessThanOrEqual(h.roles[role]!.startup![1]!);
      expect(l.roles[role]!.hitstopVictim![1]!).toBeLessThanOrEqual(h.roles[role]!.hitstopVictim![1]!);
    }
  });

  it('a feel recipe applied at the class intensity lands inside its role (recipes and table agree)', () => {
    const fs = preset('feel_showcase');
    const sample: Record<BaselineRole, string> = {
      opener: 'mv_fs_l1',
      followup: 'mv_fs_l2',
      heavy: 'mv_fs_heavy',
      launcher: 'mv_fs_launcher',
      finisher: 'mv_fs_finisher',
      multi: 'mv_fs_whirl',
    };
    const feel = resolveFeelOptions(fs);
    for (const cls of BASELINE_WEIGHT_CLASSES) {
      for (const intensity of [0.75, 1, 1.25]) {
        const resolved = { ...resolveBaseline(fs, null, { profileId: `default_${cls}`, intensity }), weaponId: 'wpn_fs_longsword' };
        for (const role of BASELINE_ROLES) {
          const recipeK = CLASS_RECIPE_INTENSITY[cls] * intensity;
          const move = applyFeelRecipe(moveOf(fs, sample[role]), ROLE_RECIPE[role], recipeK).move;
          const ev = evaluateMoveAgainst(move, role, resolved, { feel });
          for (const id of ['hitstopAttacker', 'hitstopVictim', 'hitstopSplit', 'hitShake', 'knockback', 'reactionType', 'advantageOnHit', 'cueImpact']) {
            const m = metric(ev, id);
            // light-string hitstop is capped at 12 f (checklist) even where the scaled recipe goes past it
            const capped = LIGHT_STRING_ROLES.includes(role) && /hitstop(Attacker|Victim)/.test(id) && typeof m.value === 'number' && m.value > LIGHT_HITSTOP_MAX;
            if (!capped) expect(m.status, `${cls} ×${intensity} ${role} ${id}=${m.value} [${m.min}, ${m.max}]`).toBe('pass');
          }
        }
      }
    }
  });
});

// ------------------------------------------------------------------------------------ presets

describe('presets against the default table', () => {
  it('Feel Showcase: every move and every route passes the medium table', () => {
    const p = preset('feel_showcase');
    const ev = evaluateWeapon(p, 'wpn_fs_longsword');
    expect(ev.profileId).toBe('default_medium');
    expect(ev.verdict).toBe('pass');
    expect(ev.summary.moves).toEqual({ pass: 10, fail: 0, incomplete: 0, 'n/a': 1 });
    expect(ev.summary.routes).toEqual({ pass: 4, fail: 0, incomplete: 0, 'n/a': 0 });
    const roles = Object.fromEntries(ev.moves.map((m) => [m.moveId, m.role]));
    expect(roles).toMatchObject({
      mv_fs_l1: 'opener',
      mv_fs_l2: 'followup',
      mv_fs_l3: 'followup',
      mv_fs_heavy: 'heavy',
      mv_fs_launcher: 'launcher',
      mv_fs_finisher: 'finisher',
      mv_fs_whirl: 'multi',
      mv_fs_charge: 'heavy',
      mv_fs_lunge: 'opener',
      mv_fs_slide: 'followup',
      mv_fs_step: null,
    });
  });

  /**
   * The three sample weapons are pre-v3 (no hit reaction, no authored hitstop, impact cues on frame
   * triggers). Their hand-tuned frame data and hitstop sit inside their class; what fails is the v3
   * feedback they lack (exactly what the Lab checklist reports) and two real findings: the Riposte is
   * faster than a heavy (8 f), and two routes open with a hit heavier than the one they end on.
   */
  it('Soulslike Sample: frame data and hitstop inside the class, v3 data reported missing', () => {
    const p = preset('soulslike_sample');
    const FRAME = ['startup', 'active', 'recovery', 'total', 'hitstopAttacker', 'hitstopVictim', 'hitstopSplit', 'realTicks'];
    const V3 = ['hitstun', 'blockstun', 'advantageOnHit', 'advantageOnBlock', 'knockback', 'reactionType', 'hitShake'];
    const expected: Record<string, string> = { wpn_greatsword: 'default_heavy', wpn_katana: 'default_medium', wpn_twin_daggers: 'default_light' };
    const fails: string[] = [];
    const routeFails: string[] = [];
    for (const w of p.weapons) {
      const ev = evaluateWeapon(p, w.id);
      expect(ev.profileId).toBe(expected[w.id]);
      for (const m of ev.moves) {
        if (m.role === null) {
          expect(m.verdict).toBe('n/a');
          continue;
        }
        for (const id of FRAME) if (metric(m, id).status === 'fail') fails.push(`${m.moveId}.${id}`);
        for (const id of V3) expect(metric(m, id).status, `${m.moveId}.${id}`).toBe('missing');
        // what does fail is feedback the checklist also flags
        for (const f of m.failing) expect(['cueSwing', 'cueImpact', 'cueShake', 'cueAccent', 'startup']).toContain(f);
      }
      for (const r of ev.routes) for (const f of r.failing) routeFails.push(`${r.routeId}.${f}`);
    }
    expect(fails).toEqual(['mv_kt_riposte.startup']);
    expect(routeFails.sort()).toEqual(
      ['rt_gs_jump.hitstopRise', 'rt_gs_jump.hitstopPeak', 'rt_gs_jump.damageRise', 'rt_td_lunge.hitstopRise', 'rt_td_lunge.hitstopPeak'].sort(),
    );
  });

  it('route real time is the route panel figure (computeRouteFeel)', () => {
    const p = preset('feel_showcase');
    const w = p.weapons[0];
    for (const r of w.comboRoutes) {
      const ev = evaluateRoute(p, w.id, { routeId: r.id });
      expect(ev.realTicks).toBe(computeRouteFeel(w, r.moveIds, resolveFeelOptions(p)).totalRealTicks);
    }
  });
});

// ------------------------------------------------------------------------------------ roles

describe('role inference', () => {
  it('explicit > name > multi > route > damage; movement has no role', () => {
    const p = preset('soulslike_sample');
    const gs = p.weapons.find((w) => w.id === 'wpn_greatsword')!;
    const m = (id: string) => gs.moves.find((x) => x.id === id)!;
    expect(inferMoveRole(gs, m('mv_gs_heavy'))).toEqual({ role: 'heavy', source: 'name' });
    expect(inferMoveRole(gs, m('mv_gs_jump'))).toEqual({ role: 'multi', source: 'multi' });
    expect(inferMoveRole(gs, m('mv_gs_l1'))).toEqual({ role: 'opener', source: 'route' });
    expect(inferMoveRole(gs, m('mv_gs_l3'))).toEqual({ role: 'finisher', source: 'route' });
    expect(inferMoveRole(gs, m('mv_gs_roll'))).toEqual({ role: null, source: 'movement' });
    expect(inferMoveRole(gs, m('mv_gs_l3'), { mv_gs_l3: 'followup' })).toEqual({ role: 'followup', source: 'explicit' });
    const kt = p.weapons.find((w) => w.id === 'wpn_katana')!;
    expect(inferMoveRole(kt, kt.moves.find((x) => x.id === 'mv_kt_riposte')!)).toEqual({ role: 'heavy', source: 'damage' });
  });
});

// ------------------------------------------------------------------------------------ knob

describe('intensity / tempo knob', () => {
  it('names map to documented deltas', () => {
    expect(findAdjustment('묵직하게')?.id).toBe('heavier');
    expect(findAdjustment('Snappier')?.id).toBe('snappier');
    expect(findAdjustment('more-impact')?.id).toBe('more_impact');
    const a = applyAdjustments({}, ['heavier', 'heavier', 'nonsense']);
    expect(a.tuning).toEqual({ intensity: 1.5, tempo: 0.8 });
    expect(a.applied).toEqual(['heavier', 'heavier']);
    expect(a.unknown).toEqual(['nonsense']);
    expect(applyAdjustments({ intensity: 1.5 }, ['more_impact']).tuning.intensity).toBe(1.5); // clamped
  });

  it('a person\'s phrasing: degree words and request endings are ignored, one step each', () => {
    expect(findAdjustment('더 묵직하게')?.id).toBe('heavier');
    expect(findAdjustment('좀 더 빠르게 해줘')?.id).toBe('snappier');
    expect(findAdjustment('조금 더 강하게!')?.id).toBe('more_impact');
    expect(findAdjustment('a bit snappier, please')?.id).toBe('snappier');
    expect(findAdjustment('Even heavier.')?.id).toBe('heavier');
    expect(findAdjustment('more impact')?.id).toBe('more_impact');
    expect(findAdjustment('더')).toBeNull();
    expect(findAdjustment('더 화려하게')).toBeNull();
    expect(applyAdjustments({}, ['더 묵직하게']).tuning).toEqual({ intensity: 1.25, tempo: 0.9 });
  });

  it('intensity scales hitstop / shake / knockback, tempo divides frame data; light-string hitstop stays ≤ 12', () => {
    const base = defaultProfile('heavy');
    const heavy = tuneProfile(base, { intensity: 1.5, tempo: 1 });
    expect(heavy.roles.finisher!.hitstopVictim).toEqual([15, 36]); // [10, 24] × 1.5
    expect(heavy.roles.finisher!.knockback).toEqual([1.8, 4.8]);
    expect(heavy.roles.followup!.hitstopVictim![1]).toBe(12); // capped (checklist light_long_hitstop)
    expect(heavy.roles.finisher!.startup).toEqual(base.roles.finisher!.startup); // timing untouched
    const snappy = tuneProfile(base, { intensity: 1, tempo: 1.25 });
    expect(snappy.roles.opener!.startup).toEqual([11, 21]); // [14, 26] / 1.25, rounded outward
    expect(snappy.roles.opener!.hitstopAttacker).toEqual(base.roles.opener!.hitstopAttacker);
    expect(snappy.roles.opener!.advantageOnHit).toEqual(base.roles.opener!.advantageOnHit);
    expect(tuneProfile(base, { intensity: 1, tempo: 1 })).toEqual(base);
  });

  it('the same move passes at 1 and is reported too long at intensity 0.5', () => {
    const p = preset('feel_showcase');
    expect(evaluateMove(p, 'mv_fs_heavy').verdict).toBe('pass');
    const soft = evaluateMove(p, 'mv_fs_heavy', { intensity: 0.5 });
    const hs = metric(soft, 'hitstopVictim');
    expect(hs.status).toBe('fail');
    expect(hs.max).toBe(9);
    expect(hs.delta).toBe(-7);
    expect(hs.fix?.direction).toBe('decrease');
  });
});

// ------------------------------------------------------------------------------------ evaluator

describe('evaluator: how a bad move is reported', () => {
  const p = preset('feel_showcase');
  const l1 = moveOf(p, 'mv_fs_l1');

  it('reports each off number with delta, field and direction', () => {
    const bad: MoveData = {
      ...structuredClone(l1),
      hitstop: { ...l1.hitstop!, attackerFrames: 18, victimFrames: 14 },
      hitReaction: { ...l1.hitReaction!, hitstunFrames: 2, type: 'knockdown' },
      feedbackCues: (l1.feedbackCues ?? []).map((c) => (c.type === 'sfx_impact' ? { ...c, trigger: 'frame' as const } : c)).filter((c) => c.type !== 'vfx_spark'),
    };
    const ev = evaluateMove(withMove(p, bad), bad.id);
    expect(ev.verdict).toBe('fail');
    expect(ev.failing).toEqual(expect.arrayContaining(['hitstopAttacker', 'hitstopVictim', 'hitstopSplit', 'hitstun', 'advantageOnHit', 'reactionType', 'cueImpact']));

    const hs = metric(ev, 'hitstopAttacker');
    expect(hs).toMatchObject({ value: 18, min: 3, max: 7, delta: -11, status: 'fail' });
    expect(hs.fix).toMatchObject({ fields: ['hitstop.attackerFrames'], direction: 'decrease' });

    const adv = metric(ev, 'advantageOnHit');
    expect(adv.status).toBe('fail');
    expect(adv.delta).toBeGreaterThan(0);
    expect(adv.fix?.fields).toContain('hitReaction.hitstunFrames');

    const rx = metric(ev, 'reactionType');
    expect(rx).toMatchObject({ value: 'knockdown', allowed: ['flinch'], status: 'fail' });

    const imp = metric(ev, 'cueImpact');
    expect(imp.fix?.direction).toBe('set');
    expect(imp.fix?.hint).toMatch(/on_hit/);
  });

  it('following the hints converges (advantage: raise hitstun by delta)', () => {
    const low: MoveData = { ...structuredClone(l1), hitReaction: { ...l1.hitReaction!, hitstunFrames: 0 } };
    let proj = withMove(p, low);
    const before = metric(evaluateMove(proj, low.id), 'advantageOnHit');
    expect(before.status).toBe('fail');
    const fixed: MoveData = { ...low, hitReaction: { ...low.hitReaction!, hitstunFrames: before.delta as number } };
    proj = withMove(p, fixed);
    expect(metric(evaluateMove(proj, low.id), 'advantageOnHit').status).toBe('pass');
  });

  it('legacy move: v3 metrics are missing (never invented), frame data still checked', () => {
    const sample = preset('soulslike_sample');
    const ev = evaluateMove(sample, 'mv_kt_l1');
    expect(metric(ev, 'advantageOnHit')).toMatchObject({ status: 'missing', value: null });
    expect(metric(ev, 'advantageOnHit').fix?.fields).toEqual(['hitReaction']);
    expect(metric(ev, 'hitShake').fix?.fields).toEqual(['hitstop']);
    expect(metric(ev, 'startup').status).toBe('pass');
    expect(metric(ev, 'hitConfirm').status).toBe('n/a');
  });

  it('a move that cannot hit is n/a, never failed for lacking a hit', () => {
    const ev = evaluateMove(p, 'mv_fs_step');
    expect(ev.verdict).toBe('n/a');
    expect(ev.metrics).toEqual([]);
  });

  it('hitstop is evaluated as felt (× hitstopScale) and the hint names the authored field', () => {
    const scaled = { ...p, feelOptions: { shakeScale: 1, flashScale: 1, hitstopScale: 0.5, rumbleScale: 1, slowMoScale: 1 } };
    const ev = evaluateMove(scaled, 'mv_fs_heavy');
    const hs = metric(ev, 'hitstopAttacker');
    expect(hs.value).toBe(6); // 12 × 0.5
    expect(hs.status).toBe('fail');
    expect(hs.fix?.hint).toMatch(/hitstopScale 0\.5/);
    expect(hs.fix?.fields).toEqual(['hitstop.attackerFrames']);
  });
});

describe('route evaluation', () => {
  it('a broken true combo and a flat ender are reported', () => {
    const p = preset('feel_showcase');
    const l2 = moveOf(p, 'mv_fs_l2');
    const fin = moveOf(p, 'mv_fs_finisher');
    let proj = withMove(p, { ...l2, hitReaction: { ...l2.hitReaction!, hitstunFrames: 6 } });
    proj = withMove(proj, { ...fin, hitstop: { ...fin.hitstop!, attackerFrames: 2, victimFrames: 2 } });
    const ev = evaluateRoute(proj, 'wpn_fs_longsword', { routeId: proj.weapons[0].comboRoutes[0].id });
    expect(ev.overall).toBe('fail');
    const links = ev.metrics.find((m) => m.metric === 'links')!;
    expect(links.status).toBe('fail');
    expect(links.fix?.hint).toMatch(/mv_fs_l2→mv_fs_l3 gap \d+ f/);
    expect(ev.failing).toEqual(expect.arrayContaining(['links', 'hitstopRise', 'hitstopPeak']));
  });

  it('ad-hoc chains and unknown ids', () => {
    const p = preset('feel_showcase');
    const ev = evaluateRoute(p, 'wpn_fs_longsword', { moveIds: ['mv_fs_l1', 'mv_fs_l2'] });
    expect(ev.links[0].kind).toBe('true_combo');
    expect(() => evaluateRoute(p, 'wpn_fs_longsword', { moveIds: ['mv_nope'] })).toThrow(/mv_nope/);
  });
});

// ------------------------------------------------------------------------------------ plan

describe('plan', () => {
  it('"greatsword, heavier, 3 hits, last one knocks down" → a sheet that escalates and lies in range', () => {
    const p = preset('soulslike_sample');
    const gs = p.weapons.find((w) => w.id === 'wpn_greatsword')!;
    const tuning = applyAdjustments({}, ['heavier']).tuning;
    const plan = planBaseline(resolveBaseline(p, gs, tuning), { hits: 3, ending: 'knockdown' });
    expect(plan.weaponClass).toBe('heavy' satisfies BaselineWeightClass);
    expect(plan.hits.map((h) => h.role)).toEqual(['opener', 'followup', 'finisher']);
    expect(plan.hits.map((h) => h.recipe)).toEqual(['light', 'medium', 'finisher']);
    expect(plan.hits[2].suggested.reactionType).toBe('knockdown');
    expect(plan.hits[0].recipeIntensity).toBeCloseTo(1.25 * 1.25);
    const stops = plan.hits.map((h) => Math.max(h.suggested.hitstopAttacker, h.suggested.hitstopVictim));
    expect(stops[2]).toBeGreaterThan(stops[0]);
    expect(stops[1]).toBeGreaterThanOrEqual(stops[0]);
    for (const h of plan.hits) {
      const s = h.suggested;
      const t = h.targets;
      for (const [k, v] of [
        ['startup', s.startup],
        ['recovery', s.recovery],
        ['total', s.total],
        ['hitstopAttacker', s.hitstopAttacker],
        ['hitstopVictim', s.hitstopVictim],
        ['hitstun', s.hitstun],
        ['knockback', s.knockback],
        ['hitShake', s.hitShake],
      ] as const) {
        const rg = t[k]!;
        expect(v, `${h.role}.${k}`).toBeGreaterThanOrEqual(rg[0]!);
        expect(v, `${h.role}.${k}`).toBeLessThanOrEqual(rg[1]!);
      }
    }
    expect(plan.links).toHaveLength(2);
  });

  it('one hit = heavy, launch ending = launcher', () => {
    const p = preset('feel_showcase');
    const r = resolveBaseline(p, p.weapons[0]);
    expect(planBaseline(r, { hits: 1 }).hits.map((h) => h.role)).toEqual(['heavy']);
    expect(planBaseline(r, { hits: 2, ending: 'launch' }).hits.map((h) => h.role)).toEqual(['opener', 'launcher']);
  });
});
