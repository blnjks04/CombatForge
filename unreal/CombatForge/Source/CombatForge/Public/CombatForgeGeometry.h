// Analytic overlap tests between CombatForge volumes (sphere / capsule / box) in UE space. Used by the scenario runner's
// `geometry` contacts and available to games that want exactly the exported volumes instead of physics bodies.
#pragma once

#include "CoreMinimal.h"
#include "CombatForgeData.h"

/** A volume placed in world space. Spheres are capsules with a zero-length segment. */
struct COMBATFORGE_API FCFPlacedVolume
{
	ECFShape Shape = ECFShape::Capsule;
	FVector Center = FVector::ZeroVector;
	FQuat Rotation = FQuat::Identity;
	double Radius = 0.0;
	/** Half length of the capsule's inner segment (UE half height minus radius). */
	double HalfSegment = 0.0;
	FVector Extent = FVector::ZeroVector;
};

namespace CombatForge
{
	/** Places `V` (offset / rotation in the owner's root space) with the owner's root transform. Sockets are ignored. */
	COMBATFORGE_API FCFPlacedVolume PlaceVolume(const FCFVolume& V, const FTransform& Root, float HeightScale = 1.f, float RadiusScale = 1.f);
	COMBATFORGE_API bool Overlaps(const FCFPlacedVolume& A, const FCFPlacedVolume& B);
	/**
	 * Surface separation in cm (<= 0 = touching or overlapping): exact for sphere / capsule pairs; with a box, the capsule
	 * segment's distance to the box minus the radius (no depth inside the box); 0 for two overlapping boxes.
	 */
	COMBATFORGE_API double Separation(const FCFPlacedVolume& A, const FCFPlacedVolume& B);
	/**
	 * lib/hurtbox testHitboxAgainstHurtboxes: the overlapped hurtbox with the highest damageMultiplier wins (weak point, G8), a
	 * tie goes to the smaller separation, then to the earlier one. `Placed[i]` is `Hurtboxes[i]` placed. INDEX_NONE = no overlap.
	 */
	COMBATFORGE_API int32 BestHurtbox(const FCFPlacedVolume& Hit, const TArray<FCFVolume>& Hurtboxes, const TArray<FCFPlacedVolume>& Placed);
	/** The studio's default body hurtbox (capsule radius 35 cm, height 180 cm, feet at the root). */
	COMBATFORGE_API FCFVolume DefaultBodyHurtbox();
}
