/**
 * Feel Lab checklist (pure): a short list of likely 손맛 problems of one move. Each rule is a
 * small function of the move (+ its weapon's moves and the Lab's reaction time) that returns a
 * finding or null. Actions are plain descriptors; `checklistActions.ts` executes them on the store.
 */
import type { CancelCondition, FeedbackCue, FrameWindowType, MoveData } from '../../types/combat';
import { WINDOW_TYPE_META } from '../../lib/constants';
import { getFeedbackCues } from '../../lib/combatMath';
import { CANCEL_WINDOW_TYPES, getCueTrigger, resolveHitstop } from '../../lib/hitFeel';
import { computeFrameAdvantage, computeHitConfirm } from '../../lib/frameAdvantage';
import { getPhaseSpan } from '../../lib/phaseEdit';
import { analyzeTickRate } from '../../lib/tickRate';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../../lib/feelDefaults';
import { predictContacts, type ContactEvent } from '../../lib/feelTimeline';
import { attackWeight, isAttack } from './labMetrics';

export type Severity = 'error' | 'warning' | 'info';
export const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export type ChecklistAction =
  | { kind: 'select_window'; windowId: string }
  | { kind: 'select_hitbox'; hitboxId: string }
  | { kind: 'cues_on_hit'; cueIds: string[] }
  | { kind: 'set_hitstop'; frames: number }
  | { kind: 'add_cue'; cue: Partial<FeedbackCue> }
  | { kind: 'add_window'; type: FrameWindowType; startFrame: number; endFrame: number }
  | { kind: 'set_window_range'; windowId: string; startFrame?: number; endFrame?: number }
  | { kind: 'set_window_condition'; windowId: string; condition: CancelCondition }
  | { kind: 'add_reaction' }
  | { kind: 'set_hitstun'; frames: number }
  | { kind: 'open_batch'; weaponId: string };

export interface ChecklistActionItem {
  label: string;
  action: ChecklistAction;
  /** true = edits the project (one undo step), false = navigation only. */
  fix: boolean;
}

export type RuleId =
  | 'heavy_no_hitstop'
  | 'impact_on_frame_trigger'
  | 'no_feedback_cue'
  | 'cancel_before_contact'
  | 'recovery_no_cancel'
  | 'active_too_short_30fps'
  | 'hit_confirm_tight'
  | 'minus_on_hit'
  | 'no_reaction'
  | 'slow_startup_no_anticipation'
  | 'light_long_hitstop'
  | 'flat_hitstop_rhythm'
  | 'slow_response';

export interface Finding {
  rule: RuleId;
  severity: Severity;
  title: string;
  /** One line (Korean): why it matters for 손맛. */
  why: string;
  /** Concrete numbers. */
  detail?: string;
  actions: ChecklistActionItem[];
}

export interface ChecklistContext {
  move: MoveData;
  /** Every move of the move's weapon (incl. `move`). */
  weaponMoves?: readonly MoveData[];
  weaponId?: string;
  humanReactionFrames?: number;
  /** First frame whose pose visibly changes (viewport provider); null / undefined = unknown, rule skipped. */
  responseFrame?: number | null;
  /**
   * Real contacts of a move (the Studio's geometry hit test of the ACTIVE move, so the checklist agrees
   * with the inspector badges). Absent, null or empty = the geometry-free `predictContacts` (also what
   * the Balance Sim and the validator use). Rules that depend on the contact frame read it.
   */
  contactsOf?: (move: MoveData) => readonly ContactEvent[] | null | undefined;
}

type Rule = (ctx: ChecklistContext) => Finding | null;

const hsMax = (m: MoveData) => {
  const h = resolveHitstop(m);
  return Math.max(h.attackerFrames, h.victimFrames);
};
const last = (m: MoveData) => Math.max(0, Math.round(m.totalFrames) - 1);
const cancelWindows = (m: MoveData) => m.windows.filter((w) => (CANCEL_WINDOW_TYPES as readonly string[]).includes(w.type));

