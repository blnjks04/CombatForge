#include "CombatForgeSubsystem.h"

#include "AbilitySystemComponent.h"
#include "CombatForgeAttributes.h"
#include "CombatForgeCamera.h"
#include "CombatForgeComponent.h"
#include "CombatForgeGeometry.h"
#include "CombatForgeSettings.h"
#include "Engine/World.h"
#include "Engine/Engine.h"
#include "Camera/PlayerCameraManager.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/WorldSettings.h"
#include "HAL/FileManager.h"
#include "HAL/IConsoleManager.h"
#include "Kismet/GameplayStatics.h"
#include "Misc/App.h"
#include "Misc/Paths.h"

DEFINE_LOG_CATEGORY_STATIC(LogCombatForge, Log, All);

namespace
{
	constexpr double TickSeconds = 1.0 / 60.0;

	UCombatForgeSubsystem* SubsystemFor(UWorld* World)
	{
		return World ? World->GetSubsystem<UCombatForgeSubsystem>() : nullptr;
	}

	FAutoConsoleCommandWithWorldAndArgs CmdReload(
		TEXT("CombatForge.Reload"), TEXT("Reload the CombatForge compiled data (settings file or asset)."),
		FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>&, UWorld* World)
		{
			if (UCombatForgeSubsystem* S = SubsystemFor(World)) S->ReloadData();
		}));

	FAutoConsoleCommandWithWorldAndArgs CmdTraceStart(
		TEXT("CombatForge.Trace.Start"), TEXT("Start recording a CombatForge trace. Arg: scenario name."),
		FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& Args, UWorld* World)
		{
			if (UCombatForgeSubsystem* S = SubsystemFor(World)) S->StartTrace(Args.Num() > 0 ? Args[0] : TEXT("session"));
		}));

	FAutoConsoleCommandWithWorldAndArgs CmdTraceStop(
		TEXT("CombatForge.Trace.Stop"), TEXT("Stop and save the CombatForge trace. Arg: optional output path."),
		FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& Args, UWorld* World)
		{
			if (UCombatForgeSubsystem* S = SubsystemFor(World)) S->StopTrace(Args.Num() > 0 ? Args[0] : FString());
		}));

	FAutoConsoleCommandWithWorldAndArgs CmdStep(
		TEXT("CombatForge.Step"), TEXT("CombatForge.Step [n]: manual stepping, run n ticks (default 1). CombatForge.Step auto: back to the clock."),
		FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& Args, UWorld* World)
		{
			UCombatForgeSubsystem* S = SubsystemFor(World);
			if (!S) return;
			if (Args.Num() > 0 && Args[0] == TEXT("auto"))
			{
				S->SetManualStepping(false);
				return;
			}
			S->SetManualStepping(true);
			const int32 N = Args.Num() > 0 ? FMath::Max(1, FCString::Atoi(*Args[0])) : 1;
			for (int32 I = 0; I < N; ++I) S->StepOnce();
		}));
}

void UCombatForgeSubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
	Super::Initialize(Collection);
	ReloadData();
}

void UCombatForgeSubsystem::Deinitialize()
{
	if (bTracing) StopTrace();
	Fighters.Reset();
	Sim.Reset();
	Super::Deinitialize();
}

void UCombatForgeSubsystem::OnWorldBeginPlay(UWorld& InWorld)
{
	Super::OnWorldBeginPlay(InWorld);
	if (GetDefault<UCombatForgeSettings>()->bRecordTraceOnBeginPlay && !bTracing) StartTrace(TEXT("session"));
}

TStatId UCombatForgeSubsystem::GetStatId() const
{
	RETURN_QUICK_DECLARE_CYCLE_STAT(UCombatForgeSubsystem, STATGROUP_Tickables);
}

bool UCombatForgeSubsystem::DoesSupportWorldType(const EWorldType::Type WorldType) const
{
	return WorldType == EWorldType::Game || WorldType == EWorldType::PIE;
}

UCombatForgeSubsystem* UCombatForgeSubsystem::Get(const UObject* WorldContext)
{
	UWorld* World = GEngine ? GEngine->GetWorldFromContextObject(WorldContext, EGetWorldErrorMode::ReturnNull) : nullptr;
	return SubsystemFor(World);
}

FString UCombatForgeSubsystem::GetExportId() const
{
	return Data.IsValid() ? Data->ExportId : FString();
}

// ------------------------------------------------------------------------------------------------ data

