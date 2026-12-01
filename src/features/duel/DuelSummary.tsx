import { BarChart3 } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';
import { WINDOW_TYPE_META } from '../../lib/constants';
import { type DuelTelemetry, type HistogramBin, PLAYER_PHASES } from './duelEngine';
import { useDuelStore } from './duelRuntime';
import { plural } from '../../components/ui/format';

const pctText = (v: number, n: number) => (n > 0 ? `${Math.round(v * 100)}%` : '—');

const RESULT_LABEL: Record<string, string> = { ko: 'K.O.', death: 'Died', timeout: 'Time out', reset: 'Reset' };

const PHASE_COLORS: Record<string, string> = {
  startup: WINDOW_TYPE_META.startup.color,
  active: WINDOW_TYPE_META.active.color,
  recovery: WINDOW_TYPE_META.recovery.color,
  idle: '#64748b',
};

function Kpi({ testId, label, value, sub }: { testId: string; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded border border-forge-700 bg-forge-850 px-2 py-1.5" data-testid={testId} data-value={value}>
      <div className="text-[11px] font-semibold tracking-wider text-forge-300 uppercase">{label}</div>
      <div className="num text-sm font-semibold text-slate-100">{value}</div>
      {/* wraps instead of truncating: every telemetry number stays readable in the narrow column */}
      {sub && <div className="num text-[11px] leading-snug break-words text-forge-300">{sub}</div>}
    </div>
  );
}

/** Fills every frame 0..max so the histogram reads as a frame axis. */
function denseBins(bins: HistogramBin[]): HistogramBin[] {
  if (bins.length === 0) return [];
  const max = bins[bins.length - 1].frame;
  const map = new Map(bins.map((b) => [b.frame, b.count]));
  return Array.from({ length: max + 1 }, (_, f) => ({ frame: f, count: map.get(f) ?? 0 }));
}

function Histogram({ testId, title, bins, color }: { testId: string; title: string; bins: HistogramBin[]; color: string }) {
  const data = denseBins(bins);
  return (
    <div data-testid={testId} data-bins={bins.length}>
      <div className="mb-0.5 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">{title}</div>
      {data.length === 0 ? (
        <div className="flex h-[96px] items-center justify-center rounded border border-dashed border-forge-700 text-[11px] text-forge-400">No samples yet</div>
      ) : (
        <BarChart width={276} height={96} data={data} margin={{ top: 4, right: 4, bottom: 0, left: -28 }}>
          <CartesianGrid stroke="#1b2331" vertical={false} />
          <XAxis dataKey="frame" tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#263043" interval="preserveStartEnd" />
          <YAxis allowDecimals={false} tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#263043" />
          <Tooltip
            isAnimationActive={false}
            cursor={{ fill: '#ffffff10' }}
            contentStyle={{ background: '#0f141d', border: '1px solid #36435c', borderRadius: 6, fontSize: 11, padding: '4px 6px' }}
            labelFormatter={(f) => `move frame ${f}`}
          />
          <Bar dataKey="count" fill={color} isAnimationActive={false} />
        </BarChart>
      )}
    </div>
  );
}

