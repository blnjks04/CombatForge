# CombatForge 3D

혼자 액션 게임을 만드는 개발자가 **근접 전투의 손맛(타격감)을 빠르게 맞추고 직접 느껴 보는** 3D 전투 설계 도구입니다.
모션의 프레임 윈도우(선딜·판정·후딜·캔슬·슈퍼아머·무적)와 히트박스를 3D로 편집하고(직접 불러온 **GLB 캐릭터**의 본/소켓에 붙일 수 있음),
**히트스톱**(공격자/피격자 분리, 정지/슬로, 흔들림), **피격 리액션**(경직·스태거·띄우기·다운, 넉백), **조건부 캔슬**(적중/가드/헛침 시),
**피드백 큐**(카메라 셰이크·효과음·VFX·히트 플래시·화면 플래시·FOV 킥·진동·슬로 모션)를 저작한 뒤, Studio에서 히트스톱이 실제로 걸리는
재생으로 확인하고, 프레임 유불리·히트 확인 창·실제 시간 배지와 **Feel Lab** 체크리스트로 숫자를 점검하고, **Duel Arena**에서
1~3명의 적을 상대로 직접(또는 봇으로) 싸워 봅니다. 콤보 그래프, 밸런스 시뮬레이션, **Unreal Engine 5 / Unity / Godot 4** 내보내기
(UE5는 몽타주 노티파이를 배치하는 **에디터 Python 스크립트**와 **GAS C++** 포함)도 함께 제공합니다.

