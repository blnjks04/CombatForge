/**
 * Motion intake tools (Phase 5, worker E): read a GLB without a browser and fit frame data to its clips.
 * All numbers come from lib/motion, which the web app's viewport and inspector call too (same loader setup, rig fit,
 * in-place playback, tip-speed function and root motion fit).
 */
import { readFile, stat } from 'node:fs/promises';
import { z } from 'zod';
import type { MoveData } from '../../types/combat';
import { getPhaseSpan } from '../../lib/phaseEdit';
import {
  analyzeClip,
  type ClipAnalysis,
  describeMotionAsset,
  extractClipRootMotion,
  findClip,
  fitMoveToClip,
  type MotionAsset,
  MotionIntakeError,
  readMotionAsset,
  type RootMotionExtraction,
} from '../../lib/motion/motionAsset';
import type { SwingProposal } from '../../lib/motion/swing';
import { ToolError, defineTool, type ToolContext, type ToolModule } from '../toolkit';
import { requireMove } from '../lookup';
import { analysisContext, moveDigest } from '../analysis';
import * as rules from '../editRules';
import { sanitizeMove } from '../sanitize';

// ----------------------------------------------------------------------------- asset cache

const cache = new Map<string, { key: string; asset: Promise<MotionAsset> }>();
const CACHE_MAX = 4;

/** Reads (or reuses, keyed by path + size + mtime) a GLB. Errors become ToolErrors the caller can act on. */
async function loadAsset(ctx: ToolContext, file: string): Promise<MotionAsset> {
  const abs = ctx.resolvePath(file);
  let key: string;
  try {
    const st = await stat(abs);
    key = `${st.size}:${st.mtimeMs}`;
  } catch {
    throw new ToolError('io_error', `Cannot read "${abs}". Pass the path of a .glb file (absolute, or relative to the server's working directory).`);
  }
  const hit = cache.get(abs);
  if (hit && hit.key === key) return hit.asset;
  const asset = readFile(abs).then((buf) => readMotionAsset(new Uint8Array(buf), abs.split(/[\\/]/).pop() ?? abs));
  asset.catch(() => cache.delete(abs));
  cache.set(abs, { key, asset });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return asset.catch((err) => {
    throw toToolError(err);
  });
}

function toToolError(err: unknown): unknown {
  if (err instanceof MotionIntakeError) return new ToolError(err.code === 'invalid_file' ? 'invalid_argument' : err.code, err.message);
  return err;
}

function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    throw toToolError(err);
  }
}

// ----------------------------------------------------------------------------- compact results

const r = (v: number, d = 3) => {
  const k = 10 ** d;
  return Math.round(v * k) / k + 0;
};

function rootMotionResult(rm: RootMotionExtraction | null) {
  if (!rm) return null;
  return {
    bone: rm.bone,
    boneRole: rm.boneRole,
    inPlace: rm.inPlace,
    reason: rm.reason,
    facingDeg: rm.facing.facingDeg,
    facingSource: rm.facing.source,
    travel: rm.travel && {
      forwardMeters: r(rm.travel.forwardMeters),
      lateralMeters: r(rm.travel.lateralMeters),
      yawDeg: r(rm.travel.yawDeg, 1),
      maxMeters: r(rm.travel.maxMeters),
      maxYawDeg: r(rm.travel.maxYawDeg, 1),
      maxVerticalMeters: r(rm.travel.maxVerticalMeters),
    },
    segments: rm.segments.map(({ id: _id, ...s }) => s),
    fitError: rm.error && {
      maxMeters: r(rm.error.maxMeters, 4),
      rmsMeters: r(rm.error.rmsMeters, 4),
      maxYawDeg: r(rm.error.maxYawDeg, 2),
      rmsYawDeg: r(rm.error.rmsYawDeg, 2),
      worstFrame: rm.error.worstFrame,
    },
    tolerance: { meters: rm.toleranceMeters, deg: rm.toleranceDeg },
  };
}

function swingResult(s: SwingProposal) {
  return {
    index: s.index,
    peakFrame: s.peakFrame,
    peakSpeed: r(s.peakSpeed, 2),
    thresholdSpeed: r(s.thresholdSpeed, 2),
    windupEndFrame: s.windupEndFrame,
    startup: s.startup,
    active: s.active,
    recoveryStartFrame: s.recoveryStartFrame,
    recovery: s.recovery,
    arcDeg: r(s.arcDeg, 1),
    pathMeters: r(s.pathMeters),
    reachMeters: r(s.reachMeters),
    direction: { lateral: r(s.direction.lateral, 2), vertical: r(s.direction.vertical, 2), forward: r(s.direction.forward, 2) },
    motionType: s.motionType,
  };
}