bool UCombatForgeSubsystem::ReloadData()
{
	const UCombatForgeSettings* Settings = GetDefault<UCombatForgeSettings>();
	FString Error;
	TSharedPtr<FCFCompiledData> NewData;

	const FString File = Settings->ResolvedDataFilePath();
	WatchedFile.Reset();
	if (!File.IsEmpty() && FPaths::FileExists(File))
	{
		NewData = FCFDataLoader::LoadFile(File, Error);
		WatchedFile = File;
		WatchedStamp = IFileManager::Get().GetTimeStamp(*File);
	}
	if (!NewData.IsValid() && !Settings->DataAsset.IsNull())
	{
		if (const UCombatForgeDataAsset* Asset = Settings->DataAsset.LoadSynchronous())
		{
			Error.Reset();
			NewData = Asset->Parse(Error);
		}
	}
	if (!NewData.IsValid())
	{
		if (!Error.IsEmpty())
		{
			UE_LOG(LogCombatForge, Error, TEXT("CombatForge data not loaded: %s"), *Error);
		}
		else if (!File.IsEmpty() || !Settings->DataAsset.IsNull())
		{
			UE_LOG(LogCombatForge, Warning, TEXT("CombatForge data not found (%s)"), *File);
		}
		return false;
	}
	ApplyData(NewData);
	return true;
}

void UCombatForgeSubsystem::SetData(TSharedPtr<FCFCompiledData> NewData)
{
	if (NewData.IsValid()) ApplyData(NewData);
}

void UCombatForgeSubsystem::ApplyData(TSharedPtr<FCFCompiledData> NewData)
{
	if (Sim.IsValid() && AnyFighterBusy())
	{
		// Never swap moves under a running execution: the swap happens on the first tick every fighter is idle.
		PendingData = NewData;
		return;
	}
	PendingData.Reset();
	Data = NewData;
	RebuildSim();
	UE_LOG(LogCombatForge, Log, TEXT("CombatForge data %s (%d moves) from %s"), *Data->ExportId, Data->Moves.Num(), *Data->Source);
	if (bTracing)
	{
		// A trace belongs to one exportId: a reload ends it and starts the next one.
		const FString Name = TraceName;
		StopTrace();
		StartTrace(Name);
	}
	for (UCombatForgeComponent* C : Fighters)
	{
		if (C) C->HandleDataReloaded();
	}
	OnDataReloaded.Broadcast(Data->ExportId);
}

void UCombatForgeSubsystem::RebuildSim()
{
	Sim = MakeShared<FCFCombatSim>(Data);
	Sim->SetContactQuery([this](const FCFCombatSim& S, int32 Fighter, int32 Frame, TArray<FCFContactHit>& Out) { ContactQuery(S, Fighter, Frame, Out); });
	// knockback goes along the attacker's facing at the contact frame (world yaw, where the clock places that frame)
	Sim->SetFacingQuery([this](const FCFCombatSim&, int32 Fighter, int32 Frame) -> double
	{
		const UCombatForgeComponent* C = GetFighter(Fighter);
		return C && C->GetOwner() ? C->GetClockRootTransform(Frame).Rotator().Yaw : 0.0;
	});
	Sim->SetGuardQuery([this](const FCFCombatSim& S, int32 Attacker, int32 Victim, const FCFMove& Move, const FString& HitboxId) { return GuardQuery(S, Attacker, Victim, Move, HitboxId); });
	for (int32 I = 0; I < Fighters.Num(); ++I)
	{
		UCombatForgeComponent* C = Fighters[I];
		const int32 Index = Sim->AddFighter(C ? C->GetFighterId() : FString::Printf(TEXT("removed_%d"), I));
		check(Index == I);
		if (C) Sim->SetGetupTicks(Index, C->ResolveGetupTicks(*Data));
	}
}

bool UCombatForgeSubsystem::AnyFighterBusy() const
{
	if (!Sim.IsValid()) return false;
	for (int32 I = 0; I < Sim->NumFighters(); ++I)
	{
		if (Sim->IsBusy(I)) return true;
	}
	return false;
}

void UCombatForgeSubsystem::PollHotReload()
{
	const UCombatForgeSettings* Settings = GetDefault<UCombatForgeSettings>();
	if (!Settings->bHotReload) return;
	if (RealTime < NextPoll) return;
	NextPoll = RealTime + FMath::Max(0.1f, Settings->HotReloadPollSeconds);

	const FString File = Settings->ResolvedDataFilePath();
	if (File.IsEmpty() || !FPaths::FileExists(File)) return;
	const FDateTime Stamp = IFileManager::Get().GetTimeStamp(*File);
	if (File == WatchedFile && Stamp == WatchedStamp) return;
	FString Error;
	TSharedPtr<FCFCompiledData> NewData = FCFDataLoader::LoadFile(File, Error);
	WatchedFile = File;
	WatchedStamp = Stamp;
	if (!NewData.IsValid())
	{
		// The studio may still be writing the file: keep the old data, try again on the next change.
		UE_LOG(LogCombatForge, Warning, TEXT("CombatForge hot reload skipped: %s"), *Error);
		return;
	}
	if (Data.IsValid() && NewData->ExportId == Data->ExportId) return;
	ApplyData(NewData);
}

