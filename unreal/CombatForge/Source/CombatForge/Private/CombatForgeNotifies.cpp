#include "CombatForgeNotifies.h"

#include "CombatForgeGeometry.h"
#include "Components/SkeletalMeshComponent.h"
#include "DrawDebugHelpers.h"
#include "Engine/World.h"

FString UCFAnimNotifyState_Window::GetNotifyName_Implementation() const
{
	return Condition == TEXT("always") || Condition.IsEmpty() ? WindowType : FString::Printf(TEXT("%s [%s]"), *WindowType, *Condition);
}

FString UCFAnimNotifyState_Hitbox::GetNotifyName_Implementation() const
{
	return FString::Printf(TEXT("hitbox %s"), HitboxName.IsEmpty() ? *HitboxId : *HitboxName);
}

void UCFAnimNotifyState_Hitbox::NotifyTick(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float FrameDeltaTime, const FAnimNotifyEventReference& EventReference)
{
	Super::NotifyTick(MeshComp, Animation, FrameDeltaTime, EventReference);
#if ENABLE_DRAW_DEBUG
	if (!bDebugDraw || !MeshComp || !MeshComp->GetWorld()) return;
	FTransform Root;
	if (!Socket.IsNone() && MeshComp->DoesSocketExist(Socket))
	{
		Root = MeshComp->GetSocketTransform(Socket);
		Root.SetScale3D(FVector::OneVector);
	}
	else
	{
		// Root space of the studio: the mesh origin with the owner's facing.
		const AActor* Owner = MeshComp->GetOwner();
		Root = FTransform(FRotator(0.0, Owner ? Owner->GetActorRotation().Yaw : MeshComp->GetComponentRotation().Yaw, 0.0), MeshComp->GetComponentLocation());
	}
	FCFVolume V;
	V.Shape = Shape == TEXT("sphere") ? ECFShape::Sphere : Shape == TEXT("box") ? ECFShape::Box : ECFShape::Capsule;
	V.Offset = Offset;
	V.Rotation = Rotation;
	V.RadiusCm = Radius;
	V.HalfHeightCm = HalfHeight;
	V.BoxExtentCm = BoxExtent;
	const FCFPlacedVolume P = CombatForge::PlaceVolume(V, Root);
	UWorld* World = MeshComp->GetWorld();
	const FColor Color(255, 64, 64);
	if (P.Shape == ECFShape::Box) DrawDebugBox(World, P.Center, P.Extent, P.Rotation, Color, false, -1.f, 0, 1.f);
	else DrawDebugCapsule(World, P.Center, (float)(P.HalfSegment + P.Radius), (float)P.Radius, P.Rotation, Color, false, -1.f, 0, 1.f);
#endif
}

FString UCFAnimNotify_Cue::GetNotifyName_Implementation() const
{
	return Trigger == TEXT("frame") || Trigger.IsEmpty() ? CueType : FString::Printf(TEXT("%s (%s)"), *CueType, *Trigger);
}
