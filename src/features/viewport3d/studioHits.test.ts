import { beforeEach, describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import type { HitboxVolume, MoveData, Vec3 } from '../../types/combat';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { DUMMY } from '../../lib/constants';
import { createHitbox, createHurtbox, createMove, createTargetingSettings, createWindow } from '../../lib/factories';
import { neutralFeelTick } from '../../lib/feelTimeline';
import { evaluateRootMotion } from '../feel/rootMotion';
import { getStudioContacts, getStudioResponseFrame, getStudioTipSpeed, hasContactProvider, resetStudioBridge } from '../../store/studioBridge';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { computeHitEvents } from './hits';
import { proceduralResponseFrame, sampleProceduralTipSpeed } from './motionProbes';
import { getRootSampler, withRootMotion, withRootSampler } from './rootMotionFrame';
import { applyFovKick, createCameraFxState, restoreCameraFx } from './scene/CameraShakeRig';
import { victimTransform } from './scene/TrainingDummy';
import { dummyPlacementFromLab, dummyPositionFromLab, getStudioHitEnv, legacyHitEnv } from './studioEnv';
import { computeHitAnalysis, evaluatedFrames } from './studioHits';
import { getStudioHitAnalysis } from './useViewportData';
import { registerViewportBridge } from './viewportBridge';
import { selectClipForActiveMove } from './ViewportToolbar';

const near: Vec3 = [DUMMY.position[0], 1.1, DUMMY.position[2] - DUMMY.radius - 0.05];
const strip = (e: { hurtbox?: unknown }) => {
  const { hurtbox: _h, ...rest } = e as Record<string, unknown>;
  return rest;
};

function shortHit(start: number, end: number, extra: Partial<HitboxVolume> = {}): MoveData {
  return createMove({
    id: 'mv_short',
    totalFrames: 40,
    windows: [createWindow('startup', 0, start - 1), createWindow('active', start, end), createWindow('recovery', end + 1, 39)],
    hitboxes: [createHitbox({ id: 'hb', name: 'Jab', shape: 'sphere', position: near, scale: [0.2, 0.2, 0.2], startFrame: start, endFrame: end, ...extra })],
  });
}

beforeEach(() => {
  resetStudioBridge();
  resetLabStore();
  resetCombatStore(createDefaultProject());
});

describe('Studio hit analysis: legacy equivalence', () => {
  it('default env = computeHitEvents on every preset move (in place and with root motion)', () => {
    const project = createDefaultProject();
    const enemy = project.enemies[0];
    for (const w of project.weapons)
      for (const m of w.moves) {
        const ctx = { enemy };
        const a = computeHitAnalysis(m, ctx, undefined, legacyHitEnv());
        expect(a.events.map(strip), m.id).toEqual(computeHitEvents(m, ctx));
        expect(a.missed).toEqual([]);
        const rm = withRootMotion(m, undefined);
        expect(computeHitAnalysis(m, ctx, rm, legacyHitEnv()).events.map(strip), `${m.id} rm`).toEqual(computeHitEvents(m, ctx, undefined, rm));
      }
  });

  it('random hitboxes near the dummy agree with the capsule test', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const hbs = Array.from({ length: 60 }, (_, i) =>
      createHitbox({
        id: `r${i}`,
        shape: (['sphere', 'box', 'capsule'] as const)[i % 3],
        position: [rnd() * 1.6 - 0.8, rnd() * 2, 0.6 + rnd() * 1.6],
        rotation: [rnd() * 90, rnd() * 90, 0],
        scale: [0.05 + rnd() * 0.3, 0.05 + rnd() * 0.5, 0.05 + rnd() * 0.3],
        startFrame: Math.floor(rnd() * 20),
        endFrame: 20 + Math.floor(rnd() * 19),
      }),
    );
    const move = createMove({ totalFrames: 40, hitboxes: hbs });
    const legacy = computeHitEvents(move);
    expect(legacy.length).toBeGreaterThan(5);
    expect(computeHitAnalysis(move, {}, undefined, legacyHitEnv()).events.map(strip)).toEqual(legacy);
  });

  it('default Lab settings reproduce DUMMY exactly; contacts carry no blocked flag', () => {
    expect(dummyPositionFromLab(useLabStore.getState().dummy)).toEqual([...DUMMY.position]);
    expect(dummyPlacementFromLab(useLabStore.getState().dummy).yawDeg).toBe(180);
    const env = getStudioHitEnv(useLabStore.getState(), undefined);
    const a = computeHitAnalysis(shortHit(10, 14), {}, undefined, env);
    expect(a.contacts).toEqual([{ frame: 10, hitboxId: 'hb' }]);
  });
});

