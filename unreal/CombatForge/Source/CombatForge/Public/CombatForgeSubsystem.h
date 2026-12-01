// The in-game owner of the combat clock: one FCFCombatSim per world, stepped at a fixed 60 Hz from real (undilated) time.
// Components register as fighters; after every step the subsystem hands each component its clock view and events.
#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "CombatForgeSim.h"
#include "CombatForgeTrace.h"
#include "CombatForgeCamera.h"
#include "CombatForgeSubsystem.generated.h"

class UCombatForgeComponent;

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FCFOnDataReloaded, const FString&, ExportId);
/** Native: every event of one clock tick, in trace order (after the components handled them). */
DECLARE_MULTICAST_DELEGATE_OneParam(FCFOnClockStep, const TArray<FCFTraceEvent>&);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FCFOnCameraFx, const FCFCameraFxState&, CameraFx);

UCLASS()
class COMBATFORGE_API UCombatForgeSubsystem : public UTickableWorldSubsystem
{
	GENERATED_BODY()

public:
	// USubsystem / UTickableWorldSubsystem
	virtual void Initialize(FSubsystemCollectionBase& Collection) override;
	virtual void Deinitialize() override;
	virtual void OnWorldBeginPlay(UWorld& InWorld) override;
	virtual void Tick(float DeltaTime) override;
	virtual TStatId GetStatId() const override;

	static UCombatForgeSubsystem* Get(const UObject* WorldContext);

	/** Loads the data from the settings (file, then asset). Applies at once when no fighter is busy, otherwise between moves. */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	bool ReloadData();

	/** Uses `Data` (e.g. parsed by a test). */
	void SetData(TSharedPtr<FCFCompiledData> Data);

	bool HasData() const { return Sim.IsValid(); }
	TSharedPtr<const FCFCompiledData> GetData() const { return Data; }
	FCFCombatSim* GetSim() const { return Sim.Get(); }

	UFUNCTION(BlueprintPure, Category = "CombatForge")
	FString GetExportId() const;

	/** Last tick run (-1 before the first). */
	UFUNCTION(BlueprintPure, Category = "CombatForge")
	int64 GetLastTick() const { return Sim.IsValid() ? Sim->GetNextTick() - 1 : -1; }

	/** Stops the automatic clock (StepOnce drives it: tests, frame-by-frame debugging). */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void SetManualStepping(bool bManual) { bManualStepping = bManual; Accumulator = 0.0; }

	/** Runs exactly one 60 Hz tick now. */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void StepOnce();

	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	void StartTrace(const FString& ScenarioName);

	/** Saves the running trace. Empty path = Saved/CombatForge/Traces/<name>_<time>.cftrace.jsonl. Returns the file or "". */
	UFUNCTION(BlueprintCallable, Category = "CombatForge")
	FString StopTrace(const FString& Path = TEXT(""));

	UFUNCTION(BlueprintPure, Category = "CombatForge")
	bool IsTracing() const { return bTracing; }

	UPROPERTY(BlueprintAssignable, Category = "CombatForge")
	FCFOnDataReloaded OnDataReloaded;

	FCFOnClockStep OnClockStep;

	/** Camera shake / FOV kick / screen flash / rumble of the last tick (to drive your own camera or post process). */
	UFUNCTION(BlueprintPure, Category = "CombatForge")
	FCFCameraFxState GetCameraFx() const;

	/** Every tick: the camera presentation (bind it when Camera Modifier Class is cleared in the settings). */
	UPROPERTY(BlueprintAssignable, Category = "CombatForge")
	FCFOnCameraFx OnCameraFx;

	// component registration (indices are sim fighter indices; they survive a reload)
	int32 RegisterFighter(UCombatForgeComponent* Component);
	void UnregisterFighter(UCombatForgeComponent* Component);
	UCombatForgeComponent* GetFighter(int32 Index) const;
	int32 NumFighters() const { return Fighters.Num(); }

protected:
	virtual bool DoesSupportWorldType(const EWorldType::Type WorldType) const override;

private:
	void ApplyData(TSharedPtr<FCFCompiledData> NewData);
	void RebuildSim();
	bool AnyFighterBusy() const;
	void PollHotReload();
	void ContactQuery(const FCFCombatSim& S, int32 Fighter, int32 Frame, TArray<FCFContactHit>& Out) const;
	ECFGuardOutcome GuardQuery(const FCFCombatSim& S, int32 Attacker, int32 Victim, const FCFMove& Move, const FString& HitboxId) const;
	void ApplyCameraAndRumble();

	TSharedPtr<FCFCompiledData> Data;
	TSharedPtr<FCFCombatSim> Sim;
	TSharedPtr<FCFCompiledData> PendingData;

	UPROPERTY()
	TArray<TObjectPtr<UCombatForgeComponent>> Fighters;

	double Accumulator = 0.0;
	double RealTime = 0.0;
	bool bManualStepping = false;
	bool bAppliedDilation = false;
	float AppliedRumble = 0.f;
	uint64 RumbleHandle = 0;

	FString WatchedFile;
	FDateTime WatchedStamp;
	double NextPoll = 0.0;

	bool bTracing = false;
	FString TraceName;
	FCFTraceWriter Trace;
};
