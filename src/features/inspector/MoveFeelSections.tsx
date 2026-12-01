import { useMemo, useState } from 'react';
import { Crosshair, Film, Hand, Link2, Link2Off, PauseCircle, Plus, Shrink, Swords, Trash2, Zap } from 'lucide-react';
import { HITSTOP_MODES, HITSTOP_MODE_META, HIT_REACTION_META, HIT_REACTION_TYPES, ROOT_MOTION_EASINGS, ROOT_MOTION_EASING_LABELS } from '../../lib/constants';
import { sourceDurationConsumed, validateAnimSpeed } from '../../lib/animWarp';
import { FEEL_LIMITS, LEGACY_INPUT_BUFFER_FRAMES } from '../../lib/feelDefaults';
import { useCombatStore } from '../../store/useCombatStore';
import type { HitReactionType, HitstopMode, MoveData, RootMotionEasing } from '../../types/combat';
import { useModelStore } from '../viewport3d/modelStore';
import { findFreeSegmentSlot, segmentBounds } from './inspectorLogic';
import { FeatureToggle, Field, Hint, MiniNumberInput, RangeInputs, Section, legibleOnDark, setSectionOpen } from './ui';

const st = () => useCombatStore.getState();
const L = FEEL_LIMITS;

/** Compact labeled number (MiniNumberInput inside a Field). */
function Num({
  label,
  unit,
  title,
  value,
  onChange,
  min,
  max,
  step = 1,
  integer = true,
  testId,
  disabled,
}: {
  label: string;
  unit?: string;
  title?: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  integer?: boolean;
  testId: string;
  disabled?: boolean;
}) {
  return (
    <Field label={label} unit={unit} title={title}>
      <MiniNumberInput
        ariaLabel={label}
        value={value}
        min={min}
        max={max}
        step={step}
        integer={integer}
        testId={testId}
        disabled={disabled}
        className="w-full"
        onChange={(v) => v !== null && onChange(v)}
      />
    </Field>
  );
}

// ----------------------------------------------------------------------------- hitstop

