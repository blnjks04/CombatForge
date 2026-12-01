# AI hit-feel pipeline: from a brief to verified data

This is the walk-through for an agent that drives CombatForge over MCP with no screen. The input is a short brief, for
example "greatsword, heavy, 3 hits, the last one knocks down", and optionally a motion (GLB). The output is a combo
route that:

1. sits inside the baseline target ranges for its weapon class,
2. draws no complaint from the validator or the Lab feel checklist, and
3. matches what the studio predicts when Unreal plays it.

The server's `instructions` (src/mcp/instructions.ts) hold the short form of this page. The goal and scope are in
`docs/intent/ai-agent-pipeline.md`. `docs/phase5-contract.md` is the Phase 5 working contract, kept as history; the
reference is `docs/ARCHITECTURE.md` §12.

All numbers are 60 Hz frames or ticks, and meters. Every mutating tool call is one undo step (`project_history`).

## 0. The loop in one picture

```
brief ─► project / weapon / tuning ─► baseline_plan ─► author moves (+ motion_* with a GLB)
                                                              │
                     ┌────────────────────────────────────────┘
                     ▼
              pipeline_gate ──► apply every action of nextStage ──► pipeline_gate …   (criteria 1 + 2)
                     │ baseline.pass && rules.pass
                     ▼
     ue_run_scenario per route ──► pipeline_gate {traces} ──► done / readyForPerson     (criterion 3)
                     │
                     ▼
              hand over to the person ──► feedback words ──► baseline_assign + pipeline_apply_plan ──► loop
```

## 1. Set up: project, weapon, tuning

| Step | Tool | Notes |
|---|---|---|
| New or existing project | `project_new {preset}` / `project_open {path}` | `blank_project` is an empty start. |
| Weapon | `weapon_edit {action:"create", fields:{name, category}, emptyMoves:true}` | The category sets the weight class: `twin_daggers` is light; `katana` / `straight_sword` / `spear` are medium; `greatsword` is heavy. The class chooses the default baseline profile. |
| Feel words in the brief | `baseline_assign {weaponId, adjustments:[…]}` | See section 7. Stored on the project and relative to the current values. |

## 2. Plan

`baseline_plan {weaponId, hits, ending}` returns, for each hit, the role (opener / followup / finisher …), the recipe and
recipe intensity, the target range of every metric, and suggested values: phase lengths, hitstop
attacker / victim, shake, hitstun, blockstun, knockback and reaction type. `ending` is the reaction of the last hit:
`flinch`, `stagger`, `launch` or `knockdown`.

The plan already folds in the weapon's intensity and tempo, so plan after `baseline_assign`, not before.

## 3. Author

Without a motion, for each hit i of the plan:

1. `move_create` with a startup / active / recovery window from the suggested phase lengths, a hitbox on the active
   frames, and an `on_hit` `attack_cancel` window right after the active frames on every hit but the last (that window
   is where the next hit can be entered).
2. `move_recipe {moveIds: [moveId], recipe, intensity}` with the plan's recipe. It authors the hit reaction, hitstop and the feel
   cues in one go.
3. `move_update` with the plan's hitstop and reaction type where they differ from the recipe.

Then `move_link {action:"add", condition:"on_hit"}` from each hit to the next, and
`route_edit {action:"create", moveIds}` for the route.

### 3a. With a GLB

| Step | Tool | What it gives |
|---|---|---|
| What is in the file | `motion_inspect {path}` | Skeleton (bones, parents) and clips (name, durationSec, `frames` = the 60 Hz frames that play the clip once), `fitScale`, `tipBone`. |
| Read one clip | `motion_analyze_clip {path, clip, moveId?}` | `rootMotion` segments fitted to the clip's root travel (with `fitError`, `inPlace`), and a `swing` proposal per swing with evidence: peak frame and speed, active frames, startup / recovery, arc, reach, a suggested motion type. |
| Fit the move to the clip | `motion_apply_clip {path, clip, moveId, rootMotion:"extract", windows:"proposal"\|"keep"}` | One undo step: `totalFrames`, `clipBinding` (with `rootMotionBone`) and the extracted root motion; `windows:"proposal"` also writes the swing's windows and moves the hitboxes into them. |

