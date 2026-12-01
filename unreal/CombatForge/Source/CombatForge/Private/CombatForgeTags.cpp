#include "CombatForgeTags.h"

namespace CombatForgeTags
{
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Data_Damage, "Combat.Data.Damage", "SetByCaller: damage of a hit before attack power and defense (positive; UCFDamageExecution)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Data_Poise, "Combat.Data.Poise", "SetByCaller: poise damage of a hit (positive; UCFDamageExecution)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Data_AttackPower, "Combat.Data.AttackPower", "SetByCaller (optional): attack power of an attacker without the CombatForge attribute set");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Data_StaminaCost, "Combat.Data.StaminaCost", "SetByCaller: stamina change of a move (negative = spend)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Data_GuardStamina, "Combat.Data.GuardStamina", "SetByCaller: stamina change of a guarded hit (negative)");

	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_Attacking, "Combat.State.Attacking", "A CombatForge move is executing");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_Hitstop, "Combat.State.Hitstop", "Attacker held / slowed by hitstop this tick");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_VictimHitstop, "Combat.State.VictimHitstop", "Victim side hitstop");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_Hitstun, "Combat.State.Hitstun", "Victim hitstun (flinch / stagger)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_Blockstun, "Combat.State.Blockstun", "Victim blockstun");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_Launch, "Combat.State.Launch", "Victim launched");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_Knockdown, "Combat.State.Knockdown", "Victim knocked down");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_Guarding, "Combat.State.Guarding", "Guard raised");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_Charging, "Combat.State.Charging", "Holding a charge");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(State_PoiseBroken, "Combat.State.PoiseBroken", "Poise broken (Duel stagger): no poise damage, refilled when it ends");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Reaction_Flinch, "Combat.Reaction.Flinch", "Reacting to a hit: flinch");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Reaction_Stagger, "Combat.Reaction.Stagger", "Reacting to a hit: stagger");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Reaction_Launch, "Combat.Reaction.Launch", "Reacting to a hit: launched");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Reaction_Knockdown, "Combat.Reaction.Knockdown", "Reacting to a hit: knocked down");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Reaction_GuardBreak, "Combat.Reaction.GuardBreak", "Guard broken (Duel GUARD BREAK stagger)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(HitState_Hit, "Combat.HitState.Hit", "This execution landed a clean hit (on_hit conditions hold)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(HitState_Blocked, "Combat.HitState.Blocked", "This execution was only guarded (on_block conditions hold)");

	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Window_Startup, "Combat.Window.Startup", "CombatForge window: startup");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Window_Active, "Combat.Window.Active", "CombatForge window: active");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Window_Recovery, "Combat.Window.Recovery", "CombatForge window: recovery");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Window_DodgeCancel, "Combat.Window.DodgeCancel", "CombatForge window: dodge cancel (condition allows)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Window_AttackCancel, "Combat.Window.AttackCancel", "CombatForge window: attack cancel (condition allows)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Window_HyperArmor, "Combat.Window.HyperArmor", "CombatForge window: hyper armor");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Window_IFrame, "Combat.Window.IFrame", "CombatForge window: invulnerable");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Window_MoveCancel, "Combat.Window.MoveCancel", "CombatForge window: locomotion cancel (condition allows)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Window_JumpCancel, "Combat.Window.JumpCancel", "CombatForge window: jump cancel (condition allows)");

	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Input_Light, "Combat.Input.Light", "Combo input: light");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Input_Heavy, "Combat.Input.Heavy", "Combo input: heavy");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Input_Dodge, "Combat.Input.Dodge", "Combo input: dodge");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Input_Jump, "Combat.Input.Jump", "Combo input: jump");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Input_Parry, "Combat.Input.Parry", "Combo input: parry");

	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Event_Hit, "Combat.Event.Hit", "Gameplay event to the attacker when a CombatForge hitbox connects");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Event_StartMove, "Combat.Event.StartMove", "Gameplay event that activates UCFGameplayAbility_Move (payload: UCFMoveRequest)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Event_Reaction, "Combat.Event.Reaction", "Gameplay event to a hit fighter on every hit (Instigator = attacker, TargetTags = its Combat.Reaction.* tag)");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(Ability_Move, "Combat.Ability.Move", "UCFGameplayAbility_Move");

	UE_DEFINE_GAMEPLAY_TAG_COMMENT(GameplayCue_CameraShake, "GameplayCue.CombatForge.CameraShake", "CombatForge cue: camera shake");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(GameplayCue_SfxSwing, "GameplayCue.CombatForge.SfxSwing", "CombatForge cue: swing sound");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(GameplayCue_SfxImpact, "GameplayCue.CombatForge.SfxImpact", "CombatForge cue: impact sound");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(GameplayCue_VfxSpark, "GameplayCue.CombatForge.VfxSpark", "CombatForge cue: spark VFX");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(GameplayCue_Rumble, "GameplayCue.CombatForge.Rumble", "CombatForge cue: controller rumble");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(GameplayCue_HitFlash, "GameplayCue.CombatForge.HitFlash", "CombatForge cue: victim flash");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(GameplayCue_ScreenFlash, "GameplayCue.CombatForge.ScreenFlash", "CombatForge cue: screen flash");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(GameplayCue_FovKick, "GameplayCue.CombatForge.FovKick", "CombatForge cue: FOV kick");
	UE_DEFINE_GAMEPLAY_TAG_COMMENT(GameplayCue_SlowMo, "GameplayCue.CombatForge.SlowMo", "CombatForge cue: slow motion (the clock applies the time scale)");

	FGameplayTag WindowTag(const FString& K)
	{
		if (K == TEXT("startup")) return Window_Startup;
		if (K == TEXT("active")) return Window_Active;
		if (K == TEXT("recovery")) return Window_Recovery;
		if (K == TEXT("dodge_cancel")) return Window_DodgeCancel;
		if (K == TEXT("attack_cancel")) return Window_AttackCancel;
		if (K == TEXT("hyper_armor")) return Window_HyperArmor;
		if (K == TEXT("iframe")) return Window_IFrame;
		if (K == TEXT("move_cancel")) return Window_MoveCancel;
		if (K == TEXT("jump_cancel")) return Window_JumpCancel;
		return FGameplayTag();
	}

	FGameplayTag CueTag(const FString& K)
	{
		if (K == TEXT("camera_shake")) return GameplayCue_CameraShake;
		if (K == TEXT("sfx_swing")) return GameplayCue_SfxSwing;
		if (K == TEXT("sfx_impact")) return GameplayCue_SfxImpact;
		if (K == TEXT("vfx_spark")) return GameplayCue_VfxSpark;
		if (K == TEXT("rumble")) return GameplayCue_Rumble;
		if (K == TEXT("hit_flash")) return GameplayCue_HitFlash;
		if (K == TEXT("screen_flash")) return GameplayCue_ScreenFlash;
		if (K == TEXT("fov_kick")) return GameplayCue_FovKick;
		if (K == TEXT("slow_mo")) return GameplayCue_SlowMo;
		return FGameplayTag();
	}

	FGameplayTag InputTag(const FString& K)
	{
		if (K == TEXT("light")) return Input_Light;
		if (K == TEXT("heavy")) return Input_Heavy;
		if (K == TEXT("dodge")) return Input_Dodge;
		if (K == TEXT("jump")) return Input_Jump;
		if (K == TEXT("parry")) return Input_Parry;
		return FGameplayTag();
	}
}

FGameplayTag CombatForgeTags::ReactionTag(const FString& Reaction)
{
	if (Reaction == TEXT("flinch")) return Reaction_Flinch;
	if (Reaction == TEXT("stagger")) return Reaction_Stagger;
	if (Reaction == TEXT("launch")) return Reaction_Launch;
	if (Reaction == TEXT("knockdown")) return Reaction_Knockdown;
	if (Reaction == TEXT("guard_break")) return Reaction_GuardBreak;
	return FGameplayTag();
}
