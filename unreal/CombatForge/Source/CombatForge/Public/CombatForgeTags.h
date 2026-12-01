// Native gameplay tags of the CombatForge plugin. Defined in C++ so a project needs no ini merge for them; the names are
// the same as the pre-v3 export's DefaultGameplayTags.ini (duplicates between ini and native tags are harmless).
#pragma once

#include "NativeGameplayTags.h"

namespace CombatForgeTags
{
	// SetByCaller magnitudes. Data_Damage / Data_Poise are positive amounts read by UCFDamageExecution (see
	// UCFGameplayEffect_Hit); the stamina ones are negative changes.
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Data_Damage);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Data_Poise);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Data_AttackPower);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Data_StaminaCost);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Data_GuardStamina);

	// states (loose tags on the AbilitySystemComponent, updated every combat tick)
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_Attacking);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_Hitstop);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_VictimHitstop);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_Hitstun);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_Blockstun);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_Launch);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_Knockdown);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_Guarding);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_Charging);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(State_PoiseBroken);
	// reaction of a hit fighter while it reacts (UCombatForgeComponent::GetReactionState)
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Reaction_Flinch);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Reaction_Stagger);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Reaction_Launch);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Reaction_Knockdown);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Reaction_GuardBreak);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(HitState_Hit);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(HitState_Blocked);

	// windows (loose while open AND their condition allows the current hit state)
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Window_Startup);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Window_Active);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Window_Recovery);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Window_DodgeCancel);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Window_AttackCancel);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Window_HyperArmor);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Window_IFrame);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Window_MoveCancel);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Window_JumpCancel);

	// inputs
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Input_Light);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Input_Heavy);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Input_Dodge);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Input_Jump);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Input_Parry);

	// events
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Event_Hit);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Event_StartMove);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Event_Reaction);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(Ability_Move);

	// gameplay cues (one per CombatForge cue kind; parameters carry the cue's strength)
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(GameplayCue_CameraShake);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(GameplayCue_SfxSwing);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(GameplayCue_SfxImpact);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(GameplayCue_VfxSpark);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(GameplayCue_Rumble);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(GameplayCue_HitFlash);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(GameplayCue_ScreenFlash);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(GameplayCue_FovKick);
	COMBATFORGE_API UE_DECLARE_GAMEPLAY_TAG_EXTERN(GameplayCue_SlowMo);

	/** Window tag for a studio window type key ("attack_cancel"), or an empty tag. */
	COMBATFORGE_API FGameplayTag WindowTag(const FString& TypeKey);
	/** Gameplay cue tag for a studio cue type key ("sfx_impact"), or an empty tag. */
	COMBATFORGE_API FGameplayTag CueTag(const FString& TypeKey);
	/** Combat.Reaction.* for a reaction key ("flinch", "guard_break"), or an empty tag. */
	COMBATFORGE_API FGameplayTag ReactionTag(const FString& Reaction);
	/** Input tag for a studio input key ("light"), or an empty tag. */
	COMBATFORGE_API FGameplayTag InputTag(const FString& InputKey);
}
