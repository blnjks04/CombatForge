#include "CombatForgeTrace.h"

#include "CombatForgeGeometry.h"
#include "CombatForgeTargeting.h"
#include "Dom/JsonObject.h"
#include "HAL/FileManager.h"
#include "Misc/EngineVersion.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

// ------------------------------------------------------------------------------------------------ JSON line helpers

namespace
{
	FString Q(const FString& S)
	{
		FString Out;
		Out.Reserve(S.Len() + 2);
		Out.AppendChar(TEXT('"'));
		for (const TCHAR C : S)
		{
			switch (C)
			{
			case TEXT('"'): Out += TEXT("\\\""); break;
			case TEXT('\\'): Out += TEXT("\\\\"); break;
			case TEXT('\n'): Out += TEXT("\\n"); break;
			case TEXT('\r'): Out += TEXT("\\r"); break;
			case TEXT('\t'): Out += TEXT("\\t"); break;
			default:
				if (C < 0x20) Out += FString::Printf(TEXT("\\u%04x"), (int32)C);
				else Out.AppendChar(C);
			}
		}
		Out.AppendChar(TEXT('"'));
		return Out;
	}

	/** Shortest decimal with at most 6 fractional digits, never "-0". */
	FString D(double V)
	{
		if (!FMath::IsFinite(V)) return TEXT("0");
		FString S = FString::Printf(TEXT("%.6f"), V);
		while (S.Contains(TEXT(".")) && (S.EndsWith(TEXT("0")) || S.EndsWith(TEXT("."))))
		{
			const bool bDot = S.EndsWith(TEXT("."));
			S.LeftChopInline(1);
			if (bDot) break;
		}
		if (S == TEXT("-0")) S = TEXT("0");
		return S;
	}

	FString I(int64 V) { return FString::Printf(TEXT("%lld"), V); }

	struct FLine
	{
		FString S = TEXT("{");
		bool bFirst = true;
		FLine& Raw(const TCHAR* Key, const FString& Value)
		{
			if (!bFirst) S += TEXT(",");
			bFirst = false;
			S += Q(Key);
			S += TEXT(":");
			S += Value;
			return *this;
		}
		FLine& Str(const TCHAR* Key, const FString& V) { return Raw(Key, Q(V)); }
		FString Done() { return S + TEXT("}"); }
	};

	const TCHAR* TypeName(FCFTraceEvent::EType T)
	{
		switch (T)
		{
		case FCFTraceEvent::EType::HitstopEnd: return TEXT("hitstop_end");
		case FCFTraceEvent::EType::VictimActionable: return TEXT("victim_actionable");
		case FCFTraceEvent::EType::MoveEnd: return TEXT("move_end");
		case FCFTraceEvent::EType::MoveStart: return TEXT("move_start");
		case FCFTraceEvent::EType::Contact: return TEXT("contact");
		case FCFTraceEvent::EType::Cue: return TEXT("cue");
		default: return TEXT("frame");
		}
	}
}

FString FCFTraceWriter::HeaderLine(const FString& Engine, const FString& ExportId, const FString& Scenario, const FString& StartedAtIso)
{
	FLine L;
	L.Str(TEXT("type"), TEXT("header")).Str(TEXT("format"), TEXT("combatforge.trace.v1")).Str(TEXT("engine"), Engine).Raw(TEXT("tickRate"), TEXT("60"));
	if (!ExportId.IsEmpty()) L.Str(TEXT("exportId"), ExportId);
	if (!Scenario.IsEmpty()) L.Str(TEXT("scenario"), Scenario);
	if (!StartedAtIso.IsEmpty()) L.Str(TEXT("startedAt"), StartedAtIso);
	return L.Done();
}

