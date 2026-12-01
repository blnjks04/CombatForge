#include "CombatForgeEditorLibrary.h"

#include "Animation/AnimMontage.h"
#include "Animation/AnimSequence.h"

int32 UCombatForgeEditorLibrary::SetMontageRootMotion(UAnimMontage* Montage, bool bEnable)
{
	if (!Montage) return 0;
	int32 Changed = 0;
	for (const FSlotAnimationTrack& Slot : Montage->SlotAnimTracks)
	{
		for (const FAnimSegment& Segment : Slot.AnimTrack.AnimSegments)
		{
			UAnimSequence* Seq = Cast<UAnimSequence>(Segment.GetAnimReference());
			if (!Seq || (Seq->bEnableRootMotion == bEnable && (!bEnable || Seq->RootMotionRootLock == ERootMotionRootLock::AnimFirstFrame))) continue;
			Seq->Modify();
			Seq->bEnableRootMotion = bEnable;
			if (bEnable) Seq->RootMotionRootLock = ERootMotionRootLock::AnimFirstFrame;
			Seq->PostEditChange();
			++Changed;
		}
	}
	return Changed;
}
