# Phase 5 contract — AI agent hit-feel pipeline

> Kept as history: this is the Phase 5 working contract, written before the code and partly superseded by decisions made during the work.
> The reference is `docs/ARCHITECTURE.md` §12; where the two differ, §12 is right.
> The hand-over rules (§4.1, rules 1–14) and the geometry conventions (§4.2, G1–G13) are restated as the definition in ARCHITECTURE §12.7.

Read `docs/intent/ai-agent-pipeline.md` first (the goal, who it is for, what "done" means, what is out of scope), then
`docs/ARCHITECTURE.md` §11 (schema v3, the timing rules in §11.2, the shared libs in §11.3). This file is the working
contract for the workers of Phase 5; when it disagrees with ARCHITECTURE §§1–10, this file wins.

## 1. What Phase 5 builds

An AI agent, with no screen, gets a short brief ("greatsword, heavy, 3 hits, last one knocks down") and a motion (GLB),
and loops on its own until:

1. the result is inside the target ranges of the **baseline table** for that weapon class (or of measured reference values),
2. the **validator** and the **feel checklist** report nothing,
3. what the **engine recorded** (hit ticks, hitstop lengths, ...) equals what the studio predicted,

and only then a person plays it and gives feedback in words.

| Piece | What it is |
|---|---|
| MCP server | stdio MCP server exposing the studio: project read / write, analysis, Balance Sim, Duel bot fights, validator, checklist, recipes. Same calculation code as the web UI. |
| Baseline | Per weapon class target ranges for every feel number, evaluation of a move / route against them, replaceable by measured values of a reference game. |
| Motion intake | Read a GLB without a browser: clips, length, root motion extraction, swing analysis that proposes startup / active / recovery. |
| UE5 v3 export + plugin | All v3 data reaches Unreal. A GAS-based plugin runs it with exactly the §11.2 timing rules and records a trace. |
| Engine trace check | Compare an engine trace with the studio's prediction, tick for tick. |

## 2. Ownership (Phase 5-1, one shared working tree, parallel)

| Worker | Owns (may create / edit) |
|---|---|
| A `mcp-core` | `src/mcp/**` except the files listed for B–E and `toolkit.ts`; `vite.mcp.config.ts`; `package.json` scripts; `.mcp.json`; `scripts/mcp-*`. May move pure logic out of UI-bound feature files (`features/inspector/feelRecipes.ts`, `features/lab/checklist.ts`, `features/duel/duelBot.ts`, ...) into headless-safe modules when needed, keeping every export and behaviour. |
| B `baseline` | `src/lib/baseline/**`; `src/mcp/tools/baseline.ts`; the baseline field in `src/types/combat.ts`, `src/lib/projectIO.ts`, `src/lib/factories.ts`; baseline actions in `src/store/useCombatStore.ts`; `src/features/lab/**` (one Baseline section). |
| C `ue5-v3` | `src/features/exporters/**` except `validator*`, `ValidatorPanel*`, `navigateToIssue*`; `unreal/**`; `src/mcp/tools/unreal.ts`; `src/test/ue5*.test.ts`, `src/test/exporters.matrix.test.ts`. |
| D `engine-trace` | `src/lib/engineTrace/**` (`schema.ts` is frozen, §4); `src/mcp/tools/trace.ts`; `src/features/enginecheck/**` (new). |
| E `motion-intake` | `src/lib/motion/**`; `src/mcp/tools/motion.ts`; `src/features/viewport3d/**`; the root-motion editor in `src/features/inspector/MoveSections.tsx` (one "extract from clip" control). |

Frozen for everyone (ask the orchestrator with `ask`): `src/mcp/toolkit.ts`, `src/lib/engineTrace/schema.ts`,
`src/types/**` and `src/lib/**` outside the paths above, `src/store/**` outside B's actions, `src/components/**`,
`src/App.tsx`, `e2e/**`, configs, `docs/ARCHITECTURE.md`, `README.md`, `docs/intent/**`.

Working rules in the shared tree:

- Edit only your paths. If you need a change elsewhere, work around it locally when reasonable and report it; if you
  cannot, `ask`.
- **No git commit, stash, checkout, restore, reset, clean.** Other workers' uncommitted work is in the same tree.
- **No `npm install` / new dependency.** `@modelcontextprotocol/sdk` 1.32 and `zod` 4 were added for this phase; nothing else.
- **No `npm run build`, no `npm run test:e2e`** in 5-1 (shared `dist/`, shared ports). Do not use ports 5173 / 4173.
  Dev server for a visual check: `npx vite --port <yours> --strictPort --bypass-lock` (B 5502, D 5504, E 5505), stop it
  when done.
