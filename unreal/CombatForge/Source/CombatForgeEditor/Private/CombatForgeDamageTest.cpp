// Damage test (editor, headless): CombatForge::RunDamageTest, see CombatForgeInWorldRunner.h.
//
// The expected numbers come from the studio (src/features/exporters/ueDamage.ts -> damage.cfdamage.json): for every case
// a Player attacker hits a victim (each showcase enemy, or a player) in a transient game world through the game path
// (UCombatForgeComponent -> UCFGameplayEffect_Hit -> UCFDamageExecution), and the health / poise / stamina the victim's
// attributes actually lost on the contact tick must equal the studio's computeHitDamage / computeHitPoise (with the
// charge scale, the weak point, the training guard or the player's guard). Then the Duel's resource rules: poise break,
// poise and stamina regeneration and the charge stamina drain.
#include "CombatForgeInWorldRunner.h"

#include "AbilitySystemComponent.h"
#include "AbilitySystemGlobals.h"
#include "CombatForgeAbility.h"
#include "CombatForgeAttributes.h"
#include "CombatForgeComponent.h"
#include "CombatForgeSettings.h"
#include "CombatForgeSubsystem.h"
#include "CombatForgeTags.h"
#include "Components/CapsuleComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/WorldSettings.h"
#include "Misc/FileHelper.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

DEFINE_LOG_CATEGORY_STATIC(LogCombatForgeDamageTest, Log, All);

namespace
{
	struct FReport
	{
		TArray<FString> Lines;
		int32 Failures = 0;

		bool Check(bool bOk, const FString& What)
		{
			Lines.Add(FString::Printf(TEXT("%s %s"), bOk ? TEXT("ok  ") : TEXT("FAIL"), *What));
			UE_LOG(LogCombatForgeDamageTest, Display, TEXT("%s %s"), bOk ? TEXT("ok  ") : TEXT("FAIL"), *What);
			if (!bOk) ++Failures;
			return bOk;
		}
	};

	bool Near(double Got, double Want) { return FMath::Abs(Got - Want) <= 0.01 + 1e-4 * FMath::Abs(Want); }

	/** A transient game world with the CombatForge subsystem on manual stepping. */
	struct FWorld
	{
		UWorld* World = nullptr;
		UCombatForgeSubsystem* S = nullptr;

		bool Create(TSharedPtr<const FCFCompiledData> Data)
		{
			World = UWorld::CreateWorld(EWorldType::Game, false, TEXT("CombatForgeDamageTestWorld"));
			FWorldContext& Context = GEngine->CreateNewWorldContext(EWorldType::Game);
			Context.SetCurrentWorld(World);
			World->InitializeActorsForPlay(FURL());
			World->BeginPlay();
			if (!World->HasBegunPlay()) World->GetWorldSettings()->NotifyBeginPlay();
			S = World->GetSubsystem<UCombatForgeSubsystem>();
			if (!S) return false;
			S->SetManualStepping(true);
			S->SetData(MakeShared<FCFCompiledData>(*Data));
			return true;
		}

		~FWorld()
		{
			if (World)
			{
				World->EndPlay(EEndPlayReason::Quit);
				GEngine->DestroyWorldContext(World);
				World->DestroyWorld(false);
			}
		}

		ACFTrainingFighter* Spawn(const FString& Id, ECFFighterKind Kind, const FString& EnemyId, int32 Team, double X, double Yaw)
		{
			FActorSpawnParameters Params;
			Params.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
			Params.bDeferConstruction = true;
			const float HalfHeight = GetDefault<ACFTrainingFighter>()->GetCapsuleComponent()->GetUnscaledCapsuleHalfHeight();
			const FTransform T(FRotator(0.0, Yaw, 0.0), FVector(X, 0.0, HalfHeight));
			ACFTrainingFighter* A = World->SpawnActor<ACFTrainingFighter>(ACFTrainingFighter::StaticClass(), T, Params);
			if (!A) return nullptr;
			A->CombatForge->FighterId = Id;
			A->CombatForge->Kind = Kind;
			A->CombatForge->EnemyId = EnemyId;
			A->CombatForge->Team = Team;
			// static placement: the studio's expected contacts are tested without root motion / targeting / knockback
			A->CombatForge->bApplyRootMotion = false;
			A->CombatForge->bApplyTargeting = false;
			A->CombatForge->bApplyKnockback = false;
			A->FinishSpawning(T);
			return A->CombatForge->GetFighterIndex() != INDEX_NONE && A->Attributes ? A : nullptr;
		}
	};

