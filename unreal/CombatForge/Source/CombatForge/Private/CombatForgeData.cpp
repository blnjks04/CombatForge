// Reader of the compiled data format combatforge.ue.v1 (written by src/features/exporters/ueData.ts).
#include "CombatForgeData.h"

#include "Dom/JsonObject.h"
#include "Dom/JsonValue.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

namespace CombatForge
{
	ECFCondition ParseCondition(const FString& S)
	{
		if (S == TEXT("on_hit")) return ECFCondition::OnHit;
		if (S == TEXT("on_whiff")) return ECFCondition::OnWhiff;
		if (S == TEXT("on_block")) return ECFCondition::OnBlock;
		return ECFCondition::Always;
	}

	bool ConditionAllows(ECFCondition Condition, ECFHitState State)
	{
		switch (Condition)
		{
		case ECFCondition::OnHit: return State == ECFHitState::Hit;
		case ECFCondition::OnBlock: return State == ECFHitState::Blocked;
		case ECFCondition::OnWhiff: return State == ECFHitState::None;
		default: return true;
		}
	}

	ECFHitState MergeHitState(ECFHitState A, ECFHitState B)
	{
		if (A == ECFHitState::Hit || B == ECFHitState::Hit) return ECFHitState::Hit;
		if (A == ECFHitState::Blocked || B == ECFHitState::Blocked) return ECFHitState::Blocked;
		return ECFHitState::None;
	}

	const TCHAR* HitStateName(ECFHitState State)
	{
		switch (State)
		{
		case ECFHitState::Hit: return TEXT("hit");
		case ECFHitState::Blocked: return TEXT("blocked");
		default: return TEXT("none");
		}
	}
}

// ------------------------------------------------------------------------------------------------ FCFMove helpers

const FCFHitbox* FCFMove::FindHitbox(const FString& HitboxId) const
{
	return Hitboxes.FindByPredicate([&](const FCFHitbox& H) { return H.Id == HitboxId; });
}

const FCFLink* FCFMove::FindLink(const FString& LinkId) const
{
	return Links.FindByPredicate([&](const FCFLink& L) { return L.Id == LinkId; });
}

double FCFMove::MontageTimeAt(double Frame) const
{
	const double F = FMath::Clamp(Frame, 0.0, (double)TotalFrames);
	if (MontageTimeByFrame.Num() < 2) return F / 60.0;
	const int32 I = FMath::Clamp((int32)FMath::FloorToDouble(F), 0, MontageTimeByFrame.Num() - 2);
	const double U = F - I;
	return MontageTimeByFrame[I] + (MontageTimeByFrame[I + 1] - MontageTimeByFrame[I]) * U;
}

FVector FCFMove::RootMotionAt(double Frame) const
{
	if (RootMotionByFrame.Num() == 0) return FVector::ZeroVector;
	const double F = FMath::Clamp(Frame, 0.0, (double)(RootMotionByFrame.Num() - 1));
	const int32 I = FMath::Clamp((int32)FMath::FloorToDouble(F), 0, RootMotionByFrame.Num() - 1);
	const int32 J = FMath::Min(I + 1, RootMotionByFrame.Num() - 1);
	return FMath::Lerp(RootMotionByFrame[I], RootMotionByFrame[J], F - I);
}

FVector2D FCFMove::HurtboxScaleAt(int32 Frame) const
{
	if (!HurtboxScaleByFrame.IsValidIndex(Frame)) return FVector2D(1.0, 1.0);
	return HurtboxScaleByFrame[Frame];
}

const FCFMove* FCFCompiledData::FindMove(const FString& MoveId) const
{
	const int32 I = FindMoveIndex(MoveId);
	return I == INDEX_NONE ? nullptr : &Moves[I];
}

int32 FCFCompiledData::FindMoveIndex(const FString& MoveId) const
{
	const int32* I = MoveIndex.Find(MoveId);
	return I ? *I : INDEX_NONE;
}

const FCFEnemy* FCFCompiledData::FindEnemy(const FString& EnemyId) const
{
	return Enemies.FindByPredicate([&](const FCFEnemy& E) { return E.Id == EnemyId; });
}

void FCFCompiledData::BuildIndex()
{
	MoveIndex.Reset();
	for (int32 I = 0; I < Moves.Num(); ++I) MoveIndex.Add(Moves[I].Id, I);
}

