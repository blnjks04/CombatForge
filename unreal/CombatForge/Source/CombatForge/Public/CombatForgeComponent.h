// A CombatForge fighter: registers its actor with the world's combat clock and turns the clock's output into engine state:
// montage position (the montage follows the clock frame by frame, hitstop included), root motion, loose gameplay tags,
// GameplayEffects on contact, GameplayCues and Blueprint events.
#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "GameplayTagContainer.h"
#include "CombatForgeSim.h"
#include "CombatForgeTargeting.h"
#include "CombatForgeComponent.generated.h"

class UAbilitySystemComponent;
class UGameplayEffect;
class UAnimMontage;
class UMaterialInterface;
class USkeletalMeshComponent;

UENUM(BlueprintType)
enum class ECFFighterKind : uint8
{
	/** Uses the player's hurtboxes and guard settings. */
	Player,
	/** Uses EnemyId's hurtboxes. */
	Enemy,
	/** Scenario dummy: no get-up after a launch / knockdown. */
	Dummy,
};

/** A cue the clock fired (feel parameters already scaled by the project's feel options where the studio does it). */
USTRUCT(BlueprintType)
struct COMBATFORGE_API FCFCueInfo
{
	GENERATED_BODY()

	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FString CueId;
	/** Studio key, e.g. "sfx_impact". */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FString Type;
	/** "frame" | "on_hit" | "on_block" | "on_whiff" */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FString Trigger;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FGameplayTag GameplayCueTag;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FString MoveId;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float Intensity = 0.f;
	/** Seconds of real time; 0 = instantaneous. */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float DurationSeconds = 0.f;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float Pitch = 1.f;
	/** slow_mo only: effective time scale (the clock already applies it). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float TimeScale = 1.f;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float FovDeg = 0.f;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FLinearColor Color = FLinearColor::White;
	/** Which project feel scale the game should apply: "flash" | "rumble" | "shake" | "slowMo" | "". */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FString FeelScale;
	/** Last victim this execution hit (on_hit / on_block cues), else null. */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") TObjectPtr<AActor> Victim = nullptr;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") int64 Tick = 0;
};

/**
 * A hit fighter's reaction, for an anim Blueprint (pick flinch / stagger / launch / knockdown) or a game's own presentation.
 * Same values as the studio's FeelTick victim (src/lib/feelTimeline.ts).
 */
USTRUCT(BlueprintType)
struct COMBATFORGE_API FCFReactionState
{
	GENERATED_BODY()

	/** flinch | stagger | launch | knockdown | none (authored), legacy (no reaction authored), guard_break; None before any hit. */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FName Reaction;
	/** idle | hitstop | hitstun | blockstun | launch | knockdown */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FName Phase = TEXT("idle");
	/** 0..1 progress of the current hitstop / stun phase (1 when idle). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float PhaseProgress = 1.f;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") bool bBlocked = false;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") bool bGuardBreak = false;
	/** Knockback (X / Y, world) and launch height (Z) since the first hit, cm. */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FVector OffsetCm = FVector::ZeroVector;
	/** Victim hit shake (cm, world axes). */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FVector ShakeCm = FVector::ZeroVector;
	/** 0..1 hit flash and its color. */
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") float HitFlash = 0.f;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") FLinearColor HitFlashColor = FLinearColor::White;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") TObjectPtr<AActor> Attacker = nullptr;
	UPROPERTY(BlueprintReadOnly, Category = "CombatForge") int64 ContactTick = -1;
};

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FCFOnReaction, const FCFReactionState&, State);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FCFOnHitFlash, float, Value, FLinearColor, Color);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_ThreeParams(FCFOnMoveStarted, const FString&, MoveId, int32, Exec, const FString&, FromLinkId);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_ThreeParams(FCFOnMoveEnded, const FString&, MoveId, int32, Exec, const FString&, Reason);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_FiveParams(FCFOnContact, AActor*, Other, const FString&, MoveId, const FString&, HitboxId, bool, bBlocked, const FString&, Reaction);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FCFOnCue, const FCFCueInfo&, Cue);
DECLARE_DYNAMIC_MULTICAST_DELEGATE(FCFOnFighterEvent);

