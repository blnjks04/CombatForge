// Fixed 60 Hz combat clock. Port of src/lib/feelTimeline.ts `buildFeelTimeline` (same doubles, Eps and snapping), extended
// to chains of moves with the hand-over rules of docs/phase5-contract.md 4.1. Read that file's header first: the comments
// here only point at the rule each block implements.
#include "CombatForgeSim.h"

namespace
{
	const FString PhaseIdle(TEXT("idle"));
	const FString PhaseHitstop(TEXT("hitstop"));

	FString ReactionPhase(const FCFMove& Move, bool bBlocked)
	{
		if (bBlocked) return TEXT("blockstun");
		if (!Move.Reaction.IsSet()) return TEXT("hitstun");
		const FString& T = Move.Reaction->Type;
		if (T == TEXT("launch")) return TEXT("launch");
		if (T == TEXT("knockdown")) return TEXT("knockdown");
		return TEXT("hitstun");
	}

	FString ReactionLabel(const FCFMove& Move, bool bBlocked)
	{
		if (bBlocked) return TEXT("blockstun");
		return Move.Reaction.IsSet() ? Move.Reaction->Type : FString(TEXT("none"));
	}

	// ---- presentation helpers: ports of src/features/feel/rootMotion.ts applyEasing, feelTimeline.ts shakeVec and
	// src/features/feel/cameraShake.ts (hash / smoothNoise / constants). Same doubles, same 32-bit hash.

	double ApplyEasing(double T, const FString& Easing)
	{
		const double X = FMath::Clamp(FMath::IsFinite(T) ? T : 0.0, 0.0, 1.0);
		if (Easing == TEXT("ease_in")) return X * X;
		if (Easing == TEXT("ease_out")) return 1.0 - (1.0 - X) * (1.0 - X);
		if (Easing == TEXT("ease_in_out")) return X < 0.5 ? 2.0 * X * X : 1.0 - 2.0 * (1.0 - X) * (1.0 - X);
		return X;
	}

	/** feelTimeline shakeVec (three.js x, y, z) in cm, returned in UE axes (X = z, Y = -x, Z = y). */
	FVector ShakeVecUE(double AmpCm, int64 Tick, double Seed)
	{
		if (!(AmpCm > 0.0)) return FVector::ZeroVector;
		const double T = (double)Tick;
		const double X = AmpCm * FMath::Sin(1.7 * T + Seed);
		const double Y = AmpCm * 0.3 * FMath::Sin(2.3 * T + Seed * 1.3 + 1.0);
		const double Z = AmpCm * FMath::Cos(2.9 * T + Seed * 0.7);
		return FVector(Z, -X, Y);
	}

	/** cameraShake.ts hash: Math.imul is the low 32 bits of the product, >>> is an unsigned shift. */
	double ShakeHash(int64 N, int64 Seed)
	{
		uint32 H = ((uint32)(int32)N * 0x27d4eb2du) ^ ((uint32)(int32)Seed * 0x165667b1u);
		H = (H ^ (H >> 15)) * 0x85ebca6bu;
		H = (H ^ (H >> 13)) * 0xc2b2ae35u;
		H ^= H >> 16;
		return (double)H / 2147483648.0 - 1.0;
	}

	double SmoothNoise(double T, int64 Seed)
	{
		const double I = FMath::FloorToDouble(T);
		const double F = T - I;
		const double U = F * F * (3.0 - 2.0 * F);
		const double A = ShakeHash((int64)I, Seed);
		const double B = ShakeHash((int64)I + 1, Seed);
		return A + (B - A) * U;
	}

	constexpr double ImpactBase = 0.3;
	constexpr double ImpactPerHitstop = 0.04;
	constexpr double ImpactMax = 0.75;
	constexpr double ImpactMinDuration = 8.0;
	constexpr double NoiseFreq = 0.45;
	const FVector ShakeMaxOffsetM(0.07, 0.05, 0.03);
	const FVector ShakeMaxRotationRad(0.025, 0.025, 0.045);
	constexpr double FovLimitDeg = 30.0; // FEEL_LIMITS.fovDeg
}

FCFCombatSim::FCFCombatSim(TSharedPtr<const FCFCompiledData> InData)
	: Data(MoveTemp(InData))
{
	check(Data.IsValid());
}

double FCFCombatSim::Snap(double V)
{
	// feelTimeline `snap`: Math.round(v) = floor(v + 0.5)
	const double R = FMath::FloorToDouble(V + 0.5);
	return FMath::Abs(V - R) < 1e-9 ? R : V;
}

int32 FCFCombatSim::AddFighter(const FString& Id)
{
	FFighter F;
	F.Id = Id;
	return Fighters.Add(MoveTemp(F));
}

int32 FCFCombatSim::FindFighter(const FString& Id) const
{
	return Fighters.IndexOfByPredicate([&](const FFighter& F) { return F.Id == Id; });
}

bool FCFCombatSim::StartMove(int32 Fighter, const FString& MoveId, FString& OutError)
{
	if (!Fighters.IsValidIndex(Fighter))
	{
		OutError = TEXT("unknown fighter");
		return false;
	}
	const FCFMove* Move = Data->FindMove(MoveId);
	if (!Move)
	{
		OutError = FString::Printf(TEXT("move '%s' is not in the compiled data (export again?)"), *MoveId);
		return false;
	}
	FFighter& F = Fighters[Fighter];
	if (F.Ex.bActive && !F.Ex.bFinished)
	{
		OutError = FString::Printf(TEXT("'%s' is still executing '%s'"), *F.Id, F.Ex.Move ? *F.Ex.Move->Id : TEXT("?"));
		return false;
	}
	F.Ex.bStartThisTick = true; // consumed in Step: BeginExecution on the next tick
	F.PendingStart = Move;
	return true;
}

void FCFCombatSim::RequestLink(int32 Fighter, const FString& LinkId, int32 ExpiresAtTick)
{
	if (!Fighters.IsValidIndex(Fighter)) return;
	Fighters[Fighter].LinkRequest = LinkId;
	Fighters[Fighter].LinkExpires = ExpiresAtTick;
}

