#include "CombatForgeInWorldRunner.h"

#include "AbilitySystemComponent.h"
#include "AbilitySystemGlobals.h"
#include "CombatForgeAbility.h"
#include "CombatForgeAttributes.h"
#include "CombatForgeComponent.h"
#include "CombatForgeSubsystem.h"
#include "CombatForgeTags.h"
#include "CombatForgeTargeting.h"
#include "Components/CapsuleComponent.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/WorldSettings.h"

DEFINE_LOG_CATEGORY_STATIC(LogCombatForgeInWorld, Log, All);

namespace
{
	/** Trace lines of the gameplay events (frame samples and real time are left out of the comparison). */
	TArray<FString> ComparableLines(const TArray<FCFTraceEvent>& Events)
	{
		TArray<FString> Out;
		for (FCFTraceEvent E : Events)
		{
			if (E.Type == FCFTraceEvent::EType::Frame) continue;
			E.T = 0.0;
			Out.Add(FCFTraceWriter::EventLine(E));
		}
		return Out;
	}

	ACFTrainingFighter* SpawnFighter(UWorld* World, const FString& Id, ECFFighterKind Kind, int32 Team, const FVector& Feet, double Yaw, bool bGeometry,
		const FString& EnemyId = FString())
	{
		FActorSpawnParameters Params;
		Params.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
		Params.bDeferConstruction = true;
		const float HalfHeight = GetDefault<ACFTrainingFighter>()->GetCapsuleComponent()->GetUnscaledCapsuleHalfHeight();
		const FTransform T(FRotator(0.0, Yaw, 0.0), Feet + FVector(0.0, 0.0, HalfHeight));
		ACFTrainingFighter* A = World->SpawnActor<ACFTrainingFighter>(ACFTrainingFighter::StaticClass(), T, Params);
		if (!A) return nullptr;
		A->CombatForge->FighterId = Id;
		A->CombatForge->Kind = Kind;
		A->CombatForge->Team = Team;
		A->CombatForge->EnemyId = EnemyId;
		A->CombatForge->GetupTicksOverride = 0; // rule 11: the scenario dummy has no get-up
		// Forced contacts do not depend on where anyone stands. Geometry scenarios follow docs/phase5-contract.md 4.2: the
		// victim is moved by its hit reactions (G4), a linked move without targeting locks on (G6 / G11), and bodies do
		// not push each other (the scenario model has no body collision, so the capsules must not block root motion).
		A->CombatForge->bApplyKnockback = bGeometry;
		A->CombatForge->bLockOnAtLink = bGeometry;
		A->FinishSpawning(T);
		if (bGeometry) A->SetActorEnableCollision(false);
		return A;
	}
}

