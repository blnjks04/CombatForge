import { useMemo } from 'react';
import { useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { validateProject } from './validator';
import { ValidatorPanel } from './ValidatorPanel';
import { ExporterPanel } from './ExporterPanel';

/** "Export & Validate" tab: static validator (left) + multi-engine exporter (right). */
export function ExportTab() {
  const project = useCombatStore((s) => s.project);
  // HIT_CONFIRM_TIGHT compares against the Lab's human reaction time (same setting as the Balance Sim / inspector)
  const humanReactionFrames = useLabStore((s) => s.humanReactionFrames);
  const issues = useMemo(() => validateProject(project, { humanReactionFrames }), [project, humanReactionFrames]);
  const errorCount = useMemo(() => issues.filter((i) => i.severity === 'error').length, [issues]);

  return (
    <div className="flex h-full min-h-0 gap-2" data-testid="export-tab">
      <div className="h-full w-[280px] shrink-0 xl:w-[320px] 2xl:w-[400px]">
        <ValidatorPanel issues={issues} />
      </div>
      <div className="h-full min-w-0 flex-1">
        <ExporterPanel errorCount={errorCount} />
      </div>
    </div>
  );
}
