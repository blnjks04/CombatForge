// CombatForge compiled data (format combatforge.ue.v1), as plain C++ structs.
//
// The studio (src/features/exporters/ueData.ts) resolves every number before it writes the file; this side only reads.
// Units: frames / ticks are 60 Hz integers, distances are centimeters in the character's root space (X forward,
// Y right, Z up), rotations are FRotator degrees. See ueData.ts for the meaning of every field.
#pragma once

#include "CoreMinimal.h"

/** Hit state of one move execution (ARCHITECTURE 11.2): nothing connected, a clean hit, or only guarded hits. */
enum class ECFHitState : uint8
{
	None = 0,
	Hit = 1,
	Blocked = 2,
};

enum class ECFCondition : uint8
{
	Always,
	OnHit,
	OnWhiff,
	OnBlock,
};

enum class ECFCueTrigger : uint8
{
	Frame,
	OnHit,
	OnWhiff,
	OnBlock,
};

enum class ECFShape : uint8
{
	Sphere,
	Capsule,
	Box,
};

/** Hit volume or hurt volume in UE space. */
struct COMBATFORGE_API FCFVolume
{
	FString Id;
	FString Name;
	ECFShape Shape = ECFShape::Capsule;
	/** Bone / socket name; empty = the character's root. */
	FName Socket;
	FVector Offset = FVector::ZeroVector;
	FRotator Rotation = FRotator::ZeroRotator;
	float RadiusCm = 0.f;
	/** UE capsule half height (includes the hemispheres). */
	float HalfHeightCm = 0.f;
	FVector BoxExtentCm = FVector::ZeroVector;
	float DamageMultiplier = 1.f;
};

struct COMBATFORGE_API FCFHitbox : public FCFVolume
{
	int32 StartFrame = 0;
	int32 EndFrame = 0;
	float PoiseMultiplier = 1.f;
	/** Before the victim's defense. */
	float Damage = 0.f;
	float Poise = 0.f;
};

struct COMBATFORGE_API FCFWindow
{
	FString Id;
	/** Studio key, e.g. "attack_cancel". */
	FString Type;
	FString TypeName;
	FName Tag;
	int32 StartFrame = 0;
	int32 EndFrame = 0;
	ECFCondition Condition = ECFCondition::Always;
};

/** `getLinkWindow` result for one hit state. */
struct COMBATFORGE_API FCFLinkRange
{
	bool bBlocked = false;
	/** "link_condition" | "window_condition" when blocked. */
	FString BlockedReason;
	int32 StartFrame = 0;
	int32 EndFrame = 0;
	bool bAtMoveEnd = false;
};

struct COMBATFORGE_API FCFLink
{
	FString Id;
	FString TargetMoveId;
	FString TargetRow;
	/** "light" | "heavy" | "dodge" | "jump" | "parry" */
	FString Input;
	FName InputTag;
	/** "any" | "neutral" | "forward" | "back" | "left" | "right" */
	FString Direction;
	ECFCondition Condition = ECFCondition::Always;
	int32 BlendFrames = 0;
	int32 CancelFrame = INDEX_NONE;
	/** Indexed by ECFHitState. */
	FCFLinkRange Windows[3];

	const FCFLinkRange& WindowFor(ECFHitState State) const { return Windows[(int32)State]; }
	/** `canTakeLinkAt(source, link, frame, hitState)`. */
	bool CanTakeAt(int32 Frame, ECFHitState State) const
	{
		const FCFLinkRange& R = WindowFor(State);
		return !R.bBlocked && Frame >= R.StartFrame && Frame <= R.EndFrame;
	}
};

struct COMBATFORGE_API FCFCue
{
	FString Id;
	/** Studio key, e.g. "sfx_impact". */
	FString Type;
	FString TypeName;
	FName Tag;
	FName GameplayCueTag;
	ECFCueTrigger Trigger = ECFCueTrigger::Frame;
	FString TriggerName;
	int32 Frame = 0;
	int32 DelayFrames = 0;
	/** on_hit / on_block filter; empty = any hitbox. */
	FString HitboxId;
	bool bCanFire = true;
	float Intensity = 0.f;
	/** Real ticks; INDEX_NONE = instantaneous. */
	int32 DurationTicks = INDEX_NONE;
	float Pitch = 1.f;
	/** slow_mo: authored and effective (after FeelOptions.slowMoScale) time scale; 1 otherwise. */
	double TimeScale = 1.0;
	double EffectiveTimeScale = 1.0;
	float FovDeg = 0.f;
	FLinearColor Color = FLinearColor::White;
	/** "flash" | "rumble" | "shake" | "slowMo" | "" */
	FString FeelScale;

