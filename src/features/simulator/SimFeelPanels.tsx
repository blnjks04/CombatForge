import { memo, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import type { SimResult } from './simEngine';
import type { RouteFeelReport, RouteStepKind } from './simFeel';
import { Kpi } from './SimPanels';
import { fmtNum, fmtSec } from './chartTheme';

// ============================================================================ hit-feel KPI row

export const STEP_KIND_META: Record<RouteStepKind, { color: string; bg: string; short: string }> = {
  true_combo: { color: '#4ade80', bg: 'rgba(34,197,94,0.14)', short: 'TRUE' },
  link_gap: { color: '#fbbf24', bg: 'rgba(245,158,11,0.14)', short: 'GAP' },
  /** movement / cancel link (a move without hitbox → attack, attack → dodge): neutral, neither a combo nor broken */
  no_hit: { color: '#cbd5e1', bg: 'rgba(148,163,184,0.12)', short: 'MOVE' },
  unreachable: { color: '#f87171', bg: 'rgba(239,68,68,0.14)', short: 'UNREACH' },
  unknown: { color: '#94a3b8', bg: 'rgba(148,163,184,0.12)', short: '?' },
  no_link: { color: '#f87171', bg: 'rgba(239,68,68,0.10)', short: 'NO LINK' },
  loop: { color: '#94a3b8', bg: 'rgba(100,116,139,0.10)', short: 'LOOP' },
};

/**
 * Second KPI row: the same route with hitstop and slow-mo counted as real time ("Real DPS"), the hitstop cost,
 * the longest guaranteed (true-combo) chain and the per-step link classification. The legacy KPI row
 * above stays untouched (hitstop is not counted there).
 */
/** React.memo: the Balance Sim re-renders it only when its own inputs change. */
export const FeelKpiRow = memo(FeelKpiRowView);

function FeelKpiRowView({
  result,
  real,
  route,
  countHitstop,
}: {
  result: SimResult;
  real: SimResult;
  route: RouteFeelReport;
  countHitstop: boolean;
}) {
  const empty = result.empty;
  const cost = !empty && result.dps > 0 ? 1 - real.dps / result.dps : 0;
  const cycleDelta = real.cycleSec - result.cycleSec;
  const chain = route.longestChain;
  return (
    <div className="grid shrink-0 grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.6fr)] gap-2" data-testid="sim-feel-row">
      <Kpi
        testId="sim-real-dps"
        label={countHitstop ? 'Real DPS · hitstop' : 'Real DPS (off)'}
        value={empty ? '—' : fmtNum(real.dps)}
        dataValue={empty ? null : real.dps}
        accent={countHitstop ? '#fdba74' : '#94a3b8'}
        title="DPS with hitstop and slow-mo counted as real time: every contact holds the attacker for its attacker hitstop (× FeelOptions.hitstopScale) and slow_mo cues slow the move (× slowMoScale) while the world keeps running. Each move's real time is the Studio 'real time' readout (lib/feelTimeline computeRealTime), cut at the link hand-over."
        sub={
          empty
            ? 'no playable moves'
            : countHitstop
              ? `vs ${fmtNum(result.dps)} without hitstop · ${real.totalHits} hits${real.slowMoSec > 0 ? ' · slow-mo incl.' : ''}`
              : 'hitstop not counted (toggle above)'
        }
      />
      <Kpi
        testId="sim-real-ttk"
        label="Real TTK"
        value={real.ttkSec !== null ? fmtSec(real.ttkSec) : '∞'}
        dataValue={real.ttkSec}
        accent={real.ttkSec !== null ? '#fdba74' : '#94a3b8'}
        sub={
          real.ttkSec !== null && result.ttkSec !== null
            ? `+${fmtNum(real.ttkSec - result.ttkSec, 2)}s vs ${fmtSec(result.ttkSec)}`
            : `not killed within ${real.durationSec}s`
        }
      />
      <Kpi
        testId="sim-hitstop-cost"
        label="Hitstop cost"
        value={empty || !countHitstop ? '—' : `${fmtNum(cost * 100, 1)}%`}
        dataValue={empty || !countHitstop ? null : cost}
        accent={cost > 0.15 ? '#f87171' : cost > 0.05 ? '#fbbf24' : '#86efac'}
        title="1 − real DPS / DPS (hitstop + slow-mo). Cycle = one pass of the route."
        sub={
          empty || !countHitstop
            ? 'hitstop not counted'
            : `cycle +${fmtNum(cycleDelta, 2)}s · ${fmtNum(real.hitstopSec, 1)}s held${real.slowMoSec > 0 ? ` + ${fmtNum(real.slowMoSec, 1)}s slow-mo` : ''} in ${real.durationSec}s`
        }
      />
      <Kpi
        testId="sim-true-combo"
        label="Guaranteed chain"
        value={chain ? `${chain.moves} moves` : '—'}
        dataValue={chain ? chain.damage : null}
        accent={chain ? '#4ade80' : '#94a3b8'}
        title="Longest run of TRUE COMBO links in the route (the victim cannot act between the hits once the first one lands). Needs authored hit reactions."
        sub={
          chain
            ? `${fmtNum(chain.damage)} dmg · ${route.trueCombos} true / ${route.gaps} gap`
            : route.unknown > 0
              ? `${route.unknown} link${route.unknown > 1 ? 's' : ''} without hit reaction`
              : `${route.gaps} gap · no true combo`
        }
      />
      <RouteSteps route={route} result={result} />
    </div>
  );
}

function scrollOnArrows(e: KeyboardEvent<HTMLDivElement>) {
  const el = e.currentTarget;
  const by = { ArrowLeft: -80, ArrowRight: 80, Home: -el.scrollWidth, End: el.scrollWidth }[e.key];
  if (by === undefined || e.target !== el) return;
  e.preventDefault();
  el.scrollBy({ left: by });
}

function RouteSteps({ route, result }: { route: RouteFeelReport; result: SimResult }) {
  return (
    <div
      className="flex min-w-0 flex-col justify-center gap-1 rounded-md border border-forge-700 bg-forge-900 px-3 py-2"
      data-testid="sim-route-steps"
      data-true-combos={route.trueCombos}
      data-gaps={route.gaps}
      data-needs-hit={route.needsHit}
      data-whiff-only={route.whiffOnly}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="section-title">Route links</span>
        <span className="num min-w-0 text-right text-[11px] leading-tight text-slate-400">
          {route.needsHit > 0 && `${route.needsHit} hit-only · `}
          {route.whiffOnly > 0 && `${route.whiffOnly} whiff-only · `}
          {result.guardedHits > 0 && `${result.guardedHits} guarded · `}
          {result.conditionBlocks > 0 ? `${result.conditionBlocks} blocked by condition` : `${route.steps.length} steps`}
        </span>
      </div>
      {/* sideways scroller: focusable so the chips that overflow can be reached with the arrow keys
          (handled here because the app-wide frame-step hotkey would otherwise take ←/→) */}
      <div
        className="flex min-w-0 gap-1 overflow-x-auto rounded pb-0.5"
        tabIndex={0}
        role="group"
        aria-label="Route link steps"
        onKeyDown={scrollOnArrows}
      >
        {route.steps.length === 0 && <span className="text-[11px] text-slate-400">no playable moves</span>}
        {route.steps.map((s) => {
          const meta = STEP_KIND_META[s.kind];
          return (
            <span
              key={s.index}
              className="inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] whitespace-nowrap"
              style={{ borderColor: `${meta.color}55`, background: meta.bg }}
              title={`${s.name} → ${s.nextName ?? '(restart)'}: ${s.label}. ${s.reason}`}
              data-testid={`sim-route-step-${s.index}`}
              data-kind={s.kind}
              data-gap={s.gapFrames ?? ''}
              data-only-on-hit={s.onlyOnHit}
              data-on-whiff={s.onWhiff}
            >
              <span className="text-slate-300">{s.name}</span>
              <span className="font-semibold" style={{ color: meta.color }}>
                {s.kind === 'link_gap' ? `GAP ${s.gapFrames}f` : meta.short}
                {s.onlyOnHit ? ' · HIT' : ''}
                {s.onWhiff ? ' · WHIFF' : ''}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================ formulas help

const FORMULAS: { title: string; body: string }[] = [
  { title: 'Damage per hit', body: 'baseDamage × hitbox.damageMultiplier × attackPower/100 × 100/(100 + defense). 히트박스마다 시작 프레임에 1회 적중.' },
  { title: 'DPS · TTK', body: 'DPS = 처치까지 누적 피해 / TTK (미처치 시 총 피해 / 시간). 이 줄은 히트스톱을 시간으로 세지 않습니다 (기존 값 그대로).' },
  {
    title: 'Real DPS (hitstop + slow-mo counted)',
    body: '접촉마다 공격자가 N_a = round(attackerFrames × hitstopScale) 틱 정지 (slow 모드: 틱당 slowScale 프레임 진행)하고, slow_mo 큐는 그 동안 재생 속도를 timeScale(× slowMoScale)로 늦춥니다. 기술마다의 실제 시간은 스튜디오 실제 시간 표시와 같은 computeRealTime(필 타임라인) 값이며 링크 전환 시점에서 끊습니다. 링크 시작·루트 주기는 실제 60Hz 틱으로 계산하고, 적 공격 주기·스태미나 회복·강인도 감소는 계속 흐릅니다. Hitstop cost = 1 − Real DPS / DPS.',
  },
  {
    title: 'Advantage (+Hit / +Blk)',
    body: '접촉 틱 기준: 피격자 행동 가능 = N_v + hitstun(가드 시 blockstun) + 1, 공격자 종료 = N_a + (totalFrames − F). 유리 = 피격자 − 공격자. 피격 리액션이 없으면 알 수 없음(—).',
  },
  { title: 'Hit confirm (Conf)', body: '창 = N_a + (L − F) 틱 (L = 적중 시 쓸 수 있는 캔슬/링크의 마지막 프레임). Lab의 반응 속도(기본 13f) 이상이면 OK, 미만이면 TIGHT.' },
  {
    title: 'True combo · guaranteed chain',
    body: 'gap = (N_a + c − F + G) − (N_v + hitstun + 1) + 1; c = 전환 프레임, G = 후속 기술 첫 판정 프레임. gap ≤ 0 → TRUE COMBO, > 0 → GAP nf. Guaranteed chain = 연속 TRUE COMBO 구간 중 가장 긴 것, 피해 = 각 기술의 전환 전 적중 피해 합.',
  },
  {
    title: 'Guard share',
    body: 'k번째 적중은 ⌊(k+1)p⌋ > ⌊kp⌋ 일 때 가드 (균등 분포, 결정적). 가드된 적중은 피해·강인도 0. on_hit 링크/캔슬은 전환 전에 가드되지 않은 적중이 있어야 열리고, 아니면 그 기술을 끝까지 재생합니다.',
  },
  {
    title: 'Charge',
    body: '단계 L(0/50/100%): holdFrame 뒤에 H = round(L × maxHoldFrames) 프레임 삽입, 피해 × (1 + L(damageScaleMax − 1)), 강인도 × (1 + L(poiseScaleMax − 1)), 스태미나 + staminaPerSec × H/60. charge가 있는 기술에만 적용.',
  },
  { title: 'Real (table) · 30fps', body: 'Real = 예측 접촉마다 히트스톱을 넣은 1회 실행의 실제 시간. 30fps = 이산 판정(스윕 없음) 최악 위상에서 판정 창/히트박스가 통째로 누락될 수 있으면 HIGH.' },
];

export function SimFormulas({ onClose }: { onClose: () => void }) {
  return (
    <div
      className="absolute top-full right-3 z-30 mt-1 w-[560px] max-w-[90vw] rounded-md border border-forge-600 bg-forge-900 p-3 shadow-xl"
      data-testid="sim-formulas"
      role="dialog"
      aria-label="Balance Sim formulas"
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="section-title">Formulas</span>
        <button
          type="button"
          className="btn btn-ghost btn-icon h-6 w-6"
          title="Close"
          aria-label="Close formulas"
          onClick={onClose}
          data-testid="sim-formulas-close"
        >
          <X size={12} />
        </button>
      </div>
      <dl className="flex max-h-[60vh] flex-col gap-1.5 overflow-auto text-[11px] leading-snug">
        {FORMULAS.map((f) => (
          <div key={f.title}>
            <dt className="font-semibold text-slate-200">{f.title}</dt>
            <dd className="text-slate-400">{f.body}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
