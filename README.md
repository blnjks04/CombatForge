# CombatForge 3D

3D 액션 게임의 **전투 설계 도구**입니다. 모션의 프레임 윈도우(선딜·판정·후딜·캔슬·슈퍼아머·무적)와
히트박스를 3D로 편집하고(직접 불러온 **GLB 캐릭터**의 본/소켓에 붙일 수 있음), **루트 모션**과 **피드백 큐**(카메라 셰이크·효과음·VFX)로
타격감을 설계하고, 콤보 그래프를 짜고, 적 프로필을 상대로 밸런스를 시뮬레이션하고, **Duel Arena**에서 적의 공격 패턴을 상대로
직접(또는 봇으로) 패리·회피를 시험한 뒤 **Unreal Engine 5 / Unity / Godot 4** 에서 바로 쓸 수 있는 데이터로 내보냅니다.
UE5 대상에는 몽타주 노티파이를 자동 배치하는 **에디터 Python 스크립트**와 **GAS C++** 런타임이 포함됩니다.

브라우저에서만 동작하는 로컬 웹 앱입니다 (서버·계정 없음). 프로젝트는 브라우저 `localStorage`에 자동 저장되고,
`.combatforge.json` 파일로 저장/불러오기 할 수 있습니다. 예전(스키마 v1) 파일은 불러올 때 **자동으로 v2로 마이그레이션**됩니다.

