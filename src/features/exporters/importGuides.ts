import type { ExportTarget } from './exportCommon';

export interface ImportGuide {
  title: string;
  axes: string;
  steps: string[];
}

export const IMPORT_GUIDES: Record<ExportTarget, ImportGuide> = {
  ue5: {
    title: 'Unreal Engine 5.3+: DataTable + 몽타주 노티파이 + GAS',
    axes: 'cm · Z-up · X-forward (UE.X = z·100, UE.Y = −x·100, UE.Z = y·100) · 시간 = frame / 60.0 s',
    steps: [
      'Edit › Plugins에서 Python Editor Script Plugin, Editor Scripting Utilities, Gameplay Abilities를 켜고 에디터를 재시작합니다.',
      'CombatMoveData.h, CombatNotifyStates.h/.cpp, GA_CombatMove.h/.cpp를 Source/<Module>/ (헤더는 Public/도 가능)에 복사합니다.',
      '<Module>.Build.cs의 PublicDependencyModuleNames에 "GameplayAbilities", "GameplayTags", "GameplayTasks"를 추가합니다 (Core, CoreUObject, Engine 포함).',
      'DefaultGameplayTags.ini의 +GameplayTagList 줄(Move / Input / Trait / Combat.Window.* / Combat.Cue.* / Combat.Event.Hit / Combat.Data.*)을 Config/DefaultGameplayTags.ini에 병합합니다.',
      '에디터를 닫고 IDE에서 컴파일(또는 Live Coding)한 뒤 다시 엽니다. import_combatforge.py의 CPP_MODULE_NAME을 <Module> 이름으로 바꿉니다.',
      'DataTable 생성(최초 1회): Content Browser › Add › Miscellaneous › Data Table, Row Structure = CombatMoveRow, 경로 /Game/Combat/Data/DT_CombatMoves (또는 DT_CombatMoves.csv를 드래그해 임포트). 다른 경로면 스크립트의 DATA_TABLE_PATH를 수정합니다.',
      '몽타주: 동작마다 인스펙터의 UE Montage Path 경로, 비어 있으면 /Game/Combat/Montages/AM_<행 이름>(예: AM_Greatsword_Light1)에 AnimMontage가 있어야 합니다. 없는 몽타주는 경고 후 건너뜁니다. 몽타주는 동작의 0프레임에서 시작해야 합니다.',
      'import_combatforge.py와 DT_CombatMoves.json을 같은 폴더에 두고 실행: Output Log 입력창을 Python으로 바꾼 뒤 py "C:/경로/import_combatforge.py" 또는 Tools › Execute Python Script. 먼저 DRY_RUN = True로 변경 내용만 확인할 수 있습니다.',
      '스크립트가 바꾸는 것: DataTable 재임포트(모든 행 교체, 무기 범위 내보내기에서는 기본 꺼짐)와 각 몽타주의 이름이 CF_로 시작하는 노티파이 트랙만 삭제 후 재생성합니다(CF_Win_*, CF_Hitbox, CF_Cue). 직접 만든 트랙은 건드리지 않으며, 끝나면 에셋을 저장하고 처리/건너뜀/배치 개수를 출력합니다.',
      '확인: 몽타주를 열어 CF_ 트랙의 CF Combat Window(태그)·CF Combat Hitbox(소켓, 반지름, 오프셋 cm)·CF Combat Cue 노티파이 위치가 타임라인 프레임/60초와 같은지 봅니다. 히트박스 노티파이의 bDebugDraw를 켜면 PIE에서 스윕 형상이 그려집니다.',
      'GAS: 동작마다 GA_CombatMove 블루프린트 자식을 만들고 MoveTable(DT_CombatMoves), MoveRow(행 이름), Montage를 지정해 ASC에 부여합니다. 입력 시 Combat.Input.Light 등 게임플레이 이벤트를 보내면 입력 버퍼가 AttackCancel/DodgeCancel 창에서 NextCombos의 다음 어빌리티로 전환합니다. 스태미나는 StaminaCostEffect(SetByCaller Combat.Data.StaminaCost), 피해는 DamageEffect(Combat.Data.Damage / Poise)로 적용합니다.',
      '히트박스 소켓: attachBone이 root면 소켓 없음(메시 위치 + 액터 회전 기준), 그 외에는 같은 이름의 본/소켓 기준입니다. 트레이스 채널은 허트박스가 Overlap으로 응답하는 전용 채널을 권장합니다.',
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
