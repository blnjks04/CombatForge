import { Fragment, useEffect, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';
import { isHelpKey, useHelpStore } from './useHelpHotkey';

interface Shortcut {
  /** Key combos; each inner array is one chord rendered as `kbd + kbd`. Alternatives are joined by "/". */
  keys: string[][];
  action: string;
}

interface ShortcutGroup {
  title: string;
  scope: string;
  items: Shortcut[];
}

/**
 * Every shortcut here is implemented in code:
 * - Global / Timeline: `features/timeline/useTimelineHotkeys.ts` (+ `rangeDrag.ts` Esc, `TimelinePanel` Ctrl+Wheel,
 *   `TransportBar` Shift+click, `Ruler` scrub, `Tracks` lane/block pointer handlers)
 * - Combo Graph: `features/combos/ComboGraphTab.tsx` keys + `ComboGraphCanvas.tsx` pointer handlers
 * - Viewport: drei `OrbitControls` defaults in `features/viewport3d/scene/Scene.tsx`, `Hitboxes.tsx` click,
 *   gizmo keys `useGizmoHotkeys.ts` (W/E/R, Esc reverts a drag; Esc deselect = timeline hotkeys), drag & drop
 *   `ViewportDropzone.tsx`, feel toggles `ViewportToolbar.tsx`
 * - Timeline feel tracks: `features/timeline/FeelTracks.tsx` (click empty lane = add, drag = move / resize),
 *   Delete / Esc via `useTimelineHotkeys.ts` + `selectionFocus.ts`
 * - Duel Arena: `features/duel/useDuelControls.ts` (+ canvas pointer handlers in `DuelArenaTab.tsx`)
 * - Help / layout: `components/ui/useHelpHotkey.ts`, `components/ui/Splitter.tsx`
 * - Phase 4: ripple `timeline/Tracks.tsx` maybeStartRipple (Alt + edge), phase −/+ `timeline/SelectionStrip.tsx`
 *   PhaseQuickButtons + `inspector/MoveSections.tsx` PhaseButtons (Shift = ±5), cue delay drag `timeline/FeelTracks.tsx`,
 *   Anim Speed / Hurtbox window lanes `timeline/ExtraTracks.tsx`, hurtbox click `viewport3d/scene/Hurtboxes.tsx`,
 *   inspector gesture fields `inspector/TotalFramesField.tsx` / `ui.tsx` (Enter / Esc), Lab drawer Esc
 *   `lab/LabDrawer.tsx`, Duel v3 keys + gamepad `duel/useDuelControls.ts` (mapDuelHoldKey / mapDuelMoveKey /
 *   pollDuelGamepads). The hitstop-playback switch, preview fps and Lab toggle have buttons only (no key).
 */
export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Global',
    scope: '모든 탭 · Mac은 Ctrl 대신 ⌘',
    items: [
      { keys: [['Ctrl', 'Z']], action: '실행 취소 (입력 중에는 텍스트 Undo)' },
      { keys: [['Ctrl', 'Y'], ['Ctrl', 'Shift', 'Z']], action: '다시 실행' },
      { keys: [['Ctrl', 'S']], action: '프로젝트 JSON 저장 (입력 중에도 동작)' },
      { keys: [['Ctrl', 'O']], action: '프로젝트 JSON 불러오기' },
      { keys: [['?']], action: '단축키 도움말 열기 / 닫기' },
      { keys: [['Esc']], action: '대화상자 닫기' },
      { keys: [['←'], ['→'], ['Home'], ['End']], action: '메인 탭에 포커스가 있을 때: 탭 사이 이동 · Enter / Space로 전환' },
    ],
  },
  {
    title: 'Timeline',
    scope: 'Studio 탭 · 입력란 밖에서',
    items: [
      { keys: [['Space']], action: '재생 / 일시정지' },
      { keys: [[','], ['.']], action: '이전 / 다음 프레임 (루프 시 순환)' },
      { keys: [['Shift', ','], ['Shift', '.']], action: '10프레임 이동' },
      { keys: [['Home'], ['End']], action: '첫 / 마지막 프레임' },
      { keys: [['Delete'], ['Backspace']], action: '선택한 윈도우 삭제 (없으면 선택한 히트박스)' },
      { keys: [['Delete']], action: '최근 선택한 피드백 큐 / 루트 모션 구간 삭제' },
      { keys: [['Esc']], action: '선택 해제 · 드래그 중이면 드래그 취소' },
      { keys: [['Ctrl', 'Wheel']], action: '타임라인 확대 / 축소' },
      { keys: [['Shift', 'Click']], action: '◀ / ▶ 버튼: 10프레임 이동' },
      { keys: [['Click']], action: '빈 트랙: 윈도우 추가 · 눈금자: 프레임 이동(드래그로 스크럽)' },
      { keys: [['Drag']], action: '블록: 이동 · 양 끝: 길이 조절' },
      { keys: [['Click']], action: 'Root Motion / Feedback Cues 빈 트랙: 구간 · 큐 추가' },
      { keys: [['Drag']], action: '루트 모션 구간 · 큐: 이동 (구간 양 끝: 길이 조절)' },
      { keys: [['Alt', 'Drag']], action: '윈도우 · 히트박스 · 구간의 끝을 드래그: 리플 편집 (뒤쪽 전부 함께 밀고 당김)' },
      { keys: [['Drag']], action: '적중 / 가드 / 헛침 큐(▼ ■ ○): 접촉 프레임 기준 지연(delay) 변경' },
      { keys: [['Click']], action: 'Anim Speed / Hurtbox Win. 빈 트랙: 재생 속도 구간 · 허트박스 구간 추가' },
      { keys: [['Delete']], action: '최근 선택한 Anim Speed 구간 / Hurtbox 구간 삭제' },
      { keys: [['−'], ['+']], action: '하단 S / A / R 버튼: 선딜 · 판정 · 후딜 길이 ±1f (리플)' },
      { keys: [['Tab'], ['Enter']], action: '키보드: 윈도우 · 히트박스 · 구간 · 큐 블록에 포커스 → Enter로 선택 (아래 입력란에서 범위 편집, Delete 삭제)' },
    ],
  },
  {
    title: 'Playback & Inspector',
    scope: 'Studio 탭 (Phase 4) · 버튼 / 입력란',
    items: [
      { keys: [['Click']], action: 'Hitstop on/off: 히트스톱·슬로 모션 재생 ↔ 순수 프레임 재생 (단축키 없음)' },
      { keys: [['Click']], action: 'Preview 60 / 30 / 20 · Drop %: 낮은 fps · 프레임 드랍으로 재생' },
      { keys: [['Click'], ['Shift', 'Click']], action: '인스펙터 Startup / Active / Recovery − / +: 길이 ±1f · Shift = ±5f (리플)' },
      { keys: [['Enter']], action: '인스펙터 숫자 입력(총 프레임 · 범위): 확정 (실행 취소 1단계)' },
      { keys: [['Esc']], action: '인스펙터 숫자 입력 · 총 프레임 슬라이더: 편집 시작 전 값으로 복원' },
      { keys: [['Esc']], action: 'Feel Lab 서랍 닫기 (툴바 플라스크 버튼으로 열기)' },
    ],
  },
  {
    title: 'Combo Graph',
    scope: 'Combo Graph 탭',
    items: [
      { keys: [['Delete'], ['Backspace']], action: '선택한 링크 삭제' },
      { keys: [['Esc']], action: '링크 선택 해제' },
      { keys: [['Drag']], action: '노드 오른쪽 핸들 → 다른 노드: 링크 생성 (선택한 입력)' },
      { keys: [['Click']], action: '링크: 편집 · 노드: 모션 선택' },
      { keys: [['Double-click']], action: '노드: Studio 탭에서 편집' },
      { keys: [['Wheel']], action: '확대 / 축소 · 빈 곳 드래그: 화면 이동' },
    ],
  },
  {
    title: 'Viewport',
    scope: 'Studio 탭 3D 뷰 · 키는 입력란 밖에서',
    items: [
      { keys: [['Left drag']], action: '카메라 회전 (Orbit)' },
      { keys: [['Right drag']], action: '카메라 이동 (Pan)' },
      { keys: [['Wheel']], action: '줌' },
      { keys: [['Click']], action: '히트박스 선택 (선택하면 기즈모 표시)' },
      { keys: [['Click']], action: '허트박스 선택 (Lab · Display에서 허트박스 표시 중, 기즈모로 편집)' },
      { keys: [['W']], action: '기즈모: 이동 (Move)' },
      { keys: [['E']], action: '기즈모: 회전 (Rotate)' },
      { keys: [['R']], action: '기즈모: 크기 (Scale)' },
      { keys: [['Esc']], action: '드래그 중: 되돌리기 · 그 외: 선택 해제 (기즈모 분리)' },
      { keys: [['Drop']], action: '.glb / .gltf 파일을 뷰포트에 끌어다 놓기: 캐릭터 불러오기' },
    ],
  },
  {
    title: 'Duel Arena',
    scope: 'Duel Arena 탭 · 전투 중 · ? 를 누르면 전투 일시정지',
    items: [
      { keys: [['J'], ['LMB']], action: '약공격 (Light)' },
      { keys: [['K'], ['RMB']], action: '강공격 (Heavy)' },
      { keys: [['Hold J'], ['Hold K']], action: '차지 공격: 누르고 있으면 차지, 떼면 공격 (차지 설정이 있는 기술 · 마우스 버튼도 동일)' },
      { keys: [['Space']], action: '회피 (Dodge)' },
      { keys: [['F'], ['Shift']], action: '패리 (Parry) · 정확한 타이밍은 F 권장' },
      { keys: [['Hold L']], action: '가드 (Guard): 누르는 동안 막기 · 가드 경직 / 가드 브레이크 (player.guard 설정 시)' },
      { keys: [['I']], action: '점프 (Jump)' },
      { keys: [['W'], ['A'], ['S'], ['D']], action: '이동 · 방향 입력 (W = 적 방향, 방향 지정 링크)' },
      { keys: [['Q'], ['R3']], action: '다음 타깃으로 락온 전환 (적이 2명 이상일 때 · 게임패드 R3)' },
      { keys: [['R']], action: '전투 리셋' },
    ],
  },
  {
    title: 'Duel Arena · Gamepad',
    scope: '표준 매핑 게임패드 (자동 플레이 중에는 무시)',
    items: [
      { keys: [['L-stick']], action: '이동 · 방향 입력' },
      { keys: [['X'], ['RB']], action: '약공격 (누르고 있으면 차지)' },
      { keys: [['Y'], ['RT']], action: '강공격 (누르고 있으면 차지)' },
      { keys: [['A']], action: '점프' },
      { keys: [['B']], action: '회피' },
      { keys: [['LT']], action: '패리' },
      { keys: [['Hold LB']], action: '가드' },
      { keys: [['R3']], action: '다음 타깃 (락온 전환)' },
    ],
  },
  {
    title: 'Layout',
    scope: 'Studio 탭 패널 경계 (splitter)',
    items: [
      { keys: [['Drag']], action: '패널 크기 조절 (자동 저장)' },
      { keys: [['←'], ['→'], ['↑'], ['↓']], action: '포커스된 splitter 이동 (Shift = ×4)' },
      { keys: [['Double-click'], ['Enter']], action: '기본 크기로 초기화' },
      { keys: [['Click']], action: 'splitter 위쪽 ‹ / › 버튼: 왼쪽 목록 · 인스펙터 숨기기 / 보이기 (좁은 화면용, 자동 저장)' },
    ],
  },
];

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function Keys({ keys }: { keys: string[][] }) {
  return (
    <span className="flex flex-wrap items-center justify-end gap-1">
      {keys.map((chord, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-[11px] text-forge-400">/</span>}
          <span className="inline-flex items-center gap-0.5">
            {chord.map((k, j) => (
              <Fragment key={k}>
                {j > 0 && <span className="text-[11px] text-forge-400">+</span>}
                <kbd className="kbd">{k}</kbd>
              </Fragment>
            ))}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/** Modal listing all keyboard / mouse shortcuts. Toggled by `?` and the toolbar help button. */
export function ShortcutHelp() {
  const open = useHelpStore((s) => s.open);
  if (!open) return null;
  return <ShortcutHelpDialog />;
}

function ShortcutHelpDialog() {
  const setOpen = useHelpStore((s) => s.setOpen);
  const cardRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();

    // Capture phase: runs before the app's global hotkeys so nothing leaks to the page behind.
    const onKeyDown = (e: KeyboardEvent) => {
      const card = cardRef.current;
      if (!card) return;
      if (e.key === 'Escape' || (isHelpKey(e) && !e.repeat)) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        return;
      }
      if (e.key === 'Tab') {
        const items = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (items.length === 0) {
          e.preventDefault();
          return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (!card.contains(active)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
        e.stopPropagation();
        return;
      }
      // Block app hotkeys (Space, Delete, Ctrl+Z…) while the dialog is open.
      e.stopPropagation();
      if (e.key === ' ' && !(document.activeElement instanceof HTMLButtonElement)) e.preventDefault();
    };
    // Keep focus inside the dialog if something outside grabs it.
    const onFocusIn = (e: FocusEvent) => {
      const card = cardRef.current;
      if (card && e.target instanceof Node && !card.contains(e.target)) closeRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus({ preventScroll: true });
    };
  }, [setOpen]);

  return (
    <div
      className="modal-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      data-testid="shortcut-help-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-help-title"
        data-testid="shortcut-help"
        className="modal-card panel max-h-[min(88vh,820px)] w-[min(960px,100%)] shadow-2xl shadow-black/60"
      >
        <div className="panel-header h-11 text-slate-300">
          <Keyboard className="h-4 w-4 text-ember-400" aria-hidden="true" />
          <h2 id="shortcut-help-title" className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Keyboard Shortcuts
          </h2>
          <span className="text-[11px] font-normal tracking-normal text-forge-300 normal-case">단축키 · 마우스 조작</span>
          <button
            ref={closeRef}
            type="button"
            className="btn btn-ghost btn-icon ml-auto"
            onClick={() => setOpen(false)}
            title="닫기 (Esc)"
            aria-label="Close shortcut help"
            data-testid="btn-close-help"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="panel-body grid grid-cols-1 gap-x-6 gap-y-4 p-4 md:grid-cols-2">
          {SHORTCUT_GROUPS.map((g) => (
            <section key={g.title} aria-label={g.title} className="min-w-0">
              <div className="mb-1.5 flex items-baseline gap-2 border-b border-forge-700 pb-1">
                <h3 className="section-title text-ember-300">{g.title}</h3>
                <span className="truncate text-[11px] text-forge-300">{g.scope}</span>
              </div>
              <dl className="flex flex-col">
                {g.items.map((it) => (
                  <div key={it.action} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded px-1 py-1 odd:bg-forge-850/60">
                    <dt className="sr-only">{it.keys.map((c) => c.join('+')).join(' / ')}</dt>
                    <dd className="order-first min-w-0 text-xs text-slate-200">{it.action}</dd>
                    <dd>
                      <Keys keys={it.keys} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <div className="shrink-0 border-t border-forge-700 px-4 py-2 text-[11px] text-forge-300">
          입력란(텍스트·숫자·선택 상자)에 포커스가 있을 때는 단축키가 동작하지 않습니다 (Ctrl+S / Ctrl+O 제외).{' '}
          <kbd className="kbd">?</kbd> 또는 <kbd className="kbd">Esc</kbd>로 닫기.
        </div>
      </div>
    </div>
  );
}
