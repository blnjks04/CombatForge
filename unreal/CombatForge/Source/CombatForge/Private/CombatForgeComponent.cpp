#include "CombatForgeComponent.h"

#include "AbilitySystemBlueprintLibrary.h"
#include "AbilitySystemComponent.h"
#include "AbilitySystemInterface.h"
#include "Animation/AnimInstance.h"
#include "Animation/AnimMontage.h"
#include "CombatForgeAttributes.h"
#include "CombatForgeGeometry.h"
#include "CombatForgeSettings.h"
#include "CombatForgeSubsystem.h"
#include "CombatForgeTags.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "GameFramework/Actor.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialInterface.h"
#include "Misc/PackageName.h"
#include "UObject/ConstructorHelpers.h"

DEFINE_LOG_CATEGORY_STATIC(LogCombatForgeFighter, Log, All);

UCombatForgeComponent::UCombatForgeComponent()
{
	PrimaryComponentTick.bCanEverTick = false;
	// Additive engine material with a "Color" parameter: a hit flash that needs no project art (and is cooked with the game).
	static ConstructorHelpers::FObjectFinder<UMaterialInterface> FlashMaterial(TEXT("/Engine/EngineMaterials/EmissiveMeshMaterial.EmissiveMeshMaterial"));
	if (FlashMaterial.Succeeded()) HitFlashOverlay = FlashMaterial.Object;
	HitEffectClass = UCFGameplayEffect_Hit::StaticClass();
	GuardStaminaEffectClass = UCFGameplayEffect_Stamina::StaticClass();
}

void UCombatForgeComponent::BeginPlay()
{
	Super::BeginPlay();
	if (UCombatForgeSubsystem* S = GetSubsystem()) FighterIndex = S->RegisterFighter(this);
	else UE_LOG(LogCombatForgeFighter, Warning, TEXT("%s: no CombatForge subsystem in this world"), *GetFighterId());
}

void UCombatForgeComponent::EndPlay(const EEndPlayReason::Type Reason)
{
	if (UCombatForgeSubsystem* S = GetSubsystem()) S->UnregisterFighter(this);
	FighterIndex = INDEX_NONE;
	Super::EndPlay(Reason);
}

UCombatForgeSubsystem* UCombatForgeComponent::GetSubsystem() const
{
	UWorld* World = GetWorld();
	return World ? World->GetSubsystem<UCombatForgeSubsystem>() : nullptr;
}

FString UCombatForgeComponent::GetFighterId() const
{
	if (!FighterId.IsEmpty()) return FighterId;
	return GetOwner() ? GetOwner()->GetName() : GetName();
}

UAbilitySystemComponent* UCombatForgeComponent::GetAbilitySystem() const
{
	return UAbilitySystemBlueprintLibrary::GetAbilitySystemComponent(GetOwner());
}

USkeletalMeshComponent* UCombatForgeComponent::GetMesh() const
{
	if (const ACharacter* Character = Cast<ACharacter>(GetOwner())) return Character->GetMesh();
	return GetOwner() ? GetOwner()->FindComponentByClass<USkeletalMeshComponent>() : nullptr;
}

const FCFMove* UCombatForgeComponent::FindMove(const FString& MoveId) const
{
	const UCombatForgeSubsystem* S = GetSubsystem();
	return S && S->HasData() ? S->GetData()->FindMove(MoveId) : nullptr;
}

// ------------------------------------------------------------------------------------------------ commands

bool UCombatForgeComponent::StartMove(const FString& MoveId)
{
	UCombatForgeSubsystem* S = GetSubsystem();
	if (!S || !S->HasData() || FighterIndex == INDEX_NONE) return false;
	FString Error;
	if (!S->GetSim()->StartMove(FighterIndex, MoveId, Error))
	{
		UE_LOG(LogCombatForgeFighter, Verbose, TEXT("%s: StartMove(%s) refused: %s"), *GetFighterId(), *MoveId, *Error);
		return false;
	}
	return true;
}

bool UCombatForgeComponent::PressInput(FName Input, const FString& Direction)
{
	UCombatForgeSubsystem* S = GetSubsystem();
	if (!S || !S->HasData() || FighterIndex == INDEX_NONE) return false;
	FCFCombatSim* Sim = S->GetSim();
	const FString Key = Input.ToString().ToLower();
	const FString Dir = Direction.IsEmpty() ? FString(TEXT("any")) : Direction.ToLower();

	if (bExecutingNow && LastView.Move)
	{
		// Exact direction first, then direction-free links ("any" / unset), in authored order.
		const FCFLink* Pick = nullptr;
		for (int32 Pass = 0; Pass < 2 && !Pick; ++Pass)
		{
			for (const FCFLink& L : LastView.Move->Links)
			{
				if (L.Input != Key) continue;
				const bool bAnyDir = L.Direction.IsEmpty() || L.Direction == TEXT("any");
				if ((Pass == 0 && !bAnyDir && L.Direction == Dir) || (Pass == 1 && bAnyDir))
				{
					Pick = &L;
					break;
				}
			}
		}
		if (!Pick) return false;
		const int64 Expires = Sim->GetNextTick() + FMath::Max(0, LastView.Move->InputBufferFrames);
		Sim->RequestLink(FighterIndex, Pick->Id, (int32)FMath::Min<int64>(Expires, MAX_int32));
		return true;
	}

	if (IsReacting()) return false;
	FString MoveId;
	if (const FString* Mapped = RootMoveByInput.Find(Input)) MoveId = *Mapped;
	if (MoveId.IsEmpty() && Key == TEXT("light"))
	{
		const FCFCompiledData& Data = *S->GetData();
		for (const FCFWeapon& W : Data.Weapons)
		{
			if ((WeaponId.IsEmpty() || W.Id == WeaponId) && W.RootMoveIds.Num() > 0)
			{
				MoveId = W.RootMoveIds[0];
				break;
			}
		}
	}
	return !MoveId.IsEmpty() && StartMove(MoveId);
}

