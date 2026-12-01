#include "CombatForgeTargeting.h"

namespace CombatForge
{
	double ApplyEasing(double T, const FString& Easing)
	{
		const double X = FMath::Clamp(FMath::IsFinite(T) ? T : 0.0, 0.0, 1.0);
		if (Easing == TEXT("ease_in")) return X * X;
		if (Easing == TEXT("ease_out")) return 1.0 - (1.0 - X) * (1.0 - X);
		if (Easing == TEXT("ease_in_out")) return X < 0.5 ? 2.0 * X * X : 1.0 - 2.0 * (1.0 - X) * (1.0 - X);
		return X;
	}

	double SegmentProgress(const FCFRootMotionSegment& G, double Frame)
	{
		const double A = G.StartFrame;
		const double B = G.EndFrame;
		const double S = FMath::Min(A, B);
		const double Span = FMath::Max(1.0, FMath::Max(A, B) - S);
		return ApplyEasing((FMath::IsFinite(Frame) ? Frame - S : -S) / Span, G.Easing);
	}

	double WrapDeg(double A)
	{
		// ((((a + 180) % 360) + 360) % 360) - 180, with -180 -> 180 (JS % keeps the dividend's sign, like fmod)
		const double R = FMath::Fmod(FMath::Fmod(A + 180.0, 360.0) + 360.0, 360.0) - 180.0;
		return R == -180.0 ? 180.0 : R;
	}

	double BearingDeg(const FVector2D& From, const FVector2D& To)
	{
		// studio: atan2(-dx, dz) in three.js axes = atan2(dY, dX) in UE axes (X = three z, Y = -three x)
		const double Dx = To.X - From.X;
		const double Dy = To.Y - From.Y;
		if (FMath::Abs(Dx) < 1e-10 && FMath::Abs(Dy) < 1e-10) return 0.0;
		return FMath::RadiansToDegrees(FMath::Atan2(Dy, Dx)) + 0.0;
	}

	double VictimPlacementYaw(double DistanceCm, double LateralCm)
	{
		if (LateralCm == 0.0 && DistanceCm > 0.0) return 180.0;
		return BearingDeg(FVector2D(DistanceCm, LateralCm), FVector2D::ZeroVector);
	}
}

FCFTargetedRootMotion::FCFTargetedRootMotion(const FCFMove& InMove, const FVector2D* TargetCm)
	: Move(&InMove)
{
	bTargeted = InMove.Targeting.IsSet() && TargetCm != nullptr;
	if (!bTargeted) return;
	Target = *TargetCm;
	const FCFTargeting& Tg = InMove.Targeting.GetValue();
	Omega = FMath::Max(0.0, (double)Tg.TurnRateDegPerSec) / 60.0;
	TrackUntil = FMath::Max(0.0, (double)Tg.TrackUntilFrame);
	bHasWarp = Tg.Warp.IsSet();
	if (bHasWarp)
	{
		const FCFWarp& W = Tg.Warp.GetValue();
		Ws = FMath::Min(W.StartFrame, W.EndFrame);
		We = Ws + FMath::Max(1.0, FMath::Max((double)W.StartFrame, (double)W.EndFrame) - Ws);
		WarpMaxCm = W.MaxCm;
		WarpStopCm = FMath::Max(0.0, (double)W.StopDistanceCm);
	}
	bWarpDecided = !bHasWarp;
}

double FCFTargetedRootMotion::RmYaw(double Frame) const
{
	double H = 0.0;
	for (const FCFRootMotionSegment& S : Move->RootMotion)
	{
		if (S.YawDeg != 0.0) H += S.YawDeg * CombatForge::SegmentProgress(S, Frame);
	}
	return H;
}

FVector2D FCFTargetedRootMotion::Local(double U, double V) const
{
	double F = 0.0;
	double L = 0.0;
	for (const FCFRootMotionSegment& S : Move->RootMotion)
	{
		if (S.ForwardCm == 0.0 && S.RightCm == 0.0) continue;
		const double Dp = CombatForge::SegmentProgress(S, V) - CombatForge::SegmentProgress(S, U);
		F += S.ForwardCm * Dp;
		L += S.RightCm * Dp;
	}
	return FVector2D(F, L);
}

void FCFTargetedRootMotion::DecideWarp()
{
	bWarpDecided = true;
	if (!bHasWarp) return;
	// computeWarpScale: no warp unless the authored forward motion is > 0 and the target is within maxMeters
	const double Authored = Local(Ws, We).X;
	const double D = FMath::Sqrt(FMath::Square(Target.X - X) + FMath::Square(Target.Y - Y));
	if (!(Authored > 1e-4) || !(D <= WarpMaxCm)) return;
	K = FMath::Clamp((D - WarpStopCm) / Authored, 0.0, CombatForge::MaxWarpScale);
}

void FCFTargetedRootMotion::Step(double U, double V)
{
	if (!bWarpDecided && U >= Ws - 1e-12) DecideWarp();
	double Turn = 0.0;
	if (U < TrackUntil && Omega > 0.0)
	{
		const double Span = FMath::Min(V, TrackUntil) - U;
		const double Err = CombatForge::WrapDeg(CombatForge::BearingDeg(FVector2D(X, Y), Target) - (RmYaw(U) + Tau));
		Turn = FMath::Clamp(Err, -Omega * Span, Omega * Span);
	}
	const double Mid = (U + V) / 2.0;
	const double Heading = FMath::DegreesToRadians(RmYaw(Mid) + Tau + Turn / 2.0);
	Tau += Turn;
	FVector2D D = Local(U, V);
	if (K >= 0.0 && Mid >= Ws && Mid <= We) D.X *= K;
	if (D.X != 0.0 || D.Y != 0.0)
	{
		const double Sn = FMath::Sin(Heading);
		const double Cs = FMath::Cos(Heading);
		// forward (cos, sin), right (-sin, cos) in UE axes
		X += D.X * Cs - D.Y * Sn;
		Y += D.X * Sn + D.Y * Cs;
	}
}

void FCFTargetedRootMotion::AdvanceTo(double Frame)
{
	const double End = FMath::Max(0.0, FMath::IsFinite(Frame) ? Frame : 0.0);
	if (!bTargeted)
	{
		T = FMath::Max(T, End);
		return;
	}
	const double H = 1.0 / CombatForge::TargetingSubsteps;
	while (T < End - 1e-12)
	{
		const double Next = FMath::Min(End, (FMath::FloorToDouble(T * CombatForge::TargetingSubsteps + 1e-9) + 1.0) * H);
		Step(T, Next);
		T = Next;
	}
	if (!bWarpDecided && T >= Ws - 1e-12) DecideWarp();
}

FVector FCFTargetedRootMotion::Sample() const
{
	if (!Move) return FVector::ZeroVector;
	if (!bTargeted) return Move->RootMotionAt(T);
	return FVector(X + 0.0, Y + 0.0, RmYaw(T) + Tau + 0.0);
}

TArray<FVector> FCFTargetedRootMotion::SamplePath(const FCFMove& Move, const FVector2D* TargetCm)
{
	TArray<FVector> Out;
	const int32 N = FMath::Max(1, Move.TotalFrames);
	Out.Reserve(N);
	FCFTargetedRootMotion It(Move, TargetCm);
	for (int32 F = 0; F < N; ++F)
	{
		It.AdvanceTo(F);
		Out.Add(It.Sample());
	}
	return Out;
}
