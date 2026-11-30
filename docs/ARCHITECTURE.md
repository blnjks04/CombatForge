# CombatForge 3D: Architecture & Worker Contract (Phase 0, frozen)

A local web tool for 3D action-game combat design: frame windows, hitboxes, combo graphs,
balance simulation and engine export (UE5 / Unity / Godot 4).

Stack: Vite 8 · React 19 · TypeScript 7 (strict, `noUnusedLocals/Parameters`) · Tailwind CSS v4 ·
Zustand 5 + immer · three / @react-three/fiber 9 / @react-three/drei 10 · Recharts 3 ·
@xyflow/react 12+ (available for the Combo Graph) · lucide-react · Vitest 5 + Testing Library · Playwright.

```
npm run dev          # vite dev server (5173)
npx tsc --noEmit     # type check (whole project, single tsconfig.json)
npm run build        # tsc + vite build      (orchestrator only during Phase 1)
npm test             # vitest run  (src/**/*.test.ts(x), jsdom)
npm run test:e2e     # playwright (e2e/), builds + previews on :4173
```

## 1. File ownership

| Owner | Paths |
|---|---|
| Orchestrator (frozen in Phase 1) | `src/types/*`, `src/store/*`, `src/lib/*`, `src/components/*`, `src/App.tsx`, `src/main.tsx`, `src/index.css`, configs, `package.json`, `scripts/*`, `docs/ARCHITECTURE.md` |
| W1 timeline | `src/features/timeline/*` |
| W2 viewport3d | `src/features/viewport3d/*` |
| W3 inspector | `src/features/inspector/*`, `src/features/combos/*` |
| W4 simulator | `src/features/simulator/*` |
| W5 exporters | `src/features/exporters/*`, `src/data/presets/*` |

Rules:
- Never edit outside your paths. Need a change in a frozen file (new store action, type field,
  shared helper)? Work around it locally if reasonable, and REPORT it in your final summary.
- No new npm dependencies. Everything listed above is installed.
- Each feature dir has an `index.ts` barrel. Keep the exported component names
  (`TimelinePanel`, `useTimelineHotkeys`, `Viewport3D`, `InspectorPanel`, `ComboGraphTab`,
  `BalanceSimTab`, `ExportTab`): `App.tsx` / `StudioLayout.tsx` import them.
- Components take NO props; they read and write the store directly.
- No dummy buttons and no "coming soon" stubs. Every control must work.

## 2. Data model: `src/types/combat.ts`

Read the file; key semantics:
- Frames are **0-based, inclusive on both ends**. Valid: `0 <= startFrame <= endFrame <= totalFrames-1`.
  Duration of a range = `endFrame - startFrame + 1` (`rangeLength`). `fps` is 60.
- `FrameWindow { id, type, startFrame, endFrame }`. Multiple windows of the same type are allowed
  (multi-hit moves have several `active` windows). Each type is its own timeline row.
- `HitboxVolume.scale` per shape: sphere radius = `scale[0]`; capsule radius = `scale[0]`,
  segment length = `scale[1]` along local +Y (three.js `CapsuleGeometry(radius, length)` axis);
  box full size = `scale`. Rotation = Euler XYZ **degrees**. Each hitbox lands at most one hit per move.
- World: meters, Y-up, character root at origin facing **+Z**. Hitbox position is relative to the root.
  Training dummy: `DUMMY` in `lib/constants` (capsule base at `[0,0,1.6]`, radius .35, height 1.8).
- `ComboLink` lives in the SOURCE move's `nextCombos`. Transition timing: `getLinkStartFrame(source, link)`
  (explicit `cancelFrame` → first `dodge_cancel` (dodge input) / `attack_cancel` (other inputs) window
  start → `totalFrames`).
- `WeaponArchetype.comboRoutes: ComboRoute[]` are named chains (`moveIds`) used by Combo Graph and Balance Sim.
  `store.activeRouteId` is the currently selected route of the active weapon.
- `PlayerStats` (attackPower %, maxStamina, staminaRegenPerSec, staminaRegenDelaySec) lives in `project.player`.
- Ids are unique project-wide.

## 3. Shared helpers: `src/lib/*` (use them, so numbers agree everywhere)