The clip decides the length. Its windows then go through the same gate as hand-authored ones. If the frames stage keeps
asking for a different startup than the clip gives, that is a real conflict between the clip and the baseline. Report it
to the person instead of stretching the clip by hand.

## 4. The gate loop (criteria 1 and 2)

```
pipeline_gate {weaponId, brief:{hits, ending}}
```

### Reading the result

| Field | Meaning |
|---|---|
| `done` | All three criteria pass. |
| `readyForPerson` | `done`, and the engine evidence is a real engine recording, not the studio's own stand-in trace. |
| `criteria.baseline` | `pass`, profile / intensity / tempo, `moves` and `routes` tallies (pass / fail / incomplete / na), `failingMetrics`, `missingMetrics`, `issues`, and the `brief` check. `blockers` appears when the scope cannot be judged at all. |
| `criteria.rules` | `pass`, `threshold`, `validator` and `checklist` counts by severity with `violations`, `rulesNotRun`, `issues`. |
| `criteria.engine` | `pass`, `expectedExportId` (the exportId the engine has to run), `requirePlacement`, `units` (one per route, plus each attack that no route contains) with `status`, `timing`, `placement`, `placementDetail`, `misses` / `studioMisses`, `studioPlacement`, and the traces given. |
| `remaining` | What is left per criterion: baseline issues, rule violations, unverified engine units. |
| `nextStage` | The first stage that still has work. |
| `nextActions` | The actions of `nextStage` only (`allStages:true` lists them all; later stages are provisional). |
| `stuck` | What has no automatic fix at or before `nextStage`. |
| `stages` | One line per stage on what it covers. |

Each action has the shape `{step, stage, key, moveId?, routeId?, field, current, target, change, because[], hint, unmet?, apply}`:

- `apply` is a ready call, `{tool, args}`, of `move_update` / `move_retime` / `move_link` / `move_recipe`. Run it as it is.
- `apply: null` means the action needs a decision: read `hint`. Engine actions are null, except reach fixes (a hit
  that does not land at the scenario's spacing; see criterion 3), which carry a ready `move_update`.
- `because` names every metric, rule and validator code behind the action. One field gets one action, even when several
  checks point at it.
- `unmet` lists constraints the chosen value still cannot satisfy. These are usually a conflict between two ranges, and
  worth reporting.

### Stage order

`structure → frames → hitstop → windows → reaction → route → cues → engine`

| Stage | Covers |
|---|---|
| structure | Data that must exist before any number means anything: moves, hitboxes, links, an authored hit reaction / hitstop, validator errors with no automatic fix. |
| frames | Phase lengths (startup, active, recovery) under the total, real-time, block-advantage and 30 fps constraints. |
| hitstop | Attacker / victim hitstop and hit shake, with the victim ≥ attacker split and escalation along the route. |
| windows | Cancel windows: hit-confirm length, cancels before the contact, a cancel in a long recovery. |
| reaction | Hitstun (range, advantage on hit, TRUE COMBO into the next hit), blockstun (range, advantage on block), knockback, reaction type. |
| route | Damage escalation and route tempo. |
| cues | Swing before the contact, on_hit impact, camera shake, finisher accents, intensities. |
| engine | Reach fixes when a hit does not land; export, run the route scenarios in Unreal (geometry contacts), give the traces to the gate. |

Apply **every** action of `nextStage`, then call `pipeline_gate` again. Each later stage is recomputed from the new
values; a startup change, for example, moves every TRUE COMBO gap. Applying only the first stage per round is what makes
the loop converge.

### How a value is chosen

For each field the gate collects every constraint on it: hard limits, the field's own target range, derived limits (an
advantage range turned into a hitstun range, the TRUE COMBO gap into the next hit, hit-confirm room), checklist limits,
and the escalation along the route. It picks the value nearest the current one inside all of them. When they do not
intersect, it takes the value that satisfies the stronger ones (in that order) and lists the rest in `unmet`. So an
applied action does not break a number that already passes.

