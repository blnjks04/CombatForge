# CombatForge for Unreal Engine

- `CombatForge/`: the plugin (runtime module `CombatForge`, editor module `CombatForgeEditor`). UE 5.3 or later, built
  and tested on 5.7. It uses GameplayAbilities and is the same for every project: no generated C++.
- `HostProject/`: a minimal C++ project to build the plugin and run the headless scenario runner.
- `Fixtures/`: golden traces recorded by the plugin (see `Fixtures/README.md`).
- `tools/sync-plugin-bundle.mjs`: copies the plugin source into the web UE5 export (`src/features/exporters/uePluginBundle.ts`).
  Run it after every plugin change; `src/test/ue5PluginBundle.test.ts` fails until you do.

## Data

The studio exports `CombatForgeData.cfue` (format `combatforge.ue.v1`, `src/features/exporters/ueData.ts`). Every number
in it has already been resolved by the studio's own resolvers, so the plugin never re-derives a default. That covers hitstop ticks after the project
scale, reactions, link windows per hit state, contacts, the whiff frame, cue order and delays, root motion and montage
time per frame. `exportId` is a content hash; every trace header carries it.

- At runtime: Project Settings > Plugins > CombatForge > Data File Path (relative to the project). The file is hot reloaded
  when it changes, but only between moves, never under a running execution. `CombatForge.Reload` forces a reload.
- As an asset: import the `.cfue` in the Content Browser to get a `UCombatForgeDataAsset` (with reimport), then set it in
  the same settings page. The file path wins when it exists.

## Classes