- `combatMath.ts`: `framesToSeconds`, `secondsToFrames`, `clamp`, `lastFrame`, `rangeLength`,
  `isFrameInRange`, `getWindowsOfType`, `getWindowsAtFrame`, `hasWindowAtFrame`, `getActiveHitboxesAtFrame`,
  `coveredFrameCount`, `firstWindowStart`, `getPhaseAtFrame`, `getLinkStartFrame`,
  **damage**: `computeHitDamage(move, hitbox, {enemy, player})` =
  `baseDamage * hitbox.damageMultiplier * attackPower/100 * 100/(100+defense)`;
  `computeHitPoise(move, hitbox)` = `poiseDamage * poiseMultiplier`; `computeMoveOutput(move, ctx, untilFrame?)`;
  **routes**: `computeRouteStats(weapon, moveIds, ctx)` → totals (frames, seconds, damage, poise, stamina,
  hits, dps, valid, brokenAt); lookups `findWeapon`, `findMove`, `findEnemy`, `findLink`, `getRootMoves`.
- `constants.ts`: `WINDOW_TYPES` (row order) + `WINDOW_TYPE_META` (label/short/**color**/description):
  Startup `#facc15`, Active `#ef4444`, Recovery `#3b82f6`, Dodge Cancel `#22c55e`, Attack Cancel `#06b6d4`,
  Hyper Armor `#a855f7`, I-Frame `#f8fafc`. Also `MOTION_TYPES`/labels, `HITBOX_SHAPES`, `COMBO_INPUTS` +
  `COMBO_INPUT_META` colors, `ENEMY_TIERS`, `WEAPON_CATEGORIES`, `PLAYBACK_SPEEDS` (0.25/0.5/1), `TABS`, `DUMMY`.
- `factories.ts`: `createMove`, `createWindow`, `createHitbox`, `createComboLink`, `createRoute`, `createWeapon`,
  `createEnemy`, `createPlayerStats`, `createEmptyProject`, `cloneMoveWithNewIds`, `cloneWeaponWithNewIds`.
- `projectIO.ts`: `serializeProject`, `parseProjectJSON`, `normalizeProject`, `sanitizeSelection`.
- `notify.ts`: `notify(kind, title, message?)`: toast (`success|error|info|warning`). Use it for copy/download/etc.
- `download.ts`: `downloadTextFile(name, text, mime)`, `copyText(text): Promise<boolean>`, `pickTextFile()`.
- `id.ts`: `createId(prefix)`.

## 4. Store: `src/store/useCombatStore.ts`

`useCombatStore` (Zustand). Read with selectors (`useCombatStore(s => s.currentFrame)`); call actions via
`useCombatStore.getState().action()` in handlers. Convenience hooks: `useActiveWeapon()`, `useActiveMove()`,
`useActiveEnemy()`, `useActiveRoute()`; plain selectors `selectActiveMove(state)` etc.
**Never mutate objects from the store**; they are frozen by immer.

State: `project`, `past/future` (undo stacks), `activeTab`, `currentFrame` (integer), `isPlaying`,
`playbackSpeed`, `isLooping`, `selectedWindowId`, `selectedHitboxId`, `activeRouteId`, `lastSavedAt`.

History rules (IMPORTANT for every editor):
- Every data action records one undo step automatically.
- **Drags / continuous gestures**: `beginBatch(label)` on pointer-down → any number of updates → `endBatch()` on
  pointer-up (or `cancelBatch()` on Escape) ⇒ exactly ONE undo step.
- **Sliders / typing**: pass `{ coalesceKey: '<stable-key>' }` (e.g. `` `hb-pos-${hb.id}` ``) so rapid edits within
  800 ms collapse into one step.
- Selection changes (`selectWeapon/selectMove/selectEnemy/selectWindow/selectHitbox/setActiveRoute`) and playback
  never create undo steps.

Actions (see the file for exact signatures):
- navigation/playback: `setActiveTab`, `selectWeapon`, `selectMove`, `selectEnemy`, `selectWindow`, `selectHitbox`,
  `setActiveRoute`, `setCurrentFrame` (clamped), `stepFrame(±n)` (wraps when looping), `play`, `pause`, `togglePlay`,
  `setPlaybackSpeed`, `toggleLoop`, `setLooping`.