/** Attacker / victim hitstop, freeze vs slow, hit shake. Off = legacy `hitstopFrames` on both, freeze, no shake. */
export function HitstopSection({ move }: { move: MoveData }) {
  const hs = move.hitstop;
  const [linked, setLinked] = useState(() => !hs || hs.attackerFrames === hs.victimFrames);
  const key = (k: string) => ({ coalesceKey: `hitstop-${k}-${move.id}` });
  const setFrames = (side: 'attackerFrames' | 'victimFrames', v: number) =>
    st().setHitstop(move.id, linked ? { attackerFrames: v, victimFrames: v } : { [side]: v }, key('frames'));
  return (
    <Section
      title="Hitstop"
      icon={<PauseCircle className="h-3 w-3" />}
      testId="inspector-hitstop"
      persistKey="hitstop"
      defaultOpen={!!hs}
      right={
        <FeatureToggle
          on={!!hs}
          testId="toggle-hitstop"
          label="Authored hitstop"
          title={hs ? '끄기 = legacy (Core stats의 Hitstop 프레임을 양쪽에 freeze로 적용)' : '공격자/피격자 히트스톱을 따로 지정'}
          onChange={(on) => {
            setSectionOpen('hitstop', true);
            if (on) st().setHitstop(move.id);
            else st().clearHitstop(move.id);
          }}
        />
      }
    >
      {!hs ? (
        <Hint testId="hitstop-legacy-hint">
          Legacy: Core stats의 Hitstop <b className="text-slate-200">{move.hitstopFrames}f</b>를 공격자·피격자 모두 완전 정지(freeze),
          셰이크 없이 적용합니다. 켜면 그 값에서 시작해 양쪽을 따로 조절할 수 있습니다.
        </Hint>
      ) : (
        <>
          <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-1.5">
            <Num
              label="Attacker"
              unit="f"
              title="공격자가 멈춰 있는 프레임 (손맛: 내 칼이 박히는 느낌)"
              value={hs.attackerFrames}
              min={L.hitstopFrames.min}
              max={L.hitstopFrames.max}
              testId="input-hitstop-attacker"
              onChange={(v) => setFrames('attackerFrames', v)}
            />
            <button
              type="button"
              className={`btn btn-icon h-6 w-6 ${linked ? 'btn-active' : ''}`}
              aria-pressed={linked}
              title={linked ? '연결됨: 공격자 = 피격자 (클릭해서 분리)' : '분리됨 (클릭하면 공격자 값으로 맞춤)'}
              aria-label="Link attacker and victim hitstop"
              data-testid="btn-hitstop-link"
              onClick={() => {
                if (!linked && hs.attackerFrames !== hs.victimFrames) st().setHitstop(move.id, { victimFrames: hs.attackerFrames });
                setLinked(!linked);
              }}
            >
              {linked ? <Link2 className="h-3 w-3" /> : <Link2Off className="h-3 w-3" />}
            </button>
            <Num
              label="Victim"
              unit="f"
              title="피격자가 리액션 전에 멈춰 있는 프레임 (타격감: 상대가 맞고 굳는 느낌)"
              value={hs.victimFrames}
              min={L.hitstopFrames.min}
              max={L.hitstopFrames.max}
              testId="input-hitstop-victim"
              onChange={(v) => setFrames('victimFrames', v)}
            />
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <Field label="Mode" title={HITSTOP_MODE_META[hs.mode].description}>
              <select
                className="input h-6 w-full px-1 text-[11px]"
                aria-label="Hitstop mode"
                data-testid="select-hitstop-mode"
                value={hs.mode}
                onChange={(e) => st().setHitstop(move.id, { mode: e.target.value as HitstopMode })}
              >
                {HITSTOP_MODES.map((m) => (
                  <option key={m} value={m}>
                    {HITSTOP_MODE_META[m].label}
                  </option>
                ))}
              </select>
            </Field>
            <Num
              label="Slow scale"
              unit="×"
              title={hs.mode === 'slow' ? '히트스톱 동안의 재생 배속 (0.02–0.5)' : 'Slow 모드에서만 사용'}
              value={hs.slowScale}
              min={L.slowScale.min}
              max={L.slowScale.max}
              step={0.01}
              integer={false}
              disabled={hs.mode !== 'slow'}
              testId="input-hitstop-slowscale"
              onChange={(v) => st().setHitstop(move.id, { slowScale: v }, key('slow'))}
            />
            <Num
              label="Victim shake"
              unit="m"
              title="피격자 흔들림 최대 진폭 (히트스톱 동안 0으로 감쇠)"
              value={hs.shakeAmplitude}
              min={L.shakeAmplitude.min}
              max={L.shakeAmplitude.max}
              step={0.01}
              integer={false}
              testId="input-hitstop-shake"
              onChange={(v) => st().setHitstop(move.id, { shakeAmplitude: v }, key('shake'))}
            />
            <Num
              label="Attacker shake"
              unit="m"
              title="공격자 흔들림 최대 진폭 (보통 피격자보다 훨씬 작게)"
              value={hs.attackerShakeAmplitude}
              min={L.shakeAmplitude.min}
              max={L.shakeAmplitude.max}
              step={0.005}
              integer={false}
              testId="input-hitstop-attacker-shake"
              onChange={(v) => st().setHitstop(move.id, { attackerShakeAmplitude: v }, key('ashake'))}
            />
          </div>
        </>
      )}
    </Section>
  );
}

// ----------------------------------------------------------------------------- hit reaction