UCLASS(ClassGroup = (CombatForge), meta = (BlueprintSpawnableComponent))
class COMBATFORGE_API UCombatForgeComponent : public UActorComponent
{
	GENERATED_BODY()

public:
	UCombatForgeComponent();

	/** Trace actor id ("player", "dummy", ...). Empty = the owner's name. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	FString FighterId;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	ECFFighterKind Kind = ECFFighterKind::Player;

	/** Enemy profile id (Kind = Enemy). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	FString EnemyId;

	/** Weapon whose root moves PressInput starts from idle. Empty = the first weapon. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	FString WeaponId;

	/** Move started by PressInput from idle, per input key ("light", "heavy", ...). Unset light = the weapon's first root move. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	TMap<FName, FString> RootMoveByInput;

	/** Fighters on the same team never hit each other. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	int32 Team = 0;

	/** Montage per move id; moves not listed load the data's montage path. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	TMap<FString, TObjectPtr<UAnimMontage>> MontageOverrides;

	/** Drive the montage position from the clock (the montage is paused and scrubbed every tick). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	bool bDriveMontage = true;

	/** Apply the data's root motion curve to the actor (swept), in place of montage root motion. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	bool bApplyRootMotion = true;

	/** Test this fighter's hitboxes against the other fighters' hurtboxes (analytic volumes) on every new move frame. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	bool bGeometryContacts = true;

	/** Apply UCFGameplayEffect_Hit / _Stamina to the victim's AbilitySystemComponent on contact. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	bool bApplyHitEffects = true;

	/** Execute GameplayCue.CombatForge.* on the owner's AbilitySystemComponent when a cue fires. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	bool bExecuteGameplayCues = true;

	/** Get-up ticks after launch / knockdown. -1 = 0 for Dummy, else the Duel default (data.duel.knockdownGetupFrames). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge")
	int32 GetupTicksOverride = -1;

	// ---- presentation defaults (each can be switched off; override the Apply* functions or bind the events to replace it)

	/** When hit: move the actor by the clock's knockback (swept) and launch arc (a Character flies while airborne). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	bool bApplyKnockback = true;

	/** Offset the mesh by the victim hit shake (during its hitstop) and the attacker shake (during the attacker's stop). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	bool bApplyHitShake = true;

	/** Hit flash: sets HitFlashParameter / HitFlashColorParameter on the mesh's materials and shows HitFlashOverlay. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	bool bApplyHitFlash = true;

	/** Scalar material parameter set to the flash 0..1 (for materials that have it). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	FName HitFlashParameter = TEXT("CF_HitFlash");

	/** Vector material parameter set to the flash color. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	FName HitFlashColorParameter = TEXT("CF_HitFlashColor");

	/**
	 * Overlay material shown while the flash is on, so it works with no art: an instance of it gets
	 * HitFlashOverlayColorParameter = color x flash. Default: the engine's additive /Engine/EngineMaterials/EmissiveMeshMaterial.
	 * Null = no overlay.
	 */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	TObjectPtr<UMaterialInterface> HitFlashOverlay;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	FName HitFlashOverlayColorParameter = TEXT("Color");

	/** Blend into a linked move's montage over the link's blendFrames (blend-in and the previous montage's blend-out). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	bool bApplyLinkBlend = true;

	/**
	 * Move targeting in the world (lib/targeting, CombatForgeTargeting.h): toward the nearest opponent's root at the move
	 * start, turn until trackUntilFrame at the turn rate, and warp the forward root motion.
	 */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	bool bApplyTargeting = true;

