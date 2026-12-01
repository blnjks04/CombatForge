/**
 * Static project validator. Pure: `validateProject(project)` returns a sorted list of
 * issues (errors first). Messages are Korean and name the move and frame numbers.
 */
import type {
  CombatProject,
  EnemyAttackPattern,
  FeedbackCue,
  FrameWindow,
  HitboxVolume,
  HurtboxVolume,
  MoveData,
  PlayerStats,
  WeaponArchetype,
} from '../../types/combat';
import { FEEDBACK_CUE_META, WINDOW_TYPE_META } from '../../lib/constants';
import { computeRouteStats, findLink, firstWindowStart, getWindowsOfType } from '../../lib/combatMath';
import { DEFAULT_HUMAN_REACTION_FRAMES, FEEL_LIMITS } from '../../lib/feelDefaults';
import { getCueTrigger, getLinkWindow, isCancelWindowType, isLinkBlocked, linkWindowType, resolveHitstop, type HitState } from '../../lib/hitFeel';
import { predictContacts } from '../../lib/feelTimeline';
import { computeFrameAdvantage, computeHitConfirm } from '../../lib/frameAdvantage';
import { analyzeTickRate } from '../../lib/tickRate';
import { buildMoveNaming } from './exportCommon';
import { montagePathProblem, resolveMontagePath } from './exportUE5Pipeline';

export type IssueSeverity = 'error' | 'warning' | 'info';
export type IssueTargetKind =
  | 'window'
  | 'hitbox'
  | 'link'
  | 'route'
  | 'move'
  | 'weapon'
  | 'rootMotion'
  | 'cue'
  | 'enemy'
  // v3
  | 'animSpeed'
  | 'hurtboxWindow'
  /** Enemy hurtbox (enemyId set) or player hurtbox (no enemyId). */
  | 'hurtbox'
  /** project.player (guard settings). */
  | 'player'
  /** project.feelOptions. */
  | 'feel';

/** Schema v1 rules (frame windows, hitboxes, combos, routes, stamina, ids). */
export type V1IssueCode =
  | 'FRAME_OUT_OF_RANGE'
  | 'INVALID_TOTAL_FRAMES'
  | 'NO_ACTIVE_WINDOW'
  | 'HITBOX_INVALID_SIZE'
  | 'BROKEN_COMBO_LINK'
  | 'DUPLICATE_LINK'
  | 'STAMINA_ANOMALY'
  | 'HITBOX_OUTSIDE_ACTIVE'
  | 'ROUTE_BROKEN'
  | 'LINK_CANCEL_OUT_OF_RANGE'
  | 'LINK_NO_CANCEL_WINDOW'
  | 'DUPLICATE_ID'
  | 'EMPTY_WEAPON'
  | 'NEGATIVE_VALUE';

/** Schema v2 rules (root motion, feedback cues, UE montage paths, enemy patterns). */
export type V2IssueCode =
  | 'ROOT_MOTION_OUT_OF_RANGE'
  | 'CUE_OUT_OF_RANGE'
  | 'CUE_INVALID_VALUE'
  | 'MONTAGE_PATH_INVALID'
  | 'MONTAGE_PATH_DUPLICATE'
  | 'ENEMY_PATTERN_INVALID';

/** Every v1 + v2 code (the fixture table in src/test/validator.codes.test.ts covers exactly these). */
export type IssueCode = V1IssueCode | V2IssueCode;

/**
 * Schema v3 rules (Phase 4 hit-feel data). They only read v3 fields, or (for the few that lint
 * legacy numbers: 30 fps, impact cue on whiff, heavy move without hitstop) only run on moves that
 * already use a v3 feel field, so a project without v3 data gets exactly the pre-v3 result.
 */
export type V3IssueCode =
  | 'FEEL_VALUE_OUT_OF_RANGE'
  | 'FEEL_RANGE_OUT_OF_MOVE'
  | 'ANIM_SPEED_OVERLAP'
  | 'CUE_HITBOX_MISSING'
  | 'CONDITION_NEVER_SATISFIED'
  | 'CANCEL_BEFORE_CONTACT'
  | 'CHARGE_HOLD_NOT_IN_STARTUP'
  | 'TARGETING_ORDER'
  | 'MINUS_ON_HIT'
  | 'HIT_CONFIRM_TIGHT'
  | 'ACTIVE_TOO_SHORT_30FPS'
  | 'IMPACT_CUE_ON_WHIFF'
  | 'HEAVY_NO_HITSTOP'
  | 'GUARD_OUT_OF_RANGE'
  | 'HURTBOX_INVALID'
  | 'HURTBOX_SCALE_CLAMPED'
  | 'PATTERN_TRACKS_DURING_HIT';

/** Any code a ValidationIssue can carry (v1 + v2 + v3). */
export type ValidationIssueCode = IssueCode | V3IssueCode;

export interface ValidationIssue {
  id: string;
  severity: IssueSeverity;
  code: ValidationIssueCode;
  message: string;
  weaponId: string;
  moveId?: string;
  /** Window / hitbox / link / route / root motion / cue / enemy pattern id. */
  targetId?: string;
  /** Set for enemy issues (targetKind 'enemy'). */
  enemyId?: string;
  targetKind?: IssueTargetKind;
}

export const SEVERITY_ORDER: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 };

export const V1_ISSUE_CODE_LABELS: Record<V1IssueCode, string> = {
  FRAME_OUT_OF_RANGE: '프레임 범위 초과',
  INVALID_TOTAL_FRAMES: '총 프레임 오류',
  NO_ACTIVE_WINDOW: 'Active 윈도우 없음',
  HITBOX_INVALID_SIZE: '히트박스 크기 오류',
  BROKEN_COMBO_LINK: '끊어진 콤보 링크',
  DUPLICATE_LINK: '중복 링크',
  STAMINA_ANOMALY: '스태미나 이상치',
  HITBOX_OUTSIDE_ACTIVE: 'Active 밖 히트박스',
  ROUTE_BROKEN: '끊어진 루트',
  LINK_CANCEL_OUT_OF_RANGE: '캔슬 프레임 범위 초과',
  LINK_NO_CANCEL_WINDOW: '캔슬 윈도우 없음',
  DUPLICATE_ID: '중복 ID',
  EMPTY_WEAPON: '빈 무기',
  NEGATIVE_VALUE: '음수 값',
};

export const V2_ISSUE_CODE_LABELS: Record<V2IssueCode, string> = {
  ROOT_MOTION_OUT_OF_RANGE: '루트 모션 범위 오류',
  CUE_OUT_OF_RANGE: '큐 프레임 범위 초과',
  CUE_INVALID_VALUE: '큐 값 이상',
  MONTAGE_PATH_INVALID: '몽타주 경로 형식 오류',
  MONTAGE_PATH_DUPLICATE: '몽타주 경로 중복',
  ENEMY_PATTERN_INVALID: '적 패턴 프레임 오류',
};

/** Labels for every `IssueCode` (v1 + v2). */
export const ISSUE_CODE_LABELS: Record<IssueCode, string> = { ...V1_ISSUE_CODE_LABELS, ...V2_ISSUE_CODE_LABELS };

export const V3_ISSUE_CODE_LABELS: Record<V3IssueCode, string> = {
  FEEL_VALUE_OUT_OF_RANGE: '히트 필 값 범위 밖',
  FEEL_RANGE_OUT_OF_MOVE: '구간이 동작 밖',
  ANIM_SPEED_OVERLAP: '애니 속도 구간 겹침',
  CUE_HITBOX_MISSING: '큐 히트박스 없음',
  CONDITION_NEVER_SATISFIED: '충족 불가 조건',
  CANCEL_BEFORE_CONTACT: '접촉 전 적중 캔슬',
  CHARGE_HOLD_NOT_IN_STARTUP: '차지 프레임이 선딜 밖',
  TARGETING_ORDER: '추적/워프 순서',
  MINUS_ON_HIT: '적중 시 불리',
  HIT_CONFIRM_TIGHT: '히트 확인 창 부족',
  ACTIVE_TOO_SHORT_30FPS: '30fps에서 판정 누락',
  IMPACT_CUE_ON_WHIFF: '헛스윙에도 타격 큐',
  HEAVY_NO_HITSTOP: '강공격 히트스톱 0',
  GUARD_OUT_OF_RANGE: '가드 설정 범위 밖',
  HURTBOX_INVALID: '허트박스 오류',
  HURTBOX_SCALE_CLAMPED: '허트박스 배율 클램프',
  PATTERN_TRACKS_DURING_HIT: '판정 중 추적',
};

