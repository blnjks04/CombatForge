import { Fragment, useMemo } from 'react';
import { WINDOW_TYPE_META } from '../../lib/constants';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { getStudioContacts, hasContactProvider } from '../../store/studioBridge';
import { useStudioBridgeVersion } from '../timeline/useStudioBridgeVersion';
import type { EnemyProfile, MoveData, PlayerStats } from '../../types/combat';
import {
  computeFeelSummary,
  computeMoveSummary,
  describeContactBasis,
  fmt,
  formatAdvantage,
  formatCancelPoints,
  formatContactFrames,
  resolveContactBasis,
  type FeelSummary,
} from './inspectorLogic';

function Tile({
  label,
  value,
  sub,
  color,
  testId,
  title,
  wide = false,
  data,
}: {
  label: string;
  value: string;
  sub?: string;
  color: string;
  testId?: string;
  title?: string;
  wide?: boolean;
  data?: Record<string, string>;
}) {
  return (
    <div
      className={`min-w-0 rounded border border-forge-700 bg-forge-850 py-1 pr-1.5 pl-2 ${wide ? 'col-span-2' : ''}`}
      style={{ borderLeft: `3px solid ${color}` }}
      data-testid={testId}
      title={title}
      {...data}
    >
      {/* label and sub-text wrap in a narrow inspector instead of being cut off ("Hyper a…", "−9 cancel…") */}
      <div className="text-[11px] leading-tight font-semibold tracking-wide break-words text-forge-300 uppercase">
        {/* break opportunity after "/" so "Dmg/Stamina" wraps as "Dmg/ Stamina", not "Dmg/Stam ina" */}
        {label.split('/').map((part, i) => (
          <Fragment key={i}>
            {i > 0 && (
              <>
                /<wbr />
              </>
            )}
            {part}
          </Fragment>
        ))}
      </div>
      <div className="num flex flex-wrap items-baseline gap-x-1 text-[12px] leading-tight font-semibold text-slate-100">
        <span className="min-w-0 break-words">{value}</span>
        {sub && <span className="text-[11px] font-medium text-forge-300">{sub}</span>}
      </div>
    </div>
  );
}

/** Live-updating key numbers of the active move. */
export function SummaryBadges({
  move,
  enemy,
  player,
}: {
  move: MoveData;
  enemy?: EnemyProfile;
  player: PlayerStats;
}) {
  const s = computeMoveSummary(move, { enemy, player });
  const M = WINDOW_TYPE_META;
  return (
    <div className="grid grid-cols-3 gap-1 px-2 pt-2 pb-2" data-testid="summary-badges">
      <Tile
        label="Total"
        value={`${s.totalFrames}f`}
        sub={`${s.totalSeconds.toFixed(2)}s`}
        color="#fb923c"
        testId="badge-total-time"
        title="전체 길이 (프레임 · 초)"
      />
      <Tile
        label="Startup"
        value={s.startupFrames === null ? '—' : `${s.startupFrames}f`}
        sub={s.startupFrames === null ? undefined : `${fmt((s.startupFrames / move.fps) * 1000, 0)}ms`}
        color={M.startup.color}
        title="첫 Active 프레임 (선딜 길이)"
      />
      <Tile
        label="Active"
        value={`${s.activeFrames}f`}
        sub={`${fmt(s.activeMs, 0)}ms`}
        color={M.active.color}
        testId="badge-active-duration"
        title="판정 프레임 수 (중복 제외)"
      />
      <Tile
        label="Earliest cancel"
        value={formatCancelPoints(s)}
        color={M.attack_cancel.color}
        testId="badge-cancel-frame"
        title="공격 캔슬 / 회피 캔슬 시작 프레임"
        wide
      />
      <Tile
        label="Stamina/s"
        value={fmt(s.staminaPerSecond, 1)}
        sub={`${fmt(move.staminaCost, 1)} st`}
        color="#22c55e"
        testId="badge-stamina-per-sec"
        title="스태미나 소모 / 전체 시간(초)"
      />
      <Tile
        label={enemy ? `Dmg vs ${enemy.name}` : 'Damage'}
        value={fmt(s.damage, 1)}
        sub={`${s.hits} hit${s.hits === 1 ? '' : 's'}`}
        color={M.active.color}
        title="모든 히트박스 적중 시 총 피해 (공격력·방어력 반영)"
        wide
      />
      <Tile
        label="Dmg/Stamina"
        value={s.damagePerStamina === null ? '—' : fmt(s.damagePerStamina, 2)}
        color="#38bdf8"
        title="스태미나 1당 피해"
      />
      <Tile label="Poise" value={fmt(s.poise, 1)} color="#e879f9" title="총 강인도 피해" />
      <Tile
        label="Hyper armor"
        value={`${s.hyperArmorFrames}f`}
        color={M.hyper_armor.color}
        title="슈퍼아머 프레임 수"
      />
      <Tile label="I-frames" value={`${s.iframeFrames}f`} color={M.iframe.color} title="무적 프레임 수" />
      <FeelBadges move={move} />
    </div>
  );
}