- history: `undo`, `redo`, `beginBatch`, `endBatch`, `cancelBatch`, `clearHistory`, generic `mutate(label, draft => …, opts)`.
- project: `renameProject`, `loadProject`, `loadPreset(presetId)`, `importProjectJSON(text)`, `exportProjectJSON()`,
  `saveProjectToFile()`, `openProjectFile()`.
- weapons: `addWeapon`, `duplicateWeapon`, `updateWeapon`, `removeWeapon`.
- moves: `addMove(weaponId, partial?)`, `duplicateMove`, `updateMove(moveId, patch, opts)`,
  `mutateMove(moveId, label, draft => …, opts)`, `removeMove` (also cleans links/routes), `reorderMove`,
  `setMoveGraphPosition(moveId, {x,y}, opts)`.
- windows: `addWindow(moveId, type, start, end)` (selects it), `updateWindow(moveId, windowId, patch, opts)`, `removeWindow`.
- hitboxes: `addHitbox(moveId, partial?)` (selects it), `duplicateHitbox`, `updateHitbox(moveId, hitboxId, patch, opts)`, `removeHitbox`.
- combos: `addComboLink(srcId, dstId, input?, cancelFrame?)` (returns null for duplicate same target+input),
  `updateComboLink(srcId, linkId, patch, opts)` (pass `{cancelFrame: undefined}` to clear the override), `removeComboLink`,
  `addRoute(weaponId, name, moveIds)`, `updateRoute`, `removeRoute`.
- enemies/player: `addEnemy`, `duplicateEnemy`, `updateEnemy(enemyId, patch, opts)`, `removeEnemy`, `updatePlayer(patch, opts)`.
- `resetCombatStore(project?)`: fresh state for tests. LocalStorage autosave is started in `main.tsx`.

The store does NOT clamp window/hitbox ranges when `totalFrames` changes. Editors should clamp what they write;
the validator reports out-of-range data.

## 5. UI kit & style

Dark, professional game-tool look. Tailwind v4 theme tokens (see `src/index.css`):
`bg-forge-950/900/850/800/700/600/500`, text `slate-*`, accent `ember-300..700` (orange).
Component classes: `.panel` `.panel-header` `.panel-body` `.section-title` `.btn` `.btn-primary` `.btn-ghost`
`.btn-danger` `.btn-icon` `.btn-active` `.input` (also for `<select>`) `.label` `.badge` `.kbd` `.range` `.num`
(tabular numbers). Base font size 13px; use `text-xs`/`text-[11px]` in dense panels.
`components/ui/NumberField.tsx`: labeled number input + optional slider (`slider`, `min`, `max`, `step`, `unit`,
`integer`, `testId` → input gets `data-testid=testId`, slider gets `${testId}-slider`).
Icons: `lucide-react`. Add `title` tooltips to icon-only buttons. Every feature root fills its container (`h-full`).

Layout: Studio = left list (264px, orchestrator) | center column (Viewport3D on top, TimelinePanel bottom, ~38% / min 260px)
| InspectorPanel right (344px). Other tabs get the full area under the toolbar (with 8px padding).

## 6. `data-testid` contract (E2E tests rely on these; keep them stable)

Orchestrator (exists): `toolbar`, `project-name`, `btn-save`, `btn-load`, `btn-undo`, `btn-redo`, `preset-select`,
`tab-studio|balance|combo|export`, `tab-panel-<tab>`, `autosave-status`, `weapon-move-list`, `weapon-item-<id>`,
`move-item-<id>`, `btn-add-weapon`, `btn-add-move`, `btn-duplicate-move-<id>`, `btn-delete-move-<id>`, `weapon-name`,
`enemy-select`, `toast-<kind>`.

- **W1 timeline**: `timeline-panel` (root), `btn-play` (with `aria-pressed` = isPlaying), `btn-prev-frame`,
  `btn-next-frame`, `btn-first-frame`, `btn-last-frame`, `btn-loop` (`aria-pressed`), `speed-0.25`, `speed-0.5`,
  `speed-1`, `frame-counter` (attribute `data-frame="<currentFrame>"`), `timeline-zoom-in`, `timeline-zoom-out`,
  `timeline-ruler`, `timeline-playhead`, `timeline-track-<windowType>`, `timeline-window-<windowId>`
  (+ `-handle-start`, `-handle-end`), `timeline-hitbox-<hitboxId>` if hitbox lanes are drawn.