void FCFCombatSim::ClearLinkRequest(int32 Fighter)
{
	if (Fighters.IsValidIndex(Fighter)) Fighters[Fighter].LinkRequest.Reset();
}

bool FCFCombatSim::HasLinkRequest(int32 Fighter) const
{
	return Fighters.IsValidIndex(Fighter) && !Fighters[Fighter].LinkRequest.IsEmpty();
}

void FCFCombatSim::InterruptMove(int32 Fighter)
{
	if (!Fighters.IsValidIndex(Fighter)) return;
	FFighter& F = Fighters[Fighter];
	if (!F.Ex.bActive || F.Ex.bFinished) return;
	const int32 Shown = FMath::Clamp((int32)FMath::FloorToDouble(F.Ex.Clock + Eps), 0, F.Ex.Move->LastFrame());
	EndExecution(Fighter, FMath::Max<int64>(0, NextTick - 1), Shown, TEXT("interrupted"));
}

void FCFCombatSim::SetForcedContacts(int32 Fighter, int32 Victim, bool bBlocked)
{
	if (!Fighters.IsValidIndex(Fighter)) return;
	Fighters[Fighter].ForcedVictim = Victim;
	Fighters[Fighter].bForcedBlocked = bBlocked;
}

void FCFCombatSim::SetContactQuery(FContactQuery Query)
{
	ContactQuery = MoveTemp(Query);
}

void FCFCombatSim::SetGuarding(int32 Fighter, bool bGuarding)
{
	if (!Fighters.IsValidIndex(Fighter)) return;
	FFighter& F = Fighters[Fighter];
	if (bGuarding && !F.bGuarding) F.GuardSinceTick = NextTick; // the guard counts from the next tick stepped (Duel frame 0)
	F.bGuarding = bGuarding;
}

int64 FCFCombatSim::GuardHeldTicks(int32 Fighter) const
{
	if (!Fighters.IsValidIndex(Fighter) || !Fighters[Fighter].bGuarding) return -1;
	return FMath::Max<int64>(0, GetCurrentTick() - Fighters[Fighter].GuardSinceTick);
}

bool FCFCombatSim::ResolveGuard(int32 Attacker, int32 Victim, const FString& HitboxId, bool bForcedBlocked, bool& bOutGuardBreak) const
{
	bOutGuardBreak = false;
	if (bForcedBlocked) return true;
	if (!Fighters.IsValidIndex(Victim) || !Fighters[Victim].bGuarding) return false;
	if (!GuardQuery) return true;
	const ECFGuardOutcome O = GuardQuery(*this, Attacker, Victim, *Fighters[Attacker].Ex.Move, HitboxId);
	bOutGuardBreak = O == ECFGuardOutcome::GuardBreak;
	return O == ECFGuardOutcome::Blocked;
}

void FCFCombatSim::SetChargeHeld(int32 Fighter, bool bHeld)
{
	if (Fighters.IsValidIndex(Fighter)) Fighters[Fighter].bChargeHeld = bHeld;
}

void FCFCombatSim::SetGetupTicks(int32 Fighter, int32 Ticks)
{
	if (Fighters.IsValidIndex(Fighter)) Fighters[Fighter].GetupTicks = FMath::Max(0, Ticks);
}

FCFTraceEvent FCFCombatSim::MakeEvent(FCFTraceEvent::EType Type, int32 Attacker, int32 Exec, const FString& MoveId, int64 Tick) const
{
	FCFTraceEvent E;
	E.Type = Type;
	E.Tick = Tick;
	E.T = CurrentRealTime;
	E.Actor = Fighters.IsValidIndex(Attacker) ? Fighters[Attacker].Id : FString();
	E.Exec = Exec;
	E.MoveId = MoveId;
	E.FighterIndex = Attacker;
	return E;
}

void FCFCombatSim::Emit(FCFTraceEvent&& E)
{
	TickEvents.Add(MoveTemp(E));
}

bool FCFCombatSim::VictimInWindow(int32 FighterIndex, const TCHAR* WindowType) const
{
	const FFighter& F = Fighters[FighterIndex];
	if (!F.Ex.bActive || F.Ex.bFinished || !F.Ex.Move) return false;
	const int32 Frame = (int32)FMath::FloorToDouble(F.Ex.Clock + Eps);
	for (const FCFWindow& W : F.Ex.Move->Windows)
	{
		if (W.Type == WindowType && Frame >= W.StartFrame && Frame <= W.EndFrame) return true;
	}
	return false;
}

// ------------------------------------------------------------------------------------------------ executions

void FCFCombatSim::BeginExecution(int32 FighterIndex, const FCFMove* Move, int64 Tick, const FExecution::FFrom* From, double ClockRemainder)
{
	FFighter& F = Fighters[FighterIndex];
	FExecution& X = F.Ex;
	X = FExecution();
	X.bActive = true;
	X.Move = Move;
	X.Exec = F.ExecCounter++; // the first execution of an actor is exec 0 (trace fixtures, predictScenarioTrace)
	X.Clock = ClockRemainder;
	X.LastFrameIndex = -1; // frame 0 is new on the start tick
	if (From) X.From = *From;
	// Cues known at the start: frame cues inside the move, on_whiff cues (fire only if the execution never connects).
	for (int32 I = 0; I < Move->Cues.Num(); ++I)
	{
		const FCFCue& C = Move->Cues[I];
		if (C.Trigger == ECFCueTrigger::Frame && C.bCanFire)
		{
			X.Pending.Add({I, (double)(C.Frame + C.DelayFrames), INDEX_NONE, false});
		}
		else if (C.Trigger == ECFCueTrigger::OnWhiff && Move->WhiffFrame != INDEX_NONE)
		{
			X.Pending.Add({I, (double)(Move->WhiffFrame + C.DelayFrames), INDEX_NONE, true});
		}
	}
	FCFTraceEvent E = MakeEvent(FCFTraceEvent::EType::MoveStart, FighterIndex, X.Exec, Move->Id, Tick);
	if (From && From->bSet)
	{
		E.bHasFrom = true;
		E.FromExec = From->Exec;
		E.FromMoveId = From->MoveId;
		E.FromLinkId = From->LinkId;
		E.FromFrame = From->Frame;
	}
	Emit(MoveTemp(E));
	if (ExecutionStartHook) ExecutionStartHook(*this, FighterIndex, *Move, X.Exec, From && From->bSet ? From->Frame : INDEX_NONE);
}

