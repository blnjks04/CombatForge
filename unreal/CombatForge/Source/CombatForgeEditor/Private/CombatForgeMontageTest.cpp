// Montage path test (editor, headless): CombatForge::RunMontageTest, see CombatForgeInWorldRunner.h.
//
// Everything is built from engine content in memory (nothing is saved): one animation sequence per montage path of the data
// on /Engine/EngineMeshes/SkeletalCube's skeleton, one montage per sequence (the editor's montage factory), at the data's
// montage paths. Then:
//  1. Content/Python/combatforge_montages.py stamps them; every CF3_* notify is checked against the compiled data (montage
//     time of its frame, anim speed included), and a user track survives.
//  2. A move whose clipBinding has a rootMotionBone becomes a root-motion montage; in the world the actor travels exactly
//     the clock's root motion and the paused montage extracts none (no double travel).
//  3. Every combo route plays in a game world on skeletal-mesh fighters: each tick the montage position equals the clock's
//     montage time (through freeze stops, slow stops and link hand-overs, with the link's blend), and the presentation
//     defaults act (knockback / launch moves the victim, hit flash overlay, reaction tags, camera trauma).
//  4. Duel guard (startup, front arc, guard break) and the charge damage scale.
//  5. The .cfue import factory and reimport, the data asset fallback, and hot reload of Data File Path between moves.
#include "CombatForgeInWorldRunner.h"

#include "AbilitySystemComponent.h"
#include "AbilitySystemGlobals.h"
#include "Animation/AnimInstance.h"
#include "Animation/AnimMontage.h"
#include "Animation/AnimSequence.h"
#include "Animation/AnimData/IAnimationDataController.h"
#include "Animation/AnimData/IAnimationDataModel.h"
#include "AssetRegistry/AssetRegistryModule.h"
#include "CombatForgeAbility.h"
#include "CombatForgeAttributes.h"
#include "CombatForgeComponent.h"
#include "CombatForgeDataFactory.h"
#include "CombatForgeNotifies.h"
#include "CombatForgeSettings.h"
#include "CombatForgeSubsystem.h"
#include "CombatForgeTags.h"
#include "Components/CapsuleComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/World.h"
#include "Factories/Factory.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/WorldSettings.h"
#include "HAL/FileManager.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/App.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Paths.h"
#include "ReferenceSkeleton.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "UObject/Package.h"

DEFINE_LOG_CATEGORY_STATIC(LogCombatForgeMontageTest, Log, All);

namespace
{
	constexpr double TickSeconds = 1.0 / 60.0;

	struct FReport
	{
		TArray<FString> Lines;
		int32 Failures = 0;

		bool Check(bool bOk, const FString& What)
		{
			Lines.Add(FString::Printf(TEXT("%s %s"), bOk ? TEXT("ok  ") : TEXT("FAIL"), *What));
			UE_LOG(LogCombatForgeMontageTest, Display, TEXT("%s %s"), bOk ? TEXT("ok  ") : TEXT("FAIL"), *What);
			if (!bOk) ++Failures;
			return bOk;
		}
	};

	FString ObjectPath(const FString& PackagePath)
	{
		return PackagePath.Contains(TEXT(".")) ? PackagePath : PackagePath + TEXT(".") + FPackageName::GetShortName(PackagePath);
	}

	/** Seconds of montage a move needs (its montage time at the last frame + 1, anim speed included). */
	double MoveLengthSec(const FCFMove& M)
	{
		return FMath::Max(M.MontageTimeAt(M.TotalFrames), M.TotalFrames / 60.0);
	}

	/** A 60 fps sequence on `Skeleton`: every bone at its reference pose, the root travelling `RootTravel` (cm) linearly. */
	UAnimSequence* MakeSequence(const FString& PackagePath, USkeleton* Skeleton, double LengthSec, const FVector& RootTravel)
	{
		UPackage* Pkg = CreatePackage(*PackagePath);
		Pkg->SetPackageFlags(PKG_NewlyCreated);
		UAnimSequence* Seq = NewObject<UAnimSequence>(Pkg, *FPackageName::GetShortName(PackagePath), RF_Public | RF_Standalone | RF_Transactional);
		Seq->SetSkeleton(Skeleton);
		const int32 Frames = FMath::Max(2, FMath::CeilToInt32(LengthSec * 60.0) + 1);
		IAnimationDataController& Ctrl = Seq->GetController();
		Ctrl.OpenBracket(FText::FromString(TEXT("CombatForge test")), false);
		Ctrl.InitializeModel();
		Ctrl.SetFrameRate(FFrameRate(60, 1), false);
		Ctrl.SetNumberOfFrames(FFrameNumber(Frames - 1), false);
		const FReferenceSkeleton& Ref = Skeleton->GetReferenceSkeleton();
		for (int32 B = 0; B < Ref.GetRawBoneNum(); ++B)
		{
			const FName Bone = Ref.GetBoneName(B);
			const FTransform& T = Ref.GetRefBonePose()[B];
			TArray<FVector3f> Pos;
			TArray<FQuat4f> Rot;
			TArray<FVector3f> Scl;
			for (int32 K = 0; K < Frames; ++K)
			{
				const double U = (double)K / (Frames - 1);
				Pos.Add(FVector3f(T.GetLocation() + (B == 0 ? RootTravel * U : FVector::ZeroVector)));
				Rot.Add(FQuat4f(T.GetRotation()));
				Scl.Add(FVector3f(T.GetScale3D()));
			}
			Ctrl.AddBoneCurve(Bone, false);
			Ctrl.SetBoneTrackKeys(Bone, Pos, Rot, Scl, false);
		}
		Ctrl.NotifyPopulated();
		Ctrl.CloseBracket(false);
		FAssetRegistryModule::AssetCreated(Seq);
		return Seq;
	}

