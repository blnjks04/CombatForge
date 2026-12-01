import { Plus, SlidersHorizontal } from 'lucide-react';
import { MOTION_TYPE_LABELS } from '../../lib/constants';
import { useActiveEnemy, useActiveMove, useActiveWeapon, useCombatStore } from '../../store/useCombatStore';
import { ComboLinksSection } from './ComboLinksSection';
import { HitboxSection } from './HitboxSection';
import { HurtboxSection } from './HurtboxSection';
import {
  AnimSpeedSection,
  HitReactionSection,
  HitstopSection,
  HurtboxWindowsSection,
  InputChargeSection,
  TargetingSection,
} from './MoveFeelSections';
import { FeedbackCueSection, RootMotionSection } from './FeelSections';
import { CoreStatsSection, MoveInfoSection } from './MoveSections';
import { RecipeSection } from './RecipeSection';
import { SummaryBadges } from './SummaryBadges';
import { WindowsSection } from './WindowsSection';

/** Studio right column: properties of the active move. */
export function InspectorPanel() {
  const move = useActiveMove();
  const weapon = useActiveWeapon();
  const enemy = useActiveEnemy();
  const player = useCombatStore((s) => s.project.player);
  const activeWeaponId = useCombatStore((s) => s.project.activeWeaponId);

  if (!move) {
    return (
      <aside className="panel h-full" data-testid="inspector-panel" aria-labelledby="inspector-title">
        <div className="panel-header">
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          <h3 id="inspector-title">Inspector</h3>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center" data-testid="inspector-empty">
          <div className="text-sm font-semibold text-slate-300">선택된 모션이 없습니다</div>
          <p className="text-[11px] leading-relaxed text-forge-300">
            왼쪽 목록에서 모션을 선택하거나 새 모션을 추가하면 프레임 데이터, 히트박스, 콤보 링크를 여기서 편집할 수 있습니다.
          </p>
          <button
            className="btn btn-primary"
            data-testid="btn-inspector-add-move"
            disabled={!activeWeaponId}
            onClick={() => activeWeaponId && useCombatStore.getState().addMove(activeWeaponId)}
          >
            <Plus className="h-3.5 w-3.5" /> Add move
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="panel h-full" data-testid="inspector-panel" aria-labelledby="inspector-title">
      {/* Wraps onto a second row in a narrow panel instead of cutting the move name to "Li…". */}
      <div className="panel-header h-auto min-h-9 flex-wrap gap-y-1 py-1.5">
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <h3 id="inspector-title" className="shrink-0">
          Inspector
        </h3>
        <span className="min-w-0 flex-auto truncate text-right font-medium tracking-normal text-slate-200 normal-case" title={move.name}>
          {move.name}
        </span>
        <span className="badge ml-auto shrink-0">{MOTION_TYPE_LABELS[move.motionType]}</span>
      </div>
      <div className="panel-body">
        <SummaryBadges move={move} enemy={enemy} player={player} />
        <div className="border-t border-forge-700">
          <MoveInfoSection move={move} weapon={weapon} />
          <CoreStatsSection move={move} />
          <WindowsSection move={move} />
          <HitboxSection move={move} enemy={enemy} player={player} />
          <RecipeSection move={move} />
          <HitstopSection key={`hs-${move.id}`} move={move} />
          <HitReactionSection move={move} />
          <InputChargeSection move={move} />
          <TargetingSection move={move} />
          <RootMotionSection move={move} />
          <AnimSpeedSection move={move} />
          <HurtboxWindowsSection move={move} />
          <HurtboxSection />
          <FeedbackCueSection move={move} />
          <ComboLinksSection move={move} weapon={weapon} />
        </div>
      </div>
    </aside>
  );
}