void FCFCombatSim::EndExecution(int32 FighterIndex, int64 Tick, int32 Frame, const TCHAR* Reason)
{
	FFighter& F = Fighters[FighterIndex];
	FExecution& X = F.Ex;
	if (!X.bActive || !X.Move) return;
	if (!X.bMoveEndEmitted)
	{
		FCFTraceEvent E = MakeEvent(FCFTraceEvent::EType::MoveEnd, FighterIndex, X.Exec, X.Move->Id, Tick);
		E.Frame = Frame;
		E.Reason = Reason;
		Emit(MoveTemp(E));
		X.bMoveEndEmitted = true;
	}
	// Rule 3: pending cues go away with the execution.
	X.Pending.Reset();
	X.bActive = false;
	X.bFinished = true;
	F.LinkRequest.Reset();
}

void FCFCombatSim::ProcessContact(int32 AttackerIndex, int32 VictimIndex, int32 Frame, const FString& HitboxId, bool bBlocked, bool bGuardBreak, int64 Tick, float HurtMultiplier,
	const FString& HurtboxId)
{
	FFighter& A = Fighters[AttackerIndex];
	FExecution& X = A.Ex;
	const FCFMove& Move = *X.Move;
	if (!Fighters.IsValidIndex(VictimIndex) || VictimIndex == AttackerIndex) return;
	// each hitbox lands at most once per execution and victim
	if (!HitboxId.IsEmpty())
	{
		const FString Key = HitboxId + TEXT("|") + Fighters[VictimIndex].Id;
		if (X.Landed.Contains(Key)) return;
		X.Landed.Add(Key);
	}
	// i-frames of a victim that is itself executing a move
	if (VictimInWindow(VictimIndex, TEXT("iframe"))) return;

	// attacker hitstop: remaining = max(remaining, N_a), never the sum (11.2 multi-hit stop)
	const int32 Na = Move.Hitstop.AttackerTicks;
	A.ALeft = FMath::Max(A.ALeft, (double)Na);
	A.SlowRate = Move.Hitstop.bSlow ? Move.Hitstop.SlowScale : 0.0;
	if (Na > 0)
	{
		if (!A.bStopRunning)
		{
			A.bStopRunning = true;
			A.StopStartTick = Tick;
			A.StopExec = X.Exec;
			A.StopMoveId = Move.Id;
			A.bStopSlow = Move.Hitstop.bSlow;
		}
		A.StopContactTick = Tick; // rule 8: the last contact that extended the stop
	}
	X.HitState = CombatForge::MergeHitState(X.HitState, bBlocked ? ECFHitState::Blocked : ECFHitState::Hit);
	const int32 ContactIndex = X.ContactCount++;

	FFighter& V = Fighters[VictimIndex];
	{
		FCFTraceEvent E = MakeEvent(FCFTraceEvent::EType::Contact, AttackerIndex, X.Exec, Move.Id, Tick);
		E.Frame = Frame;
		E.HitboxId = HitboxId;
		E.Victim = V.Id;
		E.bBlocked = bBlocked;
		E.VictimIndex = VictimIndex;
		E.bGuardBreak = bGuardBreak;
		E.ChargeLevel = ChargeLevel(AttackerIndex);
		E.HurtMultiplier = HurtMultiplier;
		E.HurtboxId = HurtboxId;
		Emit(MoveTemp(E));
	}

	// victim: hitstop T..T+N_v, reaction T+N_v+1..T+N_v+S, first actionable T+N_v+S+1 (11.2 "victim")
	const int32 Nv = Move.Hitstop.VictimTicks;
	int32 Stun = 0;
	if (Move.Reaction.IsSet()) Stun = bBlocked ? Move.Reaction->BlockstunFrames : Move.Reaction->HitstunFrames;
	const int32 ReactionStun = Stun; // the launch arc spans the authored stun, not the get-up
	FString Phase = ReactionPhase(Move, bBlocked);
	if (!bBlocked && (Phase == TEXT("launch") || Phase == TEXT("knockdown"))) Stun += V.GetupTicks;
	if (bGuardBreak)
	{
		// Duel GUARD BREAK: a stagger of GUARD_BREAK_FRAMES instead of the move's reaction
		Stun = GuardBreakTicks;
		Phase = TEXT("hitstun");
	}

	// presentation (feelTimeline contact block): knockback restarts from the current offset along the attacker's facing
	{
		const FVector Cur = V.VFx.bActive ? VictimOffset(V.VFx) : FVector::ZeroVector;
		double YawDeg = 0.0;
		if (FacingQuery) YawDeg = FacingQuery(*this, AttackerIndex, Frame);
		else if (Move.RootMotionByFrame.IsValidIndex(Frame)) YawDeg = Move.RootMotionByFrame[Frame].Z;
		if (!FMath::IsFinite(YawDeg)) YawDeg = 0.0;
		const double Yaw = FMath::DegreesToRadians(YawDeg);
		const bool bReaction = Move.Reaction.IsSet() && !bGuardBreak;
		FVictimFx& Fx = V.VFx;
		Fx.bActive = true;
		Fx.bReaction = bReaction;
		Fx.Reaction = bGuardBreak ? FString(TEXT("guard_break")) : (Move.Reaction.IsSet() ? Move.Reaction->Type : FString(TEXT("legacy")));
		Fx.bBlocked = bBlocked;
		Fx.bGuardBreak = bGuardBreak;
		Fx.ContactTick = Tick;
		Fx.HsTotal = Nv;
		Fx.StunTotal = bReaction ? ReactionStun : 0;
		Fx.StunElapsed = 0.0;
		Fx.KbElapsed = 0.0;
		Fx.Base = FVector2D(Cur.X, Cur.Y);
		Fx.Dir = FVector2D(FMath::Cos(Yaw), FMath::Sin(Yaw)); // studio [-sin, cos] in three.js x/z = UE (cos, sin)
		Fx.KbCm = bReaction ? Move.Reaction->KnockbackCm : 0.0;
		Fx.KbFrames = bReaction ? FMath::Max(1, Move.Reaction->KnockbackFrames) : 1;
		Fx.Easing = bReaction ? Move.Reaction->KnockbackEasing : FString(TEXT("linear"));
		Fx.Y0 = Cur.Z;
		Fx.LaunchCm = bReaction && !bBlocked && Move.Reaction->Type == TEXT("launch") ? Move.Reaction->LaunchHeightCm : 0.0;
		Fx.ShakeAmpCm = Move.Hitstop.VictimShakeCm;
		// attacker shake: aTotal = aLeft after a contact of a move with an attacker stop
		if (Na > 0) A.ATotal = A.ALeft;
		A.AShakeCm = Move.Hitstop.AttackerShakeCm;
		A.LastContactTick = Tick;
		A.LastVictim = VictimIndex;
		// camera impact kick (cameraShake.ts): hs = the authored hitstop before the project scale
		const double Hs = FMath::Max(0.0, FMath::Max(Move.Hitstop.BaseAttackerFrames, Move.Hitstop.BaseVictimFrames));
		Trauma.Add({Tick, FMath::Max(ImpactMinDuration, Hs + ImpactMinDuration), FMath::Min(ImpactMax, ImpactBase + ImpactPerHitstop * Hs)});
	}
	V.bVictimActive = true;
	V.HsLeft = Nv;
	V.StunLeft = Stun;
	V.Phase = Phase;
	V.VContactTick = Tick;
	V.LastLabel = Nv > 0 ? PhaseHitstop : (Stun > 0 ? Phase : PhaseIdle);
	// rule 6: a running victim stop restarted by this contact never reports its end; the new stop starts here
	V.bVStopRunning = Nv > 0;
	V.VStopStartTick = Tick;
	V.VStopAttacker = AttackerIndex;
	V.VStopExec = X.Exec;
	V.VStopMode = Move.Hitstop.bSlow ? TEXT("slow") : TEXT("freeze");
	// rule 10: the earlier contact's actionable tick (not reached yet) is never written
	V.PendingActionable.Reset();
	V.PendingActionable.Add({Tick, X.Exec, AttackerIndex, ReactionLabel(Move, bBlocked)});

	// a victim that is itself attacking is interrupted unless it has hyper armor
	if (V.Ex.bActive && !V.Ex.bFinished && !VictimInWindow(VictimIndex, TEXT("hyper_armor")))
	{
		const int32 Shown = FMath::Clamp((int32)FMath::FloorToDouble(V.Ex.Clock + Eps), 0, V.Ex.Move->LastFrame());
		EndExecution(VictimIndex, Tick, Shown, TEXT("interrupted"));
	}

	// on_hit / on_block cues: fire when the move clock reaches contact frame + delay
	const ECFCueTrigger Want = bBlocked ? ECFCueTrigger::OnBlock : ECFCueTrigger::OnHit;
	for (int32 I = 0; I < Move.Cues.Num(); ++I)
	{
		const FCFCue& C = Move.Cues[I];
		if (C.Trigger != Want) continue;
		if (!C.HitboxId.IsEmpty() && C.HitboxId != HitboxId) continue;
		X.Pending.Add({I, (double)(Frame + C.DelayFrames), ContactIndex, false, VictimIndex});
	}
}