/** Labels for every code (v1 + v2 + v3). */
export const ALL_ISSUE_CODE_LABELS: Record<ValidationIssueCode, string> = { ...ISSUE_CODE_LABELS, ...V3_ISSUE_CODE_LABELS };

export function issueCodeLabel(code: ValidationIssueCode): string {
  return (ALL_ISSUE_CODE_LABELS as Record<string, string>)[code] ?? code;
}

/** Panel grouping of the codes (filter chips in ValidatorPanel). */
export type IssueCategory = 'frames' | 'combo' | 'feel' | 'data' | 'enemy';

export const ISSUE_CATEGORY_META: Record<IssueCategory, { label: string; description: string }> = {
  frames: { label: '프레임', description: '윈도우 / 히트박스 / 루트 모션 / v3 구간 범위' },
  combo: { label: '콤보·캔슬', description: '링크, 루트, 캔슬 조건, 유리 프레임, 히트 확인' },
  feel: { label: '타격감', description: '히트스톱, 피드백 큐, 30fps 판정' },
  data: { label: '값·데이터', description: 'ID, 음수, 스태미나, 몽타주, 히트 필 값 범위, 가드, 허트박스' },
  enemy: { label: '적', description: '적 공격 패턴' },
};

export const ISSUE_CATEGORIES: IssueCategory[] = ['frames', 'combo', 'feel', 'data', 'enemy'];

const CODE_CATEGORY: Record<ValidationIssueCode, IssueCategory> = {
  FRAME_OUT_OF_RANGE: 'frames',
  INVALID_TOTAL_FRAMES: 'frames',
  NO_ACTIVE_WINDOW: 'frames',
  HITBOX_INVALID_SIZE: 'frames',
  HITBOX_OUTSIDE_ACTIVE: 'frames',
  ROOT_MOTION_OUT_OF_RANGE: 'frames',
  CUE_OUT_OF_RANGE: 'frames',
  FEEL_RANGE_OUT_OF_MOVE: 'frames',
  ANIM_SPEED_OVERLAP: 'frames',
  CHARGE_HOLD_NOT_IN_STARTUP: 'frames',
  TARGETING_ORDER: 'frames',
  HURTBOX_SCALE_CLAMPED: 'frames',
  BROKEN_COMBO_LINK: 'combo',
  DUPLICATE_LINK: 'combo',
  ROUTE_BROKEN: 'combo',
  LINK_CANCEL_OUT_OF_RANGE: 'combo',
  LINK_NO_CANCEL_WINDOW: 'combo',
  CONDITION_NEVER_SATISFIED: 'combo',
  CANCEL_BEFORE_CONTACT: 'combo',
  MINUS_ON_HIT: 'combo',
  HIT_CONFIRM_TIGHT: 'combo',
  CUE_INVALID_VALUE: 'feel',
  CUE_HITBOX_MISSING: 'feel',
  IMPACT_CUE_ON_WHIFF: 'feel',
  HEAVY_NO_HITSTOP: 'feel',
  ACTIVE_TOO_SHORT_30FPS: 'feel',
  DUPLICATE_ID: 'data',
  EMPTY_WEAPON: 'data',
  NEGATIVE_VALUE: 'data',
  STAMINA_ANOMALY: 'data',
  MONTAGE_PATH_INVALID: 'data',
  MONTAGE_PATH_DUPLICATE: 'data',
  FEEL_VALUE_OUT_OF_RANGE: 'data',
  GUARD_OUT_OF_RANGE: 'data',
  HURTBOX_INVALID: 'data',
  ENEMY_PATTERN_INVALID: 'enemy',
  PATTERN_TRACKS_DURING_HIT: 'enemy',
};

export function issueCategory(code: ValidationIssueCode): IssueCategory {
  return CODE_CATEGORY[code] ?? 'data';
}

