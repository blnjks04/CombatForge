// The CombatForge combat clock: a fixed 60 Hz simulation of the studio's timing rules (ARCHITECTURE 11.2 and the Phase 5
// hand-over rules, docs/phase5-contract.md 4.1). Plain C++, deterministic, no UObject: the world subsystem drives it in a
// game, the scenario runner drives it headless. It is a tick-by-tick port of `buildFeelTimeline` (src/lib/feelTimeline.ts)
// extended to chains of moves through combo links; every comparison uses the same doubles, epsilon and snapping, so a
// slow hitstop of 0.1 x 10 ticks lands on the same tick as the studio's `attackerTickAt`.
#pragma once

#include "CoreMinimal.h"
#include "CombatForgeData.h"

/** One trace event (format combatforge.trace.v1, src/lib/engineTrace/schema.ts). */
struct COMBATFORGE_API FCFTraceEvent
{
	/** Values are the order of events within one tick (contract 4.1 rule 10). */
	enum class EType : uint8
	{
		HitstopEnd = 0,
		VictimActionable = 1,
		MoveEnd = 2,
		MoveStart = 3,
		Contact = 4,
		Cue = 5,
		Frame = 6,
	};

	EType Type = EType::Frame;
	int64 Tick = 0;
	/** Engine real time since the trace started (diagnostics only). */
	double T = 0.0;
	/** The attacker (the actor whose execution this event belongs to). */
	FString Actor;
	int32 Exec = 0;
	FString MoveId;

	// contact / victim_actionable
	FString Victim;
	int32 Frame = 0;
	FString HitboxId;
	bool bBlocked = false;
	FString Reaction;

	// hitstop_end
	FString Side;
	FString Subject;
	int64 ContactTick = 0;
	int64 StartTick = 0;
	int32 HeldTicks = 0;
	FString Mode;

	// cue
	FString CueId;
	FString CueType;
	FString Trigger;
	/** Not serialized: the cue that fired (owned by the compiled data). */
	const FCFCue* Cue = nullptr;

	// move_end
	FString Reason;

	// move_start
	bool bHasFrom = false;
	int32 FromExec = 0;
	FString FromMoveId;
	FString FromLinkId;
	int32 FromFrame = 0;

	// frame sample
	double FrameValue = 0.0;
	double TimeScale = 1.0;

	/** Not serialized: index of the attacker / victim fighter in the sim. */
	int32 FighterIndex = INDEX_NONE;
	int32 VictimIndex = INDEX_NONE;
	/** Not serialized (contact): the guard was broken (the hit is reported unblocked, the victim staggers). */
	bool bGuardBreak = false;
	/** Not serialized (contact): the attacker's charge level 0..1 at the contact. */
	double ChargeLevel = 0.0;
	/** contact: damageMultiplier of the hurtbox that was hit (weak point), 1 for forced contacts. Not part of the trace line. */
	float HurtMultiplier = 1.f;
	/** contact (optional, additive): the hurtbox the hit landed on (geometry contacts; the weak point wins). Empty = not written. */
	FString HurtboxId;
};

/** What a guarding victim does with a hit (FCFCombatSim::FGuardQuery). */
enum class ECFGuardOutcome : uint8
{
	/** Not guarded: a hit. */
	None,
	/** Guarded: blockstun, no damage beyond chip. */
	Blocked,
	/** The guard broke on this hit (Duel GUARD BREAK): reported unblocked, stagger of GuardBreakTicks. */
	GuardBreak,
};

/**
 * Presentation of one fighter on the last tick: the studio's per-tick FeelTick (src/lib/feelTimeline.ts), victim and attacker
 * side, in UE axes and centimeters. Pure data from the clock; UCombatForgeComponent applies it to the actor by default.
 */