	struct FSnapshot
	{
		float Health = 0.f, Poise = 0.f, Stamina = 0.f;
		static FSnapshot Of(const ACFTrainingFighter* F)
		{
			FSnapshot S;
			S.Health = F->Attributes->GetHealth();
			S.Poise = F->Attributes->GetPoise();
			S.Stamina = F->Attributes->GetStamina();
			return S;
		}
	};

	/** What a victim lost on the tick its first contact landed. */
	struct FCFHitOutcome
	{
		bool bContact = false;
		bool bBlocked = false;
		float HurtMultiplier = 1.f;
		double ChargeLevel = 0.0;
		int64 Tick = -1;
		FSnapshot Before, After;
	};

	/** Steps until `Attacker` lands its first contact on `Victim` (or the move ends); snapshots around that tick. */
	FCFHitOutcome StepToContact(FWorld& W, ACFTrainingFighter* Attacker, ACFTrainingFighter* Victim, int32 MaxTicks = 900)
	{
		FCFHitOutcome R;
		const int32 Ai = Attacker->CombatForge->GetFighterIndex();
		const int32 Vi = Victim->CombatForge->GetFighterIndex();
		FSnapshot Last = FSnapshot::Of(Victim);
		const FDelegateHandle H = W.S->OnClockStep.AddLambda([&](const TArray<FCFTraceEvent>& Events)
		{
			for (const FCFTraceEvent& E : Events)
			{
				if (!R.bContact && E.Type == FCFTraceEvent::EType::Contact && E.FighterIndex == Ai && E.VictimIndex == Vi)
				{
					R.bContact = true;
					R.bBlocked = E.bBlocked || E.bGuardBreak;
					R.HurtMultiplier = E.HurtMultiplier;
					R.ChargeLevel = E.ChargeLevel;
					R.Tick = E.Tick;
					R.Before = Last;
					R.After = FSnapshot::Of(Victim);
				}
			}
			if (!R.bContact) Last = FSnapshot::Of(Victim);
		});
		for (int32 I = 0; I < MaxTicks && !R.bContact; ++I)
		{
			W.S->StepOnce();
			if (I > 2 && !W.S->GetSim()->IsBusy(Ai)) break;
		}
		W.S->OnClockStep.Remove(H);
		return R;
	}
}

