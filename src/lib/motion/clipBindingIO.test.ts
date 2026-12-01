// @vitest-environment node
/** Phase 5 `ClipBinding.rootMotionBone`: optional, round-trips through the file, absent = byte-identical to before. */
import { describe, expect, it } from 'vitest';
import { getPresetById } from '../../data/presets/defaultPresets';
import type { CombatProject } from '../../types/combat';
import { normalizeMove, parseProjectJSON, serializeProject } from '../projectIO';

function project(): CombatProject {
  return getPresetById('soulslike_sample')!.build();
}

describe('ClipBinding.rootMotionBone in project files', () => {
  it('absent: the file and the parsed project are unchanged (no key appears)', () => {
    const p = project();
    p.weapons[0].moves[0].clipBinding = { clipName: 'Attack', startTimeSec: 0.25 };
    const text = serializeProject(p);
    expect(text).not.toContain('rootMotionBone');
    const back = parseProjectJSON(text);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.project.weapons[0].moves[0].clipBinding).toEqual({ clipName: 'Attack', startTimeSec: 0.25 });
    expect(serializeProject(back.project)).toBe(text);
  });

  it('present: round-trips unchanged', () => {
    const p = project();
    p.weapons[0].moves[0].clipBinding = { clipName: 'Attack', rootMotionBone: 'mixamorig:Hips' };
    const text = serializeProject(p);
    const back = parseProjectJSON(text);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.project.weapons[0].moves[0].clipBinding).toEqual({ clipName: 'Attack', rootMotionBone: 'mixamorig:Hips' });
    expect(serializeProject(back.project)).toBe(text);
  });

  it('sanitizer: trims, drops empty / non-string, caps at 128 chars', () => {
    const base = project().weapons[0].moves[0];
    const bind = (v: unknown) => normalizeMove({ ...base, clipBinding: { clipName: 'A', rootMotionBone: v } })!.clipBinding;
    expect(bind('  root  ')).toEqual({ clipName: 'A', rootMotionBone: 'root' });
    expect(bind('')).toEqual({ clipName: 'A' });
    expect(bind('   ')).toEqual({ clipName: 'A' });
    expect(bind(42)).toEqual({ clipName: 'A' });
    expect(bind('x'.repeat(300))!.rootMotionBone).toHaveLength(128);
  });
});
