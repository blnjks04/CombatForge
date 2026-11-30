/**
 * UE5 GAS runtime (UE 5.3+ C++): the notify classes placed by import_combatforge.py and a
 * montage-driven combo ability.
 *
 *   CombatNotifyStates.h/.cpp
 *     UAnimNotifyState_CombatWindow  loose GameplayTag on the owner's ASC while a frame window is active
 *     UAnimNotifyState_CombatHitbox  socket-based sweep trace (prev -> current transform, sub-stepped),
 *                                    one hit per actor per activation, Combat.Event.Hit gameplay event
 *     UAnimNotify_CombatCue          camera shake / sound / gameplay event for feedback cues
 *   GA_CombatMove.h/.cpp
 *     UGA_CombatMove                 plays the montage, SetByCaller stamina cost, damage on hit events,
 *                                    input buffer + combo transitions following the DataTable NextCombos
 *
 * The code is generic (no per-move data) and deterministic. Tag names come from
 * exportUE5Pipeline.ts so they always match the generated DefaultGameplayTags.ini.
 */
import { GENERATOR_BANNER, INPUT_ENUM, INPUT_ENUM_ORDER, WINDOW_ENUM, WINDOW_ENUM_ORDER, inputTag, type ExportFile } from './exportCommon';
import { FEEDBACK_CUE_TYPES } from '../../lib/constants';
import {
  CUE_ENUM,
  DATA_DAMAGE_TAG,
  DATA_POISE_TAG,
  DATA_STAMINA_COST_TAG,
  HIT_EVENT_TAG,
  STATE_ATTACKING_TAG,
  cueTag,
  windowTag,
} from './exportUE5Pipeline';

const BUILD_CS_HINT = `// Build.cs: PublicDependencyModuleNames.AddRange(new string[] {
//     "Core", "CoreUObject", "Engine", "GameplayAbilities", "GameplayTags", "GameplayTasks" });`;

function tagConstants(): string {
  const lines: string[] = [];
  for (const t of WINDOW_ENUM_ORDER) lines.push(`\tinline const TCHAR* const Window${WINDOW_ENUM[t]} = TEXT("${windowTag(t)}");`);
  for (const c of FEEDBACK_CUE_TYPES) lines.push(`\tinline const TCHAR* const Cue${CUE_ENUM[c]} = TEXT("${cueTag(c)}");`);
  lines.push(`\tinline const TCHAR* const InputRoot = TEXT("Combat.Input");`);
  for (const i of INPUT_ENUM_ORDER) lines.push(`\tinline const TCHAR* const Input${INPUT_ENUM[i]} = TEXT("${inputTag(i)}");`);
  lines.push(`\tinline const TCHAR* const EventHit = TEXT("${HIT_EVENT_TAG}");`);
  lines.push(`\tinline const TCHAR* const StateAttacking = TEXT("${STATE_ATTACKING_TAG}");`);
  lines.push(`\tinline const TCHAR* const DataStaminaCost = TEXT("${DATA_STAMINA_COST_TAG}");`);
  lines.push(`\tinline const TCHAR* const DataDamage = TEXT("${DATA_DAMAGE_TAG}");`);
  lines.push(`\tinline const TCHAR* const DataPoise = TEXT("${DATA_POISE_TAG}");`);
  return lines.join('\n');
}

// ---------------------------------------------------------------- CombatNotifyStates.h