describe('Studio hit analysis: hurtboxes, guard, tick rate', () => {
  it('weak point: best = highest multiplier, damage scaled', () => {
    const head = createHurtbox({ id: 'head', name: 'Head', shape: 'sphere', position: [0, 1.65, 0], scale: [0.15, 0.15, 0.15], damageMultiplier: 1.5 });
    const body = createHurtbox({ id: 'body' });
    const move = shortHit(10, 14, { position: [0, 1.65, DUMMY.position[2] - 0.3], scale: [0.25, 0.25, 0.25] });
    const env = { ...legacyHitEnv(), hurtboxes: [body, head] };
    const legacy = computeHitAnalysis(move, {}, undefined, legacyHitEnv()).events[0];
    const ev = computeHitAnalysis(move, {}, undefined, env).events[0];
    expect(ev.hurtbox).toEqual({ id: 'head', name: 'Head', damageMultiplier: 1.5 });
    expect(ev.damage).toBeCloseTo(legacy.damage * 1.5, 9);
  });

  it('a hurtbox off the hitbox path is not hit', () => {
    const far = createHurtbox({ id: 'far', position: [3, 0.9, 0] });
    expect(computeHitAnalysis(shortHit(10, 14), {}, undefined, { ...legacyHitEnv(), hurtboxes: [far] }).events).toEqual([]);
  });

  it('guard: every contact is blocked', () => {
    useLabStore.getState().setDummy({ behavior: 'guard' });
    const env = getStudioHitEnv(useLabStore.getState(), undefined);
    const a = computeHitAnalysis(shortHit(10, 14), {}, undefined, env);
    expect(a.contacts).toEqual([{ frame: 10, hitboxId: 'hb', blocked: true }]);
    expect(a.events[0].blocked).toBe(true);
  });

  it('30 fps: discrete misses a 1-frame active window on an odd frame, swept lands on the next tick', () => {
    expect(evaluatedFrames(39, 60, 0)).toBeNull();
    expect(evaluatedFrames(10, 30, 0)).toEqual([0, 2, 4, 6, 8, 10]);
    const move = shortHit(11, 11);
    const discrete = computeHitAnalysis(move, {}, undefined, { ...legacyHitEnv(), fps: 30, sweep: false });
    expect(discrete.events).toEqual([]);
    expect(discrete.missed.map((e) => [e.hitbox.id, e.contactFrame])).toEqual([['hb', 11]]);
    const swept = computeHitAnalysis(move, {}, undefined, { ...legacyHitEnv(), fps: 30, sweep: true });
    expect(swept.events.map((e) => e.contactFrame)).toEqual([12]);
    expect(swept.missed).toEqual([]);
    // even frames are caught by both
    expect(computeHitAnalysis(shortHit(12, 12), {}, undefined, { ...legacyHitEnv(), fps: 30, sweep: false }).events).toHaveLength(1);
  });

  it('frame drops remove simulated ticks deterministically', () => {
    const a = evaluatedFrames(59, 60, 25)!;
    expect(a.length).toBeLessThan(60);
    expect(evaluatedFrames(59, 60, 25)).toEqual(a);
  });

  it('targeting toward an off-axis dummy turns the root; without targeting the sampler is evaluateRootMotion', () => {
    const move = shortHit(10, 14);
    const plain = getRootSampler(move, [1, 0, 1.6]);
    expect(plain.targeted).toBe(false);
    for (const f of [0, 5, 12.5, 39]) expect(plain.at(f)).toEqual({ ...evaluateRootMotion(move, f), trackingYawDeg: 0, warpScale: null });
    const tracked = { ...move, targeting: createTargetingSettings({ turnRateDegPerSec: 720, trackUntilFrame: 12 }) };
    const lab = { distance: 1.6, lateralOffset: 0.6 };
    const target = dummyPositionFromLab(lab);
    const s = getRootSampler(tracked, target);
    expect(s.targeted).toBe(true);
    expect(Math.abs(s.at(20).yawDeg)).toBeGreaterThan(10);
    // the targeted attack reaches the off-axis dummy, the untargeted one does not
    const env = { ...legacyHitEnv(), placement: dummyPlacementFromLab(lab) };
    expect(computeHitAnalysis(move, {}, undefined, env).events).toEqual([]);
    const frames = withRootSampler(undefined, s);
    const hits = computeHitAnalysis(tracked, {}, frames, env).events;
    expect(hits.map((e) => e.hitbox.id)).toEqual(['hb']);
    // the turn is toward the dummy's side (lateral + = right = three.js -X): yaw > 0 turns right
    expect(s.at(12).yawDeg).toBeGreaterThan(10);
  });
});

