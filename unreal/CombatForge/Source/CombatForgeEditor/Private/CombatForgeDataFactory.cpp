#include "CombatForgeDataFactory.h"

#include "CombatForgeData.h"
#include "CombatForgeSettings.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

UCombatForgeDataFactory::UCombatForgeDataFactory()
{
	SupportedClass = UCombatForgeDataAsset::StaticClass();
	bCreateNew = false;
	bEditorImport = true;
	bText = true;
	Formats.Add(TEXT("cfue;CombatForge compiled data"));
}

UObject* UCombatForgeDataFactory::FactoryCreateText(UClass* InClass, UObject* InParent, FName InName, EObjectFlags Flags, UObject* Context,
	const TCHAR* Type, const TCHAR*& Buffer, const TCHAR* BufferEnd, FFeedbackContext* Warn)
{
	const FString Json(UE_PTRDIFF_TO_INT32(BufferEnd - Buffer), Buffer);
	FString Error;
	TSharedPtr<FCFCompiledData> Data = FCFDataLoader::ParseJson(Json, Error);
	if (!Data.IsValid())
	{
		Warn->Logf(ELogVerbosity::Error, TEXT("CombatForge import failed: %s"), *Error);
		return nullptr;
	}
	UCombatForgeDataAsset* Asset = NewObject<UCombatForgeDataAsset>(InParent, InClass, InName, Flags);
	Asset->JsonText = Json;
	Asset->ExportId = Data->ExportId;
	Asset->SourceFile = GetCurrentFilename();
	return Asset;
}

bool UCombatForgeDataFactory::CanReimport(UObject* Obj, TArray<FString>& OutFilenames)
{
	const UCombatForgeDataAsset* Asset = Cast<UCombatForgeDataAsset>(Obj);
	if (!Asset) return false;
	OutFilenames.Add(Asset->SourceFile);
	return true;
}

void UCombatForgeDataFactory::SetReimportPaths(UObject* Obj, const TArray<FString>& NewReimportPaths)
{
	UCombatForgeDataAsset* Asset = Cast<UCombatForgeDataAsset>(Obj);
	if (Asset && NewReimportPaths.Num() > 0) Asset->SourceFile = NewReimportPaths[0];
}

EReimportResult::Type UCombatForgeDataFactory::Reimport(UObject* Obj)
{
	UCombatForgeDataAsset* Asset = Cast<UCombatForgeDataAsset>(Obj);
	if (!Asset || Asset->SourceFile.IsEmpty() || !FPaths::FileExists(Asset->SourceFile)) return EReimportResult::Failed;
	FString Json;
	if (!FFileHelper::LoadFileToString(Json, *Asset->SourceFile)) return EReimportResult::Failed;
	FString Error;
	TSharedPtr<FCFCompiledData> Data = FCFDataLoader::ParseJson(Json, Error);
	if (!Data.IsValid())
	{
		UE_LOG(LogTemp, Error, TEXT("CombatForge reimport failed: %s"), *Error);
		return EReimportResult::Failed;
	}
	Asset->Modify();
	Asset->JsonText = Json;
	Asset->ExportId = Data->ExportId;
	Asset->MarkPackageDirty();
	return EReimportResult::Succeeded;
}