FString FCFTraceWriter::EventLine(const FCFTraceEvent& E)
{
	FLine L;
	L.Str(TEXT("type"), TypeName(E.Type)).Raw(TEXT("tick"), I(E.Tick)).Raw(TEXT("t"), D(E.T)).Str(TEXT("actor"), E.Actor).Raw(TEXT("exec"), I(E.Exec));
	switch (E.Type)
	{
	case FCFTraceEvent::EType::MoveStart:
		L.Str(TEXT("moveId"), E.MoveId);
		if (E.bHasFrom)
		{
			FLine F;
			F.Raw(TEXT("exec"), I(E.FromExec)).Str(TEXT("moveId"), E.FromMoveId).Str(TEXT("linkId"), E.FromLinkId).Raw(TEXT("frame"), I(E.FromFrame));
			L.Raw(TEXT("from"), F.Done());
		}
		break;
	case FCFTraceEvent::EType::Contact:
		L.Str(TEXT("moveId"), E.MoveId).Raw(TEXT("frame"), I(E.Frame)).Str(TEXT("hitboxId"), E.HitboxId).Str(TEXT("victim"), E.Victim).Raw(TEXT("blocked"), E.bBlocked ? TEXT("true") : TEXT("false"));
		if (!E.HurtboxId.IsEmpty()) L.Str(TEXT("hurtboxId"), E.HurtboxId); // G8, additive
		break;
	case FCFTraceEvent::EType::HitstopEnd:
		L.Str(TEXT("side"), E.Side).Str(TEXT("subject"), E.Subject).Raw(TEXT("contactTick"), I(E.ContactTick)).Raw(TEXT("startTick"), I(E.StartTick)).Raw(TEXT("heldTicks"), I(E.HeldTicks)).Str(TEXT("mode"), E.Mode);
		break;
	case FCFTraceEvent::EType::VictimActionable:
		L.Str(TEXT("victim"), E.Victim).Raw(TEXT("contactTick"), I(E.ContactTick)).Str(TEXT("reaction"), E.Reaction);
		break;
	case FCFTraceEvent::EType::Cue:
		L.Str(TEXT("moveId"), E.MoveId).Str(TEXT("cueId"), E.CueId).Str(TEXT("cueType"), E.CueType).Str(TEXT("trigger"), E.Trigger);
		break;
	case FCFTraceEvent::EType::MoveEnd:
		L.Str(TEXT("moveId"), E.MoveId).Raw(TEXT("frame"), I(E.Frame)).Str(TEXT("reason"), E.Reason);
		break;
	case FCFTraceEvent::EType::Frame:
		L.Raw(TEXT("frame"), D(E.FrameValue)).Raw(TEXT("timeScale"), D(E.TimeScale));
		break;
	}
	return L.Done();
}

FString FCFTraceWriter::EngineName()
{
	const FEngineVersion& V = FEngineVersion::Current();
	return FString::Printf(TEXT("UE %d.%d.%d"), V.GetMajor(), V.GetMinor(), V.GetPatch());
}

FString FCFTraceWriter::DefaultTraceDir()
{
	return FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir() / TEXT("CombatForge") / TEXT("Traces"));
}

void FCFTraceWriter::Begin(const FString& ExportId, const FString& Scenario)
{
	Lines.Reset();
	Lines.Add(HeaderLine(EngineName(), ExportId, Scenario, FDateTime::UtcNow().ToIso8601()));
}