- `npx tsc --noEmit` checks the whole project: zero errors **in your paths**. An error in another worker's in-progress
  file is not yours: mention it in the report, do not touch the file.
- Unit tests live next to the code (`*.test.ts(x)`), run with `npx vitest run <your dirs>`. Tests that need Node instead
  of jsdom start with `// @vitest-environment node`.
- Constraints from the intent: schema v3 files and the five presets keep loading and keep their numbers; **an absent new
  field means the old behaviour, bit-identical**; every existing unit test and `data-testid` stays. `PROJECT_SCHEMA_VERSION`
  stays 3: new project data is optional fields.
- UI scope is small on purpose: a person only needs to *see* the same numbers the AI saw. No layout / accessibility
  polish, no new tabs. English labels, Korean help text / tooltips / toasts, existing UI kit (ARCHITECTURE §5).
- Comments and docs in English like the rest of the code base. Write for a reader who has not seen this phase.

## 3. MCP tool contract (`src/mcp/toolkit.ts`)

- A tool module exports `export const tools: ToolModule = [defineTool({...}), ...]`. Modules: `project.ts`, `edit.ts`,
  `analyze.ts`, `sim.ts`, `duel.ts`, `validate.ts`, ... (A), `baseline.ts` (B), `unreal.ts` (C), `trace.ts` (D),
  `motion.ts` (E). The last four exist as empty stubs; their owners replace them. A's registry imports all of them.
- Tool modules import `defineTool`, `ToolError`, the types, `zod`, and shared libs. They never import the MCP SDK, the
  server, React, or anything that needs a DOM at import time. Node APIs (`node:fs`, `node:path`, `node:child_process`)
  are fine inside handlers.
- Names: `snake_case` with the area prefix — `project_`, `move_`, `weapon_`, `route_`, `analyze_`, `sim_`, `duel_`,
  `validate_`, `baseline_`, `trace_`, `motion_`, `ue_`.
- Arguments: a zod raw shape with `.describe()` on every field. Ids are the project's own ids (`mv_...`, `wpn_...`).
  Paths go through `ctx.resolvePath`.
- Results: JSON-serializable. Lead with the numbers the agent decides on; keep them compact (an agent pays for every
  token: no per-tick arrays unless a `verbose` flag asks for them). Frames and ticks are 60 Hz integers unless the field
  name says otherwise (`...Sec`, `...Meters`, `...Deg`, `...Pct`). Mutating tools return `revision` and the ids they
  created.
- Errors: `throw new ToolError(code, message)` for anything the caller can fix (`not_found`, `invalid_argument`,
  `out_of_range`, `no_project`, `io_error`, ...). The message says what to do next.
- **Same numbers as the UI.** A tool calls the shared lib the UI calls (ARCHITECTURE §11.3, the feature engines). If the
  function you need is tangled with React / the store, extract the pure part and make both sides call it. Geometry-free
  analysis uses `predictContacts`, exactly like the validator and Balance Sim (§11.5).
- Editing goes through `ctx.session.mutate(label, draft => ...)`; whole-project replacement through `ctx.session.load`.
  Whatever a tool writes must survive `normalizeProject` unchanged (use the factories and `FEEL_LIMITS`).

## 4. Engine trace (`src/lib/engineTrace/schema.ts`, format `combatforge.trace.v1`)

The Unreal plugin (C) writes it, the studio (D) reads it. JSON Lines; header first, then events in tick order:
`move_start`, `contact`, `hitstop_end`, `victim_actionable`, `cue`, `move_end`, optional `frame`. Field meanings and the
exact tick of each event are in the file's comments and follow ARCHITECTURE §11.2. Ticks are steps of the plugin's fixed
60 Hz combat clock, not render frames.

How the comparison is meant to work (D implements it; C must make it possible):

- **Rule conformance.** Take the contacts the engine reported (frame, hitbox, blocked) as the input of
  `buildFeelTimeline` and check that everything that follows — attacker / victim hitstop length, victim actionable tick,
  cue ticks, move end tick, link transition frame and target start tick — is what the studio computes. Expected
  difference: 0 ticks.
- **Contact prediction.** Separately report where the engine's contacts differ from `predictContacts` (or from contacts
  the caller passes in). A difference here is a geometry / placement finding, not a timing-rule failure.

