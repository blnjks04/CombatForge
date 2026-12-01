import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPresetById } from '../../data/presets/defaultPresets';
import { FS } from '../../data/presets/feelShowcase';
import { computeExportId } from '../../features/exporters/ueData';
import { DUMMY_HURTBOX_PLACEMENT, resolveHurtboxes } from '../hurtbox';
import { predictContacts } from '../feelTimeline';
import { computeHitAnalysis } from '../../features/viewport3d/studioHits';
import { legacyHitEnv } from '../../features/viewport3d/studioEnv';
import { getRootSampler, hasRootTransform, withRootSampler } from '../../features/viewport3d/rootMotionFrame';
import type { CombatProject, MoveData } from '../../types/combat';
import { compareEngineTrace } from './compare';
import { evaluateEngine } from '../pipeline/engine';
import { marginalOf, moveGeometry } from './geometry';
import { parseEngineTrace, serializeEngineTrace } from './parse';
import { parseScenarioText, predictScenarioTrace, scenarioFromRoute, scenarioGeometry, scenarioReachFix } from './scenario';
import type { TraceContact, TraceEvent, TraceScenario } from './schema';
import { buildGeometryTestProject } from '../../features/exporters/ueGeometry';

const project = (): CombatProject => getPresetById('feel_showcase')!.build();
const moveOf = (p: CombatProject, id: string) => p.weapons.flatMap((w) => w.moves).find((m) => m.id === id)!;
const FIXTURES = resolve(process.cwd(), 'unreal/Fixtures/feel_showcase');
const noT = (events: readonly TraceEvent[]) =>
  events.filter((e) => e.type !== 'frame').map((e) => {
    const { t: _t, ...rest } = e as TraceEvent & { t?: number };
    return JSON.parse(JSON.stringify(rest)) as unknown;
  });

