import { useEffect, useId, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Plus, ShieldOff, Trash2, Wand2 } from 'lucide-react';
import type { EnemyAttackPattern, MotionType } from '../../types/combat';
import { MOTION_TYPES, MOTION_TYPE_LABELS } from '../../lib/constants';
import { deriveFallbackPattern } from '../../lib/factories';
import { findEnemy } from '../../lib/combatMath';
import { NumberField } from '../../components/ui/NumberField';
import { useCombatStore } from '../../store/useCombatStore';
import { PatternTimeline } from './PatternTimeline';
import { MAX_PATTERN_FRAMES, MIN_PATTERN_FRAMES, PERFECT_PARRY_FRAMES, type PatternFrameField, applyFrameEdit, diffPatch, perfectParryEnd } from './patternMath';
import { useDuelStore } from './duelRuntime';

// ----------------------------------------------------------------------------- frame field

interface FrameFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  testId: string;
  title?: string;
  onCommit: (v: number) => void;
}

/**
 * Integer frame input + slider. The slider commits live; typed text commits on Enter / blur
 * (so typing "45" never transiently writes "4" and pushes neighbouring frames); ↑/↓ nudge.
 */
function FrameField({ label, value, min, max, testId, title, onCommit }: FrameFieldProps) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  const commitText = () => {
    const n = Number(text);
    if (text.trim() !== '' && Number.isFinite(n)) {
      const v = Math.round(Math.min(max, Math.max(min, n)));
      if (v !== value) onCommit(v);
      setText(String(v));
    } else setText(String(value));
  };
  return (
    <div className="flex flex-col gap-1" title={title}>
      <label htmlFor={id} className="label flex items-center justify-between">
        <span>{label}</span>
        <span className="text-forge-400">f</span>
      </label>
      <div className="flex items-center gap-2">
        <input
          type="range"
          className="range flex-1"
          min={min}
          max={max}
          step={1}
          value={value}
          aria-label={`${label} slider`}
          data-testid={`${testId}-slider`}
          onChange={(e) => onCommit(Math.round(Number(e.target.value)))}
        />
        <input
          id={id}
          type="text"
          inputMode="numeric"
          className="input num w-14 flex-none"
          value={text}
          data-testid={testId}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            commitText();
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitText();
            else if (e.key === 'Escape') setText(String(value));
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const v = Math.min(max, Math.max(min, value + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 5 : 1)));
              if (v !== value) onCommit(v);
            }
          }}
        />
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------- helpers

function patternSummary(p: EnemyAttackPattern): string {
  return `${p.totalFrames}f · active ${p.activeStart}–${p.activeEnd} · parry ${p.parryStart}–${p.parryEnd}`;
}

function PatternBadges({ p }: { p: EnemyAttackPattern }) {
  return (
    <>
      {p.unguardable && (
        <span className="badge bg-red-950! text-red-300!" title="Unguardable: cannot be parried, evade only">
          <ShieldOff size={10} /> Unguardable
        </span>
      )}
      {p.phaseThresholdHpPct !== undefined && (
        <span className="badge bg-ember-700/30! text-ember-300!" title={`Only used while HP ≤ ${p.phaseThresholdHpPct}%`}>
          HP ≤ {p.phaseThresholdHpPct}%
        </span>
      )}
    </>
  );
}

// ----------------------------------------------------------------------------- inspector

