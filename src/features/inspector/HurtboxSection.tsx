import type { ReactNode } from 'react';
import { Copy, Plus, ShieldHalf, Trash2 } from 'lucide-react';
import { HITBOX_SHAPES, HITBOX_SHAPE_LABELS } from '../../lib/constants';
import { useActiveEnemy, useCombatStore, type HurtboxOwner } from '../../store/useCombatStore';
import type { HitboxShape, HurtboxVolume, Vec3 } from '../../types/combat';
import { useAttachBoneOptions } from '../viewport3d/modelStore';
import { convertHitboxScale, fmt } from './inspectorLogic';
import { Field, Hint, MiniNumberInput, Section, SliderRow } from './ui';

const st = () => useCombatStore.getState();
const AXES = ['X', 'Y', 'Z'] as const;
const AXIS_COLORS = ['#f87171', '#4ade80', '#60a5fa'];

type HurtboxPatch = Partial<Omit<HurtboxVolume, 'id'>>;

function ownerApi(owner: HurtboxOwner) {
  return {
    add: (partial?: Partial<HurtboxVolume>) =>
      owner.kind === 'player' ? st().addPlayerHurtbox(partial) : st().addEnemyHurtbox(owner.enemyId, partial),
    update: (id: string, patch: HurtboxPatch, key?: string) =>
      owner.kind === 'player'
        ? st().updatePlayerHurtbox(id, patch, key ? { coalesceKey: `hurt-${key}-${id}` } : undefined)
        : st().updateEnemyHurtbox(owner.enemyId, id, patch, key ? { coalesceKey: `hurt-${key}-${id}` } : undefined),
    remove: (id: string) => (owner.kind === 'player' ? st().removePlayerHurtbox(id) : st().removeEnemyHurtbox(owner.enemyId, id)),
  };
}

/**
 * Body volumes that can be hit: the player's (`project.playerHurtboxes`) and the active enemy's
 * (the Studio dummy stands in for it). Empty = one default capsule (legacy hit results).
 * Selecting a volume sets `selectedHurtboxId`, which the viewport gizmo attaches to.
 */
export function HurtboxSection() {
  const player = useCombatStore((s) => s.project.playerHurtboxes);
  const enemy = useActiveEnemy();
  const selectedId = useCombatStore((s) => s.selectedHurtboxId);
  const playerList = player ?? [];
  const enemyList = enemy?.hurtboxes ?? [];
  const total = playerList.length + enemyList.length;

  const selPlayer = playerList.find((h) => h.id === selectedId);
  const selEnemy = enemyList.find((h) => h.id === selectedId);
  const selected = selPlayer ?? selEnemy;
  const selectedOwner: HurtboxOwner | null = selPlayer ? { kind: 'player' } : selEnemy && enemy ? { kind: 'enemy', enemyId: enemy.id } : null;

  return (
    <Section
      title={`Hurtboxes (${total})`}
      icon={<ShieldHalf className="h-3 w-3" />}
      testId="inspector-hurtboxes"
      persistKey="hurtboxes"
      defaultOpen={total > 0}
    >
      <HurtboxList
        title="Player body"
        owner={{ kind: 'player' }}
        list={playerList}
        selectedId={selectedId}
        testId="hurtbox-list-player"
        addTestId="btn-add-player-hurtbox"
        emptyHint="기본 캡슐 (r 0.35 m, 1.8 m) 사용 중 (legacy). 추가하면 플레이어 피격 판정을 직접 지정합니다."
      />
      {enemy ? (
        <HurtboxList
          title={`Target · ${enemy.name}`}
          owner={{ kind: 'enemy', enemyId: enemy.id }}
          list={enemyList}
          selectedId={selectedId}
          testId="hurtbox-list-enemy"
          addTestId="btn-add-enemy-hurtbox"
          emptyHint="기본 캡슐 사용 중 (legacy, 지금과 같은 적중 결과). 첫 추가 = 몸통 캡슐, 이후 = 약점(×1.5)."
        />
      ) : (
        <Hint>선택된 적이 없습니다. 툴바에서 적을 고르면 타깃 피격 판정을 편집할 수 있습니다.</Hint>
      )}
      {selected && selectedOwner && <HurtboxEditor key={selected.id} owner={selectedOwner} hb={selected} />}
    </Section>
  );
}