	/**
	 * A move entered through a combo link without targeting turns to face the nearest opponent at its start (the Duel's
	 * auto lock-on; geometry scenario convention G6 / G11). A fresh move start never turns. Off = keep the carried facing.
	 */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	bool bLockOnAtLink = false;

	/** Scale damage / poise by the charge level (move.charge damageScaleMax / poiseScaleMax), like the Duel. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Presentation")
	bool bApplyChargeScale = true;

	// ---- damage and resources: the studio's numbers (computeHitDamage / computeHitPoise, the Duel's guard, regeneration
	// and poise break). Replace the effects or switch the parts off to run your own pipeline.

	/**
	 * Applied to the victim on contact with SetByCaller Combat.Data.Damage (baseDamage x hitbox damageMultiplier x charge x
	 * weak point x chip, before attack power and defense) and Combat.Data.Poise. Default UCFGameplayEffect_Hit, whose
	 * UCFDamageExecution applies the attacker's AttackPower and the victim's Defense attributes.
	 */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Damage")
	TSubclassOf<UGameplayEffect> HitEffectClass;

	/** Applied to a guarding victim with SetByCaller Combat.Data.GuardStamina (negative). Default UCFGameplayEffect_Stamina. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Damage")
	TSubclassOf<UGameplayEffect> GuardStaminaEffectClass;

	/** Multiply the damage by the hurtbox that was hit (enemy weak points, damageMultiplier), like the Duel. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Damage")
	bool bApplyWeakPoints = true;

	/**
	 * Duel regeneration, per clock tick: a Player regains player.staminaRegenPerSec once staminaRegenDelaySec passed since
	 * its stamina last went down; an Enemy regains its poiseRegenPerSec once PoiseRegenDelayTicks passed since its last
	 * poise damage (not while poise-broken).
	 */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Damage")
	bool bApplyRegeneration = true;

	/**
	 * Duel poise break: poise reaching 0 (MaxPoise > 0) breaks it for PoiseBreakTicks (tag Combat.State.PoiseBroken,
	 * OnPoiseBroken, no poise damage meanwhile), then poise refills. The stagger itself is left to the game (no enemy AI).
	 */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Damage")
	bool bApplyPoiseBreak = true;

	/** Holding a charge drains move.charge.staminaPerSec; the charge is released when stamina runs out (Duel). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "CombatForge|Damage")
	bool bApplyChargeStamina = true;

	/** duelEngine.ts STAGGER_FRAMES and POISE_REGEN_DELAY_FRAMES (checked against the studio by the damage test). */
	static constexpr int32 PoiseBreakTicks = 100;
	static constexpr int32 PoiseRegenDelayTicks = 60;

	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnFighterEvent OnPoiseBroken;
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnFighterEvent OnPoiseRecovered;

	UFUNCTION(BlueprintPure, Category = "CombatForge")
	bool IsPoiseBroken() const { return bPoiseBroken; }

	/** Every hit this fighter receives (contact tick): the reaction to play. */
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnReaction OnReactionStarted;
	/** The hit flash changed (fires every tick it moves, and once at 0). */
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnHitFlash OnHitFlash;

	/** Current reaction state (also as tags Combat.Reaction.* while reacting). */
	UFUNCTION(BlueprintPure, Category = "CombatForge")
	FCFReactionState GetReactionState() const { return Reaction; }

	/** The clock's presentation of this fighter on the last tick (C++). */
	const FCFPresentationView& GetPresentation() const { return LastPresentation; }

	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnMoveStarted OnMoveStarted;
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnMoveEnded OnMoveEnded;
	/** Every move of a chain ended (the fighter is no longer executing). */
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnFighterEvent OnChainEnded;
	/** This fighter's hitbox connected. */
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnContact OnContact;
	/** This fighter was hit. */
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnContact OnHitReceived;
	/** This fighter can act again after a hit (end of hitstun / blockstun). */
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnFighterEvent OnActionable;
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnCue OnCue;
	/** Fires for every data reload (hot reload / CombatForge.Reload). */
	UPROPERTY(BlueprintAssignable, Category = "CombatForge") FCFOnFighterEvent OnDataReloaded;

