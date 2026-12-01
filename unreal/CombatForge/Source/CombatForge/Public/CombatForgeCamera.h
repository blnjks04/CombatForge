// Default camera presentation of the combat clock: camera shake, FOV kick and screen flash, the studio's FeelTickCamera.
#pragma once

#include "CoreMinimal.h"
#include "Camera/CameraModifier.h"
#include "CombatForgeCamera.generated.h"

/** The clock's camera / screen / controller presentation of the last tick (UCombatForgeSubsystem::GetCameraFx). */
USTRUCT(BlueprintType)
struct COMBATFORGE_API FCFCameraFxState
{
	GENERATED_BODY()

	/** Degrees to add to the FOV (fov_kick cues x shakeScale, clamped +-30). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float FovKickDeg = 0.f;
	/** 0..1 full-screen flash (screen_flash cues x flashScale) and its color. */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float ScreenFlash = 0.f;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FLinearColor ScreenFlashColor = FLinearColor::White;
	/** 0..1 controller vibration (rumble cues x rumbleScale). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float Rumble = 0.f;
	/** 0..1 camera trauma (shake amplitude = trauma^2 x shakeScale). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float ShakeTrauma = 0.f;
	/** Camera-space shake offset (cm: X forward, Y right, Z up). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FVector ShakeOffsetCm = FVector::ZeroVector;
	/** Shake rotation (degrees). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FRotator ShakeRotation = FRotator::ZeroRotator;
};

/**
 * Added to every local player's camera manager by UCombatForgeSubsystem (Project Settings > CombatForge > Presentation >
 * Camera Modifier Class; clear it to drive the camera yourself from GetCameraFx / OnCameraFx). Each part can be switched off.
 */
UCLASS(BlueprintType, Blueprintable)
class COMBATFORGE_API UCFCameraModifier : public UCameraModifier
{
	GENERATED_BODY()

public:
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "CombatForge") bool bShake = true;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "CombatForge") bool bFovKick = true;
	/** The screen flash as a post-process color offset (additive, color x flash). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "CombatForge") bool bScreenFlash = true;

	using Super::ModifyCamera;
	virtual bool ModifyCamera(float DeltaTime, FMinimalViewInfo& InOutPOV) override;
	virtual void ModifyPostProcess(float DeltaTime, float& PostProcessBlendWeight, FPostProcessSettings& PostProcessSettings) override;

protected:
	bool GetState(FCFCameraFxState& Out) const;
};
