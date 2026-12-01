/**
 * Baseline (Phase 5): per weapon class target ranges for every number that decides how a hit feels,
 * the evaluator that holds a move / route / weapon against them, the plan that drafts a target sheet,
 * and reference profiles built from measured values of a reference game.
 *
 * - `defaultTable.ts` the built-in light / medium / heavy table and why each range is what it is
 * - `adjust.ts`       intensity / tempo knob and the named adjustments ("heavier", "snappier", …)
 * - `roles.ts`        which role a move plays (explicit, name, multi-hit, route position, damage)
 * - `profiles.ts`     profile lookup, inheritance and the resolved (tuned) profile of a weapon
 * - `evaluate.ts`     evaluateMove / evaluateRoute / evaluateWeapon (+ compact agent form)
 * - `plan.ts`         planBaseline: target sheet per hit for a brief
 * - `reference.ts`    measured values → `reference` profile (format + unit / fps conversion)
 * - `sanitize.ts`     `project.baseline` file sanitizer (used by lib/projectIO)
 * - `edit.ts`         draft mutations shared by the store and the MCP tools
 */
export * from './adjust';
export * from './defaultTable';
export * from './edit';
export * from './evaluate';
export * from './plan';
export * from './profiles';
export * from './reference';
export * from './roles';
export * from './sanitize';