function PatternInspector({ enemyId, p }: { enemyId: string; p: EnemyAttackPattern }) {
  const update = (patch: Partial<EnemyAttackPattern>, key: string) => {
    if (Object.keys(patch).length === 0) return;
    useCombatStore.getState().updateEnemyPattern(enemyId, p.id, patch, { coalesceKey: `pat-${p.id}-${key}` });
  };
  const frame = (field: PatternFrameField) => (v: number) => update(diffPatch(p, applyFrameEdit(p, field, v)), field);
  const last = p.totalFrames - 1;
  const hasPhase = p.phaseThresholdHpPct !== undefined;

  return (
    <div className="flex flex-col gap-2.5" data-testid="pattern-inspector">
      <div className="flex flex-col gap-1">
        <label className="label" htmlFor={`pat-name-${p.id}`}>
          Name
        </label>
        <input
          id={`pat-name-${p.id}`}
          className="input"
          value={p.name}
          data-testid="pattern-input-name"
          onChange={(e) => update({ name: e.target.value }, 'name')}
        />
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        <FrameField label="Total frames" value={p.totalFrames} min={MIN_PATTERN_FRAMES} max={Math.max(240, Math.min(MAX_PATTERN_FRAMES, p.totalFrames))} testId="pattern-input-totalFrames" onCommit={frame('totalFrames')} title="Pattern length; every other frame is clamped into it" />
        <FrameField label="Telegraph start" value={p.telegraphStart} min={0} max={last} testId="pattern-input-telegraphStart" onCommit={frame('telegraphStart')} title="Frame the tell (ground ring / wind-up) starts" />
        <FrameField label="Active start" value={p.activeStart} min={0} max={last} testId="pattern-input-activeStart" onCommit={frame('activeStart')} />
        <FrameField label="Active end" value={p.activeEnd} min={0} max={last} testId="pattern-input-activeEnd" onCommit={frame('activeEnd')} />
        <FrameField label="Recovery end" value={p.recoveryEnd} min={0} max={last} testId="pattern-input-recoveryEnd" onCommit={frame('recoveryEnd')} title="Last recovery frame (the punish window)" />
        <div />
        <FrameField label="Parry start" value={p.parryStart} min={0} max={last} testId="pattern-input-parryStart" onCommit={frame('parryStart')} />
        <FrameField label="Parry end" value={p.parryEnd} min={0} max={last} testId="pattern-input-parryEnd" onCommit={frame('parryEnd')} />
      </div>
      <p className="text-[11px] leading-snug text-forge-400">
        Perfect parry = first {PERFECT_PARRY_FRAMES} frames of the window (f{p.parryStart}–{perfectParryEnd(p)}). Window frames after active start only count
        while the strike has not connected.
      </p>
      <label className="flex min-h-6 cursor-pointer items-center gap-2 text-xs text-slate-300">
        <input
          type="checkbox"
          className="accent-red-500"
          checked={p.unguardable}
          data-testid="pattern-input-unguardable"
          onChange={(e) => useCombatStore.getState().updateEnemyPattern(enemyId, p.id, { unguardable: e.target.checked })}
        />
        Unguardable <span className="text-forge-400">(evade only)</span>
      </label>
      <div className="grid grid-cols-2 items-end gap-x-3 gap-y-2">
        <label className="flex min-h-6 cursor-pointer items-center gap-2 pb-1.5 text-xs text-slate-300" title="Boss phase: only use this pattern while HP% ≤ threshold">
          <input
            type="checkbox"
            className="accent-orange-500"
            checked={hasPhase}
            data-testid="pattern-phase-enabled"
            onChange={(e) =>
              useCombatStore.getState().updateEnemyPattern(enemyId, p.id, { phaseThresholdHpPct: e.target.checked ? 50 : undefined })
            }
          />
          Phase threshold
        </label>
        <NumberField
          label="Use at HP ≤"
          unit="%"
          value={p.phaseThresholdHpPct ?? 50}
          min={1}
          max={100}
          integer
          disabled={!hasPhase}
          testId="pattern-input-phaseThresholdHpPct"
          onChange={(v) => update({ phaseThresholdHpPct: v }, 'phase')}
        />
        <NumberField label="Damage" value={p.damage} min={0} max={5000} integer testId="pattern-input-damage" onChange={(v) => update({ damage: v }, 'damage')} />
        <NumberField label="Poise damage" value={p.poiseDamage} min={0} max={1000} integer testId="pattern-input-poiseDamage" onChange={(v) => update({ poiseDamage: v }, 'poise')} />
      </div>
      <div className="flex flex-col gap-1">
        <label className="label" htmlFor={`pat-motion-${p.id}`}>
          Motion
        </label>
        <select
          id={`pat-motion-${p.id}`}
          className="input"
          value={p.motionType}
          data-testid="pattern-input-motionType"
          onChange={(e) => useCombatStore.getState().updateEnemyPattern(enemyId, p.id, { motionType: e.target.value as MotionType })}
        >
          {MOTION_TYPES.map((m) => (
            <option key={m} value={m}>
              {MOTION_TYPE_LABELS[m]}
            </option>
          ))}
        </select>
      </div>
      <PatternV3Fields enemyId={enemyId} p={p} />
    </div>
  );
}

// ----------------------------------------------------------------------------- v3 optional fields

type V3Field = 'trackUntilFrame' | 'turnRateDegPerSec' | 'hitstopFrames' | 'playerHitstunFrames' | 'playerBlockstunFrames' | 'guardStaminaDamage' | 'knockbackMeters';

interface V3FieldMeta {
  field: V3Field;
  label: string;
  unit: string;
  min: number;
  max: (p: EnemyAttackPattern) => number;
  integer: boolean;
  step?: number;
  /** Value written when the field is enabled. */
  initial: (p: EnemyAttackPattern) => number;
  help: string;
}