// ------------------------------------------------------------------------------------------------ fighters

int32 UCombatForgeSubsystem::RegisterFighter(UCombatForgeComponent* Component)
{
	const int32 Existing = Fighters.IndexOfByKey(Component);
	if (Existing != INDEX_NONE) return Existing;
	const int32 Index = Fighters.Add(Component);
	if (Sim.IsValid())
	{
		const int32 SimIndex = Sim->AddFighter(Component->GetFighterId());
		check(SimIndex == Index);
		Sim->SetGetupTicks(SimIndex, Component->ResolveGetupTicks(*Data));
	}
	return Index;
}

void UCombatForgeSubsystem::UnregisterFighter(UCombatForgeComponent* Component)
{
	const int32 Index = Fighters.IndexOfByKey(Component);
	if (Index == INDEX_NONE) return;
	// Keep the slot (sim indices are stable); the sim fighter goes idle and is never addressed again.
	if (Sim.IsValid())
	{
		Sim->InterruptMove(Index);
		Sim->ClearLinkRequest(Index);
	}
	Fighters[Index] = nullptr;
}

UCombatForgeComponent* UCombatForgeSubsystem::GetFighter(int32 Index) const
{
	return Fighters.IsValidIndex(Index) ? Fighters[Index].Get() : nullptr;
}

void UCombatForgeSubsystem::ContactQuery(const FCFCombatSim& S, int32 Fighter, int32 Frame, TArray<FCFContactHit>& Out) const
{
	const UCombatForgeComponent* Attacker = GetFighter(Fighter);
	if (!Attacker || !Attacker->bGeometryContacts) return;
	const FCFFighterView V = S.View(Fighter);
	if (!V.Move) return;
	// the frame is tested where it is shown (G5) against each victim where it stands on this tick (G13)
	const FTransform Root = Attacker->GetClockRootTransform(Frame);
	for (int32 I = 0; I < Fighters.Num(); ++I)
	{
		const UCombatForgeComponent* Victim = Fighters[I];
		if (I == Fighter || !Victim || !Victim->CanBeHitBy(Attacker)) continue;
		const FTransform VictimRoot = Victim->GetClockVictimRootTransform();
		const FCFFighterView VV = S.View(I);
		const FVector2D Scale = VV.Move ? VV.Move->HurtboxScaleAt(FMath::FloorToInt32(VV.Frame + FCFCombatSim::Eps)) : FVector2D(1.0, 1.0);
		TArray<FCFVolume> Hurtboxes = Victim->GetHurtboxes(*Data);
		TArray<FCFPlacedVolume> Placed;
		for (const FCFVolume& Hurt : Hurtboxes) Placed.Add(CombatForge::PlaceVolume(Hurt, Victim->GetVolumeTransform(Hurt, VictimRoot), Scale.X, Scale.Y));
		for (const FCFHitbox& H : V.Move->Hitboxes)
		{
			if (Frame < H.StartFrame || Frame > H.EndFrame) continue;
			const FCFPlacedVolume Hit = CombatForge::PlaceVolume(H, Attacker->GetVolumeTransform(H, Root));
			// every overlapped hurtbox counts; the highest damageMultiplier wins (weak point, lib/hurtbox testHitboxAgainstHurtboxes, G8)
			const int32 Best = CombatForge::BestHurtbox(Hit, Hurtboxes, Placed);
			if (Best != INDEX_NONE) Out.Add({I, H.Id, false, Hurtboxes[Best].DamageMultiplier, Hurtboxes[Best].Id});
		}
	}
}