**Scenario** (`TraceScenario`, format `combatforge.scenario.v1`, same file): a scripted run both sides can execute with
nobody at the keyboard — a chain of moves entered through links at the earliest allowed tick, against a victim that
takes every hit, blocks every hit or is absent, with contacts either `forced` at the predicted frames (isolates the
timing rules) or decided by engine `geometry`. C's headless runner plays a scenario in the engine and writes the trace;
D generates the predicted trace for the same scenario. Actor ids: attacker `player`, victim `dummy`.

**Export id**: C exports `computeExportId(project): string` from `src/features/exporters/ueData.ts` (a content hash of
the compiled UE data). The data file carries it, the plugin copies it into the trace header, D reports a mismatch as
"the engine ran stale data". D takes the expected id as an argument and does not import C's module in 5-1.

### 4.1 Hand-over rules

Hand-over rules for a scenario step entered through a link (pinned by the orchestrator; C's runner and D's predicted trace must both implement exactly this):

1. Transition tick. The link is taken on the first tick whose source move clock reaches a new integer frame c for which canTakeLinkAt(source, link, c, current hit state) is true. On that tick the target's frame 0 is shown instead of source frame c (frames 0..c-1 of the source were shown). So an always-link whose window opens before the first contact transitions at the window start (the source never hits), and an on_hit link transitions at max(link start, F + 1), i.e. on tick T + attackerTickAt(c - F). A link whose condition can never hold in this scenario is a scenario error, not a silent skip.
2. Trace events at the hand-over, all on that same tick, in this order: move_end of the source (reason "cancelled", frame = c - 1, the last source frame shown), then move_start of the target with from = { exec, moveId, linkId, frame: c }.
3. Source cues that have not fired by the hand-over are dropped: frame cues at frames >= c, queued on_hit / on_block cues whose contact frame + delay is >= c, and on_whiff cues whose whiff frame + delay is >= c. This is what the Duel engine does (the cue queue belongs to the move action and goes away with it). The "clock runs on virtually until every pending cue fired" rule of ARCHITECTURE 11.2 applies only to an execution that ends with reason "finished".
4. A slow_mo started by the source ends at the hand-over: the target starts at time scale 1 (same as computeRealTime: a slow-mo still running at the hand-over does not slow the next move). Other effect lengths (flash, fov, rumble, shake) are presentation only and are not in the trace.
5. An attacker hitstop still running cannot coincide with a hand-over, because the move clock does not reach a new integer frame while frozen; under a slow-mode stop the clock keeps advancing and rule 1 applies as written.
6. The victim's hitstop and stun from the source's contacts keep running across the hand-over; hitstop_end (victim side) and victim_actionable for those contacts are still emitted, with the source execution's actor / exec. A contact of the target execution restarts the reaction per 11.2 (interruptedReaction); in that case the earlier contact's victim_actionable is never emitted, and its victim hitstop_end is emitted only if that stop had already finished.
7. The hit state used for the target's own conditions starts at "none" (it is per execution).

Trace readings 8-14 (pinned by the orchestrator, continuing the hand-over rules 1-7; also in docs/phase5-contract.md 4.1). C's runner and D's predicted trace must both implement exactly this. Two of D's six proposals are corrected (9 and 10).