| Class | What it does |
| --- | --- |
| `FCFCombatSim` | The 60 Hz clock (plain C++, deterministic). Implements ARCHITECTURE 11.2 and the contract's rules 1-14: contact tick, freeze and slow hitstop, multi-hit max, victim stop / stun / actionable, cue triggers and delays, slow-mo, link hand-over with carry. |
| `UCombatForgeSubsystem` | A world subsystem that steps the clock at a fixed 60 Hz from real time (accumulator, at most 4 steps per frame). It hands views and events to the components, mirrors slow-mo into the global time dilation, hot reloads the data, records traces and owns the console commands. |
| `UCombatForgeComponent` | A fighter. Every tick it pauses the montage and moves it to the clock's position (a link hand-over blends in over the link's `blendFrames`), applies the data's root motion and targeting (turn, track, warp toward the nearest opponent), sets loose tags (`Combat.State.*`, `Combat.HitState.*`, and `Combat.Window.*` when the window's condition holds), applies GEs on contact (the studio's damage and poise, see "Damage") and executes `GameplayCue.CombatForge.*`. It applies the default presentation (below) and fires Blueprint events. `PressInput` provides the input buffer; `SetGuarding` and `SetChargeHeld` are there too. |
| `UCFCameraModifier` | Camera shake (trauma), FOV kick and screen flash (post-process color offset) of the clock. The subsystem adds it to every local player's camera manager. |
| `UCombatForgeEditorLibrary` | Editor helpers for Python, such as `set_montage_root_motion`. |
| `UCFGameplayAbility_Move` | GAS entry point. Activated by `Combat.Event.StartMove` (payload `UCFMoveRequest`) or with `MoveId`. Pays the stamina cost through a SetByCaller GE and ends when the chain ends. |
| `UCFAttributeSet`, `UCFGameplayEffect_Hit`, `UCFGameplayEffect_Stamina` | Health, Poise and Stamina (plus their Max values), AttackPower (percent, default 100) and Defense. The GEs are instant, with positive SetByCaller magnitudes `Combat.Data.Damage` (before attack power and defense), `Combat.Data.Poise`, `Combat.Data.StaminaCost` and `Combat.Data.GuardStamina`. |
| `UCFDamageExecution` | The hit GE's execution: Health -= damage x AttackPower / 100 x 100 / (100 + Defense) (the source's AttackPower and the target's Defense, captured when applied; SetByCaller `Combat.Data.AttackPower` stands in for a source without the attribute set), Poise -= poise. |
| `ACFTrainingFighter` | A character with an ASC, the attribute set and a component. Its attributes come from the data. |
| `CombatForgeTags` | Native gameplay tags (the same names as the pre-v3 export's ini). |
| `UCFAnimNotifyState_Window`, `UCFAnimNotifyState_Hitbox`, `UCFAnimNotify_Cue` | Display-only notifies stamped by `Content/Python/combatforge_montages.py` on `CF3_*` tracks. They sit at montage time, so anim speed is included. |
| `FCFTraceWriter`, `FCFScenarioRunner` | The trace recorder (`combatforge.trace.v1`) and the headless scenario runner (`forced` and `geometry` contacts). |
| `UCombatForgeScenarioCommandlet` | `-run=CombatForgeScenario`: the headless runner, plus `-InWorld` (a replay through the game path in a transient world), `-SelfTest`, `-Present=<file>` (the per-tick presentation of every move), `-DamageTest=<file>`, `-GeometryTest=<file>`, `-MontageTest`, and `-Poses=<file>` with a geometry scenario. |
| `UCombatForgeDataFactory` | The `.cfue` import and reimport. |

## Default presentation (the feel of the studio, with no art)

The clock computes the studio's feel timeline (`src/lib/feelTimeline.ts`) every tick. `src/test/ue5Presentation.test.ts`
checks it tick for tick against a recording from Unreal (`Fixtures/feel_showcase/presentation.cfpresent.jsonl`). Every part is a default
that you can switch off or replace:

| Part | Default | Switch / replace |
| --- | --- | --- |
| Knockback and launch | The victim moves along the attacker's facing after its hitstop, eased over the knockback frames. A launch arc peaks mid-stun; the victim flies (`MOVE_Flying`) while airborne. | `bApplyKnockback`; override `ApplyKnockbackDelta` |
| Hit shake | The victim mesh shakes during its hitstop and the attacker mesh during its own. | `bApplyHitShake`; override `ApplyHitShake` |
| Hit flash | The material parameters `CF_HitFlash` / `CF_HitFlashColor` on the mesh, plus an additive overlay (`/Engine/EngineMaterials/EmissiveMeshMaterial`, `Color` = color x flash), so it is visible with no art. | `bApplyHitFlash`, `HitFlashOverlay` (None = parameters only); `OnHitFlash`; override `ApplyHitFlash` |
| Reaction state | Tags `Combat.Reaction.Flinch/Stagger/Launch/Knockdown/GuardBreak` while reacting, the gameplay event `Combat.Event.Reaction`, `OnReactionStarted`, `GetReactionState()` (phase, progress, offset, attacker) for anim BPs. | read-only |
| Camera | Shake trauma (camera_shake cues + impact kicks), FOV kick, screen flash. | Settings > Camera Modifier Class (None = off); `OnCameraFx` / `GetCameraFx()` on the subsystem |
| Rumble | Dynamic force feedback on the first local player. | Settings > Apply Rumble |
| Link blend | The next move blends in over the link's `blendFrames`. | `bApplyLinkBlend` |
| Charge | Damage and poise x (1 + (scaleMax - 1) x charge level). | `bApplyChargeScale` |
| Targeting | Turn rate, tracking and warp toward the nearest opponent at the move start (`FCFTargetedRootMotion`, the same code as the scenario runner and `src/lib/targeting.ts`). A linked move starts where the previous one stood on the frame before the link and keeps its facing. | `bApplyTargeting`; `bLockOnAtLink` (when on, a linked move without targeting turns to the opponent at the link, as the geometry runner does; off by default) |
| Guard | Like the Duel for Player fighters with `player.guard`: up after `startupFrames`, blocks only from the front (100 degrees), guard stamina x (1 - stability), empty stamina = GUARD BREAK (a 60-tick stagger). Chip = damage x `chipDamagePct`. A guarding Enemy or Dummy gets the Duel's training guard: no health damage, the hit's poise damage. | Settings > Duel Guard (off = every hit on a guarding fighter is blocked, as in the first version) |

## Damage (the studio's numbers)

A hit takes from the victim what the studio reports: `computeHitDamage` / `computeHitPoise` (`src/lib/combatMath.ts`)
with the Duel's rules (`src/features/duel/duelEngine.ts`). `-DamageTest` checks it in the engine against
`Fixtures/feel_showcase/damage.cfdamage.json`, which `src/test/ue5Data.test.ts` keeps equal to the studio's numbers.

| Number | In Unreal | Switch / replace |
| --- | --- | --- |
| Damage | The move's base damage x the hitbox's damage multiplier x charge x weak point (SetByCaller; the data's hitbox `damage` already has the player's attack power and is for display), then `UCFDamageExecution`: x AttackPower / 100 x 100 / (100 + Defense). Enemy fighters get `defense` from the data, Player fighters `player.attackPower`. | `HitEffectClass` (any GE using SetByCaller `Combat.Data.Damage` / `Combat.Data.Poise`), or a GE with your own execution |
| Weak points | With geometry contacts, the overlapped hurtbox with the highest `damageMultiplier` multiplies damage (not poise), like the Duel. | `bApplyWeakPoints` |
| Poise | The hitbox poise x charge; no attack power or defense. Poise 0 = poise break: tag `Combat.State.PoiseBroken`, `OnPoiseBroken`, no poise damage for 100 ticks, then poise refills (`OnPoiseRecovered`). The stagger itself is left to your reaction / AI. | `bApplyPoiseBreak` |
| Regeneration | Enemy poise: `poiseRegenPerSec` from 60 ticks after the last poise damage, not while broken. Player stamina: `staminaRegenPerSec` from `staminaRegenDelaySec` after the last spend (move cost, guard, charge). | `bApplyRegeneration` |
| Charge stamina | A held charge drains `charge.staminaPerSec`; empty stamina releases it. | `bApplyChargeStamina` |
| Guard stamina | `GuardStaminaEffectClass` takes guard stamina x (1 - stability). | `GuardStaminaEffectClass` |

## Geometry scenarios (where things are placed)

A scenario with `"contacts": "geometry"` decides every contact by overlap instead of taking it as given. The headless
runner and the game path (`-InWorld`, the component plus `UCombatForgeSubsystem`) place both fighters the same way, by the
conventions of `docs/phase5-contract.md` 4.2 (G1-G13):

- G1, G12: the attacker starts at the origin facing +X. The victim stands `distanceMeters` ahead and `lateralMeters` to the
  right, facing the attacker's start (yaw 180 straight ahead). Its yaw never changes.
- G2: the victim has the default body capsule (radius 35, height 180 cm), or the hurtboxes of `victim.enemyId` (the
  dummy then spawns as that enemy). Hurtbox windows are ignored.
- G3, G10, G11: hitboxes follow the attacker's root: the authored root motion, plus targeting exactly as `src/lib/targeting.ts`
  (16 substeps per frame, tracking, warp). A step aims at the victim's root on its first tick. Step 0 never turns.
- G6: a linked step starts at the previous step's root on frame c - 1 (c = the frame it links from). Without targeting it
  turns to the victim (lock-on); with targeting it keeps the carried facing and tracks.
- G4, G13: the victim moves every tick by the hit reaction of the feel timeline (knockback along the attacker's facing after
  the hitstop, launch height). A frame shown on tick t is tested against the victim of tick t.
- G5: each hitbox frame is tested once, on the first tick that shows it; each hitbox lands at most once per execution.
- G7: a hitbox on a bone or socket is tested in root space. CF_RESULT lists it under `unattached`, because its placement
  cannot be checked without the rig.
- G8: when several hurtboxes overlap, the one with the highest `damageMultiplier` wins. Its id goes into the contact
  event as `hurtboxId` (`__default_body` for the default capsule). Forced traces have no `hurtboxId`.

In the game path, `GetClockRootTransform(Frame)` and `GetClockVictimRootTransform()` on the component give these roots
for the tick being stepped. The contact query and the facing query use them, so contacts do not depend on where the
actors were drawn on the previous tick. The transient world turns body collision off for geometry scenarios. The runner
has no body-to-body blocking, so a game whose capsules block each other can place them differently.

A geometry chain whose link needs a hit that did not land ends there. The commandlet then writes the trace and prints
`CF_RESULT {"ok":false,"error":"chain_broken",...}`.

`-GeometryTest=<file>` checks all of this against the studio (`Fixtures/feel_showcase/geometry.cfgeomtest.json`, written by
`src/features/exporters/ueGeometry.ts` with the studio's own functions). It covers chain carry with lock-on, a follow-up
tested against a sliding victim, carry with tracking and warp, a lateral victim and an enemy with a weak point and a
bone-attached hitbox. For each case it compares every contact, both roots on every listed tick (0.01 cm / 0.01 degree)
and the unattached list, then replays the case in a transient world. `-Poses=<file>` writes the runner's roots per tick
(JSON lines) for a geometry scenario.

## Montages

`Content/Python/combatforge_montages.py` stamps the display-only `CF3_*` notifies on the montages named in the data.
Notifies that start at the same time go on extra lanes (`CF3_Windows_2`, ...). A move whose `clipBinding.rootMotionBone` is
set gets a root-motion montage. The montage plays in place, and the clock's root motion (extracted by the studio along that
bone) moves the actor once. `-MontageTest` checks this on engine content, without saving anything (see "Run headless").

## Shortest path: fresh project to a felt hit

1. Install the plugin: MCP `ue_install_plugin` (copies the plugin, enables it with GameplayAbilities, writes the data and sets Data File Path). You can also copy
   `CombatForge/` to `Plugins/` and set Data File Path yourself. Build `<Project>Editor`.
2. Optionally make montages at the data's paths (`/Game/Combat/Montages/...`) and run `combatforge_montages.run()` in the Python console.
   Without montages the clock, presentation and gameplay still run.
3. Place two `ACFTrainingFighter` actors about 1.6 m apart, facing each other (FighterId `player`, Kind Player; FighterId `dummy`, Kind Dummy),
   and press Play.
4. Start a move: send `Combat.Event.StartMove` (or call `TriggerMove("<moveId>")` from the level Blueprint). The dummy
   freezes, shakes, flashes white, gets knocked back or launched, and the camera kicks.

## Build (outside the repo)

```bash
# copy the host project and the plugin somewhere else, so build products stay out of the repo
mkdir -p "$WORK/HostProject/Plugins"
cp -r unreal/HostProject/* "$WORK/HostProject/"
cp -r unreal/CombatForge "$WORK/HostProject/Plugins/CombatForge"
"C:/Program Files/Epic Games/UE_5.7/Engine/Build/BatchFiles/Build.bat" HostProjectEditor Win64 Development \
  "-Project=$WORK/HostProject/HostProject.uproject" -WaitMutex -NoHotReload
```

For your own project, use the MCP tool `ue_install_plugin`, or copy `CombatForge/` to `<Project>/Plugins/CombatForge` and
enable `CombatForge` and `GameplayAbilities`. Then build `<Project>Editor`.

## Run headless

```bash
UE="C:/Program Files/Epic Games/UE_5.7/Engine/Binaries/Win64/UnrealEditor-Cmd.exe"
"$UE" "$WORK/HostProject/HostProject.uproject" -run=CombatForgeScenario \
  -Data=CombatForgeData.cfue -Scenario=Scenarios/rt_fs_chain.cfscenario.json [-Out=trace.cftrace.jsonl] [-InWorld] [-Verbose] \
  -unattended -nullrhi -nosplash -nopause -nosound -stdout
# self tests of the clock (11.9 examples, hand-over rules, slow-stop numerics):
"$UE" "$WORK/HostProject/HostProject.uproject" -run=CombatForgeScenario -SelfTest -unattended -nullrhi -nosplash -nopause -stdout
# per-tick presentation of every move, hit and guarded (compared with the studio by src/test/ue5Presentation.test.ts):
"$UE" "$WORK/HostProject/HostProject.uproject" -run=CombatForgeScenario -Data=<abs>/CombatForgeData.cfue -Present=<abs>/out.cfpresent.jsonl ...
# damage in a transient world (nothing written): what the victims' attributes lose per hit == damage.cfdamage.json
# (defense, attack power, weak point, charge, training guard, chip and guard stamina), poise break, regeneration, charge stamina:
"$UE" "$WORK/HostProject/HostProject.uproject" -run=CombatForgeScenario -Data=<abs>/CombatForgeData.cfue -DamageTest=<abs>/damage.cfdamage.json ...
# geometry conventions == the studio (the file embeds its data; nothing written), headless and in a transient world:
"$UE" "$WORK/HostProject/HostProject.uproject" -run=CombatForgeScenario -GeometryTest=<abs>/geometry.cfgeomtest.json ...
# a geometry scenario, plus the runner's roots per tick (tick, exec, moveId, frame, attacker [x, y, yaw], victim [x, y, z]):
"$UE" "$WORK/HostProject/HostProject.uproject" -run=CombatForgeScenario -Data=... -Scenario=<geometry scenario> -Poses=<abs>/out.poses.jsonl ...
# montage path on engine content (SkeletalCube; nothing saved): montages built by the montage factory, the Python stamping
# (CF3 notifies at montage time, user tracks kept, idempotent), montage position == clock through freezes / slow stops /
# link blends, knockback / launch / flash / reaction tags / camera, a rootMotionBone move with no double travel,
# Duel guard, charge, .cfue import + reimport, data asset fallback, hot reload between moves:
"$UE" "$WORK/HostProject/HostProject.uproject" -run=CombatForgeScenario -MontageTest -Data=<abs>/CombatForgeData.cfue ...
```

`HostProject` enables PythonScriptPlugin and EditorScriptingUtilities for `-MontageTest`. Your project needs them
only if you run the Python montage step.

The last line the commandlet prints is `CF_RESULT {json}`, with `ok`, `trace`, `exportId`, `ticks`, `executions`, `contacts`,
`cues`, `events` and `inWorld`, and for a geometry scenario `contactMode`, `hurtboxes` (`default` or the enemy id) and
`unattached` (`[{moveId, hitboxId, bone}]`). The trace goes to `<Project>/Saved/CombatForge/Traces/<scenario>_<time>.cftrace.jsonl` by default.
MCP: `ue_run_scenario` does all of this with a timeout and compares the trace with the studio.

In game, use the console commands `CombatForge.Trace.Start [name]`, `CombatForge.Trace.Stop [path]`, `CombatForge.Reload`, and
`CombatForge.Step [n|auto]` for manual stepping.