- **W2 viewport3d**: `viewport3d` (root), `camera-preset-front|side|top|iso`, `viewport-hud`
  (attributes `data-frame`, `data-phase`, `data-hit="true|false"`).
- **W3 inspector**: `inspector-panel`, `input-move-name`, `input-total-frames`, `input-base-damage`,
  `input-stamina-cost`, `input-poise-damage`, `input-hitstop`, `select-motion-type`, `btn-add-hitbox`,
  `hitbox-item-<id>`, `btn-delete-hitbox-<id>`, `select-hitbox-shape`, `summary-badges`, `badge-total-time`,
  `badge-stamina-per-sec`, `badge-active-duration`, `badge-cancel-frame`.
  **W3 combos**: `combo-graph` (root), `combo-node-<moveId>`, `combo-edge-<linkId>`, `route-select`,
  `btn-new-route`, `route-summary`, `route-total-time`, `route-total-damage`, `route-total-stamina`, `route-total-poise`.
- **W4 simulator**: `balance-sim` (root), `sim-weapon-select`, `sim-route-select`, `sim-enemy-select`, `enemy-panel`,
  NumberFields `enemy-maxHp`, `enemy-maxPoise`, `enemy-poiseRegenPerSec`, `enemy-defense`, `enemy-attackCadenceSec`,
  `enemy-attackDamage`, `player-attackPower`, `player-maxStamina`; result cards `sim-dps`, `sim-ttk`,
  `sim-stamina-out`, `sim-poise-break`, `sim-dodge-safety`; charts `chart-weapon-compare`, `chart-timeline`, `chart-scaling`.
- **W5 exporters**: `export-tab` (root), `validator-panel`, `validator-summary`, `validator-issue` (one per row,
  attributes `data-severity`, `data-code`, `data-move-id`), `export-target-ue5|unity|godot`, `export-file-tab-<index>`,
  `export-code-preview`, `btn-copy-export`, `btn-download-export`, `btn-download-all`.

## 7. Presets (W5 replaces `src/data/presets/defaultPresets.ts`, API fixed)

`ProjectPreset { id, name, description, build(): CombatProject }`, `PROJECT_PRESETS`, `DEFAULT_PRESET_ID`,
`getPresetById`, `createDefaultProject()`. Stable ids so tests can target them:
preset ids `soulslike_sample` (DEFAULT: all 3 weapons + 4 enemies), `greatsword_only`, `katana_only`,
`twin_daggers_only`; weapon ids `wpn_greatsword`, `wpn_katana`, `wpn_twin_daggers`; enemy ids `enm_grunt`,
`enm_shield_knight`, `enm_assassin`, `enm_world_boss`; move ids prefixed `mv_gs_`, `mv_kt_`, `mv_td_`.

## 8. Verification for workers (parallel-safe)

- `npx tsc --noEmit` must report **zero errors in your own paths**. Errors in another worker's in-progress
  directory are not yours; mention them in your report but don't touch those files.
- Do NOT run `npm run build` (shared `dist/`). Don't use port 5173 or 4173.
- Unit tests: put `*.test.ts(x)` inside your own dir and run `npx vitest run src/features/<dir>`.
- Visual check (recommended): start a dev server on YOUR port in the background
  (W1 5201, W2 5202, W3 5203, W4 5204, W5 5205): `npx vite --port 52xx --strictPort`, then
  `node scripts/smoke.cjs http://localhost:52xx <abs-scratch-prefix> studio,combo` and Read the PNGs.
  Stop it when done (PowerShell: `Get-NetTCPConnection -LocalPort 52xx -State Listen | % { Stop-Process -Id $_.OwningProcess -Force }`).
  Other workers edit concurrently, so a transient error from another feature may appear; judge your own area.

## 9. Phase 2 additions (W7 ux-polish, appended)

New `data-testid`s (shell / `src/components/**`):
- `btn-help` (toolbar keyboard button, `aria-expanded`), `shortcut-help` (the dialog: `role="dialog"`, `aria-modal="true"`),
  `shortcut-help-backdrop`, `btn-close-help`. `?` (Shift+/) toggles it outside text inputs (`components/ui/useHelpHotkey.ts`);
  while open it swallows all other keydowns in the capture phase (app hotkeys are blocked) and traps Tab focus.
