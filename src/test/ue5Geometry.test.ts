// @vitest-environment node
/**
 * The geometry self test of the Unreal plugin (`-GeometryTest`, CombatForgeGeometryTest.cpp) reads
 * unreal/Fixtures/feel_showcase/geometry.cfgeomtest.json: the studio's numbers for the geometry scenario conventions G1-G13
 * (docs/phase5-contract.md 4.2), computed by src/features/exporters/ueGeometry.ts with lib/targeting, lib/feelTimeline and
 * lib/hurtbox. This checks that the checked-in file is what the studio computes today, and that every case still exercises
 * the convention it is there for (a case that silently stopped doing so would pass in the engine for the wrong reason).
 *
 * Regenerate: CF_UE_FIXTURE_DIR=unreal/Fixtures/feel_showcase npx vitest run src/test/ue5Golden.test.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { UE_GEOMETRY_FILENAME, UE_GEOMETRY_FORMAT, buildGeometryExpectations, buildGeometryTestProject } from '../features/exporters/ueGeometry';
import { compileUEData } from '../features/exporters/ueData';

const FILE = path.resolve(__dirname, '../../unreal/Fixtures/feel_showcase', UE_GEOMETRY_FILENAME);

describe('UE geometry self test expectations (studio side)', () => {
  const x = buildGeometryExpectations();
  const byId = new Map(x.cases.map((c) => [c.id, c]));

  it.runIf(existsSync(FILE))('the checked-in file equals what the studio computes', () => {
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(x)));
  });

  it('embeds its own compiled data and scenarios against it', () => {
    expect(x.format).toBe(UE_GEOMETRY_FORMAT);
    expect(x.exportId).toBe(compileUEData(buildGeometryTestProject()).exportId);
    for (const c of x.cases) {
      expect(c.scenario.contacts, c.id).toBe('geometry');
      expect(c.scenario.exportId, c.id).toBe(x.exportId);
      expect(c.expect.poses.length, c.id).toBeGreaterThan(0);
      expect(c.expect.contacts.length, c.id).toBeGreaterThan(0);
    }
  });

  it('carry + lock-on: the follow-up lands on another frame than against a victim sampled once (G4, G6, G13)', () => {
    const c = byId.get('carry_lockon_sliding')!;
    const n = c.notes as Record<string, number | null>;
    expect(n.victimSlideAtHandOverCm).toBeGreaterThan(10);
    expect(n.carriedYawDeg).not.toBeCloseTo(0, 3); // A turns, so the carried facing is not the start facing
    expect(n.startYawDeg).not.toBeCloseTo(n.carriedYawDeg!, 3); // lock-on turned B to the victim
    expect(n.contactFrameIfVictimSampledOnce).not.toBe(c.expect.contacts[1].frame);
    // the carry: B's frame 0 starts where A's frame c - 1 was
    const handOver = c.expect.poses.find((p) => p.exec === 1 && p.frame === 0)!;
    expect(handOver.tick).toBe(n.handOverTick);
  });

  it('carry + tracking: the targeted follow-up keeps the carried facing, then tracks and warps (G3, G10, G11)', () => {
    const n = byId.get('carry_tracking')!.notes as Record<string, number | null>;
    expect(n.startYawDeg).toBeCloseTo(n.carriedYawDeg!, 9);
    expect(Math.abs(n.trackingYawDeg!)).toBeGreaterThan(1);
    expect(n.warpScale).not.toBeNull();
  });

  it('lateral victim: G1 placement yaw, tracking turn and a stretched warp', () => {
    const c = byId.get('tracking_warp_lateral')!;
    const n = c.notes as Record<string, number | null>;
    expect(c.scenario.victim.lateralMeters).toBeGreaterThan(0);
    expect(n.victimYawDeg).not.toBe(180);
    expect(Math.abs(n.trackingYawDeg!)).toBeGreaterThan(1);
    expect(n.warpScale!).toBeGreaterThan(1);
    expect(c.expect.poses.every((p) => p.victimYawDeg === n.victimYawDeg)).toBe(true); // G12
  });

  it('weak point: the head hurtbox wins for the overhead hitbox, the bone-attached one is listed (G2, G7, G8)', () => {
    const c = byId.get('weak_point_enemy')!;
    expect(c.scenario.victim.enemyId).toBe('enm_fs_brute');
    expect(c.expect.contacts.map((k) => k.hurtboxId)).toContain('hurt_fs_brute_head');
    expect(new Set(c.expect.contacts.map((k) => k.hurtboxId)).size).toBeGreaterThan(1);
    expect(c.expect.unattached).toEqual([{ moveId: 'mv_geo_d', hitboxId: 'mv_geo_d_hb_hand', bone: 'hand_r' }]);
  });
});