/** Every `step`-th value (always including the last), rounded. */
function downsample(values: readonly number[], step: number, d: number): { everyNthFrame: number; values: number[] } {
  const out: number[] = [];
  for (let i = 0; i < values.length; i += step) out.push(r(values[i], d));
  if (values.length && (values.length - 1) % step !== 0) out.push(r(values[values.length - 1], d));
  return { everyNthFrame: step, values: out };
}

function analysisResult(a: ClipAnalysis, verbose: boolean, everyNth: number) {
  const sw = a.swing;
  const out: Record<string, unknown> = {
    clip: { name: a.clip.name, durationSec: r(a.clip.durationSec, 4), frames: a.clip.frames, animatedBones: a.clip.animatedBones.length },
    totalFrames: a.move.totalFrames,
    clipBinding: a.move.clipBinding,
    rootMotion: rootMotionResult(a.rootMotion),
    tip: a.tip,
    swing: sw && {
      maxSpeed: r(sw.maxSpeed, 2),
      maxSpeedFrame: sw.maxSpeedFrame,
      peakFloor: r(sw.peakFloor, 2),
      maxReachMeters: r(sw.maxReachMeters),
      swings: sw.swings.map(swingResult),
      note: sw.note || undefined,
    },
    warnings: a.warnings,
  };
  if (verbose) {
    const rm = a.rootMotion;
    out.perFrame = {
      tipSpeed: downsample(a.speeds, everyNth, 2),
      ...(rm && rm.path.length
        ? {
            rootForward: downsample(rm.path.map((p) => p.forward), everyNth, 3),
            rootLateral: downsample(rm.path.map((p) => p.lateral), everyNth, 3),
            rootYawDeg: downsample(rm.path.map((p) => p.yawDeg), everyNth, 1),
          }
        : {}),
    };
  }
  return out;
}

// ----------------------------------------------------------------------------- shared args

const pathArg = z.string().describe('Path of the .glb (or self-contained .gltf) file: absolute, or relative to the server\'s working directory.');
const clipArg = z.string().describe('Clip name exactly as motion_inspect lists it.');
const extractArgs = {
  bone: z.string().optional().describe('Bone to extract root motion from. Default: auto (a bone named *root* that travels, else the hips / pelvis).'),
  facingDeg: z.number().optional().describe('Character facing at frame 0 in degrees from +Z (+ = right). Default: estimated from left/right bone pairs, +Z when there are none.'),
  toleranceMeters: z.number().positive().max(0.5).optional().describe('Root motion fit tolerance per segment (meters). Default 0.01.'),
  toleranceDeg: z.number().positive().max(45).optional().describe('Root motion fit tolerance per segment (degrees). Default 1.'),
};
const tipArgs = {
  tipBone: z.string().optional().describe('Bone / socket holding the weapon. Default: the timeline graph\'s choice (a weapon bone, else the right hand).'),
  bladeLength: z.number().min(0).max(5).optional().describe('Meters from the tip bone origin to the measured point along bladeAxis. Default 0 = the bone origin (what the timeline graph measures).'),
  bladeAxis: z.enum(['+x', '-x', '+y', '-y', '+z', '-z']).optional().describe('Bone-local axis the blade points along. Default +z.'),
  cutFraction: z.number().min(0.1).max(0.95).optional().describe('Cutting frames = tip speed >= cutFraction × the swing peak. Default 0.6.'),
  peakFraction: z.number().min(0.05).max(1).optional().describe('A speed peak counts as a swing when >= peakFraction × the clip\'s top speed. Default 0.5.'),
  minPeakSpeed: z.number().min(0).optional().describe('…and >= this speed (m/s). Default 2.'),
};

type TipArgs = { tipBone?: string; bladeLength?: number; bladeAxis?: '+x' | '-x' | '+y' | '-y' | '+z' | '-z'; cutFraction?: number; peakFraction?: number; minPeakSpeed?: number };
const analyzeOpts = (a: TipArgs & { bone?: string; facingDeg?: number; toleranceMeters?: number; toleranceDeg?: number }) => ({
  bone: a.bone,
  facingDeg: a.facingDeg,
  toleranceMeters: a.toleranceMeters,
  toleranceDeg: a.toleranceDeg,
  tipBone: a.tipBone,
  bladeLength: a.bladeLength,
  bladeAxis: a.bladeAxis,
  swing: { cutFraction: a.cutFraction, peakFraction: a.peakFraction, minPeakSpeed: a.minPeakSpeed },
});

const phases = (m: MoveData) => {
  const span = (p: 'startup' | 'active' | 'recovery') => {
    const s = getPhaseSpan(m, p);
    return s ? { startFrame: s.startFrame, endFrame: s.endFrame } : null;
  };
  return { totalFrames: m.totalFrames, startup: span('startup'), active: span('active'), recovery: span('recovery') };
};