/** Sorted unique contact frames of `ctx.move`: `contactsOf` when it answers with contacts, else the prediction. */
function contactBasis(ctx: ChecklistContext): { frames: number[]; real: boolean } {
  const real = ctx.contactsOf?.(ctx.move);
  const use = real && real.length ? real : predictContacts(ctx.move);
  const frames = [...new Set(use.map((c) => Math.round(c.frame)).filter(Number.isFinite))].sort((a, b) => a - b);
  return { frames, real: !!(real && real.length) };
}
/** First contact frame (null = the move cannot hit). */
const firstContact = (ctx: ChecklistContext): number | null => contactBasis(ctx).frames[0] ?? null;
/** Contact frame for `computeFrameAdvantage` / `computeHitConfirm`: the last real contact, or undefined = the libs' prediction. */
function adviceContact(ctx: ChecklistContext): number | undefined {
  const b = contactBasis(ctx);
  return b.real ? b.frames[b.frames.length - 1] : undefined;
}

// ------------------------------------------------------------------------------------ rules

export const HEAVY_HITSTOP_FIX = 8;
export const LIGHT_HITSTOP_MAX = 12;
export const LIGHT_HITSTOP_FIX = 10;
export const LONG_STARTUP_FRAMES = 20;
export const RESPONSE_FRAME_LIMIT = 3;

export const ruleHeavyNoHitstop: Rule = ({ move, weaponMoves }) => {
  if (attackWeight(move, weaponMoves) !== 'heavy' || hsMax(move) > 0) return null;
  return {
    rule: 'heavy_no_hitstop',
    severity: 'error',
    title: '강공격인데 히트스톱 0f',
    why: '무거운 공격이 멈춤 없이 지나가면 맞았다는 무게감이 전혀 전달되지 않습니다.',
    detail: `${move.name}: attacker / victim hitstop 0f`,
    actions: [{ label: `히트스톱 ${HEAVY_HITSTOP_FIX}f 추가`, action: { kind: 'set_hitstop', frames: HEAVY_HITSTOP_FIX }, fix: true }],
  };
};

const IMPACT_TYPES: readonly FeedbackCue['type'][] = ['sfx_impact', 'vfx_spark', 'hit_flash'];

export const ruleImpactOnFrameTrigger: Rule = ({ move }) => {
  const bad = getFeedbackCues(move).filter((c) => IMPACT_TYPES.includes(c.type) && getCueTrigger(c) === 'frame');
  if (!bad.length || !isAttack(move)) return null;
  return {
    rule: 'impact_on_frame_trigger',
    severity: 'warning',
    title: '타격 큐가 프레임 트리거 (헛스윙에도 재생)',
    why: '빗나가도 타격음·스파크가 나면 맞았는지 구분이 안 되고, 진짜 타격의 쾌감이 묽어집니다.',
    detail: bad.map((c) => `${c.type} @${c.frame}f`).join(', '),
    actions: [{ label: '트리거를 on_hit으로', action: { kind: 'cues_on_hit', cueIds: bad.map((c) => c.id) }, fix: true }],
  };
};

export const ruleNoFeedbackCue: Rule = (ctx) => {
  const { move } = ctx;
  if (!isAttack(move) || getFeedbackCues(move).length > 0) return null;
  const contact = firstContact(ctx) ?? 0;
  return {
    rule: 'no_feedback_cue',
    severity: 'warning',
    title: '피드백 큐가 하나도 없음',
    why: '소리·흔들림·이펙트가 없으면 타격이 화면에서만 일어나고 손에는 전해지지 않습니다.',
    detail: `첫 접촉 ${contact}f`,
    actions: [
      {
        label: 'on_hit 타격음 추가',
        action: { kind: 'add_cue', cue: { type: 'sfx_impact', trigger: 'on_hit', frame: contact, intensity: 0.7 } },
        fix: true,
      },
    ],
  };
};