bool UCombatForgeComponent::RequestLink(const FString& LinkId)
{
	UCombatForgeSubsystem* S = GetSubsystem();
	if (!S || !S->HasData() || FighterIndex == INDEX_NONE) return false;
	S->GetSim()->RequestLink(FighterIndex, LinkId);
	return true;
}

void UCombatForgeComponent::InterruptMove()
{
	if (UCombatForgeSubsystem* S = GetSubsystem())
	{
		if (S->HasData() && FighterIndex != INDEX_NONE) S->GetSim()->InterruptMove(FighterIndex);
	}
}

void UCombatForgeComponent::SetGuarding(bool bGuarding)
{
	if (UCombatForgeSubsystem* S = GetSubsystem())
	{
		if (S->HasData() && FighterIndex != INDEX_NONE) S->GetSim()->SetGuarding(FighterIndex, bGuarding);
	}
	if (UAbilitySystemComponent* ASC = GetAbilitySystem())
	{
		ASC->SetLooseGameplayTagCount(CombatForgeTags::State_Guarding, bGuarding ? 1 : 0);
	}
}

void UCombatForgeComponent::SetChargeHeld(bool bHeld)
{
	if (UCombatForgeSubsystem* S = GetSubsystem())
	{
		if (S->HasData() && FighterIndex != INDEX_NONE) S->GetSim()->SetChargeHeld(FighterIndex, bHeld);
	}
}

// ------------------------------------------------------------------------------------------------ geometry

int32 UCombatForgeComponent::ResolveGetupTicks(const FCFCompiledData& Data) const
{
	if (GetupTicksOverride >= 0) return GetupTicksOverride;
	return Kind == ECFFighterKind::Dummy ? 0 : Data.DuelKnockdownGetupFrames;
}

FTransform UCombatForgeComponent::GetCombatRootTransform() const
{
	const AActor* Owner = GetOwner();
	if (!Owner) return FTransform::Identity;
	FVector Feet = Owner->GetActorLocation();
	if (const ACharacter* Character = Cast<ACharacter>(Owner))
	{
		Feet.Z -= Character->GetCapsuleComponent()->GetScaledCapsuleHalfHeight();
	}
	return FTransform(FRotator(0.0, Owner->GetActorRotation().Yaw, 0.0), Feet);
}

FTransform UCombatForgeComponent::GetVolumeTransform(const FCFVolume& Volume, const FTransform& Root) const
{
	if (Volume.Socket.IsNone()) return Root;
	const USkeletalMeshComponent* Mesh = GetMesh();
	if (!Mesh || !Mesh->DoesSocketExist(Volume.Socket)) return Root;
	FTransform T = Mesh->GetSocketTransform(Volume.Socket);
	T.SetScale3D(FVector::OneVector);
	return T;
}

TArray<FCFVolume> UCombatForgeComponent::GetHurtboxes(const FCFCompiledData& Data) const
{
	TArray<FCFVolume> Out;
	if (Kind == ECFFighterKind::Player) Out = Data.PlayerHurtboxes;
	else if (Kind == ECFFighterKind::Enemy)
	{
		if (const FCFEnemy* E = Data.FindEnemy(EnemyId)) Out = E->Hurtboxes;
	}
	if (Out.Num() == 0) Out.Add(CombatForge::DefaultBodyHurtbox());
	return Out;
}

bool UCombatForgeComponent::CanBeHitBy(const UCombatForgeComponent* Attacker) const
{
	return Attacker && Attacker != this && Attacker->Team != Team;
}

// ------------------------------------------------------------------------------------------------ clock output

void UCombatForgeComponent::ApplyClockView(const FCFFighterView& View, int64 Tick)
{
	LastView = View;
	LastTick = Tick;
	bExecutingNow = View.bExecuting && !View.bMoveEnded && View.Move != nullptr;
	if (bDriveMontage) UpdateMontage(View);
	if (bApplyRootMotion) UpdateRootMotion(View);
	UpdateTags(View);
}

UAnimMontage* UCombatForgeComponent::ResolveMontage(const FCFMove& Move)
{
	if (const TObjectPtr<UAnimMontage>* Override = MontageOverrides.Find(Move.Id))
	{
		if (*Override) return *Override;
	}
	if (const TObjectPtr<UAnimMontage>* Cached = MontageCache.Find(Move.Id)) return *Cached;
	UAnimMontage* Loaded = nullptr;
	if (!Move.Montage.IsEmpty())
	{
		// the data holds package paths ("/Game/Combat/Montages/AM_X"): the asset is the object of the same name
		FString Path = Move.Montage;
		if (!Path.Contains(TEXT("."))) Path += TEXT(".") + FPackageName::GetShortName(Path);
		Loaded = Cast<UAnimMontage>(FSoftObjectPath(Path).TryLoad());
		if (!Loaded) UE_LOG(LogCombatForgeFighter, Warning, TEXT("%s: montage '%s' of move %s not found"), *GetFighterId(), *Move.Montage, *Move.Id);
	}
	MontageCache.Add(Move.Id, Loaded);
	return Loaded;
}