bool FCFTraceWriter::Save(const FString& Path, FString& OutError) const
{
	IFileManager::Get().MakeDirectory(*FPaths::GetPath(Path), true);
	FString Text = FString::Join(Lines, TEXT("\n"));
	Text += TEXT("\n");
	if (!FFileHelper::SaveStringToFile(Text, *Path, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
	{
		OutError = FString::Printf(TEXT("cannot write '%s'"), *Path);
		return false;
	}
	return true;
}

// ------------------------------------------------------------------------------------------------ scenario

bool FCFScenario::ParseJson(const FString& JsonText, FCFScenario& Out, FString& OutError)
{
	TSharedPtr<FJsonObject> Root;
	const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(JsonText);
	if (!FJsonSerializer::Deserialize(Reader, Root) || !Root.IsValid())
	{
		OutError = TEXT("scenario is not valid JSON");
		return false;
	}
	FString Format;
	Root->TryGetStringField(TEXT("format"), Format);
	if (Format != TEXT("combatforge.scenario.v1"))
	{
		OutError = FString::Printf(TEXT("scenario format is '%s', expected 'combatforge.scenario.v1'"), *Format);
		return false;
	}
	Out = FCFScenario();
	Root->TryGetStringField(TEXT("name"), Out.Name);
	Root->TryGetStringField(TEXT("exportId"), Out.ExportId);
	const TSharedPtr<FJsonObject>* Victim = nullptr;
	if (Root->TryGetObjectField(TEXT("victim"), Victim) && Victim)
	{
		(*Victim)->TryGetStringField(TEXT("mode"), Out.VictimMode);
		double Meters = 1.6;
		if ((*Victim)->TryGetNumberField(TEXT("distanceMeters"), Meters)) Out.DistanceCm = Meters * 100.0;
		double Lateral = 0.0;
		if ((*Victim)->TryGetNumberField(TEXT("lateralMeters"), Lateral)) Out.LateralCm = Lateral * 100.0;
		(*Victim)->TryGetStringField(TEXT("enemyId"), Out.EnemyId);
	}
	if (Out.VictimMode != TEXT("hit") && Out.VictimMode != TEXT("block") && Out.VictimMode != TEXT("absent"))
	{
		OutError = FString::Printf(TEXT("victim.mode '%s' must be hit, block or absent"), *Out.VictimMode);
		return false;
	}
	FString Contacts = TEXT("forced");
	Root->TryGetStringField(TEXT("contacts"), Contacts);
	if (Contacts != TEXT("forced") && Contacts != TEXT("geometry"))
	{
		OutError = FString::Printf(TEXT("contacts '%s' must be forced or geometry"), *Contacts);
		return false;
	}
	Out.bForcedContacts = Contacts == TEXT("forced");
	const TArray<TSharedPtr<FJsonValue>>* Steps = nullptr;
	if (!Root->TryGetArrayField(TEXT("steps"), Steps) || !Steps || Steps->Num() == 0)
	{
		OutError = TEXT("scenario has no steps");
		return false;
	}
	for (const TSharedPtr<FJsonValue>& V : *Steps)
	{
		const TSharedPtr<FJsonObject> S = V->AsObject();
		FStep Step;
		if (S.IsValid())
		{
			S->TryGetStringField(TEXT("moveId"), Step.MoveId);
			S->TryGetStringField(TEXT("linkId"), Step.LinkId);
		}
		Out.Steps.Add(Step);
	}
	return true;
}

// ------------------------------------------------------------------------------------------------ runner

namespace
{
	FVector2D RotateYaw(const FVector2D& V, double YawDeg)
	{
		const double R = FMath::DegreesToRadians(YawDeg);
		const double C = FMath::Cos(R);
		const double S = FMath::Sin(R);
		return FVector2D(V.X * C - V.Y * S, V.X * S + V.Y * C);
	}

	/**
	 * The geometry scenario conventions (docs/phase5-contract.md 4.2, G1-G13) for one attacker and one dummy. Space: the
	 * attacker's tick-0 root (origin, facing +X), cm, UE axes.
	 */
	struct FGeometryScenario
	{
		struct FStepState
		{
			int32 Exec = INDEX_NONE;
			const FCFMove* Move = nullptr;
			FVector2D Start = FVector2D::ZeroVector;
			double StartYaw = 0.0;
			/** (X, Y, yaw) per integer frame from the step's frame-0 root (lib/targeting sampleTargetedPath). */
			TArray<FVector> Path;
		};

		int32 Victim = INDEX_NONE;
		FVector VictimBase = FVector::ZeroVector;
		double VictimYaw = 180.0;
		TArray<FCFVolume> Hurtboxes;
		FStepState Cur;
		TArray<FCFUnattachedHitbox> Unattached;

		/** Attacker root (X, Y, yaw) at an integer frame of a step. */
		FVector PoseAt(const FStepState& S, int32 Frame) const
		{
			if (S.Path.Num() == 0) return FVector(S.Start.X, S.Start.Y, S.StartYaw);
			const FVector P = S.Path[FMath::Clamp(Frame, 0, S.Path.Num() - 1)];
			const FVector2D W = S.Start + RotateYaw(FVector2D(P.X, P.Y), S.StartYaw);
			return FVector(W.X, W.Y, S.StartYaw + P.Z);
		}

		/** G4 / G13: the tick-0 placement plus the hit-reaction displacement of the tick being stepped. */
		FVector VictimNow(const FCFCombatSim& Sim) const
		{
			return Victim == INDEX_NONE ? VictimBase : VictimBase + Sim.VictimOffsetCm(Victim);
		}

		/** G6 / G10 / G11: a new step of the attacker (its move_start tick). */
		void BeginStep(const FCFCombatSim& Sim, const FCFMove& Move, int32 Exec, int32 FromFrame)
		{
			FStepState N;
			N.Exec = Exec;
			N.Move = &Move;
			if (FromFrame != INDEX_NONE && Cur.Move)
			{
				// chain carry: the root of the previous step's last shown frame (c - 1)
				const FVector P = PoseAt(Cur, FromFrame - 1);
				N.Start = FVector2D(P.X, P.Y);
				N.StartYaw = P.Z;
			}
			const bool bHasTarget = Victim != INDEX_NONE;
			const FVector V = VictimNow(Sim);
			const FVector2D Target(V.X, V.Y);
			// a later step without targeting turns to face the target (the Duel's auto lock-on); step 0 never turns
			if (FromFrame != INDEX_NONE && bHasTarget && !Move.Targeting.IsSet()) N.StartYaw = CombatForge::BearingDeg(N.Start, Target);
			const FVector2D Local = RotateYaw(Target - N.Start, -N.StartYaw);
			N.Path = FCFTargetedRootMotion::SamplePath(Move, bHasTarget ? &Local : nullptr);
			Cur = MoveTemp(N);
			for (const FCFHitbox& H : Move.Hitboxes)
			{
				if (H.Socket.IsNone()) continue;
				const bool bKnown = Unattached.ContainsByPredicate([&](const FCFUnattachedHitbox& U) { return U.MoveId == Move.Id && U.HitboxId == H.Id; });
				if (!bKnown) Unattached.Add({Move.Id, H.Id, H.Socket.ToString()});
			}
		}

		FTransform AttackerRoot(int32 Frame) const
		{
			const FVector P = PoseAt(Cur, Frame);
			return FTransform(FRotator(0.0, P.Z, 0.0), FVector(P.X, P.Y, 0.0));
		}

		/** G5 / G8: hitboxes of the current step on move frame `Frame` against the victim where it stands on this tick. */
		void Query(const FCFCombatSim& Sim, int32 Frame, TArray<FCFContactHit>& Out) const
		{
			if (Victim == INDEX_NONE || !Cur.Move) return;
			const FTransform Root = AttackerRoot(Frame);
			const FTransform VictimRoot(FRotator(0.0, VictimYaw, 0.0), VictimNow(Sim));
			TArray<FCFPlacedVolume> Placed;
			for (const FCFVolume& Hurt : Hurtboxes) Placed.Add(CombatForge::PlaceVolume(Hurt, VictimRoot));
			for (const FCFHitbox& H : Cur.Move->Hitboxes)
			{
				if (Frame < H.StartFrame || Frame > H.EndFrame) continue;
				// G7: bone / socket hitboxes are placed in root space (no skeleton headless) and listed as unattached
				const int32 Best = CombatForge::BestHurtbox(CombatForge::PlaceVolume(H, Root), Hurtboxes, Placed);
				if (Best != INDEX_NONE) Out.Add({Victim, H.Id, false, Hurtboxes[Best].DamageMultiplier, Hurtboxes[Best].Id});
			}
		}
	};
}

FCFScenarioResult FCFScenarioRunner::Run(TSharedPtr<const FCFCompiledData> Data, const FCFScenario& Scenario, const FCFScenarioOptions& Options)
{
	FCFScenarioResult R;
	if (!Data.IsValid())
	{
		R.Error = TEXT("no compiled data");
		return R;
	}
	R.bExportIdMismatch = !Scenario.ExportId.IsEmpty() && !Data->ExportId.IsEmpty() && Scenario.ExportId != Data->ExportId;

	// validate the chain before running
	for (int32 I = 0; I < Scenario.Steps.Num(); ++I)
	{
		const FCFScenario::FStep& S = Scenario.Steps[I];
		if (!Data->FindMove(S.MoveId))
		{
			R.Error = FString::Printf(TEXT("step %d: move '%s' is not in the compiled data"), I, *S.MoveId);
			return R;
		}
		if (I == 0) continue;
		const FCFMove* Source = Data->FindMove(Scenario.Steps[I - 1].MoveId);
		const FCFLink* Link = Source->FindLink(S.LinkId);
		if (!Link)
		{
			R.Error = FString::Printf(TEXT("step %d: move '%s' has no link '%s'"), I, *Source->Id, *S.LinkId);
			return R;
		}
		if (Link->TargetMoveId != S.MoveId)
		{
			R.Error = FString::Printf(TEXT("step %d: link '%s' leads to '%s', not '%s'"), I, *S.LinkId, *Link->TargetMoveId, *S.MoveId);
			return R;
		}
	}
	const FCFEnemy* Enemy = nullptr;
	if (!Scenario.EnemyId.IsEmpty())
	{
		Enemy = Data->FindEnemy(Scenario.EnemyId);
		if (!Enemy)
		{
			R.Error = FString::Printf(TEXT("victim.enemyId '%s' is not an enemy of the compiled data"), *Scenario.EnemyId);
			return R;
		}
	}

	FCFCombatSim Sim(Data);
	Sim.SetVerboseFrames(Options.bVerboseFrames);
	const int32 P = Sim.AddFighter(TEXT("player"));
	const int32 Dm = Scenario.VictimMode == TEXT("absent") ? INDEX_NONE : Sim.AddFighter(TEXT("dummy"));
	const bool bGeometry = !Scenario.bForcedContacts;
	FGeometryScenario Geo;
	if (Dm != INDEX_NONE)
	{
		Sim.SetGetupTicks(Dm, 0); // rule 11: the scenario dummy has no get-up
		Sim.SetGuarding(Dm, Scenario.VictimMode == TEXT("block"));
		if (Scenario.bForcedContacts) Sim.SetForcedContacts(P, Dm, Scenario.VictimMode == TEXT("block"));
	}
	if (bGeometry)
	{
		// G1: the victim stands distance ahead and lateral to the right of the attacker's tick-0 root, facing it (G12: for good)
		Geo.Victim = Dm;
		Geo.VictimBase = FVector(Scenario.DistanceCm, Scenario.LateralCm, 0.0);
		Geo.VictimYaw = CombatForge::VictimPlacementYaw(Scenario.DistanceCm, Scenario.LateralCm);
		// G2: the enemy's authored hurtboxes (lib/hurtbox: none authored = the default body), else the body capsule
		if (Enemy && Enemy->Hurtboxes.Num() > 0) Geo.Hurtboxes = Enemy->Hurtboxes;
		else Geo.Hurtboxes.Add(CombatForge::DefaultBodyHurtbox());
		R.Hurtboxes = Enemy ? Enemy->Id : FString(TEXT("default"));
		Sim.SetExecutionStartHook([&Geo, P](const FCFCombatSim& S, int32 Fighter, const FCFMove& Move, int32 Exec, int32 FromFrame)
		{
			if (Fighter == P) Geo.BeginStep(S, Move, Exec, FromFrame);
		});
		// knockback goes along the attacker's facing at the contact frame (G4)
		Sim.SetFacingQuery([&Geo, P](const FCFCombatSim&, int32 Fighter, int32 Frame) -> double
		{
			return Fighter == P ? Geo.PoseAt(Geo.Cur, Frame).Z : 0.0;
		});
		if (Dm != INDEX_NONE)
		{
			Sim.SetContactQuery([&Geo, P](const FCFCombatSim& S, int32 Fighter, int32 Frame, TArray<FCFContactHit>& Out)
			{
				if (Fighter == P) Geo.Query(S, Frame, Out);
			});
		}
	}

	FString Err;
	if (!Sim.StartMove(P, Scenario.Steps[0].MoveId, Err))
	{
		R.Error = Err;
		return R;
	}
	int32 Next = 1;
	if (Scenario.Steps.Num() > 1) Sim.RequestLink(P, Scenario.Steps[1].LinkId);

	R.Lines.Add(FCFTraceWriter::HeaderLine(FCFTraceWriter::EngineName(), Data->ExportId, Scenario.Name, Options.StartedAtIso));
	int32 PoseFrame = 0;
	for (int64 Tick = 0; Tick < Options.MaxTicks; ++Tick)
	{
		const TArray<FCFTraceEvent>& Events = Sim.Step((double)Tick / 60.0);
		for (const FCFTraceEvent& E : Events)
		{
			R.Events.Add(E);
			R.Lines.Add(FCFTraceWriter::EventLine(E));
			if (E.Type == FCFTraceEvent::EType::MoveStart && E.FighterIndex == P)
			{
				++R.Executions;
				if (E.bHasFrom)
				{
					++Next;
					if (Next < Scenario.Steps.Num()) Sim.RequestLink(P, Scenario.Steps[Next].LinkId);
				}
			}
			if (E.Type == FCFTraceEvent::EType::Contact) ++R.Contacts;
			if (E.Type == FCFTraceEvent::EType::Cue) ++R.Cues;
		}
		R.Ticks = Tick + 1;
		if (bGeometry && Options.bRecordPoses)
		{
			FCFScenarioPose Pose;
			Pose.Tick = Tick;
			const FCFFighterView V = Sim.View(P);
			if (V.bExecuting && V.Move && Geo.Cur.Move == V.Move)
			{
				Pose.Exec = V.Exec;
				Pose.MoveId = V.Move->Id;
				Pose.Frame = FMath::Clamp((int32)FMath::FloorToDouble(V.Frame + FCFCombatSim::Eps), 0, V.Move->LastFrame());
				PoseFrame = Pose.Frame;
			}
			// idle (before the first step or after the last): the attacker stays where the last frame shown put it
			Pose.Attacker = Geo.PoseAt(Geo.Cur, Pose.Exec == INDEX_NONE ? PoseFrame : Pose.Frame);
			Pose.Victim = Geo.VictimNow(Sim);
			Pose.VictimYawDeg = Geo.VictimYaw;
			R.Poses.Add(Pose);
		}
		if (Sim.GetErrors().Num() > 0)
		{
			R.Error = FString::Join(Sim.GetErrors(), TEXT("; "));
			if (!bGeometry) return R;
			// geometry: a link that needs a hit that missed ends the chain there; the run settles and the trace is kept
			R.bChainBroken = true;
		}
		const bool bAllStepsStarted = Next >= Scenario.Steps.Num() || R.bChainBroken;
		if (bAllStepsStarted && !Sim.IsBusy(P) && (Dm == INDEX_NONE || !Sim.IsBusy(Dm)))
		{
			R.bOk = !R.bChainBroken;
			R.Unattached = Geo.Unattached;
			return R;
		}
	}
	R.Unattached = Geo.Unattached;
	R.Error = FString::Printf(TEXT("scenario did not settle within %d ticks"), Options.MaxTicks);
	return R;
}

// ------------------------------------------------------------------------------------------------ presentation record

namespace
{
	FString PNum(double V)
	{
		if (!FMath::IsFinite(V) || FMath::Abs(V) < 5e-7) return TEXT("0");
		FString S = FString::Printf(TEXT("%.6f"), V);
		while (S.EndsWith(TEXT("0"))) S.LeftChopInline(1);
		if (S.EndsWith(TEXT("."))) S.LeftChopInline(1);
		return S == TEXT("-0") ? FString(TEXT("0")) : S;
	}

	FString PVec(const FVector& V)
	{
		return FString::Printf(TEXT("[%s,%s,%s]"), *PNum(V.X), *PNum(V.Y), *PNum(V.Z));
	}
}

TArray<FString> CombatForge::RecordPresentation(TSharedPtr<const FCFCompiledData> Data, const FString& MoveId, bool bBlocked, int32 MaxTicks)
{
	TArray<FString> Lines;
	if (!Data.IsValid() || !Data->FindMove(MoveId)) return Lines;
	FCFCombatSim Sim(Data);
	const int32 A = Sim.AddFighter(TEXT("player"));
	const int32 V = Sim.AddFighter(TEXT("dummy"));
	Sim.SetForcedContacts(A, V, bBlocked);
	FString Err;
	if (!Sim.StartMove(A, MoveId, Err)) return Lines;
	for (int32 I = 0; I < MaxTicks; ++I)
	{
		Sim.Step(0.0);
		const FCFPresentationView PA = Sim.Presentation(A);
		const FCFPresentationView PV = Sim.Presentation(V);
		const FCFCameraFxView& C = Sim.CameraFx();
		Lines.Add(FString::Printf(
			TEXT("{\"move\":\"%s\",\"blocked\":%s,\"tick\":%d,\"phase\":\"%s\",\"vo\":%s,\"vs\":%s,\"as\":%s,\"fl\":%s,\"sf\":%s,\"fov\":%s,\"ru\":%s,\"tr\":%s,\"co\":%s,\"cr\":%s}"),
			*MoveId, bBlocked ? TEXT("true") : TEXT("false"), I, *PV.VictimPhase, *PVec(PV.VictimOffsetCm), *PVec(PV.VictimShakeCm), *PVec(PA.AttackerShakeCm),
			*PNum(PV.HitFlash), *PNum(C.ScreenFlash), *PNum(C.FovKickDeg), *PNum(C.Rumble), *PNum(C.ShakeTrauma), *PVec(C.ShakeOffsetM), *PVec(C.ShakeRotationRad)));
		if (I > 0 && !Sim.IsBusy(A) && !Sim.IsBusy(V) && !Sim.IsPresentationBusy()) break;
	}
	return Lines;
}