	/** A montage of `Seq` made by the editor's own montage factory (default slot, one section), at `PackagePath`. */
	UAnimMontage* MakeMontage(const FString& PackagePath, UAnimSequence* Seq)
	{
		UClass* FactoryClass = FindObject<UClass>(nullptr, TEXT("/Script/UnrealEd.AnimMontageFactory"));
		if (!FactoryClass) return nullptr;
		UFactory* Factory = NewObject<UFactory>(GetTransientPackage(), FactoryClass);
		if (FObjectProperty* P = FindFProperty<FObjectProperty>(FactoryClass, TEXT("SourceAnimation"))) P->SetObjectPropertyValue_InContainer(Factory, Seq);
		if (FObjectProperty* P = FindFProperty<FObjectProperty>(FactoryClass, TEXT("TargetSkeleton"))) P->SetObjectPropertyValue_InContainer(Factory, Seq->GetSkeleton());
		UPackage* Pkg = CreatePackage(*PackagePath);
		Pkg->SetPackageFlags(PKG_NewlyCreated);
		UAnimMontage* M = Cast<UAnimMontage>(Factory->FactoryCreateNew(UAnimMontage::StaticClass(), Pkg, *FPackageName::GetShortName(PackagePath),
			RF_Public | RF_Standalone | RF_Transactional, nullptr, GWarn));
		if (!M) return nullptr;
		M->BlendIn.SetBlendTime(0.f);
		M->BlendOut.SetBlendTime(0.f);
		FAssetRegistryModule::AssetCreated(M);
		return M;
	}

	FString TrackName(const UAnimMontage* M, const FAnimNotifyEvent& E)
	{
		return M->AnimNotifyTracks.IsValidIndex(E.TrackIndex) ? M->AnimNotifyTracks[E.TrackIndex].TrackName.ToString() : FString();
	}

	/** CF3_<Base> or one of its lanes CF3_<Base>_2, ... (notifies starting together, see combatforge_montages.lane_track). */
	bool OnLane(const FString& Track, const FString& Base)
	{
		const FString Name = TEXT("CF3_") + Base;
		return Track == Name || Track.StartsWith(Name + TEXT("_"));
	}

	/** Montage time a CF3 notify of `Frame` sits at (combatforge_montages.py montage_time). */
	double PyMontageTime(const FCFMove& M, int32 Frame)
	{
		return M.MontageTimeAt(FMath::Clamp(Frame, 0, M.TotalFrames));
	}

	/** Checks the CF3 notifies the Python step stamped for `Move` on `Montage`. */
	void CheckNotifies(FReport& R, const FCFMove& Move, const UAnimMontage* Montage)
	{
		const double Length = Montage->GetPlayLength();
		int32 Windows = 0, Hitboxes = 0, Cues = 0, Bad = 0;
		FString FirstBad;
		auto Near = [](double A, double B) { return FMath::Abs(A - B) < 1e-3; };
		auto Bad1 = [&](const FString& S) { if (Bad++ == 0) FirstBad = S; };
		for (const FCFWindow& W : Move.Windows)
		{
			const double Start = PyMontageTime(Move, W.StartFrame);
			const double Dur = FMath::Min(FMath::Max(1.0 / 240.0, PyMontageTime(Move, W.EndFrame + 1) - Start), Length - Start);
			const FAnimNotifyEvent* Found = Montage->Notifies.FindByPredicate([&](const FAnimNotifyEvent& E)
			{
				const UCFAnimNotifyState_Window* N = Cast<UCFAnimNotifyState_Window>(E.NotifyStateClass);
				return N && N->MoveId == Move.Id && N->WindowId == W.Id;
			});
			if (!Found) { Bad1(FString::Printf(TEXT("window %s missing"), *W.Id)); continue; }
			++Windows;
			if (!Near(Found->GetTriggerTime(), Start) || !Near(Found->GetDuration(), Dur) || !OnLane(TrackName(Montage, *Found), TEXT("Windows")))
			{
				Bad1(FString::Printf(TEXT("window %s at %.4f+%.4f on %s, want %.4f+%.4f"), *W.Id, Found->GetTriggerTime(), Found->GetDuration(), *TrackName(Montage, *Found), Start, Dur));
			}
		}
		for (const FCFHitbox& H : Move.Hitboxes)
		{
			const double Start = PyMontageTime(Move, H.StartFrame);
			const FAnimNotifyEvent* Found = Montage->Notifies.FindByPredicate([&](const FAnimNotifyEvent& E)
			{
				const UCFAnimNotifyState_Hitbox* N = Cast<UCFAnimNotifyState_Hitbox>(E.NotifyStateClass);
				return N && N->MoveId == Move.Id && N->HitboxId == H.Id;
			});
			if (!Found) { Bad1(FString::Printf(TEXT("hitbox %s missing"), *H.Id)); continue; }
			++Hitboxes;
			const UCFAnimNotifyState_Hitbox* N = Cast<UCFAnimNotifyState_Hitbox>(Found->NotifyStateClass);
			if (!Near(Found->GetTriggerTime(), Start) || !FMath::IsNearlyEqual(N->Radius, H.RadiusCm, 1e-3f) || !FMath::IsNearlyEqual(N->Damage, H.Damage, 1e-3f)
				|| !OnLane(TrackName(Montage, *Found), TEXT("Hitboxes")))
			{
				Bad1(FString::Printf(TEXT("hitbox %s at %.4f, want %.4f"), *H.Id, Found->GetTriggerTime(), Start));
			}
		}
		for (const FCFCue& C : Move.Cues)
		{
			if (!C.bCanFire) continue;
			int32 Frame = INDEX_NONE;
			if (C.Trigger == ECFCueTrigger::Frame) Frame = C.Frame + C.DelayFrames;
			else if (C.Trigger == ECFCueTrigger::OnWhiff) Frame = Move.WhiffFrame == INDEX_NONE ? INDEX_NONE : Move.WhiffFrame + C.DelayFrames;
			else
			{
				for (const FCFContactSpec& S : Move.Contacts)
				{
					if (C.HitboxId.IsEmpty() || S.HitboxId == C.HitboxId)
					{
						Frame = S.Frame + C.DelayFrames;
						break;
					}
				}
			}
			if (Frame == INDEX_NONE) continue;
			const double At = PyMontageTime(Move, Frame);
			if (At > Length) continue;
			const FAnimNotifyEvent* Found = Montage->Notifies.FindByPredicate([&](const FAnimNotifyEvent& E)
			{
				const UCFAnimNotify_Cue* N = Cast<UCFAnimNotify_Cue>(E.Notify);
				return N && N->MoveId == Move.Id && N->CueId == C.Id;
			});
			if (!Found) { Bad1(FString::Printf(TEXT("cue %s missing"), *C.Id)); continue; }
			++Cues;
			if (!Near(Found->GetTriggerTime(), At) || !OnLane(TrackName(Montage, *Found), TEXT("Cues")))
			{
				Bad1(FString::Printf(TEXT("cue %s at %.4f, want %.4f"), *C.Id, Found->GetTriggerTime(), At));
			}
		}
		R.Check(Bad == 0, FString::Printf(TEXT("CF3 notifies of %s: %d windows, %d hitboxes, %d cues at montage time%s%s"), *Move.Id, Windows, Hitboxes, Cues,
			Move.MontageTimeByFrame.Num() > 0 ? TEXT(" (anim speed)") : TEXT(""), Bad ? *FString::Printf(TEXT(": %d wrong, first: %s"), Bad, *FirstBad) : TEXT("")));
	}