export const ruleCancelBeforeContact: Rule = (ctx) => {
  const { move } = ctx;
  const contact = firstContact(ctx);
  if (contact === null) return null;
  const early = cancelWindows(move)
    .filter((w) => (!w.condition || w.condition === 'always') && w.startFrame < contact)
    .sort((a, b) => a.startFrame - b.startFrame);
  if (!early.length) return null;
  const w = early[0];
  const label = WINDOW_TYPE_META[w.type].label;
  const actions: ChecklistActionItem[] = [{ label: '윈도우 선택', action: { kind: 'select_window', windowId: w.id }, fix: false }];
  if (contact <= w.endFrame) actions.push({ label: `시작을 ${contact}f로`, action: { kind: 'set_window_range', windowId: w.id, startFrame: contact }, fix: true });
  else actions.push({ label: 'on_hit 조건 걸기', action: { kind: 'set_window_condition', windowId: w.id, condition: 'on_hit' }, fix: true });
  return {
    rule: 'cancel_before_contact',
    severity: w.type === 'dodge_cancel' ? 'info' : 'warning',
    title: `${label}이 첫 접촉보다 빠름 (무조건)`,
    why: '맞기 전에 아무 리스크 없이 캔슬되면 공격을 끝까지 휘두를 이유가 없어 타격이 가벼워집니다.',
    detail: `${label} ${w.startFrame}–${w.endFrame}f, 첫 접촉 ${contact}f`,
    actions,
  };
};

export const ruleRecoveryNoCancel: Rule = ({ move }) => {
  if (!isAttack(move) || cancelWindows(move).length > 0) return null;
  const rec = getPhaseSpan(move, 'recovery');
  if (!rec) return null;
  const len = rec.endFrame - rec.startFrame + 1;
  const start = Math.max(rec.startFrame, rec.endFrame - Math.max(0, Math.floor(len / 3) - 1));
  return {
    rule: 'recovery_no_cancel',
    severity: len >= 20 ? 'warning' : 'info',
    title: '후딜에 캔슬이 전혀 없음',
    why: '후딜 전체가 묶이면 다음 행동으로 이어지는 리듬이 끊겨 답답하게 느껴집니다 (의도한 큰 리스크라면 무시).',
    detail: `후딜 ${rec.startFrame}–${rec.endFrame}f (${len}f)`,
    actions: [
      {
        label: '후딜 끝 1/3에 회피 캔슬',
        action: { kind: 'add_window', type: 'dodge_cancel', startFrame: start, endFrame: rec.endFrame },
        fix: true,
      },
    ],
  };
};

export const ruleActiveTooShort30: Rule = ({ move }) => {
  if (!isAttack(move)) return null;
  const rep = analyzeTickRate(move, { fps: 30, sweep: false });
  const bad = [...rep.activeWindows, ...rep.hitboxes].filter((r) => r.canBeMissed);
  if (!bad.length) return null;
  const first = bad[0];
  const actions: ChecklistActionItem[] = [];
  if (first.kind === 'active_window') {
    actions.push({ label: '윈도우 선택', action: { kind: 'select_window', windowId: first.id }, fix: false });
    if (first.startFrame + 1 <= last(move))
      actions.push({ label: '2f로 늘리기', action: { kind: 'set_window_range', windowId: first.id, endFrame: first.startFrame + 1 }, fix: true });
  } else {
    actions.push({ label: '히트박스 선택', action: { kind: 'select_hitbox', hitboxId: first.id }, fix: false });
  }
  return {
    rule: 'active_too_short_30fps',
    severity: 'warning',
    title: '30 fps에서 놓칠 수 있는 짧은 판정',
    why: '1f 판정은 30 fps 게임에서 틱 사이로 빠져 맞아야 할 공격이 헛스윙이 됩니다 (스윕 없음 기준).',
    detail: bad.map((r) => `${r.label} ${r.startFrame}–${r.endFrame}f`).join(', '),
    actions,
  };
};