void UCombatForgeComponent::UpdateMontage(const FCFFighterView& View)
{
	USkeletalMeshComponent* Mesh = GetMesh();
	UAnimInstance* Anim = Mesh ? Mesh->GetAnimInstance() : nullptr;
	if (!Anim) return;

	if (!bExecutingNow)
	{
		if (PlayingMontage)
		{
			Anim->Montage_Stop(PlayingMontage->GetDefaultBlendOutTime(), PlayingMontage);
			PlayingMontage = nullptr;
			MontageExec = INDEX_NONE;
		}
		return;
	}
	UAnimMontage* Montage = ResolveMontage(*View.Move);
	if (!Montage) return;
	if (Montage != PlayingMontage || View.Exec != MontageExec || !Anim->Montage_IsActive(Montage))
	{
		// A link hand-over blends over the link's blendFrames (v3; 0 / absent = the montage's own blend, as before).
		const int32 BlendFrames = bApplyLinkBlend && View.FromLink && PlayingMontage ? View.FromLink->BlendFrames : 0;
		if (BlendFrames > 0)
		{
			const float BlendSeconds = BlendFrames / 60.f;
			if (PlayingMontage != Montage) Anim->Montage_Stop(BlendSeconds, PlayingMontage);
			Anim->Montage_PlayWithBlendIn(Montage, FAlphaBlendArgs(BlendSeconds), 1.f, EMontagePlayReturnType::MontageLength, 0.f, false);
		}
		else
		{
			if (PlayingMontage && PlayingMontage != Montage) Anim->Montage_Stop(PlayingMontage->GetDefaultBlendOutTime(), PlayingMontage);
			Anim->Montage_Play(Montage, 1.f, EMontagePlayReturnType::MontageLength, 0.f, true);
		}
		Anim->Montage_Pause(Montage);
		PlayingMontage = Montage;
		MontageExec = View.Exec;
	}
	// The clock owns time: the montage is paused and placed on the clock's frame (hitstop and slow-mo included).
	const float Pos = (float)FMath::Clamp(View.Move->MontageTimeAt(View.Frame), 0.0, (double)Montage->GetPlayLength());
	Anim->Montage_SetPosition(Montage, Pos);
}

namespace
{
	FVector2D RotateYaw2D(const FVector2D& V, double YawDeg)
	{
		const double R = FMath::DegreesToRadians(YawDeg);
		const double C = FMath::Cos(R);
		const double S = FMath::Sin(R);
		return FVector2D(V.X * C - V.Y * S, V.X * S + V.Y * C);
	}
}

const UCombatForgeComponent::FRootTrack& UCombatForgeComponent::ResolveRootTrack(const FCFFighterView& View) const
{
	if (!View.Move || (View.Exec == RootTrack.Exec && View.Move == RootTrack.Move)) return RootTrack;
	// A new execution. Its frame-0 root: where the actor stands for a fresh start; for a hand-over, the previous execution's
	// root on its last shown frame c - 1 (chain carry, G6), which the actor may not have reached yet.
	const FTransform Now = GetCombatRootTransform();
	FVector Feet = Now.GetLocation();
	double Yaw = Now.Rotator().Yaw;
	bool bPending = false;
	if (View.FromFrame != INDEX_NONE && RootTrack.Move)
	{
		const FVector S = RootSampleAt(View.FromFrame - 1);
		const FVector2D D = RotateYaw2D(FVector2D(S.X - RootTrack.Applied.X, S.Y - RootTrack.Applied.Y), RootTrack.AnchorYaw);
		Feet = FVector(RootTrack.Base.X + D.X, RootTrack.Base.Y + D.Y, RootTrack.Base.Z);
		Yaw = RootTrack.BaseYaw + (S.Z - RootTrack.Applied.Z);
		bPending = true;
	}
	// The target: the nearest opponent's root on this tick (G10), fixed for the execution.
	bool bHasTarget = false;
	FVector2D Target = FVector2D::ZeroVector;
	if (const UCombatForgeSubsystem* Sub = GetSubsystem())
	{
		double Best = TNumericLimits<double>::Max();
		for (int32 I = 0; I < Sub->NumFighters(); ++I)
		{
			const UCombatForgeComponent* Other = Sub->GetFighter(I);
			if (!Other || !Other->GetOwner() || !Other->CanBeHitBy(this)) continue;
			const FVector P = Other->GetClockVictimRootTransform().GetLocation();
			const double D = FVector::DistSquared2D(P, Feet);
			if (D < Best)
			{
				Best = D;
				Target = FVector2D(P.X, P.Y);
				bHasTarget = true;
			}
		}
	}
	const bool bTargeted = bApplyTargeting && View.Move->Targeting.IsSet() && bHasTarget;
	// G11: a linked move without targeting turns to face the target; a fresh start never turns
	if (bLockOnAtLink && View.FromFrame != INDEX_NONE && !bTargeted && bHasTarget)
	{
		Yaw = CombatForge::BearingDeg(FVector2D(Feet.X, Feet.Y), Target);
		bPending = true;
	}
	FRootTrack N;
	N.Exec = View.Exec;
	N.Move = View.Move;
	N.AnchorYaw = Yaw;
	const FVector2D Local = RotateYaw2D(Target - FVector2D(Feet.X, Feet.Y), -Yaw);
	N.Motion = FCFTargetedRootMotion(*View.Move, bTargeted ? &Local : nullptr);
	N.Base = Feet;
	N.BaseYaw = Yaw;
	N.Applied = bTargeted ? N.Motion.Sample() : View.Move->RootMotionAt(0.0);
	N.bPendingAnchor = bPending;
	N.bActive = bPending || bTargeted || View.Move->RootMotionByFrame.Num() > 0;
	RootTrack = MoveTemp(N);
	return RootTrack;
}