ECFGuardOutcome UCombatForgeSubsystem::GuardQuery(const FCFCombatSim& S, int32 AttackerIndex, int32 VictimIndex, const FCFMove& Move, const FString& HitboxId) const
{
	// Duel tryBlock (src/features/duel/duelEngine.ts) for Player fighters with player.guard; everyone else blocks every hit.
	const UCombatForgeComponent* Victim = GetFighter(VictimIndex);
	const UCombatForgeComponent* Attacker = GetFighter(AttackerIndex);
	if (!GetDefault<UCombatForgeSettings>()->bDuelGuard || !Victim || Victim->Kind != ECFFighterKind::Player || !Data->PlayerGuard.IsSet()) return ECFGuardOutcome::Blocked;
	const FCFGuard& G = Data->PlayerGuard.GetValue();
	// raised after startupFrames (or already in blockstun)
	if (S.View(VictimIndex).VictimPhase != TEXT("blockstun") && S.GuardHeldTicks(VictimIndex) < G.StartupFrames) return ECFGuardOutcome::None;
	// only from the front
	if (Attacker && Attacker->GetOwner() && Victim->GetOwner())
	{
		const FVector To = (Attacker->GetOwner()->GetActorLocation() - Victim->GetOwner()->GetActorLocation()).GetSafeNormal2D();
		const FVector Fwd = Victim->GetOwner()->GetActorForwardVector().GetSafeNormal2D();
		const double Off = FMath::RadiansToDegrees(FMath::Acos(FMath::Clamp(FVector::DotProduct(To, Fwd), -1.0, 1.0)));
		if (!To.IsNearlyZero() && Off > FCFCombatSim::GuardArcDeg) return ECFGuardOutcome::None;
	}
	// guard stamina x (1 - stability); empty = GUARD BREAK
	if (UAbilitySystemComponent* ASC = Victim->GetAbilitySystem())
	{
		bool bFound = false;
		const float Stamina = ASC->GetGameplayAttributeValue(UCFAttributeSet::GetStaminaAttribute(), bFound);
		if (bFound)
		{
			const FCFHitbox* Hb = Move.FindHitbox(HitboxId);
			const float Base = Move.Reaction.IsSet() ? Move.Reaction->GuardStaminaDamage : (Hb ? Hb->Poise : 0.f);
			const float Damage = FMath::Max(0.f, Base) * (1.f - FMath::Clamp(G.StabilityPct, 0.f, 100.f) / 100.f);
			if (Stamina - Damage <= 0.f) return ECFGuardOutcome::GuardBreak;
		}
	}
	return ECFGuardOutcome::Blocked;
}

FCFCameraFxState UCombatForgeSubsystem::GetCameraFx() const
{
	FCFCameraFxState Out;
	if (!Sim.IsValid()) return Out;
	const FCFCameraFxView& C = Sim->CameraFx();
	Out.FovKickDeg = (float)C.FovKickDeg;
	Out.ScreenFlash = (float)C.ScreenFlash;
	Out.ScreenFlashColor = C.ScreenFlashColor;
	Out.Rumble = (float)C.Rumble;
	Out.ShakeTrauma = (float)C.ShakeTrauma;
	// studio camera-local meters (x right, y up, z back) to UE camera space cm (X forward, Y right, Z up)
	Out.ShakeOffsetCm = FVector(-C.ShakeOffsetM.Z * 100.0, C.ShakeOffsetM.X * 100.0, C.ShakeOffsetM.Y * 100.0);
	Out.ShakeRotation = FRotator(FMath::RadiansToDegrees(C.ShakeRotationRad.X), FMath::RadiansToDegrees(C.ShakeRotationRad.Y), FMath::RadiansToDegrees(C.ShakeRotationRad.Z));
	return Out;
}

void UCombatForgeSubsystem::ApplyCameraAndRumble()
{
	const UCombatForgeSettings* Settings = GetDefault<UCombatForgeSettings>();
	UWorld* World = GetWorld();
	if (!World || !Sim.IsValid()) return;
	if (Settings->CameraModifierClass)
	{
		for (FConstPlayerControllerIterator It = World->GetPlayerControllerIterator(); It; ++It)
		{
			APlayerController* PC = It->Get();
			if (!PC || !PC->IsLocalController() || !PC->PlayerCameraManager) continue;
			if (!PC->PlayerCameraManager->FindCameraModifierByClass(Settings->CameraModifierClass)) PC->PlayerCameraManager->AddNewCameraModifier(Settings->CameraModifierClass);
		}
	}
	if (!Settings->bApplyRumble) return;
	const float Rumble = (float)Sim->CameraFx().Rumble;
	if (Rumble == AppliedRumble) return;
	AppliedRumble = Rumble;
	APlayerController* PC = World->GetFirstPlayerController();
	if (!PC || !PC->IsLocalController()) return;
	if (Rumble > 0.f)
	{
		RumbleHandle = PC->PlayDynamicForceFeedback(Rumble, -1.f, true, true, true, true, RumbleHandle ? EDynamicForceFeedbackAction::Update : EDynamicForceFeedbackAction::Start, RumbleHandle);
	}
	else if (RumbleHandle)
	{
		PC->PlayDynamicForceFeedback(0.f, 0.f, true, true, true, true, EDynamicForceFeedbackAction::Stop, RumbleHandle);
		RumbleHandle = 0;
	}
}