// ------------------------------------------------------------------------------------------------ JSON helpers

namespace
{
	using FObj = TSharedPtr<FJsonObject>;

	double Num(const FObj& O, const TCHAR* Key, double Default = 0.0)
	{
		double V = Default;
		if (O.IsValid() && O->HasTypedField<EJson::Number>(Key)) V = O->GetNumberField(Key);
		return V;
	}

	int32 Int(const FObj& O, const TCHAR* Key, int32 Default = 0)
	{
		if (!O.IsValid() || !O->HasTypedField<EJson::Number>(Key)) return Default;
		return (int32)FMath::RoundToDouble(O->GetNumberField(Key));
	}

	FString Str(const FObj& O, const TCHAR* Key, const FString& Default = FString())
	{
		FString V;
		if (O.IsValid() && O->TryGetStringField(Key, V)) return V;
		return Default;
	}

	bool Bool(const FObj& O, const TCHAR* Key, bool Default = false)
	{
		bool V = Default;
		if (O.IsValid()) O->TryGetBoolField(Key, V);
		return V;
	}

	/** Object field, or null when absent / JSON null. */
	FObj Obj(const FObj& O, const TCHAR* Key)
	{
		if (!O.IsValid() || !O->HasTypedField<EJson::Object>(Key)) return nullptr;
		return O->GetObjectField(Key);
	}

	const TArray<TSharedPtr<FJsonValue>>& Arr(const FObj& O, const TCHAR* Key)
	{
		static const TArray<TSharedPtr<FJsonValue>> Empty;
		if (!O.IsValid() || !O->HasTypedField<EJson::Array>(Key)) return Empty;
		return O->GetArrayField(Key);
	}

	FVector Vec(const FObj& O, const TCHAR* Key)
	{
		const FObj V = Obj(O, Key);
		return V.IsValid() ? FVector(Num(V, TEXT("X")), Num(V, TEXT("Y")), Num(V, TEXT("Z"))) : FVector::ZeroVector;
	}

	FRotator Rot(const FObj& O, const TCHAR* Key)
	{
		const FObj V = Obj(O, Key);
		return V.IsValid() ? FRotator(Num(V, TEXT("Pitch")), Num(V, TEXT("Yaw")), Num(V, TEXT("Roll"))) : FRotator::ZeroRotator;
	}

	TArray<FString> StrArr(const FObj& O, const TCHAR* Key)
	{
		TArray<FString> Out;
		for (const TSharedPtr<FJsonValue>& V : Arr(O, Key))
		{
			FString S;
			if (V.IsValid() && V->TryGetString(S)) Out.Add(S);
		}
		return Out;
	}

	ECFShape Shape(const FString& S)
	{
		if (S == TEXT("Sphere")) return ECFShape::Sphere;
		if (S == TEXT("Box")) return ECFShape::Box;
		return ECFShape::Capsule;
	}

	FLinearColor HexColor(const FString& Hex)
	{
		FString H = Hex;
		H.RemoveFromStart(TEXT("#"));
		if (H.Len() != 6) return FLinearColor::White;
		const FColor C = FColor::FromHex(H);
		return FLinearColor(C);
	}

	void ReadVolume(const FObj& O, FCFVolume& V)
	{
		V.Id = Str(O, TEXT("id"));
		V.Name = Str(O, TEXT("name"));
		V.Shape = Shape(Str(O, TEXT("shape")));
		const FString Socket = Str(O, TEXT("socket"));
		V.Socket = Socket.IsEmpty() ? NAME_None : FName(*Socket);
		V.Offset = Vec(O, TEXT("offset"));
		V.Rotation = Rot(O, TEXT("rotation"));
		V.RadiusCm = (float)Num(O, TEXT("radiusCm"));
		V.HalfHeightCm = (float)Num(O, TEXT("halfHeightCm"));
		V.BoxExtentCm = Vec(O, TEXT("boxExtentCm"));
		V.DamageMultiplier = (float)Num(O, TEXT("damageMultiplier"), 1.0);
	}

	TArray<FCFVolume> ReadVolumes(const FObj& O, const TCHAR* Key)
	{
		TArray<FCFVolume> Out;
		for (const TSharedPtr<FJsonValue>& V : Arr(O, Key))
		{
			FCFVolume Vol;
			ReadVolume(V->AsObject(), Vol);
			Out.Add(MoveTemp(Vol));
		}
		return Out;
	}

