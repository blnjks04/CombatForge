import type { ExportTarget } from './exportCommon';

export interface ImportGuide {
  title: string;
  axes: string;
  steps: string[];
}

export const IMPORT_GUIDES: Record<ExportTarget, ImportGuide> = {
  ue5: {
    title: 'Unreal Engine 5: DataTable',
    axes: 'cm · Z-up · X-forward (UE.X = z·100, UE.Y = −x·100, UE.Z = y·100)',
    steps: [
      'CombatMoveData.h를 Source/<Module>/Public/Combat/에 넣고 Build.cs의 PublicDependencyModuleNames에 "GameplayTags"를 추가한 뒤 컴파일.',
      'DefaultGameplayTags.ini의 +GameplayTagList 줄을 Config/DefaultGameplayTags.ini에 병합 (에디터 재시작).',
      'Content Browser에 DT_CombatMoves.csv(또는 .json)를 드래그 → Import As: DataTable, Row Struct: CombatMoveRow 선택.',
      '재임포트: DataTable 에셋 우클릭 → Reimport. 행 이름(예: Greatsword_Light1)이 NextCombos.TargetMove 키입니다.',
    ],
  },
  unity: {
    title: 'Unity: ScriptableObject',
    axes: 'm · Y-up · +Z forward, left-handed (unity.x = −x)',
    steps: [
      'CombatMoveData.cs, CombatWeaponData.cs를 Assets/CombatForge/Scripts/에 넣습니다 (파일명 = 클래스명).',
      'CombatForgeImporter.cs는 반드시 Editor 폴더(예: Assets/CombatForge/Editor/)에 둡니다.',
      '메뉴 Tools › CombatForge › Import JSON에서 combatforge_<weapon>.json을 선택합니다.',
      'Assets/CombatForge/Data/<weaponId>/에 무기 .asset과 동작 .asset이 생성/갱신됩니다 (같은 경로면 덮어쓰기).',
    ],
  },
  godot: {
    title: 'Godot 4: Resource (.tres)',
    axes: 'm · Y-up · −Z forward (gx = −x, gz = −z)',
    steps: [
      'combat/*.gd 4개를 프로젝트의 res://combat/에 복사합니다 (class_name이 전역 등록됨).',
      'combat/moves/*.tres를 res://combat/moves/에 복사합니다. Godot 4.2+ 텍스트 리소스 형식입니다.',
      '사용: var move: CombatMoveData = load("res://combat/moves/greatsword_light_1.tres").',
      'hitbox.make_shape() / make_transform()으로 Area3D의 CollisionShape3D를 만들 수 있습니다. JSON은 JSON.parse_string으로 로드.',
    ],
  },
};
