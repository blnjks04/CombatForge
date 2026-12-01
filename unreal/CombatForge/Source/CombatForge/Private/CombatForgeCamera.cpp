#include "CombatForgeCamera.h"

#include "Camera/CameraTypes.h"
#include "Camera/PlayerCameraManager.h"
#include "CombatForgeSubsystem.h"

bool UCFCameraModifier::GetState(FCFCameraFxState& Out) const
{
	const UCombatForgeSubsystem* S = UCombatForgeSubsystem::Get(CameraOwner);
	if (!S || !S->HasData()) return false;
	Out = S->GetCameraFx();
	return true;
}

bool UCFCameraModifier::ModifyCamera(float DeltaTime, FMinimalViewInfo& InOutPOV)
{
	Super::ModifyCamera(DeltaTime, InOutPOV);
	FCFCameraFxState Fx;
	if (!GetState(Fx)) return false;
	if (bShake && Fx.ShakeTrauma > 0.f)
	{
		InOutPOV.Location += InOutPOV.Rotation.RotateVector(Fx.ShakeOffsetCm);
		InOutPOV.Rotation += Fx.ShakeRotation;
	}
	if (bFovKick && Fx.FovKickDeg != 0.f) InOutPOV.FOV = FMath::Clamp(InOutPOV.FOV + Fx.FovKickDeg, 5.f, 170.f);
	return false;
}

void UCFCameraModifier::ModifyPostProcess(float DeltaTime, float& PostProcessBlendWeight, FPostProcessSettings& PostProcessSettings)
{
	Super::ModifyPostProcess(DeltaTime, PostProcessBlendWeight, PostProcessSettings);
	FCFCameraFxState Fx;
	if (!bScreenFlash || !GetState(Fx) || Fx.ScreenFlash <= 0.f) return;
	PostProcessBlendWeight = 1.f;
	PostProcessSettings.bOverride_ColorOffset = true;
	const FLinearColor C = Fx.ScreenFlashColor * Fx.ScreenFlash;
	PostProcessSettings.ColorOffset = FVector4(C.R, C.G, C.B, 0.0);
}