// ----------------------------------------------------------------------------- tools

const motionInspect = defineTool({
  name: 'motion_inspect',
  title: 'Inspect a GLB: skeleton and clips',
  readOnly: true,
  description:
    'Reads a .glb without a browser and lists its skeleton (bone names, parents, depth) and animation clips (name, durationSec, frames = frames that play the clip once at 60 Hz, which is what motion_apply_clip sets as totalFrames, animated bone count / names). ' +
    'fitScale = the scale the studio applies so the model stands 1.8 m tall (every meter in motion_* results is in that space, the same as the web viewport); tipBone = the bone the timeline tip-speed graph measures. Textures are never decoded. ' +
    'verbose adds each bone\'s rest transform and each clip\'s animated bone names.',
  input: {
    path: pathArg,
    verbose: z.boolean().optional().describe('Add rest transforms and animated bone names. Default false.'),
  },
  handler: async (args, ctx) => {
    const asset = await loadAsset(ctx, args.path);
    const d = describeMotionAsset(asset);
    const v = args.verbose === true;
    return {
      fileName: d.fileName,
      fitScale: r(d.fitScale, 5),
      authoredHeight: r(d.authoredHeight, 4),
      boundsSource: d.boundsSource,
      tipBone: d.tipBone,
      boneCount: d.bones.filter((b) => b.isBone).length,
      bones: d.bones.map((b) => (v ? b : { name: b.name, parent: b.parent, depth: b.depth, isBone: b.isBone })),
      clips: d.clips.map((c) => ({
        name: c.name,
        durationSec: r(c.durationSec, 4),
        frames: c.frames,
        animatedBoneCount: c.animatedBones.length,
        ...(v ? { animatedBones: c.animatedBones } : {}),
      })),
      warnings: d.warnings,
    };
  },
});

const motionAnalyze = defineTool({
  name: 'motion_analyze_clip',
  title: 'Analyze a clip: root motion + swing proposal',
  readOnly: true,
  description:
    'Measures one clip on the studio\'s 60 Hz frame grid (frame f shows clip time startTimeSec + f/60, anim speed segments of moveId included) and returns: ' +
    'rootMotion = the clip\'s root travel as studio RootMotionSegment[] (forward = facing at frame 0, lateralMeters + = character\'s right, yawDeg + = turn right, meters, easings linear/ease_in/ease_out/ease_in_out) fitted piecewise within tolerance, with fitError (max / RMS deviation of the segments from the sampled path) and the bone it came from (root, else hips when the root is static); inPlace=true with a reason when the clip does not travel. ' +
    'swing = per swing a PROPOSAL with evidence: peakFrame / peakSpeed (m/s), thresholdSpeed, windupEndFrame (speed valley before the strike), active = frames whose tip speed >= cutFraction × peak, startup / recovery windows, recoveryStartFrame, arcDeg, reachMeters (max forward distance of the tip from the root while cutting), direction shares and a suggested motionType. ' +
    'Tip speed is the same function as the web timeline graph, measured on the clip played in place with the extracted root motion applied. You decide the final windows; motion_apply_clip writes them. ' +
    'verbose adds per-frame tipSpeed and root path, downsampled (everyNthFrame) and rounded.',
  input: {
    path: pathArg,
    clip: clipArg,
    moveId: z.string().optional().describe('Measure on this move\'s grid (its clipBinding.startTimeSec when bound to this clip, its anim speed). Default: the clip played once from 0.'),
    startTimeSec: z.number().min(0).optional().describe('Clip time shown at frame 0 (seconds). Default: the move\'s binding offset for this clip, else 0.'),
    ...extractArgs,
    ...tipArgs,
    extractRootMotion: z.boolean().optional().describe('false = keep the clip\'s own travel in the pose (no extraction). Default true.'),
    verbose: z.boolean().optional().describe('Add per-frame arrays. Default false.'),
    everyNthFrame: z.number().int().min(1).max(30).optional().describe('verbose: keep every n-th frame. Default 2.'),
  },
  handler: async (args, ctx) => {
    const asset = await loadAsset(ctx, args.path);
    const base = args.moveId ? requireMove(ctx.session.project, args.moveId).move : null;
    const a = guard(() =>
      analyzeClip(asset, args.clip, { ...analyzeOpts(args), startTimeSec: args.startTimeSec, extractRootMotion: args.extractRootMotion }, base),
    );
    return analysisResult(a, args.verbose === true, args.everyNthFrame ?? 2);
  },
});