export const ruleHitConfirmTight: Rule = (ctx) => {
  const { move, humanReactionFrames } = ctx;
  const human = humanReactionFrames ?? DEFAULT_HUMAN_REACTION_FRAMES;
  const hc = computeHitConfirm(move, { humanReactionFrames: human, contactFrame: adviceContact(ctx) });
  if (hc.hitOnlyWindowTicks === null || hc.hitOnlyWindowTicks >= human) return null;
  const need = human - hc.hitOnlyWindowTicks;
  const w = cancelWindows(move)
    .filter((x) => x.condition === 'on_hit')
    .sort((a, b) => b.endFrame - a.endFrame)[0];
  const actions: ChecklistActionItem[] = [];
  if (w) {
    actions.push({ label: '윈도우 선택', action: { kind: 'select_window', windowId: w.id }, fix: false });
    const end = Math.min(last(move), w.endFrame + need);
    if (end > w.endFrame) actions.push({ label: `끝을 +${end - w.endFrame}f 연장`, action: { kind: 'set_window_range', windowId: w.id, endFrame: end }, fix: true });
  }
  return {
    rule: 'hit_confirm_tight',
    severity: 'warning',
    title: '히트 확인 창이 사람 반응보다 짧음',
    why: '맞은 걸 보고 이어가기엔 시간이 부족해 결국 감으로 미리 입력하게 되고, on_hit 조건이 의미를 잃습니다.',
    detail: `on_hit 캔슬 창 ${hc.hitOnlyWindowTicks}f < 반응 ${human}f`,
    actions,
  };
};

export const ruleMinusOnHit: Rule = (ctx) => {
  const { move } = ctx;
  if (!move.hitReaction || !isAttack(move)) return null;
  const hit = computeFrameAdvantage(move, { contactFrame: adviceContact(ctx) }).onHit;
  if (!hit || hit.advantage === null || hit.advantage >= 0) return null;
  if (hit.advantageOnCancel !== null && hit.advantageOnCancel >= 0) return null;
  const stun = hit.victimStun ?? 0;
  const next = stun + (1 - hit.advantage);
  return {
    rule: 'minus_on_hit',
    severity: 'warning',
    title: `맞혀도 불리 (${hit.advantage}f)`,
    why: '때렸는데 상대가 먼저 움직이면 공격이 보상이 아니라 벌처럼 느껴집니다.',
    detail: `on-hit ${hit.advantage}f, 캔슬 ${hit.advantageOnCancel === null ? '없음' : `${hit.advantageOnCancel}f`}`,
    actions: [{ label: `경직 ${stun}→${next}f (+1 유리)`, action: { kind: 'set_hitstun', frames: next }, fix: true }],
  };
};

export const ruleNoReaction: Rule = ({ move }) => {
  if (!isAttack(move) || move.hitReaction) return null;
  return {
    rule: 'no_reaction',
    severity: 'info',
    title: '피격 리액션 미작성 (유불리 알 수 없음)',
    why: '경직·넉백이 없으면 프레임 유불리와 콤보 연결을 계산할 수 없고, 상대가 맞은 티도 약합니다.',
    actions: [{ label: '기본 리액션 추가', action: { kind: 'add_reaction' }, fix: true }],
  };
};

export const ruleSlowStartupNoAnticipation: Rule = (ctx) => {
  const { move } = ctx;
  const contact = firstContact(ctx);
  if (contact === null || contact < LONG_STARTUP_FRAMES) return null;
  const cueBefore = getFeedbackCues(move).some((c) => getCueTrigger(c) === 'frame' && c.frame < contact);
  const rmBefore = (move.rootMotion ?? []).some((s) => s.startFrame < contact);
  if (cueBefore || rmBefore) return null;
  const frame = Math.max(0, contact - 4);
  return {
    rule: 'slow_startup_no_anticipation',
    severity: 'info',
    title: `선딜 ${contact}f 동안 예고가 없음`,
    why: '긴 선딜에 소리나 전진이 없으면 입력이 씹힌 것처럼 느껴집니다. 예비 동작 신호가 기다림을 기대로 바꿉니다.',
    detail: '접촉 전 프레임 큐 / 루트 모션 없음',
    actions: [
      { label: `${frame}f에 스윙음 추가`, action: { kind: 'add_cue', cue: { type: 'sfx_swing', frame, intensity: 0.6 } }, fix: true },
    ],
  };
};

