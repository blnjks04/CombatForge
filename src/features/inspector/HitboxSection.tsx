import type { ReactNode } from 'react';
import { Bone, Box, Copy, Plus, Trash2 } from 'lucide-react';
import { NumberField } from '../../components/ui/NumberField';
import { HITBOX_SHAPES, HITBOX_SHAPE_LABELS } from '../../lib/constants';
import { computeHitDamage, computeHitPoise, getAttachBone, isFrameInRange, rangeLength } from '../../lib/combatMath';
import { useCombatStore } from '../../store/useCombatStore';
import type { EnemyProfile, HitboxShape, HitboxVolume, MoveData, PlayerStats, Vec3 } from '../../types/combat';
import { convertHitboxScale, editRangeEdge, fmt } from './inspectorLogic';
import { MiniNumberInput, Section, SliderRow } from './ui';
import { useAttachBoneOptions, useModelStore } from '../viewport3d/modelStore';
import { markSelected } from '../timeline/selectionFocus';

const st = () => useCombatStore.getState();
const AXES = ['X', 'Y', 'Z'] as const;
const AXIS_COLORS = ['#f87171', '#4ade80', '#60a5fa'];

/** Hitbox list (select / duplicate / delete / add) + editor for the selected hitbox. */
export function HitboxSection({
  move,
  enemy,
  player,
}: {
  move: MoveData;
  enemy?: EnemyProfile;
  player: PlayerStats;
}) {
  const selectedHitboxId = useCombatStore((s) => s.selectedHitboxId);
  const currentFrame = useCombatStore((s) => s.currentFrame);
  const selected = move.hitboxes.find((h) => h.id === selectedHitboxId) ?? move.hitboxes[0];

  return (
    <Section
      title={`Hitboxes (${move.hitboxes.length})`}
      icon={<Box className="h-3 w-3" />}
      testId="inspector-hitboxes"
      right={
        <button
          className="btn h-6 px-2"
          data-testid="btn-add-hitbox"
          title="히트박스 추가 (첫 Active 윈도우 범위)"
          onClick={() => st().addHitbox(move.id)}
        >
          <Plus className="h-3 w-3" /> Add
        </button>
      }
    >
      {move.hitboxes.length === 0 ? (
        <div className="rounded border border-dashed border-forge-600 px-2 py-3 text-center text-[11px] text-forge-300">
          히트박스가 없습니다. 판정이 없는 모션(회피 등)이 아니라면 Add로 추가하세요.
        </div>
      ) : (
        <ul className="space-y-0.5">
          {move.hitboxes.map((h) => {
            const isSel = h.id === selected?.id;
            const live = isFrameInRange(currentFrame, h);
            return (
              <li
                key={h.id}
                data-testid={`hitbox-item-${h.id}`}
                aria-selected={isSel}
                onClick={() => {
                  st().selectHitbox(h.id);
                  markSelected('hitbox');
                }}
                className={`group flex cursor-pointer items-center gap-1.5 rounded border px-1.5 py-1 transition-colors ${
                  isSel ? 'border-ember-500/60 bg-ember-500/10' : 'border-transparent hover:bg-forge-800'
                }`}
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${live ? 'bg-red-500 shadow-[0_0_6px_#ef4444]' : 'bg-forge-600'}`}
                  title={live ? `현재 프레임(f${currentFrame})에 활성` : '현재 프레임에 비활성'}
                  data-live={live}
                />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-200">{h.name}</span>
                <span className="text-[10px] text-forge-300">{HITBOX_SHAPE_LABELS[h.shape]}</span>
                <span className="num text-[10px] text-forge-300">
                  f{h.startFrame}–{h.endFrame}
                </span>
                <button
                  className="btn btn-ghost btn-icon h-5 w-5"
                  title="히트박스 복제"
                  aria-label={`Duplicate ${h.name}`}
                  data-testid={`btn-duplicate-hitbox-${h.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    st().duplicateHitbox(move.id, h.id);
                  }}
                >
                  <Copy className="h-3 w-3" />
                </button>
                <button
                  className="btn btn-ghost btn-icon h-5 w-5 hover:text-red-300"
                  title="히트박스 삭제"
                  aria-label={`Delete ${h.name}`}
                  data-testid={`btn-delete-hitbox-${h.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    st().removeHitbox(move.id, h.id);
                  }}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {selected && <HitboxEditor key={selected.id} move={move} hb={selected} enemy={enemy} player={player} />}
    </Section>
  );
}

function HitboxEditor({
  move,
  hb,
  enemy,
  player,
}: {
  move: MoveData;
  hb: HitboxVolume;
  enemy?: EnemyProfile;
  player: PlayerStats;
}) {
  const update = (patch: Partial<Omit<HitboxVolume, 'id'>>, key: string) =>
    st().updateHitbox(move.id, hb.id, patch, { coalesceKey: `hb-${key}-${hb.id}` });
  const setVec = (field: 'position' | 'rotation' | 'scale', axis: number, v: number) => {
    const next = [...hb[field]] as Vec3;
    next[axis] = v;
    update({ [field]: next }, `${field}-${axis}`);
  };
  const setShape = (shape: HitboxShape) =>
    st().updateHitbox(move.id, hb.id, { shape, scale: convertHitboxScale(hb.shape, shape, hb.scale) });

  const sizeFields: { label: string; axis: number; min: number; max: number }[] =
    hb.shape === 'sphere'
      ? [{ label: 'Radius', axis: 0, min: 0.02, max: 2 }]
      : hb.shape === 'capsule'
        ? [
            { label: 'Radius', axis: 0, min: 0.02, max: 1.5 },
            { label: 'Length', axis: 1, min: 0, max: 4 },
          ]
        : [
            { label: 'Width', axis: 0, min: 0.02, max: 4 },
            { label: 'Height', axis: 1, min: 0.02, max: 4 },
            { label: 'Depth', axis: 2, min: 0.02, max: 4 },
          ];

  const dmg = computeHitDamage(move, hb, { enemy, player });
  const poise = computeHitPoise(move, hb);

  return (
    <div className="mt-1 space-y-2 rounded border border-forge-700 bg-forge-850 p-2" data-testid="hitbox-editor">
      <div className="grid grid-cols-[1fr_92px] gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label className="label" htmlFor={`hb-name-${hb.id}`}>
            Name
          </label>
          <input
            id={`hb-name-${hb.id}`}
            className="input"
            value={hb.name}
            data-testid="input-hitbox-name"
            onChange={(e) => update({ name: e.target.value }, 'name')}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="label" htmlFor={`hb-shape-${hb.id}`}>
            Shape
          </label>
          <select
            id={`hb-shape-${hb.id}`}
            className="input"
            value={hb.shape}
            data-testid="select-hitbox-shape"
            onChange={(e) => setShape(e.target.value as HitboxShape)}
          >
            {HITBOX_SHAPES.map((s) => (
              <option key={s} value={s}>
                {HITBOX_SHAPE_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <AttachBoneSelect move={move} hb={hb} />

      <div className="flex items-end gap-2">
        <div className="flex flex-col gap-1">
          <span className="label">Frames</span>
          <div className="flex items-center gap-1">
            <MiniNumberInput
              ariaLabel="Hitbox start frame"
              testId="input-hitbox-start"
              value={hb.startFrame}
              min={0}
              max={move.totalFrames - 1}
              onChange={(v) => v !== null && update(editRangeEdge(hb, 'start', v, move.totalFrames), 'start')}
            />
            <span className="text-[10px] text-forge-400">–</span>
            <MiniNumberInput
              ariaLabel="Hitbox end frame"
              testId="input-hitbox-end"
              value={hb.endFrame}
              min={0}
              max={move.totalFrames - 1}
              onChange={(v) => v !== null && update(editRangeEdge(hb, 'end', v, move.totalFrames), 'end')}
            />
            <span className="num text-[10px] text-forge-300">{rangeLength(hb)}f</span>
          </div>
        </div>
        <div className="ml-auto text-right" data-testid="hitbox-hit-preview" title="이 히트박스 1회 적중 시 (공격력·방어력 반영)">
          <div className="text-[9.5px] font-semibold tracking-wider text-forge-300 uppercase">Per hit</div>
          <div className="num text-xs font-semibold">
            <span className="text-red-300">{fmt(dmg, 1)} dmg</span>
            <span className="mx-1 text-forge-500">·</span>
            <span className="text-fuchsia-300">{fmt(poise, 1)} poise</span>
          </div>
        </div>
      </div>

      <VecGroup title="Position" unit="m">
        {AXES.map((ax, i) => (
          <SliderRow
            key={ax}
            label={ax}
            labelColor={AXIS_COLORS[i]}
            value={hb.position[i]}
            min={-3}
            max={3}
            step={0.01}
            testId={`input-hitbox-pos-${ax.toLowerCase()}`}
            onChange={(v) => setVec('position', i, v)}
          />
        ))}
      </VecGroup>

      <VecGroup title="Rotation" unit="deg">
        {AXES.map((ax, i) => (
          <SliderRow
            key={ax}
            label={ax}
            labelColor={AXIS_COLORS[i]}
            value={hb.rotation[i]}
            min={-180}
            max={180}
            step={1}
            testId={`input-hitbox-rot-${ax.toLowerCase()}`}
            onChange={(v) => setVec('rotation', i, v)}
          />
        ))}
      </VecGroup>

      <VecGroup title={`Size · ${HITBOX_SHAPE_LABELS[hb.shape]}`} unit="m">
        {sizeFields.map((f) => (
          <SliderRow
            key={f.label}
            label={f.label}
            labelWidth="w-11"
            value={hb.scale[f.axis]}
            min={f.min}
            max={f.max}
            step={0.01}
            testId={`input-hitbox-${f.label.toLowerCase()}`}
            onChange={(v) => setVec('scale', f.axis, v)}
          />
        ))}
      </VecGroup>

      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Damage ×"
          value={hb.damageMultiplier}
          min={0}
          max={5}
          step={0.05}
          testId="input-hitbox-dmg-mult"
          onChange={(v) => update({ damageMultiplier: v }, 'dmgmul')}
        />
        <NumberField
          label="Poise ×"
          value={hb.poiseMultiplier}
          min={0}
          max={5}
          step={0.05}
          testId="input-hitbox-poise-mult"
          onChange={(v) => update({ poiseMultiplier: v }, 'poisemul')}
        />
      </div>
    </div>
  );
}

/** Bone / socket the hitbox follows. Keeps an unknown (not loaded) bone selectable so data is never lost. */
function AttachBoneSelect({ move, hb }: { move: MoveData; hb: HitboxVolume }) {
  const options = useAttachBoneOptions();
  const customRig = useModelStore((s) => (s.mode === 'custom' && s.model ? s.model.fileName : null));
  const current = getAttachBone(hb);
  const missing = !options.includes(current);
  const id = `hb-bone-${hb.id}`;
  return (
    <div className="flex flex-col gap-1">
      <label className="label flex items-center justify-between" htmlFor={id}>
        <span className="flex items-center gap-1">
          <Bone className="h-3 w-3" /> Attach bone
        </span>
        <span className="text-[10px] font-normal text-forge-400 normal-case">
          {options.length <= 1 ? 'root only' : customRig ? `${customRig} · ${options.length - 1} bones` : `Mannequin · ${options.length - 1} sockets`}
        </span>
      </label>
      <select
        id={id}
        className="input font-mono text-[11px]"
        value={current}
        data-testid="select-attach-bone"
        title="root = 캐릭터 루트 공간(루트 모션을 따라감). 본을 고르면 위치/회전이 그 본 기준이 됩니다."
        onChange={(e) => st().setHitboxAttachBone(move.id, hb.id, e.target.value)}
      >
        {missing && (
          <option value={current} title="현재 리그에 없는 본입니다 (모델 미로드). 값은 유지되며 뷰포트에서는 root 기준으로 표시됩니다.">
            {current} (미로드)
          </option>
        )}
        {options.map((b) => (
          <option key={b} value={b}>
            {b === 'root' ? 'root (캐릭터 루트)' : b}
          </option>
        ))}
      </select>
    </div>
  );
}

function VecGroup({ title, unit, children }: { title: string; unit: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
        <span>{title}</span>
        <span className="font-medium text-forge-400 normal-case">{unit}</span>
      </div>
      <div className="space-y-1">{children}</div>
    </div>
  );
}
