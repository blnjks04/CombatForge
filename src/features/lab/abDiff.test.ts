import { describe, expect, it } from 'vitest';
import { createHitbox, createMove } from '../../lib/factories';
import { NEW_HIT_REACTION } from '../../lib/feelDefaults';
import { diffMoves, formatDelta, formatDiffValue } from './abDiff';

const base = () =>
  createMove({
    name: 'A',
    feedbackCues: [{ id: 'c1', frame: 12, type: 'sfx_impact', intensity: 0.7 }],
    hitReaction: { ...NEW_HIT_REACTION, hitstunFrames: 30 },
  });

describe('A/B diff', () => {
  it('identical moves have no rows', () => {
    const a = base();
    expect(diffMoves(a, structuredClone(a))).toEqual([]);
  });

  it('reports stats, hitstop, reaction, cue and derived metrics with deltas', () => {
    const a = base();
    const b = structuredClone(a);
    b.baseDamage = 55;
    b.hitstopFrames = 9;
    b.hitReaction = { ...b.hitReaction!, hitstunFrames: 20 };
    b.feedbackCues = [{ ...b.feedbackCues![0], trigger: 'on_hit' }];
    const rows = diffMoves(a, b);
    const by = (k: string) => rows.find((r) => r.key === k);
    expect(by('s.damage')).toMatchObject({ before: 40, after: 55, delta: 15, group: 'Stats' });
    expect(by('hs.att')).toMatchObject({ before: 4, after: 9, delta: 5 });
    expect(by('hs.vic')).toMatchObject({ before: 4, after: 9 });
    expect(by('r.hitstun')).toMatchObject({ before: 30, after: 20, delta: -10 });
    expect(by('c.c1.trigger')).toMatchObject({ before: 'frame', after: 'on_hit', delta: null });
    // derived: on-hit advantage = victim (Nv + stun + 1) − attacker (Na + 40 − 12)
    expect(by('d.advHit')).toMatchObject({ before: 4 + 30 + 1 - (4 + 28), after: 9 + 20 + 1 - (9 + 28) });
    // real duration grows with the attacker hitstop (+5)
    expect(by('d.real')?.delta).toBe(5);
    // groups come in display order (Derived first)
    expect(rows[0].group).toBe('Derived');
  });

  it('windows by type, phase lengths and total', () => {
    const a = base();
    const b = structuredClone(a);
    const act = b.windows.find((w) => w.type === 'active')!;
    act.endFrame = 19;
    b.totalFrames = 44;
    b.windows.find((w) => w.type === 'recovery')!.endFrame = 43;
    const rows = diffMoves(a, b);
    const keys = rows.map((r) => r.key);
    expect(keys).toEqual(expect.arrayContaining(['w.active.0.end', 'w.recovery.0.end', 'd.total', 'd.active']));
    expect(rows.find((r) => r.key === 'd.active')).toMatchObject({ before: 6, after: 8, delta: 2, unit: 'f' });
  });

  it('added / removed entities give one summary row', () => {
    const a = base();
    const b = structuredClone(a);
    const extra = createHitbox({ name: 'Tip', startFrame: 14, endFrame: 16 });
    b.hitboxes.push(extra);
    b.feedbackCues = [];
    const rows = diffMoves(a, b);
    const hb = rows.find((r) => r.key === `h.${extra.id}`);
    expect(hb).toMatchObject({ before: null, after: '14–16f', group: 'Hitboxes' });
    const cue = rows.find((r) => r.key === 'c.c1');
    expect(cue?.after).toBeNull();
    expect(cue?.before).toContain('sfx_impact');
    expect(rows.filter((r) => r.key.startsWith(`h.${extra.id}`))).toHaveLength(1);
  });

  it('formatting', () => {
    expect(formatDelta(3)).toBe('+3');
    expect(formatDelta(-0.5)).toBe('−0.5');
    expect(formatDelta(null)).toBe('');
    expect(formatDiffValue(null)).toBe('—');
    expect(formatDiffValue(1.23456)).toBe('1.235');
  });
});
