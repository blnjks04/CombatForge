import { useEffect, useState } from 'react';
import { Gauge, Info } from 'lucide-react';
import { NumberField } from '../../components/ui/NumberField';
import { MOTION_TYPES, MOTION_TYPE_LABELS } from '../../lib/constants';
import { useCombatStore } from '../../store/useCombatStore';
import type { MotionType, MoveData, Vec3, WeaponArchetype } from '../../types/combat';
import { MAX_TOTAL_FRAMES, MIN_TOTAL_FRAMES, applyTotalFrames } from '../../lib/frames';
import { deriveGameplayTag } from './inspectorLogic';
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
      <NumberField
        label="Total frames"
        unit={`f · ${(move.totalFrames / move.fps).toFixed(2)}s`}
        value={move.totalFrames}
        min={MIN_TOTAL_FRAMES}
        max={MAX_TOTAL_FRAMES}
        step={1}
        integer
        slider
        testId="input-total-frames"
        title="줄이면 모든 프레임 윈도우·히트박스가 새 범위 안으로 잘립니다."
        onChange={(v) =>
          st().mutateMove(move.id, 'Edit total frames', (m) => applyTotalFrames(m, v), {
            coalesceKey: `move-total-${move.id}`,
          })
        }
      />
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
          label="Hitstop"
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
