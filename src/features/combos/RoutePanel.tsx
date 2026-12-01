import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, MousePointerClick, Plus, Route as RouteIcon, Trash2, X } from 'lucide-react';
import { COMBO_INPUT_META } from '../../lib/constants';
import { computeRouteStats } from '../../lib/combatMath';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { useActiveEnemy, useActiveRoute, useCombatStore } from '../../store/useCombatStore';
import type { FeelOptions, WeaponArchetype } from '../../types/combat';
import { fmt } from '../inspector/inspectorLogic';
import { legibleOnDark } from '../inspector/ui';
import {
  appendStep,
  computeRouteFeel,
  type LinkBadge,
  linkedNextSteps,
  moveStep,
  nextRouteName,
  poiseBreakStep,
  removeStepAt,
  suggestRoute,
  unlinkedNextSteps,
} from './graphLogic';

const st = () => useCombatStore.getState();

/** Route select / CRUD, ordered step editor and route summary for the active weapon. */
export function RoutePanel({ weapon }: { weapon: WeaponArchetype }) {
  const route = useActiveRoute();
  const activeMoveId = useCombatStore((s) => s.project.activeMoveId);
  const [nextPick, setNextPick] = useState('');

  const selectedNode = weapon.moves.find((m) => m.id === activeMoveId);

  const createRoute = () => {
    const start = selectedNode?.id ?? linkedNextSteps(weapon, [])[0]?.move.id ?? weapon.moves[0]?.id;
    st().addRoute(weapon.id, nextRouteName(weapon), start ? suggestRoute(weapon, start) : []);
  };

  const setSteps = (moveIds: string[]) => route && st().updateRoute(weapon.id, route.id, { moveIds });

  const linked = route ? linkedNextSteps(weapon, route.moveIds) : [];
  const unlinked = route ? unlinkedNextSteps(weapon, route.moveIds) : [];
  const pickValid = [...linked.map((c) => c.move.id), ...unlinked.map((m) => m.id)].includes(nextPick);
  const pick = pickValid ? nextPick : (linked[0]?.move.id ?? '');

  const nameOf = (id: string) => weapon.moves.find((m) => m.id === id)?.name ?? '(missing move)';

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <RouteIcon className="h-3.5 w-3.5 text-forge-300" />
        <span className="section-title">Combo routes</span>
        <span className="text-[11px] text-forge-400">{weapon.comboRoutes.length}</span>
        <button
          className="btn ml-auto h-6 px-2"
          data-testid="btn-new-route"
          title={selectedNode ? `“${selectedNode.name}”에서 시작하는 새 루트` : '첫 루트 모션에서 시작하는 새 루트'}
          disabled={weapon.moves.length === 0}
          onClick={createRoute}
        >
          <Plus className="h-3 w-3" /> New route
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <select
          className="input"
          aria-label="Combo route"
          data-testid="route-select"
          value={route?.id ?? ''}
          disabled={weapon.comboRoutes.length === 0}
          onChange={(e) => st().setActiveRoute(e.target.value || null)}
        >
          {weapon.comboRoutes.length === 0 && <option value="">(루트 없음)</option>}
          {weapon.comboRoutes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} · {r.moveIds.length} steps
            </option>
          ))}
        </select>
        <button
          className="btn btn-icon hover:text-red-300"
          title="루트 삭제"
          aria-label="Delete route"
          data-testid="btn-delete-route"
          disabled={!route}
          onClick={() => route && st().removeRoute(weapon.id, route.id)}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {!route && (
        <div className="rounded border border-dashed border-forge-600 px-3 py-4 text-center text-[11px] leading-relaxed text-forge-300">
          이 무기에는 콤보 루트가 없습니다. 그래프에서 노드를 선택하고 <b className="text-slate-300">New route</b>를 누르면
          링크를 따라 루트가 만들어집니다.
        </div>
      )}

      {route && (
        <>
          <div className="flex flex-col gap-1">
            <label className="label" htmlFor="route-name">
              Route name
            </label>
            <input
              id="route-name"
              className="input"
              data-testid="route-name"
              value={route.name}
              onChange={(e) =>
                st().updateRoute(weapon.id, route.id, { name: e.target.value }, { coalesceKey: `route-name-${route.id}` })
              }
            />
          </div>

          <div>
            <div className="mb-1 flex items-center">
              <span className="label">Steps</span>
              <button
                className="btn btn-ghost ml-auto h-6 px-1.5 text-[11px]"
                data-testid="btn-route-add-selected"
                disabled={!selectedNode}
                title="그래프에서 선택된 노드를 마지막 단계로 추가"
                onClick={() => selectedNode && setSteps(appendStep(route.moveIds, selectedNode.id))}
              >
                <MousePointerClick className="h-3 w-3" /> Add selected node
              </button>
            </div>
            <RouteSteps weapon={weapon} moveIds={route.moveIds} activeMoveId={activeMoveId} onChange={setSteps} nameOf={nameOf} />
            <div className="mt-1.5 flex items-center gap-1">
              <select
                className="input h-6 min-w-0 flex-1 text-[11px]"
                aria-label="Next step"
                data-testid="route-next-step"
                value={pick}
                onChange={(e) => setNextPick(e.target.value)}
              >
                {linked.length === 0 && unlinked.length === 0 && <option value="">(모션 없음)</option>}
                {linked.length === 0 && unlinked.length > 0 && <option value="">— 이어지는 링크 없음 —</option>}
                {linked.length > 0 && (
                  <optgroup label={route.moveIds.length ? `Linked from ${nameOf(route.moveIds[route.moveIds.length - 1])}` : 'Root moves'}>
                    {linked.map((c) => (
                      <option key={c.move.id} value={c.move.id}>
                        {c.move.name}
                        {c.input ? ` · ${COMBO_INPUT_META[c.input].label} @f${c.startFrame}` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
                {unlinked.length > 0 && (
                  <optgroup label="Other moves (breaks route)">
                    {unlinked.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} (no link)
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <button
                className="btn h-6 px-2"
                data-testid="btn-route-append"
                disabled={!pick}
                title="선택한 모션을 다음 단계로 추가"
                onClick={() => pick && setSteps(appendStep(route.moveIds, pick))}
              >
                <Plus className="h-3 w-3" /> Step
              </button>
            </div>
          </div>

          <RouteSummary weapon={weapon} moveIds={route.moveIds} />
        </>
      )}
    </div>
  );
}

function RouteSteps({
  weapon,
  moveIds,
  activeMoveId,
  onChange,
  nameOf,
}: {
  weapon: WeaponArchetype;
  moveIds: string[];
  activeMoveId: string | null;
  onChange: (ids: string[]) => void;
  nameOf: (id: string) => string;
}) {
  const stats = computeRouteStats(weapon, moveIds);
  const feel = useRouteFeel(weapon, moveIds);
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  if (moveIds.length === 0) {
    return <div className="rounded border border-dashed border-forge-600 px-2 py-2 text-center text-[11px] text-forge-300">단계가 없습니다.</div>;
  }
  return (
    <ol className="space-y-0.5" data-testid="route-steps">
      {moveIds.map((id, i) => {
        const move = byId.get(id);
        const next = moveIds[i + 1];
        const link = move && next ? move.nextCombos.find((l) => l.targetMoveId === next) : undefined;
        const broken = !!next && (!link || !byId.has(next));
        const isSel = id === activeMoveId;
        return (
          <li key={`${id}-${i}`} data-testid={`route-step-${i}`}>
            <div
              className={`group flex items-center gap-1.5 rounded border px-1.5 py-0.5 ${
                isSel ? 'border-ember-500/50 bg-ember-500/10' : 'border-forge-700 bg-forge-850'
              } ${!move ? 'border-red-800/70' : ''}`}
            >
              <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-ember-700 px-1 text-[11px] font-bold text-white">
                {i + 1}
              </span>
              <button
                className={`min-h-6 min-w-0 flex-1 truncate rounded text-left text-xs font-medium ${move ? 'text-slate-200 hover:text-ember-300' : 'text-red-300'}`}
                title="그래프에서 선택"
                onClick={() => move && st().selectMove(id)}
              >
                {nameOf(id)}
              </button>
              <span className="num text-[10px] text-forge-300">{stats.steps[i]?.framesUsed ?? '—'}f</span>
              <span className="flex opacity-60 group-focus-within:opacity-100 group-hover:opacity-100">
                <button
                  className="btn btn-ghost btn-icon h-6 w-6"
                  title="위로"
                  aria-label="Move step up"
                  disabled={i === 0}
                  onClick={() => onChange(moveStep(moveIds, i, -1))}
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  className="btn btn-ghost btn-icon h-6 w-6"
                  title="아래로"
                  aria-label="Move step down"
                  disabled={i === moveIds.length - 1}
                  onClick={() => onChange(moveStep(moveIds, i, 1))}
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button
                  className="btn btn-ghost btn-icon h-6 w-6 hover:text-red-300"
                  title="단계 제거"
                  aria-label="Remove step"
                  data-testid={`btn-route-remove-step-${i}`}
                  onClick={() => onChange(removeStepAt(moveIds, i))}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            </div>
            {next && (
              <div className="flex flex-wrap items-center gap-1 py-0.5 pl-[22px] text-[11px]">
                {link ? (
                  <>
                    <span className="h-3 w-px" style={{ background: COMBO_INPUT_META[link.input].color }} />
                    <span className="font-semibold" style={{ color: legibleOnDark(COMBO_INPUT_META[link.input].color) }}>
                      {COMBO_INPUT_META[link.input].label}
                    </span>
                    <span className="num text-forge-300">@f{stats.steps[i]?.framesUsed}</span>
                    {feel.steps[i]?.next && <ClassBadge badge={feel.steps[i].next!} testId={`route-link-class-${i}`} />}
                  </>
                ) : (
                  broken && (
                    <span className="flex items-center gap-1 font-semibold text-red-400">
                      <AlertTriangle className="h-3 w-3" /> 링크 없음 (전체 재생 후 연결)
                    </span>
                  )
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Stat({
  label,
  value,
  sub,
  testId,
  tone = 'default',
  title,
}: {
  label: string;
  value: string;
  sub?: string;
  testId?: string;
  tone?: 'default' | 'warn' | 'good';
  title?: string;
}) {
  const toneCls =
    tone === 'warn' ? 'border-red-800/80 bg-red-950/30' : tone === 'good' ? 'border-emerald-800/70 bg-emerald-950/20' : 'border-forge-700 bg-forge-850';
  return (
    <div className={`min-w-0 rounded border px-2 py-1 ${toneCls}`} data-testid={testId} title={title}>
      <div className="text-[11px] leading-tight font-semibold tracking-wider break-words text-forge-300 uppercase">{label}</div>
      <div className="num truncate text-[13px] leading-tight font-semibold text-slate-100">{value}</div>
      {sub && <div className={`num text-[11px] leading-snug break-words ${tone === 'warn' ? 'text-red-300' : 'text-forge-300'}`}>{sub}</div>}
    </div>
  );
}

export function RouteSummary({ weapon, moveIds }: { weapon: WeaponArchetype; moveIds: string[] }) {
  const enemy = useActiveEnemy();
  const player = useCombatStore((s) => s.project.player);
  const stats = computeRouteStats(weapon, moveIds, { enemy, player });
  const feel = useRouteFeel(weapon, moveIds);
  const breakIdx = poiseBreakStep(
    stats.steps.map((s) => s.poise),
    enemy?.maxPoise,
  );
  const overStamina = stats.totalStamina > player.maxStamina;
  let cum = 0;

  return (
    <div className="space-y-2 border-t border-forge-700 pt-2" data-testid="route-summary">
      <div className="flex items-center gap-1.5">
        <span className="section-title">Route summary</span>
        {stats.valid ? (
          <span className="badge ml-auto bg-emerald-900/50! text-emerald-300!" data-testid="route-validity" data-valid="true">
            <CheckCircle2 className="h-3 w-3" /> Valid
          </span>
        ) : (
          <span
            className="badge ml-auto bg-red-900/50! text-red-300!"
            data-testid="route-validity"
            data-valid="false"
            title={stats.missingMoveIds.length ? `없는 모션 ${stats.missingMoveIds.length}개` : undefined}
          >
            <AlertTriangle className="h-3 w-3" />
            {stats.steps.length === 0
              ? 'Empty route'
              : stats.brokenAt !== null
                ? `Broken link at step ${stats.brokenAt + 1}`
                : 'Missing move'}
          </span>
        )}
      </div>
      <div className="text-[11px] text-forge-400">
        vs {enemy ? `${enemy.name} (DEF ${enemy.defense}, Poise ${enemy.maxPoise})` : '—'} · ATK {player.attackPower}%
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Stat
          label="Total time"
          value={`${stats.totalFrames}f`}
          sub={`${stats.totalSeconds.toFixed(2)}s · real ${feel.totalRealTicks}f`}
          testId="route-total-time"
          title={`프레임 데이터 합계 ${stats.totalFrames}f. 히트스톱 ${feel.totalHitstopTicks}f${feel.totalSlowMoTicks ? `와 슬로모션 ${feel.totalSlowMoTicks}f` : ''}를 포함한 실제 재생 시간은 ${feel.totalRealTicks}f (${(feel.totalRealTicks / 60).toFixed(2)}s, 예측 적중 기준).`}
        />
        <Stat label="Total damage" value={fmt(stats.totalDamage, 1)} sub={`${stats.totalHits} hits · ${fmt(stats.dps, 1)} DPS`} testId="route-total-damage" />
        <Stat
          label="Total stamina"
          value={fmt(stats.totalStamina, 1)}
          sub={overStamina ? `> max ${player.maxStamina}!` : `of ${player.maxStamina} max`}
          tone={overStamina ? 'warn' : 'default'}
          testId="route-total-stamina"
          title={overStamina ? '플레이어 최대 스태미나를 초과합니다' : undefined}
        />
        <Stat
          label="Cumulative poise"
          value={fmt(stats.totalPoise, 1)}
          sub={breakIdx !== null ? `Break at step ${breakIdx + 1}` : enemy ? `No break (${enemy.maxPoise})` : undefined}
          tone={breakIdx !== null ? 'good' : 'default'}
          testId="route-total-poise"
        />
        <Stat
          label="Real time (hitstop)"
          value={`${feel.totalRealTicks}f`}
          sub={`${(feel.totalRealTicks / 60).toFixed(2)}s · +${feel.totalHitstopTicks}f stop${feel.totalSlowMoTicks ? ` + ${feel.totalSlowMoTicks}f slow` : ''}`}
          testId="route-real-time"
          title="히트스톱(공격자 정지/슬로우)과 slow_mo 큐까지 포함한 실제 재생 길이 (스튜디오 실제 시간 표시·Balance Sim Real DPS와 같은 computeRealTime). 각 단계는 전환 프레임이 화면에 보이는 첫 틱까지 계산합니다."
        />
        <Stat
          label="Combo check"
          value={comboVerdict(feel.steps.map((s) => s.next))}
          sub={comboSub(feel.steps.map((s) => s.next))}
          tone={comboTone(feel.steps.map((s) => s.next))}
          testId="route-combo-check"
          title="각 연결이 진짜 콤보(상대 경직 중 적중)인지: 선행 기술의 Hit reaction 경직과 히트스톱으로 계산합니다."
        />
      </div>
      {stats.steps.length > 0 && (
        <div className="overflow-x-auto rounded border border-forge-700">
          <table className="num w-full text-[11px]" data-testid="route-breakdown">
            <thead className="bg-forge-800 text-[11px] text-forge-300 uppercase">
              <tr>
                <th className="px-1.5 py-1 text-left font-semibold">#</th>
                <th className="px-0.5 py-1 text-left font-semibold">Move</th>
                <th className="px-0.5 py-1 text-right font-semibold" title="루트 시작 기준 시작 프레임">Start</th>
                <th className="px-0.5 py-1 text-right font-semibold" title="실제로 재생되는 프레임 수">Used</th>
                <th className="px-0.5 py-1 text-left font-semibold" title="다음 단계로 가는 입력 + 연결 판정 (TRUE = 진짜 콤보, GAP nf = 끊김, HIT = 적중 시에만, MOVE = 판정 없는 이동/회피 링크(콤보 판정 대상 아님), UNREACH = 불가)">Link</th>
                <th className="px-0.5 py-1 text-right font-semibold" title="히트스톱 포함 실제 프레임">Real</th>
                <th className="px-0.5 py-1 text-right font-semibold">Dmg</th>
                <th className="px-1.5 py-1 text-right font-semibold whitespace-nowrap" title="누적 강인도 피해">Σ Poise</th>
              </tr>
            </thead>
            <tbody>
              {stats.steps.map((s, i) => {
                cum += s.poise;
                const isBreak = i === breakIdx;
                const broken = stats.brokenAt === i;
                return (
                  <tr key={`${s.move.id}-${i}`} className={`border-t border-forge-700 ${isBreak ? 'bg-emerald-950/30' : ''}`}>
                    <td className="px-1.5 py-0.5 text-forge-300">{i + 1}</td>
                    <td className="max-w-[92px] px-1 py-0.5 leading-tight break-words text-slate-200" title={s.move.name}>
                      {s.move.name}
                    </td>
                    <td className="px-0.5 py-0.5 text-right text-forge-300">{s.startFrame}</td>
                    <td className="px-0.5 py-0.5 text-right">{s.framesUsed}</td>
                    <td className="px-0.5 py-0.5 leading-tight">
                      {s.link ? (
                        <span style={{ color: legibleOnDark(COMBO_INPUT_META[s.link.input].color) }}>{COMBO_INPUT_META[s.link.input].label}</span>
                      ) : broken ? (
                        <span className="text-red-400">broken</span>
                      ) : (
                        <span className="text-forge-400">—</span>
                      )}
                      {feel.steps[i]?.next && (
                        <span
                          className="ml-1 inline-block text-[11px] font-bold whitespace-nowrap"
                          style={{ color: legibleOnDark(feel.steps[i].next!.color) }}
                          title={`${feel.steps[i].next!.label}: ${feel.steps[i].next!.reason}`}
                          data-testid={`route-row-class-${i}`}
                          data-kind={feel.steps[i].next!.kind}
                        >
                          {shortKind(feel.steps[i].next!)}
                        </span>
                      )}
                    </td>
                    <td className="px-0.5 py-0.5 text-right text-forge-300">{feel.steps[i]?.realTicks ?? '—'}</td>
                    <td className="px-0.5 py-0.5 text-right text-red-300">{fmt(s.damage, 1)}</td>
                    <td className={`px-1.5 py-0.5 text-right ${isBreak ? 'font-bold text-emerald-300' : ''}`}>
                      {fmt(cum, 0)}
                      {isBreak && <span className="ml-1 inline-block rounded bg-emerald-700/60 px-1 text-[11px] text-emerald-100">BREAK</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function useRouteFeel(weapon: WeaponArchetype, moveIds: string[]) {
  const feelOptions = useCombatStore((s) => s.project.feelOptions);
  return useMemo(() => computeRouteFeel(weapon, moveIds, resolveFeelOptions({ feelOptions }) as FeelOptions), [weapon, moveIds, feelOptions]);
}

function shortKind(b: LinkBadge): string {
  const k =
    b.kind === 'true_combo' ? 'TRUE' : b.kind === 'link_gap' ? `GAP ${b.gapFrames}f` : b.kind === 'no_hit' ? 'MOVE' : b.kind === 'unreachable' ? 'UNREACH' : '?';
  return b.onlyOnHit ? `${k} · HIT` : k;
}

/** Links with a hit on both sides (movement / cancel links — `no_hit` — are not combos and are not counted). */
const hitLinks = (ls: LinkBadge[]) => ls.filter((l) => l.kind !== 'no_hit');

function comboVerdict(links: (LinkBadge | null)[]): string {
  const ls = links.filter((l): l is LinkBadge => !!l);
  const hits = hitLinks(ls);
  if (!hits.length) return ls.length ? 'move links' : '—';
  const trueCount = hits.filter((l) => l.kind === 'true_combo').length;
  return `${trueCount}/${hits.length} true`;
}

function comboSub(links: (LinkBadge | null)[]): string | undefined {
  const ls = links.filter((l): l is LinkBadge => !!l);
  if (!ls.length) return undefined;
  const unreach = ls.filter((l) => l.kind === 'unreachable').length;
  const gaps = ls.filter((l) => l.kind === 'link_gap').length;
  const unknown = ls.filter((l) => l.kind === 'unknown').length;
  const moves = ls.filter((l) => l.kind === 'no_hit').length;
  const parts = [unreach ? `${unreach} unreachable` : '', gaps ? `${gaps} gap` : '', unknown ? `${unknown} no stun data` : ''].filter(Boolean);
  const verdict = parts.length ? parts.join(' · ') : hitLinks(ls).length ? 'all true combos' : 'no hit to combo';
  return moves ? `${verdict} · ${moves} move link${moves > 1 ? 's' : ''}` : verdict;
}

function comboTone(links: (LinkBadge | null)[]): 'warn' | 'good' | 'default' {
  const ls = links.filter((l): l is LinkBadge => !!l);
  if (ls.some((l) => l.kind === 'unreachable')) return 'warn';
  const hits = hitLinks(ls);
  return hits.length > 0 && hits.every((l) => l.kind === 'true_combo') ? 'good' : 'default';
}

function ClassBadge({ badge, testId }: { badge: LinkBadge; testId: string }) {
  return (
    <span
      className="num ml-1 rounded px-1 text-[11px] font-bold tracking-wide whitespace-nowrap"
      style={{ color: legibleOnDark(badge.color), background: `${badge.color}22`, border: `1px solid ${badge.color}55` }}
      title={badge.reason}
      data-testid={testId}
      data-kind={badge.kind}
    >
      {badge.label}
    </span>
  );
}