/** Victim reaction. Off = legacy (no authored stun; `knockback` impulse drives the dummy recoil; advantages unknown). */
export function HitReactionSection({ move }: { move: MoveData }) {
  const r = move.hitReaction;
  const key = (k: string) => ({ coalesceKey: `reaction-${k}-${move.id}` });
  return (
    <Section
      title="Hit reaction"
      icon={<Swords className="h-3 w-3" />}
      testId="inspector-hitreaction"
      persistKey="hitreaction"
      defaultOpen={!!r}
      right={
        <FeatureToggle
          on={!!r}
          testId="toggle-hitreaction"
          label="Authored hit reaction"
          title={r ? '끄기 = legacy (경직 없음, Knockback 임펄스로 반동)' : '피격 경직·넉백 곡선 지정 (유불리 계산이 가능해짐)'}
          onChange={(on) => {
            setSectionOpen('hitreaction', true);
            if (on) st().setHitReaction(move.id);
            else st().clearHitReaction(move.id);
          }}
        />
      }
    >
      {!r ? (
        <Hint testId="hitreaction-legacy-hint">
          Legacy: 경직(hitstun)이 지정되지 않아 유불리·콤보 판정은 “—”로 표시되고, 더미는 Core stats의 Knockback 임펄스로만 반동합니다.
        </Hint>
      ) : (
        <div className="@container">
          {/* 3 columns only when every label fits (narrow inspector: 2 columns, no cut-off labels) */}
          <div className="grid grid-cols-2 gap-1.5 @min-[17rem]:grid-cols-3">
            <Field label="Type" title={HIT_REACTION_META[r.type].description}>
              <select
                className="input h-6 w-full px-0.5 text-[11px]"
                aria-label="Reaction type"
                data-testid="select-reaction-type"
                value={r.type}
                style={{ color: legibleOnDark(HIT_REACTION_META[r.type].color) }}
                onChange={(e) => st().setHitReaction(move.id, { type: e.target.value as HitReactionType })}
              >
                {HIT_REACTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {HIT_REACTION_META[t].label}
                  </option>
                ))}
              </select>
            </Field>
            <Num
              label="Hitstun"
              unit="f"
              title="피격자 히트스톱이 끝난 뒤 행동 불가 프레임"
              value={r.hitstunFrames}
              min={L.hitstunFrames.min}
              max={L.hitstunFrames.max}
              testId="input-reaction-hitstun"
              onChange={(v) => st().setHitReaction(move.id, { hitstunFrames: v }, key('hitstun'))}
            />
            <Num
              label="Blockstun"
              unit="f"
              title="가드한 상대의 행동 불가 프레임"
              value={r.blockstunFrames}
              min={L.hitstunFrames.min}
              max={L.hitstunFrames.max}
              testId="input-reaction-blockstun"
              onChange={(v) => st().setHitReaction(move.id, { blockstunFrames: v }, key('blockstun'))}
            />
            <Num
              label="Knockback"
              unit="m"
              title="밀려나는 총 거리 (공격자 정면 방향)"
              value={r.knockbackMeters}
              min={L.knockbackMeters.min}
              max={L.knockbackMeters.max}
              step={0.05}
              integer={false}
              testId="input-reaction-kb-meters"
              onChange={(v) => st().setHitReaction(move.id, { knockbackMeters: v }, key('kbm'))}
            />
            <Num
              label="KB frames"
              unit="f"
              title="넉백 거리를 이동하는 프레임 수"
              value={r.knockbackFrames}
              min={L.knockbackFrames.min}
              max={L.knockbackFrames.max}
              testId="input-reaction-kb-frames"
              onChange={(v) => st().setHitReaction(move.id, { knockbackFrames: v }, key('kbf'))}
            />
            <Field label="KB easing" title="넉백 이동 곡선">
              <select
                className="input h-6 w-full px-0.5 text-[11px]"
                aria-label="Knockback easing"
                data-testid="select-reaction-kb-easing"
                value={r.knockbackEasing}
                onChange={(e) => st().setHitReaction(move.id, { knockbackEasing: e.target.value as RootMotionEasing })}
              >
                {ROOT_MOTION_EASINGS.map((e) => (
                  <option key={e} value={e}>
                    {ROOT_MOTION_EASING_LABELS[e]}
                  </option>
                ))}
              </select>
            </Field>
            {r.type === 'launch' && (
              <Num
                label="Launch"
                unit="m"
                title="띄우기 최고 높이 (경직 중간에 정점, 경직이 끝날 때 착지)"
                value={r.launchHeightMeters}
                min={L.launchHeightMeters.min}
                max={L.launchHeightMeters.max}
                step={0.05}
                integer={false}
                testId="input-reaction-launch"
                onChange={(v) => st().setHitReaction(move.id, { launchHeightMeters: v }, key('launch'))}
              />
            )}
            <Num
              label="Guard stam."
              unit="pt"
              title="가드한 상대의 스태미나 피해 (가드 안정성 적용 전). Duel Arena 전용: Studio 더미에는 스태미나가 없어 미리보기에 나타나지 않습니다."
              value={r.guardStaminaDamage}
              min={0}
              max={500}
              testId="input-reaction-guard-stamina"
              onChange={(v) => st().setHitReaction(move.id, { guardStaminaDamage: v }, key('gstam'))}
            />
          </div>
        </div>
      )}
    </Section>
  );
}