export function generateCombatNotifyStatesHeader(): string {
  const cueValues = FEEDBACK_CUE_TYPES.map((c) => `\t${CUE_ENUM[c]} UMETA(DisplayName = "${CUE_ENUM[c]}"),`).join('\n');
  return `// ${GENERATOR_BANNER}: animation notifies of the CombatForge UE5 pipeline (UE 5.3+).
// import_combatforge.py places these on CF_* tracks of every move's AnimMontage.
// Copy into Source/<YourModule>/ next to CombatMoveData.h.
${BUILD_CS_HINT}
//
// Runtime contract
// - Window notifies add a LOOSE gameplay tag (Combat.Window.*) on the owner's AbilitySystemComponent
//   while active (loose tags are counted, so overlapping windows are fine; they are not replicated,
//   montage notifies run on every machine that plays the montage). Your damage code can check
//   Combat.Window.IFrame / Combat.Window.HyperArmor; UGA_CombatMove reacts to the cancel windows.
// - Hitbox notifies sweep their shape from the previous to the current frame's transform and send
//   Combat.Event.Hit (Instigator = owner, Target = hit actor, OptionalObject = the notify,
//   EventMagnitude = DamageMultiplier, TargetData = the hit result) to the owner. Each actor is hit
//   at most once per notify activation. Runtime state is kept per skeletal mesh component because
//   notify objects are shared by every character playing the montage.
// - Socket "None" = the character's ground-root frame: skeletal mesh component location (feet) with
//   the owner actor's rotation (X forward, Y right, Z up). Offsets are centimeters.

#pragma once

#include "CoreMinimal.h"
#include "Animation/AnimNotifies/AnimNotify.h"
#include "Animation/AnimNotifies/AnimNotifyState.h"
#include "CollisionShape.h"
#include "Engine/EngineTypes.h"
#include "GameplayTagContainer.h"
#include "CombatMoveData.h"
#include "CombatNotifyStates.generated.h"

class AActor;
class UAnimSequenceBase;
class UCameraShakeBase;
class USkeletalMeshComponent;
class USoundBase;
class UWorld;
struct FAnimNotifyEventReference;
struct FHitResult;

DECLARE_LOG_CATEGORY_EXTERN(LogCombatForge, Log, All);

/** Gameplay tag names used by the CombatForge runtime. All of them are in DefaultGameplayTags.ini. */
namespace CombatForgeTags
{
${tagConstants()}

	/** Tag by name; returns an invalid tag (no ensure) when the ini entry is missing. */
	inline FGameplayTag Get(const TCHAR* TagName)
	{
		return FGameplayTag::RequestGameplayTag(FName(TagName), false);
	}

	/** Tag if it is set, otherwise the CombatForge default. */
	inline FGameplayTag GetOr(const FGameplayTag& Tag, const TCHAR* DefaultTagName)
	{
		return Tag.IsValid() ? Tag : Get(DefaultTagName);
	}
}

/** Feedback cue kind (CombatForge FeedbackCue.type). */
UENUM(BlueprintType)
enum class ECombatCueType : uint8
{
${cueValues}
};

/** Frame window: adds WindowTag as a loose tag on the owner's ASC between NotifyBegin and NotifyEnd. */
UCLASS(meta = (DisplayName = "CF Combat Window"))
class UAnimNotifyState_CombatWindow : public UAnimNotifyState
{
	GENERATED_BODY()

public:
	UAnimNotifyState_CombatWindow();

	/** e.g. Combat.Window.AttackCancel. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	FGameplayTag WindowTag;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	ECombatWindowType WindowType = ECombatWindowType::Active;

	/** Used by import_combatforge.py when a tag cannot be set through import text. */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void SetTagByName(FName TagName);

	virtual void NotifyBegin(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float TotalDuration, const FAnimNotifyEventReference& EventReference) override;
	virtual void NotifyEnd(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, const FAnimNotifyEventReference& EventReference) override;
	virtual FString GetNotifyName_Implementation() const override;
};

/** Per mesh-component state of one hitbox activation. */
struct FCombatHitboxRuntime
{
	FTransform PreviousTransform = FTransform::Identity;
	bool bHasPrevious = false;
	TSet<TWeakObjectPtr<AActor>> HitActors;
};

/** Hit volume over the hitbox's active frames: sub-stepped sweep from the previous to the current transform. */
UCLASS(meta = (DisplayName = "CF Combat Hitbox"))
class UAnimNotifyState_CombatHitbox : public UAnimNotifyState
{
	GENERATED_BODY()

public:
	UAnimNotifyState_CombatHitbox();

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Hitbox")
	FName HitboxName;

	/** FCombatMoveRow row name of the move this hitbox belongs to. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Hitbox")
	FName MoveRowName;

	/** Bone / socket the hitbox follows. None = character ground-root frame (mesh location + actor rotation). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Hitbox")
	FName SocketName;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Hitbox")
	ECombatHitboxShape Shape = ECombatHitboxShape::Capsule;

	/** Center offset in centimeters, relative to the socket (or the root frame). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Hitbox")
	FVector Offset = FVector::ZeroVector;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Hitbox")
	FRotator Rotation = FRotator::ZeroRotator;

	/** Sphere / capsule radius (cm). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Hitbox", meta = (ClampMin = "0"))
	float Radius = 30.f;

	/** Capsule half height including the hemispheres (cm), along the local Z axis. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Hitbox", meta = (ClampMin = "0"))
	float HalfHeight = 80.f;

	/** Box half extent (cm). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Hitbox")
	FVector BoxExtent = FVector(30.f, 30.f, 30.f);

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Damage")
	float DamageMultiplier = 1.f;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Damage")
	float PoiseMultiplier = 1.f;

	/** Gameplay event sent to the owner on hit (empty = Combat.Event.Hit). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Damage")
	FGameplayTag HitEventTag;

	/** Use a trace channel whose response is Overlap on hurtboxes (Block stops the sweep at the first hit). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Trace")
	TEnumAsByte<ECollisionChannel> TraceChannel = ECC_Pawn;

	/** Sweeps per animation tick (fast swings rotate a lot between frames). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Trace", meta = (ClampMin = "1", ClampMax = "16"))
	int32 SweepSubsteps = 4;

	/** Only detect hits on the authority (server / standalone). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Trace")
	bool bOnlyWithAuthority = false;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Debug")
	bool bDebugDraw = false;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Debug", meta = (ClampMin = "0"))
	float DebugDrawDuration = 0.5f;

	/** Used by import_combatforge.py when a tag cannot be set through import text. */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void SetTagByName(FName TagName);

	/** World transform of the hit volume for a mesh (socket transform or root frame, then Offset/Rotation). */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	FTransform GetHitboxTransform(const USkeletalMeshComponent* MeshComp) const;

	FCollisionShape MakeCollisionShape() const;

	virtual void NotifyBegin(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float TotalDuration, const FAnimNotifyEventReference& EventReference) override;
	virtual void NotifyTick(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float FrameDeltaTime, const FAnimNotifyEventReference& EventReference) override;
	virtual void NotifyEnd(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, const FAnimNotifyEventReference& EventReference) override;
	virtual FString GetNotifyName_Implementation() const override;

private:
	void SweepTo(USkeletalMeshComponent* MeshComp, FCombatHitboxRuntime& State, const FTransform& Target);
	void SendHitEvent(AActor* Owner, AActor* HitActor, const FHitResult& Hit) const;
	void DrawShape(const UWorld* World, const FTransform& Transform, const FColor& Color) const;

	/** Notify objects are shared per montage asset: keep runtime state per mesh component. */
	TMap<TWeakObjectPtr<USkeletalMeshComponent>, FCombatHitboxRuntime> RuntimeByMesh;
};

/** Feedback cue: optional camera shake (local player) and sound, plus a gameplay event (CueTag) to the owner. */
UCLASS(meta = (DisplayName = "CF Combat Cue"))
class UAnimNotify_CombatCue : public UAnimNotify
{
	GENERATED_BODY()

public:
	UAnimNotify_CombatCue();

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	ECombatCueType CueType = ECombatCueType::SfxSwing;

	/** Gameplay event sent to the owner (empty = Combat.Cue.<Type>); EventMagnitude = Intensity. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	FGameplayTag CueTag;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge", meta = (ClampMin = "0"))
	float Intensity = 1.f;

	/** Seconds (camera shake / VFX length hint for handlers; 0 = asset default). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge", meta = (ClampMin = "0"))
	float Duration = 0.f;

	/** Sound pitch multiplier. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge", meta = (ClampMin = "0.01"))
	float Pitch = 1.f;

	/** Played on the owning local player for CameraShake cues (scale = Intensity). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	TSubclassOf<UCameraShakeBase> CameraShakeClass;

	/** Played at the mesh for any cue type (volume = Intensity, pitch = Pitch). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	TObjectPtr<USoundBase> Sound;

	/** Used by import_combatforge.py when a tag cannot be set through import text. */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void SetTagByName(FName TagName);

	virtual void Notify(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, const FAnimNotifyEventReference& EventReference) override;
	virtual FString GetNotifyName_Implementation() const override;
};
`;
}

// ---------------------------------------------------------------- CombatNotifyStates.cpp