	ECFCueTrigger Trigger(const FString& S)
	{
		if (S == TEXT("on_hit")) return ECFCueTrigger::OnHit;
		if (S == TEXT("on_block")) return ECFCueTrigger::OnBlock;
		if (S == TEXT("on_whiff")) return ECFCueTrigger::OnWhiff;
		return ECFCueTrigger::Frame;
	}

	FCFLinkRange ReadRange(const FObj& O)
	{
		FCFLinkRange R;
		if (!O.IsValid())
		{
			R.bBlocked = true;
			R.BlockedReason = TEXT("missing");
			return R;
		}
		FString Blocked;
		if (O->TryGetStringField(TEXT("blocked"), Blocked))
		{
			R.bBlocked = true;
			R.BlockedReason = Blocked;
			return R;
		}
		R.StartFrame = Int(O, TEXT("startFrame"));
		R.EndFrame = Int(O, TEXT("endFrame"));
		R.bAtMoveEnd = Bool(O, TEXT("atMoveEnd"));
		return R;
	}

	void ReadMove(const FObj& O, FCFMove& M)
	{
		M.Id = Str(O, TEXT("id"));
		M.Name = Str(O, TEXT("name"));
		M.WeaponId = Str(O, TEXT("weaponId"));
		M.Row = Str(O, TEXT("row"));
		M.Tag = FName(*Str(O, TEXT("tag")));
		M.Montage = Str(O, TEXT("montage"));
		M.bExplicitMontage = Bool(O, TEXT("explicitMontage"));
		M.TotalFrames = FMath::Max(1, Int(O, TEXT("totalFrames"), 1));
		M.MotionType = Str(O, TEXT("motionType"));
		M.StaminaCost = (float)Num(O, TEXT("staminaCost"));
		M.BaseDamage = (float)Num(O, TEXT("baseDamage"));
		M.PoiseDamage = (float)Num(O, TEXT("poiseDamage"));
		M.LegacyKnockbackCmPerSec = Vec(O, TEXT("legacyKnockbackCmPerSec"));

		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("windows")))
		{
			const FObj W = V->AsObject();
			FCFWindow Win;
			Win.Id = Str(W, TEXT("id"));
			Win.Type = Str(W, TEXT("type"));
			Win.TypeName = Str(W, TEXT("typeName"));
			Win.Tag = FName(*Str(W, TEXT("tag")));
			Win.StartFrame = Int(W, TEXT("startFrame"));
			Win.EndFrame = Int(W, TEXT("endFrame"));
			Win.Condition = CombatForge::ParseCondition(Str(W, TEXT("condition")));
			M.Windows.Add(MoveTemp(Win));
		}
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("hitboxes")))
		{
			const FObj H = V->AsObject();
			FCFHitbox Hb;
			ReadVolume(H, Hb);
			Hb.StartFrame = Int(H, TEXT("startFrame"));
			Hb.EndFrame = Int(H, TEXT("endFrame"));
			Hb.PoiseMultiplier = (float)Num(H, TEXT("poiseMultiplier"), 1.0);
			Hb.Damage = (float)Num(H, TEXT("damage"));
			Hb.Poise = (float)Num(H, TEXT("poise"));
			M.Hitboxes.Add(MoveTemp(Hb));
		}
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("contacts")))
		{
			const FObj C = V->AsObject();
			FCFContactSpec Spec;
			Spec.Frame = Int(C, TEXT("frame"));
			Spec.HitboxId = Str(C, TEXT("hitboxId"));
			M.Contacts.Add(MoveTemp(Spec));
		}
		M.WhiffFrame = O->HasTypedField<EJson::Number>(TEXT("whiffFrame")) ? Int(O, TEXT("whiffFrame")) : INDEX_NONE;

		if (const FObj H = Obj(O, TEXT("hitstop")))
		{
			M.Hitstop.bAuthored = Bool(H, TEXT("authored"));
			M.Hitstop.BaseAttackerFrames = Num(H, TEXT("baseAttackerFrames"));
			M.Hitstop.BaseVictimFrames = Num(H, TEXT("baseVictimFrames"));
			M.Hitstop.Scale = Num(H, TEXT("scale"), 1.0);
			M.Hitstop.AttackerTicks = FMath::Max(0, Int(H, TEXT("attackerTicks")));
			M.Hitstop.VictimTicks = FMath::Max(0, Int(H, TEXT("victimTicks")));
			M.Hitstop.bSlow = Str(H, TEXT("mode")) == TEXT("slow");
			M.Hitstop.SlowScale = Num(H, TEXT("slowScale"), 0.1);
			M.Hitstop.VictimShakeCm = (float)Num(H, TEXT("victimShakeCm"));
			M.Hitstop.AttackerShakeCm = (float)Num(H, TEXT("attackerShakeCm"));
		}
		if (const FObj R = Obj(O, TEXT("reaction")))
		{
			FCFReaction Re;
			Re.Type = Str(R, TEXT("type"), TEXT("flinch"));
			Re.HitstunFrames = FMath::Max(0, Int(R, TEXT("hitstunFrames")));
			Re.BlockstunFrames = FMath::Max(0, Int(R, TEXT("blockstunFrames")));
			Re.KnockbackCm = (float)Num(R, TEXT("knockbackCm"));
			Re.KnockbackFrames = FMath::Max(1, Int(R, TEXT("knockbackFrames"), 1));
			Re.KnockbackEasing = Str(R, TEXT("knockbackEasing"), TEXT("ease_out"));
			Re.LaunchHeightCm = (float)Num(R, TEXT("launchHeightCm"));
			Re.GuardStaminaDamage = (float)Num(R, TEXT("guardStaminaDamage"));
			M.Reaction = Re;
		}
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("cues")))
		{
			const FObj C = V->AsObject();
			FCFCue Cue;
			Cue.Id = Str(C, TEXT("id"));
			Cue.Type = Str(C, TEXT("type"));
			Cue.TypeName = Str(C, TEXT("typeName"));
			Cue.Tag = FName(*Str(C, TEXT("tag")));
			Cue.GameplayCueTag = FName(*Str(C, TEXT("gameplayCueTag")));
			Cue.TriggerName = Str(C, TEXT("trigger"), TEXT("frame"));
			Cue.Trigger = Trigger(Cue.TriggerName);
			Cue.Frame = Int(C, TEXT("frame"));
			Cue.DelayFrames = FMath::Max(0, Int(C, TEXT("delayFrames")));
			Cue.HitboxId = Str(C, TEXT("hitboxId"));
			Cue.bCanFire = Bool(C, TEXT("canFire"), true);
			Cue.Intensity = (float)Num(C, TEXT("intensity"));
			Cue.DurationTicks = C->HasTypedField<EJson::Number>(TEXT("durationTicks")) ? Int(C, TEXT("durationTicks")) : INDEX_NONE;
			Cue.Pitch = (float)Num(C, TEXT("pitch"), 1.0);
			Cue.TimeScale = Num(C, TEXT("timeScale"), 1.0);
			Cue.EffectiveTimeScale = Num(C, TEXT("effectiveTimeScale"), 1.0);
			Cue.FovDeg = (float)Num(C, TEXT("fovDeg"));
			Cue.Color = HexColor(Str(C, TEXT("color"), TEXT("#ffffff")));
			Cue.FeelScale = Str(C, TEXT("feelScale"));
			M.Cues.Add(MoveTemp(Cue));
		}
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("links")))
		{
			const FObj L = V->AsObject();
			FCFLink Link;
			Link.Id = Str(L, TEXT("id"));
			Link.TargetMoveId = Str(L, TEXT("targetMoveId"));
			Link.TargetRow = Str(L, TEXT("targetRow"));
			Link.Input = Str(L, TEXT("input"));
			Link.InputTag = FName(*Str(L, TEXT("inputTag")));
			Link.Direction = Str(L, TEXT("direction"), TEXT("any"));
			Link.Condition = CombatForge::ParseCondition(Str(L, TEXT("condition")));
			Link.BlendFrames = Int(L, TEXT("blendFrames"));
			Link.CancelFrame = L->HasTypedField<EJson::Number>(TEXT("cancelFrame")) ? Int(L, TEXT("cancelFrame")) : INDEX_NONE;
			const FObj Ws = Obj(L, TEXT("windows"));
			Link.Windows[(int32)ECFHitState::None] = ReadRange(Obj(Ws, TEXT("none")));
			Link.Windows[(int32)ECFHitState::Hit] = ReadRange(Obj(Ws, TEXT("hit")));
			Link.Windows[(int32)ECFHitState::Blocked] = ReadRange(Obj(Ws, TEXT("blocked")));
			M.Links.Add(MoveTemp(Link));
		}
		M.InputBufferFrames = Int(O, TEXT("inputBufferFrames"), 10);
		if (const FObj C = Obj(O, TEXT("charge")))
		{
			FCFCharge Ch;
			Ch.HoldFrame = Int(C, TEXT("holdFrame"));
			Ch.MaxHoldFrames = Int(C, TEXT("maxHoldFrames"));
			Ch.DamageScaleMax = (float)Num(C, TEXT("damageScaleMax"), 1.0);
			Ch.PoiseScaleMax = (float)Num(C, TEXT("poiseScaleMax"), 1.0);
			Ch.StaminaPerSec = (float)Num(C, TEXT("staminaPerSec"));
			M.Charge = Ch;
		}
		if (const FObj T = Obj(O, TEXT("targeting")))
		{
			FCFTargeting Tg;
			Tg.TurnRateDegPerSec = (float)Num(T, TEXT("turnRateDegPerSec"));
			Tg.TrackUntilFrame = Int(T, TEXT("trackUntilFrame"));
			if (const FObj W = Obj(T, TEXT("warp")))
			{
				FCFWarp Wp;
				Wp.StartFrame = Int(W, TEXT("startFrame"));
				Wp.EndFrame = Int(W, TEXT("endFrame"));
				Wp.MaxCm = (float)Num(W, TEXT("maxCm"));
				Wp.StopDistanceCm = (float)Num(W, TEXT("stopDistanceCm"));
				Wp.AuthoredForwardCm = (float)Num(W, TEXT("authoredForwardCm"));
				Tg.Warp = Wp;
			}
			M.Targeting = Tg;
		}
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("hurtboxWindows")))
		{
			const FObj W = V->AsObject();
			FCFHurtboxWindow Hw;
			Hw.Id = Str(W, TEXT("id"));
			Hw.StartFrame = Int(W, TEXT("startFrame"));
			Hw.EndFrame = Int(W, TEXT("endFrame"));
			Hw.HeightScale = (float)Num(W, TEXT("heightScale"), 1.0);
			Hw.RadiusScale = (float)Num(W, TEXT("radiusScale"), 1.0);
			M.HurtboxWindows.Add(MoveTemp(Hw));
		}
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("hurtboxScaleByFrame")))
		{
			const TArray<TSharedPtr<FJsonValue>>& P = V->AsArray();
			M.HurtboxScaleByFrame.Add(P.Num() >= 2 ? FVector2D(P[0]->AsNumber(), P[1]->AsNumber()) : FVector2D(1.0, 1.0));
		}
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("rootMotion")))
		{
			const FObj R = V->AsObject();
			if (!R.IsValid()) continue;
			FCFRootMotionSegment Seg;
			Seg.StartFrame = Int(R, TEXT("startFrame"));
			Seg.EndFrame = Int(R, TEXT("endFrame"));
			Seg.ForwardCm = Num(R, TEXT("forwardCm"));
			Seg.RightCm = Num(R, TEXT("rightCm"));
			Seg.YawDeg = Num(R, TEXT("yawDeg"));
			Seg.Easing = Str(R, TEXT("easing"));
			if (Seg.Easing.IsEmpty()) Seg.Easing = TEXT("linear");
			M.RootMotion.Add(MoveTemp(Seg));
		}
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("rootMotionByFrame")))
		{
			const TArray<TSharedPtr<FJsonValue>>& P = V->AsArray();
			M.RootMotionByFrame.Add(P.Num() >= 3 ? FVector(P[0]->AsNumber(), P[1]->AsNumber(), P[2]->AsNumber()) : FVector::ZeroVector);
		}
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("montageTimeByFrame"))) M.MontageTimeByFrame.Add(V->AsNumber());
		if (const FObj Cb = Obj(O, TEXT("clipBinding")))
		{
			M.ClipName = Str(Cb, TEXT("clipName"));
			M.ClipStartTimeSec = Num(Cb, TEXT("startTimeSec"));
			M.ClipRootMotionBone = Str(Cb, TEXT("rootMotionBone"));
		}
		if (const FObj Fd = Obj(O, TEXT("frameData")))
		{
			if (Fd->HasTypedField<EJson::Number>(TEXT("onHit"))) M.FrameDataOnHit = Int(Fd, TEXT("onHit"));
			if (Fd->HasTypedField<EJson::Number>(TEXT("onBlock"))) M.FrameDataOnBlock = Int(Fd, TEXT("onBlock"));
		}
	}

	void ReadEnemy(const FObj& O, FCFEnemy& E)
	{
		E.Id = Str(O, TEXT("id"));
		E.Name = Str(O, TEXT("name"));
		E.Tier = Str(O, TEXT("tier"));
		E.MaxHp = (float)Num(O, TEXT("maxHp"));
		E.MaxPoise = (float)Num(O, TEXT("maxPoise"));
		E.PoiseRegenPerSec = (float)Num(O, TEXT("poiseRegenPerSec"));
		E.Defense = (float)Num(O, TEXT("defense"));
		E.AttackCadenceSec = (float)Num(O, TEXT("attackCadenceSec"));
		E.AttackDamage = (float)Num(O, TEXT("attackDamage"));
		for (const TSharedPtr<FJsonValue>& V : Arr(O, TEXT("patterns")))
		{
			const FObj P = V->AsObject();
			FCFPattern Pt;
			Pt.Id = Str(P, TEXT("id"));
			Pt.Name = Str(P, TEXT("name"));
			Pt.TotalFrames = Int(P, TEXT("totalFrames"), 1);
			Pt.TelegraphStart = Int(P, TEXT("telegraphStart"));
			Pt.ParryStart = Int(P, TEXT("parryStart"));
			Pt.ParryEnd = Int(P, TEXT("parryEnd"));
			Pt.ActiveStart = Int(P, TEXT("activeStart"));
			Pt.ActiveEnd = Int(P, TEXT("activeEnd"));
			Pt.RecoveryEnd = Int(P, TEXT("recoveryEnd"));
			Pt.bUnguardable = Bool(P, TEXT("unguardable"));
			Pt.Damage = (float)Num(P, TEXT("damage"));
			Pt.PoiseDamage = (float)Num(P, TEXT("poiseDamage"));
			Pt.HitstopFrames = Int(P, TEXT("hitstopFrames"));
			Pt.PlayerHitstunFrames = Int(P, TEXT("playerHitstunFrames"), 22);
			Pt.PlayerBlockstunFrames = Int(P, TEXT("playerBlockstunFrames"), 12);
			Pt.GuardStaminaDamage = (float)Num(P, TEXT("guardStaminaDamage"));
			if (P->HasTypedField<EJson::Number>(TEXT("knockbackCm"))) Pt.KnockbackCm = (float)Num(P, TEXT("knockbackCm"));
			if (P->HasTypedField<EJson::Number>(TEXT("trackUntilFrame"))) Pt.TrackUntilFrame = Int(P, TEXT("trackUntilFrame"));
			if (P->HasTypedField<EJson::Number>(TEXT("turnRateDegPerSec"))) Pt.TurnRateDegPerSec = (float)Num(P, TEXT("turnRateDegPerSec"));
			E.Patterns.Add(MoveTemp(Pt));
		}
		E.Hurtboxes = ReadVolumes(O, TEXT("hurtboxes"));
	}
}