function PhaseBars({ t }: { t: DuelTelemetry }) {
  const total = PLAYER_PHASES.reduce((s, p) => s + t.hitsTakenByPhase[p], 0);
  return (
    <div data-testid="duel-hits-by-phase">
      <div className="mb-1 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">Hits taken by player phase</div>
      <div className="flex flex-col gap-1">
        {PLAYER_PHASES.map((p) => {
          const n = t.hitsTakenByPhase[p];
          return (
            <div key={p} className="flex items-center gap-2 text-[11px]" data-phase={p} data-count={n}>
              <span className="w-14 text-slate-300 capitalize">{p}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-sm bg-forge-950">
                <div className="h-full" style={{ width: `${total ? (n / total) * 100 : 0}%`, background: PHASE_COLORS[p] }} />
              </div>
              <span className="num w-5 text-right text-slate-400">{n}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Fight telemetry: live while fighting, final after K.O. / death / reset. */
export function DuelSummary() {
  const t = useDuelStore((s) => s.telemetry);
  return (
    <section
      className="panel max-h-[58%] shrink-0"
      data-testid="duel-summary"
      aria-labelledby="duel-summary-title"
      data-final={t?.final ? 'true' : 'false'}
      data-result={t?.result ?? ''}
    >
      <div className="panel-header justify-between">
        <span className="flex items-center gap-1.5">
          <BarChart3 size={13} aria-hidden="true" />
          <h3 id="duel-summary-title">Telemetry</h3>
        </span>
        <span className={`badge ${t?.final ? 'bg-ember-600/30! text-ember-200!' : ''}`}>
          {t?.final ? `Final · ${RESULT_LABEL[t.result ?? ''] ?? '—'}` : 'Live'}
        </span>
      </div>
      {t ? (
        <div className="panel-body flex flex-col gap-3 p-2">
          <div className="grid grid-cols-3 gap-1.5">
            <Kpi testId="duel-stat-length" label="Length" value={`${t.seconds.toFixed(1)}s`} sub={plural(t.frames, 'frame')} />
            <Kpi testId="duel-stat-parry-rate" label="Parry" value={pctText(t.parry.successRate, t.parry.attempts)} sub={`${t.parry.success}/${t.parry.attempts} · early ${t.parry.early} · late ${t.parry.late}`} />
            <Kpi testId="duel-stat-perfect-rate" label="Perfect" value={pctText(t.parry.perfectRate, t.parry.attempts)} sub={`${t.parry.perfect} of attempts`} />
            <Kpi testId="duel-stat-evade-rate" label="Evade" value={pctText(t.attacks.evadeRate, t.attacks.faced)} sub={`${t.attacks.evaded}/${plural(t.attacks.faced, 'attack')}`} />
            <Kpi testId="duel-stat-dealt" label="Dealt" value={String(Math.round(t.damageDealt))} sub={`${plural(t.hitsLanded, 'hit')} · ${t.counterHits} CH · ${t.punishes} PUN`} />
            <Kpi testId="duel-stat-taken" label="Taken" value={String(Math.round(t.damageTaken))} sub={`${plural(t.attacks.hit, 'hit')} · ${t.poiseBreaks} poise brk`} />
            <Kpi testId="duel-stat-blocks" label="Blocks" value={String(t.guard.blocks)} sub={`${t.guard.guardBreaks} brk · chip ${Math.round(t.guard.chipDamage)} · enemy ${t.guard.enemyBlocks}`} />
            <Kpi testId="duel-stat-combo" label="Max combo" value={String(t.combo.max)} sub={plural(t.combo.trueCombos, 'true combo')} />
            <Kpi
              testId="duel-stat-reactions"
              label="Reactions"
              value={String(t.reactions.interrupts)}
              sub={`armor ${t.reactions.armorHolds} · launch ${t.reactions.launches} · down ${t.reactions.knockdowns}`}
            />
            <Kpi testId="duel-stat-evades-v3" label="Sidestep" value={String(t.evades.sidestep)} sub={`low-profile ${t.evades.lowProfile} · weak pt ${t.weakPointHits}`} />
            <Kpi testId="duel-stat-charges" label="Charges" value={String(t.charges)} />
            <Kpi testId="duel-stat-fps-miss" label="Fps misses" value={String(t.fps.missedHits + t.fps.missedStrikes)} sub={`player ${t.fps.missedHits} · enemy ${t.fps.missedStrikes}`} />
            {t.enemies.count > 1 && (
              <Kpi
                testId="duel-stat-enemies"
                label="Enemies down"
                value={`${t.enemies.count - t.enemies.alive}/${t.enemies.count}`}
                sub={t.enemies.list.map((e) => `E${e.index + 1} ${Math.round(e.damageTaken)}`).join(' · ')}
              />
            )}
          </div>
          <PhaseBars t={t} />
          <Histogram testId="duel-hist-player-hurt" title="Player hit at move frame" bins={t.playerHurtFrames} color="#f87171" />
          <Histogram testId="duel-hist-enemy-hurt" title="Enemy hit at move frame" bins={t.enemyHurtFrames} color="#fb923c" />
        </div>
      ) : (
        <p className="p-3 text-xs text-slate-400">Select a weapon and an enemy to start a duel.</p>
      )}
    </section>
  );
}