- Studio splitters (`components/ui/Splitter.tsx`, `role="separator"`): `splitter-left`, `splitter-right`, `splitter-timeline`
  (attributes `aria-valuenow/min/max`, `data-dragging`). Arrow keys ±16px (Shift ×4), Enter / double-click resets.
  Sizes persist in localStorage `combatforge3d.studioLayout.v1` (`{left, right, timeline|null}`; `null` = auto 38%).
- Error boundaries (`components/ui/ErrorBoundary.tsx`): fallback root `error-boundary-<id>` with `btn-error-retry`,
  `btn-error-reset`. Ids: `tab-studio`, `tab-balance`, `tab-combo`, `tab-export`, `weapon-move-list`, `viewport`,
  `timeline`, `inspector`.
- Toasts: container `toaster`; each live toast keeps `toast-<kind>` (`role="alert"` for errors, `status` otherwise);
  toasts that are animating out drop their testid and get `data-state="closing"`.
- Preset loading now reports `toast-success` (was `info`) and `toast-error` for an unknown preset id.

## 10. Phase 3 contract (schema v2): GLB rig & gizmo · root motion & feel · UE5 pipeline · Duel Arena

Phase 3 adds features without breaking anything: **all existing unit tests and the 17 Playwright E2E tests must keep
passing, and every existing `data-testid` stays.** Gate: `npm run typecheck && npm test` (+ `npm run test:e2e` at the end).

### 10.1 Ownership (Phase 3-1, parallel)

| Worker | Owns |
|---|---|
| A `gltf-gizmo` | `src/features/viewport3d/**` **except** `scene/Scene.tsx`, `scene/CharacterRoot.tsx`, `scene/CameraShakeRig.tsx` (integration slots, reserved for E) |
| B `feel-rootmotion` | `src/features/feel/**`, `src/features/timeline/**`, `src/features/inspector/**` |
| C `ue5-pipeline` | `src/features/exporters/**` |
| D `duel-arena` | `src/features/duel/**`, `src/data/presets/enemies.ts` |

Frozen for everyone in 3-1 (ask the orchestrator): `src/types`, `src/lib`, `src/store`, `src/components`, `src/App.tsx`,
configs, other preset files, `e2e/`, `src/test/`. Phase 3-2: E (`integration-polish`) owns the integration slots,
`components/**`, `App.tsx`, plus small wiring edits anywhere; F (`qa-tests`) owns tests, E2E, README, screenshots.

**Cross-worker read-only APIs (owners must keep them backward compatible):**
- viewport3d → used by Duel Arena: `pose.ts` (`computePose`, `getMotionTiming`, `IDLE_POSE`, `JOINT_NAMES`),
  `skeleton.ts`, `weaponGeometry.ts`, `collision.ts`, `scene/Weapon.tsx`, and **`scene/Mannequin.tsx`**, which since 3-0
  takes optional props `{ source?: () => { move, frame }, weapon?, color?, visorColor?, name? }` (no props = Studio behaviour).
- viewport3d `modelStore.ts` → used by the inspector: `useModelStore`, `useAttachBoneOptions()` (`['root', ...bone names]`),
  `selectBoneNames`, `getActiveClip`, types `RigMode`, `RigBoneInfo`, `LoadedModel`. Runtime only, never persisted.
- feel → used by viewport (3-2), duel, timeline: `evaluateRootMotion`, `totalRootMotion`, `applyEasing`, `ZERO_ROOT_MOTION`,
  `evaluateCameraShake`, `ZERO_SHAKE`, `playSfx(kind: 'swing'|'impact'|'parry'|'dodge', {intensity, pitch})`,
  `playCueSound(cue)`, `resumeAudio()`, `useAudioSettings` (muted/volume). Stubs exist from 3-0; B implements them
  without changing the signatures.

### 10.2 Data (v2, all optional, see `src/types/combat.ts`)
- `HitboxVolume.attachBone?`: undefined/`'root'` = character root space (moves with root motion); otherwise a GLB bone /
  socket name and `position/rotation` are relative to that bone. Unknown bone → render at root. Helper `getAttachBone(hb)`.