void FCFCombatSim::FireCues(int32 FighterIndex, int64 Tick)
{
	FFighter& F = Fighters[FighterIndex];
	FExecution& X = F.Ex;
	if (!X.bActive || X.Pending.Num() == 0) return;
	TArray<FPendingCue> Due;
	for (int32 I = X.Pending.Num() - 1; I >= 0; --I)
	{
		if (X.Clock >= X.Pending[I].Threshold - Eps)
		{
			Due.Add(X.Pending[I]);
			X.Pending.RemoveAt(I);
		}
	}
	if (Due.Num() == 0) return;
	Due.Sort([](const FPendingCue& A, const FPendingCue& B) { return A.Threshold != B.Threshold ? A.Threshold < B.Threshold : A.CueIndex < B.CueIndex; });
	TArray<FString> FiredNow;
	for (const FPendingCue& P : Due)
	{
		const FCFCue& C = X.Move->Cues[P.CueIndex];
		if (P.bWhiff && X.ContactCount > 0) continue; // on_whiff only when the execution never connected
		if (FiredNow.Contains(C.Id)) continue; // a cue id fires at most once per tick
		FiredNow.Add(C.Id);
		FCFTraceEvent E = MakeEvent(FCFTraceEvent::EType::Cue, FighterIndex, X.Exec, X.Move->Id, Tick);
		E.CueId = C.Id;
		E.CueType = C.Type;
		E.Trigger = C.TriggerName;
		E.Cue = &C;
		E.VictimIndex = P.Victim != INDEX_NONE ? P.Victim : F.LastVictim;
		Emit(MoveTemp(E));
		if (C.IsSlowMo() && C.EffectiveTimeScale < 1.0)
		{
			const int32 Dur = C.DurationTicks > 0 ? C.DurationTicks : 30;
			Slow.Add({Tick, Tick + Dur, C.EffectiveTimeScale, FighterIndex});
		}
		// a hit_flash lights the victim of its contact, else the attacker's latest victim, else its forced victim
		int32 Target = P.Victim != INDEX_NONE ? P.Victim : F.LastVictim;
		if (Target == INDEX_NONE) Target = F.ForcedVictim;
		RegisterCueEffect(FighterIndex, C, Target, Tick);
	}
}