/** True when the move is expected to deal damage (needs an active window). */
export function isAttackMove(move: MoveData): boolean {
  return move.baseDamage > 0 || move.hitboxes.length > 0;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const isInt = (v: number) => Number.isFinite(v) && Number.isInteger(v);
const winLabel = (w: FrameWindow) => WINDOW_TYPE_META[w.type]?.label ?? w.type;

export function validateProject(project: CombatProject, opts: ValidateOptions = {}): ValidationIssue[] {
  const humanReactionFrames = opts.humanReactionFrames ?? DEFAULT_HUMAN_REACTION_FRAMES;
  const raw: (Omit<ValidationIssue, 'id'> & { order: number })[] = [];
  let order = 0;
  const push = (issue: Omit<ValidationIssue, 'id'>) => raw.push({ ...issue, order: order++ });

  const weaponIndex = new Map(project.weapons.map((w, i) => [w.id, i]));
  const moveIndex = new Map<string, number>();
  const moveOwner = new Map<string, WeaponArchetype>();
  for (const w of project.weapons) {
    w.moves.forEach((m, i) => {
      if (!moveIndex.has(m.id)) moveIndex.set(m.id, i);
      if (!moveOwner.has(m.id)) moveOwner.set(m.id, w);
    });
  }

  // ---------------------------------------------------------------- duplicate ids (project-wide)
  const seen = new Map<string, string>();
  const checkId = (id: string, kind: string, weaponId: string, moveId: string | undefined, targetKind: IssueTargetKind, targetId?: string) => {
    const prev = seen.get(id);
    if (prev !== undefined) {
      push({
        severity: 'error',
        code: 'DUPLICATE_ID',
        message: `ID "${id}"가 중복됩니다 (${prev} / ${kind}). ID는 프로젝트 전체에서 고유해야 합니다.`,
        weaponId,
        moveId,
        targetId,
        targetKind,
      });
    } else {
      seen.set(id, kind);
    }
  };
  for (const w of project.weapons) {
    checkId(w.id, `무기 "${w.name}"`, w.id, undefined, 'weapon');
    for (const m of w.moves) {
      checkId(m.id, `동작 "${m.name}"`, w.id, m.id, 'move');
      for (const win of m.windows) checkId(win.id, `"${m.name}" 윈도우`, w.id, m.id, 'window', win.id);
      for (const hb of m.hitboxes) checkId(hb.id, `"${m.name}" 히트박스 "${hb.name}"`, w.id, m.id, 'hitbox', hb.id);
      for (const l of m.nextCombos) checkId(l.id, `"${m.name}" 링크`, w.id, m.id, 'link', l.id);
      for (const r of m.rootMotion ?? []) checkId(r.id, `"${m.name}" 루트 모션`, w.id, m.id, 'rootMotion', r.id);
      for (const c of m.feedbackCues ?? []) checkId(c.id, `"${m.name}" 큐`, w.id, m.id, 'cue', c.id);
      for (const a of m.animSpeed ?? []) checkId(a.id, `"${m.name}" 애니 속도 구간`, w.id, m.id, 'animSpeed', a.id);
      for (const h of m.hurtboxWindows ?? []) checkId(h.id, `"${m.name}" 허트박스 구간`, w.id, m.id, 'hurtboxWindow', h.id);
    }
    for (const r of w.comboRoutes) checkId(r.id, `루트 "${r.name}"`, w.id, undefined, 'route', r.id);
  }
  for (const e of project.enemies) checkId(e.id, `적 "${e.name}"`, project.weapons[0]?.id ?? '', undefined, 'weapon');
  for (const e of project.enemies) {
    for (const p of e.patterns ?? []) {
      const before = raw.length;
      checkId(p.id, `적 "${e.name}" 패턴 "${p.name}"`, project.weapons[0]?.id ?? '', undefined, 'enemy', p.id);
      if (raw.length > before) raw[raw.length - 1].enemyId = e.id;
    }
    for (const h of e.hurtboxes ?? []) {
      const before = raw.length;
      checkId(h.id, `적 "${e.name}" 허트박스 "${h.name}"`, project.weapons[0]?.id ?? '', undefined, 'hurtbox', h.id);
      if (raw.length > before) raw[raw.length - 1].enemyId = e.id;
    }
  }
  for (const h of project.playerHurtboxes ?? []) checkId(h.id, `플레이어 허트박스 "${h.name}"`, project.weapons[0]?.id ?? '', undefined, 'hurtbox', h.id);

  // ---------------------------------------------------------------- UE montage paths (v2)
  const naming = buildMoveNaming(project.weapons);
  const montageUsers = new Map<string, MoveData[]>();
  for (const w of project.weapons) {
    for (const m of w.moves) {
      const n = naming.get(m.id);
      if (!n) continue;
      const key = resolveMontagePath(m, n.rowName).toLowerCase();
      montageUsers.set(key, [...(montageUsers.get(key) ?? []), m]);
    }
  }

  // ---------------------------------------------------------------- per weapon
  for (const weapon of project.weapons) {
    if (weapon.moves.length === 0) {
      push({
        severity: 'warning',
        code: 'EMPTY_WEAPON',
        message: `무기 "${weapon.name}"에 동작이 하나도 없습니다.`,
        weaponId: weapon.id,
        targetKind: 'weapon',
      });
    }

    const attackStaminas = weapon.moves.filter((m) => isAttackMove(m) && m.staminaCost > 0).map((m) => m.staminaCost);
    const staminaMedian = attackStaminas.length >= 3 ? median(attackStaminas) : 0;
    const attacks = weapon.moves.filter(isAttackMove);
    const feelCtx: MoveRuleContext = {
      damageMedian: attacks.length >= 3 ? median(attacks.map((m) => m.baseDamage)) : 0,
      poiseMedian: attacks.length >= 3 ? median(attacks.map((m) => m.poiseDamage)) : 0,
      humanReactionFrames,
    };

    for (const move of weapon.moves) {
      const base = { weaponId: weapon.id, moveId: move.id };
      const T = move.totalFrames;
      const totalOk = isInt(T) && T > 0;
      const last = T - 1;

      if (!totalOk) {
        push({
          ...base,
          severity: 'error',
          code: 'INVALID_TOTAL_FRAMES',
          message: `"${move.name}": 총 프레임(${T})이 올바르지 않습니다. 1 이상의 정수여야 합니다.`,
          targetKind: 'move',
        });
      }

      // ---- frame ranges
      const rangeProblem = (r: { startFrame: number; endFrame: number }): string | null => {
        if (!isInt(r.startFrame) || !isInt(r.endFrame)) return '프레임은 정수여야 합니다';
        if (r.startFrame > r.endFrame) return `시작(${r.startFrame})이 끝(${r.endFrame})보다 큽니다`;
        if (!totalOk) return null;
        if (r.startFrame < 0 || r.endFrame > last) return `유효 범위 [0, ${last}]를 벗어났습니다`;
        return null;
      };

      // ---- v2: root motion segments
      for (const seg of move.rootMotion ?? []) {
        const finite = [seg.forwardMeters, seg.lateralMeters, seg.yawDeg].every(Number.isFinite);
        const p = rangeProblem(seg) ?? (finite ? null : '이동/회전 값이 숫자가 아닙니다');
        if (p) {
          push({
            ...base,
            severity: 'error',
            code: 'ROOT_MOTION_OUT_OF_RANGE',
            message: `"${move.name}": 루트 모션 구간(프레임 ${seg.startFrame}–${seg.endFrame}): ${p}.`,
            targetId: seg.id,
            targetKind: 'rootMotion',
          });
        }
      }

      // ---- v2: feedback cues
      for (const cue of move.feedbackCues ?? []) {
        const label = FEEDBACK_CUE_META[cue.type]?.label ?? cue.type;
        const cueBase = { ...base, targetId: cue.id, targetKind: 'cue' as const };
        if (!isInt(cue.frame) || cue.frame < 0 || (totalOk && cue.frame > last)) {
          push({
            ...cueBase,
            severity: 'error',
            code: 'CUE_OUT_OF_RANGE',
            message: `"${move.name}": ${label} 큐(프레임 ${cue.frame})가 유효 범위 [0, ${totalOk ? last : '?'}]의 정수 프레임이 아닙니다.`,
          });
        }
        const bad: string[] = [];
        if (!Number.isFinite(cue.intensity) || cue.intensity < 0) bad.push(`강도 ${cue.intensity}`);
        if (cue.durationFrames !== undefined && (!Number.isFinite(cue.durationFrames) || cue.durationFrames < 0)) bad.push(`길이 ${cue.durationFrames}f`);
        if (cue.pitch !== undefined && (!Number.isFinite(cue.pitch) || cue.pitch <= 0)) bad.push(`피치 ${cue.pitch}`);
        if (bad.length) {
          push({
            ...cueBase,
            severity: 'warning',
            code: 'CUE_INVALID_VALUE',
            message: `"${move.name}": 프레임 ${cue.frame}의 ${label} 큐 값이 올바르지 않습니다 (${bad.join(', ')}).`,
          });
        }
      }

      // ---- v2: UE montage path
      const montagePath = move.ueMontagePath?.trim();
      if (montagePath) {
        const p = montagePathProblem(montagePath);
        if (p) {
          push({
            ...base,
            severity: 'warning',
            code: 'MONTAGE_PATH_INVALID',
            message: `"${move.name}": UE 몽타주 경로 "${montagePath}": ${p}.`,
            targetKind: 'move',
          });
        }
        const others = (montageUsers.get(montagePath.toLowerCase()) ?? []).filter((m) => m.id !== move.id);
        if (others.length) {
          push({
            ...base,
            severity: 'warning',
            code: 'MONTAGE_PATH_DUPLICATE',
            message: `"${move.name}": UE 몽타주 경로 "${montagePath}"를 다른 동작(${others.map((m) => `"${m.name}"`).join(', ')})도 사용합니다. import_combatforge.py가 같은 몽타주의 CF_ 트랙에 두 동작의 노티파이를 함께 배치합니다.`,
            targetKind: 'move',
          });
        }
      }
      for (const w of move.windows) {
        const p = rangeProblem(w);
        if (p) {
          push({
            ...base,
            severity: 'error',
            code: 'FRAME_OUT_OF_RANGE',
            message: `"${move.name}": ${winLabel(w)} 윈도우(프레임 ${w.startFrame}–${w.endFrame}): ${p}.`,
            targetId: w.id,
            targetKind: 'window',
          });
        }
      }
      for (const hb of move.hitboxes) {
        const p = rangeProblem(hb);
        if (p) {
          push({
            ...base,
            severity: 'error',
            code: 'FRAME_OUT_OF_RANGE',
            message: `"${move.name}": 히트박스 "${hb.name}"(프레임 ${hb.startFrame}–${hb.endFrame}): ${p}.`,
            targetId: hb.id,
            targetKind: 'hitbox',
          });
        }
      }

      // ---- active windows
      const actives = getWindowsOfType(move, 'active');
      if (isAttackMove(move) && actives.length === 0) {
        push({
          ...base,
          severity: 'error',
          code: 'NO_ACTIVE_WINDOW',
          message: `"${move.name}": 공격 동작(기본 피해 ${move.baseDamage}, 히트박스 ${move.hitboxes.length}개)인데 Active 윈도우가 없습니다.`,
          targetKind: 'move',
        });
      }

      // ---- hitboxes
      for (const hb of move.hitboxes) {
        const sizeProblem = hitboxSizeProblem(hb);
        if (sizeProblem) {
          push({
            ...base,
            severity: 'error',
            code: 'HITBOX_INVALID_SIZE',
            message: `"${move.name}": 히트박스 "${hb.name}"(${hb.shape}) ${sizeProblem}.`,
            targetId: hb.id,
            targetKind: 'hitbox',
          });
        }
        if (actives.length > 0 && !actives.some((a) => hb.startFrame <= a.endFrame && hb.endFrame >= a.startFrame)) {
          push({
            ...base,
            severity: 'warning',
            code: 'HITBOX_OUTSIDE_ACTIVE',
            message: `"${move.name}": 히트박스 "${hb.name}"(프레임 ${hb.startFrame}–${hb.endFrame})가 어떤 Active 윈도우(${actives
              .map((a) => `${a.startFrame}–${a.endFrame}`)
              .join(', ')})와도 겹치지 않습니다.`,
            targetId: hb.id,
            targetKind: 'hitbox',
          });
        }
        if (hb.damageMultiplier < 0 || hb.poiseMultiplier < 0) {
          push({
            ...base,
            severity: 'error',
            code: 'NEGATIVE_VALUE',
            message: `"${move.name}": 히트박스 "${hb.name}"의 배율이 음수입니다 (피해 ×${hb.damageMultiplier}, 강인도 ×${hb.poiseMultiplier}).`,
            targetId: hb.id,
            targetKind: 'hitbox',
          });
        }
      }

      // ---- negative values
      const negatives: string[] = [];
      if (move.baseDamage < 0) negatives.push(`기본 피해 ${move.baseDamage}`);
      if (move.poiseDamage < 0) negatives.push(`강인도 피해 ${move.poiseDamage}`);
      if (move.hitstopFrames < 0) negatives.push(`히트스톱 ${move.hitstopFrames}f`);
      if (negatives.length) {
        push({
          ...base,
          severity: 'error',
          code: 'NEGATIVE_VALUE',
          message: `"${move.name}": 음수 값은 허용되지 않습니다 (${negatives.join(', ')}).`,
          targetKind: 'move',
        });
      }

      // ---- stamina
      const maxStamina = project.player?.maxStamina ?? Infinity;
      if (move.staminaCost < 0) {
        push({
          ...base,
          severity: 'error',
          code: 'STAMINA_ANOMALY',
          message: `"${move.name}": 스태미나 소모(${move.staminaCost})가 음수입니다.`,
          targetKind: 'move',
        });
      } else if (move.staminaCost === 0 && isAttackMove(move)) {
        push({
          ...base,
          severity: 'warning',
          code: 'STAMINA_ANOMALY',
          message: `"${move.name}": 공격 동작의 스태미나 소모가 0입니다 (무한 연타 가능한 이상치).`,
          targetKind: 'move',
        });
      } else if (move.staminaCost > maxStamina) {
        push({
          ...base,
          severity: 'warning',
          code: 'STAMINA_ANOMALY',
          message: `"${move.name}": 스태미나 소모(${move.staminaCost})가 플레이어 최대 스태미나(${maxStamina})를 초과합니다.`,
          targetKind: 'move',
        });
      } else if (staminaMedian > 0 && isAttackMove(move) && move.staminaCost > staminaMedian * 3) {
        push({
          ...base,
          severity: 'info',
          code: 'STAMINA_ANOMALY',
          message: `"${move.name}": 스태미나 소모(${move.staminaCost})가 무기 "${weapon.name}" 공격 중앙값(${staminaMedian})의 3배를 넘습니다.`,
          targetKind: 'move',
        });
      }

      // ---- combo links
      const linkKeys = new Set<string>();
      for (const link of move.nextCombos) {
        const linkBase = { ...base, targetId: link.id, targetKind: 'link' as const };
        const owner = moveOwner.get(link.targetMoveId);
        if (!owner) {
          push({
            ...linkBase,
            severity: 'error',
            code: 'BROKEN_COMBO_LINK',
            message: `"${move.name}" → 존재하지 않는 동작(${link.targetMoveId})으로 가는 ${link.input} 링크입니다.`,
          });
        } else if (owner.id !== weapon.id) {
          const target = owner.moves.find((m) => m.id === link.targetMoveId);
          push({
            ...linkBase,
            severity: 'error',
            code: 'BROKEN_COMBO_LINK',
            message: `"${move.name}" → "${target?.name ?? link.targetMoveId}" 링크가 다른 무기("${owner.name}")의 동작을 가리킵니다.`,
          });
        }
        const key = `${link.targetMoveId}|${link.input}`;
        if (linkKeys.has(key)) {
          const target = owner?.moves.find((m) => m.id === link.targetMoveId);
          push({
            ...linkBase,
            severity: 'warning',
            code: 'DUPLICATE_LINK',
            message: `"${move.name}" → "${target?.name ?? link.targetMoveId}" (${link.input}) 링크가 중복됩니다.`,
          });
        }
        linkKeys.add(key);

        if (link.cancelFrame !== undefined) {
          if (!isInt(link.cancelFrame) || link.cancelFrame < 1 || (totalOk && link.cancelFrame > T)) {
            push({
              ...linkBase,
              severity: 'warning',
              code: 'LINK_CANCEL_OUT_OF_RANGE',
              message: `"${move.name}": ${link.input} 링크의 캔슬 프레임(${link.cancelFrame})이 범위 [1, ${T}]를 벗어났습니다.`,
            });
          }
        } else {
          const cancelType = link.input === 'dodge' ? 'dodge_cancel' : 'attack_cancel';
          if (getWindowsOfType(move, cancelType).length === 0) {
            push({
              ...linkBase,
              severity: 'info',
              code: 'LINK_NO_CANCEL_WINDOW',
              message: `"${move.name}": ${link.input} 링크에 쓸 ${WINDOW_TYPE_META[cancelType].label} 윈도우가 없어 동작 종료(${T}f) 후에야 전환됩니다.`,
            });
          }
        }
      }

      // ---- v3 hit-feel rules
      for (const f of validateMoveFeel(move, feelCtx)) push({ ...base, ...f });
    }

    // ---- routes
    for (const route of weapon.comboRoutes) {
      const rBase = { weaponId: weapon.id, targetId: route.id, targetKind: 'route' as const };
      if (route.moveIds.length === 0) {
        push({ ...rBase, severity: 'warning', code: 'ROUTE_BROKEN', message: `루트 "${route.name}"가 비어 있습니다.` });
        continue;
      }
      const stats = computeRouteStats(weapon, route.moveIds);
      if (stats.missingMoveIds.length) {
        push({
          ...rBase,
          severity: 'warning',
          code: 'ROUTE_BROKEN',
          message: `루트 "${route.name}"에 이 무기에 없는 동작 ID가 있습니다: ${stats.missingMoveIds.join(', ')}.`,
        });
      }
      const byId = new Map(weapon.moves.map((m) => [m.id, m]));
      for (let i = 0; i < route.moveIds.length - 1; i++) {
        const a = byId.get(route.moveIds[i]);
        const b = byId.get(route.moveIds[i + 1]);
        if (!a || !b) continue;
        if (!findLink(a, b.id)) {
          push({
            ...rBase,
            moveId: a.id,
            severity: 'warning',
            code: 'ROUTE_BROKEN',
            message: `루트 "${route.name}" ${i + 1}→${i + 2}단계: "${a.name}"에서 "${b.name}"(으)로 가는 콤보 링크가 없습니다.`,
          });
        }
      }
    }
  }

  // ---------------------------------------------------------------- v2: enemy attack patterns
  for (const enemy of project.enemies) {
    for (const pattern of enemy.patterns ?? []) {
      const p = enemyPatternProblem(pattern);
      if (p) {
        push({
          severity: 'error',
          code: 'ENEMY_PATTERN_INVALID',
          message: `적 "${enemy.name}" 패턴 "${pattern.name}": ${p}.`,
          weaponId: project.weapons[0]?.id ?? '',
          enemyId: enemy.id,
          targetId: pattern.id,
          targetKind: 'enemy',
        });
      }
      for (const f of rulePatternFeel(pattern)) push({ ...f, weaponId: project.weapons[0]?.id ?? '', enemyId: enemy.id });
    }
    for (const f of ruleHurtboxes(enemy.hurtboxes, `적 "${enemy.name}"`)) push({ ...f, weaponId: project.weapons[0]?.id ?? '', enemyId: enemy.id });
  }

  // ---------------------------------------------------------------- v3: player / project feel data
  const firstWeaponId = project.weapons[0]?.id ?? '';
  for (const f of ruleHurtboxes(project.playerHurtboxes, '플레이어')) push({ ...f, weaponId: firstWeaponId });
  if (project.player) for (const f of ruleGuard(project.player)) push({ ...f, weaponId: firstWeaponId });
  for (const f of ruleFeelOptions(project)) push({ ...f, weaponId: firstWeaponId });

  raw.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (weaponIndex.get(a.weaponId) ?? 999) - (weaponIndex.get(b.weaponId) ?? 999) ||
      (a.moveId ? (moveIndex.get(a.moveId) ?? 999) : -1) - (b.moveId ? (moveIndex.get(b.moveId) ?? 999) : -1) ||
      a.order - b.order,
  );
  return raw.map(({ order: _order, ...issue }, i) => ({
    ...issue,
    id: `${issue.code}:${issue.moveId ?? issue.enemyId ?? issue.weaponId}:${issue.targetId ?? '-'}:${i}`,
  }));
}