	/** Starts a move on the next combat tick. False when busy or unknown. */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	bool StartMove(const FString& MoveId);

	/**
	 * A combo input. While a move runs it requests the matching link (taken on the first tick its window allows, kept for
	 * the move's input buffer); while idle it starts the root move for the input. Direction: "any", "neutral",
	 * "forward", "back", "left", "right".
	 */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	bool PressInput(FName Input, const FString& Direction = TEXT("any"));

	/** Requests a specific link of the current move (no buffer expiry). */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	bool RequestLink(const FString& LinkId);

	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void InterruptMove();

	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void SetGuarding(bool bGuarding);

	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void SetChargeHeld(bool bHeld);

	/** Executing a move (the visible clock, not the trailing cue clock). */
	UFUNCTION(BlueprintPure, Category = "CombatForge")
	bool IsExecuting() const { return bExecutingNow; }

	/** In hitstop / hitstun / blockstun / launch / knockdown as a victim. */
	UFUNCTION(BlueprintPure, Category = "CombatForge")
	bool IsReacting() const { return LastView.VictimPhase != TEXT("idle"); }

	UFUNCTION(BlueprintPure, Category = "CombatForge")
	FString GetCurrentMoveId() const { return LastView.Move ? LastView.Move->Id : FString(); }

	UFUNCTION(BlueprintPure, Category = "CombatForge")
	float GetMoveFrame() const { return (float)LastView.Frame; }

	UFUNCTION(BlueprintPure, Category = "CombatForge")
	int32 GetExec() const { return LastView.Exec; }

	UFUNCTION(BlueprintPure, Category = "CombatForge")
	FString GetFighterId() const;

	UFUNCTION(BlueprintPure, Category = "CombatForge")
	int32 GetFighterIndex() const { return FighterIndex; }

	/** The owner's AbilitySystemComponent (IAbilitySystemInterface or a component), may be null. */
	UAbilitySystemComponent* GetAbilitySystem() const;

	/** The compiled move (null when unknown or no data). */
	const FCFMove* FindMove(const FString& MoveId) const;

	// called by UCombatForgeSubsystem
	int32 ResolveGetupTicks(const FCFCompiledData& Data) const;
	FTransform GetCombatRootTransform() const;
	/**
	 * Root (feet, yaw) at move frame `Frame` of the current execution as the clock places it: the actor's root moved by the
	 * root motion / targeting still to come up to that frame (chain carry and lock-on of a hand-over included). The geometry
	 * contacts of a frame test this, so a frame is tested where it is shown (G5), not where the previous tick left the actor.
	 */
	FTransform GetClockRootTransform(int32 Frame) const;
	/** Root on the tick being stepped: the actor plus the hit-reaction displacement the presentation applies this tick (G13). */
	FTransform GetClockVictimRootTransform() const;
	FTransform GetVolumeTransform(const FCFVolume& Volume, const FTransform& Root) const;
	TArray<FCFVolume> GetHurtboxes(const FCFCompiledData& Data) const;
	bool CanBeHitBy(const UCombatForgeComponent* Attacker) const;
	void ApplyClockView(const FCFFighterView& View, int64 Tick);
	void HandleClockEvent(const FCFTraceEvent& Event);
	void HandleVictimEvent(const FCFTraceEvent& Event, UCombatForgeComponent* Attacker);
	void PostClockTick();
	void HandleDataReloaded();
	/** Called by the subsystem after every tick with the clock's presentation of this fighter. */
	void ApplyClockPresentation(const FCFPresentationView& Presentation);

protected:
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

