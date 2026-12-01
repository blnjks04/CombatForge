/**
 * Pipeline gate (Phase 5, docs/AI_PIPELINE.md): one "is it done?" verdict over the three machine criteria of the
 * AI hit-feel pipeline (baseline, rules, engine) and the ordered next actions an agent applies to get there.
 *
 * - `gate.ts`    runGate(project, {weaponId, routeIds, threshold, brief, engine}) → GateResult
 * - `actions.ts` planActions: hints of the baseline / checklist / validator → de-duplicated, staged field changes
 * - `engine.ts`  evaluateEngine: which routes an engine trace verifies on the current exportId
 * - `types.ts`   result types, STAGES
 */
export * from './types';
export { runGate, GATE_BASIS, HEADLESS_SKIPPED_RULES } from './gate';
export { planActions, checklistCall, type PlannerInput, type PlannerOutput } from './actions';
export { evaluateEngine } from './engine';
