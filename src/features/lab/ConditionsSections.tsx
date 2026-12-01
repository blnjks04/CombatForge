import { RotateCcw } from 'lucide-react';
import { NumberField } from '../../components/ui/NumberField';
import { PREVIEW_FPS_OPTIONS, type PreviewFps } from '../../lib/constants';
import { notify } from '../../lib/notify';
import { type DuelEnemyCount, LAB_LIMITS, createDefaultLabData, useLabStore } from '../../store/useLabStore';
import { Help, Segmented, Setting, Switch } from './labUi';
import { framesToMs } from './labMetrics';

/** Restores every test condition, dummy, duel and display setting (snapshots / compare are kept). */
export function resetTestConditions(): void {
  const d = createDefaultLabData();
  const s = useLabStore.getState();
  s.setPreviewFps(d.previewFps);
  s.setFrameDropPct(d.frameDropPct);
  s.setInputLatencyFrames(d.inputLatencyFrames);
  s.setSweepHits(d.sweepHits);
  s.setHitstopPlayback(d.hitstopPlayback);
  s.setHumanReactionFrames(d.humanReactionFrames);
  s.setDummy(d.dummy);
  s.setDuelOptions(d.duel);
  s.setDisplay({ showHurtboxes: d.showHurtboxes, showSpeedGraph: d.showSpeedGraph, showGhost: d.showGhost });
}

export function ConditionsSection() {
  const fps = useLabStore((s) => s.previewFps);
  const drop = useLabStore((s) => s.frameDropPct);
  const latency = useLabStore((s) => s.inputLatencyFrames);
  const sweep = useLabStore((s) => s.sweepHits);
  const hitstop = useLabStore((s) => s.hitstopPlayback);
  const reaction = useLabStore((s) => s.humanReactionFrames);
  const lab = useLabStore.getState;
  const L = LAB_LIMITS;

  return (
    <div className="space-y-2" data-testid="lab-section-conditions">
      <div className="flex items-center gap-2">
        <Help>지금 플레이하는 환경을 흉내냅니다. 프로젝트 데이터가 아니라 이 브라우저에만 저장됩니다 (Undo 대상 아님).</Help>
        <button
          type="button"
          className="btn h-6 shrink-0 px-2 text-[11px]"
          data-testid="lab-reset-conditions"
          title="테스트 조건 · 더미 · 대결 · 표시 설정을 기본값으로"
          onClick={() => {
            resetTestConditions();
            notify('info', '테스트 조건을 기본값으로 되돌렸습니다');
          }}
        >
          <RotateCcw className="h-3 w-3" /> Reset
        </button>
      </div>

      <Setting
        title="Preview fps"
        scopes={['Studio', 'Duel']}
        help="게임이 30 / 20 fps로 돌 때를 흉내냅니다. 재생과 판정이 그 틱에서만 일어나 짧은 판정이 빠질 수 있습니다."
      >
        <Segmented<PreviewFps>
          label="Preview fps"
          testIdPrefix="lab-fps"
          value={fps}
          onChange={(v) => lab().setPreviewFps(v)}
          options={PREVIEW_FPS_OPTIONS.map((v) => ({ value: v, label: `${v} fps` }))}
        />
      </Setting>

      <Setting title="Frame drop" scopes={['Studio', 'Duel']} help="재생 중 이 비율만큼 틱을 건너뜁니다 (렉·프레임 드랍 상황에서 타이밍이 버티는지).">
        <NumberField label="Dropped ticks" unit="%" value={drop} min={L.frameDropPct.min} max={L.frameDropPct.max} step={1} slider integer onChange={(v) => lab().setFrameDropPct(v)} testId="lab-frame-drop" />
      </Setting>

      <Setting
        title="Input latency"
        scopes={['Duel', 'Viewport']}
        right={<span className="num text-[11px] text-ember-300" data-testid="lab-input-latency-ms">{framesToMs(latency)} ms</span>}
        help="입력이 게임에 닿기까지의 지연. Duel 입력 처리에 더해지고 Studio HUD의 반응 프레임에 함께 표시됩니다."
      >
        <NumberField label="Latency" unit="f" value={latency} min={L.inputLatencyFrames.min} max={L.inputLatencyFrames.max} slider integer onChange={(v) => lab().setInputLatencyFrames(v)} testId="lab-input-latency" />
      </Setting>

      <Setting
        title="Sweep hits"
        scopes={['Studio', 'Duel']}
        right={<Switch checked={sweep} onChange={(v) => lab().setSweepHits(v)} testId="lab-sweep" label="Sweep hits" />}
        help="켜면 틱 사이를 보간해 판정을 검사합니다. 끄면 틱 프레임만 검사해 빠른 휘두르기가 상대를 통과할 수 있습니다."
      />

      <Setting
        title="Hitstop playback"
        scopes={['Studio']}
        right={<Switch checked={hitstop} onChange={(v) => lab().setHitstopPlayback(v)} testId="lab-hitstop-playback" label="Hitstop playback" />}
        help="끄면 Studio 재생이 히트스톱·슬로모 없이 프레임 데이터만 그대로 재생합니다 (순수 프레임 검토)."
      />

      <Setting
        title="Human reaction"
        scopes={['Inspector', 'Sim']}
        right={<span className="num text-[11px] text-ember-300" data-testid="lab-human-reaction-ms">{framesToMs(reaction)} ms</span>}
        help="히트 확인 기준 반응 시간. 인스펙터 배지, 체크리스트, Balance Sim의 '히트 확인 OK / 너무 짧음' 판정에 쓰입니다."
      >
        <NumberField label="Reaction" unit="f" value={reaction} min={L.humanReactionFrames.min} max={L.humanReactionFrames.max} slider integer onChange={(v) => lab().setHumanReactionFrames(v)} testId="lab-human-reaction" />
      </Setting>
    </div>
  );
}