/**
 * Describes why an enemy attack pattern breaks its frame invariant
 * (0 <= telegraphStart <= activeStart <= activeEnd <= recoveryEnd <= totalFrames-1,
 * parryStart <= parryEnd inside [0, totalFrames-1]), or null when it is fine.
 */
export function enemyPatternProblem(p: EnemyAttackPattern): string | null {
  const T = p.totalFrames;
  if (!isInt(T) || T < 1) return `총 프레임(${T})은 1 이상의 정수여야 합니다`;
  const frames = [p.telegraphStart, p.activeStart, p.activeEnd, p.recoveryEnd, p.parryStart, p.parryEnd];
  if (!frames.every(isInt)) return '프레임은 정수여야 합니다';
  const last = T - 1;
  const chain: [string, number][] = [
    ['0', 0],
    ['예고 시작', p.telegraphStart],
    ['판정 시작', p.activeStart],
    ['판정 끝', p.activeEnd],
    ['후딜 끝', p.recoveryEnd],
    ['마지막 프레임', last],
  ];
  for (let i = 1; i < chain.length; i++) {
    const [aLabel, a] = chain[i - 1];
    const [bLabel, b] = chain[i];
    if (a > b) return `${aLabel}(${a}) ≤ ${bLabel}(${b}) 순서가 깨졌습니다 (0 ≤ 예고 ≤ 판정 시작 ≤ 판정 끝 ≤ 후딜 끝 ≤ ${last})`;
  }
  if (p.parryStart > p.parryEnd) return `패리 시작(${p.parryStart})이 패리 끝(${p.parryEnd})보다 큽니다`;
  if (p.parryStart < 0 || p.parryEnd > last) return `패리 구간 ${p.parryStart}–${p.parryEnd}이 [0, ${last}]를 벗어났습니다`;
  if (!Number.isFinite(p.damage) || p.damage < 0 || !Number.isFinite(p.poiseDamage) || p.poiseDamage < 0) {
    return `피해(${p.damage}) / 강인도 피해(${p.poiseDamage})는 0 이상이어야 합니다`;
  }
  const hp = p.phaseThresholdHpPct;
  if (hp !== undefined && (!Number.isFinite(hp) || hp < 0 || hp > 100)) return `페이즈 HP 임계값(${hp}%)은 0–100 사이여야 합니다`;
  return null;
}