namespace CombatForge
{
	bool RunScenarioInWorld(TSharedPtr<const FCFCompiledData> Data, const FCFScenario& Scenario, const FCFScenarioResult& Expected, FString& OutError)
	{
		if (!GEngine || !Data.IsValid())
		{
			OutError = TEXT("no engine or data");
			return false;
		}
		if (!UAbilitySystemGlobals::Get().IsAbilitySystemGlobalsInitialized()) UAbilitySystemGlobals::Get().InitGlobalData();

		// A transient game world: no level, no game mode, never ticked; the combat clock is stepped by hand.
		UWorld* World = UWorld::CreateWorld(EWorldType::Game, false, TEXT("CombatForgeScenarioWorld"));
		FWorldContext& Context = GEngine->CreateNewWorldContext(EWorldType::Game);
		Context.SetCurrentWorld(World);
		World->InitializeActorsForPlay(FURL());
		World->BeginPlay();
		if (!World->HasBegunPlay()) World->GetWorldSettings()->NotifyBeginPlay();

		bool bOk = false;
		UCombatForgeSubsystem* S = World->GetSubsystem<UCombatForgeSubsystem>();
		if (!S)
		{
			OutError = TEXT("no CombatForge subsystem in the transient world");
		}
		else
		{
			S->SetManualStepping(true);
			S->SetData(MakeShared<FCFCompiledData>(*Data));

			const bool bGeometry = !Scenario.bForcedContacts;
			ACFTrainingFighter* Player = SpawnFighter(World, TEXT("player"), ECFFighterKind::Player, 0, FVector::ZeroVector, 0.0, bGeometry);
			ACFTrainingFighter* Dummy = nullptr;
			if (Scenario.VictimMode != TEXT("absent"))
			{
				// G1 / G2 / G12: placed ahead / to the right, facing the attacker's start, with the enemy's hurtboxes when named
				Dummy = SpawnFighter(World, TEXT("dummy"), Scenario.EnemyId.IsEmpty() ? ECFFighterKind::Dummy : ECFFighterKind::Enemy, 1,
					FVector(Scenario.DistanceCm, Scenario.LateralCm, 0.0), CombatForge::VictimPlacementYaw(Scenario.DistanceCm, Scenario.LateralCm), bGeometry, Scenario.EnemyId);
			}
			FCFCombatSim* Sim = S->GetSim();
			const int32 P = Player ? Player->CombatForge->GetFighterIndex() : INDEX_NONE;
			const int32 Dm = Dummy ? Dummy->CombatForge->GetFighterIndex() : INDEX_NONE;
			if (!Sim || P == INDEX_NONE || (Dummy && Dm == INDEX_NONE))
			{
				OutError = TEXT("fighters not registered");
			}
			else
			{
				const bool bBlock = Scenario.VictimMode == TEXT("block");
				if (Dummy)
				{
					Dummy->CombatForge->SetGuarding(bBlock);
					if (Scenario.bForcedContacts)
					{
						Player->CombatForge->bGeometryContacts = false;
						Sim->SetForcedContacts(P, Dm, bBlock);
					}
				}
				else
				{
					Player->CombatForge->bGeometryContacts = false;
				}

				TArray<FCFTraceEvent> Events;
				int32 Next = 1;
				const FDelegateHandle Hook = S->OnClockStep.AddLambda([&](const TArray<FCFTraceEvent>& Tick)
				{
					for (const FCFTraceEvent& E : Tick)
					{
						Events.Add(E);
						if (E.Type == FCFTraceEvent::EType::MoveStart && E.FighterIndex == P && E.bHasFrom)
						{
							++Next;
							if (Next < Scenario.Steps.Num()) Player->CombatForge->RequestLink(Scenario.Steps[Next].LinkId);
						}
					}
				});

				// The game path: the move starts through the gameplay event that activates UCFGameplayAbility_Move.
				if (!Player->TriggerMove(Scenario.Steps[0].MoveId))
				{
					OutError = TEXT("UCFGameplayAbility_Move did not activate");
				}
				else
				{
					if (Scenario.Steps.Num() > 1) Player->CombatForge->RequestLink(Scenario.Steps[1].LinkId);
					const int64 MaxTicks = FMath::Max<int64>(Expected.Ticks + 120, 600);
					for (int64 I = 0; I < MaxTicks; ++I)
					{
						S->StepOnce();
						if (Sim->GetErrors().Num() > 0) break;
						if (Next >= Scenario.Steps.Num() && !Sim->IsBusy(P) && (Dm == INDEX_NONE || !Sim->IsBusy(Dm))) break;
					}
					const bool bAbilityEnded = !Player->AbilitySystem->HasMatchingGameplayTag(CombatForgeTags::State_Attacking);

					const TArray<FString> Got = ComparableLines(Events);
					const TArray<FString> Want = ComparableLines(Expected.Events);
					if (Sim->GetErrors().Num() > 0)
					{
						OutError = FString::Join(Sim->GetErrors(), TEXT("; "));
					}
					else if (Got != Want)
					{
						const int32 N = FMath::Min(Got.Num(), Want.Num());
						int32 At = N;
						for (int32 I = 0; I < N; ++I)
						{
							if (Got[I] != Want[I])
							{
								At = I;
								break;
							}
						}
						OutError = FString::Printf(TEXT("event %d differs (%d in-world vs %d headless): world %s | headless %s"), At, Got.Num(), Want.Num(),
							Got.IsValidIndex(At) ? *Got[At] : TEXT("<none>"), Want.IsValidIndex(At) ? *Want[At] : TEXT("<none>"));
					}
					else if (!bAbilityEnded)
					{
						OutError = TEXT("events match but Combat.State.Attacking is still set");
					}
					else
					{
						bOk = true;
					}
					if (Dummy)
					{
						const UCFAttributeSet* A = Dummy->Attributes;
						UE_LOG(LogCombatForgeInWorld, Display, TEXT("in-world: %d events, dummy health %.1f / %.1f, player stamina %.1f"), Got.Num(),
							A ? A->GetHealth() : -1.f, A ? A->GetMaxHealth() : -1.f, Player->Attributes ? Player->Attributes->GetStamina() : -1.f);
					}
				}
				S->OnClockStep.Remove(Hook);
			}
		}

		World->EndPlay(EEndPlayReason::Quit);
		GEngine->DestroyWorldContext(World);
		World->DestroyWorld(false);
		return bOk;
	}
}
