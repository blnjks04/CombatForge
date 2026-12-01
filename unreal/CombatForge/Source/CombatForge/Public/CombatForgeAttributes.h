// GAS attributes and the instant GameplayEffects the combat clock applies (SetByCaller magnitudes).
#pragma once

#include "CoreMinimal.h"
#include "AttributeSet.h"
#include "AbilitySystemComponent.h"
#include "GameplayEffect.h"
#include "GameplayEffectExecutionCalculation.h"
#include "CombatForgeAttributes.generated.h"

#define CF_ATTRIBUTE_ACCESSORS(ClassName, PropertyName) \
	GAMEPLAYATTRIBUTE_PROPERTY_GETTER(ClassName, PropertyName) \
	GAMEPLAYATTRIBUTE_VALUE_GETTER(PropertyName) \
	GAMEPLAYATTRIBUTE_VALUE_SETTER(PropertyName) \
	GAMEPLAYATTRIBUTE_VALUE_INITTER(PropertyName)

/**
 * Health / poise / stamina of a CombatForge fighter, clamped to [0, Max] after every effect, plus the two stats of the
 * studio's damage formula (computeHitDamage, src/lib/combatMath.ts): AttackPower of the attacker (100 = x1) and Defense
 * of the victim (damage x 100 / (100 + Defense)). ACFTrainingFighter sets them from the data; a game sets its own.
 */
UCLASS()
class COMBATFORGE_API UCFAttributeSet : public UAttributeSet
{
	GENERATED_BODY()

public:
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	FGameplayAttributeData Health;
	CF_ATTRIBUTE_ACCESSORS(UCFAttributeSet, Health)

	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	FGameplayAttributeData MaxHealth;
	CF_ATTRIBUTE_ACCESSORS(UCFAttributeSet, MaxHealth)

	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	FGameplayAttributeData Poise;
	CF_ATTRIBUTE_ACCESSORS(UCFAttributeSet, Poise)

	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	FGameplayAttributeData MaxPoise;
	CF_ATTRIBUTE_ACCESSORS(UCFAttributeSet, MaxPoise)

	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	FGameplayAttributeData Stamina;
	CF_ATTRIBUTE_ACCESSORS(UCFAttributeSet, Stamina)

	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	FGameplayAttributeData MaxStamina;
	CF_ATTRIBUTE_ACCESSORS(UCFAttributeSet, MaxStamina)

	/** Attack power of this fighter's hits, percent (player.attackPower; 100 = the authored damage). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	FGameplayAttributeData AttackPower = 100.f;
	CF_ATTRIBUTE_ACCESSORS(UCFAttributeSet, AttackPower)

	/** Defense against hits (enemy.defense): damage x 100 / (100 + Defense). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge")
	FGameplayAttributeData Defense;
	CF_ATTRIBUTE_ACCESSORS(UCFAttributeSet, Defense)

	virtual void PostGameplayEffectExecute(const struct FGameplayEffectModCallbackData& Data) override;
};

/**
 * The studio's hit damage (computeHitDamage / computeHitPoise, src/lib/combatMath.ts) as a GAS execution:
 *   Health -= SetByCaller(Combat.Data.Damage) x Source.AttackPower / 100 x 100 / (100 + Target.Defense)
 *   Poise  -= SetByCaller(Combat.Data.Poise)
 * Data.Damage is baseDamage x hitbox damageMultiplier with the charge scale, the weak-point multiplier and the guard's chip
 * already applied (UCombatForgeComponent::ApplyHitEffects). An attacker without UCFAttributeSet counts as AttackPower 100,
 * or SetByCaller(Combat.Data.AttackPower) when set; a victim without it has Defense 0. Replace the effect
 * (UCombatForgeComponent::HitEffectClass) to run your own damage pipeline on the same SetByCaller magnitudes.
 */
UCLASS()
class COMBATFORGE_API UCFDamageExecution : public UGameplayEffectExecutionCalculation
{
	GENERATED_BODY()

public:
	UCFDamageExecution();
	virtual void Execute_Implementation(const FGameplayEffectCustomExecutionParameters& Params, FGameplayEffectCustomExecutionOutput& Out) const override;

	/** The formula alone (also used by the tests): damage after attack power and defense. */
	static float FinalDamage(float RawDamage, float AttackPower, float Defense);
};

/** Instant: runs UCFDamageExecution (health and poise of a hit). */
UCLASS()
class COMBATFORGE_API UCFGameplayEffect_Hit : public UGameplayEffect
{
	GENERATED_BODY()

public:
	UCFGameplayEffect_Hit();
};

/** Instant: Stamina += SetByCaller(Combat.Data.StaminaCost) + SetByCaller(Combat.Data.GuardStamina). Pass negative values. */
UCLASS()
class COMBATFORGE_API UCFGameplayEffect_Stamina : public UGameplayEffect
{
	GENERATED_BODY()

public:
	UCFGameplayEffect_Stamina();
};