/** Describes why a hitbox has an invalid size, or null when it is fine. */
export function hitboxSizeProblem(hb: HitboxVolume): string | null {
  const [a, b, c] = hb.scale;
  const bad = (v: number) => !Number.isFinite(v);
  if (hb.shape === 'sphere') {
    if (bad(a) || a <= 0) return `반지름(${a})이 0 이하입니다`;
  } else if (hb.shape === 'capsule') {
    if (bad(a) || a <= 0) return `반지름(${a})이 0 이하입니다`;
    if (bad(b) || b < 0) return `길이(${b})가 음수입니다`;
  } else if (bad(a) || bad(b) || bad(c) || a <= 0 || b <= 0 || c <= 0) {
    return `크기(${a} × ${b} × ${c})에 0 이하인 축이 있습니다`;
  }
  return null;
}

export function countBySeverity(issues: ValidationIssue[]): Record<IssueSeverity, number> {
  const out: Record<IssueSeverity, number> = { error: 0, warning: 0, info: 0 };
  for (const i of issues) out[i.severity]++;
  return out;
}

// ======================================================================================== v3 rules
//
// Each rule is a small exported pure function with stable codes so the Lab's feel checklist can
// reuse it. Move rules take the move (and a context); `validateProject` turns the findings into
// issues (adding weaponId / moveId).

export interface RuleFinding {
  severity: IssueSeverity;
  code: V3IssueCode;
  message: string;
  targetKind?: IssueTargetKind;
  targetId?: string;
}

export interface MoveRuleContext {
  /** Median baseDamage / poiseDamage of the weapon's attack moves (0 = unknown, fewer than 3 attacks). */
  damageMedian: number;
  poiseMedian: number;
  /** Human reaction time for the hit-confirm rule (frames). */
  humanReactionFrames: number;
}

export interface ValidateOptions {
  /** Human reaction time used by HIT_CONFIRM_TIGHT (Lab setting). Default 13 (DEFAULT_HUMAN_REACTION_FRAMES). */
  humanReactionFrames?: number;
}

type LimitKey = keyof typeof FEEL_LIMITS;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nm = (m: MoveData) => `"${m.name}"`;
const cueLabel = (c: FeedbackCue) => FEEDBACK_CUE_META[c.type]?.label ?? c.type;
const round2 = (v: number) => Math.round(v * 100) / 100;

/** "label value ∉ min–max" for each value outside its FEEL_LIMITS range (or not a number / not an integer). */
export function feelLimitProblems(items: [label: string, value: number | undefined, limit: LimitKey, integer?: boolean][]): string[] {
  const out: string[] = [];
  for (const [label, v, key, integer] of items) {
    if (v === undefined) continue;
    const lim = FEEL_LIMITS[key];
    if (!fin(v)) out.push(`${label} ${v}: 숫자가 아님`);
    else if (v < lim.min || v > lim.max) out.push(`${label} ${v} ∉ ${lim.min}–${lim.max}`);
    else if (integer && !Number.isInteger(v)) out.push(`${label} ${v}: 정수가 아님`);
  }
  return out;
}

const nonNegative = (label: string, v: number | undefined): string[] => (v === undefined || (fin(v) && v >= 0) ? [] : [`${label} ${v} < 0`]);

const LEGACY_CUE_TYPES: readonly FeedbackCue['type'][] = ['camera_shake', 'sfx_swing', 'sfx_impact', 'vfx_spark'];

/** True when the move already uses a v3 feel field (gate for the rules that lint legacy numbers). */
export function moveUsesFeelV3(move: MoveData): boolean {
  if (move.hitstop || move.hitReaction || move.charge || move.targeting || move.clipBinding) return true;
  if (move.inputBufferFrames !== undefined || (move.animSpeed?.length ?? 0) > 0 || (move.hurtboxWindows?.length ?? 0) > 0) return true;
  if (move.windows.some((w) => w.condition !== undefined || w.type === 'move_cancel' || w.type === 'jump_cancel')) return true;
  if (move.nextCombos.some((l) => l.condition !== undefined || l.blendFrames !== undefined || l.direction !== undefined)) return true;
  return (move.feedbackCues ?? []).some(
    (c) =>
      c.trigger !== undefined ||
      c.delayFrames !== undefined ||
      c.hitboxId !== undefined ||
      c.timeScale !== undefined ||
      c.fovDeg !== undefined ||
      c.color !== undefined ||
      !LEGACY_CUE_TYPES.includes(c.type),
  );
}