FVector UCombatForgeComponent::RootSampleAt(double Frame) const
{
	if (!RootTrack.Move) return FVector::ZeroVector;
	if (!RootTrack.Motion.IsTargeted()) return RootTrack.Move->RootMotionAt(Frame);
	FCFTargetedRootMotion Ahead = RootTrack.Motion;
	Ahead.AdvanceTo(Frame);
	return Ahead.Sample();
}

FTransform UCombatForgeComponent::GetClockRootTransform(int32 Frame) const
{
	const UCombatForgeSubsystem* Sub = GetSubsystem();
	if (!Sub || !Sub->GetSim() || FighterIndex == INDEX_NONE) return GetCombatRootTransform();
	const FCFFighterView View = Sub->GetSim()->View(FighterIndex);
	if (!View.Move) return GetCombatRootTransform();
	const FRootTrack& R = ResolveRootTrack(View);
	const FVector S = RootSampleAt(Frame);
	const FVector2D D = RotateYaw2D(FVector2D(S.X - R.Applied.X, S.Y - R.Applied.Y), R.AnchorYaw);
	return FTransform(FRotator(0.0, R.BaseYaw + (S.Z - R.Applied.Z), 0.0), FVector(R.Base.X + D.X, R.Base.Y + D.Y, R.Base.Z));
}

FTransform UCombatForgeComponent::GetClockVictimRootTransform() const
{
	FTransform T = GetCombatRootTransform();
	const UCombatForgeSubsystem* Sub = GetSubsystem();
	if (bApplyKnockback && Sub && Sub->GetSim() && FighterIndex != INDEX_NONE)
	{
		T.AddToTranslation(Sub->GetSim()->VictimOffsetCm(FighterIndex) - AppliedOffset);
	}
	return T;
}

void UCombatForgeComponent::UpdateRootMotion(const FCFFighterView& View)
{
	AActor* Owner = GetOwner();
	if (!Owner || !bExecutingNow || !View.Move) return; // the track stays: a hand-over carries from it
	ResolveRootTrack(View);
	FRootTrack& R = RootTrack;
	if (!R.bActive) return;
	auto Reread = [this, &R]()
	{
		const FTransform Now = GetCombatRootTransform();
		R.Base = Now.GetLocation();
		R.BaseYaw = Now.Rotator().Yaw;
	};
	if (R.bPendingAnchor)
	{
		// hand-over: put the actor on the carried root / lock-on facing first
		R.bPendingAnchor = false;
		const FTransform Now = GetCombatRootTransform();
		const FVector Move(R.Base.X - Now.GetLocation().X, R.Base.Y - Now.GetLocation().Y, 0.0);
		if (!Move.IsNearlyZero()) Owner->AddActorWorldOffset(Move, true);
		const double Turn = FRotator::NormalizeAxis(R.BaseYaw - Now.Rotator().Yaw);
		if (!FMath::IsNearlyZero(Turn)) Owner->AddActorWorldRotation(FRotator(0.0, Turn, 0.0));
		Reread();
	}
	// the samples are in the move-start facing (tracking already turned them), so the delta rotates by that facing only
	if (R.Motion.IsTargeted()) R.Motion.AdvanceTo(View.Frame);
	const FVector S = R.Motion.IsTargeted() ? R.Motion.Sample() : View.Move->RootMotionAt(View.Frame);
	const FVector2D D = RotateYaw2D(FVector2D(S.X - R.Applied.X, S.Y - R.Applied.Y), R.AnchorYaw);
	const double DeltaYaw = S.Z - R.Applied.Z;
	R.Applied = S;
	if (!FVector2D(D).IsNearlyZero()) Owner->AddActorWorldOffset(FVector(D.X, D.Y, 0.0), true);
	if (!FMath::IsNearlyZero(DeltaYaw)) Owner->AddActorWorldRotation(FRotator(0.0, DeltaYaw, 0.0));
	Reread();
}

void UCombatForgeComponent::UpdateTags(const FCFFighterView& View)
{
	UAbilitySystemComponent* ASC = GetAbilitySystem();
	if (!ASC) return;
	FGameplayTagContainer Want;
	if (bExecutingNow)
	{
		Want.AddTag(CombatForgeTags::State_Attacking);
		if (View.bAttackerHitstop) Want.AddTag(CombatForgeTags::State_Hitstop);
		if (View.HitState == ECFHitState::Hit) Want.AddTag(CombatForgeTags::HitState_Hit);
		if (View.HitState == ECFHitState::Blocked) Want.AddTag(CombatForgeTags::HitState_Blocked);
		const int32 Frame = FMath::FloorToInt32(View.Frame + FCFCombatSim::Eps);
		for (const FCFWindow& W : View.Move->Windows)
		{
			if (Frame < W.StartFrame || Frame > W.EndFrame) continue;
			if (!CombatForge::ConditionAllows(W.Condition, View.HitState)) continue;
			const FGameplayTag Tag = CombatForgeTags::WindowTag(W.Type);
			if (Tag.IsValid()) Want.AddTag(Tag);
		}
	}
	if (View.VictimPhase == TEXT("hitstop")) Want.AddTag(CombatForgeTags::State_VictimHitstop);
	else if (View.VictimPhase == TEXT("hitstun")) Want.AddTag(CombatForgeTags::State_Hitstun);
	else if (View.VictimPhase == TEXT("blockstun")) Want.AddTag(CombatForgeTags::State_Blockstun);
	else if (View.VictimPhase == TEXT("launch")) Want.AddTag(CombatForgeTags::State_Launch);
	else if (View.VictimPhase == TEXT("knockdown")) Want.AddTag(CombatForgeTags::State_Knockdown);

	for (const FGameplayTag& T : AppliedTags)
	{
		if (!Want.HasTagExact(T)) ASC->SetLooseGameplayTagCount(T, 0);
	}
	for (const FGameplayTag& T : Want)
	{
		if (!AppliedTags.HasTagExact(T)) ASC->SetLooseGameplayTagCount(T, 1);
	}
	AppliedTags = MoveTemp(Want);
}

