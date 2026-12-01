import { ArrowDown, ArrowUp, Copy, Plus, Shield, Sword, Trash2 } from 'lucide-react';
import { ENEMY_TIER_LABELS, MOTION_TYPE_LABELS, WEAPON_CATEGORIES, WEAPON_CATEGORY_LABELS } from '../../lib/constants';
import { computeMoveOutput, framesToSeconds } from '../../lib/combatMath';
import { notify } from '../../lib/notify';
import type { WeaponCategory } from '../../types/combat';
import { NumberField } from '../ui/NumberField';
import { plural } from '../ui/format';
import { useActiveEnemy, useActiveWeapon, useCombatStore } from '../../store/useCombatStore';

/** Studio left column: weapon list, weapon properties, move list and target enemy. */
export function WeaponMoveList() {
  const weapons = useCombatStore((s) => s.project.weapons);
  const enemies = useCombatStore((s) => s.project.enemies);
  const player = useCombatStore((s) => s.project.player);
  const activeMoveId = useCombatStore((s) => s.project.activeMoveId);
  const weapon = useActiveWeapon();
  const enemy = useActiveEnemy();
  const s = useCombatStore.getState;
  const selectWeapon = useCombatStore((st) => st.selectWeapon);
  const selectMove = useCombatStore((st) => st.selectMove);
  const selectEnemy = useCombatStore((st) => st.selectEnemy);

  return (
    <aside className="panel h-full" data-testid="weapon-move-list" aria-labelledby="weapon-move-list-title">
      <div className="panel-header">
        <Sword className="h-3.5 w-3.5" aria-hidden="true" />
        <h3 id="weapon-move-list-title">Weapons</h3>
        <div className="ml-auto flex gap-1">
          <button className="btn btn-ghost btn-icon h-6 w-6" title="무기 추가" aria-label="Add weapon" data-testid="btn-add-weapon" onClick={() => s().addWeapon()}>
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            className="btn btn-ghost btn-icon h-6 w-6"
            title="무기 복제"
            aria-label="Duplicate weapon"
            disabled={!weapon}
            onClick={() => weapon && s().duplicateWeapon(weapon.id)}
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            className="btn btn-ghost btn-icon h-6 w-6 hover:text-red-300"
            title="무기 삭제"
            aria-label="Delete weapon"
            disabled={!weapon || weapons.length <= 1}
            onClick={() => {
              if (weapon && s().removeWeapon(weapon.id)) notify('info', `무기 삭제: ${weapon.name}`, 'Ctrl+Z로 되돌릴 수 있습니다.');
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="panel-body">
        <ul className="flex flex-col gap-0.5 p-1.5" aria-label="Weapons">
          {weapons.map((w) => (
            <li key={w.id}>
              <button
                data-testid={`weapon-item-${w.id}`}
                onClick={() => selectWeapon(w.id)}
                aria-current={w.id === weapon?.id ? 'true' : undefined}
                className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left transition-colors ${
                  w.id === weapon?.id ? 'bg-forge-700 text-slate-100' : 'text-slate-300 hover:bg-forge-800'
                }`}
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: w.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-xs font-semibold">{w.name}</span>
                <span className="text-[11px] text-forge-300">{plural(w.moves.length, 'move')}</span>
              </button>
            </li>
          ))}
        </ul>

        {weapon && (
          <div className="space-y-2 border-t border-forge-700 px-3 py-2.5">
            <h4 className="section-title">Weapon Properties</h4>
            <input
              className="input"
              value={weapon.name}
              aria-label="Weapon name"
              data-testid="weapon-name"
              onChange={(e) => s().updateWeapon(weapon.id, { name: e.target.value }, { coalesceKey: `weapon-name-${weapon.id}` })}
            />
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <select
                className="input"
                value={weapon.category}
                aria-label="Weapon category"
                onChange={(e) => s().updateWeapon(weapon.id, { category: e.target.value as WeaponCategory })}
              >
                {WEAPON_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {WEAPON_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
              <input
                type="color"
                className="h-7 w-9 cursor-pointer rounded border border-forge-600 bg-forge-950 p-0.5"
                value={weapon.color}
                aria-label="Weapon color"
                onChange={(e) => s().updateWeapon(weapon.id, { color: e.target.value }, { coalesceKey: `weapon-color-${weapon.id}` })}
              />
            </div>
            <NumberField
              label="Blade Length"
              unit="m"
              value={weapon.bladeLength}
              min={0.2}
              max={2.5}
              step={0.05}
              slider
              onChange={(v) => s().updateWeapon(weapon.id, { bladeLength: v }, { coalesceKey: `weapon-blade-${weapon.id}` })}
            />
            <label className="flex min-h-6 cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={weapon.dualWield}
                className="accent-ember-500"
                onChange={(e) => s().updateWeapon(weapon.id, { dualWield: e.target.checked })}
              />
              Dual wield (쌍수)
            </label>
          </div>
        )}

        {weapon && (
          <div className="border-t border-forge-700">
            <div className="flex items-center gap-2 px-3 pt-2.5 pb-1">
              <h4 className="section-title">Moves</h4>
              <div className="ml-auto flex gap-1">
                <button className="btn h-6 px-2" title="모션 추가" data-testid="btn-add-move" onClick={() => s().addMove(weapon.id)}>
                  <Plus className="h-3 w-3" /> Add
                </button>
              </div>
            </div>
            <ul className="flex flex-col gap-0.5 px-1.5 pb-2" aria-label="Moves">
              {weapon.moves.map((m, idx) => {
                const out = computeMoveOutput(m, { enemy, player });
                const active = m.id === activeMoveId;
                return (
                  <li key={m.id} className="group relative">
                    <button
                      data-testid={`move-item-${m.id}`}
                      onClick={() => selectMove(m.id)}
                      aria-current={active ? 'true' : undefined}
                      className={`flex w-full flex-col rounded border px-2 py-1.5 text-left transition-colors ${
                        active
                          ? 'border-ember-500/60 bg-ember-500/10 text-slate-100'
                          : 'border-transparent text-slate-300 hover:bg-forge-800'
                      }`}
                    >
                      <span className="truncate pr-24 text-xs font-semibold">{m.name}</span>
                      <span className="num flex flex-wrap gap-x-2 text-[11px] text-forge-300">
                        <span className="whitespace-nowrap">{MOTION_TYPE_LABELS[m.motionType]}</span>
                        <span className="whitespace-nowrap">
                          {m.totalFrames}f · {framesToSeconds(m.totalFrames, m.fps).toFixed(2)}s
                        </span>
                        <span className="whitespace-nowrap">{Math.round(out.damage)} dmg</span>
                      </span>
                    </button>
                    <div
                      className={`absolute top-0.5 right-1 flex gap-0.5 ${active ? 'opacity-100' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'} transition-opacity`}
                    >
                      <button
                        className="btn btn-ghost btn-icon h-6 w-6"
                        title="위로"
                        aria-label="Move up"
                        disabled={idx === 0}
                        onClick={() => s().reorderMove(weapon.id, idx, idx - 1)}
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        className="btn btn-ghost btn-icon h-6 w-6"
                        title="아래로"
                        aria-label="Move down"
                        disabled={idx === weapon.moves.length - 1}
                        onClick={() => s().reorderMove(weapon.id, idx, idx + 1)}
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        className="btn btn-ghost btn-icon h-6 w-6"
                        title="모션 복제"
                        aria-label="Duplicate move"
                        data-testid={`btn-duplicate-move-${m.id}`}
                        onClick={() => s().duplicateMove(m.id)}
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        className="btn btn-ghost btn-icon h-6 w-6 hover:text-red-300"
                        title="모션 삭제"
                        aria-label="Delete move"
                        data-testid={`btn-delete-move-${m.id}`}
                        onClick={() => {
                          if (s().removeMove(m.id)) notify('info', `모션 삭제: ${m.name}`, 'Ctrl+Z로 되돌릴 수 있습니다.');
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </li>
                );
              })}
              {weapon.moves.length === 0 && (
                <li className="px-2 py-3 text-center text-[11px] text-forge-300">모션이 없습니다. “Add”로 새 모션을 만드세요.</li>
              )}
            </ul>
          </div>
        )}
      </div>

      <div className="shrink-0 space-y-1.5 border-t border-forge-700 px-3 py-2.5">
        <h4 className="section-title flex items-center gap-1.5">
          <Shield className="h-3 w-3" aria-hidden="true" /> Target Enemy
        </h4>
        <select
          className="input"
          value={enemy?.id ?? ''}
          aria-label="Target enemy"
          data-testid="enemy-select"
          onChange={(e) => selectEnemy(e.target.value)}
        >
          {enemies.map((e) => (
            <option key={e.id} value={e.id}>
              [{ENEMY_TIER_LABELS[e.tier]}] {e.name}
            </option>
          ))}
        </select>
        {enemy && (
          <div className="num grid grid-cols-3 gap-1 text-[11px] text-forge-300">
            <span>HP {enemy.maxHp}</span>
            <span>Poise {enemy.maxPoise}</span>
            <span>DEF {enemy.defense}</span>
          </div>
        )}
      </div>
    </aside>
  );
}