void FCFCombatSim::RegisterCueEffect(int32 FighterIndex, const FCFCue& C, int32 Victim, int64 Tick)
{
	// feelTimeline registerEffect: value = intensity x the project scale of the kind, duration in real ticks
	const FCFFeelOptions& Feel = Data->Feel;
	const double Intensity = FMath::Max(0.0, (double)C.Intensity);
	auto Dur = [&](int32 Default) { return C.DurationTicks > 0 ? C.DurationTicks : Default; };
	if (C.Type == TEXT("hit_flash"))
	{
		Effects.Add({FFxEntry::EKind::HitFlash, Tick, Dur(10), Intensity * Feel.FlashScale, C.Color, Victim});
	}
	else if (C.Type == TEXT("screen_flash"))
	{
		Effects.Add({FFxEntry::EKind::ScreenFlash, Tick, Dur(6), Intensity * Feel.FlashScale, C.Color, INDEX_NONE});
	}
	else if (C.Type == TEXT("rumble"))
	{
		Effects.Add({FFxEntry::EKind::Rumble, Tick, Dur(12), Intensity * Feel.RumbleScale, C.Color, INDEX_NONE});
	}
	else if (C.Type == TEXT("fov_kick"))
	{
		Effects.Add({FFxEntry::EKind::Fov, Tick, Dur(12), (double)C.FovDeg * Feel.ShakeScale, C.Color, INDEX_NONE});
	}
	else if (C.Type == TEXT("camera_shake"))
	{
		Trauma.Add({Tick, (double)Dur(12), Intensity});
	}
}

void FCFCombatSim::UpdateEffects(int64 T)
{
	for (FFighter& F : Fighters)
	{
		F.HitFlash = 0.0;
		F.HitFlashColor = FLinearColor::White;
	}
	FCFCameraFxView C;
	for (const FFxEntry& E : Effects)
	{
		const int64 Age = T - E.Tick;
		if (Age < 0 || Age >= E.Dur) continue;
		const double Lin = 1.0 - (double)Age / (double)E.Dur;
		switch (E.Kind)
		{
		case FFxEntry::EKind::HitFlash:
			if (Fighters.IsValidIndex(E.Target) && E.Value * Lin > Fighters[E.Target].HitFlash)
			{
				Fighters[E.Target].HitFlash = E.Value * Lin;
				Fighters[E.Target].HitFlashColor = E.Color;
			}
			break;
		case FFxEntry::EKind::ScreenFlash:
			if (E.Value * Lin > C.ScreenFlash)
			{
				C.ScreenFlash = E.Value * Lin;
				C.ScreenFlashColor = E.Color;
			}
			break;
		case FFxEntry::EKind::Fov:
			C.FovKickDeg += E.Value * Lin * Lin;
			break;
		case FFxEntry::EKind::Rumble:
			C.Rumble = FMath::Max(C.Rumble, E.Value);
			break;
		}
	}
	for (FFighter& F : Fighters) F.HitFlash = FMath::Clamp(F.HitFlash, 0.0, 1.0);
	C.FovKickDeg = FMath::Clamp(C.FovKickDeg, -FovLimitDeg, FovLimitDeg);
	C.ScreenFlash = FMath::Clamp(C.ScreenFlash, 0.0, 1.0);
	C.Rumble = FMath::Clamp(C.Rumble, 0.0, 1.0);

	// camera shake (cameraShake.ts evaluateCameraShake, seed 1, frame = tick)
	double Tr = 0.0;
	for (const FTraumaEntry& E : Trauma)
	{
		const double Age = (double)(T - E.Tick);
		if (Age < 0.0 || Age >= E.Dur) continue;
		Tr += E.T0 * (1.0 - Age / E.Dur);
	}
	Tr = FMath::Min(1.0, Tr);
	const double Scale = Data->Feel.ShakeScale;
	if (Tr > 0.0 && Scale != 0.0 && FMath::IsFinite(Scale))
	{
		const double Amp = Tr * Tr * Scale;
		const double Time = (double)T * NoiseFreq;
		auto Ch = [&](int32 K) { return SmoothNoise(Time + K * 17.31, (int64)7919 + (int64)K * 104729); };
		C.ShakeTrauma = Tr;
		C.ShakeOffsetM = FVector(Amp * ShakeMaxOffsetM.X * Ch(0), Amp * ShakeMaxOffsetM.Y * Ch(1), Amp * ShakeMaxOffsetM.Z * Ch(2));
		C.ShakeRotationRad = FVector(Amp * ShakeMaxRotationRad.X * Ch(3), Amp * ShakeMaxRotationRad.Y * Ch(4), Amp * ShakeMaxRotationRad.Z * Ch(5));
	}
	Camera = C;
	Effects.RemoveAll([T](const FFxEntry& E) { return T - E.Tick >= E.Dur; });
	Trauma.RemoveAll([T](const FTraumaEntry& E) { return (double)(T - E.Tick) >= E.Dur; });
}

FVector FCFCombatSim::VictimOffsetCm(int32 Fighter) const
{
	if (!Fighters.IsValidIndex(Fighter) || !Fighters[Fighter].VFx.bActive) return FVector::ZeroVector;
	return VictimOffset(Fighters[Fighter].VFx);
}

FVector FCFCombatSim::VictimOffset(const FVictimFx& V)
{
	// feelTimeline victimOffset (cm, UE axes); no reaction = KbCm 0 and StunTotal 0, i.e. the base on the ground
	const double P = ApplyEasing(FMath::Clamp(V.KbElapsed / V.KbFrames, 0.0, 1.0), V.Easing);
	const double D = V.KbCm * P;
	const double U = V.StunTotal > 0.0 ? FMath::Clamp(V.StunElapsed / V.StunTotal, 0.0, 1.0) : 1.0;
	const double Y = V.Y0 * (1.0 - U) + 4.0 * V.LaunchCm * U * (1.0 - U);
	return FVector(V.Base.X + V.Dir.X * D, V.Base.Y + V.Dir.Y * D, FMath::Max(0.0, Y));
}

