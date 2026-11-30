import { WINDOW_TYPE_META } from '../../lib/constants';
import type { EnemyProfile, MoveData, PlayerStats } from '../../types/combat';
import { computeMoveSummary, fmt, formatCancelPoints } from './inspectorLogic';

function Tile({
  label,
  value,
  sub,
  color,
  testId,
  title,
  wide = false,
}: {
  label: string;
  value: string;
  sub?: string;
  color: string;
  testId?: string;
  title?: string;
  wide?: boolean;
}) {
  return (
    <div
      className={`min-w-0 rounded border border-forge-700 bg-forge-850 py-1 pr-1.5 pl-2 ${wide ? 'col-span-2' : ''}`}
      style={{ borderLeft: `3px solid ${color}` }}
      data-testid={testId}
      title={title}
    >
      <div className="truncate text-[9.5px] font-semibold tracking-wider text-forge-300 uppercase">{label}</div>
      <div className="num truncate text-[12px] leading-tight font-semibold text-slate-100">
        {value}
        {sub && <span className="ml-1 text-[10px] font-medium text-forge-300">{sub}</span>}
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
    </div>
  );
}