const V3_FIELDS: V3FieldMeta[] = [
  {
    field: 'trackUntilFrame',
    label: 'Track until',
    unit: 'f',
    min: 0,
    max: (p) => p.totalFrames - 1,
    integer: true,
    initial: (p) => Math.max(0, p.activeStart - 6),
    help: '이 프레임까지만 플레이어를 향해 회전합니다. 이후 방향이 고정되어 타이밍 맞춘 옆걸음으로 피할 수 있습니다.',
  },
  { field: 'turnRateDegPerSec', label: 'Turn rate', unit: '°/s', min: 0, max: () => 1440, integer: true, initial: () => 360, help: '추적 중 초당 회전 속도입니다.' },
  { field: 'hitstopFrames', label: 'Hitstop', unit: 'f', min: 0, max: () => 60, integer: true, initial: () => 6, help: '이 공격이 맞았을 때 양쪽이 멈추는 프레임(히트스톱)입니다.' },
  { field: 'playerHitstunFrames', label: 'Player hitstun', unit: 'f', min: 0, max: () => 180, integer: true, initial: () => 22, help: '맞은 플레이어의 경직 프레임입니다(기본 22).' },
  { field: 'playerBlockstunFrames', label: 'Blockstun', unit: 'f', min: 0, max: () => 180, integer: true, initial: () => 12, help: '가드한 플레이어의 가드 경직 프레임입니다(기본 12).' },
  { field: 'guardStaminaDamage', label: 'Guard stamina dmg', unit: '', min: 0, max: () => 1000, integer: true, initial: (p) => p.poiseDamage, help: '가드 시 깎이는 스태미나(가드 안정성 적용 전)입니다. 비우면 강인도 피해와 같습니다.' },
  { field: 'knockbackMeters', label: 'Knockback', unit: 'm', min: 0, max: () => 10, integer: false, step: 0.1, initial: () => 0.6, help: '맞은 플레이어를 공격 방향으로 밀어내는 거리입니다.' },
];

/** v3 pattern data: each field is optional (unchecked = legacy behaviour, the field is removed). */
function PatternV3Fields({ enemyId, p }: { enemyId: string; p: EnemyAttackPattern }) {
  const set = (field: V3Field, v: number | undefined, coalesce: boolean) =>
    useCombatStore.getState().updateEnemyPattern(enemyId, p.id, { [field]: v }, coalesce ? { coalesceKey: `pat-${p.id}-${field}` } : undefined);
  return (
    <div className="flex flex-col gap-1.5 border-t border-forge-700 pt-2" data-testid="pattern-v3-fields">
      <div className="label">Hit feel &amp; tracking (optional)</div>
      {V3_FIELDS.map((m) => {
        const value = p[m.field];
        const on = value !== undefined;
        return (
          <div key={m.field} className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2" title={m.help}>
            {/* 24×24 click area around the checkbox */}
            <label className="mb-0.5 flex h-6 w-6 cursor-pointer items-center justify-center">
              <input
                type="checkbox"
                className="accent-emerald-500"
                aria-label={`Enable ${m.label}`}
                checked={on}
                data-testid={`pattern-input-${m.field}-enabled`}
                onChange={(e) => set(m.field, e.target.checked ? Math.min(m.max(p), Math.max(m.min, m.initial(p))) : undefined, false)}
              />
            </label>
            <NumberField
              label={m.label}
              unit={m.unit}
              value={value ?? m.initial(p)}
              min={m.min}
              max={m.max(p)}
              step={m.step ?? 1}
              integer={m.integer}
              disabled={!on}
              testId={`pattern-input-${m.field}`}
              onChange={(v) => set(m.field, v, true)}
            />
          </div>
        );
      })}
    </div>
  );
}

// ----------------------------------------------------------------------------- editor