export function DummySection() {
  const dummy = useLabStore((s) => s.dummy);
  const lab = useLabStore.getState;
  const L = LAB_LIMITS;
  return (
    <div className="space-y-2" data-testid="lab-section-dummy">
      <Help>Studio 뷰포트의 연습용 더미 배치와 행동. 판정·추적·모션 워프 미리보기가 이 위치를 기준으로 계산됩니다.</Help>
      <Setting title="Distance" scopes={['Studio']} help="플레이어 루트에서 더미까지 앞쪽(+Z) 거리. 기본 1.6 m.">
        <NumberField label="Distance" unit="m" value={dummy.distance} min={L.dummyDistance.min} max={L.dummyDistance.max} step={0.05} slider onChange={(v) => lab().setDummy({ distance: v })} testId="lab-dummy-distance" />
      </Setting>
      <Setting title="Lateral offset" scopes={['Studio']} help="+ = 플레이어 오른쪽. 옆으로 비켜 선 적에게 판정·추적이 닿는지 확인합니다.">
        <NumberField label="Lateral" unit="m" value={dummy.lateralOffset} min={L.dummyLateralOffset.min} max={L.dummyLateralOffset.max} step={0.05} slider onChange={(v) => lab().setDummy({ lateralOffset: v })} testId="lab-dummy-lateral" />
      </Setting>
      <Setting title="Behaviour" scopes={['Studio']} help="guard면 더미가 막습니다: 블록 경직·가드 자세, on_block 큐와 캔슬 조건이 재생됩니다.">
        <Segmented
          label="Dummy behaviour"
          testIdPrefix="lab-dummy-behavior"
          value={dummy.behavior}
          onChange={(v) => lab().setDummy({ behavior: v })}
          options={[
            { value: 'idle', label: 'Idle' },
            { value: 'guard', label: 'Guard' },
          ]}
        />
      </Setting>
    </div>
  );
}