export function generateCombatNotifyStatesSource(): string {
  const cueCases = FEEDBACK_CUE_TYPES.map(
    (c) => `\tcase ECombatCueType::${CUE_ENUM[c]}:\n\t\treturn CombatForgeTags::Cue${CUE_ENUM[c]};`,
  ).join('\n');
  return `// ${GENERATOR_BANNER}: animation notifies of the CombatForge UE5 pipeline (UE 5.3+).

#include "CombatNotifyStates.h"

#include "AbilitySystemBlueprintLibrary.h"
#include "AbilitySystemComponent.h"
#include "Abilities/GameplayAbilityTypes.h"
#include "Animation/AnimNotifyQueue.h"
#include "Animation/AnimSequenceBase.h"
#include "Camera/CameraShakeBase.h"
#include "CollisionQueryParams.h"
#include "Components/SkeletalMeshComponent.h"
#include "DrawDebugHelpers.h"
#include "Engine/World.h"
#include "GameFramework/Actor.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "Sound/SoundBase.h"

DEFINE_LOG_CATEGORY(LogCombatForge);

// Unique names: unity builds may merge this file with others.
static UAbilitySystemComponent* CombatForgeNotify_GetASC(const USkeletalMeshComponent* MeshComp)
{
	AActor* Owner = MeshComp ? MeshComp->GetOwner() : nullptr;
	return Owner ? UAbilitySystemBlueprintLibrary::GetAbilitySystemComponent(Owner) : nullptr;
}

static const TCHAR* CombatForgeNotify_DefaultCueTag(ECombatCueType Type)
{
	switch (Type)
	{
${cueCases}
	default:
		return CombatForgeTags::CueSfxSwing;
	}
}

// ============================================================================ Window

UAnimNotifyState_CombatWindow::UAnimNotifyState_CombatWindow()
{
#if WITH_EDITORONLY_DATA
	NotifyColor = FColor(6, 182, 212, 255);
#endif
}

void UAnimNotifyState_CombatWindow::SetTagByName(FName TagName)
{
	WindowTag = FGameplayTag::RequestGameplayTag(TagName, false);
}

void UAnimNotifyState_CombatWindow::NotifyBegin(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float TotalDuration, const FAnimNotifyEventReference& EventReference)
{
	Super::NotifyBegin(MeshComp, Animation, TotalDuration, EventReference);
	if (!WindowTag.IsValid())
	{
		return;
	}
	if (UAbilitySystemComponent* ASC = CombatForgeNotify_GetASC(MeshComp))
	{
		ASC->AddLooseGameplayTag(WindowTag);
	}
}

void UAnimNotifyState_CombatWindow::NotifyEnd(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, const FAnimNotifyEventReference& EventReference)
{
	if (WindowTag.IsValid())
	{
		if (UAbilitySystemComponent* ASC = CombatForgeNotify_GetASC(MeshComp))
		{
			ASC->RemoveLooseGameplayTag(WindowTag);
		}
	}
	Super::NotifyEnd(MeshComp, Animation, EventReference);
}

FString UAnimNotifyState_CombatWindow::GetNotifyName_Implementation() const
{
	return WindowTag.IsValid() ? FString::Printf(TEXT("CF %s"), *WindowTag.ToString()) : FString(TEXT("CF Window"));
}

// ============================================================================ Hitbox

UAnimNotifyState_CombatHitbox::UAnimNotifyState_CombatHitbox()
{
#if WITH_EDITORONLY_DATA
	NotifyColor = FColor(239, 68, 68, 255);
#endif
}

void UAnimNotifyState_CombatHitbox::SetTagByName(FName TagName)
{
	HitEventTag = FGameplayTag::RequestGameplayTag(TagName, false);
}

FTransform UAnimNotifyState_CombatHitbox::GetHitboxTransform(const USkeletalMeshComponent* MeshComp) const
{
	const FTransform Local(Rotation, Offset);
	if (!MeshComp)
	{
		return Local;
	}
	FTransform Base;
	if (!SocketName.IsNone() && MeshComp->DoesSocketExist(SocketName))
	{
		Base = MeshComp->GetSocketTransform(SocketName, RTS_World);
	}
	else
	{
		const AActor* Owner = MeshComp->GetOwner();
		Base = FTransform(Owner ? Owner->GetActorQuat() : MeshComp->GetComponentQuat(), MeshComp->GetComponentLocation());
	}
	Base.SetScale3D(FVector::OneVector);
	return Local * Base;
}

FCollisionShape UAnimNotifyState_CombatHitbox::MakeCollisionShape() const
{
	switch (Shape)
	{
	case ECombatHitboxShape::Sphere:
		return FCollisionShape::MakeSphere(Radius);
	case ECombatHitboxShape::Capsule:
		return FCollisionShape::MakeCapsule(Radius, FMath::Max(HalfHeight, Radius));
	default:
		return FCollisionShape::MakeBox(BoxExtent);
	}
}

void UAnimNotifyState_CombatHitbox::NotifyBegin(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float TotalDuration, const FAnimNotifyEventReference& EventReference)
{
	Super::NotifyBegin(MeshComp, Animation, TotalDuration, EventReference);
	if (!MeshComp)
	{
		return;
	}
	// drop state of destroyed meshes
	for (auto It = RuntimeByMesh.CreateIterator(); It; ++It)
	{
		if (!It.Key().IsValid())
		{
			It.RemoveCurrent();
		}
	}
	FCombatHitboxRuntime& State = RuntimeByMesh.FindOrAdd(MeshComp);
	State = FCombatHitboxRuntime();
	SweepTo(MeshComp, State, GetHitboxTransform(MeshComp));
}

void UAnimNotifyState_CombatHitbox::NotifyTick(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float FrameDeltaTime, const FAnimNotifyEventReference& EventReference)
{
	Super::NotifyTick(MeshComp, Animation, FrameDeltaTime, EventReference);
	if (!MeshComp)
	{
		return;
	}
	FCombatHitboxRuntime& State = RuntimeByMesh.FindOrAdd(MeshComp);
	SweepTo(MeshComp, State, GetHitboxTransform(MeshComp));
}

void UAnimNotifyState_CombatHitbox::NotifyEnd(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, const FAnimNotifyEventReference& EventReference)
{
	if (MeshComp)
	{
		if (FCombatHitboxRuntime* State = RuntimeByMesh.Find(MeshComp))
		{
			SweepTo(MeshComp, *State, GetHitboxTransform(MeshComp));
		}
		RuntimeByMesh.Remove(MeshComp);
	}
	Super::NotifyEnd(MeshComp, Animation, EventReference);
}

void UAnimNotifyState_CombatHitbox::SweepTo(USkeletalMeshComponent* MeshComp, FCombatHitboxRuntime& State, const FTransform& Target)
{
	UWorld* World = MeshComp->GetWorld();
	AActor* Owner = MeshComp->GetOwner();
	if (!World || !Owner)
	{
		return;
	}
	const FTransform From = State.bHasPrevious ? State.PreviousTransform : Target;
	State.PreviousTransform = Target;
	State.bHasPrevious = true;

	const bool bCanHit = !bOnlyWithAuthority || Owner->HasAuthority();
	const FCollisionShape CollisionShape = MakeCollisionShape();
	FCollisionQueryParams Params(SCENE_QUERY_STAT(CombatForgeHitbox), false, Owner);

	const int32 Steps = FMath::Clamp(SweepSubsteps, 1, 16);
	for (int32 Step = 0; Step < Steps; ++Step)
	{
		const double AlphaStart = static_cast<double>(Step) / Steps;
		const double AlphaEnd = static_cast<double>(Step + 1) / Steps;
		const FVector Start = FMath::Lerp(From.GetLocation(), Target.GetLocation(), AlphaStart);
		const FVector End = FMath::Lerp(From.GetLocation(), Target.GetLocation(), AlphaEnd);
		const FQuat Rot = FQuat::Slerp(From.GetRotation(), Target.GetRotation(), AlphaEnd);
		if (bDebugDraw)
		{
			DrawShape(World, FTransform(Rot, End), FColor::Red);
		}
		if (!bCanHit)
		{
			continue;
		}
		TArray<FHitResult> Hits;
		World->SweepMultiByChannel(Hits, Start, End, Rot, TraceChannel, CollisionShape, Params);
		for (const FHitResult& Hit : Hits)
		{
			AActor* HitActor = Hit.GetActor();
			if (!HitActor || HitActor == Owner || State.HitActors.Contains(HitActor))
			{
				continue;
			}
			// multi-hit prevention: one hit per actor per activation
			State.HitActors.Add(HitActor);
			if (bDebugDraw)
			{
				DrawShape(World, FTransform(Rot, End), FColor::Green);
			}
			SendHitEvent(Owner, HitActor, Hit);
		}
	}
}

void UAnimNotifyState_CombatHitbox::SendHitEvent(AActor* Owner, AActor* HitActor, const FHitResult& Hit) const
{
	const FGameplayTag EventTag = CombatForgeTags::GetOr(HitEventTag, CombatForgeTags::EventHit);
	if (!EventTag.IsValid() || !UAbilitySystemBlueprintLibrary::GetAbilitySystemComponent(Owner))
	{
		return;
	}
	FGameplayEventData Payload;
	Payload.EventTag = EventTag;
	Payload.Instigator = Owner;
	Payload.Target = HitActor;
	Payload.OptionalObject = this;
	Payload.EventMagnitude = DamageMultiplier;
	Payload.TargetData = UAbilitySystemBlueprintLibrary::AbilityTargetDataFromHitResult(Hit);
	UAbilitySystemBlueprintLibrary::SendGameplayEventToActor(Owner, EventTag, Payload);
	UE_LOG(LogCombatForge, Verbose, TEXT("%s hit %s (%s)"), *HitboxName.ToString(), *HitActor->GetName(), *MoveRowName.ToString());
}

void UAnimNotifyState_CombatHitbox::DrawShape(const UWorld* World, const FTransform& Transform, const FColor& Color) const
{
#if ENABLE_DRAW_DEBUG
	switch (Shape)
	{
	case ECombatHitboxShape::Sphere:
		DrawDebugSphere(World, Transform.GetLocation(), Radius, 12, Color, false, DebugDrawDuration);
		break;
	case ECombatHitboxShape::Capsule:
		DrawDebugCapsule(World, Transform.GetLocation(), FMath::Max(HalfHeight, Radius), Radius, Transform.GetRotation(), Color, false, DebugDrawDuration);
		break;
	default:
		DrawDebugBox(World, Transform.GetLocation(), BoxExtent, Transform.GetRotation(), Color, false, DebugDrawDuration);
		break;
	}
#endif
}

FString UAnimNotifyState_CombatHitbox::GetNotifyName_Implementation() const
{
	return HitboxName.IsNone() ? FString(TEXT("CF Hitbox")) : FString::Printf(TEXT("CF Hitbox: %s"), *HitboxName.ToString());
}

// ============================================================================ Cue

UAnimNotify_CombatCue::UAnimNotify_CombatCue()
{
#if WITH_EDITORONLY_DATA
	NotifyColor = FColor(244, 114, 182, 255);
#endif
}

void UAnimNotify_CombatCue::SetTagByName(FName TagName)
{
	CueTag = FGameplayTag::RequestGameplayTag(TagName, false);
}

void UAnimNotify_CombatCue::Notify(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, const FAnimNotifyEventReference& EventReference)
{
	Super::Notify(MeshComp, Animation, EventReference);
	if (!MeshComp)
	{
		return;
	}
	AActor* Owner = MeshComp->GetOwner();

	if (Sound)
	{
		UGameplayStatics::PlaySoundAtLocation(MeshComp, Sound, MeshComp->GetComponentLocation(), FMath::Max(Intensity, 0.f), FMath::Max(Pitch, 0.01f));
	}
	if (CueType == ECombatCueType::CameraShake && CameraShakeClass)
	{
		if (APawn* Pawn = Cast<APawn>(Owner))
		{
			if (APlayerController* PC = Cast<APlayerController>(Pawn->GetController()))
			{
				if (PC->IsLocalController())
				{
					PC->ClientStartCameraShake(CameraShakeClass, Intensity);
				}
			}
		}
	}

	const FGameplayTag EventTag = CombatForgeTags::GetOr(CueTag, CombatForgeNotify_DefaultCueTag(CueType));
	if (Owner && EventTag.IsValid() && UAbilitySystemBlueprintLibrary::GetAbilitySystemComponent(Owner))
	{
		FGameplayEventData Payload;
		Payload.EventTag = EventTag;
		Payload.Instigator = Owner;
		Payload.Target = Owner;
		Payload.OptionalObject = this;
		Payload.EventMagnitude = Intensity;
		UAbilitySystemBlueprintLibrary::SendGameplayEventToActor(Owner, EventTag, Payload);
	}
}

FString UAnimNotify_CombatCue::GetNotifyName_Implementation() const
{
	return FString::Printf(TEXT("CF Cue: %s"), *StaticEnum<ECombatCueType>()->GetNameStringByValue(static_cast<int64>(CueType)));
}
`;
}

