/**
 * Reader / writer of `.cftrace.jsonl` engine traces (`combatforge.trace.v1`, see ./schema.ts).
 *
 * Tolerant where the contract allows it: unknown optional fields are ignored, unknown event types are skipped with a
 * warning, blank lines are skipped, a missing / invalid `t` defaults to tick / 60 with a warning. Strict where it
 * matters (errors, every one with its 1-based line number): no header / wrong `format` / `tickRate` other than 60,
 * a line that is not a JSON object, missing or mistyped required fields, ticks going backwards, an event of an
 * execution whose `move_start` did not come first, a `move_start` reusing or going back on an `exec` number, a `from`
 * pointing at an unknown execution, an event naming another move than its execution, a contact after its
 * execution's `move_end`, a second `move_end`.
 */
import {
  ENGINE_TRACE_FORMAT,
  type EngineTrace,
  type TraceEvent,
  type TraceHeader,
  type TraceHitstopEnd,
  type TraceMoveStart,
} from './schema';

export interface TraceProblem {
  /** 1-based line number in the file (0 = the file as a whole). */
  line: number;
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export interface TraceParseResult {
  /** No error-level problem. */
  ok: boolean;
  /** What could be read (also when `ok` is false, for display); null without a usable header. */
  trace: EngineTrace | null;
  problems: TraceProblem[];
  /** 1-based source line of every event in `trace.events`. */
  lines: Map<TraceEvent, number>;
}

const KNOWN_TYPES = new Set(['move_start', 'contact', 'hitstop_end', 'victim_actionable', 'cue', 'move_end', 'frame']);
const SIDES = ['attacker', 'victim'] as const;
const MODES = ['freeze', 'slow'] as const;
const TRIGGERS = ['frame', 'on_hit', 'on_whiff', 'on_block'] as const;
const REASONS = ['finished', 'cancelled', 'interrupted'] as const;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Parses the text of a `.cftrace.jsonl` file. Never throws. */
export function parseEngineTrace(text: string): TraceParseResult {
  const problems: TraceProblem[] = [];
  const lines = new Map<TraceEvent, number>();
  const err = (line: number, code: string, message: string) => problems.push({ line, severity: 'error', code, message });
  const warn = (line: number, code: string, message: string) => problems.push({ line, severity: 'warning', code, message });
  const raw = text.replace(/^﻿/, '').split(/\r?\n/);

  let header: TraceHeader | null = null;
  const events: TraceEvent[] = [];
  let lastTick = -Infinity;
  // per actor: executions started (exec → {moveId, ended, line})
  const execs = new Map<string, Map<number, { moveId: string; ended: boolean }>>();
  const lastExec = new Map<string, number>();

  for (let i = 0; i < raw.length; i++) {
    const ln = i + 1;
    const s = raw[i].trim();
    if (s === '') continue;
    let v: unknown;
    try {
      v = JSON.parse(s);
    } catch (e) {
      err(ln, 'invalid_json', `not valid JSON (${(e as Error).message})`);
      continue;
    }
    if (!isObj(v)) {
      err(ln, 'not_an_object', 'every line must be one JSON object');
      continue;
    }

    // ------------------------------------------------------------------ header
    if (!header) {
      if (v.type !== 'header') {
        err(ln, 'missing_header', `the first line must be the header ({"type":"header","format":"${ENGINE_TRACE_FORMAT}",...}), got type ${JSON.stringify(v.type)}`);
        return { ok: false, trace: null, problems, lines };
      }
      if (v.format !== ENGINE_TRACE_FORMAT) err(ln, 'wrong_format', `format must be "${ENGINE_TRACE_FORMAT}", got ${JSON.stringify(v.format)}`);
      if (v.tickRate !== 60) err(ln, 'wrong_tick_rate', `tickRate must be 60 (the fixed combat clock), got ${JSON.stringify(v.tickRate)}`);
      if (typeof v.engine !== 'string') warn(ln, 'missing_engine', 'header.engine should name the engine, e.g. "UE 5.7.1"');
      header = {
        type: 'header',
        format: ENGINE_TRACE_FORMAT,
        engine: typeof v.engine === 'string' ? v.engine : '',
        tickRate: typeof v.tickRate === 'number' ? v.tickRate : NaN,
      };
      for (const k of ['exportId', 'scenario', 'startedAt'] as const) {
        if (v[k] === undefined) continue;
        if (typeof v[k] === 'string') header[k] = v[k] as string;
        else warn(ln, 'bad_header_field', `header.${k} must be a string: ignored`);
      }
      continue;
    }

    // ------------------------------------------------------------------ events
    if (v.type === 'header') {
      err(ln, 'duplicate_header', 'a second header line');
      continue;
    }
    if (typeof v.type !== 'string' || !KNOWN_TYPES.has(v.type)) {
      warn(ln, 'unknown_event', `unknown event type ${JSON.stringify(v.type)}: skipped`);
      continue;
    }
    const type = v.type as TraceEvent['type'];
    const bad: string[] = [];
    const need = (k: string, ok: boolean, what: string) => {
      if (!ok) bad.push(`${k} (${what}, got ${JSON.stringify(v[k])})`);
    };
    need('tick', isInt(v.tick) && (v.tick as number) >= 0, 'integer >= 0');
    need('actor', typeof v.actor === 'string' && v.actor !== '', 'non-empty string');
    need('exec', isInt(v.exec) && (v.exec as number) >= 0, 'integer >= 0');
    const enumOf = <T extends string>(k: string, list: readonly T[]) => need(k, list.includes(v[k] as T), list.join(' | '));
    switch (type) {
      case 'move_start':
        need('moveId', typeof v.moveId === 'string', 'string');
        if (v.from !== undefined) {
          const f = v.from;
          const ok = isObj(f) && isInt(f.exec) && typeof f.moveId === 'string' && typeof f.linkId === 'string' && isInt(f.frame) && (f.frame as number) >= 0;
          need('from', ok, '{exec: integer, moveId: string, linkId: string, frame: integer >= 0}');
        }
        break;
      case 'contact':
        need('moveId', typeof v.moveId === 'string', 'string');
        need('frame', isInt(v.frame) && (v.frame as number) >= 0, 'integer >= 0');
        need('hitboxId', typeof v.hitboxId === 'string', 'string');
        need('victim', typeof v.victim === 'string', 'string');
        need('blocked', typeof v.blocked === 'boolean', 'boolean');
        if (v.hurtboxId !== undefined) need('hurtboxId', typeof v.hurtboxId === 'string', 'string');
        break;
      case 'hitstop_end':
        enumOf('side', SIDES);
        need('subject', typeof v.subject === 'string', 'string');
        need('contactTick', isInt(v.contactTick), 'integer');
        if (v.startTick !== undefined) need('startTick', isInt(v.startTick), 'integer');
        need('heldTicks', isInt(v.heldTicks) && (v.heldTicks as number) >= 0, 'integer >= 0');
        enumOf('mode', MODES);
        break;
      case 'victim_actionable':
        need('victim', typeof v.victim === 'string', 'string');
        need('contactTick', isInt(v.contactTick), 'integer');
        need('reaction', typeof v.reaction === 'string', 'string');
        break;
      case 'cue':
        need('moveId', typeof v.moveId === 'string', 'string');
        need('cueId', typeof v.cueId === 'string', 'string');
        need('cueType', typeof v.cueType === 'string', 'string');
        enumOf('trigger', TRIGGERS);
        break;
      case 'move_end':
        need('moveId', typeof v.moveId === 'string', 'string');
        need('frame', isInt(v.frame) && (v.frame as number) >= 0, 'integer >= 0');
        enumOf('reason', REASONS);
        break;
      case 'frame':
        need('frame', typeof v.frame === 'number' && Number.isFinite(v.frame), 'number');
        if (v.timeScale !== undefined) need('timeScale', typeof v.timeScale === 'number' && Number.isFinite(v.timeScale), 'number');
        break;
    }
    if (bad.length) {
      err(ln, 'bad_field', `${type}: ${bad.join('; ')}`);
      continue;
    }
    const tick = v.tick as number;
    let t = v.t as number;
    if (typeof t !== 'number' || !Number.isFinite(t)) {
      warn(ln, 'missing_t', `${type}: "t" (engine seconds) missing or not a number: using tick / 60`);
      t = tick / 60;
    }
    if (tick < lastTick) err(ln, 'out_of_order', `tick ${tick} comes after tick ${lastTick}: events must be in tick order`);
    lastTick = Math.max(lastTick, tick);

    const actor = v.actor as string;
    const exec = v.exec as number;
    const known = execs.get(actor) ?? new Map<number, { moveId: string; ended: boolean }>();
    execs.set(actor, known);
    const run = known.get(exec);

    // copy only the known fields (unknown optional fields are dropped)
    let ev: TraceEvent;
    const base = { tick, t, actor, exec };
    switch (type) {
      case 'move_start': {
        if (run) {
          err(ln, 'duplicate_exec', `${actor} exec ${exec} already started`);
          continue;
        }
        const prev = lastExec.get(actor);
        if (prev !== undefined && exec < prev) err(ln, 'exec_backwards', `${actor} exec ${exec} after exec ${prev}: exec must increase`);
        lastExec.set(actor, Math.max(prev ?? exec, exec));
        const from = v.from as TraceMoveStart['from'] | undefined;
        if (from) {
          const src = known.get(from.exec);
          if (!src) err(ln, 'unknown_from', `from.exec ${from.exec} of ${actor} never started`);
          else if (src.moveId !== from.moveId) err(ln, 'from_mismatch', `from.moveId ${from.moveId} but ${actor} exec ${from.exec} ran ${src.moveId}`);
        }
        known.set(exec, { moveId: v.moveId as string, ended: false });
        ev = { type, ...base, moveId: v.moveId as string, ...(from ? { from: { exec: from.exec, moveId: from.moveId, linkId: from.linkId, frame: from.frame } } : {}) };
        break;
      }
      default: {
        if (!run) {
          err(ln, 'exec_not_started', `${type} of ${actor} exec ${exec}, which has no move_start before it`);
          continue;
        }
        if ('moveId' in v && typeof v.moveId === 'string' && v.moveId !== run.moveId)
          err(ln, 'move_mismatch', `${type} names move ${v.moveId} but ${actor} exec ${exec} runs ${run.moveId}`);
        if (type === 'move_end') {
          if (run.ended) err(ln, 'duplicate_move_end', `${actor} exec ${exec} already ended`);
          run.ended = true;
        } else if (type === 'contact' && run.ended) err(ln, 'event_after_end', `contact of ${actor} exec ${exec} after its move_end`);
        switch (type) {
          case 'contact':
            ev = {
              type,
              ...base,
              moveId: v.moveId as string,
              frame: v.frame as number,
              hitboxId: v.hitboxId as string,
              victim: v.victim as string,
              blocked: v.blocked as boolean,
              ...(typeof v.hurtboxId === 'string' ? { hurtboxId: v.hurtboxId } : {}),
            };
            break;
          case 'hitstop_end':
            ev = {
              type,
              ...base,
              side: v.side as TraceHitstopEnd['side'],
              subject: v.subject as string,
              contactTick: v.contactTick as number,
              ...(v.startTick !== undefined ? { startTick: v.startTick as number } : {}),
              heldTicks: v.heldTicks as number,
              mode: v.mode as TraceHitstopEnd['mode'],
            };
            break;
          case 'victim_actionable':
            ev = { type, ...base, victim: v.victim as string, contactTick: v.contactTick as number, reaction: v.reaction as string };
            break;
          case 'cue':
            ev = { type, ...base, moveId: v.moveId as string, cueId: v.cueId as string, cueType: v.cueType as string, trigger: v.trigger as (typeof TRIGGERS)[number] };
            break;
          case 'move_end':
            ev = { type, ...base, moveId: v.moveId as string, frame: v.frame as number, reason: v.reason as (typeof REASONS)[number] };
            break;
          default:
            ev = { type: 'frame', ...base, frame: v.frame as number, ...(typeof v.timeScale === 'number' ? { timeScale: v.timeScale } : {}) };
        }
      }
    }
    events.push(ev);
    lines.set(ev, ln);
  }
  if (!header) {
    err(0, 'empty', 'the file has no header line (empty trace)');
    return { ok: false, trace: null, problems, lines };
  }
  return { ok: !problems.some((p) => p.severity === 'error'), trace: { header, events }, problems, lines };
}

/** Field order of each line (stable output for golden files). */
const ORDER: Record<string, readonly string[]> = {
  header: ['type', 'format', 'engine', 'tickRate', 'exportId', 'scenario', 'startedAt'],
  move_start: ['type', 'tick', 't', 'actor', 'exec', 'moveId', 'from'],
  contact: ['type', 'tick', 't', 'actor', 'exec', 'moveId', 'frame', 'hitboxId', 'victim', 'blocked', 'hurtboxId'],
  hitstop_end: ['type', 'tick', 't', 'actor', 'exec', 'side', 'subject', 'contactTick', 'startTick', 'heldTicks', 'mode'],
  victim_actionable: ['type', 'tick', 't', 'actor', 'exec', 'victim', 'contactTick', 'reaction'],
  cue: ['type', 'tick', 't', 'actor', 'exec', 'moveId', 'cueId', 'cueType', 'trigger'],
  move_end: ['type', 'tick', 't', 'actor', 'exec', 'moveId', 'frame', 'reason'],
  frame: ['type', 'tick', 't', 'actor', 'exec', 'frame', 'timeScale'],
};

function ordered(o: object): string {
  const rec = o as Obj;
  const keys = ORDER[String(rec.type)] ?? Object.keys(rec);
  const out: Obj = {};
  for (const k of keys) if (rec[k] !== undefined) out[k] = rec[k];
  for (const k of Object.keys(rec)) if (!(k in out) && rec[k] !== undefined) out[k] = rec[k];
  return JSON.stringify(out);
}

/** JSON Lines text of a trace: header first, one event per line, `\n` line ends, trailing newline. */
export function serializeEngineTrace(trace: EngineTrace): string {
  return [ordered(trace.header), ...trace.events.map(ordered)].join('\n') + '\n';
}