- `MoveData.rootMotion?: RootMotionSegment[]`: `{startFrame,endFrame,forwardMeters,lateralMeters,yawDeg,easing}`.
  Forward = facing direction (+Z at frame 0), lateral + = character right (= three.js −X at yaw 0), yaw + = turn right
  (three.js `rotation.y = −yaw`). Integrated along the current heading; overlapping segments accumulate.
- `MoveData.feedbackCues?: FeedbackCue[]`: `{frame,type:'camera_shake'|'sfx_swing'|'sfx_impact'|'vfx_spark',intensity,durationFrames?,pitch?}`.
  Helpers `getFeedbackCues(move)`, `getCuesCrossed(move, from, to)` (half-open `(from, to]`, for firing during playback).
- `MoveData.ueMontagePath?`: e.g. `/Game/Combat/Montages/AM_GS_Light1`; unset → exporters derive a default.
- `EnemyProfile.patterns?: EnemyAttackPattern[]`: invariant
  `0 ≤ telegraphStart ≤ activeStart ≤ activeEnd ≤ recoveryEnd ≤ totalFrames−1`, `parryStart ≤ parryEnd` inside
  `[0,totalFrames−1]`; `unguardable` = cannot be parried (evade only); `phaseThresholdHpPct` = only used while
  HP% ≤ value. No patterns → `deriveFallbackPattern(enemy)` (lib/factories).
- Constants: `ROOT_BONE`, `ROOT_MOTION_EASINGS` (+labels), `ROOT_MOTION_COLOR`, `FEEDBACK_CUE_TYPES`, `FEEDBACK_CUE_META`
  (label/short/color); `TABS` now includes `duel` (`Studio | Balance Sim | Combo Graph | Duel Arena | Export & Validate`).
- Factories: `createRootMotionSegment`, `createFeedbackCue`, `createEnemyPattern`, `deriveFallbackPattern`.

### 10.3 Migration (`lib/projectIO.ts`)
`PROJECT_SCHEMA_VERSION = 2`. A file with `version < 2` **or no version** is migrated by `migrateProjectV1toV2` (keeps every
field; injects `attachBone:'root'`, `rootMotion:[]`, `feedbackCues:[]`, `patterns:[]`) and `ParseResult.migratedFrom` is set
(the store toasts it on file load). v2 data is NOT modified (round-trip stable). LocalStorage (key
`combatforge3d.project.v1`, unchanged) goes through the same path on boot.

### 10.4 Store v2 actions (all undoable; use `coalesceKey` / `beginBatch` exactly as in §4)
`addRootMotionSegment(moveId, partial?)` (selects; starts at the playhead) · `updateRootMotionSegment(moveId, id, patch, opts)` ·
`removeRootMotionSegment` · `addFeedbackCue(moveId, partial?)` (selects; frame defaults to the playhead) ·
`updateFeedbackCue(moveId, id, patch, opts)` (pass `undefined` to clear `pitch`/`durationFrames`) · `removeFeedbackCue` ·
`setHitboxAttachBone(moveId, hitboxId, bone|null)` · `setMoveMontagePath(moveId, path|null, opts?)` ·
`addEnemyPattern(enemyId, partial?)` · `duplicateEnemyPattern` · `updateEnemyPattern(enemyId, id, patch, opts)`
(`phaseThresholdHpPct: undefined` clears) · `removeEnemyPattern` · `reorderEnemyPattern(enemyId, from, to)`.
UI selection (no history): `selectedRootMotionId`/`selectRootMotion`, `selectedCueId`/`selectCue`.
Hitbox transform edits from the gizmo use `updateHitbox` inside `beginBatch`/`endBatch` (1 undo step per drag).

### 10.5 Integration slots (filled by E in Phase 3-2)
`viewport3d/scene/Scene.tsx` (frozen in 3-1) wraps the character in `<CharacterRoot>`:
`{mode==='custom' && model ? <CustomRig/> : <Mannequin/>}`, the trails, `<Hitboxes/>` and `<HitboxGizmo/>`; and mounts
`<CameraShakeRig/>` after `<CameraRig/>`. `CustomRig.tsx` / `HitboxGizmo.tsx` are stubs that **A implements in place**
(new components A needs go in new files, rendered from those two or from `Hitboxes.tsx`). `CharacterRoot` /
`CameraShakeRig` are pass-through stubs for E. Everything inside `<CharacterRoot>` works in character-root space; A must
not apply root motion or shake itself (bone-attached hitboxes convert bone world matrices into CharacterRoot-local space).
Duel Arena emits combat events; E connects audio + camera shake to them in 3-2 (D leaves a documented hook).

