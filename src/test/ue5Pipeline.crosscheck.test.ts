import { describe, expect, it } from 'vitest';
import type { CombatProject, MoveData } from '../types/combat';
import { FEEDBACK_CUE_TYPES } from '../lib/constants';
import { createFeedbackCue, createRootMotionSegment } from '../lib/factories';
import { PROJECT_PRESETS, createDefaultProject } from '../data/presets/defaultPresets';
import { exportUE5, type ExportFile } from '../features/exporters/exporters';
import { buildMoveNaming } from '../features/exporters/exportCommon';
import {
  TRACK_PREFIX,
  UE_FPS,
  buildPipelineMoves,
  cueTag,
  defaultMontagePath,
  framesToSecondsUE,
  rangeSecondsUE,
  windowTag,
  type PipelineMove,
} from '../features/exporters/exportUE5Pipeline';

/*
 * Cross-checks between the UE5 Editor Python importer (import_combatforge.py), the GAS C++
 * runtime (CombatNotifyStates / GA_CombatMove) and the rest of the UE5 export, over EVERY preset
 * plus a project with custom v2 data (root motion, cues of all types, explicit montage paths).
 * Complements src/features/exporters/ue5Pipeline.test.ts, which checks the default project in depth.
 */

const byName = (files: ExportFile[], name: string) => {
  const f = files.find((x) => x.filename === name);
  if (!f) throw new Error(`missing ${name}: ${files.map((x) => x.filename).join(', ')}`);
  return f.content;
};