// ---------------------------------------------------------------- GA_CombatMove.h

export function generateGACombatMoveHeader(): string {
  return `// ${GENERATOR_BANNER}: montage-driven combat move ability (UE 5.3+, GameplayAbilities).
// Make one Blueprint child per move: set MoveTable (DT_CombatMoves) + MoveRow (e.g. Greatsword_Light1)
// + Montage (the montage import_combatforge.py annotated), grant them all to the character's ASC.
${BUILD_CS_HINT}
//
// Input buffer: send a gameplay event Combat.Input.<Light|Heavy|Dodge|Jump|Parry> to the owner on
// button press (UAbilitySystemBlueprintLibrary::SendGameplayEventToActor) or call BufferComboInput.
// The latest input is kept for InputBufferSeconds. It is consumed as soon as the matching cancel
// window is open (Combat.Window.DodgeCancel for dodge, Combat.Window.AttackCancel otherwise, or the
// montage reached the link's CancelFrame / FPS), or when the montage blends out. The next ability is
// ComboAbilityOverrides[Input] or the granted UGA_CombatMove whose MoveRow = the row's NextCombos
// TargetMove for that input (the CombatForge ComboLinks).

#pragma once

#include "CoreMinimal.h"
#include "Abilities/GameplayAbility.h"
#include "AttributeSet.h"
#include "GameplayTagContainer.h"
#include "TimerManager.h"
#include "CombatMoveData.h"
#include "GA_CombatMove.generated.h"

class UAbilitySystemComponent;
class UAbilityTask_PlayMontageAndWait;
class UAbilityTask_WaitGameplayEvent;
class UAnimMontage;
class UDataTable;
class UGameplayEffect;

/** The most recent combo input waiting for a cancel window. */
USTRUCT(BlueprintType)
struct FCombatBufferedInput
{
	GENERATED_BODY()

	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	ECombatComboInput Input = ECombatComboInput::Light;

	/** World time (seconds) of the press. */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	double Timestamp = 0.0;

	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	bool bPending = false;
};

UCLASS(Blueprintable)
class UGA_CombatMove : public UGameplayAbility
{
	GENERATED_BODY()

public:
	UGA_CombatMove();

	// ------------------------------------------------------------------ move data

	/** DataTable with Row Structure CombatMoveRow (DT_CombatMoves). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Move")
	TObjectPtr<UDataTable> MoveTable;

	/** Row name, e.g. Greatsword_Light1. */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Move")
	FName MoveRow;

	/** Montage with the CF_* notify tracks of this move. */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Move")
	TObjectPtr<UAnimMontage> Montage;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Move", meta = (ClampMin = "0.01"))
	float PlayRate = 1.f;

	// ------------------------------------------------------------------ stamina

	/** Instant GE that adds the SetByCaller StaminaCostTag magnitude (negative) to your stamina attribute. */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Cost")
	TSubclassOf<UGameplayEffect> StaminaCostEffect;

	/** SetByCaller tag (empty = Combat.Data.StaminaCost). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Cost")
	FGameplayTag StaminaCostTag;

	/** Optional: activation fails when this attribute is too low (see bRequireFullStamina). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Cost")
	FGameplayAttribute StaminaAttribute;

	/** True: stamina >= StaminaCost is required. False (soulslike): any stamina above 0 is enough. */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Cost")
	bool bRequireFullStamina = false;

	// ------------------------------------------------------------------ damage

	/** GE applied to hit targets with SetByCaller DamageTag (BaseDamage x DamageMultiplier) and PoiseTag. */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Damage")
	TSubclassOf<UGameplayEffect> DamageEffect;

	/** SetByCaller tag (empty = Combat.Data.Damage). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Damage")
	FGameplayTag DamageTag;

	/** SetByCaller tag (empty = Combat.Data.Poise). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Damage")
	FGameplayTag PoiseTag;

	/** Event sent by the hitbox notifies (empty = Combat.Event.Hit). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Damage")
	FGameplayTag HitEventTag;

	// ------------------------------------------------------------------ combos

	/** How long a press stays buffered (seconds). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Combo", meta = (ClampMin = "0"))
	float InputBufferSeconds = 0.3f;

	/** Optional explicit next ability per input; otherwise resolved from the row's NextCombos. */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Combo")
	TMap<ECombatComboInput, TSubclassOf<UGameplayAbility>> ComboAbilityOverrides;

	/** Parent tag of the input events (empty = Combat.Input). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Combo")
	FGameplayTag InputEventTag;

	/** Cancel windows (empty = Combat.Window.AttackCancel / Combat.Window.DodgeCancel). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Combo")
	FGameplayTag AttackCancelTag;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge|Combo")
	FGameplayTag DodgeCancelTag;

	/** Buffers a combo input (same as sending a Combat.Input.* gameplay event). */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void BufferComboInput(ECombatComboInput Input);

	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	bool GetMoveRow(FCombatMoveRow& OutRow) const;

	const FCombatMoveRow* FindMoveRow() const;

	/** Called after the damage GE was applied (hitstop, hit reactions, ...). */
	UFUNCTION(BlueprintImplementableEvent, Category = "CombatForge")
	void OnCombatHit(const FGameplayEventData& Payload, float Damage, float Poise);

	/** Called right before this ability ends to start the next combo move. */
	UFUNCTION(BlueprintImplementableEvent, Category = "CombatForge")
	void OnComboTransition(ECombatComboInput Input, FName TargetMove);

	virtual bool CheckCost(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo, FGameplayTagContainer* OptionalRelevantTags = nullptr) const override;
	virtual void ApplyCost(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo, const FGameplayAbilityActivationInfo ActivationInfo) const override;
	virtual void ActivateAbility(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo, const FGameplayAbilityActivationInfo ActivationInfo, const FGameplayEventData* TriggerEventData) override;
	virtual void EndAbility(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo, const FGameplayAbilityActivationInfo ActivationInfo, bool bReplicateEndAbility, bool bWasCancelled) override;

protected:
	UFUNCTION()
	void OnMontageCompleted();

	UFUNCTION()
	void OnMontageBlendOut();

	UFUNCTION()
	void OnMontageInterrupted();

	UFUNCTION()
	void OnMontageCancelled();

	UFUNCTION()
	void OnInputEvent(FGameplayEventData Payload);

	UFUNCTION()
	void OnHitEvent(FGameplayEventData Payload);

	void OnCancelTagChanged(const FGameplayTag Tag, int32 NewCount);
	void PollBufferedInput();
	bool TryConsumeBufferedInput(bool bMoveEnded);
	bool IsTransitionOpen(ECombatComboInput Input, const FCombatComboLink* Link, const FCombatMoveRow* Row) const;
	FGameplayAbilitySpec* FindComboSpec(UAbilitySystemComponent* ASC, ECombatComboInput Input, const FCombatComboLink* Link) const;
	void ClearBufferedInput();
	void FinishMove(bool bWasCancelled);

	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	FCombatBufferedInput BufferedInput;

	UPROPERTY()
	TObjectPtr<UAbilityTask_PlayMontageAndWait> MontageTask;

	UPROPERTY()
	TObjectPtr<UAbilityTask_WaitGameplayEvent> InputTask;

	UPROPERTY()
	TObjectPtr<UAbilityTask_WaitGameplayEvent> HitTask;

private:
	FTimerHandle BufferPollTimer;
	FDelegateHandle AttackCancelHandle;
	FDelegateHandle DodgeCancelHandle;
	FGameplayTag ActiveAttackCancelTag;
	FGameplayTag ActiveDodgeCancelTag;
	FGameplayTag ActiveStateTag;
	bool bTransitioning = false;
};
`;
}

