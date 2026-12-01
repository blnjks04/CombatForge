#include "CombatForgeScenarioCommandlet.h"

#include "CombatForgeInWorldRunner.h"
#include "CombatForgeTrace.h"
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

DEFINE_LOG_CATEGORY_STATIC(LogCombatForgeScenario, Log, All);

namespace
{
	FString JsonStr(const FString& S)
	{
		FString O = S.Replace(TEXT("\\"), TEXT("\\\\")).Replace(TEXT("\""), TEXT("\\\""));
		O.ReplaceInline(TEXT("\n"), TEXT("\\n"));
		O.ReplaceInline(TEXT("\r"), TEXT(""));
		return FString::Printf(TEXT("\"%s\""), *O);
	}

	/** geometry runs: `,"contactMode":"geometry","hurtboxes":..,"unattached":[{"moveId","hitboxId","bone"}]` (G2, G7); empty for forced. */
	FString GeometryFields(const FCFScenario& Scenario, const FCFScenarioResult& R)
	{
		if (Scenario.bForcedContacts) return FString();
		TArray<FString> Items;
		for (const FCFUnattachedHitbox& U : R.Unattached)
		{
			Items.Add(FString::Printf(TEXT("{\"moveId\":%s,\"hitboxId\":%s,\"bone\":%s}"), *JsonStr(U.MoveId), *JsonStr(U.HitboxId), *JsonStr(U.Bone)));
		}
		return FString::Printf(TEXT(",\"contactMode\":\"geometry\",\"hurtboxes\":%s,\"unattached\":[%s]"), *JsonStr(R.Hurtboxes), *FString::Join(Items, TEXT(",")));
	}

	int32 Fail(const FString& Code, const FString& Message)
	{
		UE_LOG(LogCombatForgeScenario, Error, TEXT("%s"), *Message);
		UE_LOG(LogCombatForgeScenario, Display, TEXT("CF_RESULT {\"ok\":false,\"error\":%s,\"message\":%s}"), *JsonStr(Code), *JsonStr(Message));
		return 1;
	}
}

UCombatForgeScenarioCommandlet::UCombatForgeScenarioCommandlet()
{
	IsClient = false;
	IsServer = false;
	IsEditor = true;
	LogToConsole = true;
	ShowErrorCount = true;
}

