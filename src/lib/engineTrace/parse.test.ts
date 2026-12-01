import { describe, expect, it } from 'vitest';
import { parseEngineTrace, serializeEngineTrace } from './parse';
import { predictScenarioTrace } from './scenario';
import { example2, projectOf } from './testMoves';

const H = '{"type":"header","format":"combatforge.trace.v1","engine":"UE 5.7.1","tickRate":60}';
const start = (tick = 0, exec = 0, extra = '') => `{"type":"move_start","tick":${tick},"t":0,"actor":"player","exec":${exec},"moveId":"mv_a"${extra}}`;
const codes = (text: string) => parseEngineTrace(text).problems.map((p) => `${p.line}:${p.severity}:${p.code}`);

describe('parseEngineTrace', () => {
  it('round-trips the predicted trace of a chain (serialize → parse → serialize is identical)', () => {
    const { source, target } = example2(16);
    const r = predictScenarioTrace(
      projectOf([source, target]),
      { format: 'combatforge.scenario.v1', name: 'rt', victim: { mode: 'hit' }, contacts: 'forced', steps: [{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }] },
      { frames: true, exportId: 'abc' },
    );
    const text = serializeEngineTrace(r.trace!);
    const p = parseEngineTrace(text);
    expect(p.problems).toEqual([]);
    expect(p.ok).toBe(true);
    expect(p.trace).toEqual(r.trace);
    expect(serializeEngineTrace(p.trace!)).toBe(text);
    expect(p.lines.get(p.trace!.events[0])).toBe(2);
  });

  it('is tolerant: unknown optional fields dropped, unknown event types skipped with a warning, blank lines, CRLF, BOM, missing t', () => {
    const text = '﻿' + [H, '', start(0, 0, ',"montage":"/Game/X"'), '{"type":"footstep","tick":1,"t":0,"actor":"player","exec":0}', '{"type":"move_end","tick":2,"actor":"player","exec":0,"moveId":"mv_a","frame":2,"reason":"finished"}'].join('\r\n');
    const p = parseEngineTrace(text);
    expect(p.ok).toBe(true);
    expect(p.problems.map((x) => `${x.line}:${x.severity}:${x.code}`)).toEqual(['4:warning:unknown_event', '5:warning:missing_t']);
    expect(p.trace!.events[0]).toEqual({ type: 'move_start', tick: 0, t: 0, actor: 'player', exec: 0, moveId: 'mv_a' });
    expect(p.trace!.events[1]).toMatchObject({ type: 'move_end', t: 2 / 60 });
  });

  it('is strict where it matters, with line numbers', () => {
    expect(codes('{"type":"move_start"}')).toEqual(['1:error:missing_header']);
    expect(codes('')).toEqual(['0:error:empty']);
    expect(codes('{"type":"header","format":"combatforge.trace.v0","engine":"x","tickRate":30}')).toEqual(['1:error:wrong_format', '1:error:wrong_tick_rate']);
    expect(codes([H, start(5), '{"type":"cue","tick":4,"t":0,"actor":"player","exec":0,"moveId":"mv_a","cueId":"c","cueType":"sfx_swing","trigger":"frame"}'].join('\n'))).toEqual(['3:error:out_of_order']);
    expect(codes([H, '{"type":"contact","tick":1,"t":0,"actor":"player","exec":3,"moveId":"mv_a","frame":1,"hitboxId":"h","victim":"dummy","blocked":false}'].join('\n'))).toEqual(['2:error:exec_not_started']);
    expect(codes([H, start(), start(1)].join('\n'))).toEqual(['3:error:duplicate_exec']);
    expect(codes([H, start(0, 2), start(1, 1)].join('\n'))).toEqual(['3:error:exec_backwards']);
    expect(codes([H, start(), start(1, 1, ',"from":{"exec":7,"moveId":"mv_a","linkId":"l","frame":3}')].join('\n'))).toEqual(['3:error:unknown_from']);
    expect(codes([H, 'not json'].join('\n'))[0]).toBe('2:error:invalid_json');
    expect(codes([H, '[1,2]'].join('\n'))).toEqual(['2:error:not_an_object']);
    expect(codes([H, start(), '{"type":"hitstop_end","tick":3,"t":0,"actor":"player","exec":0,"side":"both","subject":"p","contactTick":1,"heldTicks":-1,"mode":"freeze"}'].join('\n'))).toEqual(['3:error:bad_field']);
    expect(codes([H, start(), '{"type":"move_end","tick":3,"t":0,"actor":"player","exec":0,"moveId":"mv_b","frame":3,"reason":"finished"}'].join('\n'))).toEqual(['3:error:move_mismatch']);
    expect(
      codes([H, start(), '{"type":"move_end","tick":3,"t":0,"actor":"player","exec":0,"moveId":"mv_a","frame":3,"reason":"finished"}', '{"type":"contact","tick":4,"t":0,"actor":"player","exec":0,"moveId":"mv_a","frame":4,"hitboxId":"h","victim":"dummy","blocked":false}'].join('\n')),
    ).toEqual(['4:error:event_after_end']);
    expect(codes([H, start(), '{"type":"contact","tick":1,"t":0,"actor":"player","exec":0,"moveId":"mv_a","frame":1.5,"hitboxId":"h","victim":"dummy","blocked":"no"}'].join('\n'))[0]).toBe('3:error:bad_field');
    const msg = parseEngineTrace([H, start(), '{"type":"contact","tick":1,"t":0,"actor":"player","exec":0,"moveId":"mv_a","frame":1.5,"hitboxId":"h","victim":"dummy","blocked":"no"}'].join('\n')).problems[0].message;
    expect(msg).toContain('frame');
    expect(msg).toContain('blocked');
  });
});