**Final integration (Phase 3-2, E).** useFrame priorities in the Studio canvas (lower runs first; all ≤ 0 so R3F keeps
rendering): `-3` CameraShakeRig restore · `-2` CharacterRoot · `-1` GLB mixer + drei OrbitControls.update · `0` everything
else in mount order, CameraRig before CameraShakeRig apply.
- **CharacterRoot** (`scene/CharacterRoot.tsx`): each frame sets the group to `evaluateRootMotion(activeMove, currentFrame)`
  (position = offset, `rotation.y = −yawDeg·π/180`), transiently (no React render); identity for moves without root motion
  or when the toolbar toggle is off ("in-place preview"). Mannequin / GLB rig, trails, hitboxes and the gizmo proxy move
  with it; bone frames (`inverse(parentWorld) × boneWorld`) cancel the root transform, so nothing is applied twice, and the
  gizmo keeps editing root-relative data. The procedural `dodge` pose rolls in place when the move authors root translation
  (`pose.ts hasRootTranslation`; also fixes the duel's doubled roll travel).
- **Hit consistency**: the dummy lives outside CharacterRoot, so `useViewportData.getViewportHitEvents` wraps the attach
  frames with `rootMotionFrame.withRootMotion` (world = RM(frame) × attach(frame) × hitbox). HUD, popups, dummy reaction,
  camera-shake impact frames and sparks share that one cached result. Moves without root motion keep the old
  frame-independent path (bit-identical results).
- **Root motion guides** (`scene/RootMotionGuides.tsx`, world space): origin ghost (footprint ring + facing arrow), dashed
  path of the whole move, ruler from the origin to the current root (ROOT_MOTION_COLOR) and its DOM label
  `viewport-rootmotion-ruler` (`RootMotionRuler.tsx`, text `"1.20 m · 15°"`, `data-distance`, `data-yaw`) positioned by a
  projector in useFrame (no drei `<Html>`). Only for moves with root motion and the toggle on.
- **CameraShakeRig**: `evaluateCameraShake(move, frame, { impactFrames: hit contact frames })` (+ camera_shake cues, hitstop
  scaled). Applied as a camera-local position offset + small rotation right before render and removed at the start of the
  next frame (exact restore when untouched; only our delta is subtracted if an OrbitControls pointer handler moved the
  camera in between), so it never accumulates or fights OrbitControls / CameraRig presets. Frame-deterministic (also while
  paused / scrubbing). Test hooks on the `<canvas>`: `data-shake-trauma`, `data-camera`.
- **vfx_spark** (`cueSparks.ts` + `scene/CueSparks.tsx`): additive point bursts (generated sprite, no assets) at the hit
  point (hit within ±2 frames) / procedural weapon tip / active hitbox centre, root motion included; frame-deterministic.
- **Error isolation**: `scene/SceneErrorBoundary.tsx` inside the canvas: a failing GLB rig falls back to the mannequin
  (reset on a new model), a failing gizmo / guides / sparks just disappear (console.warn); canvas-level failures still hit
  ViewportErrorBoundary.
- **Duel feel** (`duel/duelFeel.ts`): `useDuelFeel()` (DuelArenaTab) subscribes to `subscribeDuelEvents` once while mounted:
  swing → `swing` (enemy lower pitch), hit / player_hurt → `impact` (intensity from the event), parry / perfect_parry →
  `parry` (perfect louder, pitch 1.25), dodge / evade → `dodge`, ko → heavy `impact`; trauma accumulator `duelShake`
  (cap 1, linear decay 1.7/s, amplitude trauma², seeded smooth noise) — largest on player_hurt, perfect_parry,
  enemy_stagger, ko, death. `<DuelShakeDriver/>` (DuelScene, before DuelCameraRig) writes it into `duelCameraOffset`.
  `resumeAudio()` on Start / Autoplay / any pointer or key gesture in the tab; `useAudioSettings` mute/volume respected
  (`btn-duel-audio-mute`); B's voice limiter caps 4× autoplay. Opening the shortcut help pauses a running fight (`?` is
  Shift+/, and Shift is a parry alias: that parry still fires on the Shift keydown, but the fight is paused right after;
  `F` is the recommended parry key).