	/** A transient game world with the CombatForge subsystem on manual stepping. */
	struct FTestWorld
	{
		UWorld* World = nullptr;
		UCombatForgeSubsystem* S = nullptr;

		bool Create(TSharedPtr<const FCFCompiledData> Data)
		{
			World = UWorld::CreateWorld(EWorldType::Game, false, TEXT("CombatForgeMontageTestWorld"));
			FWorldContext& Context = GEngine->CreateNewWorldContext(EWorldType::Game);
			Context.SetCurrentWorld(World);
			World->InitializeActorsForPlay(FURL());
			World->BeginPlay();
			if (!World->HasBegunPlay()) World->GetWorldSettings()->NotifyBeginPlay();
			S = World->GetSubsystem<UCombatForgeSubsystem>();
			if (!S) return false;
			S->SetManualStepping(true);
			if (Data.IsValid()) S->SetData(MakeShared<FCFCompiledData>(*Data)); // else the data of the settings (file or asset)
			return true;
		}

		~FTestWorld()
		{
			if (World)
			{
				World->EndPlay(EEndPlayReason::Quit);
				GEngine->DestroyWorldContext(World);
				World->DestroyWorld(false);
			}
		}

		ACFTrainingFighter* Spawn(const FString& Id, ECFFighterKind Kind, int32 Team, const FVector& Feet, double Yaw, USkeletalMesh* Mesh)
		{
			FActorSpawnParameters Params;
			Params.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
			Params.bDeferConstruction = true;
			const float HalfHeight = GetDefault<ACFTrainingFighter>()->GetCapsuleComponent()->GetUnscaledCapsuleHalfHeight();
			const FTransform T(FRotator(0.0, Yaw, 0.0), Feet + FVector(0.0, 0.0, HalfHeight));
			ACFTrainingFighter* A = World->SpawnActor<ACFTrainingFighter>(ACFTrainingFighter::StaticClass(), T, Params);
			if (!A) return nullptr;
			A->CombatForge->FighterId = Id;
			A->CombatForge->Kind = Kind;
			A->CombatForge->Team = Team;
			A->FinishSpawning(T);
			if (Mesh)
			{
				USkeletalMeshComponent* SK = A->GetMesh();
				SK->SetSkeletalMesh(Mesh);
				SK->SetAnimationMode(EAnimationMode::AnimationBlueprint);
				SK->SetAnimInstanceClass(UAnimInstance::StaticClass());
				SK->InitAnim(true);
			}
			return A;
		}

		/** One clock tick, then the meshes' animation update (a paused montage must not move, nor extract root motion). */
		void Step(const TArray<ACFTrainingFighter*>& Fighters, FVector* OutExtractedRootMotion = nullptr)
		{
			S->StepOnce();
			for (ACFTrainingFighter* F : Fighters)
			{
				if (!F || !F->GetMesh()->GetAnimInstance()) continue;
				F->GetMesh()->TickAnimation((float)TickSeconds, false);
				const FRootMotionMovementParams RM = F->GetMesh()->GetAnimInstance()->ConsumeExtractedRootMotion(1.f);
				if (OutExtractedRootMotion && RM.bHasRootMotion) *OutExtractedRootMotion += RM.GetRootMotionTransform().GetTranslation();
			}
		}
	};

	/** The link of `From` that leads to `To` (first in authored order). */
	const FCFLink* LinkTo(const FCFMove& From, const FString& To)
	{
		return From.Links.FindByPredicate([&](const FCFLink& L) { return L.TargetMoveId == To; });
	}
}