### When to stop editing

Stop the edit loop when `criteria.baseline.pass && criteria.rules.pass`. After that, `nextStage` is `engine`. Its
actions have `apply: null`, except reach fixes: when the studio's own geometry says a hit stops short of the dummy
(`studioPlacement: "misses"`), apply them first (one step at a time: a later hit can only be judged once the earlier
one lands and its link is taken), then run the engine.

**Never edit data to make an engine mismatch go away.** A trace whose timing disagrees with the prediction
(`mismatch`), or whose contacts differ from the studio's geometric prediction (`placement_mismatch`), means the plugin or
the export is wrong, not the tuning. Report it with the `worst` checks and the contact differences. Only `misses` (the
engine and the studio agree a hit does not land) is a data problem.

## 5. Criteria: exact definitions

All three are judged over a **scope**:

- The scope's routes are `routeIds`, or every route of the weapon when it is not given.
- The scope's moves are the moves of those routes when `routeIds` is given, otherwise every move of the weapon.

In criteria 1 and 2 contacts are predicted with no geometry: one contact per hitbox on the hitbox's first frame (a move
with no hitbox gets one contact on its first active frame). This is the same basis the validator and the Balance Sim
use. Criterion 3 also checks placement, with the geometric prediction below.

### Criterion 1: baseline

`pass` requires all of:

- No blockers. A blocker is a scope with no attack, a route without an attack, or a brief with more than one hit and no
  route.
- The brief, when given, is met: every route of the scope has `hits` attacks, and the last attack's reaction type is
  `ending`.
- Every attack move of the scope evaluates `pass` against its role's target ranges (`baseline_evaluate_move`). Missing
  data counts: a metric with no authored value makes the move `incomplete`, which is not a pass.
- Every route of the scope evaluates `pass` (or `n/a`) as a route (`baseline_evaluate_route`). This covers the
  TRUE COMBO links, hitstop escalation, damage rise, ticks per attack, and the ending.

The ranges come from the weapon's profile (by default, the category's class), scaled by its intensity and tempo
(`baseline_get_targets`).

### Criterion 2: rules

`pass` = zero violations. A violation is an issue at or above `threshold` (default `info`, i.e. strict: anything either
tool says counts).

- Validator: `validate_project` issues in the scope, meaning those on a scope move, those on the weapon, and
  project-level ones. Enemy issues are counted as `outOfScope` and do not fail the gate.
- Checklist: the Lab feel checklist (`validate_checklist`) for each scope move.
- `rulesNotRun` names what cannot run headless. Today that is `slow_response`, which needs the 3D rig's response frame.
  The person checks it in the Lab.

### Criterion 3: engine

A **unit** is a route of the scope, or an attack move that no route of the scope contains. Each unit has two checks.

**Timing** (`timing`) is `verified` by a trace that meets all of these:

- It plays exactly the unit's moves, in order, as the main actor (`player`, else the first actor of the trace).
- Its dummy takes the hits (victim `hit`).
- Its header carries the expected exportId. By default that is the current project's, as computed by the UE export.
- Its rule checks pass in `compareEngineTrace` (on the engine's own contacts), with no error finding; in a forced run
  the contacts must also equal the injected ones. A forced run or a geometry run can verify it.
- It was recorded by an engine. The studio's predicted trace (`trace_predict`) counts only with `allowStandIn:true`, as
  a dry run.

**Placement** (`placement`) is `verified` by a geometry run (scenario `contacts: "geometry"`, given to the gate with its
`scenarioPath`) that meets the same conditions and whose contacts equal the studio's geometric prediction (below), with
every hit of the route landing. Its other values:

| Placement | Cause |
|---|---|
| `not_run` | No geometry run covers the unit (forced runs say nothing about placement). |
| `differs` | The engine's contacts differ from the studio's geometric prediction: frames early / late, missing or extra. `placementDetail` gives the separation in meters on both frames. A plugin / export problem. |
| `misses` | Both agree, but a hit does not land (or a link needing it is never taken: the engine stops there and writes the trace up to the break, `chainBroken: true`). The data has to change: `misses` gives the closest approach and `forwardFixMeters`. |
| `not_predictable` | A hitbox is bone-attached; the studio cannot place it without the rig. |
| `stale` / `stand_in` / `not_verified` | As for timing. |

The unit's `status`, in the order it is decided:

| Status | Cause |
|---|---|
| `not_verified` | No expected exportId, or a trace header without one. |
| `stale` | The trace ran other data (another exportId). |
| `mismatch` | The timing comparison failed. |
| `stand_in` | The trace is the studio's own prediction and `allowStandIn` is off. |
| `not_run` | No trace covers the unit, including block runs and runs of only part of a route. |
| `placement_mismatch` / `misses` / `not_predictable` | Timing is verified, placement is `differs` / `misses` / `not_predictable`. |
| `timing_only` | Timing is verified, but no geometry run covers the unit: its hits were never seen landing in the engine. |
| `verified` | Timing and placement verified. |

If several traces cover a unit, the best timing and the best placement win. `pass` = at least one unit and every unit
`verified`. `requirePlacement: false` makes timing alone enough (a forced run verifies; placement is still reported).
Use it only when the person accepts unchecked placement.

When placement is not verified, the gate also runs the studio's own geometry at the default spacing (1.6 m ahead, the
default body) and reports `studioPlacement` (`lands` / `misses` / `not_predictable`). When it is `misses`,
`studioMisses` lists the hits that stop short, and the engine stage starts with reach fixes: a ready `move_update` that
moves the hitbox forward by `forwardFixMeters` (the smallest shift, in 0.01 m steps up to 2 m, that lands). The same
reach fix comes with a `misses` engine run. A run with the dummy elsewhere (`distanceMeters` / `lateralMeters`) is
judged at its own spacing.

`done` = criteria 1, 2 and 3 all pass. `readyForPerson` = `done` and no stand-in trace was used.

### The geometric prediction (placement)

Both sides implement the same conventions, G1–G13 of `docs/phase5-contract.md` §4.2: the studio in
`src/lib/engineTrace/geometry.ts` (`GEOMETRY_CONVENTIONS`), the Unreal plugin in its scenario runner. In short:

- **Placement (G1, G2, G12).** The attacker starts at the origin facing forward. The dummy stands `distanceMeters` ahead
  and `lateralMeters` to the right (default 1.6 / 0), facing the attacker, and keeps that yaw. Its hurtboxes are the
  default body capsule (r 0.35, height 1.8) or `victim.enemyId`'s authored ones (their windows do not apply).
- **Attacker (G3, G10, G11).** Hitboxes follow the step's root motion and targeting (tracking turn, warp, as
  `lib/targeting` computes them) toward the dummy's position on the step's first tick, fixed for the step. Step 0
  never turns at tick 0.
- **Chains (G6, G11).** The next step starts where the previous root stood on its last shown frame. Without targeting
  it turns to face the dummy; with targeting it keeps the carried facing and tracks.
- **The dummy moves (G4, G13).** On every tick it stands where the feel timeline's victim model puts it: knockback
  along the attacker's facing after the victim hitstop, eased over `knockbackFrames`, plus the launch arc. It is one
  state for the whole scenario: it keeps sliding through a hand-over, and every new contact restarts it from its current
  position and height (a juggle hit relaunches from where the victim is).