/** FEEL_VALUE_OUT_OF_RANGE: every v3 number of the move against FEEL_LIMITS (one finding per object). */
export function ruleFeelValues(move: MoveData): RuleFinding[] {
  const out: RuleFinding[] = [];
  const add = (what: string, probs: string[], targetKind: IssueTargetKind = 'move', targetId?: string) => {
    if (!probs.length) return;
    out.push({
      severity: probs.some((p) => p.includes('숫자가 아님')) ? 'error' : 'warning',
      code: 'FEEL_VALUE_OUT_OF_RANGE',
      message: `${nm(move)}: ${what} 값이 허용 범위를 벗어났습니다 (${probs.join(', ')}). 런타임은 범위로 잘라 씁니다.`,
      targetKind,
      targetId,
    });
  };
  const hs = move.hitstop;
  if (hs)
    add(
      '히트스톱',
      feelLimitProblems([
        ['공격자', hs.attackerFrames, 'hitstopFrames', true],
        ['피격자', hs.victimFrames, 'hitstopFrames', true],
        ['슬로 배율', hs.slowScale, 'slowScale'],
        ['피격 흔들림', hs.shakeAmplitude, 'shakeAmplitude'],
        ['공격자 흔들림', hs.attackerShakeAmplitude, 'shakeAmplitude'],
      ]),
    );
  const r = move.hitReaction;
  if (r)
    add('피격 리액션', [
      ...feelLimitProblems([
        ['hitstun', r.hitstunFrames, 'hitstunFrames', true],
        ['blockstun', r.blockstunFrames, 'hitstunFrames', true],
        ['넉백 거리', r.knockbackMeters, 'knockbackMeters'],
        ['넉백 프레임', r.knockbackFrames, 'knockbackFrames', true],
        ['띄우기 높이', r.launchHeightMeters, 'launchHeightMeters'],
      ]),
      ...nonNegative('가드 스태미나 피해', r.guardStaminaDamage),
    ]);
  const c = move.charge;
  if (c)
    add('차지', [
      ...feelLimitProblems([
        ['최대 홀드', c.maxHoldFrames, 'chargeHoldFrames', true],
        ['피해 배율', c.damageScaleMax, 'chargeScale'],
        ['강인도 배율', c.poiseScaleMax, 'chargeScale'],
      ]),
      ...nonNegative('초당 스태미나', c.staminaPerSec),
    ]);
  if (move.inputBufferFrames !== undefined) add('입력 버퍼', feelLimitProblems([['버퍼', move.inputBufferFrames, 'inputBufferFrames', true]]));
  const t = move.targeting;
  if (t)
    add(
      '추적/워프',
      feelLimitProblems([
        ['회전 속도', t.turnRateDegPerSec, 'turnRateDegPerSec'],
        ['워프 최대 거리', t.warp?.maxMeters, 'warpMeters'],
        ['워프 정지 거리', t.warp?.stopDistance, 'warpMeters'],
      ]),
    );
  for (const s of move.animSpeed ?? []) add(`애니 속도 구간(${s.startFrame}–${s.endFrame})`, feelLimitProblems([['속도', s.rate, 'animRate']]), 'animSpeed', s.id);
  for (const w of move.hurtboxWindows ?? [])
    add(
      `허트박스 구간(${w.startFrame}–${w.endFrame})`,
      feelLimitProblems([
        ['높이 배율', w.heightScale, 'hurtboxScale'],
        ['반경 배율', w.radiusScale, 'hurtboxScale'],
      ]),
      'hurtboxWindow',
      w.id,
    );
  for (const l of move.nextCombos) add(`${l.input} 링크`, feelLimitProblems([['블렌드', l.blendFrames, 'blendFrames', true]]), 'link', l.id);
  for (const q of move.feedbackCues ?? [])
    add(
      `${cueLabel(q)} 큐(프레임 ${q.frame})`,
      feelLimitProblems([
        ['지연', q.delayFrames, 'cueDelayFrames', true],
        ['시간 배율', q.timeScale, 'slowMoTimeScale'],
        ['FOV', q.fovDeg, 'fovDeg'],
      ]),
      'cue',
      q.id,
    );
  return out;
}

/** FEEL_RANGE_OUT_OF_MOVE: v3 frame ranges / points outside [0, totalFrames−1] or inverted. */
export function ruleFeelRanges(move: MoveData): RuleFinding[] {
  const out: RuleFinding[] = [];
  const T = move.totalFrames;
  if (!isInt(T) || T < 1) return out;
  const last = T - 1;
  const bad = (s: number, e: number): string | null => {
    if (!isInt(s) || !isInt(e)) return '프레임은 정수여야 합니다';
    if (s > e) return `시작(${s})이 끝(${e})보다 큽니다`;
    if (s < 0 || e > last) return `유효 범위 [0, ${last}]를 벗어났습니다`;
    return null;
  };
  const add = (what: string, p: string | null, targetKind: IssueTargetKind, targetId?: string) => {
    if (p) out.push({ severity: 'error', code: 'FEEL_RANGE_OUT_OF_MOVE', message: `${nm(move)}: ${what}: ${p}.`, targetKind, targetId });
  };
  for (const s of move.animSpeed ?? []) add(`애니 속도 구간(${s.startFrame}–${s.endFrame})`, bad(s.startFrame, s.endFrame), 'animSpeed', s.id);
  for (const w of move.hurtboxWindows ?? []) add(`허트박스 구간(${w.startFrame}–${w.endFrame})`, bad(w.startFrame, w.endFrame), 'hurtboxWindow', w.id);
  if (move.charge) add(`차지 홀드 프레임 ${move.charge.holdFrame}`, bad(move.charge.holdFrame, move.charge.holdFrame), 'move');
  const tg = move.targeting;
  if (tg) {
    add(`추적 종료 프레임 ${tg.trackUntilFrame}`, bad(tg.trackUntilFrame, tg.trackUntilFrame), 'move');
    if (tg.warp) add(`워프 구간(${tg.warp.startFrame}–${tg.warp.endFrame})`, bad(tg.warp.startFrame, tg.warp.endFrame), 'move');
  }
  return out;
}

/** ANIM_SPEED_OVERLAP: anim-speed segments must not overlap (the earlier start wins at runtime). Sorted sweep, O(n log n). */
export function ruleAnimSpeedOverlap(move: MoveData): RuleFinding[] {
  const segs = [...(move.animSpeed ?? [])].sort((a, b) => a.startFrame - b.startFrame);
  const out: RuleFinding[] = [];
  let reach = segs[0];
  for (let i = 1; i < segs.length; i++) {
    const b = segs[i];
    if (b.startFrame <= reach.endFrame)
      out.push({
        severity: 'error',
        code: 'ANIM_SPEED_OVERLAP',
        message: `${nm(move)}: 애니 속도 구간 ${reach.startFrame}–${reach.endFrame}(×${reach.rate})와 ${b.startFrame}–${b.endFrame}(×${b.rate})가 겹칩니다. 겹친 프레임은 앞 구간 속도만 적용됩니다.`,
        targetKind: 'animSpeed',
        targetId: b.id,
      });
    if (b.endFrame > reach.endFrame) reach = b;
  }
  return out;
}

/** CUE_HITBOX_MISSING: a cue filter (`cue.hitboxId`) pointing at a hitbox the move no longer has. */
export function ruleCueHitbox(move: MoveData): RuleFinding[] {
  const ids = new Set(move.hitboxes.map((h) => h.id));
  return (move.feedbackCues ?? [])
    .filter((c) => c.hitboxId !== undefined && c.hitboxId !== '' && !ids.has(c.hitboxId))
    .map((c) => ({
      severity: 'error' as const,
      code: 'CUE_HITBOX_MISSING' as const,
      message: `${nm(move)}: ${cueLabel(c)} 큐(프레임 ${c.frame})가 없는 히트박스(${c.hitboxId})에만 반응하도록 설정되어 절대 발동하지 않습니다.`,
      targetKind: 'cue' as const,
      targetId: c.id,
    }));
}

const COND_KO: Record<string, string> = { on_hit: '적중 시', on_block: '가드 시', on_whiff: '헛칠 때', always: '항상' };

/**
 * CONDITION_NEVER_SATISFIED / CANCEL_BEFORE_CONTACT: cancel windows, links and cues whose v3
 * condition can never hold (on-hit / on-block on a move that cannot hit, a window that closes
 * before the first contact, a link whose own condition contradicts its window), or a conditioned
 * window that opens before the first contact (that part is unusable: the hit registers on the
 * contact frame, cancels follow from the next one). On-whiff conditions are always satisfiable.
 */