function embeddedMoves(script: string): PipelineMove[] {
  const m = /^CF_DATA_JSON = """\n([\s\S]*?)\n"""$/m.exec(script);
  if (!m) throw new Error('CF_DATA_JSON literal not found');
  return JSON.parse(m[1].replace(/\\(["\\])/g, '$1')) as PipelineMove[];
}

const allMoves = (p: CombatProject): MoveData[] => p.weapons.flatMap((w) => w.moves);
const findMove = (p: CombatProject, id: string) => allMoves(p).find((m) => m.id === id)!;

/** Default project + custom v2 data on a few moves. */
function customProject(): CombatProject {
  const p = createDefaultProject();
  const l1 = findMove(p, 'mv_gs_l1');
  l1.ueMontagePath = '/Game/Anims/Greatsword/AM_GS_Swing_A';
  l1.rootMotion = [createRootMotionSegment({ id: 'rm_x1', startFrame: 4, endFrame: 22, forwardMeters: 1.2, yawDeg: 15 })];
  l1.feedbackCues = FEEDBACK_CUE_TYPES.map((type, i) => createFeedbackCue({ id: `cue_x${i}`, type, frame: 10 + i * 5, intensity: 0.5 + i * 0.1 }));
  const kt = findMove(p, 'mv_kt_l1');
  kt.ueMontagePath = '/MyPlugin/Katana/AM_KT_Light1.AM_KT_Light1';
  kt.feedbackCues = [createFeedbackCue({ id: 'cue_k1', frame: kt.totalFrames - 1, type: 'camera_shake', durationFrames: 9, pitch: 1.3 })];
  return p;
}

interface Case {
  id: string;
  project: () => CombatProject;
}
const CASES: Case[] = [...PROJECT_PRESETS.map((p) => ({ id: p.id, project: () => p.build() })), { id: 'custom_v2', project: customProject }];

const iniTags = (ini: string) => [...ini.matchAll(/\+GameplayTagList=\(Tag="([^"]+)"/g)].map((m) => m[1]);

describe.each(CASES)('UE5 pipeline cross-checks: $id', ({ project: build }) => {
  const project = build();
  const files = exportUE5(project);
  const script = byName(files, 'import_combatforge.py');
  const plan = embeddedMoves(script);
  const naming = buildMoveNaming(project.weapons);

  it('every move gets exactly one montage entry (explicit path or the default rule), in DataTable row order', () => {
    const moves = allMoves(project);
    expect(plan).toHaveLength(moves.length);
    const rows = (JSON.parse(byName(files, 'DT_CombatMoves.json')) as { Name: string }[]).map((r) => r.Name);
    expect(plan.map((m) => m.row)).toEqual(rows);
    expect(new Set(plan.map((m) => m.row)).size).toBe(plan.length);
    for (const mv of moves) {
      const row = naming.get(mv.id)!.rowName;
      const entry = plan.filter((m) => m.row === row);
      expect(entry, row).toHaveLength(1);
      const explicit = mv.ueMontagePath?.trim();
      expect(entry[0].montage).toBe(explicit || defaultMontagePath(row));
      expect(entry[0].explicitMontage).toBe(!!explicit);
      expect(entry[0].totalFrames).toBe(mv.totalFrames);
      expect(entry[0].displayName).toBe(mv.name);
      // listed in the script's header summary too
      expect(script).toContain(entry[0].montage);
    }
  });

  it('the plan equals buildPipelineMoves and lists one move line per montage in the header', () => {
    expect(plan).toEqual(buildPipelineMoves(project.weapons));
    const total = plan.reduce((s, m) => s + m.notifies.length, 0);
    expect(script).toContain(`# Moves (${plan.length}, ${total} notifies):`);
  });

  it('tracks are CF_-owned: plan names are prefix-less, unique per move and follow the lane naming', () => {
    expect(TRACK_PREFIX).toBe('CF_');
    for (const m of plan) {
      const names = m.tracks.map((t) => t.name);
      expect(new Set(names).size, m.row).toBe(names.length);
      for (const n of names) {
        expect(n.startsWith(TRACK_PREFIX), n).toBe(false); // the script prepends TRACK_PREFIX once
        expect(n).toMatch(/^(Win_[A-Za-z]+|Hitbox|Cue)(_\d+)?$/);
      }
      for (const n of m.notifies) expect(names, `${m.row}:${n.track}`).toContain(n.track);
      for (const t of m.tracks) {
        expect(t.color).toHaveLength(4);
        for (const c of t.color) expect(c >= 0 && c <= 1).toBe(true);
      }
    }
    // every track the script creates, and every notify it places, goes through TRACK_PREFIX
    expect(script).toContain('name = TRACK_PREFIX + track["name"]');
    expect(script).toContain('TRACK_PREFIX + item["track"]');
    expect(script).not.toMatch(/add_animation_notify_track\(montage, "/); // no hard-coded (non-CF_) track names
  });

  it('notify times are frame / 60: every window, hitbox and cue maps 1:1 to its frames and fits inside the montage', () => {
    expect(UE_FPS).toBe(60);
    for (const mv of allMoves(project)) {
      const m = plan.find((x) => x.row === naming.get(mv.id)!.rowName)!;
      const windows = m.notifies.filter((n) => n.kind === 'window');
      const hitboxes = m.notifies.filter((n) => n.kind === 'hitbox');
      const cues = m.notifies.filter((n) => n.kind === 'cue');
      expect(windows).toHaveLength(mv.windows.length);
      expect(hitboxes).toHaveLength(mv.hitboxes.length);
      expect(cues).toHaveLength(mv.feedbackCues?.length ?? 0);
      // the multiset of window ranges per type is preserved
      const key = (t: string, s: number, e: number) => `${t}:${s}-${e}`;
      const src = mv.windows.map((w) => key(windowTag(w.type), w.startFrame, w.endFrame)).sort();
      expect(windows.map((n) => (n.kind === 'window' ? key(n.tag, n.startFrame, n.endFrame) : '')).sort()).toEqual(src);
      const hbSrc = mv.hitboxes.map((h) => `${h.name}:${h.startFrame}-${h.endFrame}`).sort();
      expect(hitboxes.map((n) => (n.kind === 'hitbox' ? `${n.name}:${n.startFrame}-${n.endFrame}` : '')).sort()).toEqual(hbSrc);
      expect(cues.map((n) => n.startFrame).sort((a, b) => a - b)).toEqual((mv.feedbackCues ?? []).map((c) => c.frame).sort((a, b) => a - b));
      const length = mv.totalFrames / 60;
      for (const n of m.notifies) {
        const start = framesToSecondsUE(n.startFrame);
        expect(start).toBe(n.startFrame / 60);
        expect(start).toBeGreaterThanOrEqual(0);
        if (n.kind !== 'cue') {
          const dur = rangeSecondsUE(n.startFrame, n.endFrame);
          expect(dur).toBe((n.endFrame - n.startFrame + 1) / 60);
          expect(dur).toBeGreaterThan(0);
          expect(start + dur).toBeLessThanOrEqual(length + 1e-9);
        } else {
          expect(start).toBeLessThan(length);
        }
      }
    }
  });

  it('every gameplay tag used by the Python, the GAS C++ and the plan is declared in DefaultGameplayTags.ini (once)', () => {
    const ini = byName(files, 'DefaultGameplayTags.ini');
    const tags = iniTags(ini);
    expect(new Set(tags).size).toBe(tags.length);
    const declared = (t: string) => tags.includes(t) || tags.some((x) => x.startsWith(`${t}.`));
    const used = new Set<string>();
    for (const name of ['import_combatforge.py', 'CombatNotifyStates.h', 'CombatNotifyStates.cpp', 'GA_CombatMove.h', 'GA_CombatMove.cpp']) {
      for (const m of byName(files, name).matchAll(/"(Combat\.[A-Za-z0-9_.]+)"/g)) used.add(m[1]);
    }
    for (const m of plan) for (const n of m.notifies) used.add(n.tag);
    for (const t of used) expect(declared(t), t).toBe(true);
    // cue tags are declared for every cue type, not just the ones used
    for (const c of FEEDBACK_CUE_TYPES) expect(tags).toContain(cueTag(c));
    // every move's own tag is declared too
    for (const mv of allMoves(project)) expect(tags).toContain(naming.get(mv.id)!.tag);
  });

  it('every GAS header has a .cpp partner that includes it first and defines its classes', () => {
    const headers = files.filter((f) => f.filename.endsWith('.h') && files.some((c) => c.filename === f.filename.replace(/\.h$/, '.cpp')));
    expect(headers.map((h) => h.filename).sort()).toEqual(['CombatNotifyStates.h', 'GA_CombatMove.h']);
    for (const h of headers) {
      const cpp = byName(files, h.filename.replace(/\.h$/, '.cpp'));
      const firstInclude = /^#include "([^"]+)"/m.exec(cpp)?.[1];
      expect(firstInclude).toBe(h.filename);
      const classes = [...h.content.matchAll(/^class (U\w+) : public \w+$/gm)].map((m) => m[1]);
      expect(classes.length, h.filename).toBeGreaterThan(0);
      for (const cls of classes) expect(cpp, cls).toContain(`${cls}::`);
      // the generated.h include matches the file name (UHT requirement)
      expect(h.content).toContain(`#include "${h.filename.replace(/\.h$/, '.generated.h')}"`);
    }
    // the standalone row struct header has no partner and is the only other header
    expect(files.filter((f) => f.filename.endsWith('.h')).map((f) => f.filename).sort()).toEqual(['CombatMoveData.h', 'CombatNotifyStates.h', 'GA_CombatMove.h']);
  });

  it('is deterministic: two exports are byte-identical and exporting does not touch the project', () => {
    const before = JSON.stringify(project);
    const again = exportUE5(build());
    expect(again.map((f) => f.filename)).toEqual(files.map((f) => f.filename));
    for (const f of files) expect(byName(again, f.filename), f.filename).toBe(f.content);
    exportUE5(project);
    expect(JSON.stringify(project)).toBe(before);
    expect(new Set(files.map((f) => f.filename)).size).toBe(files.length);
  });
});

describe('UE5 pipeline: custom v2 data reaches the importer', () => {
  const project = customProject();
  const files = exportUE5(project);
  const plan = embeddedMoves(byName(files, 'import_combatforge.py'));

  it('explicit montage paths are used verbatim; other moves keep the default rule', () => {
    expect(plan.find((m) => m.row === 'Greatsword_Light1')).toMatchObject({ montage: '/Game/Anims/Greatsword/AM_GS_Swing_A', explicitMontage: true });
    expect(plan.find((m) => m.row === 'Katana_Light1')).toMatchObject({ montage: '/MyPlugin/Katana/AM_KT_Light1.AM_KT_Light1', explicitMontage: true });
    expect(plan.filter((m) => m.explicitMontage)).toHaveLength(2);
  });

  it('cues of all types become CF_Cue notifies with their tags; the last-frame cue is kept', () => {
    const l1 = plan.find((m) => m.row === 'Greatsword_Light1')!;
    const cues = l1.notifies.filter((n) => n.kind === 'cue');
    expect(cues.map((c) => c.tag)).toEqual(FEEDBACK_CUE_TYPES.map(cueTag));
    expect(cues.map((c) => c.startFrame)).toEqual(FEEDBACK_CUE_TYPES.map((_, i) => 10 + i * 5));
    expect(cues.every((c) => c.track === 'Cue')).toBe(true); // different frames share one lane
    const kt = plan.find((m) => m.row === 'Katana_Light1')!;
    const last = kt.notifies.find((n) => n.kind === 'cue')!;
    expect(last).toMatchObject({ startFrame: kt.totalFrames - 1, durationFrames: 9, pitch: 1.3, tag: 'Combat.Cue.CameraShake' });
  });

  it('the GAS C++ is generic: custom v2 data does not change it', () => {
    const ref = exportUE5(createDefaultProject());
    for (const name of ['CombatNotifyStates.h', 'CombatNotifyStates.cpp', 'GA_CombatMove.h', 'GA_CombatMove.cpp']) {
      expect(byName(files, name), name).toBe(byName(ref, name));
    }
  });
});
