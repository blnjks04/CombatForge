#include "CombatForgeGeometry.h"

namespace
{
	void Segment(const FCFPlacedVolume& V, FVector& OutA, FVector& OutB)
	{
		const FVector Axis = V.Rotation.GetUpVector() * V.HalfSegment;
		OutA = V.Center - Axis;
		OutB = V.Center + Axis;
	}

	double PointBoxDistance(const FVector& P, const FCFPlacedVolume& Box)
	{
		const FVector L = Box.Rotation.UnrotateVector(P - Box.Center);
		const FVector C(FMath::Clamp(L.X, -Box.Extent.X, Box.Extent.X), FMath::Clamp(L.Y, -Box.Extent.Y, Box.Extent.Y), FMath::Clamp(L.Z, -Box.Extent.Z, Box.Extent.Z));
		return FVector::Dist(L, C);
	}

	/** Distance from a segment to an OBB (convex in the segment parameter: ternary search). */
	double SegmentBoxDistance(const FVector& A, const FVector& B, const FCFPlacedVolume& Box)
	{
		double Lo = 0.0;
		double Hi = 1.0;
		for (int32 I = 0; I < 60; ++I)
		{
			const double M1 = Lo + (Hi - Lo) / 3.0;
			const double M2 = Hi - (Hi - Lo) / 3.0;
			if (PointBoxDistance(FMath::Lerp(A, B, M1), Box) <= PointBoxDistance(FMath::Lerp(A, B, M2), Box)) Hi = M2;
			else Lo = M1;
		}
		return PointBoxDistance(FMath::Lerp(A, B, (Lo + Hi) * 0.5), Box);
	}

	bool BoxBox(const FCFPlacedVolume& A, const FCFPlacedVolume& B)
	{
		const FVector AX[3] = {A.Rotation.GetAxisX(), A.Rotation.GetAxisY(), A.Rotation.GetAxisZ()};
		const FVector BX[3] = {B.Rotation.GetAxisX(), B.Rotation.GetAxisY(), B.Rotation.GetAxisZ()};
		const FVector D = B.Center - A.Center;
		auto Separated = [&](const FVector& Axis) -> bool
		{
			if (Axis.SizeSquared() < 1e-10) return false;
			const FVector N = Axis.GetUnsafeNormal();
			const double Ra = A.Extent.X * FMath::Abs(FVector::DotProduct(AX[0], N)) + A.Extent.Y * FMath::Abs(FVector::DotProduct(AX[1], N)) + A.Extent.Z * FMath::Abs(FVector::DotProduct(AX[2], N));
			const double Rb = B.Extent.X * FMath::Abs(FVector::DotProduct(BX[0], N)) + B.Extent.Y * FMath::Abs(FVector::DotProduct(BX[1], N)) + B.Extent.Z * FMath::Abs(FVector::DotProduct(BX[2], N));
			return FMath::Abs(FVector::DotProduct(D, N)) > Ra + Rb;
		};
		for (int32 I = 0; I < 3; ++I)
		{
			if (Separated(AX[I]) || Separated(BX[I])) return false;
		}
		for (int32 I = 0; I < 3; ++I)
		{
			for (int32 J = 0; J < 3; ++J)
			{
				if (Separated(FVector::CrossProduct(AX[I], BX[J]))) return false;
			}
		}
		return true;
	}
}