export const ruleLightLongHitstop: Rule = ({ move, weaponMoves }) => {
  if (attackWeight(move, weaponMoves) !== 'light') return null;
  const n = hsMax(move);
  if (n <= LIGHT_HITSTOP_MAX) return null;
  return {
    rule: 'light_long_hitstop',
    severity: 'warning',
    title: `약공격 히트스톱 ${n}f (> ${LIGHT_HITSTOP_MAX}f)`,
    why: '가벼운 연타가 매번 길게 멈추면 리듬이 끈적해지고 강공격과의 무게 차이가 사라집니다.',
    actions: [{ label: `${LIGHT_HITSTOP_FIX}f로 줄이기`, action: { kind: 'set_hitstop', frames: LIGHT_HITSTOP_FIX }, fix: true }],
  };
};

export const ruleFlatHitstopRhythm: Rule = ({ move, weaponMoves, weaponId }) => {
  if (!isAttack(move) || !weaponMoves) return null;
  const attacks = weaponMoves.filter(isAttack);
  if (attacks.length < 3) return null;
  const sig = (m: MoveData) => {
    const h = resolveHitstop(m);
    return `${h.attackerFrames}/${h.victimFrames}`;
  };
  const s = sig(move);
  if (!attacks.every((m) => sig(m) === s)) return null;
  return {
    rule: 'flat_hitstop_rhythm',
    severity: 'info',
    title: `무기의 모든 공격이 같은 히트스톱 (${s}f)`,
    why: '모든 타격이 같은 길이로 멈추면 콤보에 강약이 없어 단조롭게 느껴집니다. 마무리 타격을 더 길게 주세요.',
    detail: `${attacks.length}개 공격`,
    actions: weaponId ? [{ label: '일괄 편집 열기', action: { kind: 'open_batch', weaponId }, fix: false }] : [],
  };
};

export const ruleSlowResponse: Rule = ({ move, responseFrame }) => {
  if (responseFrame === null || responseFrame === undefined || responseFrame <= RESPONSE_FRAME_LIMIT) return null;
  return {
    rule: 'slow_response',
    severity: 'warning',
    title: `첫 ${RESPONSE_FRAME_LIMIT}f 안에 반응 없음 (${responseFrame}f)`,
    why: '입력 직후 포즈가 바로 변하지 않으면 버튼이 씹힌 느낌이 납니다. 선딜이 길어도 첫 움직임은 빨라야 합니다.',
    detail: `${move.name}: 포즈 변화 ${responseFrame}f`,
    actions: [],
  };
};

export const CHECKLIST_RULES: readonly { id: RuleId; run: Rule }[] = [
  { id: 'heavy_no_hitstop', run: ruleHeavyNoHitstop },
  { id: 'impact_on_frame_trigger', run: ruleImpactOnFrameTrigger },
  { id: 'no_feedback_cue', run: ruleNoFeedbackCue },
  { id: 'cancel_before_contact', run: ruleCancelBeforeContact },
  { id: 'recovery_no_cancel', run: ruleRecoveryNoCancel },
  { id: 'active_too_short_30fps', run: ruleActiveTooShort30 },
  { id: 'hit_confirm_tight', run: ruleHitConfirmTight },
  { id: 'minus_on_hit', run: ruleMinusOnHit },
  { id: 'no_reaction', run: ruleNoReaction },
  { id: 'slow_startup_no_anticipation', run: ruleSlowStartupNoAnticipation },
  { id: 'light_long_hitstop', run: ruleLightLongHitstop },
  { id: 'flat_hitstop_rhythm', run: ruleFlatHitstopRhythm },
  { id: 'slow_response', run: ruleSlowResponse },
];

/** Every finding for the move, most severe first (rule order inside a severity). A failing rule is skipped. */
export function runChecklist(ctx: ChecklistContext): Finding[] {
  const out: Finding[] = [];
  for (const r of CHECKLIST_RULES) {
    try {
      const f = r.run(ctx);
      if (f) out.push(f);
    } catch {
      // a rule must never break the drawer
    }
  }
  return out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