struct COMBATFORGE_API FCFPresentationView
{
	/** Hit at least once (the victim fields below follow the latest contact). */
	bool bHasContact = false;
	/**
	 * Displacement from where the victim stood at its first contact (cm): X / Y = knockback along the attacker's facing at
	 * each contact (`knockbackCm x ease(k / knockbackFrames)`, k = game ticks since the victim hitstop ended), Z = launch arc
	 * (apex `launchHeightCm` at mid hitstun). Frame of reference: the facing query's yaw (world yaw in a game, the attacker's
	 * frame-0 root space headless). Zero when no reaction is authored (legacy), like the studio.
	 */
	FVector VictimOffsetCm = FVector::ZeroVector;
	/** Victim hit shake (cm), decays to 0 over the victim hitstop. */
	FVector VictimShakeCm = FVector::ZeroVector;
	/** 0..1 material flash of hit_flash cues (x flashScale). */
	double HitFlash = 0.0;
	FLinearColor HitFlashColor = FLinearColor::White;
	/** Reaction of the latest contact: "flinch" | "stagger" | "launch" | "knockdown" | "none" (authored), "legacy" (none authored), "" before any contact. */
	FString Reaction;
	bool bBlocked = false;
	bool bGuardBreak = false;
	int64 ContactTick = -1;
	/** "idle" | "hitstop" | "hitstun" | "blockstun" | "launch" | "knockdown" */
	FString VictimPhase = TEXT("idle");
	/** 0..1 progress of the current victim hitstop / stun (1 when idle). */
	double PhaseProgress = 1.0;
	/** Attacker hit shake (cm), while its hitstop holds. */
	FVector AttackerShakeCm = FVector::ZeroVector;
	/** Attacker hitstop 0..1 progress while held (0 otherwise). */
	double HitstopProgress = 0.0;
};

/**
 * Camera / screen / controller presentation of the last tick: the studio's FeelTickCamera. Effect durations are real ticks.
 * Shake is `evaluateCameraShake` re-timed to fire ticks plus impact kicks at contact ticks, in the studio's units: offset in
 * meters and rotation in radians, camera-local (x right, y up, z back; rotation = pitch, yaw, roll).
 */
struct COMBATFORGE_API FCFCameraFxView
{
	double FovKickDeg = 0.0;
	double ScreenFlash = 0.0;
	FLinearColor ScreenFlashColor = FLinearColor::White;
	/** 0..1 (x rumbleScale). */
	double Rumble = 0.0;
	double ShakeTrauma = 0.0;
	FVector ShakeOffsetM = FVector::ZeroVector;
	FVector ShakeRotationRad = FVector::ZeroVector;
};

/** A hitbox touching a victim on a move frame (what a contact source reports). */
struct COMBATFORGE_API FCFContactHit
{
	int32 VictimIndex = INDEX_NONE;
	FString HitboxId;
	bool bBlocked = false;
	/** damageMultiplier of the best overlapped hurtbox (weak point; the highest wins, as lib/hurtbox). 1 = none. */
	float HurtMultiplier = 1.f;
	/** Id of that hurtbox (written on the trace's contact event as `hurtboxId`); empty = not reported. */
	FString HurtboxId;
};

/** Per-fighter clock state the runtime reads after every tick (montage position, tags, root motion). */
struct COMBATFORGE_API FCFFighterView
{
	bool bExecuting = false;
	const FCFMove* Move = nullptr;
	int32 Exec = 0;
	/** Float move frame shown (clamped to the last frame). */
	double Frame = 0.0;
	bool bAttackerHitstop = false;
	ECFHitState HitState = ECFHitState::None;
	/** "idle" | "hitstop" | "hitstun" | "blockstun" | "launch" | "knockdown" */
	FString VictimPhase = TEXT("idle");
	bool bMoveEnded = false;
	/** The link this execution was started through (a hand-over), else null: its blendFrames is the montage blend. */
	const FCFLink* FromLink = nullptr;
	/** Transition frame c of that hand-over (the source showed c - 1 last), INDEX_NONE for a fresh start. */
	int32 FromFrame = INDEX_NONE;
};

class COMBATFORGE_API FCFCombatSim
{
public:
	/** Contact query for `geometry` contacts: hits of `Fighter`'s current move on move frame `Frame`. */
	using FContactQuery = TFunction<void(const FCFCombatSim& Sim, int32 Fighter, int32 Frame, TArray<FCFContactHit>& OutHits)>;
	/** Facing yaw (degrees) of `Fighter` at move frame `Frame`: the knockback direction of its contacts. */
	using FFacingQuery = TFunction<double(const FCFCombatSim& Sim, int32 Fighter, int32 Frame)>;
	/** Guard resolution of a hit on a guarding victim (SetGuarding). Not set = every hit on a guarding victim is blocked. */
	using FGuardQuery = TFunction<ECFGuardOutcome(const FCFCombatSim& Sim, int32 Attacker, int32 Victim, const FCFMove& Move, const FString& HitboxId)>;
	/**
	 * Called when an execution begins (its move_start tick, before that tick's contacts): `FromFrame` is the link's transition
	 * frame c for a hand-over, INDEX_NONE for a fresh start. Victims have already advanced for the tick (G10 / G13).
	 */
	using FExecutionStartHook = TFunction<void(const FCFCombatSim& Sim, int32 Fighter, const FCFMove& Move, int32 Exec, int32 FromFrame)>;