function HurtboxList({
  title,
  owner,
  list,
  selectedId,
  testId,
  addTestId,
  emptyHint,
}: {
  title: string;
  owner: HurtboxOwner;
  list: HurtboxVolume[];
  selectedId: string | null;
  testId: string;
  addTestId: string;
  emptyHint: string;
}) {
  const api = ownerApi(owner);
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[10px] font-semibold tracking-wide text-slate-400 uppercase">{title}</span>
        <button className="btn h-6 px-2" data-testid={addTestId} title="피격 판정 추가 (선택됨)" onClick={() => api.add()}>
          <Plus className="h-3 w-3" /> Add
        </button>
      </div>
      {list.length === 0 ? (
        <Hint>{emptyHint}</Hint>
      ) : (
        <ul className="space-y-0.5">
          {list.map((h) => {
            const sel = h.id === selectedId;
            return (
              <li
                key={h.id}
                data-testid={`hurtbox-item-${h.id}`}
                aria-selected={sel}
                onClick={() => st().selectHurtbox(h.id)}
                className={`group flex cursor-pointer items-center gap-1.5 rounded border px-1.5 py-1 ${
                  sel ? 'border-ember-500/60 bg-ember-500/10' : 'border-transparent hover:bg-forge-800'
                }`}
              >
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-200">{h.name}</span>
                <span className="text-[10px] text-forge-300">{HITBOX_SHAPE_LABELS[h.shape]}</span>
                <span className={`num text-[10px] ${h.damageMultiplier > 1 ? 'text-red-300' : h.damageMultiplier < 1 ? 'text-sky-300' : 'text-forge-300'}`}>
                  ×{fmt(h.damageMultiplier, 2)}
                </span>
                <button
                  className="btn btn-ghost btn-icon h-6 w-6"
                  title="복제"
                  aria-label={`Duplicate ${h.name}`}
                  data-testid={`btn-duplicate-hurtbox-${h.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    const { id: _omit, ...rest } = h;
                    void _omit;
                    api.add({ ...rest, name: `${h.name} copy`, position: [...h.position], rotation: [...h.rotation], scale: [...h.scale] });
                  }}
                >
                  <Copy className="h-3 w-3" />
                </button>
                <button
                  className="btn btn-ghost btn-icon h-6 w-6 hover:text-red-300"
                  title="삭제"
                  aria-label={`Delete ${h.name}`}
                  data-testid={`btn-delete-hurtbox-${h.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    api.remove(h.id);
                  }}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function HurtboxEditor({ owner, hb }: { owner: HurtboxOwner; hb: HurtboxVolume }) {
  const api = ownerApi(owner);
  const bones = useAttachBoneOptions();
  const current = hb.attachBone ?? 'root';
  const setVec = (field: 'position' | 'rotation' | 'scale', axis: number, v: number) => {
    const next = [...hb[field]] as Vec3;
    next[axis] = v;
    api.update(hb.id, { [field]: next }, `${field}-${axis}`);
  };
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
  return (
    <div className="space-y-2 rounded border border-forge-700 bg-forge-850 p-2" data-testid="hurtbox-editor">
      <div className="text-[9.5px] font-semibold tracking-wider text-forge-300 uppercase">
        {owner.kind === 'player' ? 'Player' : 'Target'} hurtbox · 뷰포트 기즈모로도 편집
      </div>
      <div className="grid grid-cols-[1fr_84px] gap-1.5">
        <Field label="Name">
          <input
            className="input h-6 text-[11px]"
            value={hb.name}
            data-testid="input-hurtbox-name"
            onChange={(e) => api.update(hb.id, { name: e.target.value }, 'name')}
          />
        </Field>
        <Field label="Shape">
          <select
            className="input h-6 px-1 text-[11px]"
            value={hb.shape}
            data-testid="select-hurtbox-shape"
            onChange={(e) => {
              const shape = e.target.value as HitboxShape;
              api.update(hb.id, { shape, scale: convertHitboxScale(hb.shape, shape, hb.scale) });
            }}
          >
            {HITBOX_SHAPES.map((s) => (
              <option key={s} value={s}>
                {HITBOX_SHAPE_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-[1fr_84px] gap-1.5">
        <Field label="Attach bone" title="root = 소유자 루트 공간. 본을 고르면 위치/회전이 그 본 기준이 됩니다.">
          <select
            className="input h-6 px-1 font-mono text-[11px]"
            value={current}
            data-testid="select-hurtbox-bone"
            onChange={(e) => api.update(hb.id, { attachBone: e.target.value === 'root' ? undefined : e.target.value })}
          >
            {!bones.includes(current) && <option value={current}>{current} (미로드)</option>}
            {bones.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Damage ×" title="이 부위에 맞았을 때 피해 배율 (약점 > 1, 장갑 < 1)">
          <MiniNumberInput
            ariaLabel="Hurtbox damage multiplier"
            testId="input-hurtbox-dmg-mult"
            value={hb.damageMultiplier}
            min={0}
            max={5}
            step={0.05}
            integer={false}
            className="w-full"
            onChange={(v) => v !== null && api.update(hb.id, { damageMultiplier: v }, 'dmg')}
          />
        </Field>
      </div>
      <Vec title="Position" unit="m">
        {AXES.map((ax, i) => (
          <SliderRow
            key={ax}
            label={ax}
            labelColor={AXIS_COLORS[i]}
            value={hb.position[i]}
            min={-3}
            max={3}
            step={0.01}
            testId={`input-hurtbox-pos-${ax.toLowerCase()}`}
            onChange={(v) => setVec('position', i, v)}
          />
        ))}
      </Vec>
      <Vec title="Rotation" unit="deg">
        {AXES.map((ax, i) => (
          <SliderRow
            key={ax}
            label={ax}
            labelColor={AXIS_COLORS[i]}
            value={hb.rotation[i]}
            min={-180}
            max={180}
            step={1}
            testId={`input-hurtbox-rot-${ax.toLowerCase()}`}
            onChange={(v) => setVec('rotation', i, v)}
          />
        ))}
      </Vec>
      <Vec title={`Size · ${HITBOX_SHAPE_LABELS[hb.shape]}`} unit="m">
        {sizeFields.map((f) => (
          <SliderRow
            key={f.label}
            label={f.label}
            labelWidth="w-11"
            value={hb.scale[f.axis]}
            min={f.min}
            max={f.max}
            step={0.01}
            testId={`input-hurtbox-${f.label.toLowerCase()}`}
            onChange={(v) => setVec('scale', f.axis, v)}
          />
        ))}
      </Vec>
    </div>
  );
}

function Vec({ title, unit, children }: { title: string; unit: string; children: ReactNode }) {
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
