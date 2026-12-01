#pragma once

#include "CoreMinimal.h"
#include "Kismet/BlueprintFunctionLibrary.h"
#include "CombatForgeEditorLibrary.generated.h"

class UAnimMontage;

/** Editor helpers for Content/Python/combatforge_montages.py (unreal.CombatForgeEditorLibrary). */
UCLASS()
class COMBATFORGEEDITOR_API UCombatForgeEditorLibrary : public UBlueprintFunctionLibrary
{
	GENERATED_BODY()

public:
	/**
	 * Makes `Montage` a root-motion montage for a move whose clipBinding has a rootMotionBone: every animation sequence of
	 * its slot tracks gets Enable Root Motion (root locked to the anim's first frame), so the clip plays in place and the
	 * combat clock's root motion moves the actor. Returns the number of sequences changed (0 when they already were).
	 */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	static int32 SetMontageRootMotion(UAnimMontage* Montage, bool bEnable);
};