// ---------------------------------------------------------------- GA_CombatMove.cpp

export function generateGACombatMoveSource(): string {
  const inputRows = INPUT_ENUM_ORDER.map((i) => `\t{ ECombatComboInput::${INPUT_ENUM[i]}, CombatForgeTags::Input${INPUT_ENUM[i]} },`).join('\n');
  return `// ${GENERATOR_BANNER}: montage-driven combat move ability (UE 5.3+, GameplayAbilities).

#include "GA_CombatMove.h"

#include "AbilitySystemBlueprintLibrary.h"
#include "AbilitySystemComponent.h"
#include "Abilities/Tasks/AbilityTask_PlayMontageAndWait.h"
#include "Abilities/Tasks/AbilityTask_WaitGameplayEvent.h"
#include "Animation/AnimInstance.h"
#include "Animation/AnimMontage.h"
#include "CombatNotifyStates.h"
#include "Engine/DataTable.h"
#include "Engine/World.h"
#include "GameplayEffect.h"
#include "TimerManager.h"

struct FCombatForgeInputTagName
{
	ECombatComboInput Input;
	const TCHAR* TagName;
};

// Unique names: unity builds may merge this file with others.
static const FCombatForgeInputTagName GCombatForgeInputTags[] = {
${inputRows}
};

static bool CombatForgeGA_InputFromTag(const FGameplayTag& EventTag, ECombatComboInput& OutInput)
{
	for (const FCombatForgeInputTagName& Entry : GCombatForgeInputTags)
	{
		if (EventTag.GetTagName() == FName(Entry.TagName))
		{
			OutInput = Entry.Input;
			return true;
		}
	}
	return false;
}

UGA_CombatMove::UGA_CombatMove()
{
	InstancingPolicy = EGameplayAbilityInstancingPolicy::InstancedPerActor;
	NetExecutionPolicy = EGameplayAbilityNetExecutionPolicy::LocalPredicted;
	bRetriggerInstancedAbility = true;
}

const FCombatMoveRow* UGA_CombatMove::FindMoveRow() const
{
	if (!MoveTable || MoveRow.IsNone())
	{
		return nullptr;
	}
	return MoveTable->FindRow<FCombatMoveRow>(MoveRow, TEXT("UGA_CombatMove"), false);
}

bool UGA_CombatMove::GetMoveRow(FCombatMoveRow& OutRow) const
{
	if (const FCombatMoveRow* Row = FindMoveRow())
	{
		OutRow = *Row;
		return true;
	}
	return false;
}

// ============================================================================ cost

bool UGA_CombatMove::CheckCost(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo, FGameplayTagContainer* OptionalRelevantTags) const
{
	if (!Super::CheckCost(Handle, ActorInfo, OptionalRelevantTags))
	{
		return false;
	}
	const FCombatMoveRow* Row = FindMoveRow();
	const UAbilitySystemComponent* ASC = ActorInfo ? ActorInfo->AbilitySystemComponent.Get() : nullptr;
	if (Row && ASC && StaminaAttribute.IsValid() && Row->StaminaCost > 0.f)
	{
		bool bFound = false;
		const float Stamina = ASC->GetGameplayAttributeValue(StaminaAttribute, bFound);
		if (bFound && (bRequireFullStamina ? Stamina < Row->StaminaCost : Stamina <= 0.f))
		{
			return false;
		}
	}
	return true;
}

void UGA_CombatMove::ApplyCost(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo, const FGameplayAbilityActivationInfo ActivationInfo) const
{
	Super::ApplyCost(Handle, ActorInfo, ActivationInfo);
	const FCombatMoveRow* Row = FindMoveRow();
	const FGameplayTag CostTag = CombatForgeTags::GetOr(StaminaCostTag, CombatForgeTags::DataStaminaCost);
	if (!StaminaCostEffect || !Row || Row->StaminaCost <= 0.f || !CostTag.IsValid())
	{
		return;
	}
	FGameplayEffectSpecHandle Spec = MakeOutgoingGameplayEffectSpec(Handle, ActorInfo, ActivationInfo, StaminaCostEffect, GetAbilityLevel(Handle, ActorInfo));
	if (Spec.IsValid())
	{
		Spec.Data->SetSetByCallerMagnitude(CostTag, -Row->StaminaCost);
		ApplyGameplayEffectSpecToOwner(Handle, ActorInfo, ActivationInfo, Spec);
	}
}

// ============================================================================ lifetime

void UGA_CombatMove::ActivateAbility(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo, const FGameplayAbilityActivationInfo ActivationInfo, const FGameplayEventData* TriggerEventData)
{
	bTransitioning = false;
	ClearBufferedInput();
	if (!Montage)
	{
		UE_LOG(LogCombatForge, Warning, TEXT("%s: no Montage set for row %s."), *GetName(), *MoveRow.ToString());
		EndAbility(Handle, ActorInfo, ActivationInfo, true, true);
		return;
	}
	if (!CommitAbility(Handle, ActorInfo, ActivationInfo))
	{
		EndAbility(Handle, ActorInfo, ActivationInfo, true, true);
		return;
	}

	UAbilitySystemComponent* ASC = GetAbilitySystemComponentFromActorInfo();
	if (ASC)
	{
		ActiveStateTag = CombatForgeTags::Get(CombatForgeTags::StateAttacking);
		if (ActiveStateTag.IsValid())
		{
			ASC->AddLooseGameplayTag(ActiveStateTag);
		}
		ActiveAttackCancelTag = CombatForgeTags::GetOr(AttackCancelTag, CombatForgeTags::WindowAttackCancel);
		ActiveDodgeCancelTag = CombatForgeTags::GetOr(DodgeCancelTag, CombatForgeTags::WindowDodgeCancel);
		if (ActiveAttackCancelTag.IsValid())
		{
			AttackCancelHandle = ASC->RegisterGameplayTagEvent(ActiveAttackCancelTag, EGameplayTagEventType::NewOrRemoved).AddUObject(this, &UGA_CombatMove::OnCancelTagChanged);
		}
		if (ActiveDodgeCancelTag.IsValid())
		{
			DodgeCancelHandle = ASC->RegisterGameplayTagEvent(ActiveDodgeCancelTag, EGameplayTagEventType::NewOrRemoved).AddUObject(this, &UGA_CombatMove::OnCancelTagChanged);
		}
	}

	MontageTask = UAbilityTask_PlayMontageAndWait::CreatePlayMontageAndWaitProxy(this, NAME_None, Montage, PlayRate, NAME_None, true);
	MontageTask->OnCompleted.AddDynamic(this, &UGA_CombatMove::OnMontageCompleted);
	MontageTask->OnBlendOut.AddDynamic(this, &UGA_CombatMove::OnMontageBlendOut);
	MontageTask->OnInterrupted.AddDynamic(this, &UGA_CombatMove::OnMontageInterrupted);
	MontageTask->OnCancelled.AddDynamic(this, &UGA_CombatMove::OnMontageCancelled);
	MontageTask->ReadyForActivation();

	const FGameplayTag InputTag = CombatForgeTags::GetOr(InputEventTag, CombatForgeTags::InputRoot);
	if (InputTag.IsValid())
	{
		// OnlyMatchExact = false: receives every Combat.Input.* child event
		InputTask = UAbilityTask_WaitGameplayEvent::WaitGameplayEvent(this, InputTag, nullptr, false, false);
		InputTask->EventReceived.AddDynamic(this, &UGA_CombatMove::OnInputEvent);
		InputTask->ReadyForActivation();
	}

	const FGameplayTag HitTag = CombatForgeTags::GetOr(HitEventTag, CombatForgeTags::EventHit);
	if (HitTag.IsValid())
	{
		HitTask = UAbilityTask_WaitGameplayEvent::WaitGameplayEvent(this, HitTag, nullptr, false, true);
		HitTask->EventReceived.AddDynamic(this, &UGA_CombatMove::OnHitEvent);
		HitTask->ReadyForActivation();
	}
}

void UGA_CombatMove::EndAbility(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo, const FGameplayAbilityActivationInfo ActivationInfo, bool bReplicateEndAbility, bool bWasCancelled)
{
	if (UWorld* World = GetWorld())
	{
		World->GetTimerManager().ClearTimer(BufferPollTimer);
	}
	if (UAbilitySystemComponent* ASC = ActorInfo ? ActorInfo->AbilitySystemComponent.Get() : nullptr)
	{
		if (AttackCancelHandle.IsValid())
		{
			ASC->RegisterGameplayTagEvent(ActiveAttackCancelTag, EGameplayTagEventType::NewOrRemoved).Remove(AttackCancelHandle);
		}
		if (DodgeCancelHandle.IsValid())
		{
			ASC->RegisterGameplayTagEvent(ActiveDodgeCancelTag, EGameplayTagEventType::NewOrRemoved).Remove(DodgeCancelHandle);
		}
		if (ActiveStateTag.IsValid())
		{
			ASC->RemoveLooseGameplayTag(ActiveStateTag);
		}
	}
	AttackCancelHandle.Reset();
	DodgeCancelHandle.Reset();
	ActiveStateTag = FGameplayTag();
	ClearBufferedInput();
	MontageTask = nullptr;
	InputTask = nullptr;
	HitTask = nullptr;
	Super::EndAbility(Handle, ActorInfo, ActivationInfo, bReplicateEndAbility, bWasCancelled);
}

void UGA_CombatMove::FinishMove(bool bWasCancelled)
{
	if (IsActive())
	{
		EndAbility(CurrentSpecHandle, CurrentActorInfo, CurrentActivationInfo, true, bWasCancelled);
	}
}

void UGA_CombatMove::OnMontageCompleted()
{
	if (!bTransitioning && !TryConsumeBufferedInput(true))
	{
		FinishMove(false);
	}
}

void UGA_CombatMove::OnMontageBlendOut()
{
	// the montage is over: a still-valid buffered input transitions regardless of cancel windows
	if (!bTransitioning && !TryConsumeBufferedInput(true))
	{
		FinishMove(false);
	}
}

void UGA_CombatMove::OnMontageInterrupted()
{
	if (!bTransitioning)
	{
		FinishMove(true);
	}
}

void UGA_CombatMove::OnMontageCancelled()
{
	if (!bTransitioning)
	{
		FinishMove(true);
	}
}

// ============================================================================ hits

void UGA_CombatMove::OnHitEvent(FGameplayEventData Payload)
{
	const UAnimNotifyState_CombatHitbox* Hitbox = Cast<const UAnimNotifyState_CombatHitbox>(Payload.OptionalObject);
	if (Hitbox && !Hitbox->MoveRowName.IsNone() && Hitbox->MoveRowName != MoveRow)
	{
		return; // a hitbox of another (blending-out) move
	}
	const FCombatMoveRow* Row = FindMoveRow();
	const float DamageMultiplier = Hitbox ? Hitbox->DamageMultiplier : Payload.EventMagnitude;
	const float PoiseMultiplier = Hitbox ? Hitbox->PoiseMultiplier : 1.f;
	const float Damage = Row ? Row->BaseDamage * DamageMultiplier : 0.f;
	const float Poise = Row ? Row->PoiseDamage * PoiseMultiplier : 0.f;

	if (DamageEffect && Payload.TargetData.Num() > 0)
	{
		FGameplayEffectSpecHandle Spec = MakeOutgoingGameplayEffectSpec(DamageEffect, static_cast<float>(GetAbilityLevel()));
		if (Spec.IsValid())
		{
			const FGameplayTag DamageSetByCaller = CombatForgeTags::GetOr(DamageTag, CombatForgeTags::DataDamage);
			const FGameplayTag PoiseSetByCaller = CombatForgeTags::GetOr(PoiseTag, CombatForgeTags::DataPoise);
			if (DamageSetByCaller.IsValid())
			{
				Spec.Data->SetSetByCallerMagnitude(DamageSetByCaller, Damage);
			}
			if (PoiseSetByCaller.IsValid())
			{
				Spec.Data->SetSetByCallerMagnitude(PoiseSetByCaller, Poise);
			}
			ApplyGameplayEffectSpecToTarget(CurrentSpecHandle, CurrentActorInfo, CurrentActivationInfo, Spec, Payload.TargetData);
		}
	}
	OnCombatHit(Payload, Damage, Poise);
}

// ============================================================================ input buffer & combos

void UGA_CombatMove::OnInputEvent(FGameplayEventData Payload)
{
	ECombatComboInput Input = ECombatComboInput::Light;
	if (CombatForgeGA_InputFromTag(Payload.EventTag, Input))
	{
		BufferComboInput(Input);
	}
}

void UGA_CombatMove::BufferComboInput(ECombatComboInput Input)
{
	if (!IsActive() || bTransitioning)
	{
		return;
	}
	UWorld* World = GetWorld();
	BufferedInput.Input = Input;
	BufferedInput.Timestamp = World ? World->GetTimeSeconds() : 0.0;
	BufferedInput.bPending = true;
	if (TryConsumeBufferedInput(false))
	{
		return;
	}
	if (World && BufferedInput.bPending && !World->GetTimerManager().IsTimerActive(BufferPollTimer))
	{
		// re-check every frame until a cancel window opens or the buffer expires
		World->GetTimerManager().SetTimer(BufferPollTimer, this, &UGA_CombatMove::PollBufferedInput, 1.f / 60.f, true);
	}
}

void UGA_CombatMove::PollBufferedInput()
{
	TryConsumeBufferedInput(false);
	if (!BufferedInput.bPending)
	{
		if (UWorld* World = GetWorld())
		{
			World->GetTimerManager().ClearTimer(BufferPollTimer);
		}
	}
}

void UGA_CombatMove::OnCancelTagChanged(const FGameplayTag Tag, int32 NewCount)
{
	if (NewCount > 0)
	{
		TryConsumeBufferedInput(false);
	}
}

void UGA_CombatMove::ClearBufferedInput()
{
	BufferedInput = FCombatBufferedInput();
}

bool UGA_CombatMove::IsTransitionOpen(ECombatComboInput Input, const FCombatComboLink* Link, const FCombatMoveRow* Row) const
{
	const UAbilitySystemComponent* ASC = GetAbilitySystemComponentFromActorInfo();
	const FGameplayTag CancelTag = Input == ECombatComboInput::Dodge ? ActiveDodgeCancelTag : ActiveAttackCancelTag;
	if (ASC && CancelTag.IsValid() && ASC->HasMatchingGameplayTag(CancelTag))
	{
		return true;
	}
	// explicit CancelFrame overrides without a cancel window: compare the montage position
	const UAnimInstance* AnimInstance = CurrentActorInfo ? CurrentActorInfo->GetAnimInstance() : nullptr;
	if (Link && Row && Row->FPS > 0 && AnimInstance && Montage && AnimInstance->Montage_IsPlaying(Montage))
	{
		const float CancelTime = static_cast<float>(Link->CancelFrame) / static_cast<float>(Row->FPS);
		return AnimInstance->Montage_GetPosition(Montage) >= CancelTime;
	}
	return false;
}

FGameplayAbilitySpec* UGA_CombatMove::FindComboSpec(UAbilitySystemComponent* ASC, ECombatComboInput Input, const FCombatComboLink* Link) const
{
	if (const TSubclassOf<UGameplayAbility>* Override = ComboAbilityOverrides.Find(Input))
	{
		if (*Override)
		{
			return ASC->FindAbilitySpecFromClass(*Override);
		}
	}
	if (!Link)
	{
		return nullptr;
	}
	for (FGameplayAbilitySpec& Spec : ASC->GetActivatableAbilities())
	{
		const UGA_CombatMove* Candidate = Cast<UGA_CombatMove>(Spec.Ability);
		if (Candidate && Candidate->MoveRow == Link->TargetMove && (!MoveTable || !Candidate->MoveTable || Candidate->MoveTable == MoveTable))
		{
			return &Spec;
		}
	}
	return nullptr;
}

bool UGA_CombatMove::TryConsumeBufferedInput(bool bMoveEnded)
{
	if (!BufferedInput.bPending || bTransitioning || !IsActive())
	{
		return false;
	}
	const UWorld* World = GetWorld();
	const double Now = World ? World->GetTimeSeconds() : 0.0;
	if (Now - BufferedInput.Timestamp > InputBufferSeconds)
	{
		ClearBufferedInput(); // expired
		return false;
	}
	const ECombatComboInput Input = BufferedInput.Input;
	const FCombatMoveRow* Row = FindMoveRow();
	const FCombatComboLink* Link = Row ? Row->FindLink(Input) : nullptr;
	if (!Link && !ComboAbilityOverrides.Contains(Input))
	{
		ClearBufferedInput(); // no combo for this input
		return false;
	}
	if (!bMoveEnded && !IsTransitionOpen(Input, Link, Row))
	{
		return false; // keep buffering
	}
	UAbilitySystemComponent* ASC = GetAbilitySystemComponentFromActorInfo();
	FGameplayAbilitySpec* NextSpec = ASC ? FindComboSpec(ASC, Input, Link) : nullptr;
	if (!NextSpec)
	{
		UE_LOG(LogCombatForge, Warning, TEXT("%s: no granted ability for combo %s -> %s."), *GetName(), *UEnum::GetValueAsString(Input), Link ? *Link->TargetMove.ToString() : TEXT("?"));
		ClearBufferedInput();
		return false;
	}
	const FGameplayAbilitySpecHandle NextHandle = NextSpec->Handle;
	ClearBufferedInput();
	bTransitioning = true;
	OnComboTransition(Input, Link ? Link->TargetMove : NAME_None);
	EndAbility(CurrentSpecHandle, CurrentActorInfo, CurrentActivationInfo, true, false);
	return ASC->TryActivateAbility(NextHandle);
}
`;
}

