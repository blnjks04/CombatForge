/**
 * Phase 4 Studio hit detection: the move's hitboxes vs the dummy's HURTBOXES at the Lab dummy
 * placement, sampled like a game running at `previewFps` (with deterministic frame drops), either
 * discretely (only the simulated ticks) or swept (sub-steps between ticks = every 60 Hz frame,
 * the contact registers on the tick that reaches it).
 *
 * With the default environment (60 fps, no drops, implicit default hurtbox at DUMMY) the result is
 * identical to `computeHitEvents` (same frames, same hitboxes, same points and numbers).
 */
import type { HitboxVolume, MoveData } from '../../types/combat';
import type { DamageContext } from '../../lib/combatMath';
import { computeHitDamage, computeHitPoise, lastFrame } from '../../lib/combatMath';
import type { ContactEvent } from '../../lib/feelTimeline';
import { DUMMY } from '../../lib/constants';
import { DEFAULT_HURTBOX_ID, type HurtboxHit, intersectHitboxHurtbox, placeHurtbox, testHitboxAgainstHurtboxes } from '../../lib/hurtbox';
import { isTickDropped } from '../../lib/tickRate';
import { type AttachFrameAt, type Capsule, getDummyCapsule, intersectHitboxCapsule } from './collision';
import { hitboxInFrame } from './gizmoMath';
import type { HitEvent } from './hits';
import type { StudioHitEnv } from './studioEnv';

export interface HitSampling {
  fps: number;
  /** Move frames per simulated tick (60 / fps). */
  step: number;
  sweep: boolean;
  frameDropPct: number;
  /** Move frames the simulation evaluates; null = every frame (60 fps, no drops). */
  frames: number[] | null;
}

export interface HitAnalysis {
  /** Hits under the current sampling (what the preview / timeline use). */
  events: HitEvent[];
  /** Contacts for lib/feelTimeline (frame, hitboxId, blocked). */
  contacts: ContactEvent[];
  /** Hits a 60 fps swept check lands (reference). Same array as `events` at 60 fps without drops. */
  reference: HitEvent[];
  /** Reference hits the current sampling misses entirely. */
  missed: HitEvent[];
  sampling: HitSampling;
}

/** Frames a `fps` simulation evaluates over [0, last] (drops removed); null = all frames. */
export function evaluatedFrames(last: number, fps: number, frameDropPct: number): number[] | null {
  const f0 = Number.isFinite(fps) && fps > 0 ? Math.min(60, fps) : 60;
  const step = 60 / f0;
  const drops = Number.isFinite(frameDropPct) && frameDropPct > 0;
  if (step === 1 && !drops) return null;
  const out: number[] = [];
  for (let k = 0; ; k++) {
    const f = Math.floor(k * step + 1e-9);
    if (f > last) break;
    if (drops && isTickDropped(k, frameDropPct)) continue;
    if (out[out.length - 1] !== f) out.push(f);
  }
  return out;
}

interface RawHit {
  hitbox: HitboxVolume;
  contactFrame: number;
  best: HurtboxHit;
}

function toEvents(move: MoveData, ctx: DamageContext, raw: RawHit[], blocked: boolean): HitEvent[] {
  // Stable sort keeps authoring order for simultaneous hits (same as computeHitEvents).
  const sorted = [...raw].sort((a, b) => a.contactFrame - b.contactFrame);
  const maxPoise = ctx.enemy && ctx.enemy.maxPoise > 0 ? ctx.enemy.maxPoise : Infinity;
  let cum = 0;
  let broken = false;
  return sorted.map((r) => {
    const mult = r.best.damageMultiplier;
    const base = computeHitDamage(move, r.hitbox, ctx);
    const poise = computeHitPoise(move, r.hitbox);
    cum += poise;
    const poiseBreak = !broken && cum >= maxPoise;
    if (poiseBreak) broken = true;
    const ev: HitEvent = {
      hitbox: r.hitbox,
      contactFrame: r.contactFrame,
      point: r.best.result.point,
      damage: mult === 1 ? base : base * mult,
      poise,
      cumulativePoise: cum,
      poiseBreak,
      hurtbox: { id: r.best.volume.id, name: r.best.volume.name, damageMultiplier: mult },
    };
    if (blocked) ev.blocked = true;
    return ev;
  });
}

/** The dummy the Studio hit test aims at: its owner-space hurtboxes and where it stands in attacker space. */
export type StudioHitTarget = Pick<StudioHitEnv, 'hurtboxes' | 'placement'>;

/**
 * True for the pre-v3 target: only the implicit default body at the default dummy spot. Its hits
 * are tested with the legacy capsule (`getDummyCapsule`) so points / frames stay bit-identical
 * (placing the default volume by yaw 180 is equal up to float noise only).
 */
function isLegacyTarget(env: StudioHitTarget): boolean {
  const v = env.hurtboxes;
  const p = env.placement;
  return (
    v.length === 1 &&
    v[0].id === DEFAULT_HURTBOX_ID &&
    p.position[0] === DUMMY.position[0] &&
    p.position[1] === DUMMY.position[1] &&
    p.position[2] === DUMMY.position[2] &&
    (p.yawDeg ?? 0) === 180
  );
}

