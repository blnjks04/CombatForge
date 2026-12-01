import { useMemo, useState } from 'react';
import { ArrowLeftRight, Camera, Eye, EyeOff, GitCompare, RotateCcw, Trash2 } from 'lucide-react';
import { findMove } from '../../lib/combatMath';
import { useActiveMove, useCombatStore } from '../../store/useCombatStore';
import { type LabSnapshot, useLabStore } from '../../store/useLabStore';
import { getStudioContacts, hasContactProvider } from '../../store/studioBridge';
import { useStudioBridgeVersion } from '../timeline/useStudioBridgeVersion';
import { DIFF_GROUPS, diffMoves, formatDelta, formatDiffValue } from './abDiff';
import { restoreSnapshot, swapWithSnapshot, takeSnapshot } from './labActions';
import { timeLabel } from './labMetrics';
import { Help, Switch } from './labUi';

export function ABSection() {
  const move = useActiveMove();
  const project = useCombatStore((s) => s.project);
  const snapshots = useLabStore((s) => s.snapshots);
  const compare = useLabStore((s) => s.compare);
  const ghost = useLabStore((s) => s.showGhost);
  const human = useLabStore((s) => s.humanReactionFrames);

  const mine = move ? snapshots.filter((s) => s.moveId === move.id) : [];
  const orphans = snapshots.filter((s) => !findMove(project, s.moveId));
  const compareSnap = move && compare?.moveId === move.id ? snapshots.find((s) => s.id === compare.snapshotId) ?? null : null;
  const compareElsewhere = compare && (!move || compare.moveId !== move.id) ? snapshots.find((s) => s.id === compare.snapshotId) ?? null : null;

  const feel = project.feelOptions;
  // derived rows use the Studio viewport's contacts when available (same numbers as the inspector badges)
  const bridgeVersion = useStudioBridgeVersion();
  const rows = useMemo(() => {
    void bridgeVersion;
    if (!compareSnap || !move) return [];
    return diffMoves(compareSnap.move, move, { feel, humanReactionFrames: human, contactsOf: hasContactProvider() ? getStudioContacts : null });
  }, [compareSnap, move, feel, human, bridgeVersion]);

  return (
    <div className="space-y-2" data-testid="lab-section-ab">
      <Help>현재 무브의 스냅샷을 찍어 두고, 고친 뒤 A(스냅샷) → B(현재) 차이를 비교하거나 통째로 교체(Swap)합니다. 스냅샷은 이 브라우저에 저장됩니다.</Help>
      {!move ? (
        <p className="text-xs text-forge-300">선택된 무브가 없습니다.</p>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <span className="min-w-0 truncate text-xs text-slate-200">
              <span className="text-forge-300">Move </span>
              {move.name}
            </span>
            <button type="button" className="btn btn-primary ml-auto h-6 px-2 text-[11px]" data-testid="lab-ab-take" onClick={() => takeSnapshot(move.id)}>
              <Camera className="h-3 w-3" /> Snapshot
            </button>
          </div>

          {mine.length === 0 ? (
            <p className="text-[11px] text-forge-300" data-testid="lab-ab-empty">
              이 무브의 스냅샷이 없습니다. 수정하기 전에 Snapshot을 눌러 두세요.
            </p>
          ) : (
            <ul className="space-y-1" data-testid="lab-ab-list">
              {[...mine].reverse().map((s) => (
                <SnapshotItem key={s.id} snap={s} comparing={compareSnap?.id === s.id} />
              ))}
            </ul>
          )}

          <div className="flex items-center gap-2 rounded border border-forge-700/70 px-2 py-1.5">
            {ghost ? <Eye className="h-3.5 w-3.5 text-forge-300" /> : <EyeOff className="h-3.5 w-3.5 text-forge-300" />}
            <span className="text-[11px] text-slate-300">타임라인에 A 고스트 표시 (비교 중일 때)</span>
            <span className="ml-auto">
              <Switch checked={ghost} onChange={(v) => useLabStore.getState().setDisplay({ showGhost: v })} testId="lab-ab-ghost" label="A/B ghost overlay" />
            </span>
          </div>

          {compareElsewhere && (
            <div className="flex items-center gap-2 text-[11px] text-forge-300">
              다른 무브의 스냅샷 “{compareElsewhere.label}”과 비교 중입니다.
              <button type="button" className="btn h-6 px-2 text-[11px]" data-testid="lab-ab-compare-off" onClick={() => useLabStore.getState().setCompare(null)}>
                비교 끄기
              </button>
            </div>
          )}

          {compareSnap && <DiffTable rows={rows} label={compareSnap.label} />}
        </>
      )}

      {orphans.length > 0 && (
        <div className="space-y-1 border-t border-forge-700 pt-2" data-testid="lab-ab-orphans">
          <div className="section-title">무브가 삭제된 스냅샷</div>
          <Help>원래 무브가 없어 비교·교체할 수 없습니다. 새 무브로 복원하거나 지우세요.</Help>
          <ul className="space-y-1">
            {orphans.map((s) => (
              <li key={s.id} className="flex items-center gap-1.5 rounded bg-forge-900/50 px-2 py-1 text-[11px]" data-testid={`lab-ab-orphan-${s.id}`}>
                <span className="min-w-0 flex-1 truncate text-slate-300" title={s.label}>
                  {s.label}
                </span>
                <button type="button" className="btn h-6 px-2 text-[11px]" data-testid={`lab-ab-restore-${s.id}`} title="새 무브로 복원 (Ctrl+Z 가능)" onClick={() => restoreSnapshot(s)}>
                  <RotateCcw className="h-3 w-3" /> Restore
                </button>
                <button type="button" className="btn btn-ghost btn-icon h-6" data-testid={`lab-ab-delete-${s.id}`} title="스냅샷 삭제" onClick={() => useLabStore.getState().removeSnapshot(s.id)}>
                  <Trash2 className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SnapshotItem({ snap, comparing }: { snap: LabSnapshot; comparing: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const lab = useLabStore.getState;
  const commit = () => {
    if (text !== null && text.trim() && text.trim() !== snap.label) lab().renameSnapshot(snap.id, text.trim());
    setText(null);
  };
  return (
    <li
      className={`flex items-center gap-1 rounded border px-1.5 py-1 ${comparing ? 'border-ember-500/60 bg-ember-500/10' : 'border-forge-700 bg-forge-900/40'}`}
      data-testid={`lab-ab-item-${snap.id}`}
      data-comparing={comparing}
    >
      <input
        className="input h-6 min-w-0 flex-1 px-1.5 text-[11px]"
        value={text ?? snap.label}
        aria-label="Snapshot label"
        title={`찍은 시각 ${timeLabel(snap.createdAt)}`}
        data-testid={`lab-ab-label-${snap.id}`}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            e.preventDefault();
            setText(null);
          }
        }}
      />
      <button
        type="button"
        className={`btn h-6 px-1.5 text-[11px] ${comparing ? 'btn-active' : ''}`}
        aria-pressed={comparing}
        data-testid={`lab-ab-compare-${snap.id}`}
        title={comparing ? '비교 끄기' : '이 스냅샷(A)과 현재 무브(B) 비교'}
        onClick={() => lab().setCompare(comparing ? null : { moveId: snap.moveId, snapshotId: snap.id })}
      >
        <GitCompare className="h-3 w-3" /> A
      </button>
      <button
        type="button"
        className="btn h-6 px-1.5 text-[11px]"
        data-testid={`lab-ab-swap-${snap.id}`}
        title="현재 무브를 이 스냅샷으로 교체 (현재 버전은 새 스냅샷으로 보관, Ctrl+Z 가능)"
        onClick={() => swapWithSnapshot(snap.id)}
      >
        <ArrowLeftRight className="h-3 w-3" /> Swap
      </button>
      <button type="button" className="btn btn-ghost btn-icon h-6" data-testid={`lab-ab-delete-${snap.id}`} title="스냅샷 삭제" onClick={() => lab().removeSnapshot(snap.id)}>
        <Trash2 className="h-3 w-3" />
      </button>
    </li>
  );
}

function DiffTable({ rows, label }: { rows: ReturnType<typeof diffMoves>; label: string }) {
  if (rows.length === 0)
    return (
      <p className="rounded border border-forge-700 px-2 py-1.5 text-[11px] text-forge-300" data-testid="lab-ab-diff-empty">
        “{label}”과 현재 무브는 숫자가 모두 같습니다.
      </p>
    );
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="section-title">Diff</span>
        <span className="text-[11px] text-forge-300">A = {label} → B = 현재</span>
        <span className="badge ml-auto" data-testid="lab-ab-diff-count">
          {rows.length}
        </span>
      </div>
      <div className="overflow-x-auto rounded border border-forge-700">
        <table className="w-full text-[11px]" data-testid="lab-ab-diff">
          <thead className="bg-forge-850 text-forge-300">
            <tr>
              <th className="px-1.5 py-1 text-left font-medium">Field</th>
              <th className="px-1.5 py-1 text-right font-medium">A</th>
              <th className="px-1.5 py-1 text-right font-medium">B</th>
              <th className="px-1.5 py-1 text-right font-medium">Δ</th>
            </tr>
          </thead>
          <tbody>
            {DIFF_GROUPS.filter((g) => rows.some((r) => r.group === g)).map((g) => (
              <GroupRows key={g} group={g} rows={rows.filter((r) => r.group === g)} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function GroupRows({ group, rows }: { group: string; rows: ReturnType<typeof diffMoves> }) {
  return (
    <>
      <tr className="bg-forge-900">
        <td colSpan={4} className="px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-forge-300 uppercase">
          {group}
        </td>
      </tr>
      {rows.map((r) => (
        <tr key={r.key} className="border-t border-forge-800" data-testid="lab-ab-diff-row" data-key={r.key}>
          <td className="max-w-[180px] truncate px-1.5 py-0.5 text-slate-300" title={r.label}>
            {r.label}
          </td>
          <td className="num px-1.5 py-0.5 text-right text-forge-200">{formatDiffValue(r.before)}</td>
          <td className="num px-1.5 py-0.5 text-right text-slate-100">{formatDiffValue(r.after)}</td>
          <td className={`num px-1.5 py-0.5 text-right ${r.delta === null ? 'text-forge-400' : r.delta > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
            {r.delta === null ? (r.before === null ? 'added' : r.after === null ? 'removed' : 'changed') : `${formatDelta(r.delta)}${r.unit ?? ''}`}
          </td>
        </tr>
      ))}
    </>
  );
}