export function exportUE5GASFiles(): ExportFile[] {
  return [
    {
      filename: 'CombatNotifyStates.h',
      language: 'cpp',
      mime: 'text/x-c++hdr',
      content: generateCombatNotifyStatesHeader(),
      description: '애님 노티파이: CombatWindow(루즈 태그) / CombatHitbox(소켓 스윕 트레이스, 다단히트 방지) / CombatCue.',
    },
    {
      filename: 'CombatNotifyStates.cpp',
      language: 'cpp',
      mime: 'text/x-c++src',
      content: generateCombatNotifyStatesSource(),
      description: 'CombatNotifyStates 구현 (SweepMultiByChannel, SendGameplayEventToActor, 디버그 드로우).',
    },
    {
      filename: 'GA_CombatMove.h',
      language: 'cpp',
      mime: 'text/x-c++hdr',
      content: generateGACombatMoveHeader(),
      description: 'UGA_CombatMove (UGameplayAbility): 몽타주 재생, 스태미나 GE, 입력 버퍼, 콤보 전환.',
    },
    {
      filename: 'GA_CombatMove.cpp',
      language: 'cpp',
      mime: 'text/x-c++src',
      content: generateGACombatMoveSource(),
      description: 'UGA_CombatMove 구현 (PlayMontageAndWait, 캔슬 태그 이벤트, NextCombos 기반 다음 어빌리티).',
    },
  ];
}