	/** Duel GUARD_BREAK_FRAMES (src/features/duel/duelEngine.ts): stagger after a broken guard. */
	static constexpr int32 GuardBreakTicks = 60;
	/** Duel front arc of a guard (degrees either side of the facing). */
	static constexpr double GuardArcDeg = 100.0;

	static constexpr double Eps = 1e-9;

	explicit FCFCombatSim(TSharedPtr<const FCFCompiledData> InData);

	const FCFCompiledData& GetData() const { return *Data; }
	TSharedPtr<const FCFCompiledData> GetDataPtr() const { return Data; }

	/** Adds a fighter (attacker and / or victim). Returns its index. */
	int32 AddFighter(const FString& Id);
	int32 FindFighter(const FString& Id) const;
	int32 NumFighters() const { return Fighters.Num(); }
	const FString& FighterId(int32 Index) const { return Fighters[Index].Id; }

	/** Starts `MoveId` on the next tick (that tick shows frame 0). Fails when busy or unknown. */
	bool StartMove(int32 Fighter, const FString& MoveId, FString& OutError);
	/** The fighter takes `LinkId` of its current move on the first tick it is allowed (scenario steps, buffered input). */
	void RequestLink(int32 Fighter, const FString& LinkId, int32 ExpiresAtTick = MAX_int32);
	void ClearLinkRequest(int32 Fighter);
	bool HasLinkRequest(int32 Fighter) const;
	/** Ends the current execution from outside (reason "interrupted"). */
	void InterruptMove(int32 Fighter);

	/** `forced` contacts: inject the move's predicted contacts (first frame of each hitbox) against `Victim`. */
	void SetForcedContacts(int32 Fighter, int32 Victim, bool bBlocked);
	/** `geometry` contacts: ask `Query` on every newly reached move frame. */
	void SetContactQuery(FContactQuery Query);
	/** The victim guards every hit (blockstun instead of hitstun) in `geometry` mode. */
	void SetGuarding(int32 Fighter, bool bGuarding);
	/** Charge: while held, the move pauses at its charge hold frame for up to maxHoldFrames. */
	void SetChargeHeld(int32 Fighter, bool bHeld);
	/** Extra get-up ticks before a launched / knocked-down victim is actionable (0 for the scenario dummy). */
	void SetGetupTicks(int32 Fighter, int32 Ticks);
	/** Also emit a `frame` event per tick and executing fighter. */
	void SetVerboseFrames(bool bVerbose) { bVerboseFrames = bVerbose; }
	/** Facing for the knockback direction. Default: the move's root-motion yaw at the frame (the studio's default). */
	void SetFacingQuery(FFacingQuery Query) { FacingQuery = MoveTemp(Query); }
	/** Duel-style guard (startup, front arc, guard break). Default: a guarding victim blocks every hit. */
	void SetGuardQuery(FGuardQuery Query) { GuardQuery = MoveTemp(Query); }
	void SetExecutionStartHook(FExecutionStartHook Hook) { ExecutionStartHook = MoveTemp(Hook); }
	/**
	 * The victim's hit-reaction displacement (FCFPresentationView::VictimOffsetCm) as it stands now: inside Step, after the
	 * victims advanced for the tick being stepped (what the presentation reports for that tick). Zero before any contact.
	 */
	FVector VictimOffsetCm(int32 Fighter) const;
	/** Ticks the fighter has held its guard at the tick being stepped (0 on the tick it raised it), -1 when not guarding. */
	int64 GuardHeldTicks(int32 Fighter) const;
	bool IsGuarding(int32 Fighter) const { return Fighters.IsValidIndex(Fighter) && Fighters[Fighter].bGuarding; }
	/** Tick being stepped (valid inside queries called from Step). */
	int64 GetCurrentTick() const { return FMath::Max<int64>(0, NextTick - 1); }