export function ruleConditions(move: MoveData): RuleFinding[] {
  const out: RuleFinding[] = [];
  const contacts = predictContacts(move);
  const canHit = contacts.length > 0;
  const F = canHit ? contacts[0].frame : -1;
  for (const w of move.windows) {
    if (!isCancelWindowType(w.type) || (w.condition !== 'on_hit' && w.condition !== 'on_block')) continue;
    const label = `${winLabel(w)} 윈도우(${w.startFrame}–${w.endFrame}, ${COND_KO[w.condition]})`;
    const base = { targetKind: 'window' as const, targetId: w.id };
    if (!canHit)
      out.push({ ...base, severity: 'error', code: 'CONDITION_NEVER_SATISFIED', message: `${nm(move)}: ${label}: 히트박스/Active가 없는 동작이라 조건이 절대 충족되지 않습니다.` });
    else if (w.endFrame <= F)
      out.push({ ...base, severity: 'error', code: 'CONDITION_NEVER_SATISFIED', message: `${nm(move)}: ${label}: 첫 접촉(프레임 ${F})보다 먼저 닫혀 조건이 충족될 수 없습니다.` });
    else if (w.startFrame <= F)
      out.push({
        ...base,
        severity: 'warning',
        code: 'CANCEL_BEFORE_CONTACT',
        message: `${nm(move)}: ${label}가 첫 접촉(프레임 ${F})보다 먼저 열립니다. 실제로는 프레임 ${F + 1}부터만 캔슬됩니다.`,
      });
  }
  for (const link of move.nextCombos) {
    const type = linkWindowType(link);
    const conditioned = (link.condition && link.condition !== 'always') || move.windows.some((w) => w.type === type && w.condition && w.condition !== 'always');
    if (!conditioned) continue;
    const states = (['none', 'hit', 'blocked'] as HitState[]).filter((s) => !isLinkBlocked(getLinkWindow(move, link, s)));
    const label = `${link.input} 링크(${COND_KO[link.condition ?? 'always']})`;
    const base = { targetKind: 'link' as const, targetId: link.id, severity: 'error' as const, code: 'CONDITION_NEVER_SATISFIED' as const };
    if (states.length === 0) out.push({ ...base, message: `${nm(move)}: ${label}: 링크 조건과 캔슬 윈도우 조건이 서로 모순되어 어떤 상황에서도 이어지지 않습니다.` });
    else if (!states.includes('none')) {
      if (!canHit) out.push({ ...base, message: `${nm(move)}: ${label}: 적중/가드가 필요하지만 판정이 없는 동작입니다.` });
      else {
        const usable = states.some((s) => {
          const lw = getLinkWindow(move, link, s);
          return !isLinkBlocked(lw) && (lw.atMoveEnd || lw.endFrame > F);
        });
        if (!usable) out.push({ ...base, message: `${nm(move)}: ${label}: 전환 구간이 첫 접촉(프레임 ${F}) 전에 끝나 조건을 만족할 수 없습니다.` });
      }
    }
  }
  if (!canHit)
    for (const c of move.feedbackCues ?? []) {
      const trig = getCueTrigger(c);
      if (trig === 'on_hit' || trig === 'on_block')
        out.push({
          severity: 'warning',
          code: 'CONDITION_NEVER_SATISFIED',
          message: `${nm(move)}: ${cueLabel(c)} 큐(${trig})는 판정이 없는 동작이라 발동하지 않습니다.`,
          targetKind: 'cue',
          targetId: c.id,
        });
    }
  return out;
}

/** CHARGE_HOLD_NOT_IN_STARTUP: the charge pause should be in the startup (before the first active frame / contact). */
export function ruleChargeHold(move: MoveData): RuleFinding[] {
  const c = move.charge;
  if (!c || !isInt(c.holdFrame)) return [];
  const firstActive = firstWindowStart(move, 'active');
  const limit = Math.min(firstActive ?? Infinity, predictContacts(move)[0]?.frame ?? Infinity);
  if (!Number.isFinite(limit) || c.holdFrame < limit) return [];
  return [
    {
      severity: 'warning',
      code: 'CHARGE_HOLD_NOT_IN_STARTUP',
      message: `${nm(move)}: 차지 홀드 프레임 ${c.holdFrame}이 선딜 밖입니다 (첫 판정 프레임 ${limit}). 판정 중·후에 멈추면 차지가 공격 뒤에 걸립니다.`,
      targetKind: 'move',
    },
  ];
}

/** TARGETING_ORDER: a warp that keeps moving into the hit, or a stop distance that makes the warp a no-op. */
export function ruleTargeting(move: MoveData): RuleFinding[] {
  const w = move.targeting?.warp;
  if (!w) return [];
  const out: RuleFinding[] = [];
  if (fin(w.stopDistance) && fin(w.maxMeters) && w.stopDistance >= w.maxMeters)
    out.push({
      severity: 'warning',
      code: 'TARGETING_ORDER',
      message: `${nm(move)}: 워프 정지 거리(${w.stopDistance}m)가 최대 거리(${w.maxMeters}m) 이상이라 워프 배율이 항상 0입니다 (전진 루트 모션이 사라짐).`,
      targetKind: 'move',
    });
  const F = predictContacts(move)[0]?.frame;
  if (F !== undefined && isInt(w.startFrame) && isInt(w.endFrame) && w.startFrame <= w.endFrame && w.endFrame > F)
    out.push({
      severity: 'warning',
      code: 'TARGETING_ORDER',
      message: `${nm(move)}: 워프 구간(${w.startFrame}–${w.endFrame})이 첫 접촉(프레임 ${F}) 뒤까지 이어집니다. 판정 중에 거리 보정이 일어납니다.`,
      targetKind: 'move',
    });
  return out;
}

/** MINUS_ON_HIT (info): authored hitstun shorter than the attacker's remaining frames and no cancel after the hit. */
export function ruleMinusOnHit(move: MoveData): RuleFinding[] {
  if (!move.hitReaction) return [];
  const a = computeFrameAdvantage(move).onHit;
  if (!a || a.advantage === null || a.advantage >= 0 || a.cancelFrame !== null) return [];
  return [
    {
      severity: 'info',
      code: 'MINUS_ON_HIT',
      message: `${nm(move)}: 적중해도 ${a.advantage}f 불리합니다 (피격자 ${a.victimActionableTick}f 후 행동, 공격자 ${a.attackerEndTick}f 후 종료, 적중 후 캔슬 없음).`,
      targetKind: 'move',
    },
  ];
}

/** HIT_CONFIRM_TIGHT: an on-hit-only follow-up whose window is shorter than the human reaction time. */
export function ruleHitConfirm(move: MoveData, ctx: Pick<MoveRuleContext, 'humanReactionFrames'>): RuleFinding[] {
  const usesOnHit = move.windows.some((w) => isCancelWindowType(w.type) && w.condition === 'on_hit') || move.nextCombos.some((l) => l.condition === 'on_hit');
  if (!usesOnHit) return [];
  const hc = computeHitConfirm(move, { humanReactionFrames: ctx.humanReactionFrames });
  if (hc.hitOnlyWindowTicks === null || hc.hitOnlyWindowTicks >= hc.humanReactionFrames) return [];
  return [
    {
      severity: 'warning',
      code: 'HIT_CONFIRM_TIGHT',
      message: `${nm(move)}: 적중을 보고 입력할 시간이 ${hc.hitOnlyWindowTicks}f로 사람 반응 속도(${hc.humanReactionFrames}f)보다 짧습니다. 적중 시 캔슬 창이나 히트스톱을 늘리세요.`,
      targetKind: 'move',
    },
  ];
}

/** ACTIVE_TOO_SHORT_30FPS: an active window / hitbox a 30 fps game with discrete checks can skip entirely. */
export function ruleActive30fps(move: MoveData): RuleFinding[] {
  if (!isAttackMove(move)) return [];
  const r = analyzeTickRate(move, { fps: 30, sweep: false });
  const missed = [...r.activeWindows, ...r.hitboxes].filter((x) => x.canBeMissed);
  if (!missed.length) return [];
  const first = missed[0];
  return [
    {
      severity: 'warning',
      code: 'ACTIVE_TOO_SHORT_30FPS',
      message: `${nm(move)}: ${missed.map((m) => `${m.label} ${m.startFrame}–${m.endFrame}(${m.length}f)`).join(', ')}이(가) 30fps 이산 판정에서 통째로 누락될 수 있습니다. 2f 이상으로 늘리거나 스윕 판정을 쓰세요.`,
      targetKind: first.kind === 'hitbox' ? 'hitbox' : 'window',
      targetId: first.id,
    },
  ];
}

const IMPACT_CUES: readonly FeedbackCue['type'][] = ['sfx_impact', 'vfx_spark', 'hit_flash'];

/** IMPACT_CUE_ON_WHIFF: an impact SFX / spark / hit flash on a frame trigger fires on a whiff too (legacy cues only when the move opted into v3). */
export function ruleImpactCue(move: MoveData, optIn: boolean): RuleFinding[] {
  if (!predictContacts(move).length) return [];
  return (move.feedbackCues ?? [])
    .filter((c) => IMPACT_CUES.includes(c.type) && getCueTrigger(c) === 'frame' && (optIn || c.trigger === 'frame'))
    .map((c) => ({
      severity: 'warning' as const,
      code: 'IMPACT_CUE_ON_WHIFF' as const,
      message: `${nm(move)}: ${cueLabel(c)} 큐가 프레임 ${c.frame} 트리거라 헛스윙에도 발동합니다. 트리거를 on_hit으로 바꾸세요.`,
      targetKind: 'cue' as const,
      targetId: c.id,
    }));
}

const HEAVY_REACTIONS = new Set(['stagger', 'launch', 'knockdown']);