	bool IsSlowMo() const { return Type == TEXT("slow_mo"); }
};

struct COMBATFORGE_API FCFHitstop
{
	bool bAuthored = false;
	double BaseAttackerFrames = 0.0;
	double BaseVictimFrames = 0.0;
	double Scale = 1.0;
	/** N_a / N_v after the project's hitstopScale (ticks). */
	int32 AttackerTicks = 0;
	int32 VictimTicks = 0;
	bool bSlow = false;
	double SlowScale = 0.1;
	float VictimShakeCm = 0.f;
	float AttackerShakeCm = 0.f;
};

struct COMBATFORGE_API FCFReaction
{
	/** "none" | "flinch" | "stagger" | "launch" | "knockdown" */
	FString Type;
	int32 HitstunFrames = 0;
	int32 BlockstunFrames = 0;
	float KnockbackCm = 0.f;
	int32 KnockbackFrames = 1;
	FString KnockbackEasing;
	float LaunchHeightCm = 0.f;
	float GuardStaminaDamage = 0.f;
};

struct COMBATFORGE_API FCFContactSpec
{
	int32 Frame = 0;
	FString HitboxId;
};

struct COMBATFORGE_API FCFCharge
{
	int32 HoldFrame = 0;
	int32 MaxHoldFrames = 0;
	float DamageScaleMax = 1.f;
	float PoiseScaleMax = 1.f;
	float StaminaPerSec = 0.f;
};

struct COMBATFORGE_API FCFWarp
{
	int32 StartFrame = 0;
	int32 EndFrame = 0;
	float MaxCm = 0.f;
	float StopDistanceCm = 0.f;
	float AuthoredForwardCm = 0.f;
};

/** One authored root-motion segment (the compiled `rootMotion`, UE axes): what lib/targeting integrates. */
struct COMBATFORGE_API FCFRootMotionSegment
{
	int32 StartFrame = 0;
	int32 EndFrame = 0;
	double ForwardCm = 0.0;
	double RightCm = 0.0;
	double YawDeg = 0.0;
	/** linear | ease_in | ease_out | ease_in_out */
	FString Easing = TEXT("linear");
};

struct COMBATFORGE_API FCFTargeting
{
	float TurnRateDegPerSec = 0.f;
	int32 TrackUntilFrame = 0;
	TOptional<FCFWarp> Warp;
};

struct COMBATFORGE_API FCFHurtboxWindow
{
	FString Id;
	int32 StartFrame = 0;
	int32 EndFrame = 0;
	float HeightScale = 1.f;
	float RadiusScale = 1.f;
};

struct COMBATFORGE_API FCFMove
{
	FString Id;
	FString Name;
	FString WeaponId;
	FString Row;
	FName Tag;
	FString Montage;
	bool bExplicitMontage = false;
	int32 TotalFrames = 1;
	FString MotionType;
	float StaminaCost = 0.f;
	float BaseDamage = 0.f;
	float PoiseDamage = 0.f;
	FVector LegacyKnockbackCmPerSec = FVector::ZeroVector;
	TArray<FCFWindow> Windows;
	TArray<FCFHitbox> Hitboxes;
	/** predictContacts(move): what a `forced` scenario injects. */
	TArray<FCFContactSpec> Contacts;
	/** INDEX_NONE = no whiff frame (on_whiff cues never fire). */
	int32 WhiffFrame = INDEX_NONE;
	FCFHitstop Hitstop;
	TOptional<FCFReaction> Reaction;
	/** In buildFeelTimeline's order (array index breaks firing ties). */
	TArray<FCFCue> Cues;
	TArray<FCFLink> Links;
	int32 InputBufferFrames = 10;
	TOptional<FCFCharge> Charge;
	TOptional<FCFTargeting> Targeting;
	TArray<FCFHurtboxWindow> HurtboxWindows;
	/** Per frame 0..total-1: (height, radius) scale; empty = always (1, 1). */
	TArray<FVector2D> HurtboxScaleByFrame;
	/** Per frame 0..total-1: (X cm, Y cm, yaw deg) from the frame-0 root; empty = no root motion. */
	TArray<FVector> RootMotionByFrame;
	/** The authored segments behind RootMotionByFrame (targeting integrates them, CombatForgeTargeting.h). */
	TArray<FCFRootMotionSegment> RootMotion;
	/** Per frame 0..total: montage time (s); empty = frame / 60. */
	TArray<double> MontageTimeByFrame;
	FString ClipName;
	double ClipStartTimeSec = 0.0;
	/** clipBinding.rootMotionBone: the clip's travel lives in RootMotionByFrame (the montage plays in place, root motion enabled). */
	FString ClipRootMotionBone;
	TOptional<int32> FrameDataOnHit;
	TOptional<int32> FrameDataOnBlock;

