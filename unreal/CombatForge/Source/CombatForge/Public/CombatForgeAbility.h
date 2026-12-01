// GAS entry points: an ability that runs one CombatForge move chain, its event payload, and a ready-made training fighter.
#pragma once

#include "CoreMinimal.h"
#include "Abilities/GameplayAbility.h"
#include "AbilitySystemInterface.h"
#include "GameFramework/Character.h"
#include "CombatForgeAbility.generated.h"

class UCombatForgeComponent;
class UCFAttributeSet;

/** Payload of Combat.Event.StartMove (FGameplayEventData::OptionalObject). */
UCLASS(BlueprintType)
class COMBATFORGE_API UCFMoveRequest : public UObject
{
	GENERATED_BODY()

public:
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "CombatForge")
	FString MoveId;

	UFUNCTION(BlueprintCallable, Category = "CombatForge", meta = (DefaultToSelf = "Outer"))
	static UCFMoveRequest* MakeMoveRequest(UObject* Outer, const FString& InMoveId);
};

/**
 * Runs a CombatForge move on the owner's UCombatForgeComponent and stays active until the chain ends (links taken
 * during the move keep it alive). Activated directly (MoveId) or by the gameplay event Combat.Event.StartMove with a
 * UCFMoveRequest payload. Commits the move's stamina cost through UCFGameplayEffect_Stamina.
 */
UCLASS()
class COMBATFORGE_API UCFGameplayAbility_Move : public UGameplayAbility
{
	GENERATED_BODY()

public:
	UCFGameplayAbility_Move();

	/** Move used when activated without a UCFMoveRequest payload. */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge")
	FString MoveId;

	/** Refuse to start when the fighter's Stamina is below the move's cost (needs UCFAttributeSet). */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "CombatForge")
	bool bRequireStamina = false;

	virtual void ActivateAbility(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo,
		const FGameplayAbilityActivationInfo ActivationInfo, const FGameplayEventData* TriggerEventData) override;
	virtual void EndAbility(const FGameplayAbilitySpecHandle Handle, const FGameplayAbilityActorInfo* ActorInfo,
		const FGameplayAbilityActivationInfo ActivationInfo, bool bReplicateEndAbility, bool bWasCancelled) override;

private:
	UFUNCTION()
	void HandleChainEnded();

	UPROPERTY(Transient)
	TObjectPtr<UCombatForgeComponent> BoundComponent;
};

/**
 * A character with an AbilitySystemComponent, UCFAttributeSet and UCombatForgeComponent, initialized from the compiled
 * data (player stamina / enemy HP and poise). Drop two in a level to try a moveset, or subclass it.
 */
UCLASS()
class COMBATFORGE_API ACFTrainingFighter : public ACharacter, public IAbilitySystemInterface
{
	GENERATED_BODY()

public:
	ACFTrainingFighter();

	virtual UAbilitySystemComponent* GetAbilitySystemComponent() const override { return AbilitySystem; }

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "CombatForge")
	TObjectPtr<UAbilitySystemComponent> AbilitySystem;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "CombatForge")
	TObjectPtr<UCombatForgeComponent> CombatForge;

	UPROPERTY(Transient, BlueprintReadOnly, Category = "CombatForge")
	TObjectPtr<UCFAttributeSet> Attributes;

	/** Health when the data has no value for this fighter (the player has no HP in the studio). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	float DefaultHealth = 1000.f;

	/** Activates UCFGameplayAbility_Move for `MoveId` through the gameplay event. */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	bool TriggerMove(const FString& MoveId);

	/** Re-reads the attribute maxima from the data (after a reload). */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void InitAttributesFromData();

protected:
	virtual void BeginPlay() override;
};
