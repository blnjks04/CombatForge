#pragma once

#include "CoreMinimal.h"
#include "Commandlets/Commandlet.h"
#include "CombatForgeScenarioCommandlet.generated.h"

/**
 * Headless scenario runner: plays a combatforge.scenario.v1 on the combat clock with a compiled data file and writes a
 * combatforge.trace.v1. No rendering, no PIE, no assets needed for `forced` contacts.
 *
 *   UnrealEditor-Cmd.exe <Host>.uproject -run=CombatForgeScenario -Data=<file.cfue> -Scenario=<file.json>
 *       [-Out=<trace.cftrace.jsonl>] [-Verbose] [-MaxTicks=36000] [-InWorld] -unattended -nullrhi -nosplash -nopause
 *   UnrealEditor-Cmd.exe <Host>.uproject -run=CombatForgeScenario -SelfTest -unattended -nullrhi
 *
 * -InWorld also replays the scenario through the GAS path in a transient game world (two actors with an
 * AbilitySystemComponent, UCombatForgeComponent and UCFGameplayAbility_Move, driven by the world subsystem) and checks
 * that it produced the same trace events.
 *
 * Prints one line "CF_RESULT {json}" with the trace path and a summary; exit code 0 = ok.
 */
UCLASS()
class UCombatForgeScenarioCommandlet : public UCommandlet
{
	GENERATED_BODY()

public:
	UCombatForgeScenarioCommandlet();
	virtual int32 Main(const FString& Params) override;
};