// ------------------------------------------------------------------------------------------------ step

const TArray<FCFTraceEvent>& FCFCombatSim::Step(double RealTimeSec)
{
	TickEvents.Reset();
	const int64 T = NextTick++;
	CurrentRealTime = RealTimeSec;

	// global time scale g of the step into this tick (slow_mo cues: active on ticks From+1..Until)
	double G = 1.0;
	for (const FSlowMo& S : Slow)
	{
		if (T > S.From && T <= S.Until) G = FMath::Min(G, S.Scale);
	}
	LastTimeScale = G;
	Slow.RemoveAll([T](const FSlowMo& S) { return T > S.Until; });

	// 1. attacker clocks (11.2 "move clock" / "attacker hitstop"); hitstop_end on the first tick no longer stopped
	for (int32 Fi = 0; Fi < Fighters.Num(); ++Fi)
	{
		FFighter& F = Fighters[Fi];
		FExecution& X = F.Ex;
		bool bHeld = false;
		const bool bAdvance = T > 0 && X.bActive;
		if (T > 0 && (bAdvance || F.ALeft > Eps))
		{
			double Adv = G;
			if (F.ALeft > Eps)
			{
				bHeld = true;
				const double Use = FMath::Min(G, F.ALeft);
				F.ALeft -= Use;
				if (F.ALeft < Eps) F.ALeft = 0.0;
				Adv = Use * F.SlowRate + (G - Use);
			}
			if (bAdvance)
			{
				double Next = Snap(X.Clock + Adv);
				// charge: while held, the clock pauses at the hold frame for up to maxHoldFrames (game frames)
				if (X.Move->Charge.IsSet() && !X.bChargeDone)
				{
					const FCFCharge& Ch = X.Move->Charge.GetValue();
					const double Hold = Ch.HoldFrame;
					if (Next > Hold + Eps && X.Clock <= Hold + Eps)
					{
						if (F.bChargeHeld && X.ChargeHeldFrames < Ch.MaxHoldFrames)
						{
							const double Extra = Adv - FMath::Max(0.0, Hold - X.Clock);
							const double Room = Ch.MaxHoldFrames - X.ChargeHeldFrames;
							if (Extra <= Room + Eps)
							{
								X.ChargeHeldFrames += Extra;
								Next = Hold;
							}
							else
							{
								X.ChargeHeldFrames = Ch.MaxHoldFrames;
								Next = Snap(Hold + (Extra - Room));
								X.bChargeDone = true;
							}
						}
						else
						{
							X.bChargeDone = true;
						}
					}
				}
				X.Clock = Next;
			}
		}
		F.bHeldThisTick = bHeld;
		if (!bHeld && F.bStopRunning)
		{
			F.bStopRunning = false;
			FCFTraceEvent E = MakeEvent(FCFTraceEvent::EType::HitstopEnd, Fi, F.StopExec, F.StopMoveId, T);
			E.Side = TEXT("attacker");
			E.Subject = F.Id;
			E.ContactTick = F.StopContactTick;
			E.StartTick = F.StopStartTick;
			E.HeldTicks = (int32)(T - F.StopStartTick - 1);
			E.Mode = F.bStopSlow ? TEXT("slow") : TEXT("freeze");
			Emit(MoveTemp(E));
		}
	}

	// 2. victims: hitstop, then stun (game time, advances g per tick); victim_actionable on the first idle tick
	for (int32 Vi = 0; Vi < Fighters.Num(); ++Vi)
	{
		FFighter& V = Fighters[Vi];
		// presentation counters (feelTimeline: stunElapsed / kbElapsed advance by what g leaves after the victim hitstop,
		// and keep running after the victim is actionable until the knockback is done)
		if (!V.bVictimActive)
		{
			if (V.VFx.bActive && T > V.VFx.ContactTick)
			{
				V.VFx.StunElapsed = FMath::Min(V.VFx.StunTotal, V.VFx.StunElapsed + G);
				V.VFx.KbElapsed += G;
			}
			continue;
		}
		FString Label;
		if (T > V.VContactTick)
		{
			double Rem = G;
			if (V.HsLeft > Eps)
			{
				Label = PhaseHitstop;
				const double Use = FMath::Min(Rem, V.HsLeft);
				V.HsLeft -= Use;
				if (V.HsLeft < Eps) V.HsLeft = 0.0;
				Rem -= Use;
			}
			else
			{
				Label = V.StunLeft > Eps ? V.Phase : PhaseIdle;
			}
			if (Rem > Eps)
			{
				V.StunLeft = FMath::Max(0.0, V.StunLeft - Rem);
				if (V.StunLeft < Eps) V.StunLeft = 0.0;
				V.VFx.StunElapsed = FMath::Min(V.VFx.StunTotal, V.VFx.StunElapsed + Rem);
				V.VFx.KbElapsed += Rem;
			}
		}
		else
		{
			Label = V.LastLabel;
		}
		V.LastLabel = Label;
		if (Label != PhaseHitstop && V.bVStopRunning)
		{
			V.bVStopRunning = false;
			FCFTraceEvent E = MakeEvent(FCFTraceEvent::EType::HitstopEnd, V.VStopAttacker, V.VStopExec, FString(), T);
			E.Side = TEXT("victim");
			E.Subject = V.Id;
			E.ContactTick = V.VStopStartTick;
			E.StartTick = V.VStopStartTick;
			E.HeldTicks = (int32)(T - V.VStopStartTick - 1);
			E.Mode = V.VStopMode;
			E.VictimIndex = Vi;
			Emit(MoveTemp(E));
		}
		if (Label == PhaseIdle && T > V.VContactTick)
		{
			for (const FPendingActionable& P : V.PendingActionable)
			{
				FCFTraceEvent E = MakeEvent(FCFTraceEvent::EType::VictimActionable, P.Attacker, P.Exec, FString(), T);
				E.Victim = V.Id;
				E.ContactTick = P.ContactTick;
				E.Reaction = P.Reaction;
				E.VictimIndex = Vi;
				Emit(MoveTemp(E));
			}
			V.PendingActionable.Reset();
			if (!V.bVStopRunning) V.bVictimActive = false;
		}
	}

	// 3. move starts and link hand-overs (rules 1, 2, 3, 4, 9, 14)
	for (int32 Fi = 0; Fi < Fighters.Num(); ++Fi)
	{
		FFighter& F = Fighters[Fi];
		FExecution& X = F.Ex;
		if (X.bStartThisTick)
		{
			const FCFMove* Move = F.PendingStart;
			F.PendingStart = nullptr;
			BeginExecution(Fi, Move, T, nullptr, 0.0); // resets the execution (drops a finished one's virtual cues)
			continue;
		}
		if (!F.LinkRequest.IsEmpty() && T > F.LinkExpires) F.LinkRequest.Reset();
		if (!X.bActive || X.bFinished || F.LinkRequest.IsEmpty()) continue;
		const FCFLink* Link = X.Move->FindLink(F.LinkRequest);
		if (!Link)
		{
			Errors.Add(FString::Printf(TEXT("tick %lld: move '%s' has no link '%s'"), T, *X.Move->Id, *F.LinkRequest));
			F.LinkRequest.Reset();
			continue;
		}
		const int32 CInt = (int32)FMath::FloorToDouble(X.Clock + Eps);
		for (int32 C = X.LastFrameIndex + 1; C <= CInt; ++C)
		{
			if (!Link->CanTakeAt(C, X.HitState)) continue;
			const FCFMove* Target = Data->FindMove(Link->TargetMoveId);
			if (!Target)
			{
				Errors.Add(FString::Printf(TEXT("tick %lld: link '%s' targets unknown move '%s'"), T, *Link->Id, *Link->TargetMoveId));
				F.LinkRequest.Reset();
				break;
			}
			FExecution::FFrom From;
			From.bSet = true;
			From.Exec = X.Exec;
			From.MoveId = X.Move->Id;
			From.LinkId = Link->Id;
			From.Frame = C;
			const double Remainder = Snap(X.Clock - C);
			EndExecution(Fi, T, C - 1, TEXT("cancelled"));
			Slow.RemoveAll([Fi](const FSlowMo& S) { return S.Owner == Fi; }); // rule 4
			BeginExecution(Fi, Target, T, &From, Remainder);
			break;
		}
	}

	// 4. contacts reached by the move clock (11.2 "contact tick T")
	for (int32 Fi = 0; Fi < Fighters.Num(); ++Fi)
	{
		FFighter& F = Fighters[Fi];
		FExecution& X = F.Ex;
		if (!X.bActive || X.bFinished) continue;
		const FCFMove& Move = *X.Move;
		const int32 Reached = (int32)FMath::FloorToDouble(X.Clock + Eps);
		if (F.ForcedVictim != INDEX_NONE)
		{
			while (X.ForcedNext < Move.Contacts.Num() && X.Clock >= Move.Contacts[X.ForcedNext].Frame - Eps)
			{
				const FCFContactSpec& C = Move.Contacts[X.ForcedNext++];
				bool bBreak = false;
				const bool bBlocked = ResolveGuard(Fi, F.ForcedVictim, C.HitboxId, F.bForcedBlocked, bBreak);
				ProcessContact(Fi, F.ForcedVictim, C.Frame, C.HitboxId, bBlocked, bBreak, T);
			}
		}
		else if (ContactQuery)
		{
			TArray<FCFContactHit> Hits;
			for (int32 Frame = X.LastFrameIndex + 1; Frame <= FMath::Min(Reached, Move.LastFrame()); ++Frame)
			{
				Hits.Reset();
				ContactQuery(*this, Fi, Frame, Hits);
				for (const FCFContactHit& H : Hits)
				{
					bool bBreak = false;
					const bool bBlocked = ResolveGuard(Fi, H.VictimIndex, H.HitboxId, H.bBlocked, bBreak);
					ProcessContact(Fi, H.VictimIndex, Frame, H.HitboxId, bBlocked, bBreak, T, H.HurtMultiplier, H.HurtboxId);
				}
			}
		}
		X.LastFrameIndex = FMath::Max(X.LastFrameIndex, Reached);
	}

	// 5. cue firings (on the move clock), 6. end of the move
	for (int32 Fi = 0; Fi < Fighters.Num(); ++Fi)
	{
		FFighter& F = Fighters[Fi];
		FExecution& X = F.Ex;
		if (!X.bActive) continue;
		FireCues(Fi, T);
		if (!X.bFinished)
		{
			const bool bEnded = X.Clock >= X.Move->LastFrame() - Eps && F.ALeft <= Eps;
			if (bEnded && X.MoveEndTick < 0) X.MoveEndTick = T;
			if (bEnded)
			{
				const FCFLink* Link = F.LinkRequest.IsEmpty() ? nullptr : X.Move->FindLink(F.LinkRequest);
				const bool bDeferred = Link && !Link->WindowFor(X.HitState).bBlocked && Link->WindowFor(X.HitState).bAtMoveEnd;
				if (!bDeferred)
				{
					if (!F.LinkRequest.IsEmpty() && F.LinkExpires == MAX_int32)
					{
						const FCFLinkRange& R = Link ? Link->WindowFor(X.HitState) : FCFLinkRange();
						Errors.Add(FString::Printf(TEXT("move '%s' (exec %d) ended without taking link '%s' (hit state %s: %s)"), *X.Move->Id, X.Exec,
							*F.LinkRequest, CombatForge::HitStateName(X.HitState),
							R.bBlocked ? *FString::Printf(TEXT("blocked by %s"), *R.BlockedReason) : *FString::Printf(TEXT("window %d-%d"), R.StartFrame, R.EndFrame)));
					}
					F.LinkRequest.Reset();
					X.bFinished = true;
					FCFTraceEvent E = MakeEvent(FCFTraceEvent::EType::MoveEnd, Fi, X.Exec, X.Move->Id, T);
					E.Frame = X.Move->LastFrame();
					E.Reason = TEXT("finished");
					Emit(MoveTemp(E));
					X.bMoveEndEmitted = true;
				}
			}
		}
		// a finished execution runs on virtually until its pending cues have fired (11.2), then it is over
		if (X.bFinished && X.Pending.Num() == 0) X.bActive = false;
	}

	if (bVerboseFrames)
	{
		for (int32 Fi = 0; Fi < Fighters.Num(); ++Fi)
		{
			const FExecution& X = Fighters[Fi].Ex;
			if (!X.bActive || X.bFinished) continue;
			FCFTraceEvent E = MakeEvent(FCFTraceEvent::EType::Frame, Fi, X.Exec, X.Move->Id, T);
			E.FrameValue = FMath::Min(X.Clock, (double)X.Move->LastFrame());
			E.TimeScale = G;
			Emit(MoveTemp(E));
		}
	}

	UpdateEffects(T);

	TickEvents.StableSort([](const FCFTraceEvent& A, const FCFTraceEvent& B) { return (uint8)A.Type < (uint8)B.Type; });
	return TickEvents;
}

