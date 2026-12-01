// Geometry self test (editor, headless): CombatForge::RunGeometryTest, see CombatForgeInWorldRunner.h.
//
// The expectations come from the studio (src/features/exporters/ueGeometry.ts -> geometry.cfgeomtest.json), worked out with
// lib/targeting, lib/feelTimeline and lib/hurtbox for the geometry scenario conventions G1-G13 (docs/phase5-contract.md
// 4.2): chain carry and lock-on, a follow-up tested against a sliding victim, tracking turn and warp with a lateral offset,
// an enemy with a weak point and a bone-attached hitbox. Each case runs through the headless runner (every contact, the
// attacker's and the victim's root on the listed ticks, the unattached hitboxes) and through the game path in a transient
// world, which must produce the same events.
#include "CombatForgeInWorldRunner.h"

#include "Dom/JsonObject.h"
#include "Misc/FileHelper.h"
#include "Policies/CondensedJsonPrintPolicy.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"

DEFINE_LOG_CATEGORY_STATIC(LogCombatForgeGeometryTest, Log, All);

namespace
{
	struct FReport
	{
		TArray<FString> Lines;
		int32 Failures = 0;

		bool Check(bool bOk, const FString& What)
		{
			Lines.Add(FString::Printf(TEXT("%s %s"), bOk ? TEXT("ok  ") : TEXT("FAIL"), *What));
			UE_LOG(LogCombatForgeGeometryTest, Display, TEXT("%s %s"), bOk ? TEXT("ok  ") : TEXT("FAIL"), *What);
			if (!bOk) ++Failures;
			return bOk;
		}
	};

	FString ToJson(const TSharedPtr<FJsonObject>& O)
	{
		FString Out;
		const TSharedRef<TJsonWriter<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>> W = TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Out);
		FJsonSerializer::Serialize(O.ToSharedRef(), W);
		return Out;
	}

	FVector Vec3(const TSharedPtr<FJsonObject>& O, const TCHAR* Key)
	{
		const TArray<TSharedPtr<FJsonValue>>* A = nullptr;
		if (!O->TryGetArrayField(Key, A) || !A || A->Num() < 3) return FVector::ZeroVector;
		return FVector((*A)[0]->AsNumber(), (*A)[1]->AsNumber(), (*A)[2]->AsNumber());
	}

	FString ContactLine(int32 Exec, const FString& MoveId, const FString& HitboxId, int32 Frame, int64 Tick, const FString& HurtboxId)
	{
		return FString::Printf(TEXT("exec %d %s/%s frame %d tick %lld on %s"), Exec, *MoveId, *HitboxId, Frame, Tick, *HurtboxId);
	}
}

namespace CombatForge
{
	bool RunGeometryTest(const FString& ExpectPath, FString& OutReport)
	{
		FReport R;
		FString Text;
		TSharedPtr<FJsonObject> Root;
		if (!FFileHelper::LoadFileToString(Text, *ExpectPath) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Root) || !Root.IsValid())
		{
			OutReport = FString::Printf(TEXT("cannot read '%s'"), *ExpectPath);
			return false;
		}
		FString Format;
		Root->TryGetStringField(TEXT("format"), Format);
		if (!R.Check(Format == TEXT("combatforge.geometrytest.v1"), FString::Printf(TEXT("format %s"), *Format)))
		{
			OutReport = FString::Join(R.Lines, TEXT("\n"));
			return false;
		}
		const TSharedPtr<FJsonObject>* DataObj = nullptr;
		FString Err;
		TSharedPtr<FCFCompiledData> Data;
		if (Root->TryGetObjectField(TEXT("data"), DataObj) && DataObj) Data = FCFDataLoader::ParseJson(ToJson(*DataObj), Err);
		if (!R.Check(Data.IsValid(), FString::Printf(TEXT("embedded data %s %s"), Data.IsValid() ? *Data->ExportId : TEXT(""), *Err)))
		{
			OutReport = FString::Join(R.Lines, TEXT("\n"));
			return false;
		}
		double TolCm = 0.01;
		double TolDeg = 0.01;
		const TSharedPtr<FJsonObject>* Tol = nullptr;
		if (Root->TryGetObjectField(TEXT("tolerance"), Tol) && Tol)
		{
			(*Tol)->TryGetNumberField(TEXT("cm"), TolCm);
			(*Tol)->TryGetNumberField(TEXT("deg"), TolDeg);
		}