bool CombatForge::RunDamageTest(const FString& DataPath, const FString& ExpectPath, FString& OutReport)
{
	FReport R;
	auto Finish = [&]()
	{
		OutReport = FString::Printf(TEXT("%d checks, %d failed\n"), R.Lines.Num(), R.Failures) + FString::Join(R.Lines, TEXT("\n"));
		return R.Failures == 0;
	};
	if (!GEngine) { R.Check(false, TEXT("engine")); return Finish(); }
	if (!UAbilitySystemGlobals::Get().IsAbilitySystemGlobalsInitialized()) UAbilitySystemGlobals::Get().InitGlobalData();

	FString Err;
	TSharedPtr<FCFCompiledData> Data = FCFDataLoader::LoadFile(DataPath, Err);
	if (!R.Check(Data.IsValid(), FString::Printf(TEXT("load data %s %s"), *DataPath, *Err))) return Finish();
	FString Text;
	TSharedPtr<FJsonObject> Doc;
	if (!R.Check(FFileHelper::LoadFileToString(Text, *ExpectPath) && FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Doc) && Doc.IsValid()
		&& Doc->GetStringField(TEXT("format")) == TEXT("combatforge.damage.v1"), FString::Printf(TEXT("read expectations %s (combatforge.damage.v1)"), *ExpectPath))) return Finish();
	R.Check(Doc->GetStringField(TEXT("exportId")) == Data->ExportId,
		FString::Printf(TEXT("expectations belong to the data (exportId %s / %s)"), *Doc->GetStringField(TEXT("exportId")), *Data->ExportId));
	R.Check(GetDefault<UCombatForgeSettings>()->bDuelGuard, TEXT("Settings > Duel Guard is on (the studio's guard rules)"));

	// ---------------------------------------------------------------------------------------------- the studio's constants
	const TSharedPtr<FJsonObject> K = Doc->GetObjectField(TEXT("constants"));
	const int32 BreakTicks = (int32)K->GetNumberField(TEXT("poiseBreakTicks"));
	const int32 RegenDelayTicks = (int32)K->GetNumberField(TEXT("poiseRegenDelayTicks"));
	const double StaminaRate = K->GetNumberField(TEXT("staminaRegenPerSec"));
	const int32 StaminaDelayTicks = (int32)K->GetNumberField(TEXT("staminaRegenDelayTicks"));
	R.Check(UCombatForgeComponent::PoiseBreakTicks == BreakTicks && UCombatForgeComponent::PoiseRegenDelayTicks == RegenDelayTicks,
		FString::Printf(TEXT("poise break %d ticks, poise regen delay %d ticks == duelEngine STAGGER_FRAMES %d / POISE_REGEN_DELAY_FRAMES %d"),
			UCombatForgeComponent::PoiseBreakTicks, UCombatForgeComponent::PoiseRegenDelayTicks, BreakTicks, RegenDelayTicks));
	R.Check(Near(Data->PlayerStaminaRegenPerSec, StaminaRate) && FMath::RoundToInt32(Data->PlayerStaminaRegenDelaySec * 60.0) == StaminaDelayTicks,
		FString::Printf(TEXT("stamina regen %.2f/s after %d ticks in the data == the studio's player"), Data->PlayerStaminaRegenPerSec, StaminaDelayTicks));

	// ---------------------------------------------------------------------------------------------- the hit cases
	int32 Cases = 0;
	for (const TSharedPtr<FJsonValue>& V : Doc->GetArrayField(TEXT("cases")))
	{
		const TSharedPtr<FJsonObject> C = V->AsObject();
		const FString Id = C->GetStringField(TEXT("id"));
		const FString MoveId = C->GetStringField(TEXT("moveId"));
		const TSharedPtr<FJsonObject> Victim = C->GetObjectField(TEXT("victim"));
		const bool bEnemy = Victim->GetStringField(TEXT("kind")) == TEXT("enemy");
		const FString EnemyId = bEnemy ? Victim->GetStringField(TEXT("enemyId")) : FString();
		const bool bGeometry = C->GetStringField(TEXT("contact")) == TEXT("geometry");
		const bool bGuard = C->GetStringField(TEXT("guard")) == TEXT("raised");
		const bool bCharge = C->GetNumberField(TEXT("charge")) > 0.0;
		const TSharedPtr<FJsonObject> X = C->GetObjectField(TEXT("expect"));
		const double WantHealth = X->GetNumberField(TEXT("health"));
		const double WantPoise = X->GetNumberField(TEXT("poise"));
		const double WantStamina = X->GetNumberField(TEXT("stamina"));
		const double WantMult = X->GetNumberField(TEXT("hurtMultiplier"));

		FWorld W;
		if (!R.Check(W.Create(Data), FString::Printf(TEXT("%s: world"), *Id))) continue;
		ACFTrainingFighter* A = W.Spawn(TEXT("player"), ECFFighterKind::Player, FString(), 0, 0.0, 0.0);
		ACFTrainingFighter* D = W.Spawn(bEnemy ? EnemyId : FString(TEXT("guard")), bEnemy ? ECFFighterKind::Enemy : ECFFighterKind::Player, EnemyId, 1,
			C->GetNumberField(TEXT("distanceCm")), 180.0);
		if (!R.Check(A && D, FString::Printf(TEXT("%s: fighters"), *Id))) continue;
		A->AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetAttackPowerAttribute(), (float)C->GetNumberField(TEXT("attackPower")));
		FCFCombatSim* Sim = W.S->GetSim();
		if (!bGeometry)
		{
			A->CombatForge->bGeometryContacts = false;
			Sim->SetForcedContacts(A->CombatForge->GetFighterIndex(), D->CombatForge->GetFighterIndex(), false);
		}
		if (bGuard)
		{
			// raised well before the hit (past the player's startupFrames), facing the attacker
			D->CombatForge->SetGuarding(true);
			for (int32 I = 0; I < 30; ++I) W.S->StepOnce();
		}
		if (bCharge) A->CombatForge->SetChargeHeld(true);
		A->CombatForge->StartMove(MoveId);
		const FCFHitOutcome H = StepToContact(W, A, D);
		++Cases;
		if (!R.Check(H.bContact, FString::Printf(TEXT("%s: %s connects (%s)"), *Id, *MoveId, bGeometry ? TEXT("geometry") : TEXT("forced")))) continue;
		const double LostHealth = H.Before.Health - H.After.Health;
		const double LostPoise = H.Before.Poise - H.After.Poise;
		const double LostStamina = H.Before.Stamina - H.After.Stamina;
		const bool bOk = Near(LostHealth, WantHealth) && Near(LostPoise, WantPoise) && Near(LostStamina, WantStamina)
			&& FMath::IsNearlyEqual(H.HurtMultiplier, (float)WantMult, 1e-4f) && H.bBlocked == bGuard && (!bCharge || H.ChargeLevel > 0.999);
		R.Check(bOk, FString::Printf(TEXT("%s: %s on %s%s%s%s lost health %.4f / poise %.4f / stamina %.4f, studio %.4f / %.4f / %.4f%s"), *Id, *MoveId,
			bEnemy ? *EnemyId : TEXT("player"), bGuard ? TEXT(" (guarded)") : TEXT(""), bCharge ? *FString::Printf(TEXT(" (charge %.2f)"), H.ChargeLevel) : TEXT(""),
			WantMult != 1.0 ? *FString::Printf(TEXT(" (hurtbox x%.2f, studio x%.2f)"), H.HurtMultiplier, WantMult) : TEXT(""),
			LostHealth, LostPoise, LostStamina, WantHealth, WantPoise, WantStamina, H.bBlocked != bGuard ? TEXT(" [guard outcome differs]") : TEXT("")));
	}
	R.Check(Cases > 0, FString::Printf(TEXT("%d studio damage cases run"), Cases));

	// ---------------------------------------------------------------------------------------------- Duel resources
	const FCFEnemy* PoiseEnemy = nullptr;
	for (const FCFEnemy& E : Data->Enemies)
	{
		if (E.MaxPoise > 0.f && E.PoiseRegenPerSec > 0.f) { PoiseEnemy = &E; break; }
	}
	const FString Jab = Data->Weapons.Num() && Data->Weapons[0].RootMoveIds.Num() ? Data->Weapons[0].RootMoveIds[0] : FString();
	const FCFMove* JabMove = Data->FindMove(Jab);
	if (PoiseEnemy && JabMove && JabMove->Hitboxes.Num() > 0)
	{
		const float HitPoise = JabMove->Hitboxes[0].Poise;
		// poise break: a hit that empties the poise breaks it for poiseBreakTicks, then it refills
		{
			FWorld W;
			W.Create(Data);
			ACFTrainingFighter* A = W.Spawn(TEXT("player"), ECFFighterKind::Player, FString(), 0, 0.0, 0.0);
			ACFTrainingFighter* D = W.Spawn(PoiseEnemy->Id, ECFFighterKind::Enemy, PoiseEnemy->Id, 1, 160.0, 180.0);
			if (A && D)
			{
				A->CombatForge->bGeometryContacts = false;
				W.S->GetSim()->SetForcedContacts(A->CombatForge->GetFighterIndex(), D->CombatForge->GetFighterIndex(), false);
				// a poise hit just before (seen as one, so the regen delay holds the low poise until the jab lands)
				W.S->StepOnce();
				D->AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetPoiseAttribute(), FMath::Max(0.1f, HitPoise - 0.5f));
				W.S->StepOnce();
				A->CombatForge->StartMove(Jab);
				const FCFHitOutcome H = StepToContact(W, A, D);
				const bool bBroken = H.bContact && D->CombatForge->IsPoiseBroken() && D->AbilitySystem->HasMatchingGameplayTag(CombatForgeTags::State_PoiseBroken)
					&& D->Attributes->GetPoise() <= 0.f;
				int64 Recovered = -1;
				for (int32 I = 0; I < BreakTicks + 30 && Recovered < 0; ++I)
				{
					W.S->StepOnce();
					if (!D->CombatForge->IsPoiseBroken()) Recovered = W.S->GetSim()->GetCurrentTick();
				}
				R.Check(bBroken, FString::Printf(TEXT("poise break: %s's poise emptied by %s -> Combat.State.PoiseBroken"), *PoiseEnemy->Id, *Jab));
				const int64 Lasted = Recovered - H.Tick;
				R.Check(FMath::Abs(Lasted - BreakTicks) <= 1 && Near(D->Attributes->GetPoise(), PoiseEnemy->MaxPoise) && !D->AbilitySystem->HasMatchingGameplayTag(CombatForgeTags::State_PoiseBroken),
					FString::Printf(TEXT("poise break lasts %lld ticks (studio %d), then poise refills to %.1f (max %.1f)"), Lasted, BreakTicks, D->Attributes->GetPoise(), PoiseEnemy->MaxPoise));
			}
			else R.Check(false, TEXT("poise break: fighters"));
		}
		// poise regen: nothing for poiseRegenDelayTicks after a poise hit, then poiseRegenPerSec / 60 per tick
		{
			FWorld W;
			W.Create(Data);
			ACFTrainingFighter* A = W.Spawn(TEXT("player"), ECFFighterKind::Player, FString(), 0, 0.0, 0.0);
			ACFTrainingFighter* D = W.Spawn(PoiseEnemy->Id, ECFFighterKind::Enemy, PoiseEnemy->Id, 1, 160.0, 180.0);
			if (A && D)
			{
				A->CombatForge->bGeometryContacts = false;
				W.S->GetSim()->SetForcedContacts(A->CombatForge->GetFighterIndex(), D->CombatForge->GetFighterIndex(), false);
				A->CombatForge->StartMove(Jab);
				const FCFHitOutcome H = StepToContact(W, A, D);
				float Prev = D->Attributes->GetPoise();
				int64 FirstRise = -1;
				double Step = 0.0;
				for (int32 I = 0; I < RegenDelayTicks + 30 && FirstRise < 0; ++I)
				{
					W.S->StepOnce();
					const float Now = D->Attributes->GetPoise();
					if (Now > Prev + 1e-5f)
					{
						FirstRise = W.S->GetSim()->GetCurrentTick();
						Step = Now - Prev;
					}
					Prev = Now;
				}
				R.Check(H.bContact && FMath::Abs((FirstRise - H.Tick) - RegenDelayTicks) <= 1 && Near(Step * 60.0, PoiseEnemy->PoiseRegenPerSec),
					FString::Printf(TEXT("poise regen: starts %lld ticks after the hit (studio %d) at %.3f/s (%s: %.3f/s)"), FirstRise - H.Tick, RegenDelayTicks, Step * 60.0,
						*PoiseEnemy->Id, PoiseEnemy->PoiseRegenPerSec));
			}
			else R.Check(false, TEXT("poise regen: fighters"));
		}
	}
	else R.Check(false, TEXT("an enemy with poise and poise regen, and a jab with a hitbox, for the poise checks"));

	// stamina regen: a move's cost, then nothing for staminaRegenDelayTicks, then staminaRegenPerSec / 60 per tick
	if (JabMove && JabMove->StaminaCost > 0.f && StaminaRate > 0.0)
	{
		FWorld W;
		W.Create(Data);
		ACFTrainingFighter* A = W.Spawn(TEXT("player"), ECFFighterKind::Player, FString(), 0, 0.0, 0.0);
		if (A)
		{
			W.S->StepOnce();
			const float Full = A->Attributes->GetStamina();
			A->TriggerMove(Jab); // the ability pays the move's stamina cost (UCFGameplayEffect_Stamina)
			const int64 Spent = W.S->GetSim()->GetNextTick();
			float Prev = A->Attributes->GetStamina();
			const float AfterCost = Prev;
			int64 FirstRise = -1;
			double Step = 0.0;
			for (int32 I = 0; I < StaminaDelayTicks + 60 && FirstRise < 0; ++I)
			{
				W.S->StepOnce();
				const float Now = A->Attributes->GetStamina();
				if (Now > Prev + 1e-5f)
				{
					FirstRise = W.S->GetSim()->GetCurrentTick();
					Step = Now - Prev;
				}
				Prev = Now;
			}
			R.Check(Near(Full - AfterCost, JabMove->StaminaCost) && FMath::Abs((FirstRise - Spent) - StaminaDelayTicks) <= 1 && Near(Step * 60.0, StaminaRate),
				FString::Printf(TEXT("stamina: %s costs %.2f, regen starts %lld ticks later (studio %d) at %.3f/s (studio %.3f/s)"), *Jab, Full - AfterCost,
					FirstRise - Spent, StaminaDelayTicks, Step * 60.0, StaminaRate));
		}
		else R.Check(false, TEXT("stamina regen: fighter"));
	}

	// charge stamina: staminaPerSec / 60 per held tick; an empty stamina releases the charge early (Duel continueCharge)
	const FCFMove* ChargeMove = nullptr;
	for (const FCFMove& M : Data->Moves)
	{
		if (M.Charge.IsSet() && M.Charge->StaminaPerSec > 0.f && M.Contacts.Num() > 0) { ChargeMove = &M; break; }
	}
	if (ChargeMove)
	{
		const float Drain = ChargeMove->Charge->StaminaPerSec / 60.f;
		for (const bool bEmpty : {false, true})
		{
			FWorld W;
			W.Create(Data);
			ACFTrainingFighter* A = W.Spawn(TEXT("player"), ECFFighterKind::Player, FString(), 0, 0.0, 0.0);
			ACFTrainingFighter* D = W.Spawn(TEXT("dummy"), ECFFighterKind::Dummy, FString(), 1, 160.0, 180.0);
			if (!A || !D) { R.Check(false, TEXT("charge stamina: fighters")); continue; }
			A->CombatForge->bGeometryContacts = false;
			W.S->GetSim()->SetForcedContacts(A->CombatForge->GetFighterIndex(), D->CombatForge->GetFighterIndex(), false);
			A->CombatForge->bApplyRegeneration = false; // only the drain
			const float Start = bEmpty ? Drain * 3.5f : A->Attributes->GetStamina();
			A->AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetStaminaAttribute(), Start);
			W.S->StepOnce();
			A->CombatForge->SetChargeHeld(true);
			A->CombatForge->StartMove(ChargeMove->Id);
			const FCFHitOutcome H = StepToContact(W, A, D);
			const float Used = Start - A->Attributes->GetStamina();
			if (!bEmpty)
			{
				const float Want = Drain * ChargeMove->Charge->MaxHoldFrames;
				R.Check(H.bContact && H.ChargeLevel > 0.999 && FMath::Abs(Used - Want) <= Drain + 1e-3f,
					FString::Printf(TEXT("charge: a full hold of %s drains %.2f stamina (studio %.2f/s x %d frames = %.2f)"), *ChargeMove->Id, Used,
						ChargeMove->Charge->StaminaPerSec, ChargeMove->Charge->MaxHoldFrames, Want));
			}
			else
			{
				R.Check(H.bContact && A->Attributes->GetStamina() <= 0.f && H.ChargeLevel < 0.1,
					FString::Printf(TEXT("charge: empty stamina releases the hold early (level %.3f at the hit, stamina %.2f)"), H.ChargeLevel, A->Attributes->GetStamina()));
			}
		}
	}
	return Finish();
}
