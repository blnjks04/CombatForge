# CombatForge 3D

3D 액션 게임의 **전투 설계 도구**입니다. 모션의 프레임 윈도우(선딜·판정·후딜·캔슬·슈퍼아머·무적)와
히트박스를 3D로 편집하고, 콤보 그래프를 짜고, 적 프로필을 상대로 밸런스를 시뮬레이션한 뒤
**Unreal Engine 5 / Unity / Godot 4** 에서 바로 쓸 수 있는 데이터로 내보냅니다.

브라우저에서만 동작하는 로컬 웹 앱입니다 (서버·계정 없음). 프로젝트는 브라우저 `localStorage`에 자동 저장되고,
`.combatforge.json` 파일로 저장/불러오기 할 수 있습니다.

- [Features](#features)
- [Screenshots](#screenshots)
- [Install & Run](#install--run)
- [Project Structure](#project-structure)
- [Data Model](#data-model)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Engine Export: UE5](#unreal-engine-5-datatable-import-guide) · [Unity](#unity-scriptableobject-import-guide) · [Godot 4](#godot-4-import-guide)
- [Balance Sim Formulas](#balance-sim-formulas)

---

## Features

### Studio 탭
- **무기 / 모션 목록** (왼쪽): 무기 추가·복제·삭제, 무기 속성(카테고리, 색, 칼날 길이, 쌍수), 모션 추가·복제·삭제·순서 변경, 타깃 적 선택.
- **3D 뷰포트** (가운데 위): 절차적 마네킹 + 무기 + 검기 트레일 + 히트박스(구/캡슐/박스) + 훈련용 더미.
  현재 프레임의 페이즈, 추가 윈도우(캔슬/슈퍼아머/무적), 적중 여부·피해·강인도를 HUD로 표시.
  카메라 프리셋(Front / Side / Top / Iso), 히트박스·고스트·트레일·더미 표시 토글, 히트박스 클릭 선택.
- **타임라인** (가운데 아래): 윈도우 타입별 트랙, 빈 트랙 클릭으로 윈도우 추가, 드래그로 이동/길이 조절,
  히트박스 레인, 재생/루프/0.25·0.5·1배속, 프레임 스텝, Ctrl+휠 줌, 눈금자 스크럽.
- **인스펙터** (오른쪽): 요약 배지(총 시간, 선딜, 판정, 최초 캔슬, 초당 스태미나, 피해, 강인도 등),
  모션 속성, 핵심 수치, 프레임 윈도우, 히트박스(모양·위치·회전·크기·배율), 콤보 링크.
- **크기 조절 가능한 레이아웃**: 왼쪽 패널 / 인스펙터 너비와 뷰포트·타임라인 높이를 경계(splitter)를 끌어 조절합니다.
  크기는 자동 저장되며, 더블클릭(또는 포커스 후 Enter)하면 기본값으로 돌아갑니다. 1280px 폭에서도 사용할 수 있게 자동으로 줄어듭니다.

### Combo Graph 탭
- 활성 무기의 모션을 노드로, 콤보 링크를 입력(Light / Heavy / Dodge / Jump / Parry)별 색상의 엣지로 표시합니다.
- 노드 핸들을 끌어 링크 생성(선택한 입력으로), 엣지 클릭으로 입력·캔슬 프레임 편집, Delete로 삭제.
- 노드 더블클릭 → Studio에서 편집. Auto layout(루트에서 BFS 계층 배치), Fit, 미니맵.
- **콤보 루트 편집기**: 이름 있는 연계(예: `Light 1-2-3`)를 만들고 단계 추가/정렬, 총 시간·피해·스태미나·누적 강인도와 단계별 표를 표시합니다.

### Balance Sim 탭
- 무기 × 루트 × 적 조합으로 결정론적(프레임 단위) 결투를 10/20/30초 시뮬레이션합니다.
- KPI 카드: **DPS**, **TTK**(처치 시간), **스태미나 고갈 시점**, **강인도 붕괴**(첫 붕괴 시간·횟수), **회피 안전도**.
- 차트: 전투 타임라인(누적 피해 / 적 HP / 강인도 / 스태미나), 무기 비교(DPS·TTK, 막대 클릭으로 무기 전환),
  스케일링(공격력 → DPS/TTK, 최대 스태미나 → 지속 DPS/고갈 시간), 모션 효율 표(정렬 가능).
- 적 프로필·플레이어 스탯 편집, 스태미나 회복 규칙(Soulslike / Literal) 전환.

### Export & Validate 탭
- **Validator**: 프레임 범위 초과, 판정 윈도우 없음, 히트박스가 판정 밖, 끊어진 콤보 링크/루트, 중복 ID/링크,
  캔슬 프레임 범위, 음수 값, 스태미나 이상치 등을 오류/경고/정보로 분류. 항목 클릭 시 해당 모션으로 이동합니다.
- **Engine Export**: UE5 / Unity / Godot 4 대상 파일을 미리보기(구문 강조)하고 복사, 개별 다운로드, 전체 다운로드.
  범위: 전체 무기 또는 활성 무기. 각 엔진의 임포트 가이드가 패널 하단에 표시됩니다.

### 공통
- 모든 편집은 **Undo / Redo** (드래그·슬라이더 연속 입력은 한 단계로 합쳐짐).
- 프리셋: `Soulslike Sample`(대검·카타나·쌍단검 + 적 4종, 기본), 무기별 단독 프리셋.
- 저장·불러오기·프리셋·복사·다운로드 결과를 토스트로 알리고, 오류는 오류 토스트로 표시합니다.
- 패널 단위 **에러 바운더리**: 한 패널이 오류로 멈춰도 앱 전체가 빈 화면이 되지 않습니다
  (오류 메시지, *Retry*, *Reset project to sample* 제공).
- `?` 키 또는 툴바의 키보드 버튼으로 **단축키 도움말**을 엽니다.

---

## Screenshots

모든 스크린샷은 1600×960, 기본 프리셋(`Soulslike Sample`)입니다.

| Studio | Combo Graph |
|---|---|
| ![Studio](docs/screenshots/studio.png) | ![Combo Graph](docs/screenshots/combo.png) |
| **Balance Sim** | **Export & Validate** |
| ![Balance Sim](docs/screenshots/balance.png) | ![Export](docs/screenshots/export.png) |

단축키 도움말 (`?`):

![Keyboard shortcuts](docs/screenshots/shortcuts.png)

---

## Install & Run

요구 사항: **Node.js 20.19+ 또는 22.12+** (npm 포함, Vite 8 요구 사항), 최신 Chromium 계열 브라우저 또는 Firefox (WebGL 필요).

```bash
npm install          # 의존성 설치
npm run dev          # 개발 서버 (http://localhost:5173)
npm run build        # 타입 체크(tsc --noEmit) + 프로덕션 빌드 → dist/
npm run preview      # 빌드 결과 미리보기
npm test             # 단위 테스트 (Vitest + Testing Library, jsdom)
npx tsc --noEmit     # 타입 체크만

# E2E (Playwright): 최초 1회 브라우저 설치 후 실행
npx playwright install chromium
npm run test:e2e     # vite build + preview(:4173)를 띄우고 e2e/ 실행
```

헤드리스 스모크 스크린샷: 개발 서버를 띄운 뒤
`node scripts/smoke.cjs http://localhost:5173 <절대경로-접두사> studio,combo,balance,export 1500`
→ `<접두사>-<tab>.png` 저장 및 콘솔 오류 출력.

---

## Project Structure

```
CombatForge/
├─ index.html
├─ src/
│  ├─ main.tsx                # 진입점 (autosave 시작)
│  ├─ App.tsx                 # 툴바 + 탭 패널 + 토스트 + 단축키 도움말, 탭별 에러 바운더리
│  ├─ index.css               # Tailwind v4 테마 토큰(forge-*, ember-*) + 컴포넌트 클래스(.panel, .btn, .input …)
│  ├─ types/combat.ts         # 데이터 모델 (MoveData, FrameWindow, HitboxVolume, ComboLink, …)
│  ├─ store/useCombatStore.ts # Zustand + immer 스토어 (Undo/Redo, 배치, 자동 저장)
│  ├─ lib/                    # combatMath(피해·루트 계산), constants, factories, projectIO, notify, download
│  ├─ data/presets/           # 샘플 프리셋 (대검·카타나·쌍단검·적)
│  ├─ components/
│  │  ├─ layout/              # Toolbar, StudioLayout(리사이즈 레이아웃), WeaponMoveList
│  │  └─ ui/                  # NumberField, Splitter, ErrorBoundary, ShortcutHelp, useHelpHotkey, Toaster
│  └─ features/
│     ├─ timeline/            # 타임라인 + 전역 단축키(useTimelineHotkeys) + 재생 클럭
│     ├─ viewport3d/          # react-three-fiber 씬, HUD, 카메라 프리셋, 충돌 판정
│     ├─ inspector/           # 인스펙터 섹션
│     ├─ combos/              # 콤보 그래프(@xyflow/react) + 루트 패널
│     ├─ simulator/           # 밸런스 시뮬레이션 엔진 + 차트(Recharts)
│     └─ exporters/           # Validator + UE5/Unity/Godot 내보내기 + 임포트 가이드
├─ e2e/                       # Playwright 테스트
├─ scripts/smoke.cjs          # 헤드리스 스크린샷 스모크
└─ docs/                      # ARCHITECTURE.md (계약·testid), screenshots/
```

자세한 내부 계약(스토어 액션, UI 키트, `data-testid` 목록)은 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)를 참고하세요.

---

## Data Model

`src/types/combat.ts` 요약:

| 타입 | 내용 |
|---|---|
| `CombatProject` | `weapons[]`, `enemies[]`, `player`, 활성 무기/모션/적 ID |
| `WeaponArchetype` | 이름, 카테고리, 색, 칼날 길이, 쌍수 여부, `moves[]`, `comboRoutes[]` |
| `MoveData` | 이름, 모션 타입, `totalFrames`, `fps`(60), 스태미나 비용, 기본 피해, 강인도 피해, 히트스톱, 넉백, `windows[]`, `hitboxes[]`, `nextCombos[]`, 그래프 위치, 게임플레이 태그 |
| `FrameWindow` | `type`(startup / active / recovery / dodge_cancel / attack_cancel / hyper_armor / iframe), `startFrame`, `endFrame` |
| `HitboxVolume` | `shape`(sphere / capsule / box), `position`, `rotation`(deg), `scale`, 시작·끝 프레임, 피해·강인도 배율 |
| `ComboLink` | **출발 모션**의 `nextCombos`에 저장: `targetMoveId`, `input`, 선택적 `cancelFrame` |
| `ComboRoute` | 이름 있는 연계 `moveIds[]` (Combo Graph·Balance Sim에서 사용) |
| `EnemyProfile` | HP, 최대 강인도, 강인도 회복/초, 방어력, 공격 주기(초), 공격 피해, 등급 |
| `PlayerStats` | 공격력 %, 최대 스태미나, 스태미나 회복/초, 회복 지연(초) |

**프레임 규칙**
- 프레임은 **0부터 시작, 양 끝 포함(inclusive)** 입니다. 유효 범위: `0 ≤ startFrame ≤ endFrame ≤ totalFrames − 1`.
- 길이 = `endFrame − startFrame + 1`. 기본 **60 fps** (1f ≈ 16.7 ms).
- 같은 타입의 윈도우를 여러 개 둘 수 있습니다 (다단 히트 모션은 active 윈도우가 여러 개).
- 링크 전환 시점: 명시적 `cancelFrame` → (dodge 입력이면) 첫 `dodge_cancel`, (그 외) 첫 `attack_cancel` 윈도우 시작 → 없으면 `totalFrames`(모션 끝).

**좌표계** (CombatForge 내부)
- 단위 **미터**, **Y-up**, 오른손 좌표계. 캐릭터 루트는 원점, **+Z 방향을 바라봄** (캐릭터의 오른쪽 = −X).
- 히트박스 위치는 캐릭터 루트 기준. 회전은 Euler **XYZ, 도(degree)** 단위.
- 훈련용 더미: 캡슐, 바닥 중심 `[0, 0, 1.6]`, 반지름 0.35, 높이 1.8.

**히트박스 모양 (`scale`의 의미)**

| shape | scale |
|---|---|
| `sphere` | `scale[0]` = 반지름 |
| `capsule` | `scale[0]` = 반지름, `scale[1]` = 로컬 +Y 축 방향 **원통 부분 길이** (three.js `CapsuleGeometry(radius, length)`; 전체 높이 = length + 2·radius) |
| `box` | `scale` = 전체 크기 (x, y, z) |

각 히트박스는 한 번의 모션 실행에서 **최대 1회** 적중합니다.

---

## Keyboard Shortcuts

앱에서 `?` 키를 누르면 같은 목록을 볼 수 있습니다. 텍스트·숫자·선택 입력란에 포커스가 있으면 단축키는 동작하지 않습니다
(Ctrl+S / Ctrl+O 제외). Mac에서는 Ctrl 대신 ⌘ 를 사용합니다.

### Global (모든 탭)
| 키 | 동작 |
|---|---|
| `Ctrl+Z` | 실행 취소 (입력란 안에서는 텍스트 Undo) |
| `Ctrl+Y` / `Ctrl+Shift+Z` | 다시 실행 |
| `Ctrl+S` | 프로젝트 JSON 저장 (입력 중에도 동작) |
| `Ctrl+O` | 프로젝트 JSON 불러오기 |
| `?` (`Shift+/`) | 단축키 도움말 열기/닫기 |
| `Esc` | 대화상자 닫기 |

### Timeline (Studio 탭)
| 키 / 마우스 | 동작 |
|---|---|
| `Space` | 재생 / 일시정지 |
| `,` / `.` | 이전 / 다음 프레임 (루프 켜짐이면 순환) |
| `Shift+,` / `Shift+.` | 10프레임 이동 |
| `Home` / `End` | 첫 / 마지막 프레임 |
| `Delete` / `Backspace` | 선택한 윈도우 삭제 (윈도우 선택이 없으면 선택한 히트박스) |
| `Esc` | 선택 해제 · 드래그 중이면 드래그 취소 |
| `Ctrl+Wheel` | 타임라인 확대/축소 |
| `Shift+Click` (◀/▶ 버튼) | 10프레임 이동 |
| 빈 트랙 클릭 / 눈금자 클릭·드래그 | 윈도우 추가 / 프레임 이동(스크럽) |
| 블록 드래그 / 양 끝 드래그 | 이동 / 길이 조절 |

### Combo Graph 탭
| 키 / 마우스 | 동작 |
|---|---|
| `Delete` / `Backspace` | 선택한 링크 삭제 |
| `Esc` | 링크 선택 해제 |
| 노드 오른쪽 핸들 → 다른 노드로 드래그 | 링크 생성 (툴바에서 고른 입력) |
| 엣지 클릭 / 노드 클릭 | 링크 편집 / 모션 선택 |
| 노드 더블클릭 | Studio 탭에서 편집 |
| 휠 / 빈 곳 드래그 | 줌 / 화면 이동 |

### Viewport (Studio 탭 3D 뷰, 마우스)
| 마우스 | 동작 |
|---|---|
| 왼쪽 드래그 | 카메라 회전 (Orbit) |
| 오른쪽 드래그 | 카메라 이동 (Pan) |
| 휠 | 줌 |
| 히트박스 클릭 | 히트박스 선택 |

### Layout (Studio 탭 패널 경계)
| 키 / 마우스 | 동작 |
|---|---|
| 경계 드래그 | 패널 크기 조절 (자동 저장) |
| 경계에 포커스 후 `←` `→` / `↑` `↓` | 16px씩 조절 (`Shift` = 64px) |
| 더블클릭 / `Enter` | 기본 크기로 초기화 |

---

## Engine Export

Export & Validate 탭에서 대상 엔진을 고르고 **복사 / 다운로드 / 전체 다운로드** 하세요.
Validator에 오류가 있으면 내보내기 전에 경고 배너가 표시됩니다. 모든 대상에서 프레임은 0-based inclusive, 60 fps 입니다.

### Unreal Engine 5: DataTable import guide

생성 파일:

| 파일 | 내용 |
|---|---|
| `CombatMoveData.h` | `FCombatMoveRow : FTableRowBase` 행 구조체, `FCombatFrameWindow`, `FCombatHitbox`, `FCombatComboLink`, 열거형 `ECombatWindowType` / `ECombatHitboxShape` / `ECombatMotionType` / `ECombatComboInput` |
| `DT_CombatMoves.csv` | DataTable CSV (모든 모션 = 행, Row Struct = `CombatMoveRow`) |
| `DT_CombatMoves.json` | 같은 데이터의 DataTable JSON 형식 (`Name` 키 = 행 이름) |
| `DefaultGameplayTags.ini` | `Combat.Weapon.*`, `Combat.Move.<Weapon>.<Move>`, `Combat.Input.*`, `Combat.Trait.*` 태그 목록 |

임포트 절차:

1. `CombatMoveData.h`를 게임 모듈의 `Source/<YourModule>/Public/Combat/` 에 넣습니다.
2. `<YourModule>.Build.cs` 의 `PublicDependencyModuleNames` 에 `"GameplayTags"` 를 추가합니다.
   ```csharp
   PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "GameplayTags" });
   ```
   그리고 C++ 프로젝트를 컴파일합니다 (에디터 재시작 또는 Live Coding).
3. `DefaultGameplayTags.ini` 의 내용(`[/Script/GameplayTags.GameplayTagsSettings]` 섹션과 `+GameplayTagList=…` 줄)을
   프로젝트의 `Config/DefaultGameplayTags.ini` 에 병합하고 에디터를 재시작합니다.
4. Content Browser에 `DT_CombatMoves.csv` (또는 `.json`) 를 드래그 → **Import As: DataTable**, **Row Struct: `CombatMoveRow`** 를 선택합니다.
5. 데이터를 갱신했다면 DataTable 에셋 우클릭 → **Reimport**. 행 이름(예: `Greatsword_Light1`)이
   `NextCombos.TargetMove` 의 키이고, 각 링크의 `CancelFrame` 은 이미 계산된 전환 프레임입니다.

단위/축 변환 (CombatForge → UE): **센티미터, Z-up, 액터 전방 = +X, 오른쪽 = +Y**

| UE | CombatForge |
|---|---|
| `X` (forward) | `z × 100` |
| `Y` (right) | `−x × 100` |
| `Z` (up) | `y × 100` |

- 회전은 행렬 기저 변환(R_ue = M·R·Mᵀ) 후 `FRotator(Pitch, Yaw, Roll)` 로 분해합니다.
- 히트박스 `Scale`(cm): Sphere → X = 반지름, Capsule → X = Y = 반지름, Z = 로컬 Z 축 원통 길이
  (`UCapsuleComponent` 축), Box → 전체 크기 (X = 깊이, Y = 폭, Z = 높이). 넉백(m/s) → cm/s 로 같은 축 변환.

### Unity: ScriptableObject import guide

생성 파일:

| 파일 | 내용 |
|---|---|
| `CombatMoveData.cs` | `[CreateAssetMenu]` 모션 ScriptableObject + 직렬화 타입/열거형 |
| `CombatWeaponData.cs` | 무기 ScriptableObject (모션 목록 + 콤보 루트) |
| `Editor/CombatForgeImporter.cs` | 메뉴 **Tools › CombatForge › Import JSON** (JSON → `.asset` 생성/갱신) |
| `combatforge_<weapon>.json` | 무기별 JSON 번들 (JsonUtility 호환, X축 미러링 적용) — 예: `combatforge_greatsword.json` |

임포트 절차:

1. `CombatMoveData.cs`, `CombatWeaponData.cs` 를 `Assets/CombatForge/Scripts/` 에 복사합니다 (파일명 = 클래스명).
2. `CombatForgeImporter.cs` 는 반드시 **`Editor` 폴더** 안(예: `Assets/CombatForge/Editor/`)에 둡니다.
3. 컴파일이 끝나면 메뉴 **Tools › CombatForge › Import JSON** 에서 `combatforge_<weapon>.json` 을 선택합니다.
4. `Assets/CombatForge/Data/<weaponId>/` 에 무기 `.asset` 과 모션 `.asset` 들이 생성됩니다. 같은 경로에 다시 임포트하면 덮어써서 갱신합니다.

축 변환 (CombatForge → Unity): **미터, Y-up, +Z 전방, 왼손 좌표계** → X축 미러링
- `unity.x = −x`, `unity.y = y`, `unity.z = z`
- 회전: R_unity = S·R·S (S = diag(−1, 1, 1)) 를 Unity Euler(`Quaternion.Euler`, Z→X→Y 순서)로 분해.
- 히트박스 크기는 그대로: Sphere 반지름 = `scale.x`; Capsule 반지름 = `scale.x`, `CapsuleCollider` direction = Y-Axis,
  height = `scale.y + 2 × scale.x`; Box size = `scale`.

### Godot 4 import guide

생성 파일:

| 파일 | 내용 |
|---|---|
| `combat/combat_move_data.gd` | `class_name CombatMoveData` (Resource) + 헬퍼 함수 |
| `combat/combat_frame_window.gd` | `class_name CombatFrameWindow` |
| `combat/combat_hitbox.gd` | `class_name CombatHitbox` (`make_shape()` / `make_transform()`) |
| `combat/combat_combo_link.gd` | `class_name CombatComboLink` |
| `combat/moves/<weapon>_<move>.tres` | 모션별 텍스트 리소스 (Godot 4.2+ 형식) — 예: `greatsword_light_1.tres` |
| `combatforge_godot.json` | Godot 좌표계로 변환된 전체 데이터 (무기 1개 범위면 `combatforge_godot_<weapon>.json`) |

임포트 절차:

1. `combat/*.gd` 4개를 프로젝트의 `res://combat/` 에 복사합니다 (`class_name` 이 전역 등록됩니다).
2. `combat/moves/*.tres` 를 `res://combat/moves/` 에 복사합니다.
3. 사용 예:
   ```gdscript
   var move: CombatMoveData = load("res://combat/moves/greatsword_light_1.tres")
   ```
4. `hitbox.make_shape()` / `hitbox.make_transform()` 으로 `Area3D` 의 `CollisionShape3D` 를 만들 수 있습니다.
   JSON은 `JSON.parse_string(FileAccess.get_file_as_string(path))` 로 로드합니다.

축 변환 (CombatForge → Godot): **미터, Y-up, 오른손 좌표계, 전방 = −Z** → Y축 기준 180° 회전
- `gx = −x`, `gy = y`, `gz = −z`
- 회전: R_godot = P·R·P (P = diag(−1, 1, −1)) 를 Euler YXZ(도, `Basis.from_euler` 기본 순서)로 분해.
- 히트박스 크기는 그대로: Capsule은 `CapsuleShape3D` height = `scale.y + 2 × scale.x`, 축 = 로컬 Y.

---

## Balance Sim Formulas

시뮬레이션은 프레임 단위(기본 60 fps) 결정론적 계산이며, 피해·강인도·링크 타이밍은
`src/lib/combatMath.ts` 를 공유하므로 Studio / Combo Graph / Balance Sim 의 숫자가 항상 일치합니다.

**피해**

```
damage = baseDamage × hitbox.damageMultiplier × (attackPower / 100) × 100 / (100 + defense)
poise  = poiseDamage × hitbox.poiseMultiplier
```

각 히트박스는 모션당 한 번, 자신의 `startFrame` 에 적중합니다 (그 전에 캔슬되면 적중하지 않음).

**루트 진행**: 단계 i → i+1 은 링크 전환 프레임(`getLinkStartFrame`)에 시작하고, 링크가 없거나 마지막 단계면 모션 끝까지 재생합니다.
마지막 단계 뒤에는 첫 모션부터 다시 반복합니다.

**스태미나 (Soulslike 규칙, 기본값)**
- 스태미나가 **0보다 클 때만** 모션을 시작할 수 있고, 시작 시 비용을 빼며 0 아래로는 내려가지 않습니다
  (거의 빈 게이지로도 마지막 한 번은 휘두를 수 있음).
- 스태미나를 소모하는 모션이 **재생되는 동안에는 회복하지 않으며**, 모션이 끝난(또는 다음 모션으로 캔슬된) 뒤
  `staminaRegenDelaySec` 이 지나면 `staminaRegenPerSec` 로 `maxStamina` 까지 회복합니다.
- 시작할 수 없으면 대기(neutral)하다가 스태미나가 생기면 막힌 단계부터 재개합니다.
- *Literal* 모드: 지연 시간을 소모한 순간부터 세고, 모션 도중에도 회복합니다.
- **Stamina out** = 스태미나가 처음 0이 되거나 시작이 처음 막힌 시점.

**강인도 (Poise)**
- 누적 강인도 피해는 매 프레임 `poiseRegenPerSec / fps` 만큼 감소합니다 (0 미만 없음).
- 누적치가 `maxPoise`(> 0)에 도달하면 **강인도 붕괴(poise break)** 1회로 기록하고 0으로 초기화합니다.
  `maxPoise ≤ 0` 이면 경직되지 않는 적입니다.

**처치 / DPS**
- 적 HP = `maxHp − 누적 피해`. HP가 처음 0 이하가 되는 시점이 **TTK** 입니다 (시뮬레이션은 끝까지 계속).
- **DPS** = 처치 시점 피해 ÷ TTK (처치 못 하면 총 피해 ÷ 시뮬레이션 시간). *Sustained DPS* = 총 피해 ÷ 시뮬레이션 시간.

**회피 안전도 (Dodge safety)**
- 적은 `attackCadenceSec × k` (k = 1, 2, …) 마다 공격합니다. 그 프레임의 플레이어 상태를 우선순위로 분류합니다:
  `iframe` 윈도우 → **evaded** · `dodge_cancel` 윈도우 또는 대기 → **dodgeable** · `hyper_armor` → **armored**(피해 받고 계속 행동) · 그 외 → **unsafe**.
- 안전도 = (evaded + dodgeable) ÷ 전체 공격 수. **≥ 70% Safe**, **≥ 40% Risky**, 그 미만 **Dangerous**.
- 플레이어는 끊기지 않으며(압박 측정용), 받은 피해는 집계만 합니다.

