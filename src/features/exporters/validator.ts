/**
 * Static project validator. Pure: `validateProject(project)` returns a sorted list of
 * issues (errors first). Messages are Korean and name the move and frame numbers.
 */
import type { CombatProject, EnemyAttackPattern, FrameWindow, HitboxVolume, MoveData, WeaponArchetype } from '../../types/combat';
import { FEEDBACK_CUE_META, WINDOW_TYPE_META } from '../../lib/constants';
import { computeRouteStats, findLink, getWindowsOfType } from '../../lib/combatMath';
import { buildMoveNaming } from './exportCommon';
import { montagePathProblem, resolveMontagePath } from './exportUE5Pipeline';

export type IssueSeverity = 'error' | 'warning' | 'info';
export type IssueTargetKind = 'window' | 'hitbox' | 'link' | 'route' | 'move' | 'weapon' | 'rootMotion' | 'cue' | 'enemy';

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

/** Every code the validator can emit (v1 + v2). */
export type IssueCode = V1IssueCode | V2IssueCode;

/** Kept for backward compatibility: identical to `IssueCode` since Phase 3-2. */
export type ValidationIssueCode = IssueCode;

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

export function issueCodeLabel(code: IssueCode): string {
  return (ISSUE_CODE_LABELS as Record<string, string>)[code] ?? code;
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

export function validateProject(project: CombatProject): ValidationIssue[] {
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
  }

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
    }
  }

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