// ------------------------------------------------------------------------------------------------ queries

FCFFighterView FCFCombatSim::View(int32 Fighter) const
{
	FCFFighterView V;
	if (!Fighters.IsValidIndex(Fighter)) return V;
	const FFighter& F = Fighters[Fighter];
	V.bExecuting = F.Ex.bActive && !F.Ex.bFinished;
	V.Move = F.Ex.Move;
	V.Exec = F.Ex.Exec;
	V.Frame = F.Ex.Move ? FMath::Min(F.Ex.Clock, (double)F.Ex.Move->LastFrame()) : 0.0;
	V.bAttackerHitstop = F.bHeldThisTick;
	V.HitState = F.Ex.HitState;
	V.VictimPhase = F.bVictimActive ? F.LastLabel : PhaseIdle;
	V.bMoveEnded = F.Ex.bFinished;
	if (F.Ex.From.bSet)
	{
		if (const FCFMove* Source = Data->FindMove(F.Ex.From.MoveId)) V.FromLink = Source->FindLink(F.Ex.From.LinkId);
		V.FromFrame = F.Ex.From.Frame;
	}
	return V;
}

bool FCFCombatSim::IsExecuting(int32 Fighter) const
{
	return Fighters.IsValidIndex(Fighter) && Fighters[Fighter].Ex.bActive && !Fighters[Fighter].Ex.bFinished;
}