		const TArray<TSharedPtr<FJsonValue>>* Cases = nullptr;
		Root->TryGetArrayField(TEXT("cases"), Cases);
		R.Check(Cases && Cases->Num() > 0, TEXT("cases present"));
		for (const TSharedPtr<FJsonValue>& CV : Cases ? *Cases : TArray<TSharedPtr<FJsonValue>>())
		{
			const TSharedPtr<FJsonObject> C = CV->AsObject();
			FString Id;
			C->TryGetStringField(TEXT("id"), Id);
			const TSharedPtr<FJsonObject>* ScenObj = nullptr;
			const TSharedPtr<FJsonObject>* Expect = nullptr;
			FCFScenario Scenario;
			if (!C->TryGetObjectField(TEXT("scenario"), ScenObj) || !C->TryGetObjectField(TEXT("expect"), Expect) ||
				!FCFScenario::ParseJson(ToJson(*ScenObj), Scenario, Err))
			{
				R.Check(false, FString::Printf(TEXT("%s: scenario / expect (%s)"), *Id, *Err));
				continue;
			}
			FCFScenarioOptions Options;
			Options.bRecordPoses = true;
			const FCFScenarioResult Run = FCFScenarioRunner::Run(Data, Scenario, Options);
			if (!R.Check(Run.bOk, FString::Printf(TEXT("%s: runs (%s)"), *Id, *Run.Error))) continue;

			// every contact, in order (G5, G8)
			TArray<FString> Got;
			for (const FCFTraceEvent& E : Run.Events)
			{
				if (E.Type == FCFTraceEvent::EType::Contact) Got.Add(ContactLine(E.Exec, E.MoveId, E.HitboxId, E.Frame, E.Tick, E.HurtboxId));
			}
			TArray<FString> Want;
			const TArray<TSharedPtr<FJsonValue>>* Contacts = nullptr;
			(*Expect)->TryGetArrayField(TEXT("contacts"), Contacts);
			for (const TSharedPtr<FJsonValue>& V : Contacts ? *Contacts : TArray<TSharedPtr<FJsonValue>>())
			{
				const TSharedPtr<FJsonObject> O = V->AsObject();
				Want.Add(ContactLine((int32)O->GetNumberField(TEXT("exec")), O->GetStringField(TEXT("moveId")), O->GetStringField(TEXT("hitboxId")),
					(int32)O->GetNumberField(TEXT("frame")), (int64)O->GetNumberField(TEXT("tick")), O->GetStringField(TEXT("hurtboxId"))));
			}
			R.Check(Got == Want, FString::Printf(TEXT("%s: contacts [%s] (studio [%s])"), *Id, *FString::Join(Got, TEXT("; ")), *FString::Join(Want, TEXT("; "))));

			// roots on the listed ticks (G1, G3, G4, G6, G10-G13)
			const TArray<TSharedPtr<FJsonValue>>* Poses = nullptr;
			(*Expect)->TryGetArrayField(TEXT("poses"), Poses);
			int32 PoseOk = 0;
			int32 PoseN = 0;
			for (const TSharedPtr<FJsonValue>& V : Poses ? *Poses : TArray<TSharedPtr<FJsonValue>>())
			{
				const TSharedPtr<FJsonObject> O = V->AsObject();
				const int64 Tick = (int64)O->GetNumberField(TEXT("tick"));
				const FVector WA = Vec3(O, TEXT("attacker"));
				const FVector WV = Vec3(O, TEXT("victim"));
				const double WVy = O->GetNumberField(TEXT("victimYawDeg"));
				const int32 WFrame = (int32)O->GetNumberField(TEXT("frame"));
				const int32 WExec = (int32)O->GetNumberField(TEXT("exec"));
				++PoseN;
				const FCFScenarioPose* P = Run.Poses.FindByPredicate([Tick](const FCFScenarioPose& X) { return X.Tick == Tick; });
				const bool bOk = P && P->Exec == WExec && P->Frame == WFrame && FMath::Abs(P->Attacker.X - WA.X) <= TolCm && FMath::Abs(P->Attacker.Y - WA.Y) <= TolCm &&
					FMath::Abs(FMath::FindDeltaAngleDegrees(P->Attacker.Z, WA.Z)) <= TolDeg && FVector::Dist(P->Victim, WV) <= TolCm &&
					FMath::Abs(FMath::FindDeltaAngleDegrees(P->VictimYawDeg, WVy)) <= TolDeg;
				if (bOk)
				{
					++PoseOk;
					continue;
				}
				R.Check(false, P ? FString::Printf(TEXT("%s tick %lld: exec %d frame %d attacker (%.4f, %.4f, %.4f) victim (%.4f, %.4f, %.4f) yaw %.4f; studio exec %d frame %d attacker (%.4f, %.4f, %.4f) victim (%.4f, %.4f, %.4f) yaw %.4f"),
					*Id, Tick, P->Exec, P->Frame, P->Attacker.X, P->Attacker.Y, P->Attacker.Z, P->Victim.X, P->Victim.Y, P->Victim.Z, P->VictimYawDeg, WExec, WFrame, WA.X, WA.Y, WA.Z, WV.X, WV.Y, WV.Z, WVy)
					: FString::Printf(TEXT("%s tick %lld: no pose"), *Id, Tick));
			}
			R.Check(PoseOk == PoseN && PoseN > 0, FString::Printf(TEXT("%s: %d / %d roots within %.3f cm / %.3f deg"), *Id, PoseOk, PoseN, TolCm, TolDeg));

			// bone / socket hitboxes (G7)
			TArray<FString> GotU;
			for (const FCFUnattachedHitbox& U : Run.Unattached) GotU.Add(FString::Printf(TEXT("%s/%s@%s"), *U.MoveId, *U.HitboxId, *U.Bone));
			TArray<FString> WantU;
			const TArray<TSharedPtr<FJsonValue>>* Un = nullptr;
			(*Expect)->TryGetArrayField(TEXT("unattached"), Un);
			for (const TSharedPtr<FJsonValue>& V : Un ? *Un : TArray<TSharedPtr<FJsonValue>>())
			{
				const TSharedPtr<FJsonObject> O = V->AsObject();
				WantU.Add(FString::Printf(TEXT("%s/%s@%s"), *O->GetStringField(TEXT("moveId")), *O->GetStringField(TEXT("hitboxId")), *O->GetStringField(TEXT("bone"))));
			}
			R.Check(GotU == WantU, FString::Printf(TEXT("%s: unattached [%s]"), *Id, *FString::Join(GotU, TEXT(", "))));

			// the game path places things the same way (component targeting / carry / lock-on, victims moved by knockback)
			FString WorldErr;
			R.Check(RunScenarioInWorld(Data, Scenario, Run, WorldErr), FString::Printf(TEXT("%s: in-world replay gives the same events %s"), *Id, *WorldErr));
		}
		OutReport = FString::Printf(TEXT("%d checks, %d failed\n%s"), R.Lines.Num(), R.Failures, *FString::Join(R.Lines, TEXT("\n")));
		return R.Failures == 0;
	}
}