describe('bridge providers', () => {
  it('registers contacts / tip speed / response frame and unregisters', () => {
    const move = selectActiveMove(useCombatStore.getState())!;
    expect(hasContactProvider()).toBe(false);
    const off = registerViewportBridge();
    expect(hasContactProvider()).toBe(true);
    expect(getStudioContacts(move)).toEqual(getStudioHitAnalysis(move).contacts);
    const speed = getStudioTipSpeed(move)!;
    expect(speed).toHaveLength(move.totalFrames);
    expect(speed.every(Number.isFinite)).toBe(true);
    expect(getStudioResponseFrame(move)).toBe(proceduralResponseFrame(move));
    off();
    expect(hasContactProvider()).toBe(false);
  });

  it('procedural tip speed is plausible (m/s) and peaks around the active window', () => {
    const project = createDefaultProject();
    const weapon = project.weapons[0];
    const move = weapon.moves[0];
    const speed = sampleProceduralTipSpeed(move, weapon);
    expect(speed[0]).toBe(0);
    const active = move.windows.find((w) => w.type === 'active')!;
    expect(speed).toHaveLength(move.totalFrames);
    const peak = Math.max(...speed);
    const at = speed.indexOf(peak);
    // the procedural swing snaps through the active window (greatsword tip ~2 m from the hand)
    expect(at).toBeGreaterThanOrEqual(active.startFrame - 2);
    expect(at).toBeLessThanOrEqual(active.endFrame + 2);
    expect(peak).toBeGreaterThan(5);
    expect(peak).toBeLessThan(250);
    // slow wind-up before the active window
    expect(speed[Math.max(1, active.startFrame - 10)]).toBeLessThan(peak / 2);
    const rf = proceduralResponseFrame(move);
    expect(rf).not.toBeNull();
    expect(rf!).toBeGreaterThanOrEqual(1);
    expect(rf!).toBeLessThan(move.totalFrames);
  });
});

describe('feel rendering helpers', () => {
  it('victimTransform: knockback offset rotated by the tracking yaw, hitstop flash, guard push', () => {
    const base = neutralFeelTick(0).victim;
    const hit = victimTransform({ ...base, phase: 'hitstop', reaction: 'flinch', offset: [0, 0, 0.4], phaseProgress: 0 }, [0, 1]);
    expect(hit.offset).toEqual([0, 0, 0.4]);
    expect(hit.dir).toEqual([0, 1]);
    expect(hit.flash).toBe(1);
    expect(hit.tiltAngle).toBeGreaterThan(0);
    const turned = victimTransform({ ...base, phase: 'hitstun', reaction: 'flinch', offset: [0, 0, 1], phaseProgress: 0.5 }, [0, 1], 90);
    expect(turned.offset[0]).toBeCloseTo(-1, 9);
    expect(turned.offset[2]).toBeCloseTo(0, 9);
    const guard = victimTransform({ ...base, phase: 'blockstun', reaction: 'flinch', phaseProgress: 0.25 }, [0, 1]);
    expect(guard.guardPush).toBeCloseTo(0.75, 9);
    const idle = victimTransform(base, [0, 1]);
    expect(idle).toMatchObject({ tiltAngle: 0, flash: 0, guardPush: 0 });
  });

  it('fov kick is applied and restored exactly, never accumulating', () => {
    const cam = new PerspectiveCamera(42, 1, 0.1, 100);
    const st = createCameraFxState();
    for (let i = 0; i < 5; i++) {
      restoreCameraFx(cam, st);
      applyFovKick(cam, st, 6);
      expect(cam.fov).toBe(48);
    }
    restoreCameraFx(cam, st);
    expect(cam.fov).toBe(42);
    // someone else changed the fov meanwhile: left alone
    applyFovKick(cam, st, 6);
    cam.fov = 60;
    restoreCameraFx(cam, st);
    expect(cam.fov).toBe(60);
    applyFovKick(cam, st, 0);
    expect(st.fovApplied).toBe(false);
  });

  it('toolbar clip choice writes / clears the active move clip binding', () => {
    const set: (string | null)[] = [];
    selectClipForActiveMove('Slash', (n) => set.push(n));
    expect(selectActiveMove(useCombatStore.getState())!.clipBinding).toEqual({ clipName: 'Slash' });
    selectClipForActiveMove(null, (n) => set.push(n));
    expect(selectActiveMove(useCombatStore.getState())!.clipBinding).toBeUndefined();
    expect(set).toEqual(['Slash', null]);
  });
});
