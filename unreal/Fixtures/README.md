# Golden traces (feel_showcase)

`feel_showcase/<name>.cfscenario.json` are scenarios (`combatforge.scenario.v1`) over the Feel Showcase preset and
`feel_showcase/<name>.cftrace.jsonl` are the traces the CombatForge plugin recorded for them in Unreal Engine 5.7
(`-run=CombatForgeScenario`). `src/test/ue5Golden.test.ts` checks that the studio's prediction (`buildFeelTimeline`,
`predictScenarioTrace`, `compareEngineTrace`) equals each trace, event for event for forced contacts.
`*_geometry` are the same routes with geometry contacts. Their contacts come from overlap under the placement conventions
of `docs/phase5-contract.md` 4.2 (see unreal/README.md, Geometry scenarios), and their contact events carry `hurtboxId`.

Regenerate after changing the preset, the compiler (`src/features/exporters/ueData.ts`) or the plugin clock:

```bash
# 1. data + scenarios (writes feel_showcase/CombatForgeData.cfue: ignored by unreal/.gitignore and read only by
#    run-golden.sh; the vitest checks read the checked-in .cftrace.jsonl / .cfscenario.json / .cfpresent.jsonl)
CF_UE_FIXTURE_DIR=unreal/Fixtures/feel_showcase npx vitest run src/test/ue5Golden.test.ts

# 2. a UE project with the plugin built (unreal/HostProject works: copy it with unreal/CombatForge under
#    Plugins/CombatForge OUTSIDE the repo and build HostProjectEditor), then run every scenario:
bash unreal/Fixtures/run-golden.sh "C:/Program Files/Epic Games/UE_5.7" "<copy>/HostProject/HostProject.uproject"

# 3. check
npx vitest run src/test/ue5Golden.test.ts
```

`run-golden.sh` also passes `-InWorld`: each scenario is replayed through the game path (transient world,
ACFTrainingFighter, UCFGameplayAbility_Move, UCombatForgeSubsystem) and must produce the same events.
A stale fixture (trace `exportId` different from `computeExportId(feel_showcase)`) fails the test with a hint to
regenerate.

`feel_showcase/damage.cfdamage.json` (`combatforge.damage.v1`, `src/features/exporters/ueDamage.ts`) lists what the
victim's attributes must lose for a hit, a charged hit and a guarded hit on every showcase enemy, plus a weak-point hit,
attack power 150 and a hit and a guarded hit on the player. Step 1 writes it, and `src/test/ue5Data.test.ts` fails when it
differs from the studio's numbers.

`feel_showcase/geometry.cfgeomtest.json` (`combatforge.geometrytest.v1`, `src/features/exporters/ueGeometry.ts`) is the
studio's answer for the placement conventions G1-G13 on a few synthetic moves. It embeds its own compiled data. Each case
has a geometry scenario plus every contact, both roots on the listed ticks and the unattached hitboxes. Step 1 writes it,
and `src/test/ue5Geometry.test.ts` fails when it differs from what the studio computes.

`run-golden.sh` then runs `-DamageTest`, `-GeometryTest` and `-MontageTest`; none of them writes a file.
