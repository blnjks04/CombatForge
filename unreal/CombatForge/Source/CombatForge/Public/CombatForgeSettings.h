// Project settings and the imported data asset. The compiled data (combatforge.ue.v1) is read either from a file on disk
// (hot reload while the studio re-exports) or from a UCombatForgeDataAsset imported into the Content Browser.
#pragma once

#include "CoreMinimal.h"
#include "Engine/DataAsset.h"
#include "Engine/DeveloperSettings.h"
#include "CombatForgeData.h"
class UCFCameraModifier;
#include "CombatForgeSettings.generated.h"

/** The compiled data imported as an asset (Content Browser import of a .cfue file). The JSON is kept verbatim. */
UCLASS(BlueprintType)
class COMBATFORGE_API UCombatForgeDataAsset : public UDataAsset
{
	GENERATED_BODY()

public:
	/** The .cfue document, verbatim. */
	UPROPERTY(VisibleAnywhere, Category = "CombatForge")
	FString JsonText;

	/** exportId of the document (copied for display; the JSON is authoritative). */
	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "CombatForge")
	FString ExportId;

	/** File the asset was imported from (re-import source). */
	UPROPERTY(VisibleAnywhere, Category = "CombatForge")
	FString SourceFile;

	/** Parses JsonText. Returns null with OutError on a bad document. */
	TSharedPtr<FCFCompiledData> Parse(FString& OutError) const;
};

/** Project Settings > Plugins > CombatForge. */
UCLASS(Config = Game, DefaultConfig, meta = (DisplayName = "CombatForge"))
class COMBATFORGE_API UCombatForgeSettings : public UDeveloperSettings
{
	GENERATED_BODY()

public:
	UCombatForgeSettings();

	virtual FName GetCategoryName() const override { return TEXT("Plugins"); }

	/** Compiled data file (.cfue). Relative paths are relative to the project folder. Used before DataAsset when it exists. */
	UPROPERTY(Config, EditAnywhere, Category = "Data")
	FString DataFilePath;

	/** Imported data asset (used when DataFilePath is empty or missing). */
	UPROPERTY(Config, EditAnywhere, Category = "Data")
	TSoftObjectPtr<UCombatForgeDataAsset> DataAsset;

	/** Reload DataFilePath when it changes on disk (applied between moves, never mid-execution). */
	UPROPERTY(Config, EditAnywhere, Category = "Data")
	bool bHotReload = true;

	/** Seconds between file time checks. */
	UPROPERTY(Config, EditAnywhere, Category = "Data", meta = (ClampMin = "0.1"))
	float HotReloadPollSeconds = 0.5f;

	/** Most 60 Hz steps run in one engine frame (the rest of a long hitch is dropped). */
	UPROPERTY(Config, EditAnywhere, Category = "Clock", meta = (ClampMin = "1", ClampMax = "30"))
	int32 MaxStepsPerFrame = 4;

	/** Mirror the clock's slow-mo time scale into the world's global time dilation (cameras, particles, physics). */
	UPROPERTY(Config, EditAnywhere, Category = "Clock")
	bool bApplySlowMoToWorld = true;

	/** Start a trace when play begins (saved on CombatForge.Trace.Stop or when the world ends). */
	UPROPERTY(Config, EditAnywhere, Category = "Trace")
	bool bRecordTraceOnBeginPlay = false;

	/** Camera shake, FOV kick and screen flash of the clock (added to every local player's camera manager). None = off. */
	UPROPERTY(Config, EditAnywhere, Category = "Presentation")
	TSubclassOf<UCFCameraModifier> CameraModifierClass;

	/** Play the clock's rumble on the first local player's controller (dynamic force feedback). */
	UPROPERTY(Config, EditAnywhere, Category = "Presentation")
	bool bApplyRumble = true;

	/**
	 * Guard like the Duel for Player fighters when the data has player.guard: raised after startupFrames, blocks only from the
	 * front (100 degrees), guard stamina x (1 - stability), stamina at 0 = GUARD BREAK (60-tick stagger). Off = every hit on a
	 * guarding fighter is blocked at once and stability is ignored (the first plugin version).
	 */
	UPROPERTY(Config, EditAnywhere, Category = "Presentation")
	bool bDuelGuard = true;

	/** Absolute path of DataFilePath (empty if unset). */
	FString ResolvedDataFilePath() const;
};