- **Shared helper**: `applyTotalFrames`, `MIN_/MAX_TOTAL_FRAMES` live in `lib/frames.ts` (re-exported by
  `inspector/inspectorLogic.ts`).
- **Preset demo data** (`data/presets/presetFeel.ts`): cues on every attack except Greatsword Light 1 (the boot move stays
  a clean baseline; its hits still shake the camera), root motion on Roll 2.2 m, Sidestep (1.1 m right), Quickstep 1.4 m,
  lunges / thrusts 0.4–1.2 m, Jump Attack 1.0 m, slams 0.3–0.5 m. No preset hitbox uses `attachBone` (the Duel engine
  evaluates hitboxes in root space only).

### 10.6 Hotkey scoping (avoid collisions)
- Global: `Ctrl+Z/Y/Shift+Z`, `Ctrl+S`, `Ctrl+O`, `?`.
- Studio only (`activeTab==='studio'`): existing timeline keys + gizmo `W` translate, `E` rotate, `R` scale, `Esc` detach
  (never with Ctrl/Meta/Alt; never while typing).
- Duel only (`activeTab==='duel'`): `J`/left-click light, `K`/right-click heavy, `Space` dodge, `F`/`Shift` parry, `R` reset.
All handlers ignore keystrokes in input/textarea/select/contentEditable and while the help modal is open.

### 10.7 New data-testids (Phase 3)
- A: `viewport-model-import` (button), `viewport-model-input` (file input), `viewport-dropzone`, `viewport-model-status`,
  `viewport-rig-mode` (`data-mode=procedural|custom`), `viewport-clip-select`, `btn-fit-move-to-clip`, `btn-unload-model`,
  `gizmo-mode-translate|rotate|scale`, `gizmo-mode-off`.
- B: `timeline-track-root_motion`, `timeline-rootmotion-<id>` (+`-handle-start`/`-handle-end`), `timeline-track-cues`,
  `timeline-cue-<id>`, `btn-audio-mute` (`aria-pressed`), `audio-volume`; inspector `select-attach-bone`,
  `input-montage-path`, `rootmotion-editor`, `btn-add-rootmotion`, `rootmotion-item-<id>`, `cue-editor`, `btn-add-cue`,
  `cue-item-<id>`.
- C: new UE5 files appear as additional file tabs **after** the existing four (`export-file-tab-0..3` unchanged).
- D: `duel-arena` (root, `data-state=idle|running|paused|ended`), `duel-canvas`, `duel-enemy-select`, `btn-duel-start`,
  `btn-duel-reset`, `btn-duel-autoplay`, `duel-player-hp`, `duel-player-stamina`, `duel-input-buffer`, `duel-enemy-hp`,
  `duel-enemy-poise`, `duel-telegraph` (`data-pattern-id`, `data-phase`), `duel-log`, `duel-log-entry` (`data-kind`),
  `duel-summary`, `pattern-editor`, `pattern-item-<id>`, `btn-add-pattern`, `btn-delete-pattern-<id>`.
- E (3-2): viewport toolbar `btn-toggle-rootmotion`, `btn-toggle-shake` (both `aria-pressed`, default on);
  `viewport-rootmotion-ruler` (`data-distance`, `data-yaw`; only for moves with root motion); canvas attributes
  `data-shake-trauma` / `data-camera`; Duel toolbar `btn-duel-audio-mute` (`aria-pressed` = muted).

### 10.8 Verification ports (Phase 3)
A 5301, B 5302, C 5303, D 5304, E 5305 (F uses Playwright's 4173). Start dev servers with
`npx vite --port 53xx --strictPort --bypass-lock`; stop them when done. Don't run `npm run build` in 3-1.
Vite 8 allows only one `vite preview` per project: a leftover preview blocks Playwright's own webServer on :4173,
so manual previews (e.g. `scripts/screenshots.cjs` on 5306) must also pass `--bypass-lock` and be stopped afterwards.