void UCombatForgeComponent::HandleClockEvent(const FCFTraceEvent& E)
{
	UCombatForgeSubsystem* S = GetSubsystem();
	switch (E.Type)
	{
	case FCFTraceEvent::EType::MoveStart:
		LastVictim.Reset();
		OnMoveStarted.Broadcast(E.MoveId, E.Exec, E.bHasFrom ? E.FromLinkId : FString());
		break;
	case FCFTraceEvent::EType::MoveEnd:
		OnMoveEnded.Broadcast(E.MoveId, E.Exec, E.Reason);
		break;
	case FCFTraceEvent::EType::Contact:
	{
		UCombatForgeComponent* Victim = S ? S->GetFighter(E.VictimIndex) : nullptr;
		AActor* VictimActor = Victim ? Victim->GetOwner() : nullptr;
		LastVictim = VictimActor;
		if (bApplyHitEffects && Victim) ApplyHitEffects(E, Victim);
		if (UAbilitySystemComponent* ASC = GetAbilitySystem())
		{
			FGameplayEventData Payload;
			Payload.EventTag = CombatForgeTags::Event_Hit;
			Payload.Instigator = GetOwner();
			Payload.Target = VictimActor;
			const FCFMove* Move = FindMove(E.MoveId);
			const FCFHitbox* Hitbox = Move ? Move->FindHitbox(E.HitboxId) : nullptr;
			Payload.EventMagnitude = Hitbox ? Hitbox->Damage : 0.f;
			ASC->HandleGameplayEvent(Payload.EventTag, &Payload);
		}
		OnContact.Broadcast(VictimActor, E.MoveId, E.HitboxId, E.bBlocked, E.Reaction);
		break;
	}
	case FCFTraceEvent::EType::Cue:
	{
		if (!E.Cue) break;
		FCFCueInfo Info;
		Info.CueId = E.CueId;
		Info.Type = E.CueType;
		Info.Trigger = E.Trigger;
		Info.GameplayCueTag = FGameplayTag::RequestGameplayTag(E.Cue->GameplayCueTag, false);
		Info.MoveId = E.MoveId;
		Info.Intensity = E.Cue->Intensity;
		Info.DurationSeconds = E.Cue->DurationTicks > 0 ? E.Cue->DurationTicks / 60.f : 0.f;
		Info.Pitch = E.Cue->Pitch;
		Info.TimeScale = (float)E.Cue->EffectiveTimeScale;
		Info.FovDeg = E.Cue->FovDeg;
		Info.Color = E.Cue->Color;
		Info.FeelScale = E.Cue->FeelScale;
		Info.Victim = (E.Trigger == TEXT("on_hit") || E.Trigger == TEXT("on_block")) ? LastVictim.Get() : nullptr;
		Info.Tick = E.Tick;
		if (bExecuteGameplayCues && Info.GameplayCueTag.IsValid())
		{
			if (UAbilitySystemComponent* ASC = GetAbilitySystem())
			{
				FGameplayCueParameters Params;
				Params.RawMagnitude = Info.Intensity;
				Params.NormalizedMagnitude = FMath::Clamp(Info.Intensity, 0.f, 1.f);
				Params.Instigator = GetOwner();
				Params.EffectCauser = GetOwner();
				Params.SourceObject = this;
				if (AActor* V = Info.Victim) Params.Location = V->GetActorLocation();
				else if (GetOwner()) Params.Location = GetOwner()->GetActorLocation();
				ASC->ExecuteGameplayCue(Info.GameplayCueTag, Params);
			}
		}
		OnCue.Broadcast(Info);
		break;
	}
	default:
		break;
	}
}

void UCombatForgeComponent::HandleVictimEvent(const FCFTraceEvent& E, UCombatForgeComponent* Attacker)
{
	if (E.Type == FCFTraceEvent::EType::Contact)
	{
		Reaction.Attacker = Attacker ? Attacker->GetOwner() : nullptr;
		OnHitReceived.Broadcast(Attacker ? Attacker->GetOwner() : nullptr, E.MoveId, E.HitboxId, E.bBlocked, E.Reaction);
	}
	else if (E.Type == FCFTraceEvent::EType::VictimActionable)
	{
		OnActionable.Broadcast();
	}
}

