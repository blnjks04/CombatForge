/**
 * Next actions of the gate: the hints of the baseline evaluator, the feel checklist and the validator turned into ONE
 * list of concrete field changes, de-duplicated and ordered so that applying the first stage does not undo anything.
 *
 * How it stays convergent
 * - Every number the agent changes is a **lever**: one authored field of one move (a phase length, a hitstop side,
 *   hitstun, blockstun, knockback, a cancel window's end, a cue intensity, the damage). A lever collects EVERY
 *   constraint that bears on it, not only the failing ones: its own baseline range, the derived metrics that move with
 *   it (advantage on hit moves 1:1 with hitstun, the TRUE COMBO gap into the next hit moves 1:1 with the source's
 *   hitstun, total and real time move with the recovery, ...), the checklist's limits and the hard FEEL_LIMITS. The
 *   new value is the one nearest to the current value inside all of them, so fixing one metric never pushes another
 *   metric of the same lever out of its range. Constraints that cannot all hold are applied in priority order (hard
 *   limit > own range > derived metric > checklist) and the rest is reported as `unmet`.
 * - Levers are resolved stage by stage (see STAGES): frame data, then hitstop, then cancel windows, then the
 *   reaction, then damage, then cues. A later stage reads values an earlier stage may still change (a link gap depends
 *   on the target's startup and both hitstops), so the agent applies only the first stage that has actions, and asks
 *   the gate again.
 * - Within a stage, coupled levers are resolved in dependency order with the new values of the earlier ones: startup
 *   and active before the recovery (total = their sum), the attacker hitstop before the victim's (split), earlier
 *   hits of a route before the ender (hitstop escalation).
 * - Checklist findings and validator issues with no lever (add a cancel window, switch a cue to on_hit, ...) use the
 *   checklist's own Fix descriptor; those without any fix become actions with `apply: null` (read the hint).
 */
import type { ComboRoute, FeedbackCue, FeedbackCueType, FeelOptions, HitReactionType, MoveData, WeaponArchetype } from '../../types/combat';
import { computeMoveOutput, findLink, getLinkStartFrame } from '../combatMath';
import { FEEL_LIMITS } from '../feelDefaults';
import { predictContacts } from '../feelTimeline';
import { getCueTrigger, resolveHitstop } from '../hitFeel';
import { getPhaseLength, type PhaseName } from '../phaseEdit';
import { CLASS_RECIPE_INTENSITY, ROLE_RECIPE, type MetricResult, type MoveEvaluation, type ResolvedBaseline, type RouteEvaluation } from '../baseline';
import { isAttack } from '../../features/lab/labMetrics';
import type { ChecklistAction, Finding } from '../../features/lab/checklist';
import type { ValidationIssue } from '../../features/exporters/validator';
import { STAGES, type GateBrief, type NextAction, type Stage, type ToolCall } from './types';

// ------------------------------------------------------------------------------------ helpers

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(r3(v)));
const signed = (v: number) => (v > 0 ? `+${fmt(v)}` : v < 0 ? `−${fmt(-v)}` : '0');
const EPS = 1e-6;
const REACTION_RANK: Record<HitReactionType, number> = { none: 0, flinch: 1, stagger: 2, launch: 3, knockdown: 3 };
const ACCENT_ORDER: readonly FeedbackCueType[] = ['hit_flash', 'rumble', 'fov_kick', 'screen_flash'];
const IMPACT_TYPES: readonly FeedbackCueType[] = ['sfx_impact', 'vfx_spark', 'hit_flash'];

/** Priority of a constraint: lower = kept first when constraints conflict. */
const PRIO = { hard: 0, own: 1, derived: 2, checklist: 3, escalation: 4 } as const;

interface Cons {
  lo: number | null;
  hi: number | null;
  src: string;
  prio: number;
  /** The source's own hint (shown when the current value violates this constraint). */
  hint?: string;
}

interface Lever {
  key: string;
  moveId: string;
  field: string;
  stage: Stage;
  current: number;
  integer: boolean;
  cons: Cons[];
  apply: (v: number) => ToolCall;
  /** Resolved value (set by resolve). */
  value?: number;
  unmet?: string[];
}

