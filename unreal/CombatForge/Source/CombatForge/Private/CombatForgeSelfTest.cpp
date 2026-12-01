// Self-tests of the combat clock: the worked examples of ARCHITECTURE 11.9 and the Phase 5 hand-over rules
// (docs/phase5-contract.md 4.1), with exact ticks. Run headless with
//   UnrealEditor-Cmd <Host>.uproject -run=CombatForgeScenario -SelfTest
// or as the automation test "CombatForge.Clock".
#include "CombatForgeTrace.h"

#include "Misc/AutomationTest.h"

namespace
{
	/** Example 1 / 2 data (ARCHITECTURE 11.9), hand-written in the compiled format the exporter emits. */
	FString ExampleJson(const TCHAR* SourceHitstop, int32 TargetFirstHit)
	{
		const FString Range = TEXT("{\"startFrame\":14,\"endFrame\":24,\"atMoveEnd\":false}");
		const FString Src = FString::Printf(TEXT(
			"{\"id\":\"src\",\"name\":\"Source\",\"totalFrames\":30,"
			"\"windows\":[{\"id\":\"w_act\",\"type\":\"active\",\"startFrame\":8,\"endFrame\":10,\"condition\":\"always\"},"
			"{\"id\":\"w_ac\",\"type\":\"attack_cancel\",\"startFrame\":14,\"endFrame\":24,\"condition\":\"always\"}],"
			"\"hitboxes\":[{\"id\":\"h1\",\"name\":\"Blade\",\"shape\":\"Capsule\",\"startFrame\":8,\"endFrame\":10}],"
			"\"contacts\":[{\"frame\":8,\"hitboxId\":\"h1\"}],\"whiffFrame\":11,"
			"\"hitstop\":%s,"
			"\"reaction\":{\"type\":\"flinch\",\"hitstunFrames\":20,\"blockstunFrames\":10,\"knockbackCm\":35,\"knockbackFrames\":12,\"knockbackEasing\":\"ease_out\"},"
			"\"cues\":[{\"id\":\"c_swing\",\"type\":\"sfx_swing\",\"trigger\":\"frame\",\"frame\":6,\"delayFrames\":0,\"canFire\":true},"
			"{\"id\":\"c_impact\",\"type\":\"sfx_impact\",\"trigger\":\"on_hit\",\"frame\":8,\"delayFrames\":0,\"canFire\":true},"
			"{\"id\":\"c_whiff\",\"type\":\"sfx_swing\",\"trigger\":\"on_whiff\",\"frame\":11,\"delayFrames\":2,\"canFire\":true}],"
			"\"links\":[{\"id\":\"l1\",\"targetMoveId\":\"tgt\",\"input\":\"light\",\"condition\":\"always\",\"windows\":{\"none\":%s,\"hit\":%s,\"blocked\":%s}}]}"),
			SourceHitstop, *Range, *Range, *Range);
		const FString Tgt = FString::Printf(TEXT(
			"{\"id\":\"tgt\",\"name\":\"Target\",\"totalFrames\":40,\"windows\":[],"
			"\"hitboxes\":[{\"id\":\"h2\",\"name\":\"Blade\",\"shape\":\"Capsule\",\"startFrame\":%d,\"endFrame\":%d}],"
			"\"contacts\":[{\"frame\":%d,\"hitboxId\":\"h2\"}],\"whiffFrame\":%d,"
			"\"hitstop\":{\"attackerTicks\":0,\"victimTicks\":0,\"mode\":\"freeze\",\"slowScale\":0.1},\"reaction\":null,\"cues\":[],\"links\":[]}"),
			TargetFirstHit, TargetFirstHit + 2, TargetFirstHit, TargetFirstHit + 3);
		return FString::Printf(TEXT("{\"format\":\"combatforge.ue.v1\",\"exportId\":\"cf1-selftest\",\"tickRate\":60,\"moves\":[%s,%s]}"), *Src, *Tgt);
	}

	const TCHAR* FreezeHitstop = TEXT("{\"authored\":true,\"attackerTicks\":6,\"victimTicks\":8,\"mode\":\"freeze\",\"slowScale\":0.1}");

	struct FCheck
	{
		TArray<FString>& Failures;
		const FString Name;
		void Eq(int64 Got, int64 Want, const TCHAR* What) const
		{
			if (Got != Want) Failures.Add(FString::Printf(TEXT("%s: %s = %lld, expected %lld"), *Name, What, Got, Want));
		}
		void True(bool b, const TCHAR* What) const
		{
			if (!b) Failures.Add(FString::Printf(TEXT("%s: %s"), *Name, What));
		}
	};

