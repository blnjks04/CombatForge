#include "CombatForgeAttributes.h"

#include "CombatForgeTags.h"
#include "AbilitySystemComponent.h"
#include "GameplayEffectExtension.h"

void UCFAttributeSet::PostGameplayEffectExecute(const FGameplayEffectModCallbackData& Data)
{
	Super::PostGameplayEffectExecute(Data);
	SetHealth(FMath::Clamp(GetHealth(), 0.f, FMath::Max(0.f, GetMaxHealth())));
	SetPoise(FMath::Clamp(GetPoise(), 0.f, FMath::Max(0.f, GetMaxPoise())));
	SetStamina(FMath::Clamp(GetStamina(), 0.f, FMath::Max(0.f, GetMaxStamina())));
}

namespace
{
	FGameplayModifierInfo SetByCallerModifier(const FGameplayAttribute& Attribute, const FGameplayTag& Tag)
	{
		FGameplayModifierInfo Mod;
		Mod.Attribute = Attribute;
		Mod.ModifierOp = EGameplayModOp::Additive;
		FSetByCallerFloat SetByCaller;
		SetByCaller.DataTag = Tag;
		Mod.ModifierMagnitude = FGameplayEffectModifierMagnitude(SetByCaller);
		return Mod;
	}
}

// ------------------------------------------------------------------------------------------------ damage execution

namespace
{
	struct FCFDamageCaptures
	{
		FGameplayEffectAttributeCaptureDefinition AttackPower;
		FGameplayEffectAttributeCaptureDefinition Defense;

		FCFDamageCaptures()
			: AttackPower(UCFAttributeSet::GetAttackPowerAttribute(), EGameplayEffectAttributeCaptureSource::Source, false)
			, Defense(UCFAttributeSet::GetDefenseAttribute(), EGameplayEffectAttributeCaptureSource::Target, false)
		{
		}
	};

	const FCFDamageCaptures& DamageCaptures()
	{
		static const FCFDamageCaptures Captures;
		return Captures;
	}
}

UCFDamageExecution::UCFDamageExecution()
{
	RelevantAttributesToCapture.Add(DamageCaptures().AttackPower);
	RelevantAttributesToCapture.Add(DamageCaptures().Defense);
}

float UCFDamageExecution::FinalDamage(float RawDamage, float AttackPower, float Defense)
{
	// combatMath.ts: raw x attackScale (max(0, attackPower) / 100) x defenseScale (100 / (100 + max(0, defense))), never < 0
	const double Raw = (double)RawDamage * FMath::Max(0.0, (double)AttackPower) / 100.0;
	return (float)FMath::Max(0.0, Raw * 100.0 / (100.0 + FMath::Max(0.0, (double)Defense)));
}

void UCFDamageExecution::Execute_Implementation(const FGameplayEffectCustomExecutionParameters& Params, FGameplayEffectCustomExecutionOutput& Out) const
{
	const FGameplayEffectSpec& Spec = Params.GetOwningSpec();
	FAggregatorEvaluateParameters Eval;
	Eval.SourceTags = Spec.CapturedSourceTags.GetAggregatedTags();
	Eval.TargetTags = Spec.CapturedTargetTags.GetAggregatedTags();

	// a missing attribute set would capture 0: attack power 100 (or the SetByCaller), defense 0
	float AttackPower = Spec.GetSetByCallerMagnitude(CombatForgeTags::Data_AttackPower, false, -1.f);
	if (AttackPower < 0.f)
	{
		const UAbilitySystemComponent* Source = Params.GetSourceAbilitySystemComponent();
		AttackPower = 100.f;
		if (Source && Source->HasAttributeSetForAttribute(UCFAttributeSet::GetAttackPowerAttribute()))
		{
			Params.AttemptCalculateCapturedAttributeMagnitude(DamageCaptures().AttackPower, Eval, AttackPower);
		}
	}
	float Defense = 0.f;
	const UAbilitySystemComponent* Target = Params.GetTargetAbilitySystemComponent();
	if (Target && Target->HasAttributeSetForAttribute(UCFAttributeSet::GetDefenseAttribute()))
	{
		Params.AttemptCalculateCapturedAttributeMagnitude(DamageCaptures().Defense, Eval, Defense);
	}

	const float Damage = FinalDamage(FMath::Max(0.f, Spec.GetSetByCallerMagnitude(CombatForgeTags::Data_Damage, false, 0.f)), AttackPower, Defense);
	const float Poise = FMath::Max(0.f, Spec.GetSetByCallerMagnitude(CombatForgeTags::Data_Poise, false, 0.f));
	if (Damage > 0.f) Out.AddOutputModifier(FGameplayModifierEvaluatedData(UCFAttributeSet::GetHealthAttribute(), EGameplayModOp::Additive, -Damage));
	if (Poise > 0.f) Out.AddOutputModifier(FGameplayModifierEvaluatedData(UCFAttributeSet::GetPoiseAttribute(), EGameplayModOp::Additive, -Poise));
}

UCFGameplayEffect_Hit::UCFGameplayEffect_Hit()
{
	DurationPolicy = EGameplayEffectDurationType::Instant;
	FGameplayEffectExecutionDefinition Exec;
	Exec.CalculationClass = UCFDamageExecution::StaticClass();
	Executions.Add(Exec);
}

UCFGameplayEffect_Stamina::UCFGameplayEffect_Stamina()
{
	DurationPolicy = EGameplayEffectDurationType::Instant;
	Modifiers.Add(SetByCallerModifier(UCFAttributeSet::GetStaminaAttribute(), CombatForgeTags::Data_StaminaCost));
	Modifiers.Add(SetByCallerModifier(UCFAttributeSet::GetStaminaAttribute(), CombatForgeTags::Data_GuardStamina));
}