function legacyHit(hb: HitboxVolume, cap: Capsule, volume: StudioHitEnv['hurtboxes'][number]): HurtboxHit | null {
  const result = intersectHitboxCapsule(hb, cap);
  return result.hit ? { volume, index: 0, result, damageMultiplier: 1 } : null;
}

export interface StudioHitTest {
  /** The hit of a hitbox already placed in attacker space (root motion / attach applied), or null. */
  test(placed: HitboxVolume): HurtboxHit | null;
  /** Surface separation (m) of that hitbox from the nearest hurtbox: <= 0 overlaps (same geometry as `test`). */
  distance(placed: HitboxVolume): number;
}

/**
 * The Studio's per-frame hit test against `target` (pure; used by `computeHitAnalysis` and by the engine-trace
 * geometry prediction): the legacy capsule for the implicit default body at the default dummy spot (bit-identical to
 * the pre-v3 test), else `testHitboxAgainstHurtboxes` at the target's placement.
 */
export function createStudioHitTest(target: StudioHitTarget): StudioHitTest {
  const legacyCap = isLegacyTarget(target) ? getDummyCapsule() : null;
  return {
    test(placed) {
      if (legacyCap) return legacyHit(placed, legacyCap, target.hurtboxes[0]);
      return testHitboxAgainstHurtboxes(placed, target.hurtboxes, target.placement).best;
    },
    distance(placed) {
      if (legacyCap) return intersectHitboxCapsule(placed, legacyCap).distance;
      let d = Infinity;
      for (const v of target.hurtboxes) d = Math.min(d, intersectHitboxHurtbox(placed, placeHurtbox(v, target.placement)).distance);
      return d;
    },
  };
}

/**
 * Hits of `move` against the dummy hurtboxes of `env`. `frames(hb)` returns per-frame WORLD frames
 * (root motion / targeting × bone attach); undefined = the hitbox is static in attacker space.
 */
export function computeHitAnalysis(
  move: MoveData,
  ctx: DamageContext,
  frames: ((hb: HitboxVolume) => AttachFrameAt | undefined) | undefined,
  env: StudioHitEnv,
): HitAnalysis {
  const last = lastFrame(move);
  const evalFrames = evaluatedFrames(last, env.fps, env.frameDropPct);
  const fps = Number.isFinite(env.fps) && env.fps > 0 ? Math.min(60, env.fps) : 60;
  const sampling: HitSampling = { fps, step: 60 / fps, sweep: env.sweep, frameDropPct: env.frameDropPct, frames: evalFrames };

  const hitTest = createStudioHitTest(env);
  const refRaw: RawHit[] = [];
  const curRaw: RawHit[] = [];
  for (const hb of move.hitboxes) {
    const start = Math.max(0, Math.round(hb.startFrame));
    const end = Math.min(Math.round(hb.endFrame), Math.floor(last));
    if (end < start) continue;
    const at = frames?.(hb);
    const testAt = (f: number): HurtboxHit | null => {
      const m = at ? at(f) : null;
      return hitTest.test(m ? hitboxInFrame(hb, m) : hb);
    };
    // Static hitboxes (no per-frame transform) are tested once (the pre-v3 fast path).
    const staticHit = at ? undefined : testAt(start);

    // 60 fps reference: first overlapping frame of [start, end].
    let ref: RawHit | null = null;
    if (!at) {
      if (staticHit) ref = { hitbox: hb, contactFrame: start, best: staticHit };
    } else {
      for (let f = start; f <= end; f++) {
        const b = testAt(f);
        if (b) {
          ref = { hitbox: hb, contactFrame: f, best: b };
          break;
        }
      }
    }
    if (ref) refRaw.push(ref);

    if (!evalFrames) {
      if (ref) curRaw.push(ref);
      continue;
    }
    if (env.sweep) {
      // Swept: the 60 Hz frames between ticks are tested; the hit registers on the first tick >= contact.
      if (!ref) continue;
      const tickFrame = evalFrames.find((f) => f >= ref!.contactFrame);
      if (tickFrame !== undefined) curRaw.push({ ...ref, contactFrame: tickFrame });
      continue;
    }
    // Discrete: only simulated tick frames inside the hitbox range are tested.
    for (const f of evalFrames) {
      if (f < start) continue;
      if (f > end) break;
      const b = at ? testAt(f) : staticHit;
      if (b) {
        curRaw.push({ hitbox: hb, contactFrame: f, best: b });
        break;
      }
    }
  }

  const reference = toEvents(move, ctx, refRaw, env.blocked);
  const events = evalFrames ? toEvents(move, ctx, curRaw, env.blocked) : reference;
  const landedIds = new Set(events.map((e) => e.hitbox.id));
  const missed = evalFrames ? reference.filter((e) => !landedIds.has(e.hitbox.id)) : [];
  const contacts: ContactEvent[] = events.map((e) =>
    env.blocked ? { frame: e.contactFrame, hitboxId: e.hitbox.id, blocked: true } : { frame: e.contactFrame, hitboxId: e.hitbox.id },
  );
  return { events, contacts, reference, missed, sampling };
}