	const FCFTraceEvent* Find(const TArray<FCFTraceEvent>& Events, FCFTraceEvent::EType Type, TFunctionRef<bool(const FCFTraceEvent&)> Pred)
	{
		return Events.FindByPredicate([&](const FCFTraceEvent& E) { return E.Type == Type && Pred(E); });
	}

	int32 Count(const TArray<FCFTraceEvent>& Events, FCFTraceEvent::EType Type)
	{
		return Events.FilterByPredicate([&](const FCFTraceEvent& E) { return E.Type == Type; }).Num();
	}

	/** frameAdvantage.attackerTickAt (closed form), for the slow-stop numerics test. */
	int32 AttackerTickAt(int32 Na, double S, int32 K)
	{
		if (K <= 0) return 0;
		if (Na == 0 || S <= 0.0) return Na + K;
		const double Gained = Na * S;
		if (K <= Gained + 1e-9) return (int32)FMath::CeilToDouble(K / S - 1e-9);
		return Na + (int32)FMath::CeilToDouble(K - Gained - 1e-9);
	}

	FCFScenarioResult RunScenario(const FString& Json, const TCHAR* Mode, bool bLink, TArray<FString>& Failures, const TCHAR* Name)
	{
		FString Err;
		TSharedPtr<FCFCompiledData> Data = FCFDataLoader::ParseJson(Json, Err);
		if (!Data.IsValid())
		{
			Failures.Add(FString::Printf(TEXT("%s: data does not parse: %s"), Name, *Err));
			return FCFScenarioResult();
		}
		FCFScenario Sc;
		Sc.Name = Name;
		Sc.VictimMode = Mode;
		Sc.Steps.Add({TEXT("src"), FString()});
		if (bLink) Sc.Steps.Add({TEXT("tgt"), TEXT("l1")});
		FCFScenarioResult R = FCFScenarioRunner::Run(Data, Sc, FCFScenarioOptions());
		if (!R.bOk) Failures.Add(FString::Printf(TEXT("%s: run failed: %s"), Name, *R.Error));
		return R;
	}
}

