// Montage notifies stamped by Content/Python/combatforge_montages.py (tracks CF3_*). They are DISPLAY ONLY: the combat
// clock (UCombatForgeSubsystem) decides windows, hitboxes and cues from the compiled data, so a montage that is out of
// date can never change gameplay. They show the data on the montage timeline and draw hitboxes in the editor.
#pragma once

#include "CoreMinimal.h"
#include "Animation/AnimNotifies/AnimNotify.h"
#include "Animation/AnimNotifies/AnimNotifyState.h"
#include "CombatForgeNotifies.generated.h"

UCLASS(meta = (DisplayName = "CF3 Window"))
class COMBATFORGE_API UCFAnimNotifyState_Window : public UAnimNotifyState
{
	GENERATED_BODY()

public:
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString MoveId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString WindowId;
	/** Studio key, e.g. "attack_cancel". */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString WindowType;
	/** "always" | "on_hit" | "on_block" | "on_contact" | "on_whiff" */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString Condition = TEXT("always");
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FName WindowTag;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") int32 StartFrame = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") int32 EndFrame = 0;

	virtual FString GetNotifyName_Implementation() const override;
};

UCLASS(meta = (DisplayName = "CF3 Hitbox"))
class COMBATFORGE_API UCFAnimNotifyState_Hitbox : public UAnimNotifyState
{
	GENERATED_BODY()

public:
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString MoveId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString HitboxId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString HitboxName;
	/** "sphere" | "capsule" | "box" */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString Shape = TEXT("capsule");
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FName Socket;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FVector Offset = FVector::ZeroVector;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FRotator Rotation = FRotator::ZeroRotator;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") float Radius = 0.f;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") float HalfHeight = 0.f;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FVector BoxExtent = FVector::ZeroVector;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") float Damage = 0.f;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") int32 StartFrame = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") int32 EndFrame = 0;
	/** Draw the volume while the notify is active (editor preview and PIE). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "CombatForge") bool bDebugDraw = true;

	virtual FString GetNotifyName_Implementation() const override;
	virtual void NotifyTick(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float FrameDeltaTime, const FAnimNotifyEventReference& EventReference) override;
};

UCLASS(meta = (DisplayName = "CF3 Cue"))
class COMBATFORGE_API UCFAnimNotify_Cue : public UAnimNotify
{
	GENERATED_BODY()

public:
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString MoveId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString CueId;
	/** Studio key, e.g. "sfx_impact". */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString CueType;
	/** "frame" | "on_hit" | "on_block" | "on_whiff". Non-frame cues sit where the studio predicts them. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FString Trigger = TEXT("frame");
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") FName GameplayCueTag;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") float Intensity = 0.f;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") int32 Frame = 0;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge") int32 DelayFrames = 0;

	virtual FString GetNotifyName_Implementation() const override;
};