	/** Runs one 60 Hz tick. `RealTimeSec` is stamped on the events (`t`). Returns this tick's events in trace order. */
	const TArray<FCFTraceEvent>& Step(double RealTimeSec);

	/** Tick the NEXT Step() will run. */
	int64 GetNextTick() const { return NextTick; }
	/** Global time scale of the last step (slow-mo), 1 = normal. */
	double GetTimeScale() const { return LastTimeScale; }
	FCFFighterView View(int32 Fighter) const;
	/** Still running anything (move, virtual cue clock, victim stop / stun)? */
	bool IsBusy(int32 Fighter) const;
	bool IsExecuting(int32 Fighter) const;
	/** Charge level 0..1 of the fighter's current execution. */
	double ChargeLevel(int32 Fighter) const;
	/** Presentation of the fighter on the last tick (victim knockback / launch / shake / flash, attacker shake). */
	FCFPresentationView Presentation(int32 Fighter) const;
	/** Camera / screen flash / rumble of the last tick. */
	const FCFCameraFxView& CameraFx() const { return Camera; }
	/** Any presentation still moving (knockback, launch, shakes, flashes, camera)? */
	bool IsPresentationBusy() const;
	/** Errors found while stepping (a requested link that could not be taken). */
	const TArray<FString>& GetErrors() const { return Errors; }

private:
	struct FPendingCue
	{
		int32 CueIndex = 0;
		double Threshold = 0.0;
		int32 ContactIndex = INDEX_NONE;
		bool bWhiff = false;
		/** Victim of the contact that queued it (on_hit / on_block), else INDEX_NONE. */
		int32 Victim = INDEX_NONE;
	};

	/** Victim presentation state (feelTimeline VictimSim). Its game-time counters advance by what g leaves after the victim hitstop. */
	struct FVictimFx
	{
		bool bActive = false;
		bool bReaction = false;
		FString Reaction;
		bool bBlocked = false;
		bool bGuardBreak = false;
		int64 ContactTick = 0;
		double HsTotal = 0.0;
		double StunTotal = 0.0;
		double StunElapsed = 0.0;
		double KbElapsed = 0.0;
		FVector2D Base = FVector2D::ZeroVector;
		FVector2D Dir = FVector2D(1.0, 0.0);
		double KbCm = 0.0;
		double KbFrames = 1.0;
		FString Easing;
		double Y0 = 0.0;
		double LaunchCm = 0.0;
		double ShakeAmpCm = 0.0;
	};

	/** A timed effect of a fired cue (feelTimeline `flashes`, real ticks). */
	struct FFxEntry
	{
		enum class EKind : uint8 { HitFlash, ScreenFlash, Fov, Rumble };
		EKind Kind = EKind::HitFlash;
		int64 Tick = 0;
		int32 Dur = 1;
		double Value = 0.0;
		FLinearColor Color = FLinearColor::White;
		int32 Target = INDEX_NONE;
	};

	/** Camera trauma: a camera_shake cue or an impact kick at a contact (cameraShake.ts getShakeTrauma). */
	struct FTraumaEntry
	{
		int64 Tick = 0;
		double Dur = 1.0;
		double T0 = 0.0;
	};

	struct FExecution
	{
		bool bActive = false;
		/** The move reached its end; still running virtually while cues are pending. */
		bool bFinished = false;
		bool bStartThisTick = false;
		const FCFMove* Move = nullptr;
		int32 Exec = 0;
		double Clock = 0.0;
		/** Highest integer move frame reached so far. */
		int32 LastFrameIndex = 0;
		ECFHitState HitState = ECFHitState::None;
		int32 ContactCount = 0;
		int32 ForcedNext = 0;
		TSet<FString> Landed;
		TArray<FPendingCue> Pending;
		int64 MoveEndTick = -1;
		bool bMoveEndEmitted = false;
		double ChargeHeldFrames = 0.0;
		bool bChargeDone = false;
		struct FFrom
		{
			bool bSet = false;
			int32 Exec = 0;
			FString MoveId;
			FString LinkId;
			int32 Frame = 0;
		} From;
	};