/** Attack-pattern list + visual timeline + inspector for the selected enemy (all edits undoable). */
export function EnemyPatternEditor() {
  const enemy = useCombatStore((s) => findEnemy(s.project, s.project.activeEnemyId) ?? s.project.enemies[0]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const liveId = useDuelStore((s) => s.hud?.enemy.pattern?.id ?? null);

  if (!enemy) {
    return (
      <section className="panel" data-testid="pattern-editor" aria-labelledby="pattern-editor-title">
        <div className="panel-header">
          <h3 id="pattern-editor-title">Attack Patterns</h3>
        </div>
        <p className="p-3 text-xs text-slate-400">This project has no enemy. Add one in the Balance Sim or load a preset.</p>
      </section>
    );
  }
  const patterns = enemy.patterns ?? [];
  const selected = patterns.find((p) => p.id === selectedId) ?? patterns[0] ?? null;
  const st = () => useCombatStore.getState();

  const add = () => {
    const id = st().addEnemyPattern(enemy.id);
    if (id) setSelectedId(id);
  };

  return (
    <section className="panel min-h-[280px] flex-1" data-testid="pattern-editor" aria-labelledby="pattern-editor-title">
      <div className="panel-header justify-between">
        <h3 id="pattern-editor-title">Attack Patterns · {patterns.length}</h3>
        <button type="button" className="btn btn-ghost h-6 px-1.5 normal-case" data-testid="btn-add-pattern" title="Add an attack pattern" onClick={add}>
          <Plus size={13} /> Add
        </button>
      </div>
      <div className="panel-body flex flex-col gap-3 p-2">
        {patterns.length === 0 ? (
          <FallbackPreview enemyId={enemy.id} onCreated={setSelectedId} />
        ) : (
          <ul className="flex flex-col gap-1" aria-label="Attack patterns">
            {patterns.map((p, i) => {
              const active = selected?.id === p.id;
              return (
                <li
                  key={p.id}
                  data-testid={`pattern-item-${p.id}`}
                  aria-selected={active}
                  className={`group rounded border px-2 py-1.5 ${active ? 'border-ember-500/60 bg-ember-500/10' : 'border-forge-700 bg-forge-850 hover:border-forge-500'}`}
                >
                  <div className="flex items-center gap-1">
                    <button type="button" className="min-w-0 flex-1 cursor-pointer text-left" onClick={() => setSelectedId(p.id)} title="Select pattern">
                      <div className="flex items-center gap-1.5">
                        {liveId === p.id && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" title="Running in the duel" />}
                        <span className="truncate text-xs font-medium text-slate-100">{p.name}</span>
                      </div>
                      <div className="num truncate text-[11px] text-forge-400">{patternSummary(p)}</div>
                    </button>
                    <div className="flex shrink-0 items-center opacity-70 group-hover:opacity-100">
                      <button type="button" className="btn btn-ghost btn-icon h-6 w-6" title="Move up" data-testid={`btn-pattern-up-${p.id}`} disabled={i === 0} onClick={() => st().reorderEnemyPattern(enemy.id, i, i - 1)}>
                        <ArrowUp size={12} />
                      </button>
                      <button type="button" className="btn btn-ghost btn-icon h-6 w-6" title="Move down" data-testid={`btn-pattern-down-${p.id}`} disabled={i === patterns.length - 1} onClick={() => st().reorderEnemyPattern(enemy.id, i, i + 1)}>
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon h-6 w-6"
                        title="Duplicate"
                        data-testid={`btn-duplicate-pattern-${p.id}`}
                        onClick={() => {
                          const id = st().duplicateEnemyPattern(enemy.id, p.id);
                          if (id) setSelectedId(id);
                        }}
                      >
                        <Copy size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon h-6 w-6 hover:text-red-300"
                        title="Delete pattern"
                        data-testid={`btn-delete-pattern-${p.id}`}
                        onClick={() => {
                          st().removeEnemyPattern(enemy.id, p.id);
                          if (selected?.id === p.id) setSelectedId(patterns[i + 1]?.id ?? patterns[i - 1]?.id ?? null);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  {(p.unguardable || p.phaseThresholdHpPct !== undefined) && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      <PatternBadges p={p} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {selected && (
          <div className="flex flex-col gap-3 border-t border-forge-700 pt-3" data-testid="pattern-detail" data-pattern-id={selected.id}>
            <div className="flex items-center justify-between">
              <span className="section-title">Frames · {selected.name}</span>
              <span className="num text-[11px] text-forge-400">{(selected.totalFrames / 60).toFixed(2)} s</span>
            </div>
            <PatternTimeline pattern={selected} enemyId={enemy.id} live />
            <PatternInspector enemyId={enemy.id} p={selected} />
          </div>
        )}
      </div>
    </section>
  );
}

function FallbackPreview({ enemyId, onCreated }: { enemyId: string; onCreated: (id: string) => void }) {
  const enemy = useCombatStore((s) => findEnemy(s.project, enemyId));
  if (!enemy) return null;
  const fb = deriveFallbackPattern(enemy);
  return (
    <div className="flex flex-col gap-2 rounded border border-dashed border-forge-600 p-2" data-testid="pattern-fallback">
      <p className="text-[11px] leading-snug text-slate-400">
        No authored patterns: the duel uses a fallback swing derived from the attack cadence ({enemy.attackCadenceSec}s) and damage ({enemy.attackDamage}).
      </p>
      <div className="text-xs text-slate-200">
        {fb.name} <span className="num text-[11px] text-forge-400">· {patternSummary(fb)}</span>
      </div>
      <PatternTimeline pattern={fb} />
      <button
        type="button"
        className="btn self-start"
        data-testid="btn-materialize-fallback"
        title="Create an editable pattern from the fallback"
        onClick={() => {
          const { id: _ignored, ...rest } = fb;
          void _ignored;
          const id = useCombatStore.getState().addEnemyPattern(enemyId, rest);
          if (id) onCreated(id);
        }}
      >
        <Wand2 size={13} /> Make editable
      </button>
    </div>
  );
}
