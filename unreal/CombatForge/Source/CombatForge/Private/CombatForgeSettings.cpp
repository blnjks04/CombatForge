#include "CombatForgeSettings.h"

#include "CombatForgeCamera.h"
#include "Misc/Paths.h"

TSharedPtr<FCFCompiledData> UCombatForgeDataAsset::Parse(FString& OutError) const
{
	TSharedPtr<FCFCompiledData> Data = FCFDataLoader::ParseJson(JsonText, OutError);
	if (Data.IsValid()) Data->Source = GetPathName();
	return Data;
}

UCombatForgeSettings::UCombatForgeSettings()
{
	CategoryName = TEXT("Plugins");
	SectionName = TEXT("CombatForge");
	CameraModifierClass = UCFCameraModifier::StaticClass();
}

FString UCombatForgeSettings::ResolvedDataFilePath() const
{
	FString Path = DataFilePath.TrimStartAndEnd();
	if (Path.IsEmpty()) return Path;
	if (FPaths::IsRelative(Path)) Path = FPaths::Combine(FPaths::ProjectDir(), Path);
	return FPaths::ConvertRelativePathToFull(Path);
}