void UCombatForgeComponent::ApplyHitEffects(const FCFTraceEvent& E, UCombatForgeComponent* Victim)
{
	UAbilitySystemComponent* Source = GetAbilitySystem();
	UAbilitySystemComponent* Target = Victim->GetAbilitySystem();
	const UCombatForgeSubsystem* S = GetSubsystem();
	if (!Target || !S || !S->HasData()) return;
	const FCFMove* Move = FindMove(E.MoveId);
	const FCFHitbox* Hitbox = Move ? Move->FindHitbox(E.HitboxId) : nullptr;
	if (!Hitbox) return;
	const FCFCompiledData& Data = *S->GetData();

	// The studio's hit (computeHitDamage / computeHitPoise, Duel landPlayerHit): baseDamage x hitbox damageMultiplier here,
	// x attack power x 100 / (100 + defense) in UCFDamageExecution; poise = poiseDamage x poiseMultiplier (no attack, no defense).
	float Damage = Move->BaseDamage * Hitbox->DamageMultiplier;
	float Poise = Hitbox->Poise;
	// Charge (v3): damage / poise x (1 + (scaleMax - 1) x level), level = held / maxHoldFrames at the contact (Duel).
	if (bApplyChargeScale && Move->Charge.IsSet())
	{
		const float Level = (float)FMath::Clamp(E.ChargeLevel, 0.0, 1.0);
		Damage *= 1.f + (Move->Charge->DamageScaleMax - 1.f) * Level;
		Poise *= 1.f + (Move->Charge->PoiseScaleMax - 1.f) * Level;
	}
	// Weak point: the hurtbox's damageMultiplier scales the damage only (Duel).
	if (bApplyWeakPoints && E.HurtMultiplier >= 0.f) Damage *= E.HurtMultiplier;
	float GuardStamina = 0.f;
	const bool bDuelGuard = GetDefault<UCombatForgeSettings>()->bDuelGuard;
	if (E.bBlocked || E.bGuardBreak)
	{
		const float BaseGuardStamina = Move->Reaction.IsSet() ? Move->Reaction->GuardStaminaDamage : Hitbox->Poise;
		if (bDuelGuard && Victim->Kind != ECFFighterKind::Player)
		{
			// Duel landBlockedPlayerHit (an enemy's training guard): no health damage, poise = computeHitPoise (no charge).
			Damage = 0.f;
			Poise = Hitbox->Poise;
		}
		else
		{
			// A guarding player (Duel tryBlock): chip = damage x chipDamagePct, guard stamina x (1 - stability), no poise.
			// The guard breaking on this hit takes the same chip.
			const float Chip = Data.PlayerGuard.IsSet() ? FMath::Clamp(Data.PlayerGuard->ChipDamagePct, 0.f, 100.f) / 100.f : 0.f;
			Damage *= Chip;
			Poise = 0.f;
			GuardStamina = BaseGuardStamina;
			if (Data.PlayerGuard.IsSet() && Victim->Kind == ECFFighterKind::Player && bDuelGuard)
			{
				GuardStamina *= 1.f - FMath::Clamp(Data.PlayerGuard->StabilityPct, 0.f, 100.f) / 100.f;
			}
		}
	}
	// no poise damage while the victim's poise is broken (Duel applyPoiseDamage)
	if (Victim->bApplyPoiseBreak && Victim->bPoiseBroken) Poise = 0.f;

	UAbilitySystemComponent* Instigator = Source ? Source : Target;
	FGameplayEffectContextHandle Context = Instigator->MakeEffectContext();
	Context.AddInstigator(GetOwner(), GetOwner());
	FGameplayEffectSpecHandle Hit = HitEffectClass ? Instigator->MakeOutgoingSpec(HitEffectClass, 1.f, Context) : FGameplayEffectSpecHandle();
	if (Hit.IsValid())
	{
		Hit.Data->SetSetByCallerMagnitude(CombatForgeTags::Data_Damage, Damage);
		Hit.Data->SetSetByCallerMagnitude(CombatForgeTags::Data_Poise, Poise);
		// an attacker without an AbilitySystemComponent: the victim is the instigator, so pass the attack power explicitly
		if (!Source) Hit.Data->SetSetByCallerMagnitude(CombatForgeTags::Data_AttackPower, Kind == ECFFighterKind::Player ? Data.PlayerAttackPower : 100.f);
		Instigator->ApplyGameplayEffectSpecToTarget(*Hit.Data.Get(), Target);
	}
	if (GuardStamina > 0.f && GuardStaminaEffectClass)
	{
		FGameplayEffectSpecHandle Stamina = Instigator->MakeOutgoingSpec(GuardStaminaEffectClass, 1.f, Context);
		if (Stamina.IsValid())
		{
			Stamina.Data->SetSetByCallerMagnitude(CombatForgeTags::Data_StaminaCost, 0.f);
			Stamina.Data->SetSetByCallerMagnitude(CombatForgeTags::Data_GuardStamina, -GuardStamina);
			Instigator->ApplyGameplayEffectSpecToTarget(*Stamina.Data.Get(), Target);
		}
	}
}

void UCombatForgeComponent::PostClockTick()
{
	if (bWasExecuting && !bExecutingNow) OnChainEnded.Broadcast();
	bWasExecuting = bExecutingNow;
	UpdateResources();
}