bool FCFCombatSim::IsBusy(int32 Fighter) const
{
	if (!Fighters.IsValidIndex(Fighter)) return false;
	const FFighter& F = Fighters[Fighter];
	return F.Ex.bActive || F.Ex.bStartThisTick || F.ALeft > Eps || F.bStopRunning || F.bVictimActive;
}

FCFPresentationView FCFCombatSim::Presentation(int32 Fighter) const
{
	FCFPresentationView P;
	if (!Fighters.IsValidIndex(Fighter)) return P;
	const FFighter& F = Fighters[Fighter];
	const int64 T = GetCurrentTick();
	const FVictimFx& V = F.VFx;
	if (V.bActive)
	{
		P.bHasContact = true;
		P.VictimOffsetCm = VictimOffset(V);
		P.Reaction = V.Reaction;
		P.bBlocked = V.bBlocked;
		P.bGuardBreak = V.bGuardBreak;
		P.ContactTick = V.ContactTick;
		const FString Label = F.bVictimActive ? F.LastLabel : PhaseIdle;
		P.VictimPhase = Label;
		if (Label == PhaseHitstop)
		{
			const double Progress = V.HsTotal > 0.0 ? FMath::Clamp(1.0 - F.HsLeft / V.HsTotal, 0.0, 1.0) : 1.0;
			P.PhaseProgress = Progress;
			P.VictimShakeCm = ShakeVecUE(V.ShakeAmpCm * (1.0 - Progress), T, 0.6);
		}
		else if (Label != PhaseIdle)
		{
			P.PhaseProgress = V.StunTotal > 0.0 ? FMath::Clamp(V.StunElapsed / V.StunTotal, 0.0, 1.0) : 1.0;
		}
	}
	P.HitFlash = F.HitFlash;
	P.HitFlashColor = F.HitFlashColor;
	// feelTimeline attShake: while held (or on the contact tick) the stop's remaining share of the peak
	const bool bContactNow = F.LastContactTick == T;
	if ((F.bHeldThisTick || bContactNow) && F.ATotal > 0.0)
	{
		P.AttackerShakeCm = ShakeVecUE(F.AShakeCm * (F.ALeft / F.ATotal), T, 3.1);
	}
	if (F.bHeldThisTick && F.ATotal > 0.0) P.HitstopProgress = FMath::Clamp(1.0 - F.ALeft / F.ATotal, 0.0, 1.0);
	return P;
}

bool FCFCombatSim::IsPresentationBusy() const
{
	if (Effects.Num() > 0 || Trauma.Num() > 0) return true;
	for (const FFighter& F : Fighters)
	{
		if (F.bVictimActive || F.ALeft > Eps) return true;
		if (F.VFx.bActive && F.VFx.bReaction && F.VFx.KbElapsed < F.VFx.KbFrames - Eps) return true;
	}
	return false;
}

double FCFCombatSim::ChargeLevel(int32 Fighter) const
{
	if (!Fighters.IsValidIndex(Fighter)) return 0.0;
	const FExecution& X = Fighters[Fighter].Ex;
	if (!X.Move || !X.Move->Charge.IsSet() || X.Move->Charge->MaxHoldFrames <= 0) return 0.0;
	return FMath::Clamp(X.ChargeHeldFrames / X.Move->Charge->MaxHoldFrames, 0.0, 1.0);
}