export function DuelSection() {
  const duel = useLabStore((s) => s.duel);
  const lab = useLabStore.getState;
  return (
    <div className="space-y-2" data-testid="lab-section-duel">
      <Help>Duel Arena 훈련 옵션. 다음 판부터 (Hot apply가 켜져 있으면 진행 중인 판에도) 적용됩니다.</Help>
      <Setting
        title="Enemy count"
        scopes={['Duel']}
        testId="lab-duel-enemy-count"
        help="같은 적을 N명 복제해 1:N으로 싸웁니다. 리커버리·캔슬·넓은 판정·히트스톱·가드가 여러 명의 압박에서도 버티는지 확인합니다 (판 리셋 시 적용, Q로 타겟 전환)."
      >
        <Segmented<DuelEnemyCount>
          label="Enemy count"
          testIdPrefix="lab-duel-enemy-count"
          value={duel.enemyCount}
          onChange={(v) => lab().setDuelOptions({ enemyCount: v })}
          options={[
            { value: 1, label: '1:1' },
            { value: 2, label: '1:2' },
            { value: 3, label: '1:3' },
          ]}
        />
      </Setting>
      <Setting
        title="Passive enemy"
        scopes={['Duel']}
        right={<Switch checked={duel.passiveEnemy} onChange={(v) => lab().setDuelOptions({ passiveEnemy: v })} testId="lab-duel-passive" label="Passive enemy" />}
        help="적이 공격하지 않습니다. 콤보·캔슬 타이밍만 반복 연습할 때."
      />
      <Setting
        title="Infinite HP"
        scopes={['Duel']}
        right={<Switch checked={duel.infiniteHp} onChange={(v) => lab().setDuelOptions({ infiniteHp: v })} testId="lab-duel-infinite-hp" label="Infinite HP" />}
        help="양쪽 체력이 1 아래로 내려가지 않아 판이 끝나지 않습니다."
      />
      <Setting
        title="Hot apply"
        scopes={['Duel']}
        right={<Switch checked={duel.hotApply} onChange={(v) => lab().setDuelOptions({ hotApply: v })} testId="lab-duel-hot-apply" label="Hot apply" />}
        help="무브·적 데이터를 고치면 리셋 없이 진행 중인 대결에 바로 반영합니다 (가능한 경우)."
      />
    </div>
  );
}

export function DisplaySection() {
  const hurt = useLabStore((s) => s.showHurtboxes);
  const speed = useLabStore((s) => s.showSpeedGraph);
  const ghost = useLabStore((s) => s.showGhost);
  const compare = useLabStore((s) => s.compare);
  const lab = useLabStore.getState;
  return (
    <div className="space-y-2" data-testid="lab-section-display">
      <Setting
        title="Hurtboxes"
        scopes={['Viewport']}
        right={<Switch checked={hurt} onChange={(v) => lab().setDisplay({ showHurtboxes: v })} testId="lab-show-hurtboxes" label="Show hurtboxes" />}
        help="Studio 뷰포트에 플레이어·더미의 피격 판정(허트박스)을 그립니다."
      />
      <Setting
        title="Speed graph"
        scopes={['Timeline']}
        right={<Switch checked={speed} onChange={(v) => lab().setDisplay({ showSpeedGraph: v })} testId="lab-show-speed-graph" label="Show speed graph" />}
        help="타임라인에 무기 끝 속도 그래프 레인을 표시합니다. 판정 프레임이 가장 빠른 구간에 있는지 봅니다."
      />
      <Setting
        title="A/B ghost"
        scopes={['Timeline']}
        right={<Switch checked={ghost} onChange={(v) => lab().setDisplay({ showGhost: v })} testId="lab-show-ghost" label="Show A/B ghost" />}
        help={compare ? '비교 중인 스냅샷의 윈도우를 타임라인에 윤곽으로 겹쳐 그립니다.' : '비교 대상 스냅샷이 있을 때만 그려집니다 (A/B 탭에서 Compare).'}
      />
    </div>
  );
}