// ------------------------------------------------------------------------------------------------ clock

void UCombatForgeSubsystem::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);
	// Real time, not the world's dilated DeltaTime: slow-mo is applied by the clock itself (ARCHITECTURE 11.2).
	const double Real = FApp::GetDeltaTime();
	RealTime += Real;
	PollHotReload();
	if (PendingData.IsValid() && !AnyFighterBusy()) ApplyData(PendingData);
	if (!Sim.IsValid() || bManualStepping) return;

	const int32 MaxSteps = FMath::Max(1, GetDefault<UCombatForgeSettings>()->MaxStepsPerFrame);
	Accumulator += Real;
	int32 Steps = 0;
	while (Accumulator + 1e-9 >= TickSeconds && Steps < MaxSteps)
	{
		Accumulator -= TickSeconds;
		StepOnce();
		++Steps;
	}
	if (Steps == MaxSteps && Accumulator >= TickSeconds) Accumulator = 0.0;
}

void UCombatForgeSubsystem::StepOnce()
{
	if (!Sim.IsValid()) return;
	const TArray<FCFTraceEvent> Events = Sim->Step(RealTime);

	if (bTracing)
	{
		for (const FCFTraceEvent& E : Events) Trace.Add(E);
	}
	// Views first (montage position, tags), then the events (gameplay effects, cues, delegates).
	for (int32 I = 0; I < Fighters.Num(); ++I)
	{
		if (UCombatForgeComponent* C = Fighters[I]) C->ApplyClockView(Sim->View(I), Sim->GetNextTick() - 1);
	}
	for (const FCFTraceEvent& E : Events)
	{
		if (UCombatForgeComponent* C = GetFighter(E.FighterIndex)) C->HandleClockEvent(E);
		if (E.Type == FCFTraceEvent::EType::Contact || E.Type == FCFTraceEvent::EType::VictimActionable)
		{
			if (UCombatForgeComponent* V = GetFighter(E.VictimIndex)) V->HandleVictimEvent(E, GetFighter(E.FighterIndex));
		}
	}
	// presentation (knockback, shakes, hit flash, reaction state) after the events, so a hit's attacker is known
	for (int32 I = 0; I < Fighters.Num(); ++I)
	{
		if (UCombatForgeComponent* C = Fighters[I]) C->ApplyClockPresentation(Sim->Presentation(I));
	}
	for (UCombatForgeComponent* C : Fighters)
	{
		if (C) C->PostClockTick();
	}
	ApplyCameraAndRumble();
	OnClockStep.Broadcast(Events);
	if (OnCameraFx.IsBound()) OnCameraFx.Broadcast(GetCameraFx());

	if (GetDefault<UCombatForgeSettings>()->bApplySlowMoToWorld)
	{
		const double Scale = Sim->GetTimeScale();
		if (Scale < 1.0 - FCFCombatSim::Eps || bAppliedDilation)
		{
			UGameplayStatics::SetGlobalTimeDilation(GetWorld(), (float)Scale);
			bAppliedDilation = Scale < 1.0 - FCFCombatSim::Eps;
		}
	}
}

// ------------------------------------------------------------------------------------------------ trace

void UCombatForgeSubsystem::StartTrace(const FString& ScenarioName)
{
	if (!Data.IsValid())
	{
		UE_LOG(LogCombatForge, Warning, TEXT("CombatForge trace not started: no data"));
		return;
	}
	TraceName = ScenarioName.IsEmpty() ? TEXT("session") : ScenarioName;
	Trace.Begin(Data->ExportId, TraceName);
	bTracing = true;
}

FString UCombatForgeSubsystem::StopTrace(const FString& Path)
{
	if (!bTracing) return FString();
	bTracing = false;
	FString Out = Path;
	if (Out.IsEmpty())
	{
		Out = FPaths::Combine(FCFTraceWriter::DefaultTraceDir(),
			FString::Printf(TEXT("%s_%s.cftrace.jsonl"), *FPaths::MakeValidFileName(TraceName), *FDateTime::Now().ToString(TEXT("%Y%m%d_%H%M%S"))));
	}
	FString Error;
	if (!Trace.Save(Out, Error))
	{
		UE_LOG(LogCombatForge, Error, TEXT("CombatForge trace not saved: %s"), *Error);
		Out.Reset();
	}
	else
	{
		UE_LOG(LogCombatForge, Log, TEXT("CombatForge trace saved: %s (%d events)"), *Out, Trace.NumEvents());
	}
	Trace.Reset();
	return Out;
}
