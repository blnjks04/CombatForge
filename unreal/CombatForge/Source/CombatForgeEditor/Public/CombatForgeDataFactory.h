// Imports a compiled CombatForge data file (.cfue, combatforge.ue.v1) as a UCombatForgeDataAsset, with reimport.
#pragma once

#include "CoreMinimal.h"
#include "EditorReimportHandler.h"
#include "Factories/Factory.h"
#include "CombatForgeDataFactory.generated.h"

UCLASS()
class COMBATFORGEEDITOR_API UCombatForgeDataFactory : public UFactory, public FReimportHandler
{
	GENERATED_BODY()

public:
	UCombatForgeDataFactory();

	virtual UObject* FactoryCreateText(UClass* InClass, UObject* InParent, FName InName, EObjectFlags Flags, UObject* Context,
		const TCHAR* Type, const TCHAR*& Buffer, const TCHAR* BufferEnd, FFeedbackContext* Warn) override;

	// FReimportHandler
	virtual bool CanReimport(UObject* Obj, TArray<FString>& OutFilenames) override;
	virtual void SetReimportPaths(UObject* Obj, const TArray<FString>& NewReimportPaths) override;
	virtual EReimportResult::Type Reimport(UObject* Obj) override;
};
