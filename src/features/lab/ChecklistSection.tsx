import { useMemo } from 'react';
import { CheckCircle2, Crosshair, Wrench } from 'lucide-react';
import { getStudioContacts, getStudioResponseFrame, hasContactProvider } from '../../store/studioBridge';
import { useActiveMove, useActiveWeapon } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { useStudioBridgeVersion } from '../timeline/useStudioBridgeVersion';
import { type Finding, runChecklist } from './checklist';
import { runChecklistAction } from './labActions';
import { Help, SeverityBadge } from './labUi';

/** Checklist findings of the active move (recomputed on every data change). */
export function useChecklist(): Finding[] {
  const move = useActiveMove();
  const weapon = useActiveWeapon();
  const human = useLabStore((s) => s.humanReactionFrames);
  // the response frame and the contacts come from the viewport provider, whose answer changes without a move edit
  // (rig / clip loaded, provider registered): recompute on every bridge change
  const bridgeVersion = useStudioBridgeVersion();
  return useMemo(() => {
    void bridgeVersion;
    if (!move) return [];
    return runChecklist({
      move,
      weaponMoves: weapon?.moves ?? [move],
      weaponId: weapon?.id,
      humanReactionFrames: human,
      responseFrame: getStudioResponseFrame(move),
      // the Studio's real (geometry) contacts for the active move only, like the inspector badges;
      // every other move, the Balance Sim and the validator keep the geometry-free prediction
      contactsOf: (m) => (m.id === move.id && hasContactProvider() ? getStudioContacts(m) : null),
    });
  }, [move, weapon, human, bridgeVersion]);
}

export function ChecklistSection() {
  const move = useActiveMove();
  const findings = useChecklist();
  return (
    <div className="space-y-2" data-testid="lab-section-checklist">
      <Help>현재 무브에서 손맛을 해칠 가능성이 큰 부분을 계산으로 찾습니다. 의도한 설계라면 무시해도 됩니다. Fix는 Ctrl+Z로 되돌릴 수 있습니다.</Help>
      {!move ? (
        <p className="text-xs text-forge-300">선택된 무브가 없습니다.</p>
      ) : findings.length === 0 ? (
        <div className="flex items-center gap-2 rounded border border-emerald-700/50 bg-emerald-900/20 px-2 py-2 text-xs text-emerald-300" data-testid="lab-checklist-clean">
          <CheckCircle2 className="h-4 w-4" /> 문제 없음 — {move.name}
        </div>
      ) : (
        <ul className="space-y-1.5" data-testid="lab-checklist">
          {findings.map((f) => (
            <li
              key={f.rule}
              className="space-y-1 rounded border border-forge-700 bg-forge-900/50 px-2 py-1.5"
              data-testid="lab-check-item"
              data-rule={f.rule}
              data-severity={f.severity}
            >
              <div className="flex items-start gap-1.5">
                <SeverityBadge severity={f.severity} />
                <span className="text-xs font-medium text-slate-100">{f.title}</span>
              </div>
              <p className="text-[11px] leading-snug text-forge-200">{f.why}</p>
              {f.detail && <p className="num text-[10px] text-forge-400">{f.detail}</p>}
              {f.actions.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {f.actions.map((a, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`btn h-6 px-2 text-[11px] ${a.fix ? 'btn-active' : ''}`}
                      data-testid={`lab-check-action-${f.rule}-${i}`}
                      title={a.fix ? '데이터를 수정합니다 (Ctrl+Z로 되돌리기)' : 'Studio에서 해당 위치로 이동'}
                      onClick={() => move && runChecklistAction(move.id, a.action)}
                    >
                      {a.fix ? <Wrench className="h-3 w-3" /> : <Crosshair className="h-3 w-3" />} {a.label}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