// ----------------------------------------------------------------------------- input buffer & charge

/** Input buffer (absent = legacy 10f) and hold-to-charge (absent = no charge). */
export function InputChargeSection({ move }: { move: MoveData }) {
  const buf = move.inputBufferFrames;
  const ch = move.charge;
  const last = Math.max(0, move.totalFrames - 1);
  const key = (k: string) => ({ coalesceKey: `charge-${k}-${move.id}` });
  return (
    <Section
      title="Input & charge"
      icon={<Hand className="h-3 w-3" />}
      testId="inspector-input"
      persistKey="input-charge"
      defaultOpen={buf !== undefined || !!ch}
    >
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Num
            label="Input buffer"
            unit="f"
            title={`다음 입력을 미리 기억하는 프레임 수. Legacy = ${LEGACY_INPUT_BUFFER_FRAMES}f 고정.`}
            value={buf ?? LEGACY_INPUT_BUFFER_FRAMES}
            min={L.inputBufferFrames.min}
            max={L.inputBufferFrames.max}
            disabled={buf === undefined}
            testId="input-input-buffer"
            onChange={(v) => st().setInputBuffer(move.id, v, { coalesceKey: `buffer-${move.id}` })}
          />
        </div>
        <FeatureToggle
          on={buf !== undefined}
          testId="toggle-input-buffer"
          label="Custom input buffer"
          title={buf !== undefined ? `끄기 = legacy ${LEGACY_INPUT_BUFFER_FRAMES}f` : '이 모션만의 입력 버퍼 지정'}
          onChange={(on) => st().setInputBuffer(move.id, on ? LEGACY_INPUT_BUFFER_FRAMES : null)}
        />
      </div>
      <div className="flex items-center gap-2 border-t border-forge-700/60 pt-2">
        <span className="section-title flex-1">Charge (hold)</span>
        <FeatureToggle
          on={!!ch}
          testId="toggle-charge"
          label="Charge (hold)"
          offLabel="Off"
          title={ch ? '끄기 = 차지 없음 (legacy)' : '버튼을 누르고 있으면 Hold frame에서 멈춰 차지'}
          onChange={(on) => (on ? st().setCharge(move.id, { holdFrame: Math.min(last, 8) }) : st().clearCharge(move.id))}
        />
      </div>
      {!ch ? (
        <Hint>차지 없음 (legacy). 켜면 입력을 누르고 있는 동안 Hold frame에서 정지하고, 오래 누를수록 피해/강인도 배율이 올라갑니다.</Hint>
      ) : (
        <div className="@container">
          {/* 3 columns only when every label fits (narrow inspector: 2 columns, no cut-off labels) */}
          <div className="grid grid-cols-2 gap-1.5 @min-[17rem]:grid-cols-3">
            <Num
              label="Hold frame"
              unit="f"
              title="누르고 있는 동안 멈추는 프레임"
              value={ch.holdFrame}
              min={0}
              max={last}
              testId="input-charge-hold-frame"
              onChange={(v) => st().setCharge(move.id, { holdFrame: v }, key('hold'))}
            />
            <Num
              label="Max hold"
              unit="f"
              title="최대 차지 프레임 (도달하면 자동 발동)"
              value={ch.maxHoldFrames}
              min={L.chargeHoldFrames.min}
              max={L.chargeHoldFrames.max}
              testId="input-charge-max-hold"
              onChange={(v) => st().setCharge(move.id, { maxHoldFrames: v }, key('max'))}
            />
            <Num
              label="Stamina/s"
              unit="pt"
              title="차지 중 초당 추가 스태미나 소모"
              value={ch.staminaPerSec}
              min={0}
              max={200}
              step={0.5}
              integer={false}
              testId="input-charge-stamina"
              onChange={(v) => st().setCharge(move.id, { staminaPerSec: v }, key('stam'))}
            />
            <Num
              label="Damage ×"
              unit="max"
              title="풀 차지 시 피해 배율 (1 = 차지 없음과 동일)"
              value={ch.damageScaleMax}
              min={L.chargeScale.min}
              max={L.chargeScale.max}
              step={0.05}
              integer={false}
              testId="input-charge-dmg-scale"
              onChange={(v) => st().setCharge(move.id, { damageScaleMax: v }, key('dmg'))}
            />
            <Num
              label="Poise ×"
              unit="max"
              title="풀 차지 시 강인도 피해 배율"
              value={ch.poiseScaleMax}
              min={L.chargeScale.min}
              max={L.chargeScale.max}
              step={0.05}
              integer={false}
              testId="input-charge-poise-scale"
              onChange={(v) => st().setCharge(move.id, { poiseScaleMax: v }, key('poise'))}
            />
          </div>
        </div>
      )}
    </Section>
  );
}