const motionApply = defineTool({
  name: 'motion_apply_clip',
  title: 'Fit a move to a clip',
  description:
    'Fits a move to a clip in ONE undo step: totalFrames = frames that play the clip once (60 Hz, startTimeSec and the move\'s anim speed included) via the inspector\'s non-destructive retime; clipBinding = { clipName, startTimeSec?, rootMotionBone? }; ' +
    'rootMotion=extract (default) replaces move.rootMotion with the clip\'s extracted root motion and sets clipBinding.rootMotionBone (the viewport then plays the clip in place along that bone so the travel is not shown twice; Unreal: a root-motion montage). An in-place clip keeps the authored root motion. rootMotion=keep leaves both alone. ' +
    'windows=proposal writes the startup / active / recovery windows of one swing proposal (swingIndex, default the fastest swing) and maps the hitboxes linearly from the old active span into the new one; windows=keep (default) leaves windows and hitboxes. motionType=proposal sets the suggested motion type. ' +
    'Damage, links, cues, cancel windows and everything else are untouched (beyond clamping when the length changes). Returns before / after phases, notes, the root motion fit, revision and the move digest.',
  input: {
    path: pathArg,
    clip: clipArg,
    moveId: z.string().describe('Move to fit.'),
    startTimeSec: z.number().min(0).optional().describe('Clip time shown at frame 0 (seconds). Default: kept when the move is already bound to this clip, else 0.'),
    rootMotion: z.enum(['extract', 'keep']).optional().describe('extract (default) or keep the move\'s root motion.'),
    windows: z.enum(['keep', 'proposal']).optional().describe('keep (default) or write the swing proposal\'s phase windows.'),
    swingIndex: z.number().int().min(0).optional().describe('windows=proposal: which swing (index from motion_analyze_clip). Default: the fastest.'),
    motionType: z.enum(['keep', 'proposal']).optional().describe('keep (default) or set the swing\'s suggested motionType.'),
    ...extractArgs,
    ...tipArgs,
  },
  handler: async (args, ctx) => {
    const asset = await loadAsset(ctx, args.path);
    const { move } = requireMove(ctx.session.project, args.moveId);
    guard(() => findClip(asset, args.clip));
    const extract = (args.rootMotion ?? 'extract') === 'extract';
    const wantSwing = args.windows === 'proposal' || args.motionType === 'proposal';
    let rm: RootMotionExtraction | null = null;
    let swing: SwingProposal | null = null;
    if (wantSwing) {
      const a = guard(() => analyzeClip(asset, args.clip, { ...analyzeOpts(args), startTimeSec: args.startTimeSec, extractRootMotion: extract }, move));
      rm = a.rootMotion;
      const list = a.swing?.swings ?? [];
      if (!list.length) throw new ToolError('invalid_argument', `No swing found in clip "${args.clip}" (${a.swing?.note || 'no tip'}). Use windows=keep, or lower peakFraction / minPeakSpeed.`);
      if (args.swingIndex !== undefined) {
        swing = list[args.swingIndex] ?? null;
        if (!swing) throw new ToolError('out_of_range', `swingIndex ${args.swingIndex} out of range: the clip has ${list.length} swing(s).`);
      } else swing = list.reduce((x, y) => (y.peakSpeed > x.peakSpeed ? y : x));
    } else if (extract) {
      const grid = guard(() => fitMoveToClip(asset, move, args.clip, { startTimeSec: args.startTimeSec })).move;
      rm = guard(() => extractClipRootMotion(asset, args.clip, { ...analyzeOpts(args), move: grid }));
    }
    const res = guard(() =>
      fitMoveToClip(asset, move, args.clip, {
        rootMotion: extract ? rm : undefined,
        startTimeSec: args.startTimeSec,
        windows: args.windows === 'proposal' && swing ? { startup: swing.startup, active: swing.active, recovery: swing.recovery } : undefined,
        motionType: args.motionType === 'proposal' && swing ? swing.motionType : undefined,
      }),
    );
    const san = sanitizeMove(res.move, undefined, ctx.session.project, { replacingMoveId: move.id, reportDefaults: false });
    ctx.session.mutate(`Fit move to clip "${args.clip}"`, (d) => rules.replaceMove(d, move.id, san.value));
    const after = requireMove(ctx.session.project, move.id).move;
    return {
      moveId: move.id,
      revision: ctx.session.revision,
      before: phases(move),
      after: phases(after),
      clipBinding: after.clipBinding,
      notes: res.notes,
      rootMotion: rootMotionResult(rm),
      swing: swing ? swingResult(swing) : null,
      adjustments: san.adjustments,
      digest: moveDigest(after, analysisContext(ctx.session.project)),
    };
  },
});

export const tools: ToolModule = [motionInspect, motionAnalyze, motionApply];