describe('geometric contact prediction', () => {
  it('step 0 at the default spot is the viewport analysis (same contacts, same frames)', () => {
    const p = project();
    for (const m of p.weapons.flatMap((w) => w.moves)) {
      const g = moveGeometry(m, resolveHurtboxes(undefined), { position: [...DUMMY_HURTBOX_PLACEMENT.position] as [number, number, number], yawDeg: 180 }, false);
      const target = DUMMY_HURTBOX_PLACEMENT.position;
      const sampler = hasRootTransform(m, target) ? getRootSampler(m, target) : null;
      const viewport = computeHitAnalysis(m, {}, withRootSampler(undefined, sampler), legacyHitEnv());
      expect(g.contacts, m.id).toEqual(viewport.contacts);
      for (const h of g.hitboxes) {
        // the separation agrees with the hit decision on every frame
        if (h.contactFrame !== null) expect(h.distances.find((d) => d.frame === h.contactFrame)!.distance).toBeLessThanOrEqual(1e-6);
        for (const d of h.distances) if (h.contactFrame === null || d.frame < h.contactFrame) expect(d.distance, `${m.id} ${h.hitboxId} f${d.frame}`).toBeGreaterThan(-1e-6);
      }
    }
  });

  // Every UE 5.7 geometry golden (the plugin's runner under G1-G13) against the studio's geometric prediction of the
  // same scenario: rule checks, contacts (frame, hitbox, hurtbox), no marginal difference, event for event.
  const GEOMETRY_GOLDENS = ['light12_geometry', 'chain_geometry', 'whirl_geometry', 'launch_geometry', 'step_geometry'];
  it.each(GEOMETRY_GOLDENS)('UE 5.7 geometry golden %s compares clean against the geometric prediction', (name) => {
    const p = project();
    const exportId = computeExportId(p);
    const sc = parseScenarioText(readFileSync(resolve(FIXTURES, `${name}.cfscenario.json`), 'utf8'), p);
    expect(sc.ok, JSON.stringify(sc.problems)).toBe(true);
    expect(sc.scenario!.contacts).toBe('geometry');
    const parsed = parseEngineTrace(readFileSync(resolve(FIXTURES, `${name}.cftrace.jsonl`), 'utf8'));
    expect(parsed.ok, JSON.stringify(parsed.problems)).toBe(true);
    const report = compareEngineTrace(p, parsed.trace!, { scenario: sc.scenario, expectedExportId: exportId, lines: parsed.lines });
    expect(report.contactPrediction.source).toBe('scenario_geometry');
    expect(report.contactPrediction.geometry?.ok, report.text).toBe(true);
    expect(report.contactPrediction.differences, report.text).toEqual([]);
    expect(report.findings.filter((f) => f.severity !== 'info'), report.text).toEqual([]);
    expect(report.ok, report.text).toBe(true);
    // the engine names the hurtbox of every contact (G8): it is the studio's
    const geo = report.contactPrediction.geometry!;
    const contacts = parsed.trace!.events.filter((e): e is TraceContact => e.type === 'contact');
    expect(contacts.length).toBeGreaterThan(0);
    for (const c of contacts) {
      const studio = geo.steps[c.exec]?.hitboxes.find((h) => h.hitboxId === c.hitboxId);
      expect(c.hurtboxId, `${name} exec ${c.exec} ${c.hitboxId}`).toBe(studio?.hurtboxId);
      expect(c.frame).toBe(studio?.contactFrame);
      expect(studio?.marginal, `${name} ${c.hitboxId} marginal`).toBeUndefined();
    }
    // and the whole predicted trace equals the recording (apart from the optional hurtboxId the studio does not write)
    const predicted = predictScenarioTrace(p, sc.scenario!, { exportId });
    expect(predicted.ok).toBe(true);
    const strip = (events: readonly TraceEvent[]) =>
      (noT(events) as Record<string, unknown>[]).map((e) => {
        const { hurtboxId: _h, ...rest } = e;
        return rest;
      });
    expect(strip(parsed.trace!.events)).toEqual(strip(predicted.trace!.events));
  });

  // The plugin's -GeometryTest cases (unreal/Fixtures/feel_showcase/geometry.cfgeomtest.json, written from lib/targeting,
  // lib/feelTimeline and lib/hurtbox, run green by the engine): this file's prediction must give the same contacts
  // (exec, frame, tick, hurtbox), the same unattached hitboxes and the same attacker / victim roots per shown frame.
  const GEOTEST = JSON.parse(readFileSync(resolve(FIXTURES, 'geometry.cfgeomtest.json'), 'utf8')) as {
    tolerance: { cm: number; deg: number };
    cases: {
      id: string;
      scenario: TraceScenario;
      expect: {
        contacts: { exec: number; moveId: string; hitboxId: string; frame: number; tick: number; hurtboxId: string }[];
        poses: { tick: number; exec: number; frame: number; attacker: [number, number, number]; victim: [number, number, number]; victimYawDeg: number }[];
        unattached: { moveId: string; hitboxId: string; bone: string }[];
      };
    }[];
  };
  it.each(GEOTEST.cases.map((c) => [c.id, c] as const))('G1-G13 engine case %s: same contacts, unattached hitboxes and roots', (_id, c) => {
    const p = buildGeometryTestProject();
    const g = scenarioGeometry(p, c.scenario)!;
    expect(g.ok).toBe(true);
    const mine = g.predictions.flatMap((x, exec) =>
      x.contacts.map((k) => ({ exec, moveId: g.steps[exec].moveId, hitboxId: k.hitboxId, frame: k.frame, tick: g.steps[exec].startTick + k.tick, hurtboxId: g.steps[exec].hitboxes.find((h) => h.hitboxId === k.hitboxId)!.hurtboxId })),
    );
    expect(mine).toEqual(c.expect.contacts);
    expect(g.unpredictable.map((u) => ({ moveId: u.moveId, hitboxId: u.hitboxId, bone: u.attachBone }))).toEqual(c.expect.unattached);
    const cm = GEOTEST.tolerance.cm;
    const ue = (v: number[]) => [v[2] * 100, -v[0] * 100, v[1] * 100];
    let victims = 0;
    for (const pose of c.expect.poses) {
      const st = g.steps[pose.exec];
      const move = moveOf(p, st.moveId);
      // attacker: the step's start pose plus its root path toward the G10 point
      const s = hasRootTransform(move, st.placement.position) ? getRootSampler(move, st.placement.position).at(pose.frame) : { offset: [0, 0, 0] as [number, number, number], yawDeg: 0 };
      const yaw = st.attacker.yawDeg * (Math.PI / 180);
      const off = s.offset;
      const world = [st.attacker.position[0] + off[0] * Math.cos(yaw) - off[2] * Math.sin(yaw), 0, st.attacker.position[2] + off[0] * Math.sin(yaw) + off[2] * Math.cos(yaw)];
      const a = ue(world);
      expect(a[0], `${c.id} t${pose.tick} attacker X`).toBeCloseTo(pose.attacker[0], 1);
      expect(Math.abs(a[0] - pose.attacker[0]), `${c.id} t${pose.tick} attacker X`).toBeLessThanOrEqual(cm);
      expect(Math.abs(a[1] - pose.attacker[1]), `${c.id} t${pose.tick} attacker Y`).toBeLessThanOrEqual(cm);
      expect(Math.abs(st.attacker.yawDeg + s.yawDeg - pose.attacker[2]), `${c.id} t${pose.tick} attacker yaw`).toBeLessThanOrEqual(GEOTEST.tolerance.deg);
      // victim (where the frame is tested): step space → tick-0 space → UE cm, on the same tick
      const va = st.victimAt.find((x) => x.frame === pose.frame);
      if (!va) continue;
      victims++;
      expect(va.tick, `${c.id} frame ${pose.frame} tick`).toBe(pose.tick);
      const l = va.position;
      const vw = [st.attacker.position[0] + l[0] * Math.cos(yaw) - l[2] * Math.sin(yaw), l[1], st.attacker.position[2] + l[0] * Math.sin(yaw) + l[2] * Math.cos(yaw)];
      const v = ue(vw);
      for (let k = 0; k < 3; k++) expect(Math.abs(v[k] - pose.victim[k]), `${c.id} t${pose.tick} victim ${'XYZ'[k]}`).toBeLessThanOrEqual(cm);
      expect(st.victim.yawDeg).toBeCloseTo(pose.victimYawDeg, 5);
    }
    expect(victims).toBeGreaterThan(0);
  });

  it('carries the attacker\'s root and the dummy\'s knockback from step to step', () => {
    const p = project();
    const s = scenarioFromRoute(p, { moveIds: [FS.l1, FS.l2, FS.l3], contacts: 'geometry' });
    const r = predictScenarioTrace(p, s);
    expect(r.ok).toBe(true);
    const g = r.geometry!;
    expect(g.steps.map((x) => x.contacts.length)).toEqual([1, 1, 1]);
    const [s0, s1] = g.steps;
    expect(s0.attacker).toEqual({ position: [0, 0, 0], yawDeg: 0 });
    // l1 root motion: 0.15 m forward (done by frame 11 < c - 1); l1 reaction knocks back 0.25 m over 8 ticks
    expect(s1.attacker.position[2]).toBeCloseTo(0.15, 6);
    expect(s1.attacker.yawDeg).toBe(0);
    expect(s1.victim.position[2]).toBeGreaterThan(1.6);
    expect(s1.victim.position[2]).toBeLessThanOrEqual(1.6 + 0.25 + 1e-9);
    expect(s1.placement.position[2]).toBeCloseTo(s1.victim.position[2] - 0.15, 9);
  });

  it('out of reach: the studio predicts the miss, with the closest approach; a link that needs the hit fails like the engine', () => {
    const p = project();
    const one = predictScenarioTrace(p, scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry', distanceMeters: 3 }));
    expect(one.ok).toBe(true);
    expect(one.trace!.events.some((e) => e.type === 'contact')).toBe(false);
    const h = one.geometry!.steps[0].hitboxes[0];
    expect(h.contactFrame).toBeNull();
    expect(h.closest!.distance).toBeGreaterThan(0.5);
    // the engine reports the same miss → no difference, the comparison passes (a correct prediction of a miss)
    const rep = compareEngineTrace(p, one.trace!, { scenario: scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry', distanceMeters: 3 }) });
    expect(rep.ok, rep.text).toBe(true);

    const chain = predictScenarioTrace(p, scenarioFromRoute(p, { moveIds: [FS.l1, FS.l2], contacts: 'geometry', distanceMeters: 3 }));
    expect(chain.ok).toBe(false);
    expect(chain.problems.find((x) => x.code === 'geometry_link_not_taken')?.message).toMatch(/misses: closest/);
  });

  it('reports contact differences with the distances (late, extra, missing)', () => {
    const p = project();
    const s = scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry' });
    const base = predictScenarioTrace(p, s).trace!;
    const late = JSON.parse(JSON.stringify(base)) as typeof base;
    const c = late.events.find((e) => e.type === 'contact') as TraceContact;
    c.frame += 1;
    const rep = compareEngineTrace(p, late, { scenario: s });
    const d = rep.contactPrediction.differences.find((x) => x.kind === 'frame')!;
    expect(d.severity).toBe('error');
    expect(d.geometry).toMatchObject({ studioFrame: 10, engineFrame: 11, framesLate: 1, predictable: true });
    expect(d.geometry!.distanceAtStudioFrame!).toBeLessThanOrEqual(0);
    expect(d.message).toMatch(/engine 1 frame\(s\) late/);
    expect(rep.ok).toBe(false);

    // out of reach: an engine that reports a hit anyway is an "extra" with the studio's gap on that frame
    const far = scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry', distanceMeters: 3 });
    const rep2 = compareEngineTrace(p, base, { scenario: far });
    const x = rep2.contactPrediction.differences.find((y) => y.kind === 'extra')!;
    expect(x.geometry!.distanceAtEngineFrame!).toBeGreaterThan(0.5);
    expect(x.message).toMatch(/closest approach/);
  });

  it('bone-attached hitboxes are flagged not predictable and their differences are warnings', () => {
    const p = project();
    const l1 = moveOf(p, FS.l1) as MoveData;
    l1.hitboxes = l1.hitboxes.map((h) => ({ ...h, attachBone: 'hand_r' }));
    const s = scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry' });
    const r = predictScenarioTrace(p, s);
    expect(r.geometry!.unpredictable).toEqual([{ step: 0, moveId: FS.l1, hitboxId: l1.hitboxes[0].id, attachBone: 'hand_r' }]);
    const t = JSON.parse(JSON.stringify(r.trace)) as typeof r.trace & object;
    t.events = t.events.filter((e) => e.type !== 'contact');
    const rep = compareEngineTrace(p, t, { scenario: s });
    const d = rep.contactPrediction.differences.find((x) => x.kind === 'missing')!;
    expect(d.severity).toBe('warning');
    expect(d.message).toMatch(/not predictable without the rig/);
  });

  it('victim.enemyId tests the enemy\'s authored hurtboxes (G2), without a warning', () => {
    const p = project();
    const enemy = p.enemies[0];
    const s = scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry', enemyId: enemy.id });
    const r = predictScenarioTrace(p, s);
    expect(r.ok).toBe(true);
    expect(r.geometry!.hurtboxes).toBe(enemy.id);
    expect(r.problems.filter((x) => x.severity === 'warning').map((x) => x.code)).not.toContain('studio_only_hurtboxes');
    const h = r.geometry!.steps[0].hitboxes[0];
    if (h.contactFrame !== null) expect(resolveHurtboxes(enemy.hurtboxes).map((v) => v.id)).toContain(h.hurtboxId);
    expect(predictContacts(moveOf(p, FS.l1)).length).toBe(1);
  });

  it('G4 / G5: the victim moves every tick, so a later hitbox of the same move is tested where the knockback has carried it', () => {
    const p = project();
    const l1 = moveOf(p, FS.l1);
    const hb = l1.hitboxes[0];
    // a second hitbox, same place, 12 frames later; a strong, fast knockback with a short victim hitstop
    l1.totalFrames = Math.max(l1.totalFrames, hb.endFrame + 20);
    l1.hitboxes = [hb, { ...hb, id: 'late', startFrame: hb.endFrame + 12, endFrame: hb.endFrame + 13 }];
    l1.hitReaction = { ...l1.hitReaction!, knockbackMeters: 1.2, knockbackFrames: 4 };
    l1.hitstop = { ...l1.hitstop!, victimFrames: 2 };
    // the viewport's still dummy is hit by both
    const still = moveGeometry(l1, resolveHurtboxes(undefined), { position: [...DUMMY_HURTBOX_PLACEMENT.position] as [number, number, number], yawDeg: 180 }, false);
    expect(still.hitboxes.map((h) => h.contactFrame !== null)).toEqual([true, true]);
    // the scenario's victim has been pushed 1.2 m away by then: the late hitbox misses, by about the push
    const g = scenarioGeometry(p, scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry' }))!;
    const [first, late] = g.steps[0].hitboxes;
    expect(first.contactFrame).not.toBeNull();
    expect(late.contactFrame).toBeNull();
    expect(late.closest!.distance).toBeGreaterThan(0.8);
    const track = g.steps[0].victimAt;
    expect(track[0].position[2]).toBeCloseTo(1.6, 9);
    expect(track.at(-1)!.position[2]).toBeCloseTo(1.6 + 1.2, 6);
    // ticks follow the forward simulation: the late frames are shown after the attacker hitstop
    expect(track.at(-1)!.tick).toBeGreaterThan(track.at(-1)!.frame);
  });

  it('G9: a hitbox within 1 mm on its deciding frame is marginal; a one-frame engine difference there is marginal_placement (warning)', () => {
    expect(marginalOf({ contactFrame: 5, distances: [{ frame: 4, tick: 4, distance: 0.0004 }, { frame: 5, tick: 5, distance: -0.02 }], closest: { frame: 5, distance: -0.02 } })).toEqual({ frame: 4, gap: 0.0004 });
    expect(marginalOf({ contactFrame: 5, distances: [{ frame: 4, tick: 4, distance: 0.01 }, { frame: 5, tick: 5, distance: -0.0003 }], closest: { frame: 5, distance: -0.0003 } })).toEqual({ frame: 5, gap: -0.0003 });
    expect(marginalOf({ contactFrame: null, distances: [{ frame: 4, tick: 4, distance: 0.0009 }], closest: { frame: 4, distance: 0.0009 } })).toEqual({ frame: 4, gap: 0.0009 });
    expect(marginalOf({ contactFrame: 5, distances: [{ frame: 4, tick: 4, distance: 0.01 }, { frame: 5, tick: 5, distance: -0.01 }], closest: { frame: 5, distance: -0.01 } })).toBeUndefined();

    // pull l1's blade back until it only just reaches (bisection on the landing): the studio's contact is marginal
    const lands = (dz: number) => {
      const p = project();
      const m = moveOf(p, FS.l1);
      m.hitboxes = m.hitboxes.map((h) => ({ ...h, position: [h.position[0], h.position[1], h.position[2] + dz] }));
      const s = scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry' });
      return { p, s, g: scenarioGeometry(p, s)! };
    };
    let lo = -2;
    let hi = 0;
    expect(lands(lo).g.steps[0].contacts.length).toBe(0);
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (lands(mid).g.steps[0].contacts.length) hi = mid;
      else lo = mid;
    }
    const { p, s, g } = lands(hi);
    const h = g.steps[0].hitboxes[0];
    expect(h.marginal).toBeDefined();
    expect(g.problems.map((x) => x.code)).toContain('marginal_contact');
    const t = JSON.parse(JSON.stringify(predictScenarioTrace(p, s).trace)) as NonNullable<ReturnType<typeof predictScenarioTrace>['trace']>;
    const c = t.events.find((e) => e.type === 'contact') as TraceContact;
    c.frame += 1;
    const rep = compareEngineTrace(p, t, { scenario: s });
    const d = rep.contactPrediction.differences.find((x) => x.kind === 'frame')!;
    expect(d).toMatchObject({ severity: 'warning', marginal: true });
    expect(d.message).toMatch(/^marginal_placement: /);
    expect(rep.contactPrediction.differences.every((x) => x.severity === 'warning')).toBe(true);
  });

  it('G8: an engine contact on another hurtbox than the studio\'s weak point is a difference', () => {
    const p = project();
    const s = scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry' });
    const r = predictScenarioTrace(p, s);
    const studio = r.geometry!.steps[0].hitboxes[0].hurtboxId!;
    expect(studio).toBeTruthy();
    const same = JSON.parse(JSON.stringify(r.trace)) as NonNullable<typeof r.trace>;
    (same.events.find((e) => e.type === 'contact') as TraceContact).hurtboxId = studio;
    expect(compareEngineTrace(p, same, { scenario: s }).contactPrediction.differences).toEqual([]);
    (same.events.find((e) => e.type === 'contact') as TraceContact).hurtboxId = 'head';
    const d = compareEngineTrace(p, same, { scenario: s }).contactPrediction.differences;
    expect(d).toMatchObject([{ kind: 'hurtbox', severity: 'error' }]);
    // the parser and the serializer keep the optional field
    const back = parseEngineTrace(serializeEngineTrace(same));
    expect(back.ok).toBe(true);
    expect((back.trace!.events.find((e) => e.type === 'contact') as TraceContact).hurtboxId).toBe('head');
  });

  it('G8 box vs box tie among equal multipliers: the hurtbox choice is reported as not judged (a warning)', () => {
    const p = project();
    const enemy = p.enemies[0];
    const box = (id: string, z: number) => ({ id, name: id, shape: 'box' as const, position: [0, 1, z] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [0.6, 1.8, 0.3] as [number, number, number], damageMultiplier: 1 });
    enemy.hurtboxes = [box('front', 0.1), box('back', -0.1)];
    const l1 = moveOf(p, FS.l1);
    l1.hitboxes = l1.hitboxes.map((h) => ({ ...h, shape: 'box' as const, scale: [0.4, 0.4, 1.6] as [number, number, number] }));
    const s = scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry', enemyId: enemy.id });
    const r = predictScenarioTrace(p, s);
    const h = r.geometry!.steps[0].hitboxes[0];
    expect(h.contactFrame).not.toBeNull();
    expect(h.hurtboxTie?.slice().sort()).toEqual(['back', 'front']);
    expect(r.geometry!.problems.map((x) => x.code)).toContain('hurtbox_tie_not_judged');
    const t = JSON.parse(JSON.stringify(r.trace)) as NonNullable<typeof r.trace>;
    (t.events.find((e) => e.type === 'contact') as TraceContact).hurtboxId = h.hurtboxId === 'front' ? 'back' : 'front';
    const d = compareEngineTrace(p, t, { scenario: s }).contactPrediction.differences;
    expect(d).toMatchObject([{ kind: 'hurtbox', severity: 'warning' }]);
    expect(d[0].message).toMatch(/not judged/);
  });

  it('chain_broken: an engine that stops where the studio says the link is never taken agrees (info), and the gate says misses', () => {
    const p = project();
    const exportId = computeExportId(p);
    const chain = scenarioFromRoute(p, { moveIds: [FS.l1, FS.l2], contacts: 'geometry', distanceMeters: 3, exportId });
    // what the plugin writes on chain_broken: the first step only, its hit missed
    const t = predictScenarioTrace(p, scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry', distanceMeters: 3, exportId }), { exportId }).trace!;
    t.header.engine = 'UnrealEngine 5.7.4';
    const rep = compareEngineTrace(p, t, { scenario: chain, expectedExportId: exportId });
    expect(rep.findings.find((f) => f.code === 'chain_broken')?.severity).toBe('info');
    expect(rep.findings.find((f) => f.code === 'geometry_link_not_taken')?.severity).toBe('info');
    expect(rep.findings.some((f) => f.code === 'scenario_mismatch')).toBe(false);
    expect(rep.ok, rep.text).toBe(true);
    // an engine that played the whole chain although the studio says it breaks: a mismatch
    const full = predictScenarioTrace(p, scenarioFromRoute(p, { moveIds: [FS.l1, FS.l2], contacts: 'geometry', exportId }), { exportId }).trace!;
    const rep2 = compareEngineTrace(p, full, { scenario: chain, expectedExportId: exportId });
    expect(rep2.ok).toBe(false);

    const weapon = p.weapons.find((w) => w.moves.some((m) => m.id === FS.l1))!;
    weapon.comboRoutes.push({ ...structuredClone(weapon.comboRoutes[0]), id: 'rt_geo_test', name: 'geo test', moveIds: [FS.l1, FS.l2] });
    const e = evaluateEngine(p, weapon, { routeIds: ['rt_geo_test'], attackMoveIds: [] }, { expectedExportId: exportId, traces: [{ trace: t, scenario: chain, label: 'broken' }] });
    expect(e.units[0]).toMatchObject({ status: 'not_run', timing: 'not_run', placement: 'misses' });
    expect(e.units[0].misses?.[0]).toMatchObject({ step: 0, moveId: FS.l1, distanceMeters: 3 });
  });

  it('the reach fix plays the whole scenario again: the smallest forward shift that lands the hit', () => {
    const p = project();
    const m = moveOf(p, FS.l1);
    m.hitboxes = m.hitboxes.map((h) => ({ ...h, position: [h.position[0], h.position[1], h.position[2] - 0.5] }));
    const s = scenarioFromRoute(p, { moveIds: [FS.l1], contacts: 'geometry' });
    expect(scenarioGeometry(p, s)!.steps[0].contacts).toEqual([]);
    const fix = scenarioReachFix(p, s, 0, FS.l1, m.hitboxes[0].id)!;
    expect(fix).toBeGreaterThan(0);
    expect(fix).toBeLessThanOrEqual(0.5);
    const shifted = (dz: number) => {
      const q = structuredClone(p);
      const mm = moveOf(q, FS.l1);
      mm.hitboxes = mm.hitboxes.map((h) => ({ ...h, position: [h.position[0], h.position[1], h.position[2] + dz] }));
      return scenarioGeometry(q, s)!.steps[0].contacts.length;
    };
    expect(shifted(fix)).toBe(1);
    expect(shifted(Math.round((fix - 0.01) * 100) / 100)).toBe(0);
  });
});