- **Forward simulation (G5).** Move frame f is tested on the tick that first shows it (hitstop holds frames back),
  against the dummy on that tick. The test is discrete, with no sweep. A hitbox lands once per execution, on its first
  overlapping frame, and the weak point wins (G8, `contact.hurtboxId`). A link that needs a hit that misses is never
  taken (`geometry_link_not_taken`); the engine stops there and writes the trace up to the break (`ue_run_scenario`
  returns `chainBroken: true` with it).
- **Bone hitboxes (G7).** Bone-attached hitboxes are tested in root space and flagged "not predictable without the rig".
- **Tolerance (G9).** Contact frames must be equal. A hitbox within 1 mm of touching / missing on its deciding frame
  is `marginal` (warning `marginal_contact`). A one-frame difference there is `marginal_placement` (a warning, not a
  mismatch). Any other difference is a `placement_mismatch`: the two implementations disagree, a bug to report, never
  a data fix.

Both sides are checked against each other (`src/lib/engineTrace/geometry.test.ts`):

- The UE 5.7 geometry goldens in `unreal/Fixtures/feel_showcase` (`light12_geometry`, `chain_geometry`,
  `whirl_geometry`, `launch_geometry`, `step_geometry`, recorded by the runner that follows G1–G13) compare clean
  against this prediction, event for event, with the same hurtbox on every contact and no marginal hitbox. The whirl
  route's second hit lands at frame 20 / tick 86 with the dummy slid to 3.02 m; the launch finisher hits the airborne
  dummy at 1.39 m.
- The plugin's `-GeometryTest` cases (`geometry.cfgeomtest.json`: carry with lock-on onto a sliding dummy, carry with
  tracking, tracking + warp with a lateral offset, an enemy's weak point plus a bone hitbox) give the same contacts
  (frame, tick, hurtbox), the same unattached hitboxes and the same attacker / dummy roots on every shown frame, within
  0.01 cm / 0.01°.

What a verified placement does not cover is listed in the gate's `criteria.engine.notJudged` (section 10).

## 6. Engine (criterion 3)

Once per Unreal project: `ue_install_plugin {project}` copies the CombatForge plugin, enables it with
GameplayAbilities, writes the compiled data and points the plugin's Data File Path at it. Then build the project once.
It needs a C++ toolchain.

First apply the engine stage's reach fixes, if any. Then, for each route of the scope (an attack outside every route:
`moveIds` instead of `routeId`):

```
trace_scenario_from_route {routeId, contacts:"geometry", outPath:"<route>.cfscenario.json"}   → scenario + geometry
ue_run_scenario {project, scenarioPath}                → {ok, trace, exportId, result, comparison}
pipeline_gate {weaponId, traces:[{tracePath: trace, scenarioPath}, …]}
```

A geometry run verifies timing and placement in one go. `ue_run_scenario {project, routeId}` (forced contacts) verifies
the timing only: its unit stays `timing_only`.

- `ue_run_scenario` compiles the session project as it is now, runs the scenario headless in Unreal (the
  `CombatForgeScenario` commandlet; no window, no GPU) and already compares the trace (`comparison`). The gate re-reads
  the trace file, so it judges the data the session holds now.
- Pass `scenarioPath` with the trace when the run used a scenario file (a geometry run without its scenario is not
  recognised). Pass `routeId` when the run used `routeId`: the gate rebuilds the same scenario (forced contacts, a hit
  dummy).
- Without Unreal: `trace_scenario_from_route` + `trace_predict` give the studio's own trace, and
  `pipeline_gate {traces, allowStandIn:true}` is a dry run of the comparison. `readyForPerson` stays false.
- A geometry run whose link needs a hit that does not land stops there (`chainBroken:true`, the trace up to the break).
  Give that trace with its `scenarioPath`: when the studio predicts the same break, the unit's placement is `misses`
  with a reach fix (its timing still needs a full run).
- `ue_write_data` rewrites the data file a running editor watches (it hot-reloads between moves). `ue_export_files`
  writes the whole export, `Scenarios/*.cfscenario.json` included.