const advColor = (v: number | null) => (v === null ? '#64748b' : v > 0 ? '#22c55e' : v < -10 ? '#ef4444' : v < 0 ? '#f59e0b' : '#e2e8f0');
const RISK_COLOR = { none: '#22c55e', low: '#a3e635', medium: '#f59e0b', high: '#ef4444' } as const;
const RISK_LABEL = { none: 'OK', low: 'LOW', medium: 'MED', high: 'HIGH' } as const;

/** Feel numbers (Phase 4): advantage, hit confirm, real duration, 30 fps risk, input buffer. */
function FeelBadges({ move }: { move: MoveData }) {
  const feelOptions = useCombatStore((st) => st.project.feelOptions);
  const human = useLabStore((st) => st.humanReactionFrames);
  const sweep = useLabStore((st) => st.sweepHits);
  // contacts come from the Studio viewport's hit test when it is registered (same as the timeline);
  // its answer changes with the Lab dummy / hurtboxes / rig: key on the bridge version
  const bridgeVersion = useStudioBridgeVersion();
  const f: FeelSummary = useMemo(() => {
    void bridgeVersion;
    const basis = resolveContactBasis(move, hasContactProvider() ? getStudioContacts(move) : null);
    return computeFeelSummary(move, { feel: resolveFeelOptions({ feelOptions }), humanReactionFrames: human, fps: 30, sweep, basis });
  }, [move, feelOptions, human, sweep, bridgeVersion]);
  const noReaction = '피격 리액션(Hit reaction)이 지정되지 않아 경직을 알 수 없습니다. Hit reaction 섹션을 켜면 계산됩니다.';
  const hc = f.hitConfirm;
  const hcValue = hc.verdict === 'none' ? '—' : `${hc.windowTicks}f`;
  const hcSub = hc.verdict === 'none' ? 'no follow-up' : hc.verdict === 'ok' ? 'OK' : 'too tight';
  const realMs = (f.realTicks / 60) * 1000;
  const b = f.basis;
  const src = describeContactBasis(b);
  const srcData = { 'data-contact-source': b.source };
  const srcNote = `\n\n${src.label}: ${src.title}`;
  const realBasis = b.geometryWhiff
    ? '3D 판정 기준 빗나감(접촉 없음, 히트스톱 없음), 타임라인 재생 시간과 같은 값'
    : b.source === 'geometry'
      ? `3D 판정 접촉 ${formatContactFrames(b.frames)} 기준, 타임라인 재생 시간과 같은 값`
      : '예측 적중 기준';
  return (
    <>
      <div className="col-span-3 mt-0.5 flex min-w-0 items-center gap-1 text-[9px] font-semibold tracking-[0.12em] text-forge-400 uppercase">
        <span>Feel</span>
        <span className="h-px flex-1 bg-forge-700" />
        <span
          className={`num max-w-[70%] cursor-help truncate tracking-normal normal-case ${
            b.source === 'geometry' ? (b.differs ? 'text-sky-300' : 'text-forge-300') : b.geometryWhiff ? 'text-amber-300' : 'text-forge-400'
          }`}
          data-testid="badge-contact-source"
          data-contact-source={b.source}
          data-contact-frames={b.frames.join(',')}
          data-predicted-frames={b.predictedFrames.join(',')}
          data-differs={b.differs}
          data-geometry-whiff={b.geometryWhiff}
          title={src.title}
        >
          {src.label}
          {b.differs && b.source === 'geometry' ? ` (pred ${formatContactFrames(b.predictedFrames)})` : ''}
        </span>
      </div>
      <Tile
        label="On hit"
        value={f.reactionAuthored ? formatAdvantage(f.onHit) : '—'}
        sub={f.reactionAuthored && f.onHitCancel !== null ? `cancel ${formatAdvantage(f.onHitCancel)}` : f.reactionAuthored ? undefined : 'no reaction'}
        color={advColor(f.reactionAuthored ? f.onHit : null)}
        testId="badge-adv-hit"
        data={{ 'data-value': f.onHit === null ? '' : String(f.onHit), ...srcData }}
        title={
          f.reactionAuthored
            ? `적중 시 유불리 ${formatAdvantage(f.onHit)}f: 마지막 타격(f${f.contactFrame}) 후 상대가 움직일 수 있게 되는 시점 − 내가 모션을 끝내는 시점. + 면 내가 먼저 행동합니다.${
                f.onHitCancel !== null ? ` 가장 빠른 캔슬을 쓰면 ${formatAdvantage(f.onHitCancel)}f.` : ''
              } (히트스톱 공격자 ${f.attackerHitstop}f / 피격자 ${f.victimHitstop}f 반영)${srcNote}`
            : noReaction
        }
      />
      <Tile
        label="On block"
        value={f.reactionAuthored ? formatAdvantage(f.onBlock) : '—'}
        sub={f.reactionAuthored ? (f.onBlock !== null && f.onBlock < 0 ? 'punishable?' : 'safe') : 'no reaction'}
        color={advColor(f.reactionAuthored ? f.onBlock : null)}
        testId="badge-adv-block"
        data={{ 'data-value': f.onBlock === null ? '' : String(f.onBlock), ...srcData }}
        title={
          f.reactionAuthored
            ? `가드당했을 때 유불리 ${formatAdvantage(f.onBlock)}f: 상대의 가드 경직(blockstun)이 끝나는 시점 − 내 모션이 끝나는 시점. 크게 − 면 반격(딜캐)당합니다.${srcNote}`
            : noReaction
        }
      />
      <Tile
        label="Hit confirm"
        value={hcValue}
        sub={hc.verdict === 'none' ? undefined : hcSub}
        color={hc.verdict === 'ok' ? '#22c55e' : hc.verdict === 'tight' ? '#ef4444' : '#64748b'}
        testId="badge-hit-confirm"
        data={{ 'data-verdict': hc.verdict, ...srcData }}
        title={
          hc.verdict === 'none'
            ? '적중 후 이어갈 캔슬 창/콤보 링크가 없어 히트 확인이 필요 없습니다.'
            : `히트 확인 창 ${hc.windowTicks}f: 적중이 보인 순간부터 후속 입력을 넣을 수 있는 마지막 프레임까지 (히트스톱 포함). 사람 반응 속도 ${hc.humanReactionFrames}f(랩 설정) ${
                hc.verdict === 'ok' ? '이상이라 맞은 걸 보고 이어갈 수 있습니다.' : '보다 짧아 보고 반응하기 어렵습니다 (미리 입력해야 함).'
              }${srcNote}`
        }
      />
      <Tile
        label="Real time"
        value={`${f.realTicks}f`}
        sub={`${fmt(realMs, 0)}ms`}
        color="#fb923c"
        testId="badge-real-time"
        data={{ 'data-ticks': String(f.realTicks), 'data-contact-source': b.geometryFrames ? 'geometry' : 'predicted' }}
        title={`히트스톱까지 포함한 실제 재생 길이: ${move.totalFrames}f + 히트스톱 ${f.hitstopTicks}f (${realBasis}, 60fps · 히트스톱 재생 켜짐 기준). 실제 체감 템포입니다.${
          b.differs ? ` Balance Sim은 예측 접촉(${formatContactFrames(b.predictedFrames)})으로 계산합니다.` : ''
        }`}
      />
      <Tile
        label="30fps risk"
        value={RISK_LABEL[f.tickRisk.risk]}
        sub={sweep ? 'sweep' : 'discrete'}
        color={RISK_COLOR[f.tickRisk.risk]}
        testId="badge-tick-risk"
        data={{ 'data-risk': f.tickRisk.risk }}
        title={`30fps 게임에서 이 모션의 판정이 누락될 위험: ${RISK_LABEL[f.tickRisk.risk]}. ${
          f.tickRisk.reasons.length ? f.tickRisk.reasons.join(' / ') : '모든 판정·캔슬 구간이 30fps에서도 확인됩니다.'
        } (${sweep ? '스윕 판정 켜짐' : '스윕 판정 꺼짐'}, 랩 설정)`}
      />
      <Tile
        label="Buffer"
        value={`${f.inputBuffer}f`}
        sub={f.inputBufferAuthored ? 'custom' : 'legacy'}
        color="#a78bfa"
        testId="badge-input-buffer"
        title={`선입력 버퍼: 전환 가능 시점 ${f.inputBuffer}f 전부터 다음 입력을 기억합니다${f.inputBufferAuthored ? '' : ' (기본값)'}. 길면 관대하고, 짧으면 정확한 타이밍이 필요합니다.`}
      />
    </>
  );
}