namespace CombatForge
{
	FCFPlacedVolume PlaceVolume(const FCFVolume& V, const FTransform& Root, float HeightScale, float RadiusScale)
	{
		FCFPlacedVolume P;
		P.Shape = V.Shape;
		// hurtbox windows scale anchored at the feet (lib/hurtbox scaleHurtbox): z by height, x / y by radius
		const FVector Local(V.Offset.X * RadiusScale, V.Offset.Y * RadiusScale, V.Offset.Z * HeightScale);
		P.Center = Root.TransformPosition(Local);
		P.Rotation = Root.GetRotation() * V.Rotation.Quaternion();
		switch (V.Shape)
		{
		case ECFShape::Sphere:
			P.Radius = V.RadiusCm * RadiusScale;
			P.HalfSegment = 0.0;
			break;
		case ECFShape::Capsule:
		{
			const double R = FMath::Max(0.0, (double)V.RadiusCm);
			const double H = FMath::Max(2.0 * R, (double)V.HalfHeightCm * 2.0) * HeightScale;
			P.Radius = FMath::Min(R * RadiusScale, H / 2.0);
			P.HalfSegment = FMath::Max(0.0, H / 2.0 - P.Radius);
			break;
		}
		case ECFShape::Box:
			P.Extent = FVector(V.BoxExtentCm.X * RadiusScale, V.BoxExtentCm.Y * RadiusScale, V.BoxExtentCm.Z * HeightScale);
			break;
		}
		return P;
	}

	bool Overlaps(const FCFPlacedVolume& A, const FCFPlacedVolume& B)
	{
		const bool ABox = A.Shape == ECFShape::Box;
		const bool BBox = B.Shape == ECFShape::Box;
		if (ABox && BBox) return BoxBox(A, B);
		if (ABox || BBox)
		{
			const FCFPlacedVolume& Box = ABox ? A : B;
			const FCFPlacedVolume& Cap = ABox ? B : A;
			FVector S0, S1;
			Segment(Cap, S0, S1);
			return SegmentBoxDistance(S0, S1, Box) <= Cap.Radius;
		}
		FVector A0, A1, B0, B1, PA, PB;
		Segment(A, A0, A1);
		Segment(B, B0, B1);
		FMath::SegmentDistToSegmentSafe(A0, A1, B0, B1, PA, PB);
		return FVector::Dist(PA, PB) <= A.Radius + B.Radius;
	}

	double Separation(const FCFPlacedVolume& A, const FCFPlacedVolume& B)
	{
		const bool ABox = A.Shape == ECFShape::Box;
		const bool BBox = B.Shape == ECFShape::Box;
		if (ABox && BBox) return BoxBox(A, B) ? 0.0 : 1.0;
		if (ABox || BBox)
		{
			const FCFPlacedVolume& Box = ABox ? A : B;
			const FCFPlacedVolume& Cap = ABox ? B : A;
			FVector S0, S1;
			Segment(Cap, S0, S1);
			return SegmentBoxDistance(S0, S1, Box) - Cap.Radius;
		}
		FVector A0, A1, B0, B1, PA, PB;
		Segment(A, A0, A1);
		Segment(B, B0, B1);
		FMath::SegmentDistToSegmentSafe(A0, A1, B0, B1, PA, PB);
		return FVector::Dist(PA, PB) - (A.Radius + B.Radius);
	}

	int32 BestHurtbox(const FCFPlacedVolume& Hit, const TArray<FCFVolume>& Hurtboxes, const TArray<FCFPlacedVolume>& Placed)
	{
		int32 Best = INDEX_NONE;
		double BestSep = 0.0;
		for (int32 I = 0; I < Hurtboxes.Num() && I < Placed.Num(); ++I)
		{
			if (!Overlaps(Hit, Placed[I])) continue;
			const double Sep = Separation(Hit, Placed[I]);
			if (Best == INDEX_NONE || Hurtboxes[I].DamageMultiplier > Hurtboxes[Best].DamageMultiplier ||
				(Hurtboxes[I].DamageMultiplier == Hurtboxes[Best].DamageMultiplier && Sep < BestSep))
			{
				Best = I;
				BestSep = Sep;
			}
		}
		return Best;
	}

	FCFVolume DefaultBodyHurtbox()
	{
		FCFVolume V;
		V.Id = TEXT("__default_body");
		V.Name = TEXT("Body");
		V.Shape = ECFShape::Capsule;
		V.Offset = FVector(0.0, 0.0, 90.0);
		V.RadiusCm = 35.f;
		V.HalfHeightCm = 90.f;
		V.DamageMultiplier = 1.f;
		return V;
	}
}