void UCombatForgeComponent::UpdateResources()
{
	// Duel regen / applyPoiseDamage / continueCharge, on the clock's real ticks (src/features/duel/duelEngine.ts).
	UAbilitySystemComponent* ASC = GetAbilitySystem();
	UCombatForgeSubsystem* S = GetSubsystem();
	if (!ASC || !S || !S->HasData() || !ASC->HasAttributeSetForAttribute(UCFAttributeSet::GetPoiseAttribute())) return;
	const FCFCompiledData& Data = *S->GetData();
	const int64 Tick = LastTick;
	float Stamina = ASC->GetNumericAttribute(UCFAttributeSet::GetStaminaAttribute());
	float Poise = ASC->GetNumericAttribute(UCFAttributeSet::GetPoiseAttribute());
	const float MaxStamina = ASC->GetNumericAttribute(UCFAttributeSet::GetMaxStaminaAttribute());
	const float MaxPoise = ASC->GetNumericAttribute(UCFAttributeSet::GetMaxPoiseAttribute());

	// whatever lowered stamina / poise since the last tick (move cost, guard, a hit, the game) restarts the regen delay
	if (SeenStamina >= 0.f && Stamina < SeenStamina - 1e-4f) LastSpendTick = Tick;
	const bool bPoiseHit = SeenPoise >= 0.f && Poise < SeenPoise - 1e-4f;
	if (bPoiseHit) LastPoiseHitTick = Tick;

	// charge: drain staminaPerSec / 60 on every tick the hold advanced; release when empty
	const double Level = (FighterIndex != INDEX_NONE && S->GetSim()) ? S->GetSim()->ChargeLevel(FighterIndex) : 0.0;
	const FCFMove* Move = LastView.bExecuting ? LastView.Move : nullptr;
	if (bApplyChargeStamina && Move && Move->Charge.IsSet() && Level > SeenChargeLevel + 1e-9 && Move->Charge->StaminaPerSec > 0.f && MaxStamina > 0.f)
	{
		Stamina = FMath::Max(0.f, Stamina - Move->Charge->StaminaPerSec / 60.f);
		ASC->SetNumericAttributeBase(UCFAttributeSet::GetStaminaAttribute(), Stamina);
		LastSpendTick = Tick;
		if (Stamina <= 0.f) SetChargeHeld(false);
	}
	SeenChargeLevel = Level;

	if (bApplyPoiseBreak && MaxPoise > 0.f)
	{
		if (!bPoiseBroken && bPoiseHit && Poise <= 0.f)
		{
			bPoiseBroken = true;
			PoiseBrokenUntil = Tick + PoiseBreakTicks;
			ASC->AddLooseGameplayTag(CombatForgeTags::State_PoiseBroken);
			OnPoiseBroken.Broadcast();
		}
		else if (bPoiseBroken && Tick >= PoiseBrokenUntil)
		{
			bPoiseBroken = false;
			ASC->RemoveLooseGameplayTag(CombatForgeTags::State_PoiseBroken);
			Poise = MaxPoise;
			ASC->SetNumericAttributeBase(UCFAttributeSet::GetPoiseAttribute(), Poise);
			OnPoiseRecovered.Broadcast();
		}
	}

	if (bApplyRegeneration)
	{
		if (Kind == ECFFighterKind::Player && MaxStamina > 0.f && Stamina < MaxStamina
			&& Tick - LastSpendTick >= FMath::RoundToInt64(FMath::Max(0.f, Data.PlayerStaminaRegenDelaySec) * 60.0))
		{
			Stamina = FMath::Min(MaxStamina, Stamina + FMath::Max(0.f, Data.PlayerStaminaRegenPerSec) / 60.f);
			ASC->SetNumericAttributeBase(UCFAttributeSet::GetStaminaAttribute(), Stamina);
		}
		const FCFEnemy* Enemy = Kind == ECFFighterKind::Enemy ? Data.FindEnemy(EnemyId) : nullptr;
		if (Enemy && MaxPoise > 0.f && Poise < MaxPoise && !bPoiseBroken && Tick - LastPoiseHitTick >= PoiseRegenDelayTicks)
		{
			Poise = FMath::Min(MaxPoise, Poise + FMath::Max(0.f, Enemy->PoiseRegenPerSec) / 60.f);
			ASC->SetNumericAttributeBase(UCFAttributeSet::GetPoiseAttribute(), Poise);
		}
	}
	SeenStamina = Stamina;
	SeenPoise = Poise;
}

void UCombatForgeComponent::HandleDataReloaded()
{
	// Montage paths may have changed; a reload only happens while every fighter is idle. The new clock starts its
	// presentation from zero: keep what was applied (the actor stays where the knockback left it).
	MontageCache.Reset();
	RootTrack = FRootTrack();
	MontageExec = INDEX_NONE;
	AppliedOffset = FVector::ZeroVector;
	LastPresentation = FCFPresentationView();
	// resources restart from the attributes the reload sets (no spend / hit is seen in the jump)
	SeenStamina = -1.f;
	SeenPoise = -1.f;
	SeenChargeLevel = 0.0;
	if (bPoiseBroken)
	{
		bPoiseBroken = false;
		if (UAbilitySystemComponent* ASC = GetAbilitySystem()) ASC->RemoveLooseGameplayTag(CombatForgeTags::State_PoiseBroken);
	}
	OnDataReloaded.Broadcast();
}

// ------------------------------------------------------------------------------------------------ presentation

