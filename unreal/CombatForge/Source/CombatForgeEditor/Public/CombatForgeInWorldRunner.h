#pragma once

#include "CoreMinimal.h"
#include "CombatForgeTrace.h"

namespace CombatForge
{
	/**
	 * Replays `Scenario` through the game path: a transient game world, two actors with an AbilitySystemComponent and a
	 * UCombatForgeComponent, the move started by activating UCFGameplayAbility_Move, the combat clock stepped by the
	 * world subsystem. Compares the trace events with `Expected` (the headless run). Returns true when identical.
	 */
	bool RunScenarioInWorld(TSharedPtr<const FCFCompiledData> Data, const FCFScenario& Scenario, const FCFScenarioResult& Expected, FString& OutError);
}

namespace CombatForge
{
	/**
	 * Montage path check with engine content only (no project assets): builds an animation sequence and a montage on
	 * /Engine/EngineMeshes/SkeletalCube in memory, stamps it with Content/Python/combatforge_montages.py and checks the
	 * CF3_* notifies against the compiled data, then plays moves on a skeletal mesh in a transient world and checks that the
	 * montage position follows the combat clock every tick (through a freeze stop, a slow stop and a link hand-over).
	 * `DataPath` empty = a built-in test data set. Returns true when every check passed; `OutReport` lists them.
	 */
	bool RunMontageTest(const FString& DataPath, FString& OutReport);

	/**
	 * Damage check against the studio: runs every case of the expectation file (combatforge.damage.v1, written by
	 * src/features/exporters/ueDamage.ts from computeHitDamage / computeHitPoise and the Duel rules) in a transient world
	 * with ACFTrainingFighter actors and compares the health / poise / stamina the victim's attributes actually lost.
	 * Also checks the poise break, poise and stamina regeneration and the charge stamina drain against the Duel constants.
	 */
	bool RunDamageTest(const FString& DataPath, const FString& ExpectPath, FString& OutReport);

	/**
	 * Geometry check against the studio (docs/phase5-contract.md 4.2, G1-G13): runs every case of the expectation file
	 * (combatforge.geometrytest.v1, written by src/features/exporters/ueGeometry.ts with lib/targeting, lib/feelTimeline and
	 * lib/hurtbox; it embeds its compiled data) through the headless runner and compares every contact, the attacker's and
	 * the victim's root on the listed ticks and the unattached hitboxes, then replays it in a transient world.
	 */
	bool RunGeometryTest(const FString& ExpectPath, FString& OutReport);
}