Real recordings exist as fixtures: `unreal/Fixtures/feel_showcase`, recorded on UE 5.7.4. The forced runs alone give
`timing_only` for the four showcase routes (`verified` with `requirePlacement:false`); with the geometry goldens of the
same routes (`chain_geometry`, `whirl_geometry`, `launch_geometry`, `step_geometry`, passed with their `scenarioPath`)
placement is verified too. The tests in `src/lib/pipeline/gate.test.ts`, `src/lib/engineTrace/geometry.test.ts` and
`src/test/pipeline.tools.test.ts` pin this. One changed number (for example the attacker hitstop of light 1) makes every
recording `stale`.

One verification on the minimal `unreal/HostProject` (UE 5.7, the plugin already built) takes about 6 s for a
three-hit route: engine start, the scenario, and the comparison. The first run after a fresh copy takes about 9 s.
Building the plugin from scratch takes about 40 s, and an up-to-date build about 1 s, so build after every
`ue_install_plugin`. A data change needs no rebuild: run on the new data (`ue_write_data`, or no `dataPath` at all).

## 7. Feel words

| Words (EN / KO) | Adjustment | Effect |
|---|---|---|
| heavier, weightier, heavy / 묵직하게, 무겁게, 묵직 | `heavier` | intensity +0.25, tempo −0.1 |
| lighter, light / 가볍게, 가벼운 | `lighter` | intensity −0.25, tempo +0.1 |
| snappier, snappy, faster, quicker / 빠르게, 경쾌하게, 날렵하게 | `snappier` | tempo +0.2 |
| slower, sluggish / 느리게, 굼뜨게 | `slower` | tempo −0.2 |
| more impact, punchier, harder, impactful / 타격감 강하게, 세게, 강하게 | `more_impact` | intensity +0.25 |
| less impact, softer, subtler / 약하게, 부드럽게 | `less_impact` | intensity −0.25 |

- Intensity scales hitstop, shake and knockback.
- Tempo divides the startup, recovery, total and stun ranges (> 1 is snappier).
- Both are clamped to 0.5–1.5.
- `baseline_assign {adjustments}` takes the words or the ids. The person's own phrase works too: degree words and
  request endings are ignored, so "더 묵직하게", "좀 더 빠르게 해줘" and "a bit snappier, please" are one step each.

**A word alone barely changes a result that already passes.** The ranges move, but the old values usually still sit
inside the wider ranges. After a feel word, call:

```
baseline_assign {weaponId, adjustments:["heavier"]}
pipeline_apply_plan {weaponId, routeId?, parts:["weight"] | ["weight","timing"]}
pipeline_gate … (loop as in section 4)
```

`pipeline_apply_plan` writes the plan's values at the new tuning onto the route's attacks, as one undo step:

- `weight` writes hitstop, shake, knockback and the on_hit camera-shake intensity.
- `timing` writes the phase lengths. Leave it out when the moves were fitted to clips (section 3a): the clip sets the
  length, and `timing` would move the windows away from the motion.

Hitstun, blockstun and cancel windows are left alone. The gate re-derives them, because they decide the TRUE COMBOs and
the advantage.

## 8. Hand over to the person

When `readyForPerson` is true, tell the person:

- **What to play:** the route names and ids, and the moves in order.
- **The numbers:** per move, the phase lengths, hitstop attacker / victim, reaction and hitstun / blockstun; per route,
  the TRUE COMBO links (`baseline_evaluate_route`).
- **What the gate could not check:** `criteria.rules.rulesNotRun` (slow_response); what a verified placement does
  not cover (`criteria.engine.notJudged`, section 10): other spacings and victims than the scenario's (the scenario's
  victim is the default body or `victim.enemyId`); body-to-body blocking; lock-on at links in a game (`bLockOnAtLink`,
  default off); bone / socket hitboxes; which hurtbox is hit on a box vs box tie; a hitbox within 1 mm of the other
  outcome (G9). And anything left in `unmet`.