void UCombatForgeComponent::ApplyClockPresentation(const FCFPresentationView& P)
{
	const FCFPresentationView Prev = LastPresentation;
	LastPresentation = P;

	Reaction.Reaction = P.Reaction.IsEmpty() ? NAME_None : FName(*P.Reaction);
	Reaction.Phase = FName(*P.VictimPhase);
	Reaction.PhaseProgress = (float)P.PhaseProgress;
	Reaction.bBlocked = P.bBlocked;
	Reaction.bGuardBreak = P.bGuardBreak;
	Reaction.OffsetCm = P.VictimOffsetCm;
	Reaction.ShakeCm = P.VictimShakeCm;
	Reaction.HitFlash = (float)P.HitFlash;
	Reaction.HitFlashColor = P.HitFlashColor;
	Reaction.ContactTick = P.ContactTick;

	// reaction state: tag while reacting, event on every hit
	const FGameplayTag Want = P.VictimPhase != TEXT("idle") ? CombatForgeTags::ReactionTag(P.Reaction) : FGameplayTag();
	if (UAbilitySystemComponent* ASC = GetAbilitySystem())
	{
		if (AppliedReactionTag.IsValid() && AppliedReactionTag != Want) ASC->SetLooseGameplayTagCount(AppliedReactionTag, 0);
		if (Want.IsValid() && AppliedReactionTag != Want) ASC->SetLooseGameplayTagCount(Want, 1);
		if (P.ContactTick >= 0 && P.ContactTick != Prev.ContactTick)
		{
			FGameplayEventData Payload;
			Payload.EventTag = CombatForgeTags::Event_Reaction;
			Payload.Instigator = Reaction.Attacker;
			Payload.Target = GetOwner();
			if (const FGameplayTag Tag = CombatForgeTags::ReactionTag(P.Reaction); Tag.IsValid()) Payload.TargetTags.AddTag(Tag);
			ASC->HandleGameplayEvent(Payload.EventTag, &Payload);
		}
	}
	AppliedReactionTag = Want;
	if (P.ContactTick >= 0 && P.ContactTick != Prev.ContactTick) OnReactionStarted.Broadcast(Reaction);

	// knockback / launch: the actor follows the clock's offset (delta since the last tick)
	const FVector Delta = P.VictimOffsetCm - AppliedOffset;
	AppliedOffset = P.VictimOffsetCm;
	if (bApplyKnockback && !Delta.IsNearlyZero(1e-4)) ApplyKnockbackDelta(Delta, P.VictimOffsetCm.Z > 1e-3);

	if (bApplyHitShake) ApplyHitShake(P.VictimShakeCm + P.AttackerShakeCm);

	if (P.HitFlash != AppliedFlash || (P.HitFlash > 0.0 && !P.HitFlashColor.Equals(AppliedFlashColor)))
	{
		AppliedFlash = (float)P.HitFlash;
		AppliedFlashColor = P.HitFlashColor;
		if (bApplyHitFlash) ApplyHitFlash(AppliedFlash, AppliedFlashColor);
		OnHitFlash.Broadcast(AppliedFlash, AppliedFlashColor);
	}
}

void UCombatForgeComponent::ApplyKnockbackDelta(const FVector& DeltaCm, bool bInAir)
{
	AActor* Owner = GetOwner();
	if (!Owner) return;
	// A Character flies while launched, so gravity does not fight the clock's arc; it walks again on landing.
	if (ACharacter* Character = Cast<ACharacter>(Owner))
	{
		if (UCharacterMovementComponent* Move = Character->GetCharacterMovement())
		{
			if (bInAir && !bAirborne)
			{
				SavedMovementMode = (uint8)Move->MovementMode;
				Move->SetMovementMode(MOVE_Flying);
				Move->Velocity = FVector::ZeroVector;
			}
			else if (!bInAir && bAirborne)
			{
				Move->SetMovementMode(SavedMovementMode == (uint8)MOVE_Flying || SavedMovementMode == (uint8)MOVE_None ? MOVE_Walking : (EMovementMode)SavedMovementMode);
			}
		}
	}
	bAirborne = bInAir;
	Owner->AddActorWorldOffset(DeltaCm, true);
}

void UCombatForgeComponent::ApplyHitShake(const FVector& ShakeCm)
{
	USkeletalMeshComponent* Mesh = GetMesh();
	const AActor* Owner = GetOwner();
	if (!Mesh || !Owner) return;
	// the mesh's relative location lives in its parent's space (the actor root): un-rotate the world-axes shake
	const FVector Local = Owner->GetActorQuat().UnrotateVector(ShakeCm);
	const FVector Delta = Local - AppliedShakeLocal;
	AppliedShakeLocal = Local;
	if (!Delta.IsNearlyZero(1e-5)) Mesh->AddRelativeLocation(Delta);
}

void UCombatForgeComponent::ApplyHitFlash(float Value, const FLinearColor& Color)
{
	UMeshComponent* Mesh = GetMesh();
	if (!Mesh && GetOwner()) Mesh = GetOwner()->FindComponentByClass<UMeshComponent>();
	if (!Mesh) return;
	// materials of the game that expose the parameters
	if (!HitFlashParameter.IsNone()) Mesh->SetScalarParameterValueOnMaterials(HitFlashParameter, Value);
	if (!HitFlashColorParameter.IsNone()) Mesh->SetVectorParameterValueOnMaterials(HitFlashColorParameter, FVector(Color.R, Color.G, Color.B));
	// no-art default: an additive overlay in color x flash
	if (!HitFlashOverlay) return;
	if (Value > 0.f)
	{
		if (!FlashOverlayInstance) FlashOverlayInstance = UMaterialInstanceDynamic::Create(HitFlashOverlay, this);
		FlashOverlayInstance->SetVectorParameterValue(HitFlashOverlayColorParameter, Color * Value);
		if (Mesh->GetOverlayMaterial() != FlashOverlayInstance)
		{
			SavedOverlay = Mesh->GetOverlayMaterial();
			Mesh->SetOverlayMaterial(FlashOverlayInstance);
		}
	}
	else if (FlashOverlayInstance && Mesh->GetOverlayMaterial() == FlashOverlayInstance)
	{
		Mesh->SetOverlayMaterial(SavedOverlay);
		SavedOverlay = nullptr;
	}
}
