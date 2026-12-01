# Engine trace check (Phase 5, worker D)

Compares what the Unreal plugin recorded (`.cftrace.jsonl`, format `combatforge.trace.v1`, see `schema.ts`) with what
the studio's timing rules predict (ARCHITECTURE §11.2, docs/phase5-contract.md §4 and §4.1 rules 1–14). All numbers
come from the shared libs: `buildFeelTimeline`, `normalizeContacts` / `predictContacts`, `canTakeLinkAt`,
`tickAtMoveFrame`, `attackerTickAt`.

## Files

| File | What |
|---|---|
| `parse.ts` | `parseEngineTrace(text)` → `{ok, trace, problems[{line, severity, code, message}], lines}`; `serializeEngineTrace(trace)` (stable field order, golden files). |
| `predict.ts` | `predictExecution(move, contacts, {feel, end, frames, carryIn})` (one execution, relative ticks), `predictTransition(source, link, contacts)` (§4.1 rule 1), `assembleTrace(executions)` (absolute clock, victim merged across hand-overs), `buildPredictedTrace`, `handoverTickOf`. |
| `scenario.ts` | `validateScenario` / `parseScenarioText`, `predictScenarioTrace(project, scenario, {frames, exportId})` (the complete predicted trace), `scenarioFromRoute(project, {routeId \| moveIds, victim, contacts, ...})`, `scenarioContacts`. |
| `geometry.ts` | Geometric contact prediction of a scenario: `predictScenarioGeometry(project, scenario, steps, feel)` (the viewport's `computeHitAnalysis` per step, dummy placed from `distanceMeters` / `lateralMeters`, chain carry), `moveGeometry`, `forwardReachFix`, `describeMiss`, `scenarioHurtboxes`, `GEOMETRY_CONVENTIONS`. |
| `compare.ts` | `compareEngineTrace(project, trace, {expectedExportId, toleranceTicks, scenario, expectedContacts, lines, parseProblems})` → `TraceReport`; `formatTraceReport`. |
| `fixtures/example{1,2}.cftrace.jsonl` | Hand-written traces of ARCHITECTURE §11.9 examples 1 and 2 (pinned by `compare.test.ts`). |
| `../../mcp/tools/trace.ts` | MCP tools `trace_compare`, `trace_predict`, `trace_scenario_from_route`, `trace_validate_scenario`. |
| `../../features/enginecheck/` | `EngineCheckPanel` (no props, store-driven): load a trace, PASS / FAIL headline, findings, contact differences, check table. |

## Expected tick of every event

T = contact tick, N_a / N_v = attacker / victim hitstop after `hitstopScale`, S = hitstun (hit) or blockstun (block).
Ticks are 60 Hz combat-clock ticks from the trace start; per execution they are relative to its `move_start`.

| Event | Tick | Fields |
|---|---|---|
| `move_start` | first step: 0; link target: the hand-over tick = first tick whose source move clock ≥ c (c = total: `moveEndTick + 1`) | `from = {exec, moveId, linkId, frame: c}` |
| `contact` | first tick whose move clock ≥ F | frame, hitboxId, victim, blocked |
| `hitstop_end` attacker | first tick no longer held: freeze T + N_a + 1; slow: the same (the clock advances slowScale meanwhile) | `contactTick` = last contact that started / extended the stop, `startTick` = the contact that started it, `heldTicks = tick − startTick − 1` (= N_a unless extended), `mode` |
| `hitstop_end` victim | T + N_v + 1 | as above; `mode` = the move's hitstop mode |
| `victim_actionable` | T + N_v + S + 1 (no get-up) | `contactTick`, `reaction` = authored type, `blockstun` when blocked, `none` when no reaction is authored |
| `cue` | first tick whose move clock ≥ trigger frame + delay (on_whiff: last active frame + 1, only without any contact) | cueId, cueType, trigger |
| `move_end` finished | `moveEndTick` (the tick showing the last frame with no stop left) | frame = total − 1 |
| `move_end` link | the hand-over tick (same tick as the target's `move_start`, written first) | frame = c − 1, reason `cancelled` (also for an end-of-move link) |

Rules applied: no `hitstop_end` when N = 0; a stop is extended only by a contact of the same execution landing before
its end tick; a contact of a later execution restarts the victim (the earlier victim stop is written only if it had
already ended); `victim_actionable` is omitted only when a later contact lands on a tick before it (a contact on that
very tick = gap 1, the event is written first); source cues that have not fired before the hand-over are dropped; a
source slow_mo ends at the hand-over; a slow attacker stop still running at the hand-over carries into the target
(target frame k on T + attackerTickAt(c − F + k), its `hitstop_end` keeps the source exec). Same-tick order:
`hitstop_end`, `victim_actionable`, `move_end`, `move_start`, `frame`, `contact`, `cue`.

Worked numbers (§11.9 example 1, freeze 6 / 8, flinch 20): contact 8, attacker `hitstop_end` 15 (held 6), victim 17
(held 8), `move_end` 35 (frame 29), `victim_actionable` 37. Example 2: hand-over on 20 (c = 14), target contact 36,
no `victim_actionable` in between (true combo); with target startup 17 the target hits on 37 and
`victim_actionable` 37 is written before that contact. A contact on the LAST frame (29, N_a 6): `move_end` 35, attacker
`hitstop_end` 36.

## Checks the comparator makes

Rule conformance, per execution (engine contacts as input, each execution anchored at its own `move_start`):
`contact_tick`; `attacker_hitstop_end_tick`, `attacker_held_ticks`, `attacker_hitstop_contact_tick`,
`attacker_hitstop_start_tick`, `attacker_hitstop_mode`; the same five for `victim_`; `victim_actionable_tick`,
`victim_actionable_contact_tick`, `victim_reaction`; `cue_tick`, `cue_trigger`, `cue_type`; `move_end_tick`,
`move_end_frame`, `move_end_reason`; `transition_frame`, `target_start_tick` (links); `move_clock` (only when the
trace has `frame` samples). Missing events (`expected` set, `actual` null) and unpredicted events (the reverse) are
failed checks. Tolerance applies to tick metrics only (default 0).

Contact prediction (separate): `missing`, `extra`, `frame`, `blocked`, `hurtbox` (G8) against the scenario (forced: the injected
contacts, errors; geometry: the geometric prediction, errors, each difference with `geometry` = studioFrame,
engineFrame, framesLate, separation in m on both frames, closest approach, dummy pose; bone-attached hitboxes:
warnings), the caller's `expectedContacts` (errors) or `predictContacts` (warnings; `blocked` not compared). A geometry
scenario whose link needs a hit that misses gives `geometry_link_not_taken` (the engine stops there and writes the
trace up to the break; when both agree on the step the finding is info `chain_broken`); `geometry_unpredicted` (error)
when the geometry scenario does not resolve against the project (no prediction at all). A bone / socket hitbox is
`predictable: false`: a warning here, `not_predictable` in the gate.

## Geometric prediction (geometry scenarios, conventions G1–G13 of docs/phase5-contract.md §4.2)

Same hit test as the Studio dummy and the Duel (`createStudioHitTest` in `features/viewport3d/studioHits.ts`),
played as a forward simulation (`predictScenarioGeometry`):

- Dummy at three.js `[-lateral, 0, distance]` (+Z forward, +Y up, right = −X; UE X = studio z, UE Y = −studio x),
  facing the attacker's tick-0 root (yaw 180 straight ahead), that yaw for the whole scenario. Hurtboxes: the default
  body capsule or `victim.enemyId`'s (no windows).
- Per step: attacker root = `getRootSampler(move, target)` with target = the dummy on the step's move_start tick (fixed).
  Step 0 faces forward; step n+1 starts at step n's root on frame c − 1, faces the target unless it has targeting.
- Per shown move frame f of any hitbox window: tick = first tick whose move clock (`predictExecution` with the contacts
  so far, carryIn) shows f; dummy = tick-0 placement + the victim offset after that tick's advance. The victim is one
  state for the scenario (the feel timeline's victim model, as the plugin's sim): hitstop first, then stun / knockback /
  launch advance by the global time scale of the execution running on the tick; a contact restarts it from the current
  offset and height along the attacker's world facing at the contact frame. The step is simulated on a copy, then
  replayed with only the contacts before the hand-over. Every hitbox not yet landed is tested; a hit adds a contact,
  which re-times the later frames and starts moving the dummy.
- G8: on a box vs box tie among equal damageMultipliers `hurtboxTie` lists the tied hurtboxes (warning
  `hurtbox_tie_not_judged`; a different engine choice is a warning).
- chain_broken: a geometry trace that stops at the step whose link the studio says is never taken agrees (findings
  `chain_broken` / `geometry_link_not_taken` are info).
- `distances` per frame carry the tick; `StepGeometry.victimAt` the dummy per tested frame (step space); `marginal`
  (G9, 1 mm on the deciding frame); bone-attached hitboxes `predictable: false`.
- `scenarioReachFix` (scenario.ts): the smallest forward hitbox shift (0.01 m, ≤ 2 m) that lands the hit in that step,
  replaying the whole scenario. `moveGeometry` / `forwardReachFix`: the viewport's still-dummy view of one move.

Comparison: contact frames must be equal; a one-frame difference on a marginal hitbox is `marginal_placement`
(warning, `ContactDifference.marginal`); `contact.hurtboxId` (optional) must equal the studio's weak point (kind
`hurtbox`). See docs/AI_PIPELINE.md §5.

Findings: `stale_export`, `export_id_missing`, `unknown_move`, `unknown_link`, `link_target_mismatch`, `unknown_hitbox`,
`no_move_end`, `trace_ends_early`, `contact_not_allowed` (hitbox twice, frame outside the move, frame at / after the
transition), `cancel_without_link`, `interrupted` (info), `multiple_victims`, `scenario_mismatch`, `scenario_name`,
`not_modelled`, `parse_*`; geometry scenarios add `chain_broken` (info), `geometry_link_not_taken`,
`geometry_unpredicted`, `unknown_enemy`, `marginal_contact`, `hurtbox_tie_not_judged`.

`ok` = no failed rule check, no error finding, no error contact difference.

## Not modelled exactly (reported as `not_modelled` warnings)

- A target contact landing inside a slow stop carried over from the previous move (the two stops would merge).
- An own slow stop of the target after a carried slow stop that left a fractional move clock.
- A slow_mo cue that fired more than once and outlasts a hand-over.
- Slow-mo running during a slow stop that is still running at a hand-over.
- More than one victim in one execution: only the first victim is checked.

## Open points

- Predicted traces number executions from 0 (scenario step index); the comparator matches scenario steps by order, so
  another first number only matters for byte-level golden diffs.
- The predicted trace always writes `hitstop_end.startTick`; the reader treats a missing one as `contactTick`.
- `frame` samples: only `frame` is compared (1e-3), `timeScale` is not.