(Phase 5) 같은 계산 코드를 **AI 에이전트가 화면 없이** 쓸 수 있습니다. MCP 서버로 "대검, 묵직하게, 3타, 마지막 넉다운" 같은 짧은 지시를
받은 에이전트가 무기 등급별 **기준표**, Validator·체크리스트, 그리고 **Unreal 플러그인**이 기록한 엔진 트레이스와의 비교(타이밍과 타격 위치)를 통과할 때까지
스스로 수치를 고치고, 사람은 마지막에 직접 쳐 보고 확인합니다 ([AI 에이전트 파이프라인](#ai-에이전트-파이프라인-mcp--unreal-phase-5)).

브라우저에서만 동작하는 로컬 웹 앱입니다 (서버·계정 없음, MCP 서버는 선택 사항인 별도 Node 프로세스). 프로젝트는 브라우저 `localStorage`에 자동 저장되고,
`.combatforge.json` 파일로 저장/불러오기 할 수 있습니다. 예전(스키마 v1 / v2) 파일은 불러올 때 **자동으로 v3로 마이그레이션**됩니다.

- [5분 만에 첫 타격감 튜닝](#5분-만에-첫-타격감-튜닝)
- [AI 에이전트 파이프라인 (MCP · Unreal)](#ai-에이전트-파이프라인-mcp--unreal-phase-5)
- [Features](#features)
- [Screenshots](#screenshots)
- [Install & Run](#install--run)
- [Project Structure](#project-structure)
- [Data Model](#data-model) · [Schema v3 & migration](#schema-v3--자동-마이그레이션)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Hit-feel Formulas](#hit-feel-formulas) · [Balance Sim Formulas](#balance-sim-formulas) · [Duel Arena rules](#duel-arena-rules)
- [Engine Export: UE5](#unreal-engine-5-datatable-import-guide) ([Python + GAS pipeline](#ue5-editor-python--gas-pipeline), [CombatForge 플러그인](#combatforge-unreal-플러그인-v3-데이터-phase-5)) · [Unity](#unity-scriptableobject-import-guide) · [Godot 4](#godot-4-import-guide)
- [Known Limitations](#known-limitations)

---

## 5분 만에 첫 타격감 튜닝

1. **출발점 고르기**: 툴바의 프리셋에서 **Feel Showcase** 를 불러오거나(모든 v3 기능이 들어 있는 예제 무기), 지금 모션의
   인스펙터 **Feel recipe** 에서 의도(Light tap / Medium hit / Heavy hit / Launcher / Knockdown finisher / Multi-hit)와 강도를 골라
   **Apply** 합니다. 레시피는 히트스톱·리액션·적중/가드/헛침 큐만 바꾸고 프레임·히트박스·피해·링크는 건드리지 않으며, `Ctrl+Z` 한 번으로 되돌아갑니다.
   처음 실행하면 인스펙터에 같은 선택지를 담은 안내(feel hint)가 뜹니다.
2. **히트스톱 재생으로 보기**: 타임라인 위 줄의 **Hitstop on** 을 켠 채 `Space` 로 재생합니다. 맞는 순간 재생 헤드가 멈추고(또는 느려지고)
   `HITSTOP` 칩이 뜨며, 뷰포트의 더미가 정지 → 경직 → 넉백 순서로 반응합니다. 옆의 실제 시간 표시(예: `62f + 9f stop = 1.18s`)가 히트스톱을 포함한 길이입니다.
   끄면 순수 프레임 데이터 재생(1틱 = 1프레임)입니다.
3. **배지 읽기**: 인스펙터 상단 배지에서 **On hit / On block**(프레임 유불리), **Hit confirm**(적중을 보고 다음 입력까지의 창이
   사람 반응 속도 13f 이상이면 OK, 미만이면 TIGHT), **Real time**(히트스톱·슬로 모션 포함), **30fps risk** 를 확인합니다.
   배지 옆 접촉 표시는 이 값이 뷰포트의 실제 3D 판정인지 예측인지 알려 줍니다.
4. **고치기**: Hitstop(공격자/피격자 프레임, freeze/slow, 흔들림) · Hit reaction(경직/가드 경직 프레임, 넉백) 섹션의 숫자나
   선딜·판정·후딜 `−`/`+` 버튼(리플 편집, Shift = ±5f)을 바꾸고 다시 재생합니다. 모든 편집은 Undo 1단계입니다.
5. **Duel에서 확인**: **Duel Arena** 탭에서 Start 후 `J`/`K` 로 직접 쳐 보거나 Autoplay 를 켭니다. 리액션·히트스톱·캔슬 조건이
   그대로 적용되며, 전투 중 데이터를 고치면 *Hot apply* 로 리셋 없이 반영할 수 있습니다.
6. **Lab 체크리스트**: 툴바의 플라스크 버튼으로 **Feel Lab** 을 열고 *Checklist* 탭에서 남은 문제(강공격 히트스톱 0, 헛스윙에도 타격음,
   적중 시 불리, 히트 확인 창 부족 등)를 확인합니다. 항목의 버튼으로 해당 필드로 바로 이동하거나 고칠 수 있습니다.

---

## AI 에이전트 파이프라인 (MCP · Unreal, Phase 5)

AI 에이전트가 화면 없이 이 스튜디오를 다룹니다. **MCP 서버**(`src/mcp`, stdio)가 프로젝트 읽기·쓰기, 분석, Balance Sim, Duel 봇 대전,
Validator·체크리스트, 무기 등급별 **기준표(baseline)**, GLB 모션 분석, Unreal 내보내기·헤드리스 실행, 엔진 트레이스 비교를 도구 46개로 제공하고,
모든 숫자는 웹 UI와 같은 코드에서 나옵니다. 에이전트는 짧은 지시를 받아 `pipeline_gate` 가 세 기준을 모두 통과(`done`)할 때까지 스스로 고칩니다.

1. **기준표**: 각 공격이 역할(opener / followup / heavy / launcher / finisher / multi)에 맞는 목표 범위 안에 있고, 공격 사이 연결이 진짜 콤보이며
   히트스톱이 점점 커집니다. 무기 카테고리가 등급(light / medium / heavy)을 정하고, "묵직하게"·"빠르게" 같은 말은 강도·템포 조정이 됩니다
   ("더 묵직하게", "좀 더 빠르게 해줘" 처럼 말해도 한 단계로 받아들입니다).
   참고 게임의 실측값을 넣어 기준으로 쓸 수도 있습니다.
2. **규칙**: Validator와 Feel Lab 체크리스트가 아무것도 지적하지 않습니다.
3. **엔진**: Unreal의 **CombatForge 플러그인**(GAS 기반, 60 Hz 전투 클럭)이 같은 데이터로 기록한 트레이스를 두 가지로 확인합니다.
   **타이밍**은 접촉 이후의 히트스톱·경직·캔슬·큐가 스튜디오 규칙과 틱 단위로 일치하는지, **배치**는 엔진의 겹침 판정으로 맞은 프레임이
   스튜디오의 지오메트리 예측(더미 위치, 루트 모션, 타깃팅, 넉백으로 밀려나는 더미)과 같고 루트의 모든 타격이 실제로 닿는지입니다.
   둘 다 통과해야 엔진 기준을 통과합니다.

그다음 사람이 직접 쳐 보고(`readyForPerson`), 말로 피드백하면 에이전트가 수치 조정으로 옮겨 다시 반복합니다. 사람은 Feel Lab의 **Baseline** 탭과
Export 탭의 **Engine check** 에서 에이전트가 본 숫자를 그대로 봅니다.

### 에이전트 연결

```bash
npm install
npm run mcp:build            # dist-mcp/server.mjs (의존성까지 묶은 단일 파일, Node 20+)
node scripts/mcp-smoke.mjs   # (선택) 서버를 띄워 도구 수(46개)와 편집·분석·검증·Duel·저장 한 바퀴를 확인
```

저장소 루트의 `.mcp.json` 이 서버를 `combatforge` 로 등록합니다(`node dist-mcp/server.mjs`, 저장소 루트에서 실행). 저장소 루트에서 MCP 클라이언트를
열면 그대로 연결되고, 다른 클라이언트에는 같은 명령을 stdio 서버로 등록합니다. 코드가 바뀌면 `npm run mcp:build` 를 다시 실행하세요.
서버는 프로젝트 하나를 메모리에 들고(`blank_project` 로 시작), 편집 호출 하나가 Undo 1단계이며, 상대 경로는 서버 작업 폴더 기준입니다.
`project_save` 로 저장한 파일은 웹 앱에서 그대로 열립니다.

### 가장 짧은 루프

```text
project_new {preset: "blank_project"}
weapon_edit {action: "create", fields: {name: "Greatsword", category: "greatsword"}, emptyMoves: true}
baseline_plan {hits: 3, ending: "knockdown"}           → 타격마다 역할, 레시피, 목표 범위, 제안 값
move_create ×3 → move_recipe → move_link {action: "add", sourceMoveId, targetMoveId, condition: "on_hit"} ×2
route_edit {action: "create", moveIds}
pipeline_gate {brief: {hits: 3, ending: "knockdown"}}   → nextStage 의 nextActions 를 모두 적용(apply = 그대로 실행할 도구 호출)
pipeline_gate …                                         → criteria.baseline.pass 와 criteria.rules.pass 가 될 때까지 반복
                                                          (엔진 단계가 리치 수정으로 시작하면 그 apply 도 적용: 스튜디오 판정으로도 칼이 더미에 닿지 않는 경우)
ue_install_plugin {project: "<.uproject>"}              → 플러그인 설치 후 <Project>Editor 를 한 번 빌드 (아래 "Unreal에서 확인하기")
trace_scenario_from_route {routeId, contacts: "geometry", outPath: "route.cfscenario.json"}
ue_run_scenario {project: "<.uproject>", scenarioPath: "route.cfscenario.json"}   → Unreal 헤드리스 실행, 트레이스 + 비교
pipeline_gate {traces: [{tracePath, scenarioPath: "route.cfscenario.json"}]}      → 타이밍 + 배치 확인, done / readyForPerson
project_save {path: "out/greatsword.combatforge.json"}
```

GLB가 있으면 `motion_inspect` → `motion_analyze_clip`(루트 모션 추출 + 휘두름 구간 제안) → `motion_apply_clip` 으로 클립 길이에 모션을 맞춘 뒤
같은 루프를 돕니다. `ue_run_scenario {project, routeId}` 는 접촉을 예측 프레임에 강제로 넣는 실행이라 타이밍만 확인합니다
(`pipeline_gate {traces: [{tracePath, routeId}]}` 의 결과는 `timing_only`, 아직 done 아님). 엔진도 스튜디오도 어떤 타격이 닿지 않는다고 하면
`misses` 이고 게이트가 히트박스를 앞으로 옮기는 리치 수정을 바로 실행할 호출로 줍니다. 엔진 기록이 예측과 다르면(`mismatch`,
`placement_mismatch`) 플러그인 / 내보내기 문제이지 튜닝 문제가 아니므로, 데이터를 고쳐 맞추지 않습니다.

이 루프 전체(GLB 세 클립에서 모션 가져오기, 게이트 반복, 리치 수정, 강제 실행 = `timing_only`, 지오메트리 실행 = done, 일부러 칼을 뒤로 뺀 헛침,
"더 묵직하게" 피드백 → `baseline_assign` + `pipeline_apply_plan` → `ue_write_data` 로 다시 내보내고 재실행, 이전 트레이스는 `stale`)를
`node scripts/pipeline-e2e.mjs --project <.uproject>` 가 MCP 도구만으로 그대로 실행합니다(먼저 `npm run mcp:build`). `--project` 없이 실행하면
Unreal 단계는 건너뛰고 스튜디오 예측 트레이스로 엔진 기준을 대신 확인하며(`readyForPerson` 은 false), 그렇게 했다고 출력합니다.

### Unreal에서 확인하기

1. `ue_install_plugin {project: "<.uproject 또는 폴더>"}`: 플러그인 소스를 `Plugins/CombatForge` 에 복사하고 GameplayAbilities와 함께 켠 뒤,
   현재 데이터(`CombatForgeData.cfue`)를 쓰고 Project Settings › Plugins › CombatForge › Data File Path 를 그 파일로 맞춥니다.
   (직접 하려면 `unreal/CombatForge` 를 복사하고 같은 설정을 하면 됩니다.)
2. 프로젝트를 C++로 빌드합니다: `"<UE>/Engine/Build/BatchFiles/Build.bat" <Project>Editor Win64 Development -Project=<.uproject> -WaitMutex -NoHotReload`.
   플러그인을 설치·갱신한 뒤에는 다시 빌드하고(바뀐 것이 없으면 금방 끝납니다), 데이터만 바뀐 경우에는 빌드할 필요가 없습니다.
   UE 5.3 이상 대상이며 5.7에서 빌드·실행을 확인했습니다.
3. 헤드리스 확인(에이전트): 위 루프처럼 `trace_scenario_from_route {routeId, contacts: "geometry", outPath}` → `ue_run_scenario {project, scenarioPath}`
   → `pipeline_gate {traces: [{tracePath, scenarioPath}]}`. `ue_run_scenario` 는 세션의 현재 데이터를 그때 컴파일해 실행하므로 다시 내보낼 필요가 없습니다.
   지오메트리 실행에서 타격이 닿지 않아 다음 링크로 넘어가지 못하면 거기서 멈추고 `chainBroken: true` 와 그때까지의 트레이스를 돌려줍니다.
4. 직접 쳐 보기: 레벨에 `ACFTrainingFighter` 두 개를 약 1.6 m 떨어뜨려 마주 보게 두고(FighterId `player` / Kind Player, `dummy` / Kind Dummy) Play 한 뒤,
   `Combat.Event.StartMove` 를 보내거나 레벨 블루프린트에서 `TriggerMove("<moveId>")` 를 호출합니다. 아트 없이도 정지·흔들림·플래시·넉백·카메라가
   스튜디오와 같은 타이밍으로 나옵니다. 몽타주는 선택입니다(데이터의 경로에 만들고 `combatforge_montages.run()`).
5. 에디터가 떠 있는 동안 `ue_write_data` 로 같은 파일을 다시 쓰면 동작과 동작 사이에 자동으로 다시 읽습니다(핫 리로드).

자세한 내용: 에이전트용 단계별 안내 [docs/AI_PIPELINE.md](docs/AI_PIPELINE.md) · 플러그인 [unreal/README.md](unreal/README.md) ·
레퍼런스(도구 목록, 기준표, 트레이스 형식과 규칙, 게이트 정의, 한계) [docs/ARCHITECTURE.md §12](docs/ARCHITECTURE.md#12-phase-5-ai-agent-pipeline--reference).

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
  **Fit move to clip**(모션 총 프레임을 클립 길이에 맞춤, Undo 1단계), 언로드. 모델 파일은 프로젝트에 저장되지 않으며,
  마지막으로 불러온 파일만 브라우저 IndexedDB에 캐시되어 다음 실행 때 자동으로 다시 열립니다(Phase 4). 모션마다 *Clip binding* 으로 쓸 클립을 고를 수 있습니다.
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

#### 히트스톱 재생 · 타격감 저작 (Phase 4)
- **히트스톱 재생**: 재생은 실제 60Hz 틱으로 진행되며, 접촉 순간 공격자는 히트스톱 동안 멈추거나(freeze) 느려지고(slow),
  피격자(더미)는 자기 히트스톱 → 경직(hitstun / 가드 시 blockstun) → 넉백·띄우기·다운 순서로 반응합니다. `slow_mo` 큐는 전체를 느리게 합니다.
  타임라인 위 줄: **Hitstop on/off**(끄면 순수 프레임 재생), 상태 칩(`HITSTOP` / `HITSTOP · SLOW` / `SLOW-MO ×0.30`), 실제 시간 표시(`62f + 9f stop + 12f slow = 1.38s`),
  **Preview 60 / 30 / 20 fps** 와 프레임 드랍 %, 진동 표시. 스크럽(눈금자·프레임 스텝)은 히트스톱 없이 모션 프레임 단위입니다.
- **새 피드백 큐**: `hit_flash`(피격자 번쩍임, 색), `screen_flash`(화면 플래시), `fov_kick`(FOV 순간 변화, °), `rumble`(게임패드 진동 + 화면 표시),
  `slow_mo`(전체 시간 배율). 모든 큐는 **트리거**(frame / on_hit / on_block / on_whiff), **지연**(접촉 기준 프레임), 히트박스 필터를 가질 수 있습니다.
  적중·가드·헛침 큐는 타임라인에 접촉 프레임 기준 ▼ ■ ○ 마커로 그려지고, 끌면 지연이 바뀝니다.
- **타임라인 트랙**: Move Cancel / Jump Cancel 윈도우(캔슬 윈도우에는 조건 배지 `HIT` / `BLK` / `WHF`), **Anim Speed**(구간별 재생 속도),
  **Hurtbox Win.**(저자세 등 허트박스 축소 구간), 차지·추적·워프 마커, 무기 끝 속도 그래프, A/B 스냅샷 고스트 윤곽.
- **리플 편집**: 윈도우·히트박스·구간 끝을 `Alt`+드래그하면 뒤쪽 데이터가 함께 밀리고 당겨집니다. 하단 선택 줄과 인스펙터의
  Startup / Active / Recovery `−`/`+` 버튼은 페이즈 길이를 1f(`Shift` = 5f)씩 리플로 바꿉니다.
- **총 프레임 편집은 데이터를 잃지 않습니다**: 입력·슬라이더 한 번의 편집 동안 항상 편집 시작 시점의 모션에서 다시 계산하므로
  62 → 8 → 80 처럼 줄였다 늘려도 윈도우·히트박스·구간이 복원됩니다. Enter / 포커스 이탈 / 손을 뗄 때 확정(Undo 1단계), `Esc` 는 원래 값으로.
- **인스펙터 v3 섹션**: Hitstop(공격자 / 피격자 프레임, freeze / slow, 슬로 배율, 피격자·공격자 흔들림, *legacy* 로 되돌리기),
  Hit reaction(none / flinch / stagger / launch / knockdown, 경직·가드 경직, 넉백 거리·프레임·이징, 띄우기 높이, 가드 스태미나 피해),
  Input(모션별 입력 버퍼, 차지), Targeting(회전 속도, 추적 끝 프레임, 모션 워프), Hurtbox windows, Anim speed, Clip binding,
  Hurtboxes(플레이어 몸 / 선택한 적, 약점 배율), 프레임 윈도우의 캔슬 조건.
- **요약 배지**: On hit / On block 유불리, Hit confirm(OK / TIGHT), Real time(히트스톱·슬로 포함 틱), 30fps risk, 입력 버퍼,
  그리고 접촉 기준(뷰포트 3D 판정 또는 예측). 공식은 [Hit-feel Formulas](#hit-feel-formulas).
- **Feel recipe**: Light tap · Medium hit · Heavy hit · Launcher · Knockdown finisher · Multi-hit 중 하나를 강도 50~150%로 적용합니다.
  히트스톱·리액션(적중 시 유리하도록 경직을 맞춤)과 적중/가드/헛침 큐를 한 번에 쓰고(Undo 1단계), 미리보기로 바뀔 내용을 보여 줍니다.
  레시피가 만든 큐만 다음 적용 때 교체되고, 직접 만든 큐는 남습니다(프레임 트리거 타격 큐는 on_hit 으로 바뀜).
- **뷰포트**: 더미 반응(정지 흔들림, 경직 포즈, 넉백, 띄우기, 다운, Lab 가드 더미의 가드 자세 + 가드 경직, 히트 플래시), 공격자 흔들림,
  FOV 킥, 화면 플래시, 허트박스 표시(Lab · Display)와 기즈모 편집, 약점 배율 팝업, Lab 더미 거리·좌우 위치, 추적·워프 적용,
  30 / 20fps에서 놓치는 판정 경고, 첫 반응 프레임 + 입력 지연 HUD.

### Feel Lab (툴바 플라스크 버튼, Phase 4)
오른쪽 서랍. `Esc` 로 닫습니다. 설정은 브라우저에 저장되며 프로젝트 파일에는 들어가지 않습니다(Feel 배율 제외).
- **Conditions**: 미리보기 fps(60 / 30 / 20), 프레임 드랍 %, 입력 지연(프레임), 스윕 판정, 히트스톱 재생, 사람 반응 속도(히트 확인 기준, 기본 13f).
- **Dummy**: Studio 더미 거리·좌우 위치, 행동(idle / **guard**: 접촉이 가드로 처리되어 blockstun·on_block 조건을 시험).
- **Duel**: 적 수(1~3), 수동 적, 무한 HP, Hot apply.
- **Display**: 허트박스, 무기 끝 속도 그래프, A/B 고스트.
- **Feel**: 프로젝트 전체 피드백 배율(흔들림·플래시·히트스톱·진동·슬로 모션, Undo 가능)과 **Comfort** 프리셋(흔들림 0.35, 플래시 0.25, 슬로 모션 0).
- **A/B**: 현재 모션 스냅샷 저장·이름 변경·삭제, 비교(타임라인 고스트 + 바뀐 숫자 표), A ⇄ B 교체(Undo 1단계).
- **Batch**: 무기·모션 타입·이름으로 모션을 골라 선딜/판정/후딜·히트스톱·피해·스태미나·입력 버퍼·경직을 delta / set / % 로 바꾸거나
  레시피를 일괄 적용. 미리보기 후 **한 번의 Undo 단계**로 적용합니다.
- **Checklist**: 현재 모션의 손맛 문제 13가지 규칙(강공격 히트스톱 0, 프레임 트리거 타격 큐, 피드백 큐 없음, 접촉 전 캔슬, 후딜 캔슬 불가,
  30fps에서 너무 짧은 판정, 히트 확인 창 부족, 적중 시 불리, 리액션 없음, 긴 선딜에 예비 동작 없음, 약공격에 긴 히트스톱,
  모든 공격이 같은 히트스톱, 첫 3f 안에 반응 없음)과 바로 고치기 / 이동 버튼.
- (Phase 5) **Baseline**: 현재 모션(과 선택한 콤보 루트)을 무기의 기준표와 비교한 판정·지표 표, 프로필·강도·템포·역할 선택(Undo 가능),
  그리고 MCP `pipeline_gate` 와 같은 숫자의 **Gate**(세 기준, 엔진 단위별 타이밍·배치 상태, 배치 검증이 다루지 않는 항목(Not judged), 다음 단계와 할 일).
  여기서는 트레이스를 넣지 않으므로 엔진 기준은 통과하지 않지만, 스튜디오 판정으로 칼이 닿지 않는 타격의 리치 수정은 여기서도 보입니다.

### Combo Graph 탭
- 활성 무기의 모션을 노드로, 콤보 링크를 입력(Light / Heavy / Dodge / Jump / Parry)별 색상의 엣지로 표시합니다.
- 노드 핸들을 끌어 링크 생성(선택한 입력으로), 엣지 클릭으로 입력·캔슬 프레임 편집, Delete로 삭제.
- 노드 더블클릭 → Studio에서 편집. Auto layout(루트에서 BFS 계층 배치), Fit, 미니맵.
- **콤보 루트 편집기**: 이름 있는 연계(예: `Light 1-2-3`)를 만들고 단계 추가/정렬, 총 시간·피해·스태미나·누적 강인도와 단계별 표를 표시합니다.
- (Phase 4) 링크 편집기에 **조건**(always / on_hit / on_block / on_whiff), **블렌드 프레임**(시각 전용), **방향 입력**이 추가되었고,
  엣지에 조건과 링크 분류가 표시됩니다. 루트 패널은 단계마다 **TRUE**(진짜 콤보) / **GAP nf**(상대가 n틱 행동 가능) /
  **MOVE**(회피·스텝처럼 판정이 없는 쪽이 있는 이동 링크) / **UNREACH**(조건상 불가) / **?**(리액션 미지정)를 보여 주고,
  히트스톱을 포함한 실제 시간을 합산합니다.

### Balance Sim 탭
- 무기 × 루트 × 적 조합으로 결정론적(프레임 단위) 결투를 10/20/30초 시뮬레이션합니다.
- KPI 카드: **DPS**, **TTK**(처치 시간), **스태미나 고갈 시점**, **강인도 붕괴**(첫 붕괴 시간·횟수), **회피 안전도**.
- 차트: 전투 타임라인(누적 피해 / 적 HP / 강인도 / 스태미나), 무기 비교(DPS·TTK, 막대 클릭으로 무기 전환),
  스케일링(공격력 → DPS/TTK, 최대 스태미나 → 지속 DPS/고갈 시간), 모션 효율 표(정렬 가능).
- 적 프로필·플레이어 스탯 편집, 스태미나 회복 규칙(Soulslike / Literal) 전환.
- (Phase 4) **Count hitstop** 을 켜면 기존 DPS 옆에 **Real DPS**(히트스톱·슬로 모션을 실제 시간으로 계산), **Real TTK**, **Hitstop cost**
  (= 1 − Real DPS / DPS)가 표시됩니다. 루트 단계 분류 칩(TRUE COMBO / GAP / MOVE / 적중 필요 / 헛침 전용)과 가장 긴 확정 콤보,
  가드 비율, 차지 단계(0 / 50 / 100%), 히트스톱 프레임 → Real DPS·유불리·히트 확인 스케일링 차트, 모션 표의 유불리·Real·30fps 열,
  공식 설명 팝오버(*Formulas*)가 추가되었습니다.

### Duel Arena 탭 (Phase 3, Phase 4 확장)
- 선택한 무기(플레이어)와 적이 3D 원형 아레나에서 실시간으로 싸웁니다. 고정 60 스텝/초 결정론적 엔진(같은 시드 + 같은 입력 = 같은 결과).
- **조작**: `J`/좌클릭 약공격, `K`/우클릭 강공격, `Space` 회피, `F`/`Shift` 패리, `R` 리셋, (Phase 4) `L` 누르고 있기 가드, `I` 점프,
  `W A S D` 이동·방향 입력, `Q` 다음 타깃, `J`/`K` 누르고 있기 차지, 표준 게임패드. 입력은 모션별 입력 버퍼(지정하지 않으면 10프레임)에 남았다가
  캔슬 윈도우나 콤보 링크(`nextCombos`) 시점에 전환됩니다. 무기에 회피·패리 모션이 없으면 내장 기본 동작을 씁니다.
- **컨트롤 바**: Start / Pause / Resume(종료 후 Restart), Reset, 일시정지 중 1프레임 스텝, **Autoplay**(봇이 패리·회피·응징, Accuracy 슬라이더),
  속도 0.25× ~ 4×, 시드. 전투 중 데이터를 고치면 "Data changed — reset to apply" 배지가 뜨고, **Hot apply** 를 켜 두면
  가능한 경우 리셋 없이 바로 반영됩니다("Hot applied @f…").
- (Phase 4) **v3 데이터 반영**: 공격자 / 피격자 히트스톱(정지·슬로), 적의 피격 리액션(경직이 공격을 끊음 — 공격 중 flinch 는 강인도가 남아 있으면
  버팀, stagger / launch / knockdown 은 항상 끊음), 넉백·띄우기·다운, 캔슬 조건, Move / Jump Cancel, 차지, 방향 링크, 추적·모션 워프,
  허트박스(저자세 회피, 약점), **가드**(`player.guard`: 가드 경직, 스태미나 피해, 칩 데미지, 가드 브레이크), 적 패턴의 추적 종료·회전 속도·
  히트스톱·플레이어 경직·넉백. **적 1~3명**(공격 토큰으로 한 번에 한 명만 공격, 모두 쓰러져야 종료), 훈련 옵션(수동 적, 무한 HP, 가드하는 적,
  동시 공격), Lab 조건(입력 지연, fps·프레임 드랍, 스윕). HUD에 가드·피격 상태, 히트스톱, 차지 바, 적 목록, 콤보 카운터가 추가되었습니다.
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
- (Phase 4) **v3 규칙 17개**: 값 범위(`FEEL_VALUE_OUT_OF_RANGE`), 동작 밖 구간, Anim Speed 겹침, 없는 히트박스를 가리키는 큐,
  충족 불가 조건, 접촉 전 적중 캔슬, 선딜 밖 차지 프레임, 추적/워프 순서, 적중 시 불리(`MINUS_ON_HIT`), 히트 확인 창 부족,
  30fps에서 판정 누락, 헛스윙에도 타격 큐, 강공격 히트스톱 0, 가드 설정 범위, 허트박스 오류·배율 클램프, 적 패턴 판정 중 추적.
  카테고리 필터가 있고, 항목을 누르면 해당 모션의 **그 필드**로 이동합니다. v3 필드를 쓰지 않는 프로젝트는 예전과 똑같은 결과를 받습니다.
- **Engine Export**: UE5 / Unity / Godot 4 대상 파일을 미리보기(구문 강조)하고 복사, 개별 다운로드, 전체 다운로드.
  범위: 전체 무기 또는 활성 무기. 각 엔진의 임포트 가이드가 패널 하단에 표시됩니다.
  UE5 대상에는 기존 4개 파일 뒤에 `import_combatforge.py`(에디터 Python), `CombatNotifyStates.h/.cpp`, `GA_CombatMove.h/.cpp`(GAS)가 추가됩니다.
  (Phase 5) 그 뒤에 **v3 손맛 데이터 전체**를 담은 `CombatForgeData.cfue`, 콤보 루트별 `Scenarios/*.cfscenario.json`(접촉 강제: 타이밍 확인용), 플러그인 소스
  `Plugins/CombatForge/**` 가 붙습니다 ([CombatForge 플러그인](#combatforge-unreal-플러그인-v3-데이터-phase-5)). Unity / Godot 출력은 v3 필드를 아직 내보내지 않습니다.
- (Phase 5) **Engine check**: Unreal 플러그인이 기록한 트레이스(`.cftrace.jsonl`)를 불러와 스튜디오 예측과 틱 단위로 비교합니다
  (PASS / FAIL, 오래된 데이터 감지(exportId), 접촉 차이, 검사 표). MCP `trace_compare` 와 같은 보고서입니다. 기대 exportId 는 현재 프로젝트 값으로
  미리 채워지고(직접 입력하기 전까지 프로젝트를 따라가며, 비우면 검사하지 않음), 시나리오는 받지 않으므로 배치(칼이 닿는지)는 판정하지 않습니다.

### 공통
- 모든 편집은 **Undo / Redo** (드래그·슬라이더·기즈모 연속 입력은 한 단계로 합쳐짐).
- **스키마 v3 + 자동 마이그레이션**: v1 / v2 파일(또는 버전 필드 없는 파일)과 예전 `localStorage` 데이터는 불러올 때 v3로 변환되며,
  파일을 열었을 때는 "스키마 v2 → v3 자동 마이그레이션" 같은 안내 토스트가 뜹니다 ([자세히](#schema-v3--자동-마이그레이션)).
  자동 저장 데이터를 읽을 수 없으면 원본을 백업하고 경고 토스트와 함께 샘플로 시작합니다.
- 프리셋: `Soulslike Sample`(대검·카타나·쌍단검 + 적 4종, 기본), 무기별 단독 프리셋, **`Feel Showcase`**(Phase 4: 모든 v3 기능을 쓴
  `Showcase Longsword` 1자루 + 전용 적 2종(Gate Knight, Hollow Brute) + 기본 적 4종. 진짜 콤보·의도된 GAP·가드 시 불리 등을 검증한 예제), `Blank Project`.
- 저장·불러오기·프리셋·복사·다운로드 결과를 토스트로 알리고, 오류는 오류 토스트로 표시합니다.
- 패널 단위 **에러 바운더리**: 한 패널이 오류로 멈춰도 앱 전체가 빈 화면이 되지 않습니다
  (오류 메시지, *Retry*, *Reset project to sample* 제공).
- `?` 키 또는 툴바의 키보드 버튼으로 **단축키 도움말**을 엽니다.
- (Phase 4) **접근성·작은 화면**: 메인 탭은 `tablist` / `tab` 역할(화살표·Home·End로 이동), 패널 제목, 이름 있는 버튼·입력란, 서랍·대화상자 포커스 관리.
  1280px 미만에서는 툴바가 아이콘 위주로 줄고, Studio의 왼쪽 목록·인스펙터를 splitter 위 ‹ / › 버튼으로 숨길 수 있습니다. 최소 폭은 1024px 입니다.

---

## Screenshots

모든 스크린샷은 1600×960, 기본 프리셋(`Soulslike Sample`)입니다. 스크린샷은 Phase 3 시점 화면이라 Phase 4의 히트스톱 재생 줄·새 인스펙터 섹션·Feel Lab 은 아직 담겨 있지 않습니다. `node scripts/screenshots.cjs <url>` 로 다시 만들 수 있습니다 ([Install & Run](#install--run)).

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

# MCP 서버 (Phase 5)
npm run mcp:build    # dist-mcp/server.mjs 빌드
npm run mcp          # stdio로 실행 (보통은 MCP 클라이언트가 .mcp.json 으로 실행)
node scripts/mcp-smoke.mjs   # 빌드된 서버 스모크 테스트 (도구 46개 확인)
node scripts/pipeline-e2e.mjs --project <.uproject>   # 파이프라인 전체를 MCP로 실행 (Unreal 프로젝트가 없으면 엔진 단계는 대체 확인)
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

**테스트 현황** (Phase 4 기준): 단위 테스트 **1137개 + 1 skip(디버그 덤프) / 97 파일** (Vitest), E2E **53개** (Phase 3까지 29 + Phase 4 24) (Playwright)
— E2E는 기존 흐름(Studio·타임라인·인스펙터·콤보·Balance Sim·내보내기·프로젝트 I/O, Phase 3 Duel / 루트 모션·큐 / UE5 / GLB)에 더해
Phase 4의 히트스톱 재생, 레시피, Feel Lab, 총 프레임 편집, v2 → v3 마이그레이션·손상된 자동 저장, Real DPS·링크 분류, v3 Validator,
1–3명 Duel, 접근성 스모크를 실제 브라우저에서 확인하며, 실행 중 `pageerror` / `console.error`가 하나라도 나오면 실패합니다.

```bash
npx vitest run src/lib                                  # 손맛 공용 라이브러리만 (feelTimeline, frameAdvantage, …)
npx vitest run src/test/frameRules.crosscheck.test.ts   # 유불리 = 재생 타임라인 = Duel 교차 검증
npx playwright test e2e/phase4-                         # Phase 4 E2E만 (파일 이름 필터)
E2E_BASE_URL=http://localhost:5173 npx playwright test  # 이미 떠 있는 서버(예: dev 서버)를 대상으로 실행
```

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
│  ├─ store/
│  │  ├─ useCombatStore.ts    # Zustand + immer 스토어 (Undo/Redo, 배치, 자동 저장, v3 액션)
│  │  ├─ useLabStore.ts       # Feel Lab 설정 (localStorage, Undo 없음, 프로젝트 밖)
│  │  ├─ usePlaybackFx.ts     # 재생 중 틱마다 게시되는 표현 상태 (히트스톱·피격자·카메라)
│  │  └─ studioBridge.ts      # 뷰포트의 3D 접촉·무기 끝 속도·반응 프레임 제공자
│  ├─ lib/                    # combatMath(피해·루트 계산), constants, factories, projectIO(v1/v2 → v3 마이그레이션), notify, download
│  │                          #   손맛 공용(Phase 4): hitFeel, feelTimeline(재생 타임라인·실제 시간), frameAdvantage(유불리·히트 확인·링크 분류),
│  │                          #   phaseEdit(리플·총 프레임), animWarp, tickRate, batchEdit, targeting, hurtbox, feelDefaults
│  │                          #   Phase 5: baseline/(기준표·평가·계획·참고값), motion/(헤드리스 GLB·루트 모션 추출·휘두름 분석),
│  │                          #   engineTrace/(트레이스·시나리오 형식, 예측, 비교), pipeline/(게이트·다음 할 일)
│  ├─ mcp/                    # (Phase 5) MCP 서버: server, session, instructions, toolkit, tools/*.ts (도구 46개)
│  ├─ data/presets/           # 샘플 프리셋 (대검·카타나·쌍단검 + 데모 루트 모션/큐, 적 + 공격 패턴, Feel Showcase)
│  ├─ components/
│  │  ├─ layout/              # Toolbar, StudioLayout(리사이즈 레이아웃), WeaponMoveList
│  │  └─ ui/                  # NumberField, Splitter, ErrorBoundary, ShortcutHelp, useHelpHotkey, Toaster
│  ├─ test/                   # 교차 기능 단위 테스트 (스토어 히스토리, 마이그레이션 부트 경로, 루트 모션 속성, UE5 파이프라인 교차 검증, 듀얼 상태 기계 …)
│  └─ features/
│     ├─ timeline/            # 타임라인 + 전역 단축키(useTimelineHotkeys) + 재생 클럭(usePlaybackClock: 히트스톱 재생)
│     │                       #   FeelTracks.tsx (Root Motion / Feedback Cues 트랙), ExtraTracks.tsx (Anim Speed / Hurtbox Win. / 마커 / 속도 그래프),
│     │                       #   PlaybackControls.tsx (Hitstop 토글·실제 시간·fps), selectionFocus.ts (Delete 대상)
│     ├─ viewport3d/          # react-three-fiber 씬, HUD, 카메라 프리셋, 충돌 판정
│     │                       #   modelLoader / gltfImport / modelStore / sampleRig (GLB), proceduralSockets / attachSampler (본·소켓),
│     │                       #   gizmoMath / useGizmoHotkeys / scene/HitboxGizmo (기즈모), RootMotionRuler, scene/CharacterRoot / CameraShakeRig
│     ├─ feel/                # rootMotion(적분), cameraShake, audioSynth(Web Audio SFX), cuePreview
│     ├─ inspector/           # 인스펙터 섹션 (+ FeelSections: 루트 모션·큐 편집기, HitboxSection: Attach bone,
│     │                       #   MoveFeelSections: 히트스톱·리액션·입력·타깃팅…, RecipeSection + feelRecipes, SummaryBadges, TotalFramesField)
│     ├─ lab/                 # Feel Lab 서랍: 조건·더미·Duel·표시·Feel 배율·A/B·일괄 편집·체크리스트·(Phase 5) Baseline + Gate
│     ├─ combos/              # 콤보 그래프(@xyflow/react) + 루트 패널
│     ├─ simulator/           # 밸런스 시뮬레이션 엔진 + 차트(Recharts) + simFeel(Real DPS, 루트 분류)
│     ├─ duel/                # Duel Arena: duelEngine(결정론 엔진) / duelBot / duelRuntime / duelFeel, 3D 씬, HUD, 로그, 텔레메트리, 패턴 편집기
│     ├─ enginecheck/         # (Phase 5) Export 탭의 Engine check 패널 (트레이스 비교)
│     └─ exporters/           # Validator + UE5/Unity/Godot 내보내기 + 임포트 가이드
│                             #   exportUE5Pipeline (노티파이 계획·태그), exportUE5Python (에디터 스크립트), exportUE5GAS (C++)
│                             #   (Phase 5) ueData (combatforge.ue.v1 + exportId), exportUE5Compiled, uePluginBundle (생성 파일)
├─ unreal/                    # (Phase 5) CombatForge UE 플러그인, HostProject, 골든 트레이스(Fixtures), sync-plugin-bundle 도구
├─ e2e/                       # Playwright 테스트 (app / timeline / inspector / combo-sim / export / project + phase3-*.spec.ts + phase4-*.spec.ts)
├─ scripts/
│  ├─ smoke.cjs               # 헤드리스 스크린샷 스모크
│  ├─ screenshots.cjs         # README 스크린샷 생성 (docs/screenshots/)
│  ├─ mcp-smoke.mjs           # (Phase 5) 빌드된 MCP 서버 스모크 테스트
│  └─ pipeline-e2e.mjs        # (Phase 5) AI 파이프라인 전체를 MCP로 실행하는 회귀 확인 (Unreal 선택)
└─ docs/                      # ARCHITECTURE.md (계약·testid, §11 = v3 데이터·타이밍 규칙, §12 = Phase 5 AI 파이프라인 레퍼런스),
                              #   AI_PIPELINE.md (에이전트용 안내), intent/, phase5-contract.md (기록), screenshots/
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
| `FrameWindow` | `type`(startup / active / recovery / dodge_cancel / attack_cancel / hyper_armor / iframe / (v3) move_cancel / jump_cancel), `startFrame`, `endFrame`, (v3) `condition` |
| `HitboxVolume` | `shape`(sphere / capsule / box), `position`, `rotation`(deg), `scale`, 시작·끝 프레임, 피해·강인도 배율 |
| `ComboLink` | **출발 모션**의 `nextCombos`에 저장: `targetMoveId`, `input`, 선택적 `cancelFrame`, (v3) `condition`, `blendFrames`, `direction` |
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

**v3 필드** (Phase 4, 모두 선택 사항 — **필드가 없으면 예전 동작과 완전히 같습니다**):

| 필드 | 내용 (없을 때) |
|---|---|
| `MoveData.hitstop` | `{ attackerFrames, victimFrames, mode: freeze / slow, slowScale, shakeAmplitude, attackerShakeAmplitude }` (없으면 양쪽 모두 `hitstopFrames`, freeze, 흔들림 없음) |
| `MoveData.hitReaction` | `{ type: none / flinch / stagger / launch / knockdown, hitstunFrames, blockstunFrames, knockbackMeters, knockbackFrames, knockbackEasing, launchHeightMeters, guardStaminaDamage }` (없으면 경직 없음, 유불리는 "—") |
| `MoveData.animSpeed[]` · `clipBinding` | 구간별 재생 속도(0.1–4) · GLB 클립 이름 + 시작 시간 (없으면 시간 = 프레임 / 60) |
| `MoveData.charge` | `{ holdFrame, maxHoldFrames, damageScaleMax, poiseScaleMax, staminaPerSec }` |
| `MoveData.inputBufferFrames` | 0–30 (없으면 10) |
| `MoveData.targeting` | `{ turnRateDegPerSec, trackUntilFrame, warp?: { startFrame, endFrame, maxMeters, stopDistance } }` |
| `MoveData.hurtboxWindows[]` | `{ startFrame, endFrame, heightScale, radiusScale }` — 저자세 등 |
| `FeedbackCue` | 새 타입 `rumble` / `hit_flash` / `screen_flash` / `fov_kick` / `slow_mo`, `trigger`(frame / on_hit / on_block / on_whiff), `delayFrames`, `hitboxId`, `timeScale`, `fovDeg`, `color` |
| `EnemyProfile.hurtboxes[]` · `CombatProject.playerHurtboxes[]` | 허트박스(약점은 `damageMultiplier`) (없으면 기본 몸 캡슐 1개 = 예전 더미 캡슐) |
| `EnemyAttackPattern` | `trackUntilFrame`, `turnRateDegPerSec`, `hitstopFrames`, `playerHitstunFrames`, `playerBlockstunFrames`, `guardStaminaDamage`, `knockbackMeters` |
| `PlayerStats.guard` | `{ stabilityPct, chipDamagePct, startupFrames }` (없으면 가드 없음) |
| `CombatProject.feelOptions` | `{ shakeScale, flashScale, hitstopScale, rumbleScale, slowMoScale }` 0–2 (없으면 모두 1) |

**Phase 5 필드** (모두 선택 사항, 스키마는 그대로 v3 — **필드가 없으면 예전과 완전히 같고, 파일에 키도 생기지 않습니다**):

| 필드 | 내용 (없을 때) |
|---|---|
| `CombatProject.baseline` | `{ profiles?, weapons?: { [weaponId]: { profileId?, intensity?, tempo? } }, moveRoles? }` — 저장한 기준표 프로필(custom / reference), 무기별 프로필·강도·템포, 모션 역할 (없으면 카테고리 기본 기준표, 역할은 추론) |
| `ClipBinding.rootMotionBone` | 클립의 이동을 `rootMotion` 으로 뽑아낸 본. 있으면 클립을 그 본 기준 제자리로 재생하고 Unreal에서는 루트 모션 몽타주가 됩니다 (없으면 클립을 저작된 그대로 재생) |

### Schema v3 & 자동 마이그레이션

현재 프로젝트 스키마는 **`version: 3`** 입니다. `version` 이 3보다 작거나 없는 파일은 단계별로 변환합니다:
v1(또는 버전 없음)은 `migrateProjectV1toV2` 가 기존 값을 그대로 두고 `hitbox.attachBone = 'root'`, `move.rootMotion = []`,
`move.feedbackCues = []`, `enemy.patterns = []` 를 채우고, v2 → v3 (`migrateProjectV2toV3`)는 **버전 번호만** 올립니다(v3 필드를 넣지 않으므로
숫자가 바뀌지 않음). 알 수 없는 값은 버리고 범위를 벗어난 v3 값은 클램프하며, v3 파일은 변경 없이 그대로 왕복됩니다.

- **파일 불러오기**(`불러오기` 버튼 / `Ctrl+O`): 성공 토스트와 함께 "스키마 v2 → v3 자동 마이그레이션"(v1 파일이면 "v1 → v3") 안내 토스트가 뜹니다. 불러오기 자체는 Undo 1단계입니다.
- **자동 저장 데이터**: `localStorage` 키는 예전과 같은 `combatforge3d.project.v1` 이며, 앱 시작 시 같은 경로로 마이그레이션된 뒤 v3로 다시 저장됩니다.
- **읽을 수 없는 자동 저장**: 원본을 `combatforge3d.project.v1.corrupt` 에 그대로 백업하고 "저장된 프로젝트를 읽을 수 없습니다" 경고 토스트와 함께 샘플 프로젝트로 시작합니다.
- 더 높은 버전의 파일은 경고 토스트와 함께 알 수 있는 필드만 읽습니다.
- Feel Lab 설정은 `combatforge3d.lab.v1`, 마지막 GLB 파일은 IndexedDB `combatforge3d.models` 에 따로 저장되며 프로젝트 파일에는 들어가지 않습니다.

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

앱에서 `?` 키를 누르면 같은 목록을 볼 수 있습니다(`src/components/ui/ShortcutHelp.tsx`). 텍스트·숫자·선택 입력란에 포커스가 있으면
단축키는 동작하지 않습니다(Ctrl+S / Ctrl+O 제외). Mac에서는 Ctrl 대신 ⌘ 를 사용합니다.

### Global (모든 탭)
| 키 | 동작 |
|---|---|
| `Ctrl+Z` | 실행 취소 (입력 중에는 텍스트 Undo) |
| `Ctrl+Y` / `Ctrl+Shift+Z` | 다시 실행 |
| `Ctrl+S` | 프로젝트 JSON 저장 (입력 중에도 동작) |
| `Ctrl+O` | 프로젝트 JSON 불러오기 |
| `?` (`Shift+/`) | 단축키 도움말 열기 / 닫기 |
| `Esc` | 대화상자 닫기 |
| `←` / `→` / `Home` / `End` | 메인 탭에 포커스가 있을 때: 탭 사이 이동 · `Enter` / `Space` 로 전환 |

### Timeline (Studio 탭, 입력란 밖에서)
| 키 / 마우스 | 동작 |
|---|---|
| `Space` | 재생 / 일시정지 |
| `,` / `.` | 이전 / 다음 프레임 (루프 시 순환) |
| `Shift+,` / `Shift+.` | 10프레임 이동 |
| `Home` / `End` | 첫 / 마지막 프레임 |
| `Delete` / `Backspace` | 선택한 윈도우 삭제 (없으면 선택한 히트박스) |
| `Delete` | 최근 선택한 피드백 큐 / 루트 모션 구간 삭제 |
| `Esc` | 선택 해제 · 드래그 중이면 드래그 취소 |
| `Ctrl+Wheel` | 타임라인 확대 / 축소 |
| `Shift+Click` | ◀ / ▶ 버튼: 10프레임 이동 |
| 클릭 | 빈 트랙: 윈도우 추가 · 눈금자: 프레임 이동(드래그로 스크럽) |
| 드래그 | 블록: 이동 · 양 끝: 길이 조절 |
| 클릭 | Root Motion / Feedback Cues 빈 트랙: 구간 · 큐 추가 |
| 드래그 | 루트 모션 구간 · 큐: 이동 (구간 양 끝: 길이 조절) |
| `Alt+Drag` | 윈도우 · 히트박스 · 구간의 끝을 드래그: 리플 편집 (뒤쪽 전부 함께 밀고 당김) |
| 드래그 | 적중 / 가드 / 헛침 큐(▼ ■ ○): 접촉 프레임 기준 지연(delay) 변경 |
| 클릭 | Anim Speed / Hurtbox Win. 빈 트랙: 재생 속도 구간 · 허트박스 구간 추가 |
| `Delete` | 최근 선택한 Anim Speed 구간 / Hurtbox 구간 삭제 |
| `−` / `+` | 하단 S / A / R 버튼: 선딜 · 판정 · 후딜 길이 ±1f (리플) |
| `Tab` / `Enter` | 키보드: 윈도우 · 히트박스 · 구간 · 큐 블록에 포커스 → Enter로 선택 (아래 입력란에서 범위 편집, Delete 삭제) |

드래그 1회 = Undo 1단계입니다.

### Playback & Inspector (Studio 탭, Phase 4 · 버튼 / 입력란)
| 키 / 마우스 | 동작 |
|---|---|
| 클릭 | **Hitstop on/off**: 히트스톱·슬로 모션 재생 ↔ 순수 프레임 재생 (단축키 없음) |
| 클릭 | **Preview 60 / 30 / 20** · **Drop %**: 낮은 fps · 프레임 드랍으로 재생 |
| 클릭 / `Shift+Click` | 인스펙터 Startup / Active / Recovery `−` / `+`: 길이 ±1f · Shift = ±5f (리플) |
| `Enter` | 인스펙터 숫자 입력(총 프레임 · 범위): 확정 (실행 취소 1단계) |
| `Esc` | 인스펙터 숫자 입력 · 총 프레임 슬라이더: 편집 시작 전 값으로 복원 |
| `Esc` | Feel Lab 서랍 닫기 (툴바 플라스크 버튼으로 열기) |

### Combo Graph 탭
| 키 / 마우스 | 동작 |
|---|---|
| `Delete` / `Backspace` | 선택한 링크 삭제 |
| `Esc` | 링크 선택 해제 |
| 드래그 | 노드 오른쪽 핸들 → 다른 노드: 링크 생성 (선택한 입력) |
| 클릭 | 링크: 편집 · 노드: 모션 선택 |
| 더블클릭 | 노드: Studio 탭에서 편집 |
| 휠 | 확대 / 축소 · 빈 곳 드래그: 화면 이동 |

### Viewport (Studio 탭 3D 뷰, 키는 입력란 밖에서)
| 키 / 마우스 | 동작 |
|---|---|
| 왼쪽 드래그 | 카메라 회전 (Orbit) |
| 오른쪽 드래그 | 카메라 이동 (Pan) |
| 휠 | 줌 |
| 클릭 | 히트박스 선택 (선택하면 기즈모 표시) |
| 클릭 | 허트박스 선택 (Lab · Display에서 허트박스 표시 중, 기즈모로 편집) |
| `W` / `E` / `R` | 기즈모: 이동 / 회전 / 크기 |
| `Esc` | 드래그 중: 되돌리기 · 그 외: 선택 해제 (기즈모 분리) |
| 끌어다 놓기 | `.glb` / `.gltf` 파일을 뷰포트에 놓기: 캐릭터 불러오기 |

### Duel Arena 탭 (전투 중 · `?` 를 누르면 전투 일시정지)
| 키 / 마우스 | 동작 |
|---|---|
| `J` / 왼쪽 클릭 | 약공격 (Light) |
| `K` / 오른쪽 클릭 | 강공격 (Heavy) |
| `J` / `K` 누르고 있기 | 차지 공격: 누르고 있으면 차지, 떼면 공격 (차지 설정이 있는 기술 · 마우스 버튼도 동일) |
| `Space` | 회피 (Dodge) |
| `F` / `Shift` | 패리 (Parry) · 정확한 타이밍은 `F` 권장 |
| `L` 누르고 있기 | 가드 (Guard): 누르는 동안 막기 · 가드 경직 / 가드 브레이크 (`player.guard` 설정 시) |
| `I` | 점프 (Jump) |
| `W` / `A` / `S` / `D` | 이동 · 방향 입력 (W = 적 방향, 방향 지정 링크) |
| `Q` / `R3` | 다음 타깃으로 락온 전환 (적이 2명 이상일 때 · 게임패드 R3) |
| `R` | 전투 리셋 |

한글 IME 상태에서도 물리 키 기준(`KeyJ` 등)으로 동작합니다. Autoplay 중에는 수동 입력이 무시됩니다.

### Duel Arena · Gamepad (표준 매핑, 자동 플레이 중에는 무시)
| 버튼 | 동작 |
|---|---|
| L-stick | 이동 · 방향 입력 |
| `X` / `RB` | 약공격 (누르고 있으면 차지) |
| `Y` / `RT` | 강공격 (누르고 있으면 차지) |
| `A` | 점프 |
| `B` | 회피 |
| `LT` | 패리 |
| `LB` 누르고 있기 | 가드 |
| `R3` | 다음 타깃 (락온 전환) |

### Layout (Studio 탭 패널 경계, splitter)
| 키 / 마우스 | 동작 |
|---|---|
| 드래그 | 패널 크기 조절 (자동 저장) |
| `←` / `→` / `↑` / `↓` | 포커스된 splitter 이동 16px (`Shift` = ×4) |
| 더블클릭 / `Enter` | 기본 크기로 초기화 |
| 클릭 | splitter 위쪽 ‹ / › 버튼: 왼쪽 목록 · 인스펙터 숨기기 / 보이기 (좁은 화면용, 자동 저장) |

---

## Hit-feel Formulas

모든 탭(인스펙터 배지, 타임라인 재생, Combo 루트 패널, Balance Sim, Lab, Validator, Duel)이 `src/lib/` 의 같은 함수
(`feelTimeline`, `frameAdvantage`, `hitFeel`)로 계산하므로 숫자가 틱 단위로 일치합니다(`src/test/frameRules.crosscheck.test.ts`).
전체 정의는 [ARCHITECTURE §11.2](docs/ARCHITECTURE.md) 에 있습니다. 아래에서 **틱**은 실제 60Hz 갱신 1회, **F** 는 접촉(적중) 프레임,
**T** 는 접촉 틱(= 0 기준), `N_a` / `N_v` 는 공격자 / 피격자 히트스톱(`round(프레임 × hitstopScale)`), `S` 는 경직(가드 시 가드 경직)입니다.

**히트스톱과 피격자 타이밍**
- 공격자(freeze): F를 T에 보여 주고 T+1..T+N_a 동안 멈춘 뒤 T+N_a+1 에 F+1. slow 모드는 그 N_a 틱 동안 틱당 `slowScale` 프레임씩 진행합니다.
- 다단 히트: 새 접촉은 남은 정지를 `max(남은 틱, N_a)` 로 만듭니다(합산하지 않음). 같은 틱의 여러 접촉(여러 히트박스·여러 적)은 가장 긴 정지 1회입니다.
- 피격자: T..T+N_v 히트스톱 → 다음 S틱 경직 → **T + N_v + S + 1 틱부터 행동 가능**.

**프레임 유불리 (On hit / On block)**

```
공격자 종료 = N_a + (totalFrames − F)          (slow 히트스톱은 그만큼 빨리 진행)
피격자 행동 = N_v + S + 1
유불리      = 피격자 행동 − 공격자 종료          (+ = 공격자가 먼저 움직임)
```

히트스톱이 같으면 대전 격투의 `S − (F 이후 남은 프레임)` 과 같습니다. 캔슬 가능한 모션은 가장 이른 캔슬 프레임 c(> F) 기준 값도 함께 계산합니다
(`N_a + (c − F)`). 피격 리액션이 없는 모션은 경직을 알 수 없으므로 "—" 입니다. 기본 F = 마지막 접촉.

**히트 확인 창 (Hit confirm)**

```
창 = N_a + (L − F) 틱     L = 적중 시 쓸 수 있는 캔슬 윈도우 / 콤보 링크의 마지막 프레임 (모션 끝 링크 제외)
창 ≥ 사람 반응 속도(Lab, 기본 13f) → OK,  미만 → TIGHT,  이어갈 것이 없으면 —
```

**진짜 콤보 (TRUE COMBO / GAP nf)**

```
c   = max(링크 시작 프레임, F + 1)                     전환 프레임 (링크 창을 넘으면 UNREACHABLE)
G   = 후속 기술의 첫 판정 프레임
gap = (N_a + c − F + G) − (N_v + S + 1) + 1
gap ≤ 0 → TRUE COMBO (상대의 마지막 경직 틱 안에 적중),  gap = n > 0 → GAP nf (상대가 n틱 행동 가능)
```

판정이 없는 동작(회피·스텝 → 공격, 공격 → 회피)이 낀 링크는 콤보가 아니라 **MOVE** 링크입니다. 블렌드 프레임은 시각 전용으로 숫자를 바꾸지 않습니다.

**실제 시간 · Real DPS · Hitstop cost**

```
실제 틱    = 프레임 + 히트스톱 틱(공격자 정지) + 슬로 모션 틱          (computeRealTime)
Real DPS   = 처치까지 피해 / 실제 시간으로 잰 TTK  (Count hitstop 켜짐; 적 공격 주기·스태미나 회복은 계속 흐름)
Hitstop cost = 1 − Real DPS / DPS
```

루트의 각 단계는 다음 기술로 넘어가는 링크 전환 프레임까지의 실제 시간으로 계산하며, 전환 시점에 남은 슬로 모션은 다음 기술을 느리게 하지 않습니다.

**조건**: `on_hit` = 이번 실행에서 가드되지 않은 적중이 있음, `on_block` = 가드만 됨, `on_whiff` = 아무 접촉도 없음
(적중 > 가드 > 없음 순으로 합침). 링크는 자기 조건과 그 링크를 여는 캔슬 윈도우의 조건을 모두 만족해야 합니다.
`on_hit` / `on_block` 큐는 접촉 프레임 + 지연, `on_whiff` 큐는 접촉이 하나도 없을 때 `min(마지막 판정 프레임 + 1, 마지막 프레임)` + 지연에 발동하며,
지연은 모션 시계 기준이라 freeze 히트스톱 동안에는 줄지 않습니다.

---

## Engine Export

Export & Validate 탭에서 대상 엔진을 고르고 **복사 / 다운로드 / 전체 다운로드** 하세요.
Validator에 오류가 있으면 내보내기 전에 경고 배너가 표시됩니다. 모든 대상에서 프레임은 0-based inclusive, 60 fps 입니다.
아래 DataTable / Python / GAS 파일과 Unity / Godot 출력은 v2까지의 데이터만 다룹니다: v3 필드(히트스톱 설정, 피격 리액션, 캔슬/링크 조건,
새 큐 타입·트리거, 차지, 타깃팅, 허트박스 등)는 들어가지 않습니다(레거시 `hitstopFrames` 는 그대로 나감). (Phase 5) v3 데이터는 UE5 대상의
`CombatForgeData.cfue` 와 **CombatForge 플러그인**으로 Unreal에 갑니다([아래](#combatforge-unreal-플러그인-v3-데이터-phase-5)).
엔진에서 데이터를 다시 가져오는 기능은 없고, 엔진이 기록한 트레이스만 읽어 비교합니다.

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

### CombatForge Unreal 플러그인 (v3 데이터, Phase 5)

UE5 내보내기 뒤에 붙는 파일과 저장소의 `unreal/` 폴더입니다. 기존 DataTable / Python / GAS 흐름과 따로 동작하며, 둘 중 하나만 써도 됩니다.

| 파일 / 폴더 | 내용 |
|---|---|
| `CombatForgeData.cfue` | `combatforge.ue.v1` JSON. 스튜디오가 이미 계산한 값(스케일 반영한 히트스톱 틱, 리액션, 적중 상태별 링크 창, 예측 접촉, 헛침 프레임, 큐 순서와 지연, 프레임별 루트 모션과 몽타주 시간)을 cm · 60 Hz 틱 단위로 담습니다. `exportId` 가 데이터 버전입니다(내용 해시). |
| `Scenarios/*.cfscenario.json` | 콤보 루트마다 하나(접촉 강제, 맞는 더미). 플러그인의 헤드리스 실행기(`-run=CombatForgeScenario`)가 재생해 트레이스를 씁니다. 접촉을 예측 프레임에 넣으므로 타이밍만 확인하며, 칼이 닿는지(배치)는 MCP `trace_scenario_from_route {contacts: "geometry"}` 로 만든 지오메트리 시나리오로 확인합니다. |
| `Plugins/CombatForge/**` | 플러그인 소스(런타임 + 에디터 모듈, GameplayAbilities 사용). 프로젝트의 `Plugins/` 에 복사해 빌드합니다. 모든 프로젝트에 같은 소스입니다. |

- 플러그인의 60 Hz 고정 클럭이 ARCHITECTURE §11.2의 타이밍 규칙 그대로 히트스톱·경직·캔슬·큐·슬로 모션을 계산하고, 몽타주가 클럭을 따라갑니다.
  기본 연출(넉백·띄우기, 히트 셰이크, 히트 플래시, 카메라 셰이크·FOV 킥·화면 플래시, 진동, 링크 블렌드, 가드)은 아트 없이도 켜져 있고 하나씩 끌 수 있습니다.
- 피해는 스튜디오와 같은 숫자입니다(`computeHitDamage` / `computeHitPoise`, Duel 규칙). 공격력·방어력은 GAS 속성(`AttackPower`, `Defense`)이고
  피해 실행 `UCFDamageExecution` 이 적용합니다. 약점(겹친 허트박스 중 가장 높은 `damageMultiplier`), 강인도 붕괴, 강인도·스태미나 회복, 차지 중
  스태미나 소모, 가드 칩·가드 스태미나도 들어가며 하나씩 끄거나 바꿀 수 있습니다.
- 지오메트리 시나리오(`"contacts": "geometry"`)에서는 플러그인의 겹침 판정이 접촉을 정합니다. 위치·타깃팅·넉백으로 밀리는 더미·연계 시작 위치는
  스튜디오와 같은 규칙(G1–G13, [ARCHITECTURE §12.7](docs/ARCHITECTURE.md#127-trace-and-scenario-formats-the-hand-over-rules-and-geometry-conventions-the-definition))을 따릅니다.
- 데이터 경로: Project Settings › Plugins › CombatForge › Data File Path. 파일이 바뀌면 동작과 동작 사이에 다시 읽습니다. Content Browser로 `.cfue` 를 임포트해 데이터 에셋으로 쓸 수도 있습니다.
- 몽타주 표시(선택): 에디터 Python 콘솔에서 `import combatforge_montages; combatforge_montages.run(r"<경로>/CombatForgeData.cfue")` — `CF3_` 트랙에 표시용 노티파이를 몽타주 시간 위치에 찍습니다.
- 검증: `UnrealEditor-Cmd.exe <프로젝트>.uproject -run=CombatForgeScenario -Data=<.cfue> -Scenario=<.cfscenario.json> -unattended -nullrhi -nosplash`
  → `Saved/CombatForge/Traces/*.cftrace.jsonl`. Export 탭의 **Engine check** 나 MCP `trace_compare` / `ue_run_scenario` 로 비교합니다. 게임 중에는 콘솔 `CombatForge.Trace.Start` / `CombatForge.Trace.Stop`.
  `-InWorld`(게임 경로로 다시 재생), `-SelfTest`, `-DamageTest`, `-GeometryTest`, `-MontageTest`, `-Present`, `-Poses` 는 [unreal/README.md](unreal/README.md)의 "Run headless" 에 있습니다.

빌드 방법, 클래스, 기본 연출 스위치, 명령 플래그는 [unreal/README.md](unreal/README.md), 데이터·트레이스 형식은 [ARCHITECTURE §12](docs/ARCHITECTURE.md#12-phase-5-ai-agent-pipeline--reference)에 있습니다.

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
- **입력 버퍼**: 1칸, 현재 모션의 `inputBufferFrames`(없으면 10프레임). 새 입력이 이전 입력을 대체하고, 히트스톱 동안에는 줄지 않습니다.
- **스태미나**: 행동에는 스태미나 > 0 이 필요(0까지 내려갈 수 있음), 회복은 `staminaRegenDelaySec` 후 `staminaRegenPerSec`.
- **패리 판정**(패리 동작이 시작되는 프레임 f 기준): unguardable → 실패, `f < parryStart` → TOO EARLY, `f > parryEnd` → TOO LATE,
  그 외 성공(오프셋 `f − parryStart`, **3프레임 미만이면 PERFECT**). 성공하면 공격이 취소되고 적이 경직(45f / 퍼펙트 75f)하며 최대 강인도의 25% / 50% 피해.
- **회피**: 무적(iframe) 윈도우가 적의 판정과 겹치면 I-FRAME EVADE. 슈퍼아머 윈도우 중 피격은 피해만 받고 경직되지 않습니다(피격 경직 22f).
- **피해**: Balance Sim과 같은 공식(`computeHitDamage`). 적의 윈드업/텔레그래프 중 적중 = COUNTER HIT(강인도 ×1.5), 후딜·경직 중 적중 = PUNISH.
  강인도 붕괴 시 100f 스태거.
- **적 AI**: 접근 → 패턴 공격(판정 시작 전까지 플레이어 추적, v3: `trackUntilFrame` 까지 `turnRateDegPerSec` 로 회전한 뒤 방향 고정 — 옆으로 피하면 빗나감) → 접근.
  패턴은 시드 RNG로 선택하며 HP%가 임계값 이하가 되면 페이즈 2 패턴이 열립니다.

**v3 규칙** (데이터를 저작했을 때만 적용, 없으면 위의 예전 결과와 비트 단위로 같음 — `duelEngine.legacy.test.ts` 가 기록된 해시로 고정)
- **히트스톱**: `resolveHitstop(move, feel)`. 1:1 freeze는 `min(공격자, 피격자)` 동안 세계 전체가 멈추고 긴 쪽이 차이만큼 더 멈춥니다. slow는 각자의 시계가
  `slowScale` 로 진행합니다. 1:N에서는 각 전투원이 따로 멈추며(관여하지 않은 적은 계속 행동), 같은 틱의 여러 접촉에서 공격자 정지는 **최댓값 1회**입니다.
- **피격 리액션**: 적이 공격 중(`telegraphStart`~`activeEnd`)이고 적중 뒤에도 강인도가 남아 있으면 none / flinch 는 버티고(ARMORED),
  stagger / launch / knockdown 은 항상 공격을 끊습니다. 경직 타이밍은 [Hit-feel Formulas](#hit-feel-formulas)와 같고(접촉 T, T+N_v+S+1 에 행동 가능),
  launch / knockdown 은 무적 기상 시간이 더해집니다. 상대의 경직(마지막 경직 틱 포함) 중에 들어간 적중은 콤보로 집계되어 "TRUE COMBO ×n" 으로 기록됩니다.
- **캔슬**: `move_cancel` 윈도우는 스틱 입력으로 모션을 끝내고, `jump_cancel` 은 점프 입력을 허용합니다. 윈도우·링크 조건은 이번 모션의 적중 상태를 씁니다.
- **차지**: 공격 버튼을 누르고 있으면 `holdFrame` 에서 최대 `maxHoldFrames` 동안 멈추며 스태미나를 쓰고, 떼면 이어집니다(피해·강인도 × 차지 비율).
- **가드**(`player.guard`, `L` 누르고 있기): `startupFrames` 뒤에 올라가고, 앞에서 오는 가드 가능 공격을 막습니다. 스태미나 −(가드 스태미나 피해) × (1 − 안정성%),
  HP −피해 × 칩%, 가드 경직(패턴 값 또는 12f). 스태미나가 0이 되면 GUARD BREAK.
- **허트박스**: `project.playerHurtboxes` + 현재 모션의 `hurtboxWindows`(저자세로 높은 공격 회피), 적 허트박스의 약점 배율.
- **적 1~3명**: 원호 위에 배치되고, 기본으로 **공격 토큰**을 가진 한 명만 접근·공격합니다(동시 공격 옵션으로 해제). 모든 적이 쓰러져야 K.O. 로 끝나며,
  `Q` / R3 로 락온 대상을 바꿉니다.
- **Lab 조건**: 입력 지연, 시뮬레이션 fps + 프레임 드랍, 스윕 판정, 수동 적, 무한 HP, 가드하는 적. **Hot apply** 는 가능한 경우 데이터 수정을 진행 중인 전투에 바로 반영합니다.

---

## Known Limitations

- **v3 데이터는 Unreal(CombatForge 플러그인)로만 나갑니다.** Unity / Godot 출력과 UE5의 DataTable / Python / GAS 파일은 Phase 3와 같고 v3 필드를
  내보내지 않습니다. 엔진에서 데이터를 다시 가져오는 기능은 없습니다(트레이스 비교만 있음).
- (Phase 5) **CombatForge 플러그인은 UE 5.7에서만 빌드·실행을 확인했습니다**(대상은 5.3 이상). 적 공격 패턴·공격 주기·공격 피해·등급은
  `.cfue` 에 들어가지만 플러그인이 쓰지 않습니다(플러그인에는 적 AI가 없음). 방어력·강인도·강인도 회복·약점 배율은 적용되지만, 카운터 히트의
  강인도 ×1.5 는 적용되지 않고 강인도 붕괴는 태그와 이벤트만 냅니다(경직 자체는 게임 쪽 몫).
- (Phase 5) **MCP 분석과 게이트의 기준 1·2는 예측 접촉**을 씁니다(지오메트리 없음). 칼이 실제로 닿는지는 기준 3의 배치 확인(엔진 지오메트리 실행 vs
  스튜디오 지오메트리 예측), `duel_run`, Studio 뷰포트로 확인됩니다. 체크리스트의 `slow_response`(3D 리그 필요)는 헤드리스로 돌지 않습니다.
- (Phase 5) **배치 검증은 시나리오 모델 안에서만 유효합니다** (게이트의 `criteria.engine.notJudged`): 시나리오와 다른 거리·대상(기본 1.6 m 앞,
  기본 몸통 또는 지정한 적), 몸끼리 막힘(지오메트리 실행은 충돌을 끔), 게임에서 링크할 때의 록온(`bLockOnAtLink`, 기본 꺼짐), 본·소켓에 붙은
  히트박스(루트 기준으로만 판정), 같은 배율의 박스 허트박스끼리 겹칠 때 어느 쪽에 맞았는지, 1 mm 안쪽으로 닿을락 말락 하는 히트박스는 판정하지 않습니다.
- **Balance Sim, Validator, Combo 루트 패널, Feel recipe 는 예측 접촉**(각 히트박스의 첫 프레임에 적중)을 씁니다. 뷰포트의 실제 3D 판정(더미 위치,
  본에 붙은 칼날, 루트 모션)과 다를 수 있으며, Studio 쪽 숫자(재생, 인스펙터 배지, Lab 체크리스트, 링크 편집기 배지)는 현재 모션에 한해 3D 판정을 씁니다.
  인스펙터의 접촉 표시(`contact … · 3D hit test` / `predicted (3D: miss)`)로 어느 쪽인지 확인하세요.
- **마우스로만 되는 조작**: 3D 뷰포트의 카메라 회전·이동, 히트박스·허트박스 클릭 선택과 기즈모 드래그(값은 인스펙터 입력란으로 편집 가능),
  Combo Graph의 노드 배치와 핸들 드래그로 링크 만들기(인스펙터 *Combo Links* 로 대신 추가 가능), 타임라인의 Alt+드래그 리플(−/+ 버튼으로 대신 가능),
  큐 마커 드래그, Duel 패턴 타임라인 핸들 드래그(입력란으로 대신 가능).
- **게임패드**: Duel 조작과 `rumble` 큐(Gamepad API 진동)는 표준 매핑 기준으로 구현되어 있지만 **실제 패드로는 검증하지 않았습니다**. 진동은 화면 표시로도 보입니다.
- **무기 끝 속도 그래프**는 절차적 마네킹에서 포즈가 크게 바뀌는 프레임에 비현실적인 순간 속도(스파이크)를 보일 수 있습니다. 상대적인 흐름을 보는 용도로 쓰세요.
- **Duel 봇**은 1:3 전투에서 일부 시드에 집니다(공격 토큰을 써도 측면 적에게 맞는 경우). 봇 결과는 밸런스 판정 기준이 아니라 재생 확인용입니다.
- Studio 재생은 화면 갱신(requestAnimationFrame) 시각 기준이라, 갱신이 느리면 일부 틱은 표시되지 않고 건너뜁니다(그 사이 큐는 그래도 발동).
  한 번에 0.1초 넘게 멈추면 그만큼 재생이 실제보다 느려집니다. 배지·실제 시간 숫자는 틱 기준이라 영향을 받지 않습니다.