function metricOf(ev: MoveEvaluation | undefined, metric: string): MetricResult | undefined {
  return ev?.metrics.find((m) => m.metric === metric);
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Constraint on a lever from a metric that moves 1:`slope` with it: value v in [min, max] ⇒ lever in [cur + (min − v)/s, cur + (max − v)/s]. */
function linear(m: MetricResult | undefined, cur: number, slope: number, prio: number, src: string): Cons | null {
  if (!m || !isNum(m.value) || (m.min === null && m.max === null) || slope === 0) return null;
  const v = m.value;
  const lo = m.min === null ? null : cur + (m.min - v) / slope;
  const hi = m.max === null ? null : cur + (m.max - v) / slope;
  return { lo, hi, src: `${src} ${fmt(v)} [${m.min ?? '−∞'}, ${m.max ?? '∞'}]`, prio, hint: m.fix?.hint };
}

function resolve(l: Lever): void {
  let lo = -Infinity;
  let hi = Infinity;
  const unmet: string[] = [];
  for (const c of [...l.cons].sort((a, b) => a.prio - b.prio)) {
    let clo = c.lo ?? -Infinity;
    let chi = c.hi ?? Infinity;
    if (l.integer) {
      clo = Math.ceil(clo - EPS);
      chi = Math.floor(chi + EPS);
    }
    const nlo = Math.max(lo, clo);
    const nhi = Math.min(hi, chi);
    if (nlo <= nhi + EPS) {
      lo = nlo;
      hi = nhi;
    } else unmet.push(c.src);
  }
  let v = Math.min(hi, Math.max(lo, l.current));
  if (!l.integer) v = r3(v);
  l.value = v;
  if (unmet.length) l.unmet = unmet;
}

/** Constraints the current value of the lever violates (the reasons for an action). */
function violated(l: Lever): Cons[] {
  return l.cons.filter((c) => (c.lo !== null && l.current < c.lo - EPS) || (c.hi !== null && l.current > c.hi + EPS));
}

// ------------------------------------------------------------------------------------ tool calls

const patch = (moveId: string, p: Record<string, unknown>): ToolCall => ({ tool: 'move_update', args: { moveId, patch: p } });
const items = (moveId: string, ops: Record<string, unknown>[]): ToolCall => ({ tool: 'move_update', args: { moveId, items: ops } });
const retime = (moveId: string, phase: PhaseName, length: number): ToolCall => ({ tool: 'move_retime', args: { moveId, op: 'set_phase_length', phase, length } });

/** A checklist Fix descriptor as an edit-tool call (null for navigation-only actions). */
export function checklistCall(moveId: string, a: ChecklistAction): { stage: Stage; key: string; field: string; change: string; apply: ToolCall } | null {
  switch (a.kind) {
    case 'set_hitstop':
      return { stage: 'hitstop', key: `${moveId}:hitstop`, field: 'hitstop', change: `set ${a.frames} f both sides`, apply: patch(moveId, { hitstop: { attackerFrames: a.frames, victimFrames: a.frames } }) };
    case 'cues_on_hit':
      return {
        stage: 'cues',
        key: `${moveId}:cue:on_hit`,
        field: 'feedbackCues[].trigger',
        change: `on_hit for ${a.cueIds.join(', ')}`,
        apply: items(moveId, a.cueIds.map((id) => ({ collection: 'feedbackCues', op: 'update', id, value: { trigger: 'on_hit' } }))),
      };
    case 'add_cue': {
      const trigger = a.cue.trigger ?? 'frame';
      return {
        stage: 'cues',
        key: `${moveId}:cue:add:${a.cue.type}:${trigger}`,
        field: 'feedbackCues',
        change: `add ${a.cue.type} (${trigger}) @${a.cue.frame ?? 0}`,
        apply: items(moveId, [{ collection: 'feedbackCues', op: 'add', value: { ...a.cue, trigger } }]),
      };
    }
    case 'add_window':
      return {
        stage: 'windows',
        key: `${moveId}:window:add:${a.type}`,
        field: 'windows',
        change: `add ${a.type} ${a.startFrame}–${a.endFrame}`,
        apply: items(moveId, [{ collection: 'windows', op: 'add', value: { type: a.type, startFrame: a.startFrame, endFrame: a.endFrame } }]),
      };
    case 'set_window_range': {
      const value: Record<string, number> = {};
      if (a.startFrame !== undefined) value.startFrame = a.startFrame;
      if (a.endFrame !== undefined) value.endFrame = a.endFrame;
      return {
        stage: 'windows',
        key: `${moveId}:window:${a.windowId}:${Object.keys(value).join('+')}`,
        field: `windows[${a.windowId}]`,
        change: Object.entries(value).map(([k, v]) => `${k} ${v}`).join(', '),
        apply: items(moveId, [{ collection: 'windows', op: 'update', id: a.windowId, value }]),
      };
    }
    case 'set_window_condition':
      return {
        stage: 'windows',
        key: `${moveId}:window:${a.windowId}:condition`,
        field: `windows[${a.windowId}].condition`,
        change: `condition ${a.condition}`,
        apply: items(moveId, [{ collection: 'windows', op: 'update', id: a.windowId, value: { condition: a.condition } }]),
      };
    case 'add_reaction':
      return { stage: 'structure', key: `${moveId}:hitReaction`, field: 'hitReaction', change: 'author a hit reaction', apply: patch(moveId, { hitReaction: {} }) };
    case 'set_hitstun':
      return { stage: 'reaction', key: `${moveId}:hitReaction.hitstunFrames`, field: 'hitReaction.hitstunFrames', change: `≥ ${a.frames}`, apply: patch(moveId, { hitReaction: { hitstunFrames: a.frames } }) };
    default:
      return null;
  }
}

// ------------------------------------------------------------------------------------ planner

export interface PlannerInput {
  weapon: WeaponArchetype;
  feel: FeelOptions;
  resolved: ResolvedBaseline;
  /** Moves of the scope, weapon order. */
  moves: MoveData[];
  moveEvals: Map<string, MoveEvaluation>;
  routes: { route: ComboRoute; ev: RouteEvaluation }[];
  /** Counted checklist findings (at or above the threshold), per move. */
  findings: Map<string, Finding[]>;
  /** Counted validator issues of the scope. */
  issues: ValidationIssue[];
  brief?: GateBrief;
  /** Manual problems found by the gate itself (brief mismatch, nothing to evaluate). */
  manual: { key: string; stage: Stage; hint: string; because: string; moveId?: string; routeId?: string; apply?: ToolCall | null }[];
}

type Draft = Omit<NextAction, 'step'>;

export interface PlannerOutput {
  actions: NextAction[];
  /** What has no automatic fix, with the stage it belongs to (a later stage's note may resolve itself). */
  stuck: { stage: Stage; text: string }[];
}

/** The ordered next actions (see the file header). Pure. */
export function planActions(input: PlannerInput): PlannerOutput {
  const { weapon, feel, resolved, moveEvals } = input;
  const drafts = new Map<string, Draft>();
  const stuck: { stage: Stage; text: string }[] = [];
  const order: string[] = [];
  const add = (d: Draft) => {
    const prev = drafts.get(d.key);
    if (prev) {
      for (const b of d.because) if (!prev.because.includes(b)) prev.because.push(b);
      return;
    }
    drafts.set(d.key, d);
    order.push(d.key);
  };

  // ---- move order: routes first (route order, so escalation sees earlier hits first), then the remaining moves
  const byId = new Map(input.moves.map((m) => [m.id, m]));
  const seq: MoveData[] = [];
  for (const { route } of input.routes) for (const id of route.moveIds) if (byId.has(id) && !seq.includes(byId.get(id)!)) seq.push(byId.get(id)!);
  for (const m of input.moves) if (!seq.includes(m)) seq.push(m);
  const attacks = seq.filter((m) => isAttack(m) && moveEvals.get(m.id)?.role);
  const findingsOf = (id: string) => input.findings.get(id) ?? [];
  const finding = (id: string, rule: string) => findingsOf(id).find((f) => f.rule === rule);
  const explained = new Set<string>(); // `${moveId}:${rule}` handled by a lever

  // ======================================================================= structure: data that must exist
  for (const m of attacks) {
    const ev = moveEvals.get(m.id)!;
    const role = ev.role!;
    const needsReaction = ev.metrics.some((x) => x.status === 'missing' && x.fix?.fields.includes('hitReaction'));
    if (needsReaction && !m.hitReaction) {
      const k = r3(Math.min(1.5, Math.max(0.5, CLASS_RECIPE_INTENSITY[resolved.profileClass] * resolved.tuning.intensity)));
      add({
        stage: 'structure',
        key: `${m.id}:hitReaction`,
        moveId: m.id,
        field: 'hitReaction + hitstop + cues',
        current: null,
        target: ROLE_RECIPE[role],
        change: `apply feel recipe ${ROLE_RECIPE[role]} at ${k}`,
        because: [`baseline ${ev.missing.join(', ')} missing: no authored hit reaction`],
        hint: `a ${role} has no hit reaction: the ${ROLE_RECIPE[role]} recipe writes hitstop, hit reaction and cues sized for the ${resolved.profileClass} class; the next rounds tune the numbers`,
        apply: { tool: 'move_recipe', args: { moveIds: [m.id], recipe: ROLE_RECIPE[role], intensity: k } },
      });
      explained.add(`${m.id}:no_reaction`);
    } else if (ev.missing.includes('hitShake') && !m.hitstop) {
      add({
        stage: 'structure',
        key: `${m.id}:hitstop`,
        moveId: m.id,
        field: 'hitstop',
        current: 'legacy',
        target: 'authored',
        change: 'author hitstop (attacker = victim = hitstopFrames, shake 0.04)',
        because: ['baseline hitShake missing: legacy hitstop has no hit shake'],
        hint: 'switch the move to authored hitstop; the next rounds set each side and the shake',
        apply: patch(m.id, { hitstop: {} }),
      });
    }
  }
  for (const { route, ev } of input.routes) {
    for (const l of ev.links) {
      if (l.kind === 'missing_link')
        add({
          stage: 'structure',
          key: `${l.from}:link:${l.to}`,
          moveId: l.from,
          routeId: route.id,
          field: 'nextCombos',
          current: null,
          target: l.to,
          change: `add link ${l.from} → ${l.to} (on_hit)`,
          because: [`route ${route.id}: no link ${l.from} → ${l.to}`],
          hint: 'the route steps need a ComboLink; on_hit keeps the follow-up a hit-confirm',
          apply: { tool: 'move_link', args: { action: 'add', sourceMoveId: l.from, targetMoveId: l.to, input: 'light', condition: 'on_hit' } },
        });
      else if (l.kind === 'unreachable')
        add({
          stage: 'structure',
          key: `${l.from}:link:${l.to}`,
          moveId: l.from,
          routeId: route.id,
          field: 'nextCombos / windows[attack_cancel]',
          current: l.label,
          target: null,
          change: 'make the link reachable on hit',
          because: [`route ${route.id}: ${l.from} → ${l.to} ${l.label}`],
          hint: 'the link can never be taken after a hit: its window closes before the contact or its condition excludes a hit. Open an on_hit attack_cancel window after the contact (analyze_link shows the window)',
          apply: null,
        });
    }
  }
  for (const x of input.manual) add({ stage: x.stage, key: x.key, moveId: x.moveId, routeId: x.routeId, field: '—', current: null, target: null, change: 'needs judgement', because: [x.because], hint: x.hint, apply: x.apply ?? null });

  // ======================================================================= levers
  const levers: Lever[] = [];
  const leverOf = new Map<string, Lever>();
  const mkLever = (l: Omit<Lever, 'cons'>, cons: (Cons | null)[]): Lever => {
    const lv: Lever = { ...l, cons: cons.filter((c): c is Cons => !!c) };
    levers.push(lv);
    leverOf.set(lv.key, lv);
    return lv;
  };

  // ---------------------------------------------------------------- frames
  const dShift = new Map<string, number>(); // startup + active change per move (shifts total / real time / contact)
  const dActive = new Map<string, number>();
  for (const m of attacks) {
    const ev = moveEvals.get(m.id)!;
    const S = getPhaseLength(m, 'startup');
    const A = getPhaseLength(m, 'active');
    const R = getPhaseLength(m, 'recovery');
    if (!S || !A || !R) {
      if (ev.failing.some((x) => x === 'startup' || x === 'active' || x === 'recovery' || x === 'total'))
        stuck.push({ stage: 'frames', text: `${m.id}: frame data fails but a phase window is missing (startup ${S}, active ${A}, recovery ${R}): add startup / active / recovery windows` });
      continue;
    }
    const ls = mkLever({ key: `${m.id}:phase.startup`, moveId: m.id, field: 'windows[startup] (phase length)', stage: 'frames', current: S, integer: true, apply: (v) => retime(m.id, 'startup', v) }, [
      { lo: 1, hi: 300, src: 'hard: ≥ 1 f', prio: PRIO.hard },
      linear(metricOf(ev, 'startup'), S, 1, PRIO.own, 'baseline startup'),
    ]);
    const thirty = finding(m.id, 'active_too_short_30fps');
    const la = mkLever({ key: `${m.id}:phase.active`, moveId: m.id, field: 'windows[active] (phase length)', stage: 'frames', current: A, integer: true, apply: (v) => retime(m.id, 'active', v) }, [
      { lo: 1, hi: 300, src: 'hard: ≥ 1 f', prio: PRIO.hard },
      linear(metricOf(ev, 'active'), A, 1, PRIO.own, 'baseline active'),
      thirty ? { lo: 2, hi: null, src: 'checklist active_too_short_30fps', prio: PRIO.checklist, hint: thirty.why } : null,
    ]);
    resolve(ls);
    resolve(la);
    const dS = ls.value! - S;
    const dA = la.value! - A;
    dShift.set(m.id, dS + dA);
    dActive.set(m.id, dA);
    const shift = dS + dA;
    const block = metricOf(ev, 'advantageOnBlock');
    const bs = metricOf(ev, 'blockstun');
    const hit = metricOf(ev, 'advantageOnHit');
    const hs = metricOf(ev, 'hitstun');
    const atEnd = !!hit?.note && !hit.note.startsWith('after the earliest cancel');
    // block advantage (end of move) = blockstun − recovery − (active after the contact) + c: keep a blockstun in range able to reach it
    const feasible = (adv: MetricResult | undefined, stun: MetricResult | undefined, src: string): Cons | null =>
      adv && stun && isNum(adv.value) && isNum(stun.value) && stun.min !== null && stun.max !== null && adv.min !== null && adv.max !== null
        ? { lo: R - dA + adv.value + stun.min - stun.value - adv.max, hi: R - dA + adv.value + stun.max - stun.value - adv.min, src, prio: PRIO.escalation }
        : null;
    const total = metricOf(ev, 'total');
    const rt = metricOf(ev, 'realTicks');
    const lr = mkLever({ key: `${m.id}:phase.recovery`, moveId: m.id, field: 'windows[recovery] (phase length)', stage: 'frames', current: R, integer: true, apply: (v) => retime(m.id, 'recovery', v) }, [
      { lo: 1, hi: 300, src: 'hard: ≥ 1 f', prio: PRIO.hard },
      linear(metricOf(ev, 'recovery'), R, 1, PRIO.own, 'baseline recovery'),
      total && isNum(total.value) ? { ...linear(total, R, 1, PRIO.own, 'baseline total')!, lo: total.min === null ? null : R + total.min - total.value - shift, hi: total.max === null ? null : R + total.max - total.value - shift } : null,
      rt && isNum(rt.value) ? { ...linear(rt, R, 1, PRIO.derived, 'baseline realTicks')!, lo: rt.min === null ? null : R + rt.min - rt.value - shift, hi: rt.max === null ? null : R + rt.max - rt.value - shift } : null,
      feasible(block, bs, 'baseline advantageOnBlock reachable with a blockstun in range'),
      atEnd ? feasible(hit, hs, 'baseline advantageOnHit (end of move) reachable with a hitstun in range') : null,
      hitConfirmRoom(m, metricOf(ev, 'hitConfirm'), R),
    ]);
    resolve(lr);
  }

  // ---------------------------------------------------------------- hitstop
  const hsScale = feel.hitstopScale > 0 ? feel.hitstopScale : 1;
  const resolvedAtt = new Map<string, number>(); // resolved (scaled) frames after this round
  const resolvedVic = new Map<string, number>();
  const victimLevers = new Map<string, Lever>();
  const capFor = (m: MoveData): Cons | null => {
    const f = finding(m.id, 'light_long_hitstop');
    return f ? { lo: null, hi: 12 / hsScale, src: 'checklist light_long_hitstop (≤ 12 f)', prio: PRIO.checklist, hint: f.why } : null;
  };
  for (const m of attacks) {
    const ev = moveEvals.get(m.id)!;
    if (!m.hitstop) continue;
    const a = m.hitstop.attackerFrames;
    const la = mkLever({ key: `${m.id}:hitstop.attackerFrames`, moveId: m.id, field: 'hitstop.attackerFrames', stage: 'hitstop', current: a, integer: true, apply: (v) => patch(m.id, { hitstop: { attackerFrames: v } }) }, [
      { lo: FEEL_LIMITS.hitstopFrames.min, hi: FEEL_LIMITS.hitstopFrames.max, src: 'hard: FEEL_LIMITS', prio: PRIO.hard },
      linear(metricOf(ev, 'hitstopAttacker'), a, hsScale, PRIO.own, 'baseline hitstopAttacker'),
      capFor(m),
    ]);
    resolve(la);
    resolvedAtt.set(m.id, resolveHitstop({ hitstopFrames: 0, hitstop: { ...m.hitstop, attackerFrames: la.value! } }, feel).attackerFrames);
    const sh = m.hitstop.shakeAmplitude;
    const lsh = mkLever({ key: `${m.id}:hitstop.shakeAmplitude`, moveId: m.id, field: 'hitstop.shakeAmplitude', stage: 'hitstop', current: sh, integer: false, apply: (v) => patch(m.id, { hitstop: { shakeAmplitude: v } }) }, [
      { lo: FEEL_LIMITS.shakeAmplitude.min, hi: FEEL_LIMITS.shakeAmplitude.max, src: 'hard: FEEL_LIMITS', prio: PRIO.hard },
      linear(metricOf(ev, 'hitShake'), sh, feel.shakeScale > 0 ? feel.shakeScale : 1, PRIO.own, 'baseline hitShake'),
    ]);
    resolve(lsh);
  }
  // escalation along each route: the ender stops ≥ the first + rise and ≥ every earlier hit + peak (stop = contacts × max side)
  const contactsUsed = (route: ComboRoute, i: number): number => {
    const m = byId.get(route.moveIds[i]) ?? weapon.moves.find((x) => x.id === route.moveIds[i]);
    if (!m) return 0;
    const next = route.moveIds[i + 1];
    const link = next ? findLink(m, next) : null;
    const total = Math.max(1, Math.round(m.totalFrames));
    const used = link ? Math.min(total, getLinkStartFrame(m, link)) : total;
    return predictContacts(m).filter((c) => c.frame < used).length;
  };
  const enders = new Map<string, { route: ComboRoute; idx: number; earlier: number[] }[]>();
  const rt = resolved.profile.route ?? {};
  for (const { route } of input.routes) {
    const idx = route.moveIds.map((id, i) => (attacks.some((m) => m.id === id) ? i : -1)).filter((i) => i >= 0);
    if (idx.length < 2) continue;
    const last = idx[idx.length - 1];
    const list = enders.get(route.moveIds[last]) ?? [];
    list.push({ route, idx: last, earlier: idx.slice(0, -1) });
    enders.set(route.moveIds[last], list);
  }
  const enderMaxStop = (id: string, n: number): number | null => {
    const ev = moveEvals.get(id);
    const va = metricOf(ev, 'hitstopVictim')?.max;
    const aa = metricOf(ev, 'hitstopAttacker')?.max;
    return isNum(va) || isNum(aa) ? n * Math.max(va ?? 0, aa ?? 0) : null;
  };
  // earlier hits must leave room under the ender's maximum (else no ender value can escalate)
  const roomCap = new Map<string, Cons[]>();
  for (const [enderId, list] of enders)
    for (const { route, idx, earlier } of list) {
      const cap = enderMaxStop(enderId, contactsUsed(route, idx));
      if (cap === null) continue;
      earlier.forEach((i, k) => {
        const n = Math.max(1, contactsUsed(route, i));
        const margin = k === 0 ? Math.max(rt.hitstopRise?.[0] ?? 0, rt.hitstopPeak?.[0] ?? 0) : (rt.hitstopPeak?.[0] ?? 0);
        const hi = Math.floor((cap - margin) / n) / hsScale;
        const id = route.moveIds[i];
        roomCap.set(id, [...(roomCap.get(id) ?? []), { lo: null, hi, src: `route ${route.id} escalation room under the ender ${enderId} (max stop ${cap})`, prio: PRIO.escalation }]);
      });
    }
  // victims: non-enders first, then enders with the escalation floor
  const victimOrder = [...attacks.filter((m) => !enders.has(m.id)), ...attacks.filter((m) => enders.has(m.id))];
  for (const m of victimOrder) {
    const ev = moveEvals.get(m.id)!;
    if (!m.hitstop) continue;
    const v = m.hitstop.victimFrames;
    const aNew = leverOf.get(`${m.id}:hitstop.attackerFrames`)?.value ?? m.hitstop.attackerFrames;
    const split = metricOf(ev, 'hitstopSplit');
    const heavy = finding(m.id, 'heavy_no_hitstop');
    const cons: (Cons | null)[] = [
      { lo: FEEL_LIMITS.hitstopFrames.min, hi: FEEL_LIMITS.hitstopFrames.max, src: 'hard: FEEL_LIMITS', prio: PRIO.hard },
      linear(metricOf(ev, 'hitstopVictim'), v, hsScale, PRIO.own, 'baseline hitstopVictim'),
      split && (split.min !== null || split.max !== null)
        ? { lo: split.min === null ? null : aNew + split.min / hsScale, hi: split.max === null ? null : aNew + split.max / hsScale, src: `baseline hitstopSplit (victim − attacker ${aNew}) [${split.min ?? '−∞'}, ${split.max ?? '∞'}]`, prio: PRIO.derived, hint: split.fix?.hint }
        : null,
      capFor(m),
      heavy ? { lo: 1, hi: null, src: 'checklist heavy_no_hitstop', prio: PRIO.checklist, hint: heavy.why } : null,
      ...(roomCap.get(m.id) ?? []),
    ];
    for (const { route, idx, earlier } of enders.get(m.id) ?? []) {
      const n = Math.max(1, contactsUsed(route, idx));
      const stop = (i: number) => {
        const id = route.moveIds[i];
        const mv = byId.get(id);
        const att = resolvedAtt.get(id) ?? (mv ? resolveHitstop(mv, feel).attackerFrames : 0);
        const vic = resolvedVic.get(id) ?? (mv ? resolveHitstop(mv, feel).victimFrames : 0);
        return contactsUsed(route, i) * Math.max(att, vic);
      };
      const first = stop(earlier[0]);
      const peak = Math.max(...earlier.map(stop));
      const need = Math.max(first + (rt.hitstopRise?.[0] ?? 0), peak + (rt.hitstopPeak?.[0] ?? 0));
      const aResolved = resolvedAtt.get(m.id) ?? 0;
      if (n * aResolved < need) cons.push({ lo: Math.ceil(need / n) / hsScale, hi: null, src: `route ${route.id} hitstop escalation (ender stop ≥ ${need} ticks: first ${first}, peak earlier ${peak})`, prio: PRIO.escalation });
    }
    const lv = mkLever({ key: `${m.id}:hitstop.victimFrames`, moveId: m.id, field: 'hitstop.victimFrames', stage: 'hitstop', current: v, integer: true, apply: (x) => patch(m.id, { hitstop: { victimFrames: x } }) }, cons);
    resolve(lv);
    victimLevers.set(m.id, lv);
    resolvedVic.set(m.id, resolveHitstop({ hitstopFrames: 0, hitstop: { ...m.hitstop, victimFrames: lv.value! } }, feel).victimFrames);
    if (heavy) explained.add(`${m.id}:heavy_no_hitstop`);
    if (capFor(m)) explained.add(`${m.id}:light_long_hitstop`);
  }
  for (const m of attacks) if (m.hitstop && finding(m.id, 'light_long_hitstop')) explained.add(`${m.id}:light_long_hitstop`);
  if (input.routes.length) for (const m of attacks) explained.add(`${m.id}:flat_hitstop_rhythm`);

  // ---------------------------------------------------------------- windows (hit confirm = the latest on_hit cancel window's end)
  for (const m of attacks) {
    const ev = moveEvals.get(m.id)!;
    const hc = metricOf(ev, 'hitConfirm');
    const tight = finding(m.id, 'hit_confirm_tight');
    if ((!hc || hc.status !== 'fail') && !tight) continue;
    const w = m.windows.filter((x) => x.condition === 'on_hit' && x.type !== 'active' && x.type !== 'startup' && x.type !== 'recovery').sort((a, b) => b.endFrame - a.endFrame)[0];
    if (!w) {
      stuck.push({ stage: 'windows', text: `${m.id}: hit confirm too short but no on_hit cancel window to extend (the follow-up is gated by its link): set the link's window with move_update` });
      continue;
    }
    const last = Math.max(0, Math.round(m.totalFrames) - 1);
    const tightEnd = tight?.actions.find((x) => x.action.kind === 'set_window_range')?.action as { endFrame?: number } | undefined;
    mkLever({ key: `${m.id}:window:${w.id}:endFrame`, moveId: m.id, field: `windows[${w.id}].endFrame`, stage: 'windows', current: w.endFrame, integer: true, apply: (v) => items(m.id, [{ collection: 'windows', op: 'update', id: w.id, value: { endFrame: v } }]) }, [
      { lo: w.startFrame, hi: last, src: `hard: inside the move (≤ ${last})`, prio: PRIO.hard },
      hc && isNum(hc.value) && hc.min !== null ? { lo: w.endFrame + hc.min - hc.value, hi: null, src: `baseline hitConfirm ${hc.value} ticks [${hc.min}, ∞]`, prio: PRIO.own, hint: hc.fix?.hint } : null,
      tightEnd?.endFrame !== undefined ? { lo: tightEnd.endFrame, hi: null, src: 'checklist hit_confirm_tight', prio: PRIO.checklist, hint: tight?.why } : null,
    ]);
    resolve(leverOf.get(`${m.id}:window:${w.id}:endFrame`)!);
    if (tight) explained.add(`${m.id}:hit_confirm_tight`);
  }

  // ---------------------------------------------------------------- reaction
  const gapInto = new Map<string, { gap: number; src: string }[]>(); // source move → TRUE COMBO requirements
  for (const { route, ev } of input.routes)
    for (const l of ev.links) {
      if (l.gapFrames === null || (l.kind !== 'link_gap' && l.kind !== 'true_combo')) continue;
      const from = byId.get(l.from);
      const to = byId.get(l.to);
      if (!from || !to || !isAttack(from) || !isAttack(to)) continue;
      gapInto.set(l.from, [...(gapInto.get(l.from) ?? []), { gap: l.gapFrames, src: `route ${route.id} TRUE COMBO ${l.from} → ${l.to} (gap ${l.gapFrames} f)` }]);
    }
  for (const m of attacks) {
    const ev = moveEvals.get(m.id)!;
    const rx = m.hitReaction;
    if (!rx) continue;
    const H = rx.hitstunFrames;
    const minus = finding(m.id, 'minus_on_hit');
    const minusTo = minus?.actions.find((x) => x.action.kind === 'set_hitstun')?.action as { frames?: number } | undefined;
    const lh = mkLever({ key: `${m.id}:hitReaction.hitstunFrames`, moveId: m.id, field: 'hitReaction.hitstunFrames', stage: 'reaction', current: H, integer: true, apply: (v) => patch(m.id, { hitReaction: { hitstunFrames: v } }) }, [
      { lo: FEEL_LIMITS.hitstunFrames.min, hi: FEEL_LIMITS.hitstunFrames.max, src: 'hard: FEEL_LIMITS', prio: PRIO.hard },
      linear(metricOf(ev, 'hitstun'), H, 1, PRIO.own, 'baseline hitstun'),
      linear(metricOf(ev, 'advantageOnHit'), H, 1, PRIO.derived, 'baseline advantageOnHit'),
      ...(gapInto.get(m.id) ?? []).map((g) => ({ lo: H + g.gap, hi: null, src: g.src, prio: PRIO.derived, hint: `raise the source's hitstun by ${g.gap} so the next hit lands before the victim can act` })),
      minusTo?.frames !== undefined ? { lo: minusTo.frames, hi: null, src: 'checklist minus_on_hit', prio: PRIO.checklist, hint: minus?.why } : null,
    ]);
    resolve(lh);
    if (minus) explained.add(`${m.id}:minus_on_hit`);
    const B = rx.blockstunFrames;
    resolve(
      mkLever({ key: `${m.id}:hitReaction.blockstunFrames`, moveId: m.id, field: 'hitReaction.blockstunFrames', stage: 'reaction', current: B, integer: true, apply: (v) => patch(m.id, { hitReaction: { blockstunFrames: v } }) }, [
        { lo: 0, hi: 180, src: 'hard: FEEL_LIMITS', prio: PRIO.hard },
        linear(metricOf(ev, 'blockstun'), B, 1, PRIO.own, 'baseline blockstun'),
        linear(metricOf(ev, 'advantageOnBlock'), B, 1, PRIO.derived, 'baseline advantageOnBlock'),
      ]),
    );
    const K = rx.knockbackMeters;
    resolve(
      mkLever({ key: `${m.id}:hitReaction.knockbackMeters`, moveId: m.id, field: 'hitReaction.knockbackMeters', stage: 'reaction', current: K, integer: false, apply: (v) => patch(m.id, { hitReaction: { knockbackMeters: v } }) }, [
        { lo: FEEL_LIMITS.knockbackMeters.min, hi: FEEL_LIMITS.knockbackMeters.max, src: 'hard: FEEL_LIMITS', prio: PRIO.hard },
        linear(metricOf(ev, 'knockback'), K, 1, PRIO.own, 'baseline knockback'),
      ]),
    );
  }

  // reaction type: allowed by the role, the brief's ending for each route's ender, at least as strong as any earlier hit
  for (const m of attacks) {
    const ev = moveEvals.get(m.id)!;
    if (!m.hitReaction) continue;
    const cur = m.hitReaction.type;
    const rtMetric = metricOf(ev, 'reactionType');
    let allowed: HitReactionType[] = (rtMetric?.allowed as HitReactionType[] | undefined) ?? (['none', 'flinch', 'stagger', 'launch', 'knockdown'] as HitReactionType[]);
    const because: string[] = [];
    if (rtMetric?.status === 'fail') because.push(`baseline reactionType ${cur} {${allowed.join('|')}}`);
    const asEnder = enders.get(m.id) ?? [];
    if (asEnder.length && input.brief?.ending && allowed.includes(input.brief.ending)) {
      if (cur !== input.brief.ending) because.push(`brief: the last hit ends in ${input.brief.ending}`);
      allowed = [input.brief.ending];
    }
    let floor = 0;
    for (const { route, earlier } of asEnder) {
      const ranks = earlier.map((i) => byId.get(route.moveIds[i])?.hitReaction?.type).filter((t): t is HitReactionType => !!t).map((t) => REACTION_RANK[t]);
      if (ranks.length) floor = Math.max(floor, ...ranks);
    }
    if (REACTION_RANK[cur] < floor && ['heavy', 'launcher', 'finisher'].includes(ev.role!)) because.push(`route reactionPeak: the ender reacts weaker (${cur}) than an earlier hit`);
    if (!because.length) continue;
    const ok = allowed.filter((t) => REACTION_RANK[t] >= floor);
    const pick = ok.includes(cur) ? cur : ([...ok].sort((a, b) => REACTION_RANK[a] - REACTION_RANK[b])[0] ?? allowed[0]);
    if (pick === cur) {
      stuck.push({ stage: 'reaction', text: `${m.id}: reaction type ${cur} cannot satisfy ${because.join('; ')}` });
      continue;
    }
    add({
      stage: 'reaction',
      key: `${m.id}:hitReaction.type`,
      moveId: m.id,
      field: 'hitReaction.type',
      current: cur,
      target: pick,
      change: `set ${pick}`,
      because,
      hint: rtMetric?.fix?.hint ?? `set hitReaction.type to ${pick}`,
      apply: patch(m.id, { hitReaction: { type: pick } }),
    });
  }

  // ---------------------------------------------------------------- route: damage escalation, tempo
  for (const { route, ev } of input.routes) {
    const dmg = ev.metrics.find((x) => x.metric === 'damageRise');
    if (dmg?.status === 'fail' && isNum(dmg.value) && dmg.value > 0 && dmg.min !== null) {
      const enderId = [...route.moveIds].reverse().find((id) => attacks.some((a) => a.id === id));
      const ender = enderId ? byId.get(enderId) : undefined;
      if (ender) {
        const base = ender.baseDamage;
        const target = Math.ceil((base * dmg.min) / dmg.value);
        add({
          stage: 'route',
          key: `${ender.id}:baseDamage`,
          moveId: ender.id,
          routeId: route.id,
          field: 'baseDamage',
          current: base,
          target,
          change: signed(target - base),
          because: [`route ${route.id} damageRise ${fmt(dmg.value)} [${dmg.min}, ∞]`],
          hint: dmg.fix?.hint ?? 'the ender must deal at least the opener\'s damage',
          apply: patch(ender.id, { baseDamage: target }),
        });
        void computeMoveOutput;
      }
    }
    const tpa = ev.metrics.find((x) => x.metric === 'ticksPerAttack');
    if (tpa?.status === 'fail')
      add({
        stage: 'route',
        key: `${route.id}:ticksPerAttack`,
        routeId: route.id,
        field: 'windows[attack_cancel] / nextCombos[].cancelFrame / recovery',
        current: tpa.value,
        target: null,
        change: tpa.delta !== null ? `${signed(tpa.delta)} ticks per attack` : 'retime the route',
        because: [`route ${route.id} ticksPerAttack ${tpa.value} [${tpa.min ?? '−∞'}, ${tpa.max ?? '∞'}]`],
        hint: tpa.fix?.hint ?? 'move the cancel points',
        apply: null,
      });
  }

  // ---------------------------------------------------------------- cues
  for (const m of attacks) {
    const ev = moveEvals.get(m.id)!;
    const cues = m.feedbackCues ?? [];
    const F = predictContacts(m)[0]?.frame ?? 0;
    const mid = (x: MetricResult) => r3(x.min !== null && x.max !== null ? (x.min + x.max) / 2 : (x.min ?? x.max ?? 0.7));
    const intensityFix = (x: MetricResult, list: FeedbackCue[], what: string) => {
      if (!isNum(x.value)) return;
      const lo = x.min ?? -Infinity;
      const hi = x.max ?? Infinity;
      const ops = x.value > hi ? list.filter((c) => c.intensity > hi).map((c) => ({ c, v: r3(hi) })) : x.value < lo ? [{ c: [...list].sort((a, b) => b.intensity - a.intensity)[0], v: r3(lo) }] : [];
      for (const { c, v } of ops)
        if (c)
          add({
            stage: 'cues',
            key: `${m.id}:cue:${c.id}:intensity`,
            moveId: m.id,
            field: `feedbackCues[${c.id}].intensity`,
            current: c.intensity,
            target: v,
            change: signed(r3(v - c.intensity)),
            because: [`baseline ${x.metric} ${fmt(x.value)} [${x.min ?? '−∞'}, ${x.max ?? '∞'}]`],
            hint: x.fix?.hint ?? `${what} cue intensity into range`,
            apply: items(m.id, [{ collection: 'feedbackCues', op: 'update', id: c.id, value: { intensity: v } }]),
          });
    };
    const swing = metricOf(ev, 'cueSwing');
    if (swing?.status === 'fail') {
      if (swing.value === null)
        add({
          stage: 'cues',
          key: `${m.id}:cue:add:sfx_swing:frame`,
          moveId: m.id,
          field: 'feedbackCues',
          current: null,
          target: `sfx_swing @${Math.max(0, F - 3)}`,
          change: `add sfx_swing @${Math.max(0, F - 3)}`,
          because: [`baseline cueSwing missing [${swing.min}, ${swing.max}]`],
          hint: swing.fix?.hint ?? 'an anticipation swing sound before the contact',
          apply: items(m.id, [{ collection: 'feedbackCues', op: 'add', value: { type: 'sfx_swing', trigger: 'frame', frame: Math.max(0, F - 3), intensity: mid(swing) } }]),
        });
      else intensityFix(swing, cues.filter((c) => c.type === 'sfx_swing' && getCueTrigger(c) === 'frame' && c.frame <= F), 'swing');
    }
    const impact = metricOf(ev, 'cueImpact');
    if (impact?.status === 'fail') {
      if (impact.value === null) {
        const onFrame = cues.filter((c) => IMPACT_TYPES.includes(c.type) && getCueTrigger(c) === 'frame');
        if (onFrame.length)
          add({
            stage: 'cues',
            key: `${m.id}:cue:on_hit`,
            moveId: m.id,
            field: 'feedbackCues[].trigger',
            current: 'frame',
            target: 'on_hit',
            change: `on_hit for ${onFrame.map((c) => c.id).join(', ')}`,
            because: ['baseline cueImpact: no on_hit impact cue'],
            hint: impact.fix?.hint ?? 'impact cues play on the hit, not on a frame',
            apply: items(m.id, onFrame.map((c) => ({ collection: 'feedbackCues', op: 'update', id: c.id, value: { trigger: 'on_hit' } }))),
          });
        else
          add({
            stage: 'cues',
            key: `${m.id}:cue:add:sfx_impact:on_hit`,
            moveId: m.id,
            field: 'feedbackCues',
            current: null,
            target: `sfx_impact on_hit @${F}`,
            change: `add sfx_impact (on_hit) @${F}`,
            because: [`baseline cueImpact missing [${impact.min}, ${impact.max}]`],
            hint: impact.fix?.hint ?? 'an on_hit impact sound',
            apply: items(m.id, [{ collection: 'feedbackCues', op: 'add', value: { type: 'sfx_impact', trigger: 'on_hit', frame: F, intensity: mid(impact) } }]),
          });
      } else {
        const sfx = cues.filter((c) => c.type === 'sfx_impact' && getCueTrigger(c) === 'on_hit');
        intensityFix(impact, sfx.length ? sfx : cues.filter((c) => IMPACT_TYPES.includes(c.type) && getCueTrigger(c) === 'on_hit'), 'impact');
      }
    }
    const shake = metricOf(ev, 'cueShake');
    if (shake?.status === 'fail') {
      if (shake.value === null)
        add({
          stage: 'cues',
          key: `${m.id}:cue:add:camera_shake:on_hit`,
          moveId: m.id,
          field: 'feedbackCues',
          current: null,
          target: `camera_shake on_hit @${F}`,
          change: `add camera_shake (on_hit) @${F}`,
          because: [`baseline cueShake missing [${shake.min}, ${shake.max}]`],
          hint: shake.fix?.hint ?? 'a camera shake on the hit',
          apply: items(m.id, [{ collection: 'feedbackCues', op: 'add', value: { type: 'camera_shake', trigger: 'on_hit', frame: F, intensity: mid(shake), durationFrames: 12 } }]),
        });
      else intensityFix(shake, cues.filter((c) => c.type === 'camera_shake' && (getCueTrigger(c) === 'on_hit' || (getCueTrigger(c) === 'frame' && c.frame >= F))), 'camera shake');
    }
    const accent = metricOf(ev, 'cueAccent');
    if (accent?.status === 'fail' && isNum(accent.value)) {
      if (accent.min !== null && accent.value < accent.min) {
        const have = new Set(cues.filter((c) => getCueTrigger(c) === 'on_hit').map((c) => c.type));
        const addKinds = ACCENT_ORDER.filter((t) => !have.has(t)).slice(0, accent.min - accent.value);
        add({
          stage: 'cues',
          key: `${m.id}:cue:accent`,
          moveId: m.id,
          field: 'feedbackCues',
          current: accent.value,
          target: accent.min,
          change: `add ${addKinds.join(', ')} (on_hit)`,
          because: [`baseline cueAccent ${accent.value} [${accent.min}, ${accent.max ?? '∞'}]`],
          hint: accent.fix?.hint ?? 'a finisher adds a screen-level accent on the hit',
          apply: items(m.id, addKinds.map((type) => ({ collection: 'feedbackCues', op: 'add', value: { type, trigger: 'on_hit', frame: F, intensity: 0.8, durationFrames: 10 } }))),
        });
      } else
        add({ stage: 'cues', key: `${m.id}:cue:accent`, moveId: m.id, field: 'feedbackCues', current: accent.value, target: accent.max, change: 'remove accent cue kinds', because: [`baseline cueAccent ${accent.value}`], hint: accent.fix?.hint ?? 'too many accents', apply: null });
    }
  }

  // ======================================================================= lever actions
  for (const l of levers) {
    if (l.value === undefined) resolve(l);
    const v = l.value!;
    if (Math.abs(v - l.current) <= EPS) {
      const bad = violated(l);
      if (bad.length) stuck.push({ stage: l.stage, text: `${l.moveId} ${l.field} = ${fmt(l.current)}: ${bad.map((c) => c.src).join('; ')} cannot be met together with ${l.unmet?.length ? 'the other constraints' : 'its hard limits'}` });
      continue;
    }
    const bad = violated(l);
    add({
      stage: l.stage,
      key: l.key,
      moveId: l.moveId,
      field: l.field,
      current: l.current,
      target: v,
      change: signed(r3(v - l.current)),
      because: bad.length ? bad.map((c) => c.src) : ['keeps the other numbers of this field in range'],
      hint: [...new Set(bad.map((c) => c.hint).filter((h): h is string => !!h))].join(' | ') || `set ${l.field} to ${fmt(v)}`,
      ...(l.unmet?.length ? { unmet: l.unmet } : {}),
      apply: l.apply(v),
    });
  }

  // ======================================================================= checklist findings without a lever: their own Fix
  const firstStage = Math.min(...[...drafts.values()].map((d) => STAGES.indexOf(d.stage)), STAGES.length);
  for (const m of seq) {
    for (const f of findingsOf(m.id)) {
      if (explained.has(`${m.id}:${f.rule}`) && actionFor(drafts, m.id, f.rule)) continue;
      // a lever of a later stage owns this rule and an earlier stage still has work: it is recomputed after that
      const owner = RULE_STAGE[f.rule];
      if (owner && explained.has(`${m.id}:${f.rule}`) && STAGES.indexOf(owner) > firstStage) continue;
      const fixes = f.actions.filter((a) => a.fix).map((a) => checklistCall(m.id, a.action)).filter((x): x is NonNullable<ReturnType<typeof checklistCall>> => !!x);
      const because = `checklist ${f.rule} (${f.severity})${f.detail ? `: ${f.detail}` : ''}`;
      if (!fixes.length) {
        // flat_hitstop_rhythm is weapon-wide: one action, not one per move
        const key = f.rule === 'flat_hitstop_rhythm' ? `${weapon.id}:checklist:${f.rule}` : `${m.id}:checklist:${f.rule}`;
        add({ stage: owner ?? 'structure', key, moveId: f.rule === 'flat_hitstop_rhythm' ? undefined : m.id, field: '—', current: null, target: null, change: 'needs judgement', because: [because], hint: `${f.title}. ${f.why}`, apply: null });
        continue;
      }
      const x = fixes[0];
      add({ stage: x.stage, key: x.key, moveId: m.id, field: x.field, current: null, target: null, change: x.change, because: [because], hint: `${f.title}. ${f.why}`, apply: x.apply });
    }
  }

  // ======================================================================= validator issues: attach to the action that fixes them, else manual
  const MIRROR: Record<string, string> = {
    MINUS_ON_HIT: 'hitReaction.hitstunFrames',
    HIT_CONFIRM_TIGHT: ':window:',
    CANCEL_BEFORE_CONTACT: ':window:',
    ACTIVE_TOO_SHORT_30FPS: 'phase.active',
    IMPACT_CUE_ON_WHIFF: ':cue:on_hit',
    HEAVY_NO_HITSTOP: 'hitstop',
  };
  for (const i of input.issues) {
    const because = `validator ${i.code} (${i.severity})${i.targetId ? ` ${i.targetId}` : ''}: ${i.message}`;
    const pattern = MIRROR[i.code];
    const hit = pattern && i.moveId ? order.find((k) => k.startsWith(`${i.moveId}:`) && k.includes(pattern)) : undefined;
    if (hit) {
      const d = drafts.get(hit)!;
      if (!d.because.includes(because)) d.because.push(because);
      continue;
    }
    add({
      // a mirrored code belongs to its lever's stage: earlier stages (e.g. a longer recovery for hit confirm) come first
      stage: MIRROR_STAGE[i.code] ?? 'structure',
      key: `${i.moveId ?? i.weaponId ?? 'project'}:validator:${i.code}:${i.targetId ?? ''}`,
      moveId: i.moveId,
      field: i.targetKind ? `${i.targetKind}${i.targetId ? ` ${i.targetId}` : ''}` : '—',
      current: null,
      target: null,
      change: 'needs judgement',
      because: [because],
      hint: `fix what the validator says (validate_project lists it with targetId), then run the gate again`,
      apply: null,
    });
  }

  // ======================================================================= order: stage, then insertion (route order inside a stage)
  const stageRank = (s: Stage) => STAGES.indexOf(s);
  const sorted = order.map((k) => drafts.get(k)!).map((d, i) => ({ d, i })).sort((a, b) => stageRank(a.d.stage) - stageRank(b.d.stage) || a.i - b.i);
  return { actions: sorted.map(({ d }, i) => ({ step: i + 1, ...d })), stuck };
}

/** Latest on_hit cancel window of a move (the one hit confirm is measured on), or null. */
function onHitWindow(m: MoveData) {
  return m.windows.filter((x) => x.condition === 'on_hit' && x.type !== 'active' && x.type !== 'startup' && x.type !== 'recovery').sort((a, b) => b.endFrame - a.endFrame)[0] ?? null;
}

/**
 * Hit confirm is extended by moving the on_hit window's end, which cannot pass the move's last frame: keep a recovery
 * long enough for the end the hit-confirm minimum needs (frames stage, before the windows stage moves the end).
 */
function hitConfirmRoom(m: MoveData, hc: MetricResult | undefined, R: number): Cons | null {
  const w = onHitWindow(m);
  if (!w || !hc || !isNum(hc.value) || hc.min === null) return null;
  const need = w.endFrame + Math.max(0, hc.min - hc.value);
  return { lo: R + need + 1 - Math.round(m.totalFrames), hi: null, src: `baseline hitConfirm ${hc.value} ticks [${hc.min}, ∞] needs the on_hit window to end on frame ${need}`, prio: PRIO.derived, hint: hc.fix?.hint };
}

/** Stage of the lever a validator code mirrors (its manual fallback waits for the earlier stages). */
const MIRROR_STAGE: Partial<Record<string, Stage>> = {
  MINUS_ON_HIT: 'reaction',
  HIT_CONFIRM_TIGHT: 'windows',
  CANCEL_BEFORE_CONTACT: 'windows',
  ACTIVE_TOO_SHORT_30FPS: 'frames',
  IMPACT_CUE_ON_WHIFF: 'cues',
  HEAVY_NO_HITSTOP: 'hitstop',
};

/** Stage of the lever that owns a checklist rule. */
const RULE_STAGE: Partial<Record<string, Stage>> = {
  heavy_no_hitstop: 'hitstop',
  light_long_hitstop: 'hitstop',
  flat_hitstop_rhythm: 'hitstop',
  minus_on_hit: 'reaction',
  hit_confirm_tight: 'windows',
  active_too_short_30fps: 'frames',
  no_reaction: 'structure',
};

/** Is there an action for this move that fixes this checklist rule (a lever of the same field)? */
function actionFor(drafts: Map<string, Draft>, moveId: string, rule: string): boolean {
  const key: Record<string, string> = {
    heavy_no_hitstop: 'hitstop.',
    light_long_hitstop: 'hitstop.',
    minus_on_hit: 'hitReaction.hitstunFrames',
    hit_confirm_tight: ':window:',
    active_too_short_30fps: 'phase.active',
    no_reaction: ':hitReaction',
    flat_hitstop_rhythm: 'hitstop.',
  };
  const part = key[rule];
  if (!part) return false;
  for (const k of drafts.keys()) if (k.startsWith(`${moveId}:`) && k.includes(part)) return true;
  // flat rhythm is weapon-wide: any hitstop action of the weapon fixes it
  if (rule === 'flat_hitstop_rhythm') for (const k of drafts.keys()) if (k.includes(':hitstop.')) return true;
  return false;
}