// ----------------------------------------------------------------------------- targeting & warp

/** Turn-toward-target (absent = no tracking) and motion warp (absent = authored root motion as is). */
export function TargetingSection({ move }: { move: MoveData }) {
  const t = move.targeting;
  const warp = t?.warp;
  const last = Math.max(0, move.totalFrames - 1);
  const key = (k: string) => ({ coalesceKey: `targeting-${k}-${move.id}` });
  return (
    <Section
      title="Targeting"
      icon={<Crosshair className="h-3 w-3" />}
      testId="inspector-targeting"
      persistKey="targeting"
      defaultOpen={!!t}
      right={
        <FeatureToggle
          on={!!t}
          testId="toggle-targeting"
          label="Targeting"
          offLabel="Off"
          title={t ? '끄기 = 추적 없음 (legacy, 루트 모션 그대로)' : '공격 중 타깃 방향으로 회전 (에임 어시스트)'}
          onChange={(on) => {
            setSectionOpen('targeting', true);
            if (on) st().setTargeting(move.id, { trackUntilFrame: Math.min(last, 10) });
            else st().clearTargeting(move.id);
          }}
        />
      }
    >
      {!t ? (
        <Hint>추적 없음 (legacy): 루트 모션을 그대로 재생합니다. 켜면 지정 프레임까지 타깃 쪽으로 회전하고, 모션 워프로 전진 거리를 맞출 수 있습니다.</Hint>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            <Num
              label="Turn rate"
              unit="°/s"
              title="추적 중 최대 회전 속도"
              value={t.turnRateDegPerSec}
              min={L.turnRateDegPerSec.min}
              max={L.turnRateDegPerSec.max}
              step={10}
              testId="input-target-turnrate"
              onChange={(v) => st().setTargeting(move.id, { turnRateDegPerSec: v }, key('turn'))}
            />
            <Num
              label="Track until"
              unit="f"
              title="이 프레임까지(포함) 타깃을 향해 회전. 보통 Active 직전까지."
              value={t.trackUntilFrame}
              min={0}
              max={last}
              testId="input-target-track-until"
              onChange={(v) => st().setTargeting(move.id, { trackUntilFrame: v }, key('track'))}
            />
          </div>
          <div className="flex items-center gap-2 border-t border-forge-700/60 pt-2">
            <span className="section-title flex-1">Motion warp</span>
            <FeatureToggle
              on={!!warp}
              testId="toggle-warp"
              label="Motion warp"
              offLabel="Off"
              title={warp ? '끄기 = 루트 모션 전진 거리 그대로' : '타깃 거리에 맞춰 전진 루트 모션을 늘이거나 줄임'}
              onChange={(on) =>
                on
                  ? st().setTargetingWarp(move.id, { startFrame: 0, endFrame: Math.min(last, 12) })
                  : st().clearTargetingWarp(move.id)
              }
            />
          </div>
          {warp ? (
            <>
              <div className="flex items-center gap-1.5">
                <span className="label w-12 shrink-0">Frames</span>
                <RangeInputs
                  label="Warp"
                  range={warp}
                  totalFrames={move.totalFrames}
                  startTestId="input-warp-start"
                  endTestId="input-warp-end"
                  onChange={(r) => st().setTargetingWarp(move.id, r, key('warp-range'))}
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <Num
                  label="Max range"
                  unit="m"
                  title="타깃이 이 거리 안에 있을 때만 워프"
                  value={warp.maxMeters}
                  min={L.warpMeters.min}
                  max={L.warpMeters.max}
                  step={0.1}
                  integer={false}
                  testId="input-warp-max"
                  onChange={(v) => st().setTargetingWarp(move.id, { maxMeters: v }, key('warp-max'))}
                />
                <Num
                  label="Stop dist."
                  unit="m"
                  title="워프 후 타깃과 남길 거리"
                  value={warp.stopDistance}
                  min={L.warpMeters.min}
                  max={L.warpMeters.max}
                  step={0.05}
                  integer={false}
                  testId="input-warp-stop"
                  onChange={(v) => st().setTargetingWarp(move.id, { stopDistance: v }, key('warp-stop'))}
                />
              </div>
            </>
          ) : (
            <Hint>워프 없음: 전진 루트 모션을 그대로 사용합니다.</Hint>
          )}
        </>
      )}
    </Section>
  );
}

