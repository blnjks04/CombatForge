import type { ExportTarget } from './exportCommon';

export interface ImportGuide {
  title: string;
  axes: string;
  steps: string[];
}

export const IMPORT_GUIDES: Record<ExportTarget, ImportGuide> = {
  ue5: {
    title: 'Unreal Engine 5.3+: DataTable + 몽타주 노티파이 + GAS · CombatForge 플러그인(.cfue)',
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
      'CombatForge 플러그인(선택, v3 타격감까지 엔진에서 재현): 저장소의 unreal/CombatForge 폴더를 프로젝트의 Plugins/CombatForge로 복사(또는 MCP ue_install_plugin)하고 Gameplay Abilities와 함께 켠 뒤 컴파일합니다. UE 5.3 이상, 5.7에서 빌드 확인.',
      'CombatForgeData.cfue(combatforge.ue.v1)는 스튜디오의 계산 결과(히트스톱 틱, 경직, 캔슬/링크 창, 큐 발동 프레임, 루트 모션, 몽타주 시간)를 그대로 담습니다. Project Settings › Plugins › CombatForge › Data File Path에 경로를 넣으면 파일이 바뀔 때마다 동작 사이에 자동으로 다시 읽고(핫 리로드), Content Browser로 임포트하면 UCombatForgeDataAsset이 됩니다. exportId가 데이터 버전입니다.',
      '플러그인의 60 Hz 고정 클럭(UCombatForgeSubsystem)이 ARCHITECTURE §11.2 규칙대로 히트스톱·경직·큐·슬로모를 계산하고 몽타주 위치를 매 틱 맞춥니다. 캐릭터에 UCombatForgeComponent(또는 ACFTrainingFighter)를 붙이고 PressInput("light") 또는 게임플레이 이벤트 Combat.Event.StartMove(UCFGameplayAbility_Move)로 동작을 시작합니다. 피해는 UCFGameplayEffect_Hit(SetByCaller)와 UCFDamageExecution이 스튜디오 공식대로 적용합니다(공격자 AttackPower, 피격자 Defense 속성, 약점 배율, 차지, 가드 칩). 강인도 0이면 강인 붕괴(Combat.State.PoiseBroken), 적 강인 회복과 플레이어 스태미나 회복·지연도 Duel과 같습니다. 큐는 GameplayCue.CombatForge.*로 나갑니다.',
      '몽타주 표시(선택): Python 콘솔에서 import combatforge_montages; combatforge_montages.run(r"경로/CombatForgeData.cfue")를 실행하면 CF3_ 트랙에 창·히트박스·큐 노티파이가 몽타주 시간(애니 속도 반영) 위치에 찍힙니다. 표시용이며 게임플레이는 클럭이 결정합니다. 기존 CF_ 트랙은 건드리지 않습니다.',
      '기본 연출(아트 없이도 스튜디오와 같은 손맛): 피격자 넉백·띄우기, 히트 셰이크, 히트 플래시(머티리얼 파라미터 CF_HitFlash + 엔진 기본 오버레이), Combat.Reaction.* 태그와 OnReactionStarted, 카메라 셰이크·FOV 킥·화면 플래시(UCFCameraModifier), 진동, 링크 블렌드, 차지 배율, 타게팅, Duel과 같은 가드(정면 100°, 안정성, 가드 브레이크)가 기본으로 켜집니다. 컴포넌트의 bApply* 옵션과 프로젝트 설정에서 하나씩 끄거나 바꿀 수 있습니다.',
      '루트 모션 클립: clipBinding.rootMotionBone이 있는 동작은 Python 단계에서 루트 모션 몽타주가 됩니다. 몽타주는 제자리에서 재생되고 이동은 클럭의 루트 모션이 한 번만 적용합니다.',
      '검증: Scenarios/*.cfscenario.json을 헤드리스로 실행하면 Saved/CombatForge/Traces/*.cftrace.jsonl 트레이스가 생깁니다. UnrealEditor-Cmd.exe <프로젝트>.uproject -run=CombatForgeScenario -Data=<.cfue> -Scenario=<.cfscenario.json> -unattended -nullrhi -nosplash 실행 후 스튜디오(또는 MCP)에서 트레이스를 비교합니다. 게임 중에는 콘솔 CombatForge.Trace.Start / CombatForge.Trace.Stop.',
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
