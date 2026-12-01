// Trace recorder (format combatforge.trace.v1) and the headless scenario runner (format combatforge.scenario.v1).
// Both formats are defined in src/lib/engineTrace/schema.ts; the hand-over rules in docs/phase5-contract.md 4.1.
#pragma once

#include "CoreMinimal.h"
#include "CombatForgeSim.h"

/** Serializes trace lines (JSON Lines, UTF-8, '\n'). */
class COMBATFORGE_API FCFTraceWriter
{
public:
	/** Header line. `Engine` e.g. "UE 5.7.4"; empty strings are omitted. */
	static FString HeaderLine(const FString& Engine, const FString& ExportId, const FString& Scenario, const FString& StartedAtIso);
	static FString EventLine(const FCFTraceEvent& Event);
	/** "UE <major>.<minor>.<patch>" of the running engine. */
	static FString EngineName();
	/** Default output folder: <Project>/Saved/CombatForge/Traces. */
	static FString DefaultTraceDir();

	void Begin(const FString& ExportId, const FString& Scenario);
	void Add(const FCFTraceEvent& Event) { Lines.Add(EventLine(Event)); }
	bool IsRecording() const { return Lines.Num() > 0; }
	int32 NumEvents() const { return FMath::Max(0, Lines.Num() - 1); }
	/** Writes the file (creates folders). */
	bool Save(const FString& Path, FString& OutError) const;
	void Reset() { Lines.Reset(); }

private:
	TArray<FString> Lines;
};

/** A parsed `combatforge.scenario.v1`. */
struct COMBATFORGE_API FCFScenario
{
	FString Name;
	FString ExportId;
	/** "hit" | "block" | "absent" */
	FString VictimMode = TEXT("hit");
	double DistanceCm = 160.0;
	double LateralCm = 0.0;
	/** victim.enemyId: geometry contacts test this enemy's hurtboxes (G2); empty = the default body capsule. */
	FString EnemyId;
	bool bForcedContacts = true;
	struct FStep
	{
		FString MoveId;
		FString LinkId;
	};
	TArray<FStep> Steps;

	static bool ParseJson(const FString& JsonText, FCFScenario& Out, FString& OutError);
};

struct COMBATFORGE_API FCFScenarioOptions
{
	/** Also write a `frame` event per tick. */
	bool bVerboseFrames = false;
	int32 MaxTicks = 36000;
	FString StartedAtIso;
	/** geometry: record the attacker's and the victim's root on every tick (FCFScenarioResult::Poses). */
	bool bRecordPoses = false;
};

/** A hitbox the headless runner placed in root space although it is attached to a bone / socket (G7). */
struct COMBATFORGE_API FCFUnattachedHitbox
{
	FString MoveId;
	FString HitboxId;
	FString Bone;
};

/** Where the geometry runner had the fighters on one tick (attacker's tick-0 space, cm / degrees, UE axes). */
struct COMBATFORGE_API FCFScenarioPose
{
	int64 Tick = 0;
	/** Execution of the attacker shown on this tick, INDEX_NONE when none. */
	int32 Exec = INDEX_NONE;
	FString MoveId;
	/** Integer move frame shown. */
	int32 Frame = 0;
	/** Attacker root at that frame: X, Y (cm) and yaw (deg). */
	FVector Attacker = FVector::ZeroVector;
	/** Victim root (cm), Z = launch height. */
	FVector Victim = FVector::ZeroVector;
	double VictimYawDeg = 0.0;
};

struct COMBATFORGE_API FCFScenarioResult
{
	bool bOk = false;
	FString Error;
	TArray<FString> Lines;
	TArray<FCFTraceEvent> Events;
	int64 Ticks = 0;
	int32 Executions = 0;
	int32 Contacts = 0;
	int32 Cues = 0;
	/** Data exportId differs from the scenario's exportId (both set). */
	bool bExportIdMismatch = false;
	/** geometry: a step could not be entered (its link needs a hit that missed); Lines hold the run up to the end. */
	bool bChainBroken = false;
	/** geometry: "default" (the body capsule) or the enemy whose hurtboxes were tested. */
	FString Hurtboxes;
	/** geometry: bone / socket hitboxes of the moves played, tested in root space (G7). */
	TArray<FCFUnattachedHitbox> Unattached;
	/** geometry with bRecordPoses: one entry per tick. */
	TArray<FCFScenarioPose> Poses;
};

/** Plays a scenario on the combat clock (no world, no rendering): the same FCFCombatSim the game runs. */
class COMBATFORGE_API FCFScenarioRunner
{
public:
	static FCFScenarioResult Run(TSharedPtr<const FCFCompiledData> Data, const FCFScenario& Scenario, const FCFScenarioOptions& Options);
};

namespace CombatForge
{
	/** Self-tests of the clock against ARCHITECTURE 11.9 and the hand-over rules. Returns failures (empty = pass). */
	COMBATFORGE_API TArray<FString> RunSelfTests();
	/**
	 * Presentation of `MoveId` played once against a dummy with forced contacts (hit or guarded), one JSON line per tick
	 * until everything has settled: victim offset / shake (cm, UE axes), attacker shake, hit flash, screen flash, FOV kick,
	 * rumble, camera trauma / offset (m) / rotation (rad). src/test/ue5Golden.test.ts compares it with buildFeelTimeline.
	 */
	COMBATFORGE_API TArray<FString> RecordPresentation(TSharedPtr<const FCFCompiledData> Data, const FString& MoveId, bool bBlocked, int32 MaxTicks = 36000);
}