// ------------------------------------------------------------------------------------------------ loader

TSharedPtr<FCFCompiledData> FCFDataLoader::ParseJson(const FString& JsonText, FString& OutError)
{
	FObj Root;
	const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(JsonText);
	if (!FJsonSerializer::Deserialize(Reader, Root) || !Root.IsValid())
	{
		OutError = FString::Printf(TEXT("not valid JSON: %s"), *Reader->GetErrorMessage());
		return nullptr;
	}
	TSharedPtr<FCFCompiledData> Data = MakeShared<FCFCompiledData>();
	Data->Format = Str(Root, TEXT("format"));
	if (Data->Format != TEXT("combatforge.ue.v1"))
	{
		OutError = FString::Printf(TEXT("format is '%s', expected 'combatforge.ue.v1' (export the UE5 target from CombatForge)"), *Data->Format);
		return nullptr;
	}
	Data->ExportId = Str(Root, TEXT("exportId"));
	Data->ProjectName = Str(Root, TEXT("projectName"));
	Data->TickRate = Int(Root, TEXT("tickRate"), 60);
	if (Data->TickRate != 60)
	{
		OutError = FString::Printf(TEXT("tickRate %d is not supported (the combat clock runs at 60 Hz)"), Data->TickRate);
		return nullptr;
	}
	if (const FObj F = Obj(Root, TEXT("feel")))
	{
		Data->Feel.ShakeScale = Num(F, TEXT("shakeScale"), 1.0);
		Data->Feel.FlashScale = Num(F, TEXT("flashScale"), 1.0);
		Data->Feel.HitstopScale = Num(F, TEXT("hitstopScale"), 1.0);
		Data->Feel.RumbleScale = Num(F, TEXT("rumbleScale"), 1.0);
		Data->Feel.SlowMoScale = Num(F, TEXT("slowMoScale"), 1.0);
		Data->Feel.bAuthored = Bool(F, TEXT("authored"));
	}
	Data->DuelKnockdownGetupFrames = Int(Root, TEXT("duelKnockdownGetupFrames"), 24);
	if (const FObj P = Obj(Root, TEXT("player")))
	{
		Data->PlayerAttackPower = (float)Num(P, TEXT("attackPower"), 100.0);
		Data->PlayerMaxStamina = (float)Num(P, TEXT("maxStamina"));
		Data->PlayerStaminaRegenPerSec = (float)Num(P, TEXT("staminaRegenPerSec"));
		Data->PlayerStaminaRegenDelaySec = (float)Num(P, TEXT("staminaRegenDelaySec"));
		if (const FObj G = Obj(P, TEXT("guard")))
		{
			FCFGuard Guard;
			Guard.StabilityPct = (float)Num(G, TEXT("stabilityPct"));
			Guard.ChipDamagePct = (float)Num(G, TEXT("chipDamagePct"));
			Guard.StartupFrames = Int(G, TEXT("startupFrames"));
			Data->PlayerGuard = Guard;
		}
		Data->PlayerHurtboxes = ReadVolumes(P, TEXT("hurtboxes"));
	}
	for (const TSharedPtr<FJsonValue>& V : Arr(Root, TEXT("weapons")))
	{
		const FObj W = V->AsObject();
		FCFWeapon Wp;
		Wp.Id = Str(W, TEXT("id"));
		Wp.Name = Str(W, TEXT("name"));
		Wp.Category = Str(W, TEXT("category"));
		Wp.MoveIds = StrArr(W, TEXT("moveIds"));
		Wp.RootMoveIds = StrArr(W, TEXT("rootMoveIds"));
		for (const TSharedPtr<FJsonValue>& R : Arr(W, TEXT("routes")))
		{
			const FObj RO = R->AsObject();
			FCFWeapon::FRoute Route;
			Route.Id = Str(RO, TEXT("id"));
			Route.Name = Str(RO, TEXT("name"));
			Route.MoveIds = StrArr(RO, TEXT("moveIds"));
			Wp.Routes.Add(MoveTemp(Route));
		}
		Data->Weapons.Add(MoveTemp(Wp));
	}
	for (const TSharedPtr<FJsonValue>& V : Arr(Root, TEXT("moves")))
	{
		FCFMove M;
		ReadMove(V->AsObject(), M);
		Data->Moves.Add(MoveTemp(M));
	}
	for (const TSharedPtr<FJsonValue>& V : Arr(Root, TEXT("enemies")))
	{
		FCFEnemy E;
		ReadEnemy(V->AsObject(), E);
		Data->Enemies.Add(MoveTemp(E));
	}
	Data->BuildIndex();
	return Data;
}

TSharedPtr<FCFCompiledData> FCFDataLoader::LoadFile(const FString& Path, FString& OutError)
{
	FString Text;
	if (!FFileHelper::LoadFileToString(Text, *Path))
	{
		OutError = FString::Printf(TEXT("cannot read '%s'"), *Path);
		return nullptr;
	}
	TSharedPtr<FCFCompiledData> Data = ParseJson(Text, OutError);
	if (Data.IsValid()) Data->Source = FPaths::ConvertRelativePathToFull(Path);
	return Data;
}
