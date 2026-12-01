// Targeting on top of the authored root motion: a port of src/lib/targeting.ts (createIntegrator / sampleTargetedPath) in
// UE axes. The one implementation both the fighter component and the headless scenario runner use (docs/phase5-contract.md
// 4.2 G3 / G10): tracking turn toward a target fixed at the move start, and the warp that scales the forward root motion.
#pragma once

#include "CoreMinimal.h"
#include "CombatForgeData.h"

namespace CombatForge
{
	/** feel/rootMotion applyEasing: linear, ease_in, ease_out, ease_in_out (clamped to 0..1). */
	COMBATFORGE_API double ApplyEasing(double T, const FString& Easing);
	/** Eased progress 0..1 of a segment at a (fractional) move frame (feel/rootMotion segmentProgress). */
	COMBATFORGE_API double SegmentProgress(const FCFRootMotionSegment& Segment, double Frame);
	/** Degrees wrapped into (-180, 180] (lib/targeting wrapDeg). */
	COMBATFORGE_API double WrapDeg(double Deg);
	/** Heading (deg, + = right of +X) from `From` to `To` in UE axes; 0 when they coincide (lib/targeting bearingDeg). */
	COMBATFORGE_API double BearingDeg(const FVector2D& From, const FVector2D& To);
	/** Scenario G1: yaw of a victim placed distance ahead / lateral right of the attacker's tick-0 root, facing it (180 straight ahead). */
	COMBATFORGE_API double VictimPlacementYaw(double DistanceCm, double LateralCm);
	/** lib/targeting MAX_WARP_SCALE and TARGETING_SUBSTEPS. */
	constexpr double MaxWarpScale = 3.0;
	constexpr int32 TargetingSubsteps = 16;
}

/**
 * Root motion of one execution with targeting (lib/targeting createIntegrator): X / Y in cm from the move's frame-0 root, in
 * the facing at the move start (X forward, Y right), yaw in degrees (+ = right). The target is a point in that same space,
 * fixed for the execution (G10). Frames only move forward: AdvanceTo a smaller frame keeps the current sample.
 *
 * Without targeting, or without a target, Sample() is the move's RootMotionByFrame (evaluateRootMotion), linear between
 * integer frames.
 */
class COMBATFORGE_API FCFTargetedRootMotion
{
public:
	FCFTargetedRootMotion() = default;
	FCFTargetedRootMotion(const FCFMove& InMove, const FVector2D* TargetCm);

	void AdvanceTo(double Frame);
	/** (X cm, Y cm, yaw deg) at the frame reached. */
	FVector Sample() const;
	double GetFrame() const { return T; }
	/** Yaw added by tracking (deg), included in Sample().Z. */
	double GetTrackingYawDeg() const { return Tau; }
	/** Warp scale once decided, < 0 when no warp happened (yet). */
	double GetWarpScale() const { return K; }
	bool IsTargeted() const { return bTargeted; }

	/** lib/targeting sampleTargetedPath: (X cm, Y cm, yaw deg) at every integer frame 0..totalFrames-1. */
	static TArray<FVector> SamplePath(const FCFMove& Move, const FVector2D* TargetCm);

private:
	double RmYaw(double Frame) const;
	FVector2D Local(double U, double V) const;
	void DecideWarp();
	void Step(double U, double V);

	const FCFMove* Move = nullptr;
	bool bTargeted = false;
	FVector2D Target = FVector2D::ZeroVector;
	double Omega = 0.0;
	double TrackUntil = 0.0;
	bool bHasWarp = false;
	double Ws = 0.0;
	double We = 0.0;
	double WarpMaxCm = 0.0;
	double WarpStopCm = 0.0;
	double T = 0.0;
	double X = 0.0;
	double Y = 0.0;
	double Tau = 0.0;
	double K = -1.0;
	bool bWarpDecided = true;
};