8. Extended stop (D's 1: confirmed). When a later contact of the same execution extends a running stop (slow-mode multi-hit, or several contacts on one tick), one hitstop_end is written for the whole stop: heldTicks = endTick - startTick - 1 where startTick is the tick of the contact that STARTED the stop, and contactTick = the last contact that extended it. The schema gains an optional field hitstop_end.startTick (the tick of the starting contact); the plugin writes it, readers treat its absence as startTick = contactTick.

9. Slow-mode attacker stop still running at a link hand-over (D's 2: CORRECTED). The remaining stop is NOT cut. It carries into the target execution: the target's move clock advances slowScale per tick for the ticks that are left, then 1. This is what classifyLink / attackerTickAt compute (target frame 0 on attackerTickAt(c - F), target contact G on attackerTickAt(c - F + G)), and the route panel's TRUE COMBO / GAP verdict is the prediction the engine has to reproduce. The attacker hitstop_end is written on the first tick that is no longer stopped, carrying the SOURCE execution's actor and exec and the source contact's contactTick, even though the target is already running; heldTicks is the whole stop (N_a). Rule 4 is unchanged: a slow_mo cue of the source does end at the hand-over. Numerics: compute slow-stop ticks so they equal attackerTickAt exactly (closed form, or an accumulator with a guard against 0.1 x 10 = 0.999...); test with slowScale 0.1 and 0.3.

10. Next contact exactly on the victim's first actionable tick A (D's 3: CORRECTED). victim_actionable IS written on tick A, before the contact event of that tick. It is omitted only when the next contact lands on a tick < A. Reason: gap = contactTick - A + 1, and a contact on A is gap 1 = "the victim was free for one tick" (ARCHITECTURE 11.2). This gives the invariant an agent can rely on: a follow-up is a true combo if and only if no victim_actionable lies between the two contacts. Order of events within one tick: hitstop_end, victim_actionable, move_end, move_start, contact, cue.

11. Knockdown / launch get-up (D's 4: confirmed). The scenario dummy has no get-up: actionable = T + N_v + S + 1 for every reaction type. If the plugin offers a get-up delay for real characters, it is 0 for the scenario runner's victim.

12. No authored hitReaction (D's 5: confirmed). S = 0, reaction "none" on hit and "blockstun" on block, actionable = T + N_v + 1. An authored reaction of type "none" keeps its stun numbers. No hitstop_end is written for a side whose N is 0.

13. End of the last step (D's 6: confirmed). move_end reason "finished", frame = total - 1, tick = FeelTimeline.moveEndTick as buildFeelTimeline defines it (D: tell C through me what the lib gives when a contact lands on the last frame and a stop follows, with one worked number). Cues still pending fire afterwards on the virtual clock (rule 3) and are written after move_end.

14. End-of-move link (D's 6, second half: confirmed). A link that is only usable when the source ends (link start = totalFrames) is a hand-over like any other: c = totalFrames, target frame 0 on moveEndTick + 1, move_end reason "cancelled" with frame = total - 1 on that tick, pending source cues dropped (rule 3).

Rule 13, worked number from buildFeelTimeline (from D; now part of docs/phase5-contract.md 4.1). 30-frame move, hitbox on frame 29 only, attacker hitstop 6, freeze. Contact on tick 29, the attacker is held on ticks 30..35, moveEndTick = 35: the last held tick, because frame 29 is still the frame shown and the stop is used up on it, so the move counts as over on that tick. The attacker hitstop_end is on tick 36 (T + N_a + 1). So move_end (tick 35, frame 29, reason finished) is written one tick BEFORE the attacker hitstop_end (tick 36). For a contact on an earlier frame nothing is special: 11.9 example 1 gives move_end on tick 35 and attacker hitstop_end on tick 15. With an end-of-move link (rule 14) the target's frame 0 shows on tick 36 = moveEndTick + 1, the same tick as that hitstop_end, which by the rule-10 order is written first.

### 4.2 Geometry scenario conventions

Geometry scenario conventions G1-G9 (pinned by the orchestrator; also in docs/phase5-contract.md 4.2). The studio's geometric prediction (worker D, src/lib/engineTrace/geometry.ts) and the plugin's scenario runner (worker C, FCFScenarioRunner) must both implement exactly this. D's six points are confirmed except the victim's position, which is corrected in G4.

G1. Placement at tick 0. Attacker root at the origin facing forward. Victim root on the ground distanceMeters ahead and lateralMeters to the attacker's right (default 1.6 / 0), facing the attacker (yaw = bearing to the attacker's tick-0 root; 180 degrees when straight ahead).

G2. Victim hurtboxes. The default body capsule (radius 0.35 m, height 1.8 m, feet on the ground), or the authored hurtboxes of the enemy named by victim.enemyId. The compiled UE data already carries enemy hurtboxes, so the runner supports enemyId too; it is no longer a studio-only what-if. Hurtbox windows of the victim do not apply (the dummy performs no move).

G3. Attacker within a step. Hitboxes follow the step's root transform: authored root motion, plus targeting toward the victim's current position (tracking turn up to trackUntilFrame at turnRateDegPerSec, warp) exactly as src/lib/targeting.ts computes it (the function the studio viewport and the Duel use; the warp scales the forward root motion along the current heading, in the same substeps). One shared implementation per side: the plugin's component and its runner must not have two versions.

G4. Victim position (CORRECTED). The victim does NOT stay put for a step. On every tick its root is the tick-0 placement plus the hit-reaction displacement the feel timeline defines for that tick: knockback along the attacker's facing at the contact, starting when the victim hitstop ends, eased over knockbackFrames; launch height; a new contact restarts the displacement from the victim's current position. This is what the Duel does and what the plugin's own in-world presentation already does. A follow-up in a true combo usually lands while the victim is still sliding, and at the hand-over tick the slide has often not even started (the victim hitstop is still running), so sampling the offset once at the step's first tick predicts a hit that a real game would whiff. Reason for the rule: "placement verified" has to mean the hit lands in a game where victims move.

G5. When a hitbox is tested. Move frame f of a hitbox window is tested on the tick that first shows f (the move clock of ARCHITECTURE 11.2: frozen frames are not re-tested, a slow stop shows each integer frame once), against the victim's position on that tick (G4). Discrete per shown frame, no sweep between frames. A hitbox lands at most once per execution; its contact frame is the first overlapping frame. The prediction is therefore a forward simulation: a contact changes the hitstop, which changes which tick shows the later frames, which changes where the victim is when they are tested.

G6. Chain carry. Step n+1 starts where step n's root stood on its last shown frame (c - 1, the move_end frame). Facing at the start of step n+1: a move without targeting turns to face the victim's current position (the Duel's auto lock-on); a move with targeting keeps the carried facing and turns by its turn rate (G3).

G7. Bone / socket hitboxes. The headless runner has no skeleton: such hitboxes are tested in root space on both sides and flagged. The studio marks them predictable: false; the runner lists their ids in its result line (CF_RESULT) as unattached, so the gate can say "placement of these hitboxes is not verified" instead of passing them silently.

G8. Hit on the weak point. When several hurtboxes overlap on the contact frame, the one with the highest damageMultiplier wins (lib/hurtbox testHitboxAgainstHurtboxes). The trace's contact event may carry an optional hurtboxId (additive field); D's comparison uses it when present.

G9. Tolerance and reporting. Contact frames must be equal. Because the two sides compute overlaps in different float types and units (meters vs centimeters), a hitbox that grazes within 1 mm of touching or missing on the deciding frame is reported by the studio as "marginal" (a warning naming the frame and the gap), and a one-frame contact difference on a marginal hitbox is reported as marginal_placement, not as a mismatch. Any other difference is a placement_mismatch and means the two implementations disagree, which is a bug to report, never something to fix by changing move data.

Geometry conventions G10-G13 (pinned; C's reading of G3 + G4 is confirmed; also in docs/phase5-contract.md 4.2). Both sides implement exactly this.

G10. Targeting target. The target point of a step is the victim's root position on the tick that shows the step's frame 0 (its move_start tick), and it stays fixed for the whole step, as the Duel's startMove and the plugin's component do. Tracking turn and warp are computed against that point exactly as evaluateTargetedRootMotion / sampleTargetedPath in src/lib/targeting.ts do (same substep count as the studio uses; the plugin integrates the compiled rootMotion segments the same way). The target is not re-read per tick.

G11. Facing at a step's start. Step 0 never turns at tick 0: it faces forward as placed (G1), with or without a lateral offset; a step-0 move with targeting then tracks by its turn rate (G10). A later step without targeting turns to face the G10 point at its move_start tick (the auto lock-on of G6); a later step with targeting keeps the carried facing and tracks.

G12. Victim facing. The victim's yaw keeps its G1 value for the whole scenario; G4 moves only its position.

G13. Which victim position a tick uses. A hitbox frame shown on tick t is tested against the victim's displacement for tick t as the feel timeline reports it for that tick (FeelTick.victim.offset at t, i.e. after that tick's victim state has advanced): the value the per-tick presentation shows on the same tick.

## 5. Unreal side (C)

- Plugin root `unreal/CombatForge/` (`CombatForge.uplugin`; runtime module + editor module). Static and
  project-agnostic: no per-project C++ is generated. It is checked into this repo and also shipped inside the UE5
  export bundle.
- GAS-based (AbilitySystemComponent, GameplayAbility, GameplayEffect, GameplayTags). Unreal 5.3 or later; the machine has
  5.7 at `C:\Program Files\Epic Games\UE_5.7` with Visual Studio 2022 — compile there, and stay off APIs that did not
  exist in 5.3.
- Data: the exporter emits one compiled data file (format `combatforge.ue.v1`, with an `exportId` content hash) in which
  every value is already resolved by the studio's own resolvers (`resolveHitstop`, `resolveHitReaction`,
  `getLinkWindow`, ...), so the plugin never re-derives a default. The plugin can load that file at runtime without a
  recompile (the AI's loop is: change numbers → export → engine reads the new file).
- A fixed 60 Hz combat clock drives the move (ARCHITECTURE §11.2 exactly: contact tick, attacker / victim hitstop,
  multi-hit rule, stun, actionable tick, hit state and conditions, cue triggers and delays, link transition). The montage
  follows the clock, not the other way round.
- A trace recorder writes §4.
- The pre-v3 UE5 export (its files, their order in the Export tab, their tests) stays as it is.

## 6. Reports

End with `worker_done`. In the report: what was built (files), the public API others will call (function / tool names
with one line each), evidence (commands run and their real output: tsc, vitest counts), anything that is not done or not
verified — said plainly — and every change you needed outside your paths.