bool CombatForge::RunMontageTest(const FString& DataPathIn, FString& OutReport)
{
	FReport R;
	auto Finish = [&]()
	{
		OutReport = FString::Printf(TEXT("%d checks, %d failed\n"), R.Lines.Num(), R.Failures) + FString::Join(R.Lines, TEXT("\n"));
		return R.Failures == 0;
	};
	if (!GEngine) { R.Check(false, TEXT("engine")); return Finish(); }
	if (!UAbilitySystemGlobals::Get().IsAbilitySystemGlobalsInitialized()) UAbilitySystemGlobals::Get().InitGlobalData();

	// ---------------------------------------------------------------------------------------------- data (+ rootMotionBone)
	FString Text;
	if (!R.Check(!DataPathIn.IsEmpty() && FFileHelper::LoadFileToString(Text, *DataPathIn), FString::Printf(TEXT("read data %s"), *DataPathIn))) return Finish();
	TSharedPtr<FJsonObject> Doc;
	if (!R.Check(FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Doc) && Doc.IsValid(), TEXT("parse data"))) return Finish();
	USkeletalMesh* Cube = LoadObject<USkeletalMesh>(nullptr, TEXT("/Engine/EngineMeshes/SkeletalCube.SkeletalCube"));
	USkeleton* Skeleton = Cube ? Cube->GetSkeleton() : nullptr;
	if (!R.Check(Skeleton != nullptr, TEXT("engine content /Engine/EngineMeshes/SkeletalCube and its skeleton"))) return Finish();
	const FName RootBone = Skeleton->GetReferenceSkeleton().GetBoneName(0);

	// The first move with root motion and no targeting gets clipBinding.rootMotionBone (what the studio exports once a clip's
	// travel was extracted along that bone).
	FString RootMotionMoveId;
	for (const TSharedPtr<FJsonValue>& V : Doc->GetArrayField(TEXT("moves")))
	{
		const TSharedPtr<FJsonObject> M = V->AsObject();
		const TArray<TSharedPtr<FJsonValue>>* Rm = nullptr;
		const bool bRm = M->TryGetArrayField(TEXT("rootMotionByFrame"), Rm) && Rm->Num() > 0;
		if (bRm && !M->HasTypedField<EJson::Object>(TEXT("targeting")) && RootMotionMoveId.IsEmpty())
		{
			RootMotionMoveId = M->GetStringField(TEXT("id"));
			TSharedPtr<FJsonObject> Cb = MakeShared<FJsonObject>();
			Cb->SetStringField(TEXT("clipName"), TEXT("SkeletalCube_Test"));
			Cb->SetNumberField(TEXT("startTimeSec"), 0.0);
			Cb->SetStringField(TEXT("rootMotionBone"), RootBone.ToString());
			M->SetObjectField(TEXT("clipBinding"), Cb);
		}
	}
	const FString TestDataPath = FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir() / TEXT("CombatForge/MontageTest/CombatForgeData.cfue"));
	{
		FString Out;
		FJsonSerializer::Serialize(Doc.ToSharedRef(), TJsonWriterFactory<>::Create(&Out));
		IFileManager::Get().MakeDirectory(*FPaths::GetPath(TestDataPath), true);
		FFileHelper::SaveStringToFile(Out, *TestDataPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
	}
	FString Err;
	TSharedPtr<FCFCompiledData> Data = FCFDataLoader::LoadFile(TestDataPath, Err);
	if (!R.Check(Data.IsValid(), FString::Printf(TEXT("load test data (%s)"), *Err))) return Finish();
	R.Check(!RootMotionMoveId.IsEmpty() && Data->FindMove(RootMotionMoveId)->ClipRootMotionBone == RootBone.ToString(),
		FString::Printf(TEXT("clipBinding.rootMotionBone '%s' on %s reaches the compiled data"), *RootBone.ToString(), *RootMotionMoveId));

	// ---------------------------------------------------------------------------------------------- content
	TMap<FString, UAnimMontage*> Montages;
	TMap<FString, double> LengthByPath;
	TMap<FString, FVector> TravelByPath;
	for (const FCFMove& M : Data->Moves)
	{
		if (M.Montage.IsEmpty()) continue;
		double& L = LengthByPath.FindOrAdd(M.Montage);
		L = FMath::Max(L, MoveLengthSec(M));
		if (M.Id == RootMotionMoveId && M.RootMotionByFrame.Num() > 0)
		{
			const FVector Last = M.RootMotionByFrame.Last();
			TravelByPath.Add(M.Montage, FVector(Last.X, Last.Y, 0.0)); // the clip itself travels: the plugin must not apply it twice
		}
	}
	for (const TPair<FString, double>& P : LengthByPath)
	{
		const FString SeqPath = FPackageName::GetLongPackagePath(P.Key) / (TEXT("SEQ_") + FPackageName::GetShortName(P.Key));
		UAnimSequence* Seq = MakeSequence(SeqPath, Skeleton, P.Value, TravelByPath.FindRef(P.Key));
		UAnimMontage* Montage = Seq ? MakeMontage(P.Key, Seq) : nullptr;
		if (Montage)
		{
			// a user notify track: the Python step must leave it alone
			const int32 Track = Montage->AnimNotifyTracks.Add(FAnimNotifyTrack(TEXT("CF_UserTrack"), FLinearColor::White));
			FAnimNotifyEvent& E = Montage->Notifies.AddDefaulted_GetRef();
			E.NotifyName = TEXT("UserNotify");
			E.Link(Montage, 0.f);
			E.TrackIndex = Track;
			Montage->RefreshCacheData();
			Montages.Add(P.Key, Montage);
		}
	}
	if (!R.Check(Montages.Num() == LengthByPath.Num() && Montages.Num() > 0,
		FString::Printf(TEXT("%d sequences + montages built on %s (montage factory)"), Montages.Num(), *Skeleton->GetPathName()))) return Finish();

	// ---------------------------------------------------------------------------------------------- 1. the Python step
	FString Py = FString::Printf(TEXT("py import importlib, combatforge_montages; importlib.reload(combatforge_montages); combatforge_montages.run(r\"%s\", save=False)"),
		*TestDataPath.Replace(TEXT("\\"), TEXT("/")));
	const bool bPy = GEngine->Exec(nullptr, *Py);
	R.Check(bPy, TEXT("combatforge_montages.run executed (PythonScriptPlugin)"));
	TMap<FString, int32> FirstCounts;
	for (const TPair<FString, UAnimMontage*>& P : Montages) FirstCounts.Add(P.Key, P.Value->Notifies.Num());
	// a second run replaces its own notifies and nothing else
	R.Check(GEngine->Exec(nullptr, *Py), TEXT("combatforge_montages.run executed a second time"));
	for (const FCFMove& M : Data->Moves)
	{
		if (UAnimMontage* Montage = Montages.FindRef(M.Montage)) CheckNotifies(R, M, Montage);
	}
	int32 UserBad = 0, Stray = 0, Grown = 0;
	for (const TPair<FString, UAnimMontage*>& P : Montages)
	{
		const UAnimMontage* M = P.Value;
		int32 User = 0;
		for (const FAnimNotifyEvent& E : M->Notifies)
		{
			const bool bCF3 = E.NotifyStateClass ? (E.NotifyStateClass->IsA<UCFAnimNotifyState_Window>() || E.NotifyStateClass->IsA<UCFAnimNotifyState_Hitbox>()) : (E.Notify && E.Notify->IsA<UCFAnimNotify_Cue>());
			if (bCF3 && !TrackName(M, E).StartsWith(TEXT("CF3_"))) ++Stray;
			if (E.NotifyName == TEXT("UserNotify")) User += TrackName(M, E) == TEXT("CF_UserTrack") ? 1 : 100;
		}
		if (User != 1) ++UserBad;
		if (M->Notifies.Num() != FirstCounts.FindRef(P.Key)) ++Grown;
	}
	R.Check(UserBad == 0, FString::Printf(TEXT("user notify track (CF_UserTrack) left alone on every montage (%d wrong)"), UserBad));
	R.Check(Stray == 0, FString::Printf(TEXT("every CF3 notify sits on a CF3_* track, also when several start together (%d stray)"), Stray));
	R.Check(Grown == 0, FString::Printf(TEXT("a second run leaves the same notifies (%d montages changed)"), Grown));
	if (!RootMotionMoveId.IsEmpty())
	{
		const FCFMove* M = Data->FindMove(RootMotionMoveId);
		const UAnimMontage* Montage = Montages.FindRef(M->Montage);
		const UAnimSequence* Seq = Montage && Montage->SlotAnimTracks.Num() && Montage->SlotAnimTracks[0].AnimTrack.AnimSegments.Num()
			? Cast<UAnimSequence>(Montage->SlotAnimTracks[0].AnimTrack.AnimSegments[0].GetAnimReference()) : nullptr;
		R.Check(Seq && Seq->bEnableRootMotion && Seq->RootMotionRootLock == ERootMotionRootLock::AnimFirstFrame,
			FString::Printf(TEXT("%s (rootMotionBone) is a root-motion montage after the Python step"), *RootMotionMoveId));
		int32 Others = 0;
		for (const TPair<FString, UAnimMontage*>& P : Montages)
		{
			if (P.Key == M->Montage) continue;
			const UAnimSequence* S = Cast<UAnimSequence>(P.Value->SlotAnimTracks[0].AnimTrack.AnimSegments[0].GetAnimReference());
			if (S && S->bEnableRootMotion) ++Others;
		}
		R.Check(Others == 0, TEXT("montages of moves without rootMotionBone keep their root motion setting"));
	}

	// ---------------------------------------------------------------------------------------------- 2. root motion in the world
	if (!RootMotionMoveId.IsEmpty())
	{
		FTestWorld W;
		if (R.Check(W.Create(Data), TEXT("game world for the root motion move")))
		{
			ACFTrainingFighter* P = W.Spawn(TEXT("player"), ECFFighterKind::Player, 0, FVector::ZeroVector, 0.0, Cube);
			const FVector Start = P->GetActorLocation();
			FVector Extracted = FVector::ZeroVector;
			P->CombatForge->StartMove(RootMotionMoveId);
			for (int32 I = 0; I < 600; ++I)
			{
				W.Step({P}, &Extracted);
				if (I > 0 && !W.S->GetSim()->IsBusy(P->CombatForge->GetFighterIndex())) break;
			}
			const FCFMove* M = Data->FindMove(RootMotionMoveId);
			const FVector Want = FVector(M->RootMotionByFrame.Last().X, M->RootMotionByFrame.Last().Y, 0.0);
			const FVector Got = P->GetActorLocation() - Start;
			R.Check(FVector::Dist2D(Got, Want) < 0.5, FString::Printf(TEXT("%s: the actor travelled the clock's root motion once: (%.2f, %.2f) cm, data (%.2f, %.2f) cm"),
				*RootMotionMoveId, Got.X, Got.Y, Want.X, Want.Y));
			R.Check(Extracted.Size() < 1e-3, FString::Printf(TEXT("the paused root-motion montage extracted no root motion (%.4f cm; its clip travels %.1f cm)"),
				Extracted.Size(), Want.Size()));
		}
	}

	// ---------------------------------------------------------------------------------------------- 3. routes in the world
	int32 Ticks = 0, Freeze = 0, Slow = 0, HandOvers = 0, BlendChecked = 0, PosBad = 0, KbChecked = 0, KbBad = 0, FlashSeen = 0, FlashBad = 0, TagSeen = 0;
	double MaxLaunch = 0.0, MaxTrauma = 0.0;
	FString FirstPosBad, FirstKbBad, FirstFlashBad;
	TSet<FString> Done;
	for (const FCFWeapon& Wp : Data->Weapons)
	{
		for (const FCFWeapon::FRoute& Route : Wp.Routes)
		{
			const FString Key = FString::Join(Route.MoveIds, TEXT(">"));
			if (Route.MoveIds.Num() == 0 || Done.Contains(Key)) continue;
			Done.Add(Key);
			TArray<FString> LinkIds;
			bool bPlayable = true;
			for (int32 I = 1; I < Route.MoveIds.Num(); ++I)
			{
				const FCFMove* From = Data->FindMove(Route.MoveIds[I - 1]);
				const FCFLink* L = From ? LinkTo(*From, Route.MoveIds[I]) : nullptr;
				if (!L) { bPlayable = false; break; }
				LinkIds.Add(L->Id);
			}
			if (!bPlayable) continue;

			FTestWorld W;
			if (!W.Create(Data)) { R.Check(false, TEXT("game world")); continue; }
			ACFTrainingFighter* P = W.Spawn(TEXT("player"), ECFFighterKind::Player, 0, FVector::ZeroVector, 0.0, Cube);
			ACFTrainingFighter* D = W.Spawn(TEXT("dummy"), ECFFighterKind::Dummy, 1, FVector(160.0, 0.0, 0.0), 180.0, Cube);
			FCFCombatSim* Sim = W.S->GetSim();
			const int32 Pi = P->CombatForge->GetFighterIndex();
			const int32 Di = D->CombatForge->GetFighterIndex();
			P->CombatForge->bGeometryContacts = false;
			Sim->SetForcedContacts(Pi, Di, false);
			const FVector DummyStart = D->GetActorLocation();
			UAnimInstance* Anim = P->GetMesh()->GetAnimInstance();
			int32 Next = 1;
			const FDelegateHandle Hook = W.S->OnClockStep.AddLambda([&](const TArray<FCFTraceEvent>& Events)
			{
				for (const FCFTraceEvent& E : Events)
				{
					if (E.Type == FCFTraceEvent::EType::MoveStart && E.FighterIndex == Pi && E.bHasFrom && ++Next < Route.MoveIds.Num()) P->CombatForge->RequestLink(LinkIds[Next - 1]);
				}
			});
			P->TriggerMove(Route.MoveIds[0]);
			if (LinkIds.Num() > 0) P->CombatForge->RequestLink(LinkIds[0]);
			int32 PrevExec = INDEX_NONE;
			double PrevPos = -1.0;
			UAnimMontage* PrevMontage = nullptr;
			for (int32 I = 0; I < 3000; ++I)
			{
				W.Step({P, D});
				++Ticks;
				const FCFFighterView V = Sim->View(Pi);
				if (V.bExecuting && !V.bMoveEnded && V.Move)
				{
					UAnimMontage* Montage = Montages.FindRef(V.Move->Montage);
					const double Want = FMath::Clamp(V.Move->MontageTimeAt(V.Frame), 0.0, Montage ? (double)Montage->GetPlayLength() : 0.0);
					const double Got = Montage ? Anim->Montage_GetPosition(Montage) : -1.0;
					if (!Montage || !Anim->Montage_IsActive(Montage) || FMath::Abs(Got - Want) > 1e-4)
					{
						if (PosBad++ == 0) FirstPosBad = FString::Printf(TEXT("tick %lld %s frame %.4f: montage at %.5f s, clock %.5f s"), Sim->GetNextTick() - 1, *V.Move->Id, V.Frame, Got, Want);
					}
					if (V.Exec == PrevExec && V.bAttackerHitstop)
					{
						if (!V.Move->Hitstop.bSlow && FMath::Abs(Got - PrevPos) < 1e-6) ++Freeze;
						if (V.Move->Hitstop.bSlow && Got > PrevPos + 1e-6 && Got - PrevPos < TickSeconds * 0.9) ++Slow;
					}
					if (V.Exec != PrevExec && V.FromLink && PrevMontage && PrevMontage != Montage)
					{
						++HandOvers;
						const FAnimMontageInstance* In = Anim->GetActiveInstanceForMontage(Montage);
						const float Blend = V.FromLink->BlendFrames / 60.f;
						if (V.FromLink->BlendFrames > 0)
						{
							if (In && FMath::IsNearlyEqual(In->GetBlendTime(), Blend, 1e-4f)) ++BlendChecked;
							else if (PosBad++ == 0) FirstPosBad = FString::Printf(TEXT("hand-over to %s: blend %.4f s, link blendFrames %d"), *V.Move->Id, In ? In->GetBlendTime() : -1.f, V.FromLink->BlendFrames);
						}
					}
					PrevExec = V.Exec;
					PrevPos = Got;
					PrevMontage = Montage;
				}
				// presentation defaults on the dummy
				const FCFPresentationView Pv = Sim->Presentation(Di);
				if (Pv.bHasContact)
				{
					++KbChecked;
					const FVector Moved = D->GetActorLocation() - DummyStart;
					if (FVector::Dist(Moved, Pv.VictimOffsetCm) > 1.0 && KbBad++ == 0)
					{
						FirstKbBad = FString::Printf(TEXT("tick %lld: dummy moved (%.1f, %.1f, %.1f), clock offset (%.1f, %.1f, %.1f)"), Sim->GetNextTick() - 1,
							Moved.X, Moved.Y, Moved.Z, Pv.VictimOffsetCm.X, Pv.VictimOffsetCm.Y, Pv.VictimOffsetCm.Z);
					}
					MaxLaunch = FMath::Max(MaxLaunch, Moved.Z);
					if (Pv.VictimPhase != TEXT("idle") && Pv.VictimPhase != TEXT("hitstop") && CombatForgeTags::ReactionTag(Pv.Reaction).IsValid()
						&& D->AbilitySystem->HasMatchingGameplayTag(CombatForgeTags::ReactionTag(Pv.Reaction))) ++TagSeen;
					if (Pv.HitFlash > 0.0)
					{
						++FlashSeen;
						const UMaterialInstanceDynamic* Mid = Cast<UMaterialInstanceDynamic>(D->GetMesh()->GetOverlayMaterial());
						FLinearColor C;
						const bool bOk = Mid && Mid->Parent == D->CombatForge->HitFlashOverlay && Mid->GetVectorParameterValue(FHashedMaterialParameterInfo(TEXT("Color")), C)
							&& C.Equals(Pv.HitFlashColor * Pv.HitFlash, 1e-3f);
						if (!bOk && FlashBad++ == 0) FirstFlashBad = FString::Printf(TEXT("flash %.3f: overlay %s"), Pv.HitFlash, Mid ? *Mid->GetName() : TEXT("none"));
					}
				}
				MaxTrauma = FMath::Max(MaxTrauma, (double)W.S->GetCameraFx().ShakeTrauma);
				if (Next >= Route.MoveIds.Num() && !Sim->IsBusy(Pi) && !Sim->IsBusy(Di) && !Sim->IsPresentationBusy()) break;
			}
			W.S->OnClockStep.Remove(Hook);
			if (Sim->GetErrors().Num() > 0) R.Check(false, FString::Printf(TEXT("route %s: %s"), *Route.Id, *FString::Join(Sim->GetErrors(), TEXT("; "))));
			// after a launch / knockdown the dummy flew and walks again
			if (UCharacterMovementComponent* CM = D->GetCharacterMovement()) R.Check(CM->MovementMode != MOVE_Flying, FString::Printf(TEXT("route %s: the dummy walks again after its reactions"), *Route.Id));
		}
	}
	R.Check(PosBad == 0 && Ticks > 0, FString::Printf(TEXT("montage position == clock montage time on every executing tick of %d routes (%d ticks)%s"), Done.Num(), Ticks,
		PosBad ? *FString::Printf(TEXT(": %d wrong, first: %s"), PosBad, *FirstPosBad) : TEXT("")));
	R.Check(Freeze > 0, FString::Printf(TEXT("held through freeze stops: %d ticks the montage stayed put"), Freeze));
	R.Check(Slow > 0, FString::Printf(TEXT("crept through slow stops: %d ticks at a fraction of a frame"), Slow));
	R.Check(HandOvers > 0 && BlendChecked > 0, FString::Printf(TEXT("link hand-overs: %d, blending in over the link's blendFrames: %d"), HandOvers, BlendChecked));
	R.Check(KbChecked > 0 && KbBad == 0, FString::Printf(TEXT("victim actor follows the clock's knockback / launch offset (%d ticks)%s"), KbChecked,
		KbBad ? *FString::Printf(TEXT(": %d off, first: %s"), KbBad, *FirstKbBad) : TEXT("")));
	R.Check(MaxLaunch > 50.0, FString::Printf(TEXT("a launch lifted the victim actor %.1f cm"), MaxLaunch));
	R.Check(TagSeen > 0, FString::Printf(TEXT("Combat.Reaction.* tag on the victim while reacting (%d ticks)"), TagSeen));
	R.Check(FlashSeen > 0 && FlashBad == 0, FString::Printf(TEXT("hit flash overlay (EmissiveMeshMaterial, color x flash) on %d ticks%s"), FlashSeen,
		FlashBad ? *FString::Printf(TEXT(": %d wrong, first: %s"), FlashBad, *FirstFlashBad) : TEXT("")));
	R.Check(MaxTrauma > 0.3, FString::Printf(TEXT("camera trauma reached %.2f (GetCameraFx)"), MaxTrauma));

	// ---------------------------------------------------------------------------------------------- 4. Duel guard, charge
	const FString Jab = Data->Weapons.Num() && Data->Weapons[0].RootMoveIds.Num() ? Data->Weapons[0].RootMoveIds[0] : FString();
	if (Data->PlayerGuard.IsSet() && GetDefault<UCombatForgeSettings>()->bDuelGuard && !Jab.IsEmpty())
	{
		const FCFGuard& G = Data->PlayerGuard.GetValue();
		const int32 Contact = Data->FindMove(Jab)->Contacts.Num() ? Data->FindMove(Jab)->Contacts[0].Frame : 0;
		// The guard goes up about `GuardLead` ticks before the jab's contact. Returns 0 hit, 1 blocked, 2 guard break.
		auto Attack = [&](double VictimYaw, int32 GuardLead, float VictimStamina, FString& OutReaction) -> int32
		{
			FTestWorld W;
			if (!W.Create(Data)) return -1;
			ACFTrainingFighter* P = W.Spawn(TEXT("player"), ECFFighterKind::Player, 0, FVector::ZeroVector, 0.0, nullptr);
			ACFTrainingFighter* V = W.Spawn(TEXT("guard"), ECFFighterKind::Player, 1, FVector(160.0, 0.0, 0.0), VictimYaw, nullptr);
			if (!P || !V || P->CombatForge->GetFighterIndex() == INDEX_NONE || V->CombatForge->GetFighterIndex() == INDEX_NONE || !V->Attributes) return -1;
			FCFCombatSim* Sim = W.S->GetSim();
			P->CombatForge->bGeometryContacts = false;
			Sim->SetForcedContacts(P->CombatForge->GetFighterIndex(), V->CombatForge->GetFighterIndex(), false);
			// the guard's stamina stays where the case puts it (stamina regeneration is checked by -DamageTest)
			V->CombatForge->bApplyRegeneration = false;
			V->AbilitySystem->SetNumericAttributeBase(UCFAttributeSet::GetStaminaAttribute(), VictimStamina);
			const int32 RaiseAt = Contact - GuardLead; // ticks after the move starts (negative: before)
			if (RaiseAt < 0)
			{
				V->CombatForge->SetGuarding(true);
				for (int32 I = 0; I < -RaiseAt; ++I) W.Step({});
			}
			int32 Result = -1;
			const FDelegateHandle H = W.S->OnClockStep.AddLambda([&](const TArray<FCFTraceEvent>& Events)
			{
				for (const FCFTraceEvent& E : Events)
				{
					if (E.Type == FCFTraceEvent::EType::Contact && Result < 0) Result = E.bGuardBreak ? 2 : (E.bBlocked ? 1 : 0);
				}
			});
			P->CombatForge->StartMove(Jab);
			for (int32 I = 0; I < 600 && Result < 0; ++I)
			{
				if (I == RaiseAt) V->CombatForge->SetGuarding(true);
				W.Step({});
			}
			W.Step({});
			OutReaction = V->CombatForge->GetReactionState().Reaction.ToString();
			W.S->OnClockStep.Remove(H);
			return Result;
		};
		FString Rc;
		const int32 Raised = G.StartupFrames + 3;
		R.Check(Attack(180.0, Raised, 100.f, Rc) == 1, FString::Printf(TEXT("Duel guard: a raised guard facing the attacker blocks %s"), *Jab));
		R.Check(Attack(0.0, Raised, 100.f, Rc) == 0, TEXT("Duel guard: a hit from behind (outside 100 degrees) is not blocked"));
		if (G.StartupFrames > 1) R.Check(Attack(180.0, 1, 100.f, Rc) == 0, FString::Printf(TEXT("Duel guard: a guard raised 1 tick before the hit is not up yet (startupFrames %d)"), G.StartupFrames));
		const int32 Broken = Attack(180.0, Raised, 0.5f, Rc);
		R.Check(Broken == 2 && Rc == TEXT("guard_break"), FString::Printf(TEXT("Duel guard: empty guard stamina = GUARD BREAK (reaction %s)"), *Rc));
	}
	for (const FCFMove& M : Data->Moves)
	{
		if (!M.Charge.IsSet() || M.Contacts.Num() == 0 || M.Charge->DamageScaleMax == 1.f) continue;
		const FCFHitbox* Hb = M.FindHitbox(M.Contacts[0].HitboxId);
		if (!Hb || M.Contacts[0].Frame <= M.Charge->HoldFrame) continue;
		FTestWorld W;
		if (!W.Create(Data)) break;
		ACFTrainingFighter* P = W.Spawn(TEXT("player"), ECFFighterKind::Player, 0, FVector::ZeroVector, 0.0, nullptr);
		ACFTrainingFighter* D = W.Spawn(TEXT("dummy"), ECFFighterKind::Dummy, 1, FVector(160.0, 0.0, 0.0), 180.0, nullptr);
		P->CombatForge->bGeometryContacts = false;
		W.S->GetSim()->SetForcedContacts(P->CombatForge->GetFighterIndex(), D->CombatForge->GetFighterIndex(), false);
		const float Before = D->Attributes->GetHealth();
		P->CombatForge->SetChargeHeld(true);
		P->CombatForge->StartMove(M.Id);
		for (int32 I = 0; I < 1200 && W.S->GetSim()->IsBusy(P->CombatForge->GetFighterIndex()); ++I) W.Step({});
		const float Lost = Before - D->Attributes->GetHealth();
		const float Want = Hb->Damage * M.Charge->DamageScaleMax;
		R.Check(FMath::IsNearlyEqual(Lost, Want, 0.05f), FString::Printf(TEXT("charge: full hold of %s deals %.2f (hitbox %.2f x damageScaleMax %.2f = %.2f)"), *M.Id, Lost,
			Hb->Damage, M.Charge->DamageScaleMax, Want));
		break;
	}

	// ---------------------------------------------------------------------------------------------- 5. import factory, hot reload
	{
		auto WriteData = [&](const FString& ExportId)
		{
			Doc->SetStringField(TEXT("exportId"), ExportId);
			FString Out;
			FJsonSerializer::Serialize(Doc.ToSharedRef(), TJsonWriterFactory<>::Create(&Out));
			FFileHelper::SaveStringToFile(Out, *TestDataPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
			// a new stamp even within the file system's time resolution
			IFileManager::Get().SetTimeStamp(*TestDataPath, FDateTime::UtcNow() + FTimespan::FromSeconds(FMath::RandRange(10, 1000)));
		};
		const FString Id0 = Data->ExportId;
		UCombatForgeDataFactory* Factory = NewObject<UCombatForgeDataFactory>();
		UPackage* Pkg = CreatePackage(TEXT("/Game/CombatForge/MontageTest/CFD_Test"));
		bool bCanceled = false;
		UCombatForgeDataAsset* Asset = Cast<UCombatForgeDataAsset>(Factory->ImportObject(UCombatForgeDataAsset::StaticClass(), Pkg, TEXT("CFD_Test"),
			RF_Public | RF_Standalone | RF_Transactional, TestDataPath, nullptr, bCanceled));
		FString PErr;
		TSharedPtr<FCFCompiledData> FromAsset = Asset ? Asset->Parse(PErr) : nullptr;
		R.Check(Asset && Asset->ExportId == Id0 && FromAsset.IsValid() && FromAsset->Moves.Num() == Data->Moves.Num() && FPaths::IsSamePath(Asset->SourceFile, TestDataPath),
			FString::Printf(TEXT(".cfue import factory: UCombatForgeDataAsset %s, %d moves, source file kept"), Asset ? *Asset->ExportId : TEXT("none"), FromAsset.IsValid() ? FromAsset->Moves.Num() : 0));
		WriteData(Id0 + TEXT("-reimport"));
		const bool bReimported = Asset && Factory->Reimport(Asset) == EReimportResult::Succeeded && Asset->ExportId == Id0 + TEXT("-reimport");
		R.Check(bReimported, FString::Printf(TEXT(".cfue reimport picks up the changed file (%s)"), Asset ? *Asset->ExportId : TEXT("none")));

		UCombatForgeSettings* Settings = GetMutableDefault<UCombatForgeSettings>();
		const FString SavedPath = Settings->DataFilePath;
		const TSoftObjectPtr<UCombatForgeDataAsset> SavedAsset = Settings->DataAsset;
		const bool bSavedHot = Settings->bHotReload;
		// the asset is used when no data file is set
		Settings->DataFilePath.Reset();
		Settings->DataAsset = Asset;
		{
			FTestWorld W;
			R.Check(W.Create(nullptr) && W.S->GetExportId() == Id0 + TEXT("-reimport"), FString::Printf(TEXT("the subsystem loads the imported data asset (%s)"), W.S ? *W.S->GetExportId() : TEXT("none")));
		}
		// the data file wins, and hot reload swaps it between moves only
		Settings->DataFilePath = TestDataPath;
		Settings->bHotReload = true;
		WriteData(Id0);
		{
			FTestWorld W;
			const bool bLoaded = W.Create(nullptr) && W.S->GetExportId() == Id0;
			R.Check(bLoaded, FString::Printf(TEXT("the subsystem loads Data File Path (%s)"), W.S ? *W.S->GetExportId() : TEXT("none")));
			if (bLoaded)
			{
				ACFTrainingFighter* P = W.Spawn(TEXT("player"), ECFFighterKind::Player, 0, FVector::ZeroVector, 0.0, nullptr);
				const double SavedDelta = FApp::GetDeltaTime();
				FApp::SetDeltaTime(1.0); // past HotReloadPollSeconds on every Tick
				P->CombatForge->StartMove(Jab.IsEmpty() ? Data->Moves[0].Id : Jab);
				W.Step({});
				WriteData(Id0 + TEXT("-hot"));
				W.S->Tick(0.f);
				const bool bHeld = W.S->GetExportId() == Id0 && W.S->GetSim()->IsBusy(P->CombatForge->GetFighterIndex());
				int32 Guard = 0;
				while (W.S->GetSim()->IsBusy(P->CombatForge->GetFighterIndex()) && ++Guard < 1200) W.Step({});
				W.S->Tick(0.f);
				FApp::SetDeltaTime(SavedDelta);
				R.Check(bHeld, TEXT("hot reload: a changed file is held while a move executes"));
				R.Check(W.S->GetExportId() == Id0 + TEXT("-hot"),
					FString::Printf(TEXT("hot reload: swapped in once the fighter is idle (%s)"), *W.S->GetExportId()));
			}
		}
		Settings->DataFilePath = SavedPath;
		Settings->DataAsset = SavedAsset;
		Settings->bHotReload = bSavedHot;
	}
	return Finish();
}