// ----------------------------------------------------------------------------- hurtbox windows

/** Low-profile / reshaped hurtbox frames of the performer (empty = legacy, body unchanged). */
export function HurtboxWindowsSection({ move }: { move: MoveData }) {
  const list = move.hurtboxWindows ?? [];
  const selectedId = useCombatStore((s) => s.selectedHurtboxWindowId);
  return (
    <Section
      title={`Hurtbox windows (${list.length})`}
      icon={<Shrink className="h-3 w-3" />}
      testId="inspector-hurtbox-windows"
      persistKey="hurtbox-windows"
      defaultOpen={list.length > 0}
      right={
        <button
          className="btn h-6 px-2"
          data-testid="btn-add-hurtbox-window"
          title="플레이헤드 위치에 낮은 자세 구간 추가 (12f, 높이 ×0.5)"
          onClick={() => st().addHurtboxWindow(move.id)}
        >
          <Plus className="h-3 w-3" /> Add
        </button>
      }
    >
      {list.length === 0 ? (
        <Hint>없음 (legacy): 피격 판정이 모션 내내 그대로입니다. 숙이기·슬라이딩처럼 판정이 작아지는 구간을 추가하세요.</Hint>
      ) : (
        <ul className="space-y-1">
          {list.map((w) => {
            const sel = w.id === selectedId;
            return (
              <li
                key={w.id}
                data-testid={`hurtbox-window-item-${w.id}`}
                aria-selected={sel}
                onClick={() => st().selectHurtboxWindow(w.id)}
                className={`cursor-pointer space-y-1 rounded border px-1.5 py-1 ${
                  sel ? 'border-ember-500/60 bg-ember-500/10' : 'border-forge-700/60 hover:bg-forge-800'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span className="w-6 shrink-0 font-mono text-[10px] text-sky-300">LP</span>
                  <RangeInputs
                    label="Hurtbox window"
                    range={w}
                    totalFrames={move.totalFrames}
                    startTestId={`hurtbox-window-start-${w.id}`}
                    endTestId={`hurtbox-window-end-${w.id}`}
                    onChange={(r) => st().updateHurtboxWindow(move.id, w.id, r, { coalesceKey: `hbw-range-${w.id}` })}
                  />
                  <span className="num ml-auto text-[10px] text-forge-300">{w.endFrame - w.startFrame + 1}f</span>
                  <button
                    className="btn btn-ghost btn-icon h-6 w-6 hover:text-red-300"
                    title="구간 삭제"
                    aria-label="Delete hurtbox window"
                    data-testid={`btn-delete-hurtbox-window-${w.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      st().removeHurtboxWindow(move.id, w.id);
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 pl-[30px]">
                  <Num
                    label="Height ×"
                    title="피격 판정 높이 배율 (0.5 = 상단 공격을 피하는 낮은 자세)"
                    value={w.heightScale}
                    min={L.hurtboxScale.min}
                    max={L.hurtboxScale.max}
                    step={0.05}
                    integer={false}
                    testId={`hurtbox-window-height-${w.id}`}
                    onChange={(v) => st().updateHurtboxWindow(move.id, w.id, { heightScale: v }, { coalesceKey: `hbw-h-${w.id}` })}
                  />
                  <Num
                    label="Radius ×"
                    title="피격 판정 반경/폭 배율"
                    value={w.radiusScale}
                    min={L.hurtboxScale.min}
                    max={L.hurtboxScale.max}
                    step={0.05}
                    integer={false}
                    testId={`hurtbox-window-radius-${w.id}`}
                    onChange={(v) => st().updateHurtboxWindow(move.id, w.id, { radiusScale: v }, { coalesceKey: `hbw-r-${w.id}` })}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

// ----------------------------------------------------------------------------- anim speed & clip binding

/** Animation play-rate segments (no overlaps) + which clip of the loaded rig this move previews. */
export function AnimSpeedSection({ move }: { move: MoveData }) {
  const list = useMemo(() => [...(move.animSpeed ?? [])].sort((a, b) => a.startFrame - b.startFrame), [move.animSpeed]);
  const selectedId = useCombatStore((s) => s.selectedAnimSpeedId);
  const issues = useMemo(() => validateAnimSpeed(move), [move]);
  const add = () => {
    const slot = findFreeSegmentSlot(list, st().currentFrame, 8, move.totalFrames);
    if (slot) st().addAnimSpeedSegment(move.id, slot);
  };
  const canAdd = !!findFreeSegmentSlot(list, 0, 1, move.totalFrames);
  return (
    <Section
      title={`Anim speed (${list.length})`}
      icon={<Zap className="h-3 w-3" />}
      testId="inspector-anim-speed"
      persistKey="anim-speed"
      defaultOpen={list.length > 0 || !!move.clipBinding}
      right={
        <button
          className="btn h-6 px-2"
          data-testid="btn-add-anim-speed"
          disabled={!canAdd}
          title={canAdd ? '플레이헤드 위치(겹치지 않는 빈 구간)에 재생 속도 구간 추가 (×0.5)' : '빈 프레임이 없습니다 (구간은 겹칠 수 없음)'}
          onClick={add}
        >
          <Plus className="h-3 w-3" /> Add
        </button>
      }
    >
      {list.length === 0 ? (
        <Hint>없음 (legacy): 애니메이션을 원래 속도(×1)로 재생합니다. 선딜을 늘이거나 휘두르기를 빠르게 하려면 구간을 추가하세요. 게임플레이 프레임은 바뀌지 않습니다.</Hint>
      ) : (
        <ul className="space-y-1">
          {list.map((seg) => {
            const sel = seg.id === selectedId;
            const b = segmentBounds(list, seg.id, move.totalFrames);
            return (
              <li
                key={seg.id}
                data-testid={`anim-speed-item-${seg.id}`}
                aria-selected={sel}
                onClick={() => st().selectAnimSpeed(seg.id)}
                className={`flex cursor-pointer items-center gap-1.5 rounded border px-1.5 py-1 ${
                  sel ? 'border-ember-500/60 bg-ember-500/10' : 'border-forge-700/60 hover:bg-forge-800'
                }`}
              >
                <span className="w-6 shrink-0 font-mono text-[10px] text-amber-300">AS</span>
                <RangeInputs
                  label="Anim speed"
                  range={seg}
                  totalFrames={move.totalFrames}
                  bounds={b ?? undefined}
                  startTestId={`anim-speed-start-${seg.id}`}
                  endTestId={`anim-speed-end-${seg.id}`}
                  onChange={(r) => st().updateAnimSpeedSegment(move.id, seg.id, r, { coalesceKey: `as-range-${seg.id}` })}
                />
                <span className="text-[10px] text-forge-400">×</span>
                <MiniNumberInput
                  ariaLabel="Anim rate"
                  testId={`anim-speed-rate-${seg.id}`}
                  title="재생 배속 (0.1–4, 1 = 원래 속도)"
                  value={seg.rate}
                  min={L.animRate.min}
                  max={L.animRate.max}
                  step={0.05}
                  integer={false}
                  className="w-14"
                  onChange={(v) => v !== null && st().updateAnimSpeedSegment(move.id, seg.id, { rate: v }, { coalesceKey: `as-rate-${seg.id}` })}
                />
                <button
                  className="btn btn-ghost btn-icon ml-auto h-6 w-6 hover:text-red-300"
                  title="구간 삭제"
                  aria-label="Delete anim speed segment"
                  data-testid={`btn-delete-anim-speed-${seg.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    st().removeAnimSpeedSegment(move.id, seg.id);
                  }}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {issues.length > 0 && (
        <div className="rounded border border-amber-700/60 bg-amber-950/30 px-2 py-1 text-[10.5px] text-amber-200" data-testid="anim-speed-issues">
          {issues.map((i, n) => (
            <div key={n}>{i.message}</div>
          ))}
        </div>
      )}
      <ClipBindingEditor move={move} />
    </Section>
  );
}

/** Clip of the loaded rig (read-only model store) previewed for this move; absent = viewport's own clip choice. */
function ClipBindingEditor({ move }: { move: MoveData }) {
  const clips = useModelStore((s) => s.model?.clips);
  const names = useMemo(() => (clips ?? []).map((c) => c.name).filter(Boolean), [clips]);
  const b = move.clipBinding;
  const clip = clips?.find((c) => c.name === b?.clipName);
  const consumed = sourceDurationConsumed(move);
  return (
    <div className="space-y-1 border-t border-forge-700/60 pt-2" data-testid="clip-binding">
      <div className="flex items-center gap-1.5">
        <Film className="h-3 w-3 text-forge-300" />
        <span className="section-title flex-1">Clip binding</span>
        {b && (
          <button
            className="btn btn-ghost h-6 px-1.5 text-[11px]"
            data-testid="btn-clear-clip-binding"
            title="바인딩 해제 (legacy: 뷰포트에서 고른 클립 사용)"
            onClick={() => st().clearClipBinding(move.id)}
          >
            Unbind
          </button>
        )}
      </div>
      <div className="grid grid-cols-[1fr_72px] gap-1.5">
        <Field label="Clip" title="불러온 GLB 리그의 애니메이션 클립. 비우면 뷰포트 툴바에서 고른 클립을 사용합니다.">
          <select
            className="input h-6 w-full px-1 text-[11px]"
            aria-label="Bound clip"
            data-testid="select-clip-binding"
            value={b?.clipName ?? ''}
            onChange={(e) =>
              st().setClipBinding(move.id, e.target.value ? { clipName: e.target.value, startTimeSec: b?.startTimeSec } : null)
            }
          >
            <option value="">{names.length ? '(none)' : '(모델 없음)'}</option>
            {b && !names.includes(b.clipName) && <option value={b.clipName}>{b.clipName} (미로드)</option>}
            {names.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Start" unit="s" title="무브 프레임 0에 보여줄 클립 시간 (초)">
          <MiniNumberInput
            ariaLabel="Clip start time"
            testId="input-clip-start"
            value={b?.startTimeSec ?? null}
            allowEmpty
            placeholder="0"
            min={0}
            max={600}
            step={0.01}
            integer={false}
            disabled={!b}
            className="w-full"
            onChange={(v) =>
              b && st().setClipBinding(move.id, { clipName: b.clipName, startTimeSec: v ?? undefined }, { coalesceKey: `clip-start-${move.id}` })
            }
          />
        </Field>
      </div>
      <Hint>
        {b
          ? `이 모션은 클립 시간 ${(b.startTimeSec ?? 0).toFixed(2)}s부터 ${consumed.toFixed(2)}s 분량을 재생${clip ? ` (클립 길이 ${clip.duration.toFixed(2)}s)` : ''}.`
          : names.length
            ? '바인딩 없음 (legacy): 뷰포트에서 선택한 클립을 그대로 씁니다.'
            : 'GLB 모델을 뷰포트에 불러오면 클립을 이 모션에 고정할 수 있습니다.'}
      </Hint>
    </div>
  );
}