- [Features](#features)
- [Screenshots](#screenshots)
- [Install & Run](#install--run)
- [Project Structure](#project-structure)
- [Data Model](#data-model) · [Schema v2 & migration](#schema-v2--자동-마이그레이션)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Engine Export: UE5](#unreal-engine-5-datatable-import-guide) ([Python + GAS pipeline](#ue5-editor-python--gas-pipeline)) · [Unity](#unity-scriptableobject-import-guide) · [Godot 4](#godot-4-import-guide)
- [Balance Sim Formulas](#balance-sim-formulas) · [Duel Arena rules](#duel-arena-rules)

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

#### GLB 캐릭터 · 본 소켓 · 기즈모 (Phase 3)
- **GLB / GLTF 불러오기**: 뷰포트 툴바의 `GLB` 버튼 또는 뷰포트에 파일을 끌어다 놓기(.glb, 데이터가 임베드된 .gltf).
  모델은 바닥(y=0)·원점에 맞춰 크기가 정규화되고, 상태 배지에 본·클립 수가 표시됩니다. 사람 아이콘 버튼은
  내장 **샘플 리그**(5본 스킨드 메시 + `Slash` / `Idle` 클립, `hand_r` 본)를 같은 경로로 불러옵니다.
- **리그 모드**: 불러온 리그 ↔ 절차적 마네킹 전환(모델은 유지), **클립 선택**(시간 = 프레임 / 60으로 타임라인과 동기화),
  **Fit move to clip**(모션 총 프레임을 클립 길이에 맞춤, Undo 1단계), 언로드. 모델은 런타임 전용이며 프로젝트에 저장되지 않습니다.
- **본 / 소켓 부착**: 히트박스 인스펙터의 *Attach bone* 에서 `root`(캐릭터 루트 공간, 루트 모션을 따라감) 또는 GLB 본을 고르면
  위치·회전이 그 본 기준이 됩니다. 마네킹에도 절차적 소켓(`hand_r/l`, `weapon_r/l`, `lowerarm_r/l`, `foot_r/l`)이 있습니다.
  현재 리그에 없는 본은 값은 유지한 채 root 기준으로 표시됩니다.
- **히트박스 기즈모**: 히트박스를 클릭(또는 인스펙터에서 선택)하면 3D 기즈모가 붙습니다. `W` 이동 / `E` 회전 / `R` 크기,
  World/Local 축 전환, 끄기(클릭 선택만). **드래그 한 번 = Undo 1단계**, 드래그 중 `Esc` 는 되돌리기, 그 외 `Esc` 는 선택 해제.

#### 루트 모션 & 피드백 큐 (Phase 3)
- 타임라인 하단 **Motion & Feel** 영역에 **Root Motion** 트랙(구간 막대 + 진행 커브)과 **Feedback Cues** 트랙(다이아몬드 마커)이 있습니다.
  빈 곳 클릭으로 추가(루트 모션 = 클릭한 프레임부터 12f, 큐 = 클릭한 프레임), 드래그로 이동, 구간 양 끝으로 길이 조절, `Delete` 로 삭제.
- **루트 모션 구간**: 전진(m) · 측면(m, + = 캐릭터 오른쪽) · 회전(°, + = 오른쪽) · 이징(linear / ease in / ease out / ease in-out).
  이동은 **현재 방향을 따라 적분**되므로 전진 + 회전 구간은 호(arc)를 그리고, 겹치는 구간은 누적됩니다.
  인스펙터에 마지막 프레임 기준 합계(전진·우측·회전)와 위에서 본 경로 미리보기가 표시됩니다.
- 뷰포트는 루트 모션을 실제로 적용합니다(시작 위치 고스트 + 거리 눈금자 `1.20 m · 0°`). 툴바 발자국 버튼으로 끄면 제자리 미리보기.
- **피드백 큐**: `camera_shake`(강도·길이), `sfx_swing` / `sfx_impact`(강도·피치), `vfx_spark`. 재생 중 해당 프레임을 지날 때 발동하며,
  효과음은 **Web Audio로 실시간 합성**합니다(외부 오디오 파일 없음). 트랜스포트의 스피커 버튼 = 음소거, 슬라이더 = 볼륨.
  인스펙터의 ▶ 버튼으로 큐를 미리 들어/볼 수 있고, 툴바 진동 버튼으로 카메라 셰이크를 끌 수 있습니다.
- UE Montage 경로(`/Game/...`)를 모션마다 지정할 수 있습니다(비우면 내보내기에서 `AM_<행 이름>` 자동 생성).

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

### Duel Arena 탭 (Phase 3)
- 선택한 무기(플레이어)와 적이 3D 원형 아레나에서 실시간으로 싸웁니다. 고정 60 스텝/초 결정론적 엔진(같은 시드 + 같은 입력 = 같은 결과).
- **조작**: `J`/좌클릭 약공격, `K`/우클릭 강공격, `Space` 회피, `F`/`Shift` 패리, `R` 리셋. 입력은 10프레임 버퍼에 남았다가
  캔슬 윈도우나 콤보 링크(`nextCombos`) 시점에 전환됩니다. 무기에 회피·패리 모션이 없으면 내장 기본 동작을 씁니다.
- **컨트롤 바**: Start / Pause / Resume(종료 후 Restart), Reset, 일시정지 중 1프레임 스텝, **Autoplay**(봇이 패리·회피·응징, Accuracy 슬라이더),
  속도 0.25× ~ 4×, 시드. 전투 중 데이터를 고치면 "Data changed — reset to apply" 배지가 뜹니다.
- **적 공격 패턴 편집기**(왼쪽): 패턴 추가/복제/삭제/순서, 텔레그래프·판정·후딜·패리 윈도우 프레임(드래그 가능한 패턴 타임라인 포함),
  피해·강인도, 모션, **Unguardable**(패리 불가, 회피만), **페이즈 임계값**(HP ≤ n% 일 때만 사용). 모든 편집은 Undo 가능.
  패턴이 없는 적은 공격 주기·피해에서 유도한 기본 패턴을 쓰며, *Make editable* 로 편집 가능한 패턴으로 만들 수 있습니다.
- **HUD**: 플레이어 HP·스태미나·현재 모션/페이즈·입력 버퍼, 적 HP·강인도·상태, 적 공격의 텔레그래프 바(패리 윈도우 표시).
- **판정 로그**: PERFECT PARRY / PARRY (+nf), PARRY TOO EARLY / LATE (±nf), I-FRAME EVADE, COUNTER HIT, PUNISH, POISE BREAK, PHASE 2, K.O. 등을 정확한 프레임과 함께 기록.
- **텔레메트리**: 전투 시간, 패리 성공률·퍼펙트 비율, 회피율, 준/받은 피해, 플레이어 페이즈별 피격 수, 피격 시점(모션 프레임) 히스토그램.
  전투가 끝나면(K.O. / 사망 / 시간 초과) *Final* 리포트로 고정됩니다. 전투 이벤트는 효과음·카메라 셰이크로도 재생됩니다(스피커 버튼으로 음소거).

### Export & Validate 탭
- **Validator**: 프레임 범위 초과, 판정 윈도우 없음, 히트박스가 판정 밖, 끊어진 콤보 링크/루트, 중복 ID/링크,
  캔슬 프레임 범위, 음수 값, 스태미나 이상치, 그리고 Phase 3 데이터(루트 모션·큐 범위/값, UE 몽타주 경로 형식·중복, 적 패턴 불변식)를
  오류/경고/정보로 분류. 항목 클릭 시 해당 모션(또는 Duel Arena의 적)으로 이동합니다.
- **Engine Export**: UE5 / Unity / Godot 4 대상 파일을 미리보기(구문 강조)하고 복사, 개별 다운로드, 전체 다운로드.
  범위: 전체 무기 또는 활성 무기. 각 엔진의 임포트 가이드가 패널 하단에 표시됩니다.
  UE5 대상에는 기존 4개 파일 뒤에 `import_combatforge.py`(에디터 Python), `CombatNotifyStates.h/.cpp`, `GA_CombatMove.h/.cpp`(GAS)가 추가됩니다.

### 공통
- 모든 편집은 **Undo / Redo** (드래그·슬라이더·기즈모 연속 입력은 한 단계로 합쳐짐).
- **스키마 v2 + 자동 마이그레이션**: v1 파일(또는 버전 필드 없는 파일)과 예전 `localStorage` 데이터는 불러올 때 v2로 변환되며,
  파일을 열었을 때는 "스키마 v1 → v2 자동 마이그레이션" 안내 토스트가 뜹니다 ([자세히](#schema-v2--자동-마이그레이션)).
- 프리셋: `Soulslike Sample`(대검·카타나·쌍단검 + 적 4종, 기본), 무기별 단독 프리셋.
- 저장·불러오기·프리셋·복사·다운로드 결과를 토스트로 알리고, 오류는 오류 토스트로 표시합니다.
- 패널 단위 **에러 바운더리**: 한 패널이 오류로 멈춰도 앱 전체가 빈 화면이 되지 않습니다
  (오류 메시지, *Retry*, *Reset project to sample* 제공).
- `?` 키 또는 툴바의 키보드 버튼으로 **단축키 도움말**을 엽니다.

---

## Screenshots

모든 스크린샷은 1600×960, 기본 프리셋(`Soulslike Sample`)입니다. `node scripts/screenshots.cjs <url>` 로 다시 만들 수 있습니다 ([Install & Run](#install--run)).

| Studio (Root Motion · Feedback Cues) | Studio (GLB 샘플 리그 + 기즈모) |
|---|---|
| ![Studio](docs/screenshots/studio.png) | ![Studio with GLB rig and gizmo](docs/screenshots/studio-glb.png) |
| **Duel Arena (전투 중)** | **Duel Arena (최종 텔레메트리)** |
| ![Duel Arena](docs/screenshots/duel.png) | ![Duel summary](docs/screenshots/duel-summary.png) |
| **Combo Graph** | **Balance Sim** |
| ![Combo Graph](docs/screenshots/combo.png) | ![Balance Sim](docs/screenshots/balance.png) |
| **Export & Validate** | **UE5 Editor Python (`import_combatforge.py`)** |
| ![Export](docs/screenshots/export.png) | ![UE5 Python export](docs/screenshots/export-ue5-python.png) |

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
`node scripts/smoke.cjs http://localhost:5173 <절대경로-접두사> studio,combo,balance,export,duel 1500`
→ `<접두사>-<tab>.png` 저장 및 콘솔 오류 출력.

README 스크린샷 다시 만들기 (`docs/screenshots/*.png`):

```bash
npm run build
npx vite preview --port 5306 --strictPort --bypass-lock   # 다른 터미널; Vite 8은 기본적으로 프로젝트당 preview 1개만 허용
node scripts/screenshots.cjs http://localhost:5306          # [출력 폴더] [studio,duel,... 일부만]
```

**테스트 현황** (Phase 3-2 기준): 단위 테스트 **652개 / 49 파일** (Vitest), E2E **29개** (Playwright: 기존 17 + Phase 3 12 —
Duel Arena, 루트 모션·피드백 큐, UE5 Python/GAS 내보내기, GLB + 기즈모, v1 프로젝트 마이그레이션). E2E는 실행 중 `pageerror` / `console.error`가 하나라도 나오면 실패합니다.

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
│  ├─ lib/                    # combatMath(피해·루트 계산), constants, factories, projectIO(+v1→v2 마이그레이션), notify, download
│  ├─ data/presets/           # 샘플 프리셋 (대검·카타나·쌍단검 + 데모 루트 모션/큐, 적 + 공격 패턴)
│  ├─ components/
│  │  ├─ layout/              # Toolbar, StudioLayout(리사이즈 레이아웃), WeaponMoveList
│  │  └─ ui/                  # NumberField, Splitter, ErrorBoundary, ShortcutHelp, useHelpHotkey, Toaster
│  ├─ test/                   # 교차 기능 단위 테스트 (스토어 히스토리, 마이그레이션 부트 경로, 루트 모션 속성, UE5 파이프라인 교차 검증, 듀얼 상태 기계 …)
│  └─ features/
│     ├─ timeline/            # 타임라인 + 전역 단축키(useTimelineHotkeys) + 재생 클럭
│     │                       #   FeelTracks.tsx (Root Motion / Feedback Cues 트랙), selectionFocus.ts (Delete 대상)
│     ├─ viewport3d/          # react-three-fiber 씬, HUD, 카메라 프리셋, 충돌 판정
│     │                       #   modelLoader / gltfImport / modelStore / sampleRig (GLB), proceduralSockets / attachSampler (본·소켓),
│     │                       #   gizmoMath / useGizmoHotkeys / scene/HitboxGizmo (기즈모), RootMotionRuler, scene/CharacterRoot / CameraShakeRig
│     ├─ feel/                # rootMotion(적분), cameraShake, audioSynth(Web Audio SFX), cuePreview
│     ├─ inspector/           # 인스펙터 섹션 (+ FeelSections: 루트 모션·큐 편집기, HitboxSection: Attach bone)
│     ├─ combos/              # 콤보 그래프(@xyflow/react) + 루트 패널
│     ├─ simulator/           # 밸런스 시뮬레이션 엔진 + 차트(Recharts)
│     ├─ duel/                # Duel Arena: duelEngine(결정론 엔진) / duelBot / duelRuntime / duelFeel, 3D 씬, HUD, 로그, 텔레메트리, 패턴 편집기
│     └─ exporters/           # Validator + UE5/Unity/Godot 내보내기 + 임포트 가이드
│                             #   exportUE5Pipeline (노티파이 계획·태그), exportUE5Python (에디터 스크립트), exportUE5GAS (C++)
├─ e2e/                       # Playwright 테스트 (app / timeline / inspector / combo-sim / export / project + phase3-*.spec.ts)
├─ scripts/
│  ├─ smoke.cjs               # 헤드리스 스크린샷 스모크
│  └─ screenshots.cjs         # README 스크린샷 생성 (docs/screenshots/)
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
| `EnemyProfile` | HP, 최대 강인도, 강인도 회복/초, 방어력, 공격 주기(초), 공격 피해, 등급, (v2) `patterns[]` |
| `PlayerStats` | 공격력 %, 최대 스태미나, 스태미나 회복/초, 회복 지연(초) |

**v2 필드** (모두 선택 사항):

| 필드 | 내용 |
|---|---|
| `HitboxVolume.attachBone` | `'root'`(기본, 캐릭터 루트 공간) 또는 GLB 본 / 마네킹 소켓 이름. 위치·회전은 그 본 기준 |
| `MoveData.rootMotion[]` | `RootMotionSegment { startFrame, endFrame, forwardMeters, lateralMeters, yawDeg, easing }` — 전진 = 바라보는 방향, 측면 + = 오른쪽, 회전 + = 오른쪽. 현재 방향을 따라 적분, 겹치면 누적 |
| `MoveData.feedbackCues[]` | `FeedbackCue { frame, type: camera_shake / sfx_swing / sfx_impact / vfx_spark, intensity, durationFrames?, pitch? }` |
| `MoveData.ueMontagePath` | 예: `/Game/Combat/Montages/AM_GS_Light1` (없으면 내보내기에서 `/Game/Combat/Montages/AM_<행 이름>`) |
| `EnemyAttackPattern` | `{ name, totalFrames, telegraphStart, activeStart, activeEnd, recoveryEnd, parryStart, parryEnd, unguardable, damage, poiseDamage, motionType, phaseThresholdHpPct? }` — 불변식 `0 ≤ telegraphStart ≤ activeStart ≤ activeEnd ≤ recoveryEnd ≤ totalFrames−1`, `parryStart ≤ parryEnd` |

### Schema v2 & 자동 마이그레이션

현재 프로젝트 스키마는 **`version: 2`** 입니다. `version < 2` 이거나 `version` 이 없는 파일은 v1로 보고 `migrateProjectV1toV2` 로 변환합니다:
모든 기존 값은 그대로 두고 `hitbox.attachBone = 'root'`, `move.rootMotion = []`, `move.feedbackCues = []`, `enemy.patterns = []` 를 채웁니다
(이미 있는 값은 유지, 여러 번 적용해도 같은 결과). v2 파일은 변경 없이 그대로 왕복됩니다.

- **파일 불러오기**(`불러오기` 버튼 / `Ctrl+O`): 성공 토스트와 함께 "스키마 v1 → v2 자동 마이그레이션" 안내 토스트가 뜹니다. 불러오기 자체는 Undo 1단계입니다.
- **자동 저장 데이터**: `localStorage` 키는 예전과 같은 `combatforge3d.project.v1` 이며, 앱 시작 시 같은 경로로 마이그레이션된 뒤 v2로 다시 저장됩니다.
- 더 높은 버전의 파일은 경고 토스트와 함께 알 수 있는 필드만 읽습니다.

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
| `Delete` / `Backspace` | 선택 항목 삭제: 마지막으로 선택한 피드백 큐 / 루트 모션 구간, 그 외에는 선택한 윈도우 (없으면 선택한 히트박스) |
| `Esc` | 선택 해제 · 드래그 중이면 드래그 취소 |
| `Ctrl+Wheel` | 타임라인 확대/축소 |
| `Shift+Click` (◀/▶ 버튼) | 10프레임 이동 |
| 빈 트랙 클릭 / 눈금자 클릭·드래그 | 윈도우 추가 / 프레임 이동(스크럽) |
| Root Motion · Feedback Cues 빈 트랙 클릭 | 루트 모션 구간(12f) / 피드백 큐 추가 |
| 블록 드래그 / 양 끝 드래그 | 이동 / 길이 조절 (루트 모션 구간·큐 포함, 드래그 1회 = Undo 1단계) |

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
| 히트박스 클릭 | 히트박스 선택 (기즈모 표시) |
| `W` / `E` / `R` | 기즈모: 이동 / 회전 / 크기 (Ctrl·Alt 없이, 입력 중 제외) |
| `Esc` | 기즈모 드래그 중: 되돌리기 · 그 외: 선택 해제 (기즈모 분리) |
| 기즈모 핸들 드래그 | 히트박스 변형 (드래그 1회 = Undo 1단계) |
| `.glb` / `.gltf` 파일 끌어다 놓기 | 캐릭터 불러오기 |

### Duel Arena 탭
| 키 / 마우스 | 동작 |
|---|---|
| `J` / 왼쪽 클릭 | 약공격 (Light) |
| `K` / 오른쪽 클릭 | 강공격 (Heavy) |
| `Space` | 회피 (Dodge) |
| `F` / `Shift` | 패리 (Parry) |
| `R` | 전투 리셋 |

한글 IME 상태에서도 물리 키 기준(`KeyJ` 등)으로 동작합니다. Autoplay 중에는 수동 입력이 무시됩니다.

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
| `DefaultGameplayTags.ini` | `Combat.Weapon.*`, `Combat.Move.<Weapon>.<Move>`, `Combat.Input.*`, `Combat.Trait.*`, `Combat.Window.*`, `Combat.Cue.*`, `Combat.Event.Hit`, `Combat.Data.*` 태그 목록 |
| `import_combatforge.py` | (Phase 3) 에디터 Python: DataTable 재임포트 + 몽타주마다 `CF_` 노티파이 트랙 자동 배치 ([아래](#ue5-editor-python--gas-pipeline)) |
| `CombatNotifyStates.h/.cpp` | (Phase 3) `UAnimNotifyState_CombatWindow`(윈도우 동안 루즈 태그), `UAnimNotifyState_CombatHitbox`(소켓 기준 스윕 트레이스, 액터당 1회 적중, `Combat.Event.Hit`), `UAnimNotify_CombatCue`(셰이크/사운드/이벤트) |
| `GA_CombatMove.h/.cpp` | (Phase 3) `UGA_CombatMove : UGameplayAbility` — 몽타주 재생, SetByCaller 스태미나 비용, 적중 시 피해/강인도 GE, 입력 버퍼 + DataTable `NextCombos` 기반 콤보 전환 |

DataTable만 쓰는 경우의 임포트 절차:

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

### UE5 Editor Python + GAS pipeline

UE 5.3+ 기준. 노티파이 시간은 모두 **frame / 60.0 초** (0-based, 상태 노티파이 길이 = `(end − start + 1) / 60`)이며, 몽타주는 모션의 0프레임에서 시작해야 합니다.

1. **플러그인**: Edit › Plugins 에서 *Python Editor Script Plugin*, *Editor Scripting Utilities*, *Gameplay Abilities* 를 켜고 에디터를 재시작합니다.
2. **C++**: `CombatMoveData.h`, `CombatNotifyStates.h/.cpp`, `GA_CombatMove.h/.cpp` 를 `Source/<Module>/` 에 복사하고,
   `<Module>.Build.cs` 에 의존 모듈을 추가한 뒤 컴파일합니다(에디터를 닫고 IDE 빌드 또는 Live Coding).
   ```csharp
   PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "GameplayAbilities", "GameplayTags", "GameplayTasks" });
   ```
3. **태그**: `DefaultGameplayTags.ini` 의 `+GameplayTagList` 줄을 `Config/DefaultGameplayTags.ini` 에 병합합니다 (스크립트와 C++가 쓰는 태그가 모두 들어 있습니다).
4. **DataTable**(최초 1회): Row Structure = `CombatMoveRow`, 경로 `/Game/Combat/Data/DT_CombatMoves` (다른 경로면 스크립트의 `DATA_TABLE_PATH` 수정).
5. **몽타주**: 모션마다 인스펙터의 *UE Montage asset path*, 비어 있으면 `/Game/Combat/Montages/AM_<행 이름>`(예: `AM_Greatsword_Light1`)에 AnimMontage가 있어야 합니다. 없는 몽타주는 경고 후 건너뜁니다.
6. **실행**: `import_combatforge.py` 와 `DT_CombatMoves.json` 을 같은 폴더에 두고, 스크립트의 `CPP_MODULE_NAME` 을 모듈 이름으로 바꾼 뒤
   Output Log 입력창을 *Python* 으로 바꾸고 `py "C:/Path/To/import_combatforge.py"` (또는 Tools › Execute Python Script).
   처음에는 `DRY_RUN = True` 로 바뀔 내용만 확인할 수 있습니다.
7. **결과**: DataTable 재임포트(무기 범위 내보내기에서는 기본 꺼짐) + 각 몽타주에서 이름이 `CF_` 로 시작하는 트랙만 지우고 다시 만듭니다
   (`CF_Win_*` 윈도우, `CF_Hitbox`, `CF_Cue`). 직접 만든 트랙은 건드리지 않으며, 에셋 저장 후 처리/건너뜀/배치 개수를 출력합니다. 출력은 결정론적이라 다시 실행해도 같은 결과입니다.
8. **GAS**: 모션마다 `GA_CombatMove` 블루프린트 자식을 만들어 `MoveTable`(DT_CombatMoves), `MoveRow`(행 이름), `Montage` 를 지정하고 ASC에 부여합니다.
   입력 시 `Combat.Input.Light` 등 게임플레이 이벤트를 보내면 입력 버퍼가 AttackCancel / DodgeCancel 창에서 `NextCombos` 의 다음 어빌리티로 전환합니다.
   스태미나는 `StaminaCostEffect`(SetByCaller `Combat.Data.StaminaCost`), 피해는 `DamageEffect`(`Combat.Data.Damage` / `Combat.Data.Poise`)로 적용합니다.
9. **히트박스 소켓**: `attachBone` 이 `root` 면 소켓 없음(메시 위치 + 액터 회전 기준), 그 외에는 같은 이름의 본/소켓 기준입니다. 허트박스가 Overlap으로 응답하는 전용 트레이스 채널을 권장합니다.
   몽타주를 열어 CF_ 노티파이 위치가 CombatForge 타임라인의 프레임/60초와 같은지 확인하세요(히트박스 노티파이 `bDebugDraw` 로 PIE에서 스윕 형상 표시).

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

---

## Duel Arena rules

`src/features/duel/duelEngine.ts` — 고정 60 Hz 스텝(1 스텝 = 1 프레임). 같은 설정 + 시드 + 입력이면 상태·로그·텔레메트리가 같습니다.

- **기술 세트**: 약공격 = 무기 첫 콤보 루트의 첫 모션(없으면 첫 루트 공격), 강공격 = 그 모션의 `heavy` 링크 대상, 회피 = `dodge` 링크 대상 / 첫 dodge 모션 / 내장 Roll,
  패리 = 이름에 "parry"가 있거나 `parry` 링크가 있는 히트박스 없는 모션, 없으면 내장 Parry.
- **연계**: 모션 재생 중 입력은 `getLinkStartFrame` 부터 해당 캔슬 윈도우가 끝날 때까지 콤보 링크를 따릅니다. 패리 성공 후 공격 입력은 패리 모션의 `parry` 링크(예: Riposte)를 따릅니다.
- **입력 버퍼**: 1칸, 10프레임. 새 입력이 이전 입력을 대체하고, 히트스톱 동안에는 줄지 않습니다.
- **스태미나**: 행동에는 스태미나 > 0 이 필요(0까지 내려갈 수 있음), 회복은 `staminaRegenDelaySec` 후 `staminaRegenPerSec`.
- **패리 판정**(패리 동작이 시작되는 프레임 f 기준): unguardable → 실패, `f < parryStart` → TOO EARLY, `f > parryEnd` → TOO LATE,
  그 외 성공(오프셋 `f − parryStart`, **3프레임 미만이면 PERFECT**). 성공하면 공격이 취소되고 적이 경직(45f / 퍼펙트 75f)하며 최대 강인도의 25% / 50% 피해.
- **회피**: 무적(iframe) 윈도우가 적의 판정과 겹치면 I-FRAME EVADE. 슈퍼아머 윈도우 중 피격은 피해만 받고 경직되지 않습니다(피격 경직 22f).
- **피해**: Balance Sim과 같은 공식(`computeHitDamage`). 적의 윈드업/텔레그래프 중 적중 = COUNTER HIT(강인도 ×1.5), 후딜·경직 중 적중 = PUNISH.
  강인도 붕괴 시 100f 스태거.
- **적 AI**: 접근 → 패턴 공격(판정 시작 전까지 플레이어 추적) → 접근. 패턴은 시드 RNG로 선택하며 HP%가 임계값 이하가 되면 페이즈 2 패턴이 열립니다.