	// Replaceable defaults (override in a subclass; each is skipped when its bApply* flag is off).
	/** Moves the actor by `DeltaCm` (knockback / launch, world). */
	virtual void ApplyKnockbackDelta(const FVector& DeltaCm, bool bAirborne);
	/** Places the mesh at its rest offset plus `ShakeCm` (world axes). */
	virtual void ApplyHitShake(const FVector& ShakeCm);
	/** Shows the hit flash `Value` 0..1 in `Color`. */
	virtual void ApplyHitFlash(float Value, const FLinearColor& Color);

private:
	class UCombatForgeSubsystem* GetSubsystem() const;
	USkeletalMeshComponent* GetMesh() const;
	UAnimMontage* ResolveMontage(const FCFMove& Move);
	void UpdateMontage(const FCFFighterView& View);
	void UpdateRootMotion(const FCFFighterView& View);
	void UpdateTags(const FCFFighterView& View);
	void ApplyHitEffects(const FCFTraceEvent& Event, UCombatForgeComponent* Victim);
	void UpdateResources();

	// resources (regeneration, poise break, charge stamina)
	float SeenStamina = -1.f;
	float SeenPoise = -1.f;
	int64 LastSpendTick = MIN_int64 / 2;
	int64 LastPoiseHitTick = MIN_int64 / 2;
	bool bPoiseBroken = false;
	int64 PoiseBrokenUntil = 0;
	double SeenChargeLevel = 0.0;

	int32 FighterIndex = INDEX_NONE;
	FCFFighterView LastView;
	int64 LastTick = -1;
	bool bExecutingNow = false;
	bool bWasExecuting = false;

	// montage
	UPROPERTY(Transient)
	TObjectPtr<UAnimMontage> PlayingMontage;
	UPROPERTY(Transient)
	TMap<FString, TObjectPtr<UAnimMontage>> MontageCache;
	int32 MontageExec = INDEX_NONE;

	// root motion and targeting of the current execution (CombatForgeTargeting.h). Mutable: the clock's contact / facing
	// queries resolve a new execution mid-step, before ApplyClockView sees it.
	struct FRootTrack
	{
		int32 Exec = INDEX_NONE;
		const FCFMove* Move = nullptr;
		FCFTargetedRootMotion Motion;
		/** Facing at the move start: the samples are in that frame-0 space. */
		double AnchorYaw = 0.0;
		/** World feet / yaw that correspond to the sample `Applied` (re-read after every application). */
		FVector Base = FVector::ZeroVector;
		double BaseYaw = 0.0;
		FVector Applied = FVector::ZeroVector;
		/** The actor still has to be put on Base / BaseYaw (chain carry or lock-on of a hand-over). */
		bool bPendingAnchor = false;
		/** Root motion, targeting or a lock-on to apply. */
		bool bActive = false;
	};
	mutable FRootTrack RootTrack;
	const FRootTrack& ResolveRootTrack(const FCFFighterView& View) const;
	/** (X, Y, yaw) of the current execution at a move frame (no further than the targeting integrator can go forward). */
	FVector RootSampleAt(double Frame) const;

	// tags
	FGameplayTagContainer AppliedTags;

	// last victim per exec (on_hit cues)
	TWeakObjectPtr<AActor> LastVictim;

	// presentation
	FCFPresentationView LastPresentation;
	FCFReactionState Reaction;
	FGameplayTag AppliedReactionTag;
	FVector AppliedOffset = FVector::ZeroVector;
	FVector AppliedShakeLocal = FVector::ZeroVector;
	bool bAirborne = false;
	uint8 SavedMovementMode = 0;
	float AppliedFlash = 0.f;
	FLinearColor AppliedFlashColor = FLinearColor::White;
	UPROPERTY(Transient)
	TObjectPtr<class UMaterialInstanceDynamic> FlashOverlayInstance;
	UPROPERTY(Transient)
	TObjectPtr<UMaterialInterface> SavedOverlay;
	int32 BlendFromExec = INDEX_NONE;
	float PendingBlendSeconds = -1.f;
};
