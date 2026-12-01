import { useMemo } from 'react';
import { useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { validateProject } from './validator';
import { ValidatorPanel } from './ValidatorPanel';
import { ExporterPanel } from './ExporterPanel';
import { EngineCheckPanel } from '../enginecheck';

/**
 * "Export & Validate" tab: static validator (left), multi-engine exporter (right, top) and the engine check of a trace
 * recorded by the Unreal plugin (right, bottom).
 */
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
      <div className="flex h-full min-w-0 flex-1 flex-col gap-2">
        <div className="min-h-0 flex-1">
          <ExporterPanel errorCount={errorCount} />
        </div>
        <div className="h-[38%] min-h-[180px] shrink-0">
          <EngineCheckPanel />
        </div>
      </div>
    </div>
  );
}