	int32 LastFrame() const { return FMath::Max(0, TotalFrames - 1); }
	const FCFHitbox* FindHitbox(const FString& HitboxId) const;
	const FCFLink* FindLink(const FString& LinkId) const;
	/** Montage position (s) for a float move frame (follows the combat clock). */
	double MontageTimeAt(double Frame) const;
	/** Root motion sample at a float frame (linear between integer frames). */
	FVector RootMotionAt(double Frame) const;
	FVector2D HurtboxScaleAt(int32 Frame) const;
};

struct COMBATFORGE_API FCFPattern
{
	FString Id;
	FString Name;
	int32 TotalFrames = 1;
	int32 TelegraphStart = 0;
	int32 ParryStart = 0;
	int32 ParryEnd = 0;
	int32 ActiveStart = 0;
	int32 ActiveEnd = 0;
	int32 RecoveryEnd = 0;
	bool bUnguardable = false;
	float Damage = 0.f;
	float PoiseDamage = 0.f;
	int32 HitstopFrames = 0;
	int32 PlayerHitstunFrames = 22;
	int32 PlayerBlockstunFrames = 12;
	float GuardStaminaDamage = 0.f;
	TOptional<float> KnockbackCm;
	TOptional<int32> TrackUntilFrame;
	TOptional<float> TurnRateDegPerSec;
};

struct COMBATFORGE_API FCFEnemy
{
	FString Id;
	FString Name;
	FString Tier;
	float MaxHp = 0.f;
	float MaxPoise = 0.f;
	float PoiseRegenPerSec = 0.f;
	float Defense = 0.f;
	float AttackCadenceSec = 0.f;
	float AttackDamage = 0.f;
	TArray<FCFPattern> Patterns;
	TArray<FCFVolume> Hurtboxes;
};

struct COMBATFORGE_API FCFGuard
{
	float StabilityPct = 0.f;
	float ChipDamagePct = 0.f;
	int32 StartupFrames = 0;
};

struct COMBATFORGE_API FCFWeapon
{
	FString Id;
	FString Name;
	FString Category;
	TArray<FString> MoveIds;
	TArray<FString> RootMoveIds;
	struct FRoute
	{
		FString Id;
		FString Name;
		TArray<FString> MoveIds;
	};
	TArray<FRoute> Routes;
};

struct COMBATFORGE_API FCFFeelOptions
{
	double ShakeScale = 1.0;
	double FlashScale = 1.0;
	double HitstopScale = 1.0;
	double RumbleScale = 1.0;
	double SlowMoScale = 1.0;
	bool bAuthored = false;
};

/** The whole compiled document. Immutable once loaded (share it through TSharedPtr<const FCFCompiledData>). */
struct COMBATFORGE_API FCFCompiledData
{
	FString Format;
	FString ExportId;
	FString ProjectName;
	int32 TickRate = 60;
	FCFFeelOptions Feel;
	int32 DuelKnockdownGetupFrames = 24;
	float PlayerAttackPower = 100.f;
	float PlayerMaxStamina = 0.f;
	float PlayerStaminaRegenPerSec = 0.f;
	float PlayerStaminaRegenDelaySec = 0.f;
	TOptional<FCFGuard> PlayerGuard;
	TArray<FCFVolume> PlayerHurtboxes;
	TArray<FCFWeapon> Weapons;
	TArray<FCFMove> Moves;
	TArray<FCFEnemy> Enemies;
	/** Where it was loaded from (file path or asset path). */
	FString Source;

	const FCFMove* FindMove(const FString& MoveId) const;
	int32 FindMoveIndex(const FString& MoveId) const;
	const FCFEnemy* FindEnemy(const FString& EnemyId) const;

	/** Rebuilds the id lookup (called by the loader). */
	void BuildIndex();

private:
	TMap<FString, int32> MoveIndex;
};

/** Reads `combatforge.ue.v1` JSON. */
class COMBATFORGE_API FCFDataLoader
{
public:
	static TSharedPtr<FCFCompiledData> ParseJson(const FString& JsonText, FString& OutError);
	static TSharedPtr<FCFCompiledData> LoadFile(const FString& Path, FString& OutError);
};

namespace CombatForge
{
	COMBATFORGE_API ECFCondition ParseCondition(const FString& S);
	COMBATFORGE_API bool ConditionAllows(ECFCondition Condition, ECFHitState State);
	COMBATFORGE_API ECFHitState MergeHitState(ECFHitState A, ECFHitState B);
	COMBATFORGE_API const TCHAR* HitStateName(ECFHitState State);
}