namespace CombatForge
{
	TArray<FString> RunSelfTests()
	{
		TArray<FString> Failures;
		using EType = FCFTraceEvent::EType;

		// ---- Example 1: single hit, authored hitstop 6 / 8 freeze, flinch 20 (ARCHITECTURE 11.9)
		{
			const FCheck C{Failures, TEXT("example1")};
			const FCFScenarioResult R = RunScenario(ExampleJson(FreezeHitstop, 16), TEXT("hit"), false, Failures, TEXT("example1"));
			const auto& E = R.Events;
			const FCFTraceEvent* Swing = Find(E, EType::Cue, [](const FCFTraceEvent& X) { return X.CueId == TEXT("c_swing"); });
			const FCFTraceEvent* Contact = Find(E, EType::Contact, [](const FCFTraceEvent&) { return true; });
			const FCFTraceEvent* Impact = Find(E, EType::Cue, [](const FCFTraceEvent& X) { return X.CueId == TEXT("c_impact"); });
			const FCFTraceEvent* AEnd = Find(E, EType::HitstopEnd, [](const FCFTraceEvent& X) { return X.Side == TEXT("attacker"); });
			const FCFTraceEvent* VEnd = Find(E, EType::HitstopEnd, [](const FCFTraceEvent& X) { return X.Side == TEXT("victim"); });
			const FCFTraceEvent* Act = Find(E, EType::VictimActionable, [](const FCFTraceEvent&) { return true; });
			const FCFTraceEvent* End = Find(E, EType::MoveEnd, [](const FCFTraceEvent&) { return true; });
			C.True(Swing && Contact && Impact && AEnd && VEnd && Act && End, TEXT("missing events"));
			if (Swing && Contact && Impact && AEnd && VEnd && Act && End)
			{
				C.Eq(Swing->Tick, 6, TEXT("swing tick"));
				C.Eq(Contact->Tick, 8, TEXT("contact tick T"));
				C.Eq(Contact->Frame, 8, TEXT("contact frame"));
				C.Eq(Impact->Tick, 8, TEXT("impact tick"));
				C.Eq(AEnd->Tick, 15, TEXT("attacker hitstop_end (T+N_a+1)"));
				C.Eq(AEnd->HeldTicks, 6, TEXT("attacker heldTicks"));
				C.Eq(VEnd->Tick, 17, TEXT("victim hitstop_end (T+N_v+1)"));
				C.Eq(VEnd->HeldTicks, 8, TEXT("victim heldTicks"));
				C.Eq(Act->Tick, 37, TEXT("victim actionable (T+N_v+S+1)"));
				C.True(Act->Reaction == TEXT("flinch"), TEXT("reaction flinch"));
				C.Eq(End->Tick, 35, TEXT("moveEndTick"));
				C.Eq(End->Frame, 29, TEXT("move_end frame"));
				C.True(End->Reason == TEXT("finished"), TEXT("finished"));
			}
			C.Eq(Count(E, EType::Cue), 2, TEXT("cue count (no whiff cue after a hit)"));
		}

		// ---- Example 1 blocked: blockstun 10 -> actionable 8 + 8 + 10 + 1 = 27, on_hit cue does not fire
		{
			const FCheck C{Failures, TEXT("example1-block")};
			const FCFScenarioResult R = RunScenario(ExampleJson(FreezeHitstop, 16), TEXT("block"), false, Failures, TEXT("example1-block"));
			const FCFTraceEvent* Act = Find(R.Events, EType::VictimActionable, [](const FCFTraceEvent&) { return true; });
			C.True(Act != nullptr, TEXT("actionable missing"));
			if (Act)
			{
				C.Eq(Act->Tick, 27, TEXT("blocked actionable"));
				C.True(Act->Reaction == TEXT("blockstun"), TEXT("reaction blockstun"));
			}
			C.True(!Find(R.Events, EType::Cue, [](const FCFTraceEvent& X) { return X.CueId == TEXT("c_impact"); }), TEXT("on_hit cue fired on block"));
		}

		// ---- whiff: no victim -> on_whiff cue at whiffFrame 11 + delay 2 = tick 13, move ends at 29
		{
			const FCheck C{Failures, TEXT("whiff")};
			const FCFScenarioResult R = RunScenario(ExampleJson(FreezeHitstop, 16), TEXT("absent"), false, Failures, TEXT("whiff"));
			const FCFTraceEvent* W = Find(R.Events, EType::Cue, [](const FCFTraceEvent& X) { return X.CueId == TEXT("c_whiff"); });
			const FCFTraceEvent* End = Find(R.Events, EType::MoveEnd, [](const FCFTraceEvent&) { return true; });
			C.True(W && End, TEXT("missing whiff cue / move_end"));
			if (W) C.Eq(W->Tick, 13, TEXT("on_whiff tick"));
			if (End) C.Eq(End->Tick, 29, TEXT("move end without hitstop"));
			C.Eq(Count(R.Events, EType::Contact), 0, TEXT("contacts"));
		}

		// ---- Example 2: link at c = max(14, 9) = 14 -> target start 8 + 6 + 6 = 20, contact 20 + 16 = 36 < actionable 37
		{
			const FCheck C{Failures, TEXT("example2")};
			const FCFScenarioResult R = RunScenario(ExampleJson(FreezeHitstop, 16), TEXT("hit"), true, Failures, TEXT("example2"));
			const auto& E = R.Events;
			const FCFTraceEvent* Cancel = Find(E, EType::MoveEnd, [](const FCFTraceEvent& X) { return X.Reason == TEXT("cancelled"); });
			const FCFTraceEvent* Start = Find(E, EType::MoveStart, [](const FCFTraceEvent& X) { return X.bHasFrom; });
			const FCFTraceEvent* Second = Find(E, EType::Contact, [](const FCFTraceEvent& X) { return X.MoveId == TEXT("tgt"); });
			C.True(Cancel && Start && Second, TEXT("missing hand-over events"));
			if (Cancel && Start && Second)
			{
				C.Eq(Cancel->Tick, 20, TEXT("hand-over tick"));
				C.Eq(Cancel->Frame, 13, TEXT("last source frame shown (c-1)"));
				C.Eq(Start->Tick, 20, TEXT("target start tick"));
				C.Eq(Start->FromFrame, 14, TEXT("transition frame c"));
				C.Eq(Start->FromExec, 0, TEXT("from exec"));
				C.Eq(Start->Exec, 1, TEXT("target exec"));
				C.Eq(Second->Tick, 36, TEXT("target contact tick"));
				// true combo: no victim_actionable between the two contacts (rule 10)
				const FCFTraceEvent* Act = Find(E, EType::VictimActionable, [](const FCFTraceEvent& X) { return X.ContactTick == 8; });
				C.True(Act == nullptr, TEXT("the first contact's actionable must not be written (true combo)"));
				const int32 CancelIndex = E.IndexOfByPredicate([](const FCFTraceEvent& X) { return X.Type == EType::MoveEnd && X.Reason == TEXT("cancelled"); });
				const int32 StartIndex = E.IndexOfByPredicate([](const FCFTraceEvent& X) { return X.Type == EType::MoveStart && X.bHasFrom; });
				C.True(CancelIndex + 1 == StartIndex, TEXT("move_end directly before move_start"));
			}
		}

		// ---- Example 2 with target startup 17: contact on 37 = A -> actionable IS written on 37 (rule 10, GAP 1f)
		{
			const FCheck C{Failures, TEXT("example2-gap")};
			const FCFScenarioResult R = RunScenario(ExampleJson(FreezeHitstop, 17), TEXT("hit"), true, Failures, TEXT("example2-gap"));
			const int32 ActI = R.Events.IndexOfByPredicate([](const FCFTraceEvent& X) { return X.Type == EType::VictimActionable && X.ContactTick == 8; });
			const int32 HitI = R.Events.IndexOfByPredicate([](const FCFTraceEvent& X) { return X.Type == EType::Contact && X.MoveId == TEXT("tgt"); });
			C.True(ActI != INDEX_NONE && HitI != INDEX_NONE, TEXT("missing actionable / contact"));
			if (ActI != INDEX_NONE && HitI != INDEX_NONE)
			{
				C.Eq(R.Events[ActI].Tick, 37, TEXT("actionable tick"));
				C.Eq(R.Events[HitI].Tick, 37, TEXT("second contact tick"));
				C.True(ActI < HitI, TEXT("victim_actionable written before the contact of the same tick"));
			}
		}

		// ---- slow-mode stop numerics (rule 9): frame F+k shows on T + attackerTickAt(k) for slowScale 0.1 and 0.3,
		//      and the remaining stop carries into a link target.
		for (const double S : {0.1, 0.3})
		{
			const FString Name = FString::Printf(TEXT("slow-%.1f"), S);
			const FCheck C{Failures, Name};
			const FString Hs = FString::Printf(TEXT("{\"authored\":true,\"attackerTicks\":10,\"victimTicks\":10,\"mode\":\"slow\",\"slowScale\":%.1f}"), S);
			FString Err;
			TSharedPtr<FCFCompiledData> Data = FCFDataLoader::ParseJson(ExampleJson(*Hs, 5), Err);
			C.True(Data.IsValid(), TEXT("data parses"));
			if (!Data.IsValid()) continue;
			FCFCombatSim Sim(Data);
			const int32 P = Sim.AddFighter(TEXT("player"));
			const int32 Dm = Sim.AddFighter(TEXT("dummy"));
			Sim.SetForcedContacts(P, Dm, false);
			Sim.StartMove(P, TEXT("src"), Err);
			TMap<int32, int64> FirstTickAtFrame;
			for (int64 T = 0; T < 60; ++T)
			{
				Sim.Step(T / 60.0);
				const FCFFighterView V = Sim.View(P);
				if (V.Move && V.Move->Id == TEXT("src"))
				{
					const int32 F = (int32)FMath::FloorToDouble(V.Frame + 1e-9);
					if (!FirstTickAtFrame.Contains(F)) FirstTickAtFrame.Add(F, T);
				}
			}
			for (int32 K = 1; K <= 8; ++K)
			{
				const int64* Got = FirstTickAtFrame.Find(8 + K);
				C.True(Got != nullptr, *FString::Printf(TEXT("frame %d never shown"), 8 + K));
				if (Got) C.Eq(*Got, 8 + AttackerTickAt(10, S, K), *FString::Printf(TEXT("first tick showing F+%d"), K));
			}
			// a link usable from frame 9 (always): target frame 0 on T + attackerTickAt(1), target contact G = 5 on T + attackerTickAt(1 + 5)
			const FString Early = TEXT("{\"startFrame\":9,\"endFrame\":24,\"atMoveEnd\":false}");
			FString Json = ExampleJson(*Hs, 5);
			Json.ReplaceInline(TEXT("{\"startFrame\":14,\"endFrame\":24,\"atMoveEnd\":false}"), *Early);
			TSharedPtr<FCFCompiledData> Data2 = FCFDataLoader::ParseJson(Json, Err);
			FCFScenario Sc;
			Sc.Name = Name;
			Sc.Steps.Add({TEXT("src"), FString()});
			Sc.Steps.Add({TEXT("tgt"), TEXT("l1")});
			const FCFScenarioResult R = FCFScenarioRunner::Run(Data2, Sc, FCFScenarioOptions());
			C.True(R.bOk, *FString::Printf(TEXT("link run: %s"), *R.Error));
			const FCFTraceEvent* Start = Find(R.Events, EType::MoveStart, [](const FCFTraceEvent& X) { return X.bHasFrom; });
			const FCFTraceEvent* Hit2 = Find(R.Events, EType::Contact, [](const FCFTraceEvent& X) { return X.MoveId == TEXT("tgt"); });
			const FCFTraceEvent* AEnd = Find(R.Events, EType::HitstopEnd, [](const FCFTraceEvent& X) { return X.Side == TEXT("attacker"); });
			C.True(Start && Hit2 && AEnd, TEXT("missing link events"));
			if (Start && Hit2 && AEnd)
			{
				C.Eq(Start->Tick, 8 + AttackerTickAt(10, S, 1), TEXT("target start (attackerTickAt(c-F))"));
				C.Eq(Hit2->Tick, 8 + AttackerTickAt(10, S, 1 + 5), TEXT("target contact (attackerTickAt(c-F+G))"));
				C.Eq(AEnd->Tick, 8 + 10 + 1, TEXT("attacker stop end carried across the link"));
				C.Eq(AEnd->Exec, 0, TEXT("stop end carries the source exec"));
				C.Eq(AEnd->HeldTicks, 10, TEXT("heldTicks = N_a"));
			}
		}
		// ---- Rule 13 (contract 4.1): contact on the last frame 29 with N_a = 6: move_end (finished, frame 29) on tick 35,
		// attacker hitstop_end on tick 36.
		{
			const FCheck C{Failures, TEXT("rule13")};
			const FString Json = TEXT(
				"{\"format\":\"combatforge.ue.v1\",\"exportId\":\"cf1-selftest\",\"tickRate\":60,\"moves\":[{\"id\":\"src\",\"name\":\"Late\",\"totalFrames\":30,"
				"\"windows\":[],\"hitboxes\":[{\"id\":\"h1\",\"name\":\"Blade\",\"shape\":\"Capsule\",\"startFrame\":29,\"endFrame\":29}],"
				"\"contacts\":[{\"frame\":29,\"hitboxId\":\"h1\"}],\"whiffFrame\":null,"
				"\"hitstop\":{\"authored\":true,\"attackerTicks\":6,\"victimTicks\":6,\"mode\":\"freeze\",\"slowScale\":0.1},"
				"\"reaction\":null,\"cues\":[],\"links\":[]}]}");
			const FCFScenarioResult R = RunScenario(Json, TEXT("hit"), false, Failures, TEXT("rule13"));
			const FCFTraceEvent* Contact = Find(R.Events, EType::Contact, [](const FCFTraceEvent&) { return true; });
			const FCFTraceEvent* End = Find(R.Events, EType::MoveEnd, [](const FCFTraceEvent&) { return true; });
			const FCFTraceEvent* AEnd = Find(R.Events, EType::HitstopEnd, [](const FCFTraceEvent& X) { return X.Side == TEXT("attacker"); });
			C.True(Contact && End && AEnd, TEXT("missing events"));
			if (Contact && End && AEnd)
			{
				C.Eq(Contact->Tick, 29, TEXT("contact tick"));
				C.Eq(End->Tick, 35, TEXT("move_end tick"));
				C.Eq(End->Frame, 29, TEXT("move_end frame"));
				C.True(End->Reason == TEXT("finished"), TEXT("move_end reason finished"));
				C.Eq(AEnd->Tick, 36, TEXT("attacker hitstop_end tick"));
				C.Eq(AEnd->HeldTicks, 6, TEXT("attacker heldTicks"));
			}
		}

		return Failures;
	}
}

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FCombatForgeClockTest, "CombatForge.Clock", EAutomationTestFlags::EditorContext | EAutomationTestFlags::CommandletContext | EAutomationTestFlags::EngineFilter)

bool FCombatForgeClockTest::RunTest(const FString& Parameters)
{
	const TArray<FString> Failures = CombatForge::RunSelfTests();
	for (const FString& F : Failures) AddError(F);
	return Failures.Num() == 0;
}
#endif