	struct FPendingActionable
	{
		int64 ContactTick = 0;
		int32 Exec = 0;
		int32 Attacker = INDEX_NONE;
		FString Reaction;
	};

	struct FFighter
	{
		FString Id;
		int32 ExecCounter = 0;
		FExecution Ex;
		/** Move started by StartMove, begun on the next Step. */
		const FCFMove* PendingStart = nullptr;
		// attacker hitstop (belongs to the fighter: carries across a link hand-over, rule 9)
		double ALeft = 0.0;
		double SlowRate = 0.0;
		bool bStopRunning = false;
		int64 StopStartTick = 0;
		int64 StopContactTick = 0;
		int32 StopExec = 0;
		FString StopMoveId;
		bool bStopSlow = false;
		bool bHeldThisTick = false;
		// requested link
		FString LinkRequest;
		int32 LinkExpires = MAX_int32;
		// victim side
		bool bVictimActive = false;
		double HsLeft = 0.0;
		double StunLeft = 0.0;
		FString Phase = TEXT("idle");
		FString LastLabel = TEXT("idle");
		bool bVStopRunning = false;
		int64 VStopStartTick = 0;
		int32 VStopAttacker = INDEX_NONE;
		int32 VStopExec = 0;
		FString VStopMode;
		int64 VContactTick = 0;
		TArray<FPendingActionable> PendingActionable;
		bool bGuarding = false;
		bool bChargeHeld = false;
		int32 GetupTicks = 0;
		int64 GuardSinceTick = 0;
		// presentation: victim side, attacker shake, this tick's hit flash
		FVictimFx VFx;
		double ATotal = 0.0;
		double AShakeCm = 0.0;
		int64 LastContactTick = -1;
		int32 LastVictim = INDEX_NONE;
		double HitFlash = 0.0;
		FLinearColor HitFlashColor = FLinearColor::White;
		// forced contacts
		int32 ForcedVictim = INDEX_NONE;
		bool bForcedBlocked = false;
	};

	struct FSlowMo
	{
		int64 From = 0;
		int64 Until = 0;
		double Scale = 1.0;
		int32 Owner = INDEX_NONE;
	};

	void BeginExecution(int32 FighterIndex, const FCFMove* Move, int64 Tick, const FExecution::FFrom* From, double ClockRemainder);
	void EndExecution(int32 FighterIndex, int64 Tick, int32 Frame, const TCHAR* Reason);
	void ProcessContact(int32 AttackerIndex, int32 VictimIndex, int32 Frame, const FString& HitboxId, bool bBlocked, bool bGuardBreak, int64 Tick, float HurtMultiplier = 1.f,
		const FString& HurtboxId = FString());
	/** Blocked / guard break of a hit on `Victim`: the guard query, or (none set) a guarding victim blocks. */
	bool ResolveGuard(int32 Attacker, int32 Victim, const FString& HitboxId, bool bForcedBlocked, bool& bOutGuardBreak) const;
	void RegisterCueEffect(int32 FighterIndex, const FCFCue& Cue, int32 Victim, int64 Tick);
	void UpdateEffects(int64 Tick);
	static FVector VictimOffset(const FVictimFx& V);
	void FireCues(int32 FighterIndex, int64 Tick);
	void Emit(FCFTraceEvent&& E);
	FCFTraceEvent MakeEvent(FCFTraceEvent::EType Type, int32 Attacker, int32 Exec, const FString& MoveId, int64 Tick) const;
	static double Snap(double V);
	bool VictimInWindow(int32 FighterIndex, const TCHAR* WindowType) const;

	TSharedPtr<const FCFCompiledData> Data;
	TArray<FFighter> Fighters;
	TArray<FSlowMo> Slow;
	FContactQuery ContactQuery;
	FFacingQuery FacingQuery;
	FGuardQuery GuardQuery;
	FExecutionStartHook ExecutionStartHook;
	TArray<FFxEntry> Effects;
	TArray<FTraumaEntry> Trauma;
	FCFCameraFxView Camera;
	TArray<FCFTraceEvent> TickEvents;
	TArray<FString> Errors;
	int64 NextTick = 0;
	double CurrentRealTime = 0.0;
	double LastTimeScale = 1.0;
	bool bVerboseFrames = false;
};
