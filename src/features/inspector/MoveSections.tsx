import { useEffect, useState, type MouseEvent } from 'react';
import { Gauge, Info, Minus, Plus } from 'lucide-react';
import { NumberField } from '../../components/ui/NumberField';
import { MOTION_TYPES, MOTION_TYPE_LABELS, WINDOW_TYPE_META } from '../../lib/constants';
import { findMove } from '../../lib/combatMath';
import { getPhaseSpan, resizePhase, type PhaseName } from '../../lib/phaseEdit';
import { useCombatStore } from '../../store/useCombatStore';
import type { MotionType, MoveData, Vec3, WeaponArchetype } from '../../types/combat';
import { deriveGameplayTag } from './inspectorLogic';
import { sameMove } from './gesture';
import { TotalFramesField } from './TotalFramesField';
import { Section } from './ui';

const st = () => useCombatStore.getState();

/** Name, motion type, description, gameplay tag. */
export function MoveInfoSection({ move, weapon }: { move: MoveData; weapon?: WeaponArchetype }) {
  const derivedTag = deriveGameplayTag(weapon?.name ?? 'Weapon', move.name);
  return (
    <Section title="Move" icon={<Info className="h-3 w-3" />}>
      <div className="flex flex-col gap-1">
        <label className="label" htmlFor="insp-move-name">
          Name
        </label>
        <input
          id="insp-move-name"
          className="input"
          value={move.name}
          data-testid="input-move-name"
          onChange={(e) => st().updateMove(move.id, { name: e.target.value }, { coalesceKey: `move-name-${move.id}` })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="label" htmlFor="insp-motion-type">
          Motion type
        </label>
        <select
          id="insp-motion-type"
          className="input"
          value={move.motionType}
          data-testid="select-motion-type"
          onChange={(e) => st().updateMove(move.id, { motionType: e.target.value as MotionType })}
        >
          {MOTION_TYPES.map((m) => (
            <option key={m} value={m}>
              {MOTION_TYPE_LABELS[m]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label className="label" htmlFor="insp-move-desc">
          Description
        </label>
        <textarea
          id="insp-move-desc"
          className="input h-auto min-h-[52px] resize-y py-1.5 leading-snug"
          rows={2}
          placeholder="디자이너 메모 (의도, 레퍼런스, 밸런스 노트…)"
          value={move.description ?? ''}
          onChange={(e) =>
            st().mutateMove(
              move.id,
              'Edit description',
              (m) => {
                if (e.target.value) m.description = e.target.value;
                else delete m.description;
              },
              { coalesceKey: `move-desc-${move.id}` },
            )
          }
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="label flex items-center justify-between" htmlFor="insp-move-tag">
          <span>Gameplay tag</span>
          {!move.gameplayTag && <span className="text-[10px] text-forge-400">auto</span>}
        </label>
        <input
          id="insp-move-tag"
          className="input font-mono text-[11px]"
          placeholder={derivedTag}
          value={move.gameplayTag ?? ''}
          title="비워두면 Combat.Move.<Weapon>.<Move> 형식으로 자동 생성됩니다."
          onChange={(e) =>
            st().mutateMove(
              move.id,
              'Edit gameplay tag',
              (m) => {
                const v = e.target.value.trim() ? e.target.value : '';
                if (v) m.gameplayTag = v;
                else delete m.gameplayTag;
              },
              { coalesceKey: `move-tag-${move.id}` },
            )
          }
        />
      </div>
      <MontagePathInput move={move} />
    </Section>
  );
}

/**
 * UE5 AnimMontage object path. Typing is one undo step (coalesceKey); the text is kept locally
 * while focused so the store's trimming never fights the caret. Empty = exporter derives a path.
 */
function MontagePathInput({ move }: { move: MoveData }) {
  const stored = move.ueMontagePath ?? '';
  const [text, setText] = useState(stored);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(stored);
  }, [stored, focused]);
  const invalid = text.trim() !== '' && !text.trim().startsWith('/');
  return (
    <div className="flex flex-col gap-1">
      <label className="label flex items-center justify-between" htmlFor="insp-move-montage">
        <span>UE5 Montage asset path</span>
        {!move.ueMontagePath && <span className="text-[10px] text-forge-400">auto</span>}
      </label>
      <input
        id="insp-move-montage"
        className={`input font-mono text-[11px] ${invalid ? 'border-amber-500/70' : ''}`}
        placeholder="비우면 Export 시 자동 생성"
        value={text}
        spellCheck={false}
        data-testid="input-montage-path"
        aria-invalid={invalid || undefined}
        title="UE5 AnimMontage 오브젝트 경로 (예: /Game/Combat/Montages/AM_GS_Light1). 비워두면 Export가 무기/모션 이름으로 기본 경로를 만듭니다."
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setText(move.ueMontagePath ?? '');
        }}
        onChange={(e) => {
          setText(e.target.value);
          const v = e.target.value.trim();
          if (v !== (move.ueMontagePath ?? '')) {
            st().setMoveMontagePath(move.id, v || null, { coalesceKey: `montage-path-${move.id}` });
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      {invalid && <span className="text-[10px] text-amber-300">UE 오브젝트 경로는 /Game/… 처럼 '/'로 시작해야 합니다.</span>}
    </div>
  );
}

/** Frame length, damage, poise, stamina, hitstop and knockback. */
export function CoreStatsSection({ move }: { move: MoveData }) {
  const setKnockback = (axis: 0 | 1 | 2, v: number) => {
    const kb = [...move.knockback] as Vec3;
    kb[axis] = v;
    st().updateMove(move.id, { knockback: kb }, { coalesceKey: `move-kb-${axis}-${move.id}` });
  };
  return (
    <Section title="Core stats" icon={<Gauge className="h-3 w-3" />}>
      <TotalFramesField key={move.id} move={move} />
      <PhaseButtons move={move} />
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        <NumberField
          label="Base damage"
          value={move.baseDamage}
          min={0}
          max={2000}
          step={1}
          slider
          testId="input-base-damage"
          onChange={(v) => st().updateMove(move.id, { baseDamage: v }, { coalesceKey: `move-dmg-${move.id}` })}
        />
        <NumberField
          label="Poise damage"
          value={move.poiseDamage}
          min={0}
          max={500}
          step={1}
          slider
          testId="input-poise-damage"
          onChange={(v) => st().updateMove(move.id, { poiseDamage: v }, { coalesceKey: `move-poise-${move.id}` })}
        />
        <NumberField
          label="Stamina cost"
          value={move.staminaCost}
          min={0}
          max={300}
          step={1}
          slider
          testId="input-stamina-cost"
          onChange={(v) => st().updateMove(move.id, { staminaCost: v }, { coalesceKey: `move-stamina-${move.id}` })}
        />
        <NumberField
          label={move.hitstop ? 'Hitstop (legacy)' : 'Hitstop'}
          title={
            move.hitstop
              ? 'Hitstop 섹션에서 공격자/피격자 히트스톱을 따로 지정 중입니다. 이 값은 legacy 값으로 보관만 됩니다.'
              : '양쪽 모두 정지(freeze)하는 기존 히트스톱 프레임. Hitstop 섹션에서 공격자/피격자를 따로 지정할 수 있습니다.'
          }
          unit="f"
          value={move.hitstopFrames}
          min={0}
          max={60}
          step={1}
          integer
          slider
          testId="input-hitstop"
          onChange={(v) => st().updateMove(move.id, { hitstopFrames: v }, { coalesceKey: `move-hitstop-${move.id}` })}
        />
      </div>
      <div>
        <div className="label mb-1 flex justify-between">
          <span>Knockback</span>
          <span className="text-forge-400">m/s (X side · Y up · Z fwd)</span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(['X', 'Y', 'Z'] as const).map((ax, i) => (
            <NumberField
              key={ax}
              label={ax}
              value={move.knockback[i]}
              min={-20}
              max={20}
              step={0.1}
              onChange={(v) => setKnockback(i as 0 | 1 | 2, v)}
            />
          ))}
        </div>
      </div>
    </Section>
  );
}

const PHASES: PhaseName[] = ['startup', 'active', 'recovery'];

/**
 * Ripple-resizes a phase of the CURRENT store move (pure `resizePhase`, every later range shifts).
 * Rapid clicks on the same phase coalesce into one undo step. Returns false when nothing changed.
 */
export function nudgePhase(moveId: string, phase: PhaseName, delta: number): boolean {
  const cur = findMove(st().project, moveId)?.move;
  if (!cur || delta === 0) return false;
  const next = resizePhase(cur, phase, delta);
  if (sameMove(cur, next)) return false;
  st().replaceMove(moveId, next, `Resize ${phase}`, { coalesceKey: `phase-${phase}-${moveId}` });
  return true;
}

/** Startup / active / recovery −1 / +1 (Shift = ±5) with ripple, showing each phase's length. */
function PhaseButtons({ move }: { move: MoveData }) {
  const click = (phase: PhaseName, sign: 1 | -1) => (e: MouseEvent) => {
    nudgePhase(move.id, phase, sign * (e.shiftKey ? 5 : 1));
  };
  return (
    <div className="grid grid-cols-3 gap-1" data-testid="phase-buttons">
      {PHASES.map((phase) => {
        const span = getPhaseSpan(move, phase);
        const len = span ? span.endFrame - span.startFrame + 1 : 0;
        const meta = WINDOW_TYPE_META[phase];
        return (
          <div
            key={phase}
            className="flex min-w-0 flex-wrap items-center gap-0.5 rounded border border-forge-700 bg-forge-850 py-0.5 pr-0.5 pl-1.5"
            style={{ boxShadow: `inset 2px 0 0 ${meta.color}` }}
            title={
              span
                ? `${meta.label} f${span.startFrame}–${span.endFrame}${span.derived ? ' (윈도우 없음: 주변 구간에서 계산)' : ''}. −/+ 는 이후 모든 구간을 밀고 당깁니다 (Shift = ±5f).`
                : `${meta.label} 구간을 찾을 수 없습니다 (Active 윈도우나 히트박스가 필요).`
            }
          >
            {/* label + length never truncate: in a narrow panel the −/+ pair wraps under them */}
            <span className="flex-auto text-[11px] font-semibold tracking-wide whitespace-nowrap uppercase" style={{ color: meta.color }}>
              {meta.short}
              <span className="num ml-1 text-slate-200 normal-case" data-testid={`phase-len-${phase}`}>
                {len}f
              </span>
            </span>
            <span className="ml-auto flex shrink-0">
              <button
                type="button"
                className="btn btn-ghost btn-icon h-6 w-6"
                title={`${meta.label} −1f (Shift −5f), 이후 구간 당김`}
                aria-label={`Shorten ${meta.label}`}
                data-testid={`btn-phase-${phase}-dec`}
                disabled={!span || len <= 1}
                onClick={click(phase, -1)}
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon h-6 w-6"
                title={`${meta.label} +1f (Shift +5f), 이후 구간 밀기`}
                aria-label={`Lengthen ${meta.label}`}
                data-testid={`btn-phase-${phase}-inc`}
                disabled={!span}
                onClick={click(phase, 1)}
              >
                <Plus className="h-3 w-3" />
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
}