Their feedback in words goes back through section 7.

In the web app, the Feel Lab's **Baseline** tab shows the same gate for the active weapon, with the same numbers
`pipeline_gate {weaponId}` gives without traces: the three criteria with their counts, the engine units, `nextStage`
and its actions. Its engine units stay unverified there, because traces are given to the tool only.

## 9. Worked numbers (acceptance run, src/test/pipeline.acceptance.test.ts)

"Rounds" counts edit rounds until criteria 1 and 2 pass, starting from the plan-authored route.

| Brief | Rounds | What the rounds changed |
|---|---|---|
| Greatsword, heavy, 3 hits, knockdown | 2 | windows: a dodge_cancel on the finisher; reaction: hitstun +11 on hits 1 and 2 |
| Twin daggers, 5 hits, snappier, stagger | 1 | a dodge_cancel on the finisher |
| Katana, 2 hits, launch | 2 | a dodge_cancel; hitstun +4 |
| Rough draft (template moves, links, route) | 3 | recipes ×3; frames (startup +2/+2/+4, recovery +4/+6/+12); hitstun +14/+14 |
| Greatsword, then "heavier" + pipeline_apply_plan | 1 | hitstun +3/+2/+3 |

Greatsword result:

| Move | Total frames | Hitstop (attacker/victim) | Reaction | Hitstun | Blockstun |
|---|---|---|---|---|---|
| Slash 1 | 59 | 5/5 | flinch | 25 | 9 |
| Slash 2 | 63 | 8/9 | flinch | 28 | 10 |
| Finisher | 73 | 10/15 | knockdown | 50 | 18 |

After "heavier":

| Move | Total frames | Hitstop (attacker/victim) | Hitstun |
|---|---|---|---|
| Slash 1 | 65 | 6/6 | 28 |
| Slash 2 | 71 | 9/11 | 30 |
| Finisher | 81 | 13/19 | 53 |

Perturbation: random retime, hitstop, hitstun, blockstun, knockback and shake edits on all three briefs. With 25 seeds
each, every case converged within 4 rounds. With 300 seeds each, max 4 rounds.

**The whole pipeline, live:** `node scripts/pipeline-e2e.mjs --project <a UE project>` plays this guide over MCP from
start to finish. It runs the greatsword brief, takes the moves from a three-clip GLB (motion_*), loops the gate,
applies the reach fixes, verifies in Unreal with a geometry run (timing and placement), runs a deliberate miss (the
finisher's hitbox pulled back: the studio predicts the miss, the engine reports it, the gate gives the reach fix), then
takes the feedback "더 묵직하게" (weight only), re-exports, re-runs, and checks that the old
trace is reported stale. Without `--project` it skips Unreal and does a stand-in dry run. Use it as the regression check
after a change to the tools, the gate or the plugin.

## 10. Limits

- Contacts in criteria 1 and 2 are predicted, so placement (does the blade reach?) is judged only by criterion 3, at the
  scenario's spacing against the scenario's victim (the default body, or an enemy's hurtboxes with `victim.enemyId` /
  `trace_scenario_from_route {enemyId}`, G2). Bone-attached hitboxes are not predictable without the rig.
- A verified placement holds for the G1–G13 scenario model both sides share. `criteria.engine.notJudged` lists what
  it does not cover: other spacings and victims than the scenario's; body-to-body blocking (geometry runs disable actor
  collision); lock-on at links in a game (the component's `bLockOnAtLink`, default off); bone / socket hitboxes (root
  space on both sides); which hurtbox is hit on a box vs box tie of equal damageMultipliers (the engine's tie-break is
  not exact: warning `hurtbox_tie_not_judged`); and a hitbox within 1 mm of the other outcome (G9).
- `slow_response` needs the 3D rig and is never run headless.
- Advantage and TRUE COMBO numbers are unknown (never guessed) for a move without an authored hit reaction. That is a
  structure action.
