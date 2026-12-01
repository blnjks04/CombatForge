import { Accessibility, RotateCcw } from 'lucide-react';
import type { FeelOptions } from '../../types/combat';
import { NumberField } from '../../components/ui/NumberField';
import { FEEL_LIMITS } from '../../lib/feelDefaults';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { useCombatStore } from '../../store/useCombatStore';
import { COMFORT_FEEL, feelPresetState } from './labMetrics';
import { Help, Setting } from './labUi';

const FIELDS: readonly { key: keyof FeelOptions; label: string; help: string }[] = [
  { key: 'shakeScale', label: 'Camera shake', help: '카메라 흔들림·히트 셰이크·FOV 킥 세기.' },
  { key: 'flashScale', label: 'Flash', help: '피격 플래시·화면 플래시 밝기 (광과민 주의).' },
  { key: 'hitstopScale', label: 'Hitstop', help: '모든 히트스톱 길이 배율 (0 = 멈춤 없음).' },
  { key: 'rumbleScale', label: 'Rumble', help: '컨트롤러 진동 세기.' },
  { key: 'slowMoScale', label: 'Slow-mo', help: '슬로모 큐 강도 (0 = 슬로모 끔).' },
];

/** Project-wide feedback multipliers (project.feelOptions, undoable). */
export function FeelOptionsSection() {
  const raw = useCombatStore((s) => s.project.feelOptions);
  const feel = resolveFeelOptions({ feelOptions: raw });
  const state = feelPresetState(raw);
  const L = FEEL_LIMITS.feelScale;
  const st = useCombatStore.getState;

  return (
    <div className="space-y-2" data-testid="lab-section-feel">
      <Help>
        프로젝트 전체 피드백 배율 (프로젝트 파일에 저장, Ctrl+Z 가능). 출시할 게임이라면 이 값들을 <b>접근성 옵션</b>으로 플레이어에게
        열어 두세요 — 흔들림·플래시에 민감한 사람이 있습니다.
      </Help>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="badge" data-testid="lab-feel-status" data-state={state}>
          {state === 'authored' ? 'As authored' : state === 'comfort' ? 'Comfort' : 'Custom'}
        </span>
        <button
          type="button"
          className="btn ml-auto h-6 px-2 text-[11px]"
          data-testid="lab-feel-reset"
          disabled={state === 'authored'}
          title="모든 배율을 1로 (작성한 그대로)"
          onClick={() => st().clearFeelOptions()}
        >
          <RotateCcw className="h-3 w-3" /> As authored
        </button>
        <button
          type="button"
          className={`btn h-6 px-2 text-[11px] ${state === 'comfort' ? 'btn-active' : ''}`}
          data-testid="lab-feel-comfort"
          title={`흔들림 ×${COMFORT_FEEL.shakeScale}, 플래시 ×${COMFORT_FEEL.flashScale}, 슬로모 끔`}
          onClick={() => st().setFeelOptions({ ...COMFORT_FEEL })}
        >
          <Accessibility className="h-3 w-3" /> Comfort preset
        </button>
      </div>
      {FIELDS.map((f) => (
        <Setting key={f.key} title={f.label} scopes={['Studio', 'Duel']} help={f.help}>
          <NumberField
            label={`${f.label} scale`}
            unit="×"
            value={feel[f.key]}
            min={L.min}
            max={L.max}
            step={0.05}
            slider
            onChange={(v) => st().setFeelOptions({ [f.key]: Math.round(v * 100) / 100 }, { coalesceKey: `lab-feel-${f.key}` })}
            testId={`lab-feel-${f.key}`}
          />
        </Setting>
      ))}
    </div>
  );
}
