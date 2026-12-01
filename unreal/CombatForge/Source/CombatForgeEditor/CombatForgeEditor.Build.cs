// CombatForge editor module: data asset import factory, editor library, headless scenario runner commandlet and montage test.
using UnrealBuildTool;

public class CombatForgeEditor : ModuleRules
{
	public CombatForgeEditor(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

		PublicDependencyModuleNames.AddRange(new string[]
		{
			"Core",
			"CoreUObject",
			"Engine",
			"CombatForge",
		});

		PrivateDependencyModuleNames.AddRange(new string[]
		{
			"UnrealEd",
			"GameplayAbilities",
			"GameplayTags",
			"Json",
			"AssetRegistry",
		});
	}
}