/** HEAVY_NO_HITSTOP: a heavy move (≥ 1.5× the weapon's median damage / poise, or a heavy reaction) with zero hitstop. */
export function ruleHeavyNoHitstop(move: MoveData, ctx: Pick<MoveRuleContext, 'damageMedian' | 'poiseMedian'>): RuleFinding[] {
  if (!isAttackMove(move)) return [];
  const hs = resolveHitstop(move);
  if (hs.attackerFrames > 0 || hs.victimFrames > 0) return [];
  const why: string[] = [];
  if (ctx.damageMedian > 0 && move.baseDamage >= ctx.damageMedian * 1.5) why.push(`피해 ${move.baseDamage} ≥ 무기 중앙값 ${ctx.damageMedian}×1.5`);
  if (ctx.poiseMedian > 0 && move.poiseDamage >= ctx.poiseMedian * 1.5) why.push(`강인도 ${move.poiseDamage} ≥ 중앙값 ${ctx.poiseMedian}×1.5`);
  if (move.hitReaction && HEAVY_REACTIONS.has(move.hitReaction.type)) why.push(`리액션 ${move.hitReaction.type}`);
  if (!why.length) return [];
  return [
    {
      severity: 'warning',
      code: 'HEAVY_NO_HITSTOP',
      message: `${nm(move)}: 강공격(${why.join(', ')})인데 히트스톱이 0입니다. 타격감이 가볍게 느껴집니다.`,
      targetKind: 'move',
    },
  ];
}

/** HURTBOX_SCALE_CLAMPED: overlapping hurtbox windows whose product leaves 0.2..1.5 (clamped at runtime). */
export function ruleHurtboxWindowScale(move: MoveData): RuleFinding[] {
  const ws = move.hurtboxWindows ?? [];
  if (ws.length < 2) return [];
  const L = FEEL_LIMITS.hurtboxScale;
  for (const w of ws) {
    const f = w.startFrame;
    const covering = ws.filter((x) => x.startFrame <= f && f <= x.endFrame);
    if (covering.length < 2) continue;
    const h = covering.reduce((p, x) => p * (fin(x.heightScale) ? x.heightScale : 1), 1);
    const r = covering.reduce((p, x) => p * (fin(x.radiusScale) ? x.radiusScale : 1), 1);
    if (h < L.min || h > L.max || r < L.min || r > L.max)
      return [
        {
          severity: 'warning',
          code: 'HURTBOX_SCALE_CLAMPED',
          message: `${nm(move)}: 프레임 ${f}에서 허트박스 구간 ${covering.length}개가 겹쳐 높이 ×${round2(h)} / 반경 ×${round2(r)}가 됩니다. 런타임은 ${L.min}–${L.max}로 잘라 씁니다.`,
          targetKind: 'hurtboxWindow',
          targetId: w.id,
        },
      ];
  }
  return [];
}

/** All v3 move rules (the Lab's feel checklist can call this directly). */
export function validateMoveFeel(move: MoveData, ctx: MoveRuleContext): RuleFinding[] {
  const optIn = moveUsesFeelV3(move);
  const values = [...ruleFeelValues(move), ...ruleFeelRanges(move), ...ruleAnimSpeedOverlap(move), ...ruleCueHitbox(move)];
  // Timing rules need a valid length (INVALID_TOTAL_FRAMES is reported by the v1 rules).
  if (!isInt(move.totalFrames) || move.totalFrames < 1) return values;
  const out = [
    ...values,
    ...ruleConditions(move),
    ...ruleChargeHold(move),
    ...ruleTargeting(move),
    ...ruleMinusOnHit(move),
    ...ruleHitConfirm(move, ctx),
    ...ruleHurtboxWindowScale(move),
    ...ruleImpactCue(move, optIn),
  ];
  if (optIn) out.push(...ruleActive30fps(move), ...ruleHeavyNoHitstop(move, ctx));
  return out;
}

/** GUARD_OUT_OF_RANGE: player guard settings. */
export function ruleGuard(player: PlayerStats): RuleFinding[] {
  const g = player.guard;
  if (!g) return [];
  const probs = [
    ...feelLimitProblems([
      ['안정성', g.stabilityPct, 'guardPct'],
      ['칩 피해', g.chipDamagePct, 'guardPct'],
    ]),
    ...(isInt(g.startupFrames) && g.startupFrames >= 0 && g.startupFrames <= 60 ? [] : [`가드 발생 ${g.startupFrames}f ∉ 0–60 (정수)`]),
  ];
  return probs.length
    ? [{ severity: 'error', code: 'GUARD_OUT_OF_RANGE', message: `플레이어 가드 설정이 범위를 벗어났습니다 (${probs.join(', ')}).`, targetKind: 'player' }]
    : [];
}

/** FEEL_VALUE_OUT_OF_RANGE for project.feelOptions (0..2 each). */
export function ruleFeelOptions(project: Pick<CombatProject, 'feelOptions'>): RuleFinding[] {
  const f = project.feelOptions;
  if (!f) return [];
  const probs = feelLimitProblems([
    ['shake', f.shakeScale, 'feelScale'],
    ['flash', f.flashScale, 'feelScale'],
    ['hitstop', f.hitstopScale, 'feelScale'],
    ['rumble', f.rumbleScale, 'feelScale'],
    ['slow-mo', f.slowMoScale, 'feelScale'],
  ]);
  return probs.length
    ? [{ severity: 'warning', code: 'FEEL_VALUE_OUT_OF_RANGE', message: `프로젝트 피드백 배율(Feel options)이 범위를 벗어났습니다 (${probs.join(', ')}).`, targetKind: 'feel' }]
    : [];
}

/** HURTBOX_INVALID: hurtbox size / damage multiplier problems (`owner` = "적 X" / "플레이어"). */
export function ruleHurtboxes(volumes: readonly HurtboxVolume[] | undefined, owner: string): RuleFinding[] {
  const out: RuleFinding[] = [];
  for (const v of volumes ?? []) {
    const size = hitboxSizeProblem({ shape: v.shape, scale: v.scale } as HitboxVolume);
    const mult = !fin(v.damageMultiplier) || v.damageMultiplier < 0 ? `피해 배율 ${v.damageMultiplier} < 0` : null;
    const p = [size, mult].filter(Boolean).join(', ');
    if (p) out.push({ severity: 'error', code: 'HURTBOX_INVALID', message: `${owner} 허트박스 "${v.name}"(${v.shape}): ${p}.`, targetKind: 'hurtbox', targetId: v.id });
  }
  return out;
}

/** v3 enemy pattern fields: values (FEEL_VALUE_OUT_OF_RANGE), tracking range and PATTERN_TRACKS_DURING_HIT. */
export function rulePatternFeel(p: EnemyAttackPattern): RuleFinding[] {
  const out: RuleFinding[] = [];
  const probs = [
    ...feelLimitProblems([
      ['회전 속도', p.turnRateDegPerSec, 'turnRateDegPerSec'],
      ['히트스톱', p.hitstopFrames, 'hitstopFrames', true],
      ['플레이어 hitstun', p.playerHitstunFrames, 'hitstunFrames', true],
      ['플레이어 blockstun', p.playerBlockstunFrames, 'hitstunFrames', true],
      ['넉백', p.knockbackMeters, 'knockbackMeters'],
    ]),
    ...nonNegative('가드 스태미나 피해', p.guardStaminaDamage),
  ];
  if (probs.length)
    out.push({ severity: 'warning', code: 'FEEL_VALUE_OUT_OF_RANGE', message: `패턴 "${p.name}": 값이 허용 범위를 벗어났습니다 (${probs.join(', ')}).`, targetKind: 'enemy', targetId: p.id });
  const t = p.trackUntilFrame;
  if (t !== undefined) {
    const last = p.totalFrames - 1;
    if (!isInt(t) || t < 0 || t > last)
      out.push({ severity: 'error', code: 'FEEL_RANGE_OUT_OF_MOVE', message: `패턴 "${p.name}": 추적 종료 프레임 ${t}이(가) [0, ${last}]를 벗어났습니다.`, targetKind: 'enemy', targetId: p.id });
    else if (t >= p.activeStart)
      out.push({
        severity: 'warning',
        code: 'PATTERN_TRACKS_DURING_HIT',
        message: `패턴 "${p.name}": 추적이 판정 시작(프레임 ${p.activeStart}) 이후 ${t}까지 계속됩니다. 공격 중에 따라 돌아 회피가 불공정해집니다.`,
        targetKind: 'enemy',
        targetId: p.id,
      });
  }
  return out;
}