int32 UCombatForgeScenarioCommandlet::Main(const FString& Params)
{
	if (FParse::Param(*Params, TEXT("SelfTest")))
	{
		const TArray<FString> Failures = CombatForge::RunSelfTests();
		for (const FString& F : Failures) UE_LOG(LogCombatForgeScenario, Error, TEXT("SELFTEST FAIL %s"), *F);
		UE_LOG(LogCombatForgeScenario, Display, TEXT("CF_RESULT {\"ok\":%s,\"selfTest\":true,\"failures\":%d}"), Failures.Num() == 0 ? TEXT("true") : TEXT("false"), Failures.Num());
		return Failures.Num() == 0 ? 0 : 1;
	}

	FString DataPath, ScenarioPath, OutPath, PresentPath;
	FParse::Value(*Params, TEXT("Data="), DataPath);
	FParse::Value(*Params, TEXT("Scenario="), ScenarioPath);
	FParse::Value(*Params, TEXT("Out="), OutPath);

	if (FParse::Param(*Params, TEXT("MontageTest")))
	{
		FString Report;
		const bool bOk = CombatForge::RunMontageTest(DataPath, Report);
		UE_LOG(LogCombatForgeScenario, Display, TEXT("CF_RESULT {\"ok\":%s,\"montageTest\":true,\"report\":%s}"), bOk ? TEXT("true") : TEXT("false"), *JsonStr(Report));
		return bOk ? 0 : 1;
	}

	FString DamagePath;
	if (FParse::Value(*Params, TEXT("DamageTest="), DamagePath))
	{
		FString Report;
		const bool bOk = CombatForge::RunDamageTest(DataPath, DamagePath, Report);
		UE_LOG(LogCombatForgeScenario, Display, TEXT("CF_RESULT {\"ok\":%s,\"damageTest\":true,\"report\":%s}"), bOk ? TEXT("true") : TEXT("false"), *JsonStr(Report));
		return bOk ? 0 : 1;
	}

	FString GeometryPath;
	if (FParse::Value(*Params, TEXT("GeometryTest="), GeometryPath))
	{
		FString Report;
		const bool bOk = CombatForge::RunGeometryTest(GeometryPath, Report);
		UE_LOG(LogCombatForgeScenario, Display, TEXT("CF_RESULT {\"ok\":%s,\"geometryTest\":true,\"report\":%s}"), bOk ? TEXT("true") : TEXT("false"), *JsonStr(Report));
		return bOk ? 0 : 1;
	}

	if (FParse::Value(*Params, TEXT("Present="), PresentPath))
	{
		// every move once, hit and guarded: the presentation the studio's buildFeelTimeline predicts
		FString PErr;
		TSharedPtr<FCFCompiledData> PData = FCFDataLoader::LoadFile(DataPath, PErr);
		if (!PData.IsValid()) return Fail(TEXT("data"), PErr);
		TArray<FString> Lines;
		Lines.Add(FString::Printf(TEXT("{\"type\":\"header\",\"format\":\"combatforge.presentation.v1\",\"engine\":%s,\"exportId\":%s}"),
			*JsonStr(FCFTraceWriter::EngineName()), *JsonStr(PData->ExportId)));
		for (const FCFMove& M : PData->Moves)
		{
			for (const bool bBlocked : {false, true}) Lines.Append(CombatForge::RecordPresentation(PData, M.Id, bBlocked));
		}
		PresentPath = FPaths::ConvertRelativePathToFull(PresentPath);
		IFileManager::Get().MakeDirectory(*FPaths::GetPath(PresentPath), true);
		if (!FFileHelper::SaveStringToFile(FString::Join(Lines, TEXT("\n")) + TEXT("\n"), *PresentPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
		{
			return Fail(TEXT("io_error"), FString::Printf(TEXT("cannot write '%s'"), *PresentPath));
		}
		UE_LOG(LogCombatForgeScenario, Display, TEXT("CF_RESULT {\"ok\":true,\"present\":%s,\"exportId\":%s,\"moves\":%d,\"lines\":%d}"), *JsonStr(PresentPath),
			*JsonStr(PData->ExportId), PData->Moves.Num(), Lines.Num());
		return 0;
	}
	if (DataPath.IsEmpty() || ScenarioPath.IsEmpty())
	{
		return Fail(TEXT("invalid_argument"), TEXT("usage: -run=CombatForgeScenario -Data=<CombatForgeData.cfue> -Scenario=<scenario.json> [-Out=<trace>] [-Verbose] [-InWorld]"));
	}

	FString Err;
	TSharedPtr<FCFCompiledData> Data = FCFDataLoader::LoadFile(DataPath, Err);
	if (!Data.IsValid()) return Fail(TEXT("data"), Err);

	FString ScenarioText;
	if (!FFileHelper::LoadFileToString(ScenarioText, *ScenarioPath)) return Fail(TEXT("io_error"), FString::Printf(TEXT("cannot read scenario '%s'"), *ScenarioPath));
	FCFScenario Scenario;
	if (!FCFScenario::ParseJson(ScenarioText, Scenario, Err)) return Fail(TEXT("scenario"), Err);

	FCFScenarioOptions Options;
	Options.bVerboseFrames = FParse::Param(*Params, TEXT("Verbose"));
	Options.StartedAtIso = FDateTime::UtcNow().ToIso8601();
	int32 MaxTicks = 0;
	if (FParse::Value(*Params, TEXT("MaxTicks="), MaxTicks) && MaxTicks > 0) Options.MaxTicks = MaxTicks;
	FString PosesPath;
	Options.bRecordPoses = FParse::Value(*Params, TEXT("Poses="), PosesPath) && !Scenario.bForcedContacts;

	const FCFScenarioResult R = FCFScenarioRunner::Run(Data, Scenario, Options);
	if (!R.bOk && !R.bChainBroken) return Fail(TEXT("scenario_failed"), R.Error);

	if (OutPath.IsEmpty())
	{
		const FString Stem = FPaths::MakeValidFileName(Scenario.Name.IsEmpty() ? FString(TEXT("scenario")) : Scenario.Name).Replace(TEXT(" "), TEXT("_"));
		OutPath = FCFTraceWriter::DefaultTraceDir() / FString::Printf(TEXT("%s_%s.cftrace.jsonl"), *Stem, *FDateTime::UtcNow().ToString(TEXT("%Y%m%d_%H%M%S")));
	}
	OutPath = FPaths::ConvertRelativePathToFull(OutPath);
	IFileManager::Get().MakeDirectory(*FPaths::GetPath(OutPath), true);
	FString Text = FString::Join(R.Lines, TEXT("\n")) + TEXT("\n");
	if (!FFileHelper::SaveStringToFile(Text, *OutPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
	{
		return Fail(TEXT("io_error"), FString::Printf(TEXT("cannot write '%s'"), *OutPath));
	}

	if (Options.bRecordPoses)
	{
		// geometry: where the runner had both roots on every tick (UE axes, cm / deg, the attacker's tick-0 space)
		TArray<FString> PoseLines;
		for (const FCFScenarioPose& Pose : R.Poses)
		{
			PoseLines.Add(FString::Printf(TEXT("{\"tick\":%lld,\"exec\":%d,\"moveId\":%s,\"frame\":%d,\"attacker\":[%.6f,%.6f,%.6f],\"victim\":[%.6f,%.6f,%.6f],\"victimYawDeg\":%.6f}"),
				Pose.Tick, Pose.Exec, *JsonStr(Pose.MoveId), Pose.Frame, Pose.Attacker.X, Pose.Attacker.Y, Pose.Attacker.Z, Pose.Victim.X, Pose.Victim.Y, Pose.Victim.Z, Pose.VictimYawDeg));
		}
		PosesPath = FPaths::ConvertRelativePathToFull(PosesPath);
		IFileManager::Get().MakeDirectory(*FPaths::GetPath(PosesPath), true);
		FFileHelper::SaveStringToFile(FString::Join(PoseLines, TEXT("\n")) + TEXT("\n"), *PosesPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
	}

	if (R.bChainBroken)
	{
		// geometry: the chain broke where a link needed a hit that missed; the trace up to there is written for the comparison
		UE_LOG(LogCombatForgeScenario, Error, TEXT("%s"), *R.Error);
		UE_LOG(LogCombatForgeScenario, Display, TEXT("CF_RESULT {\"ok\":false,\"error\":\"chain_broken\",\"message\":%s,\"trace\":%s,\"exportId\":%s,\"ticks\":%lld,\"executions\":%d,\"contacts\":%d%s}"),
			*JsonStr(R.Error), *JsonStr(OutPath), *JsonStr(Data->ExportId), R.Ticks, R.Executions, R.Contacts, *GeometryFields(Scenario, R));
		return 1;
	}

	FString InWorld = TEXT("null");
	if (FParse::Param(*Params, TEXT("InWorld")))
	{
		FString WorldErr;
		const bool bSame = CombatForge::RunScenarioInWorld(Data, Scenario, R, WorldErr);
		InWorld = FString::Printf(TEXT("{\"ok\":%s,\"error\":%s}"), bSame ? TEXT("true") : TEXT("false"), *JsonStr(WorldErr));
		if (!bSame) UE_LOG(LogCombatForgeScenario, Error, TEXT("in-world replay differs: %s"), *WorldErr);
	}

	UE_LOG(LogCombatForgeScenario, Display,
		TEXT("CF_RESULT {\"ok\":true,\"trace\":%s,\"exportId\":%s,\"exportIdMismatch\":%s,\"engine\":%s,\"ticks\":%lld,\"executions\":%d,\"contacts\":%d,\"cues\":%d,\"events\":%d,\"inWorld\":%s%s}"),
		*JsonStr(OutPath), *JsonStr(Data->ExportId), R.bExportIdMismatch ? TEXT("true") : TEXT("false"), *JsonStr(FCFTraceWriter::EngineName()), R.Ticks, R.Executions,
		R.Contacts, R.Cues, R.Events.Num(), *InWorld, *GeometryFields(Scenario, R));
	return 0;
}
