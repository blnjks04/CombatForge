#include "CombatForgeAbility.h"

#include "AbilitySystemComponent.h"
#include "CombatForgeAttributes.h"
#include "CombatForgeComponent.h"
#include "CombatForgeSubsystem.h"
#include "CombatForgeTags.h"

UCFMoveRequest* UCFMoveRequest::MakeMoveRequest(UObject* Outer, const FString& InMoveId)
{
	UCFMoveRequest* R = NewObject<UCFMoveRequest>(Outer ? Outer : GetTransientPackage());
	R->MoveId = InMoveId;
	return R;
}

// ------------------------------------------------------------------------------------------------ ability

UCFGameplayAbility_Move::UCFGameplayAbility_Move()
{
	InstancingPolicy = EGameplayAbilityInstancingPolicy::InstancedPerActor;
	NetExecutionPolicy = EGameplayAbilityNetExecutionPolicy::LocalPredicted;

	FAbilityTriggerData Trigger;
	Trigger.TriggerTag = CombatForgeTags::Event_StartMove;
	Trigger.TriggerSource = EGameplayAbilityTriggerSource::GameplayEvent;
	AbilityTriggers.Add(Trigger);
}

void UCFGameplayAbility_Move::ActivateAbility(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo,
	const FGameplayAbilityActivationInfo ActivationInfo, const FGameplayEventData* TriggerEventData)
{
	FString Id = MoveId;
	if (TriggerEventData)
	{
		if (const UCFMoveRequest* Request = Cast<UCFMoveRequest>(TriggerEventData->OptionalObject)) Id = Request->MoveId;
	}
	AActor* Avatar = ActorInfo ? ActorInfo->AvatarActor.Get() : nullptr;
	UCombatForgeComponent* Fighter = Avatar ? Avatar->FindComponentByClass<UCombatForgeComponent>() : nullptr;
	const FCFMove* Move = Fighter ? Fighter->FindMove(Id) : nullptr;
	UAbilitySystemComponent* ASC = ActorInfo ? ActorInfo->AbilitySystemComponent.Get() : nullptr;
	if (!Fighter || !Move || !ASC)
	{
		EndAbility(Handle, ActorInfo, ActivationInfo, true, true);
		return;
	}
	if (bRequireStamina)
	{
		bool bFound = false;
		const float Stamina = ASC->GetGameplayAttributeValue(UCFAttributeSet::GetStaminaAttribute(), bFound);
		if (bFound && Stamina < Move->StaminaCost)
		{
			EndAbility(Handle, ActorInfo, ActivationInfo, true, true);
			return;
		}
	}
	if (!CommitAbility(Handle, ActorInfo, ActivationInfo) || !Fighter->StartMove(Id))
	{
		EndAbility(Handle, ActorInfo, ActivationInfo, true, true);
		return;
	}
	if (Move->StaminaCost > 0.f)
	{
		FGameplayEffectSpecHandle Spec = MakeOutgoingGameplayEffectSpec(UCFGameplayEffect_Stamina::StaticClass(), 1.f);
		if (Spec.IsValid())
		{
			Spec.Data->SetSetByCallerMagnitude(CombatForgeTags::Data_StaminaCost, -Move->StaminaCost);
			Spec.Data->SetSetByCallerMagnitude(CombatForgeTags::Data_GuardStamina, 0.f);
			ApplyGameplayEffectSpecToOwner(Handle, ActorInfo, ActivationInfo, Spec);
		}
	}
	BoundComponent = Fighter;
	Fighter->OnChainEnded.AddDynamic(this, &UCFGameplayAbility_Move::HandleChainEnded);
}

void UCFGameplayAbility_Move::HandleChainEnded()
{
	EndAbility(CurrentSpecHandle, CurrentActorInfo, CurrentActivationInfo, true, false);
}

void UCFGameplayAbility_Move::EndAbility(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo,
	const FGameplayAbilityActivationInfo ActivationInfo, bool bReplicateEndAbility, bool bWasCancelled)
{
	if (BoundComponent)
	{
		BoundComponent->OnChainEnded.RemoveDynamic(this, &UCFGameplayAbility_Move::HandleChainEnded);
		// Cancelled from outside (stun, death, another ability): stop the move on the clock too.
		if (bWasCancelled && BoundComponent->IsExecuting()) BoundComponent->InterruptMove();
		BoundComponent = nullptr;
	}
	Super::EndAbility(Handle, ActorInfo, ActivationInfo, bReplicateEndAbility, bWasCancelled);
}

// ------------------------------------------------------------------------------------------------ training fighter

ACFTrainingFighter::ACFTrainingFighter()
{
	AbilitySystem = CreateDefaultSubobject<UAbilitySystemComponent>(TEXT("AbilitySystem"));
	CombatForge = CreateDefaultSubobject<UCombatForgeComponent>(TEXT("CombatForge"));
}

void ACFTrainingFighter::BeginPlay()
{
	AbilitySystem->InitAbilityActorInfo(this, this);
	Attributes = NewObject<UCFAttributeSet>(this);
	AbilitySystem->AddSpawnedAttribute(Attributes);
	if (HasAuthority())
	{
		AbilitySystem->GiveAbility(FGameplayAbilitySpec(UCFGameplayAbility_Move::StaticClass(), 1));
	}
	Super::BeginPlay();
	InitAttributesFromData();
	CombatForge->OnDataReloaded.AddDynamic(this, &ACFTrainingFighter::InitAttributesFromData);
}

void ACFTrainingFighter::InitAttributesFromData()
{
	float Health = DefaultHealth;
	float Poise = 0.f;
	float Stamina = 0.f;
	float AttackPower = 100.f;
	float Defense = 0.f;
	if (const UCombatForgeSubsystem* S = UCombatForgeSubsystem::Get(this))
	{
		if (S->HasData())
		{
			const FCFCompiledData& Data = *S->GetData();
			if (CombatForge->Kind == ECFFighterKind::Enemy)
			{
				if (const FCFEnemy* E = Data.FindEnemy(CombatForge->EnemyId))
				{
					Health = E->MaxHp;
					Poise = E->MaxPoise;
					Defense = E->Defense;
				}
			}
			else
			{
				Stamina = Data.PlayerMaxStamina;
				if (CombatForge->Kind == ECFFighterKind::Player) AttackPower = Data.PlayerAttackPower;
			}
		}
	}
	AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetMaxHealthAttribute(), Health);
	AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetHealthAttribute(), Health);
	AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetMaxPoiseAttribute(), Poise);
	AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetPoiseAttribute(), Poise);
	AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetMaxStaminaAttribute(), Stamina);
	AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetStaminaAttribute(), Stamina);
	// the two stats of the studio's damage formula (UCFDamageExecution)
	AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetAttackPowerAttribute(), AttackPower);
	AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetDefenseAttribute(), Defense);
}

bool ACFTrainingFighter::TriggerMove(const FString& InMoveId)
{
	FGameplayEventData Payload;
	Payload.EventTag = CombatForgeTags::Event_StartMove;
	Payload.Instigator = this;
	Payload.Target = this;
	Payload.OptionalObject = UCFMoveRequest::MakeMoveRequest(this, InMoveId);
	return AbilitySystem->HandleGameplayEvent(Payload.EventTag, &Payload) > 0;
}
