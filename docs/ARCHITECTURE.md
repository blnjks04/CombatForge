# CombatForge 3D: Architecture & Contracts

> Sections 1–10 were written as the per-phase worker contracts (Phase 0–3) and are kept as history: the ownership
> tables, ports and "frozen" notes no longer apply. Data rules, store rules, test ids and helpers in them are still valid
> unless §11 (Phase 4, schema v3, the current reference) says otherwise.

A local web tool for 3D action-game combat design: frame windows, hitboxes, combo graphs,
balance simulation and engine export (UE5 / Unity / Godot 4).

Stack: Vite 8 · React 19 · TypeScript 7 (strict, `noUnusedLocals/Parameters`) · Tailwind CSS v4 ·
Zustand 5 + immer · three / @react-three/fiber 9 / @react-three/drei 10 · Recharts 3 ·
@xyflow/react 12+ (available for the Combo Graph) · lucide-react · Vitest 5 + Testing Library · Playwright.

```
npm run dev          # vite dev server (5173)
npx tsc --noEmit     # type check (whole project, single tsconfig.json)
npm run build        # tsc + vite build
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
*(Superseded by schema v3, see §11.1: `PROJECT_SCHEMA_VERSION` is now 3 and v1 / v2 files are migrated to v3; the v1 → v2
step below is still the first step of that migration.)* `PROJECT_SCHEMA_VERSION = 2` (Phase 3). A file with `version < 2` **or no version** is migrated by `migrateProjectV1toV2` (keeps every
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

## 11. Phase 4 (schema v3): hit-feel tuning — reference

Goal: one person can tune 손맛 / 타격감 (startup, active, recovery, cancels, hitstop, hit reaction, feedback) quickly and
*feel* the result in the tool. **Engine export / import of the v3 data is not done yet**: the exporters compile, keep
their pre-v3 output and tests, and ignore every v3 field.

**Rules that still apply to every change**
1. **Absent v3 field = pre-v3 behaviour, bit-identical.** Old projects, the four original presets and every pre-v3 test
   keep their numbers; new behaviour only appears once the designer authors the new field (resolvers in §11.3 return the
   legacy values). Frozen by e.g. `duel/duelEngine.legacy.test.ts` (recorded bot-fight hashes), the simulator and
   viewport legacy tests.
2. Every existing `data-testid` stays (E2E and unit tests rely on them; §11.8 lists the Phase 4 ones).
3. No new npm dependencies, no dummy controls, feature components take no props (store-driven).
4. UI language: English labels, Korean help text / tooltips / toasts. Same dark UI kit (§5).
5. Every number shown for a move (inspector badges, timeline readout, Balance Sim, Combo route panel, Lab, validator,
   Duel) goes through the shared libs below, so the tabs agree tick for tick (`src/test/frameRules.crosscheck.test.ts`
   cross-checks `frameAdvantage` ⇔ `feelTimeline` ⇔ the Duel engine).

*History.* Phase 4 was built in parallel in one working tree: 4-0 contracts (0a store / data, 0b pure libs), 4-1
features (A playback + feel, B viewport, C inspector + combos, D duel, E sim + validator, L lab), 4-2 integration, 1 : N
duel, Feel Showcase preset, frame-rule cross-check, accessibility / small-screen pass (U1–U3), 4-3 QA + docs. The
per-worker ownership table, ports (54xx) and the interim API notes `docs/phase4-api-0a.md` / `-0b.md` were folded into
this section afterwards; §§1, 8 and 10 are earlier-phase history.

### 11.1 Data (v3) — `src/types/combat.ts`, defaults / limits `src/lib/feelDefaults.ts`

`feelDefaults.ts` separates `LEGACY_*` (what resolvers return for an absent field: input buffer 10, Duel player hitstun 22 /
blockstun 12), `NEW_*` (what the editor writes when a feature is switched on: `NEW_HITSTOP` freeze / slowScale 0.1 / shake
0.04, `NEW_HIT_REACTION` flinch 16 / 10 / 0.35 m over 12 f ease_out, `NEW_CHARGE`, `NEW_TARGETING`, `NEW_WARP`, `NEW_GUARD`,
`DEFAULT_FEEL_OPTIONS` all 1) and `FEEL_LIMITS` (clamp ranges for sanitizers, number fields and the validator, e.g.
hitstop 0–60 f, slowScale 0.02–0.5, hitstun 0–180 f, input buffer 0–30 f, cue delay 0–60 f, feel scales 0–2).
`DEFAULT_HUMAN_REACTION_FRAMES = 13`.

| Field (all optional) | Absent = |
|---|---|
| `FrameWindow.type` `move_cancel` / `jump_cancel` (new rows, appended to `WINDOW_TYPES`) | — |
| `FrameWindow.condition` / `ComboLink.condition`: `always \| on_hit \| on_whiff \| on_block` | `always` |
| `ComboLink.blendFrames` (visual cross-fade only) / `direction` (`any \| neutral \| forward \| back \| left \| right`) | 0 / `any` |
| `FeedbackCue.type` + `rumble`, `hit_flash`, `screen_flash`, `fov_kick`, `slow_mo`; `trigger` (`frame \| on_hit \| on_whiff \| on_block`), `delayFrames`, `hitboxId` filter, `timeScale`, `fovDeg`, `color` | `frame`, delay 0 |
| `MoveData.hitstop: {attackerFrames, victimFrames, mode: freeze\|slow, slowScale, shakeAmplitude, attackerShakeAmplitude}` | both = `hitstopFrames`, freeze, no shake |
| `MoveData.hitReaction: {type: none\|flinch\|stagger\|launch\|knockdown, hitstunFrames, blockstunFrames, knockbackMeters, knockbackFrames, knockbackEasing, launchHeightMeters, guardStaminaDamage}` | no stun (advantage unknown), old `move.knockback` recoil |
| `MoveData.animSpeed[]` `{startFrame,endFrame,rate}`, `clipBinding {clipName, startTimeSec?}` | source time = frame / 60 |
| `MoveData.charge`, `inputBufferFrames`, `targeting {turnRateDegPerSec, trackUntilFrame, warp?}`, `hurtboxWindows[]` | no charge, buffer 10, no tracking, body unchanged |
| `EnemyProfile.hurtboxes[]`, `CombatProject.playerHurtboxes[]` (`HurtboxVolume`) | one default body capsule (= the old dummy capsule) |
| `EnemyAttackPattern` `trackUntilFrame`, `turnRateDegPerSec`, `hitstopFrames`, `playerHitstunFrames`, `playerBlockstunFrames`, `guardStaminaDamage`, `knockbackMeters` | pre-v3 Duel constants |
| `PlayerStats.guard {stabilityPct, chipDamagePct, startupFrames}` | no guard |
| `CombatProject.feelOptions {shakeScale, flashScale, hitstopScale, rumbleScale, slowMoScale}` | all 1 |

**Project IO** (`lib/projectIO.ts`): `PROJECT_SCHEMA_VERSION = 3`. A file with `version < 3` (or none) is migrated —
`migrateProjectV1toV2` (v2 defaults, never lowers the version) then `migrateProjectV2toV3` (version bump only; the store
never injects v3 fields) — and `ParseResult.migratedFrom` is set; loading a file toasts `스키마 v<from> → v3 자동 마이그레이션`
(`toast-info`). Every v3 field is type / enum checked (unknown → dropped), clamped to `FEEL_LIMITS`; a `cue.hitboxId` that
matches no hitbox of the move is dropped. v3 ranges (anim speed, hurtbox windows, warp, `charge.holdFrame`,
`trackUntilFrame`) are clamped into `[0, totalFrames−1]`; legacy ranges keep stale in-range values so the validator can
report them. Overlap / ordering is the validator's job. `normalizeMove(raw)` = one move with the file rules (Lab snapshots).
**Corrupt autosave**: `readStoredProject()` → `{project, corrupt, raw}`; on boot an unreadable `combatforge3d.project.v1` is
copied to `CORRUPT_STORAGE_KEY` = `combatforge3d.project.v1.corrupt`, a `toast-warning` "저장된 프로젝트를 읽을 수 없습니다"
is shown and the sample loads.

Factories (`lib/factories.ts`, write the `NEW_*` defaults): `createHitstopSettings(move, partial?)` (attacker = victim =
the move's `hitstopFrames`, clamped 0..60), `createHitReaction`, `createAnimSpeedSegment` (0–7, rate 0.5),
`createChargeSettings`, `createTargetingSettings` (no warp), `createWarpSettings`, `createHurtbox` (body capsule
`[0,0.9,0]`, r 0.35, length 1.1), `createHurtboxWindow` (0–11, height 0.5, radius 1), `createGuardSettings`,
`createFeelOptions`. `cloneMoveWithNewIds` / `cloneWeaponWithNewIds` also renew `animSpeed` / `hurtboxWindows` ids, remap
`cue.hitboxId`, and keep the `cue_rcp_<recipe>` tag of recipe-made cue ids (§11.6).
Constants (`lib/constants.ts`): `WINDOW_TYPE_META` (`move_cancel` "Move Cancel" `MC` `#6366f1`, `jump_cancel` "Jump Cancel"
`JC` `#fb7185`), `FEEDBACK_CUE_META`, `CANCEL_CONDITIONS` / `_META`, `CUE_TRIGGERS` / `_META`, `HIT_REACTION_TYPES` / `_META`,
`HITSTOP_MODES` / `_META`, `INPUT_DIRECTIONS` / `_META` (glyphs `* ● ↑ ↓ ← →`), `PREVIEW_FPS_OPTIONS = [60, 30, 20]`,
`LAB_STORAGE_KEY = 'combatforge3d.lab.v1'`, `CORRUPT_STORAGE_KEY`.

### 11.2 Timing rules (the single definition; every tab implements exactly this)

| Term | Rule |
|---|---|
| frame / tick | A **frame** is a move frame (0-based, inclusive ranges). A **tick** is one real 60 Hz update; tick 0 shows frame 0. Without hitstop and slow-mo tick === frame. |
| move clock | Float frame the attacker shows; per tick it advances `g × r`: g = global time scale (slow-mo, else 1), r = 1, 0 during a freeze hitstop, `slowScale` during a slow hitstop. Hitstop left, stun left and knockback progress are game time (advance g per tick); cue effect lengths (`durationFrames` of slow_mo / flash / fov / rumble / shake) are real ticks. |
| contact tick T | `ContactEvent {frame F, hitboxId, blocked?}` happens on the first tick whose move clock ≥ F. Each hitbox lands at most once per execution (and per enemy in a 1 : N duel). |
| attacker hitstop | N_a = `round(attackerFrames × hitstopScale)`. Freeze: F is shown on T and held on T+1..T+N_a (`hitstop.active`; T itself is not active), T+N_a+1 shows F+1. Slow: during those N_a ticks the clock advances `slowScale` per tick. `attackerTickAt(hs, k)` (frameAdvantage) = first tick showing F+k: freeze `N_a + k`; slow `⌈k / s⌉` while `k ≤ N_a·s`, else `N_a + ⌈k − N_a·s⌉`. |
| multi-hit stop | A new contact sets the remaining stop to `max(remaining, N_a)` — never the sum. Contacts on the same tick (several hitboxes, or several enemies in a 1 : N duel) therefore stop the attacker once, for the longest stop. Hits on separate ticks after the stop ended each add their own N_a. |
| victim | N_v = `round(victimFrames × hitstopScale)`, S = hitstun (hit) or blockstun (blocked). Phase `hitstop` on T..T+N_v (when N_v > 0), the reaction phase (`hitstun` / `blockstun` / `launch` / `knockdown`) on T+N_v+1..T+N_v+S, **first actionable tick = T+N_v+S+1**. With N_v = 0 the contact tick already shows the reaction phase. A new contact restarts the reaction from the current offset (`interruptedReaction`). Duel launch / knockdown add `KNOCKDOWN_GETUP_FRAMES` of get-up before the actionable tick. |
| advantage | Ticks relative to T = 0: attacker ends at `attackerTickAt(total − F)` (freeze: N_a + total − F), cancels at `attackerTickAt(c − F)` (c = earliest cancel frame > F allowed under the hit state); victim acts at N_v + S + 1. Advantage = victim − attacker. Equal hitstop ⇒ the fighting-game rule `S − (frames after F)`. No authored reaction ⇒ `null` (shown as "—"), never invented. Default contact = the LAST predicted contact. |
| hit confirm | Window = ticks from T until the last tick still showing L, L = last frame of a cancel window allowing `hit` or of a link usable on hit (end-of-move links excluded): freeze `N_a + (L − F)`. `ok` if ≥ human reaction (Lab, default 13 f), else `tight`; nothing to confirm into = `none`. |
| link / true combo | Transition frame c = max(link start, F+1) (≤ the link window end, else `unreachable`); target frame 0 starts on tick `attackerTickAt(c − F)` and its first contact G lands on `attackerTickAt(c − F + G)`. `gap = targetContactTick − victimActionableTick + 1`; **gap ≤ 0 → TRUE COMBO** (the follow-up connects on or before the victim's last stun tick), gap n > 0 → `GAP nf` (victim free for n ticks). Blend frames are visual only. F = the last source contact before the link start (else the first contact the window outlasts). |
| on_hit / on_block / on_whiff | Hit state of THIS execution: `none \| hit \| blocked`, merged hit > blocked > none (`mergeHitState`). Conditions: `on_hit` ⇔ `hit`, `on_block` ⇔ `blocked`, `on_whiff` ⇔ `none`, absent / `always` ⇔ any (`conditionAllows`). A link needs both its own condition and its governing window's condition (`getLinkWindow`). Cues: `on_hit` / `on_block` fire once per matching contact (respecting `cue.hitboxId`) when the move clock reaches contact frame + delay; `on_whiff` fires iff the execution has **no contact at all**, at `min(last active frame + 1, total − 1)` + delay (last active = max end of `active` windows, else of hitboxes; neither → never). on_hit and on_whiff are exclusive. The delay is on the move clock, so a freeze hitstop does not consume it. Frame cues outside `[0, total−1]` never fire; after the move ends the clock runs on virtually until every pending cue fired; a cue id fires at most once per tick. |
| link transition | `cancelFrame` / link start = the SOURCE frame replaced by target frame 0 (frames 0..c−1 of the source play). Start = `getLinkStartFrame` (explicit `cancelFrame` → first allowed window of the link's type → `totalFrames` = only when the source ends). `move_cancel` / `jump_cancel` windows never govern links. |
| real time | `realTicks = frames + hitstopTicks + slowMoTicks` of one execution until a hand-over frame (`computeRealTime`, §11.3). Real move length = `moveEndTick + 1`. |

The Duel implements the same contract on its authored-reaction path (contact on T, stun released on T+N_v+S+1, combo
counter = hits landing up to and including the last stun tick). Its freeze model differs only in who waits: 1 : 1 freezes
the world for `min(N_a, N_v)` and holds the longer side for the difference; 1 : N stops each fighter individually.

### 11.3 Shared pure libs (`src/lib`, no React / DOM / store, deterministic, never mutate input)

**`hitFeel.ts`** — `resolveFeelOptions(project)` (absent → all 1, each 0..2), `resolveHitstop(move, feel?)` →
`{attackerFrames, victimFrames, mode, slowScale, shakeAmplitude, attackerShakeAmplitude, authored}` (frames ×
`hitstopScale`, rounded, no upper clamp; amplitudes × `shakeScale`; slowScale clamped 0.02..0.5), `resolveHitReaction(move)`
(sanitized copy or `null` = legacy; type `none` keeps its numbers), `resolveInputBuffer` (absent 10, else 0..30),
`getCueTrigger`, `getCueDelay` (0..60), `HitState`, `mergeHitState`, `CANCEL_WINDOW_TYPES` (dodge / attack / move / jump
cancel), `isCancelWindowType`, `conditionAllows`, `getCancelWindowsAt(move, frame, hitState)`, `linkWindowType(link)`,
`getLinkWindow(source, link, hitState)` → `{startFrame, endFrame, atMoveEnd, window}` or `{blocked: 'link_condition' |
'window_condition'}`, `isLinkBlocked`, `canTakeLinkAt(source, link, frame, hitState)`. Without conditions
`getLinkWindow(...).startFrame === getLinkStartFrame` and usability equals the pre-v3 Duel `canChainAt`.

**`feelTimeline.ts`** — the presentation timeline. `buildFeelTimeline(move, contacts, opts)` expands one execution into
real ticks: attacker hitstop, victim hitstop + hit shake, stun, knockback (`knockbackMeters × ease(k / knockbackFrames)`
along the attacker's facing at the contact, starting when the victim hitstop ends), launch arc (apex mid-stun, lands when
the stun ends), slow-mo cues (`effectiveSlowMoScale` = `1 − (1 − timeScale)·slowMoScale`, 0.05..1; overlaps → smallest),
flash / fov / rumble / camera shake (`camera.shake` = `evaluateCameraShake` with re-timed shake cues + an impact kick per
contact tick, equal to the legacy frame-based shake without hitstop / slow-mo) and every cue firing.
Options `{feel, hitstop: false (pure frame data), slowMo: false, attackerYawAtFrame, maxTicks, effects: false (timing only)}`.
Result `{moveId, moveFrames, durationTicks, moveEndTick, totalHitstopTicks, hitstop, reaction, feel, contacts:
ResolvedContact[] {frame, hitboxId, blocked, tick, victimActionableTick, interruptedReaction}, whiffFrame, cueFirings
{cueId, type, trigger, tick, contactIndex}, ticks: FeelTick[]}`. `FeelTick` is a structural superset of `PlaybackFxState`
(minus `source`) plus `attackerShake`, `victim.reaction / contactIndex / ticksSinceContact / phaseProgress`,
`camera.shake`, `moveEnded`. Helpers: `sampleFeelTimeline(tl, tick)` (floor + clamp), `tickAtMoveFrame(tl, frame)`,
`predictContacts(move, {blocked?})` (first frame of each hitbox; none → first active frame with `hitboxId ''`),
`normalizeContacts`, `getWhiffFrame`, `neutralFeelTick`, `CUE_DEFAULT_TICKS` (slow_mo 30, hit_flash 10, screen_flash 6,
fov_kick 12, rumble 12), `DEFAULT_FLASH_COLOR`.
**Real time** (one formula for the Studio readout, inspector `Real` badge, combo route real time and Balance Sim real DPS):
`realTicksUntil(tl, untilFrame)`, `hasSlowMoCue(move)`, `realTimeOf(tl, noSlow?, untilFrame)` →
`MoveRealTime {frames, realTicks, hitstopTicks, slowMoTicks, seconds}` (hitstopTicks measured on the slow-mo-off build),
and `computeRealTime(move, contacts, {...timelineOpts, untilFrame})` which builds both timelines (`effects: false`) and
calls `realTimeOf`. A slow-mo still running at the hand-over does not slow the next move.

**`frameAdvantage.ts`** — `attackerTickAt(hs, k)` (§11.2), `earliestCancelFrame`, `firstActionableFrame(move, hitState)`,
`computeFrameAdvantage(move, {contactFrame?, feel?, cancelTypes?})` → `{contactFrame, reactionAuthored, onHit, onBlock,
firstActionableFrame}` (`SideAdvantage {attackerHitstop, victimHitstop, victimStun, victimActionableTick, attackerEndTick,
cancelFrame, attackerCancelTick, advantage, advantageOnCancel}`), `computeHitConfirm(move, {…, humanReactionFrames})` →
`{windowTicks, hitOnlyWindowTicks, lastInputFrame, verdict}`, `effectiveStartup(target, link?)` (perceived = max(startup,
blend)), `classifyLink(source, link, target, {feel, blocked, sourceContactFrame, targetContactFrame, sourceContacts,
targetContacts})` → `{kind, label, reason (ko), onlyOnHit, transitionFrame, targetStartTick, targetContactTick,
victimActionableTick, gapFrames, linkWindow, blendFrames}`. `LinkKind`:
`true_combo` (gap ≤ 0) · `link_gap` ("GAP nf") · **`no_hit`** ("MOVE LINK": the source or the target cannot hit — a
dodge / step → attack or attack → dodge link; it can be taken, it is just not a combo; UI chip `MOVE`) · `unreachable`
(condition never holds, or the window closes before the first contact) · `unknown` (both hit, no source reaction).
`onlyOnHit` adds " · HIT ONLY". `sourceContacts` / `targetContacts` replace the prediction (an empty list = prediction, so a
3D whiff of the Lab dummy never turns an attack into a movement link).

**`phaseEdit.ts`** — ripple edits that keep every range valid (windows, hitboxes, root motion, anim speed, hurtbox
windows, warp, cues, holdFrame, trackUntilFrame, link `cancelFrame`): `insertFrames(move, at, n)`,
`removeFrames(move, from, n)` (items entirely inside are dropped; `removeFrames(insertFrames(m,a,n),a,n)` deep-equals m),
`getPhaseSpan` / `getPhaseLength` / `resizePhase(move, 'startup'|'active'|'recovery', delta)` / `setPhaseLength`, and
`retimeFromSnapshot(original, nextTotal)`: the non-destructive total-frames change. **Always pass the snapshot taken at
gesture start** (focus / pointer-down), never an intermediate, so 62 → 8 → 80 within one gesture restores every range
(`inspector/TotalFrames.regression.test.tsx`). Growing: `cancelFrame === old total` follows the new total.

**`animWarp.ts`** — `sourceTime(f) = startTimeSec + (1/60)∫₀^f rate`; `sourceTimeAtFrame`, `frameAtSourceTime`,
`animRateAtFrame`, `sourceDurationConsumed`, `fitRateToPlaceSourceTime`, `validateAnimSpeed` (overlap / out of range /
inverted / rate). **`tickRate.ts`** — `sampledFrames(total, fps, phase)`, `analyzeTickRate(move, {fps, phase?, sweep?})`
→ risk `none|low|medium|high` (high = an active window / hitbox can be skipped entirely without sweep; at 30 fps a 1-frame
window can be missed, at 20 fps 3 frames are needed), `isTickDropped`, `frameDropSchedule` (stateless hash).
**`batchEdit.ts`** — `selectMoves(project, filter)`, `NumberEdit {op: delta|set|percent, value}`,
`applyBatchEditToMove`, `previewBatch(project, selection, edit)` → `{rows (diffs, ko notes), moves, changedCount}`; phases go
through `resizePhase`; hitstop on a legacy move edits `hitstopFrames` when attacker = victim edit, else creates a
legacy-looking authored hitstop. **`targeting.ts`** — `evaluateTargetedRootMotion(move, frame, target?)`,
`sampleTargetedPath`, `integrateFacing`, `bearingDeg`, `wrapDeg`, `computeWarpScale` (`clamp((D − stop)/W, 0, 3)`);
no targeting / target → exactly `evaluateRootMotion`. **`hurtbox.ts`** — `defaultHurtbox()` (capsule r 0.35, h 1.8),
`resolveHurtboxes`, `DUMMY_HURTBOX_PLACEMENT`, `getActiveHurtboxWindows`, `hurtboxScaleAt` (product, 0.2..1.5),
`scaleHurtbox`, `applyHurtboxWindows` (same array when nothing applies), `placeHurtbox`, `intersectHitboxHurtbox`,
`testHitboxAgainstHurtboxes` (best = highest `damageMultiplier`, i.e. the weak point wins). The default capsule placed at the
dummy gives the same hits as the pre-v3 `getDummyCapsule()` test.

### 11.4 Stores and the Studio bridge

**`useCombatStore` v3 actions** (all undoable; `opts?: MutateOptions = {coalesceKey?, skipHistory?}`; the store does not
clamp — editors clamp with `FEEL_LIMITS`; every `update*` deletes keys whose patch value is `undefined`):
`setHitstop(moveId, patch?, opts?)` (creates `createHitstopSettings(move)` first) / `clearHitstop` ·
`setHitReaction` / `clearHitReaction` · `addAnimSpeedSegment(moveId, partial?)` (at the playhead, 8 f, selects it) /
`updateAnimSpeedSegment` / `removeAnimSpeedSegment` · `setClipBinding(moveId, binding|null)` / `clearClipBinding` ·
`setCharge` / `clearCharge` · `setInputBuffer(moveId, frames|null)` (null = legacy 10) · `setTargeting` (patch `warp`
ignored) / `clearTargeting` · `setTargetingWarp` / `clearTargetingWarp` · `addHurtboxWindow` (at the playhead, 12 f,
selects it) / `updateHurtboxWindow` / `removeHurtboxWindow` · `addEnemyHurtbox(enemyId, partial?)` / `addPlayerHurtbox`
(first add = default body capsule; if the first added volume is not the default body, the implicit body is materialised
first so body hits keep landing; later adds = `Weak Point N` sphere ×1.5; selects it) + `update*` / `remove*` ·
`setFeelOptions(patch)` (creates all-1 first) / `clearFeelOptions` ·
**`replaceMove(moveId, nextMove, label = 'Replace move', opts?)`** → boolean: whole move replaced in place (id kept), one
undo step; rapid calls with the same `opts.coalesceKey` merge into one step (inspector gestures, recipes, A/B swap) ·
`applyMoveBatch(label, edits: {moveId, move}[])` → count, ONE undo step (0 = no step).
Through existing actions: window `condition`, cue v3 fields, link `condition / blendFrames / direction`, enemy pattern v3
fields, `updatePlayer({guard})`. `removeHitbox` drops cue `hitboxId` filters pointing at it; `duplicateEnemy` renews
hurtbox ids. Selection (no history): `selectedAnimSpeedId`, `selectedHurtboxWindowId` (cleared on move / weapon change),
`selectedHurtboxId` (kept across moves); helpers `findHurtbox(project, id)`, `selectSelectedHurtbox`.

**`useLabStore`** (`src/store/useLabStore.ts`; localStorage `combatforge3d.lab.v1`; NOT undoable, NOT in the project file;
sanitized field by field on load): `previewFps 60|30|20`, `frameDropPct 0..50`, `inputLatencyFrames 0..12`, `sweepHits`
(true), `humanReactionFrames 1..60` (13), `hitstopPlayback` (true), `dummy {distance 0.3..10 = 1.6, lateralOffset −5..5,
behavior idle|guard}`, `duel {passiveEnemy, infiniteHp, enemyCount 1|2|3, hotApply}`, `showHurtboxes`, `showSpeedGraph`,
`showGhost`, `labOpen` (never restored), `labSection` (`conditions|dummy|duel|display|feel|ab|batch|checklist`),
`snapshots[]` (`{id, label, moveId, weaponId, move, createdAt}`, max 50) and `compare {moveId, snapshotId} | null`, each
with a setter (`addSnapshot(move, weaponId, label?)` deep-copies). `resetLabStore()` for tests.

**`usePlaybackFx`** (`src/store/usePlaybackFx.ts`, transient): `{source: 'idle'|'playing', tick, frame (float), hitstop
{active, progress, mode}, timeScale, victim {phase, offset, shake, flash, flashColor}, camera {fovKickDeg, screenFlash
{opacity, color}, rumble}, cuesFired}`; `publish(partial)` (shallow merge), `reset()`, `getPlaybackFx()`,
`createIdlePlaybackFx(frame)`. The Studio clock publishes one `FeelTick` per real tick while playing; idle mirrors
`currentFrame` with no hitstop.

**`studioBridge.ts`** (`src/store`): the viewport registers geometry providers, everyone else reads them.
`registerContactProvider` / `registerTipSpeedProvider` / `registerResponseFrameProvider` (each returns an unregister
function); readers `getStudioContacts(move)` (falls back to `predictContacts`), `hasContactProvider()`,
`getStudioTipSpeed(move)` / `getStudioResponseFrame(move)` (null without a provider). Change notification:
`getStudioBridgeVersion()` bumps on every (un)register and on `notifyStudioBridgeChanged()` (rig / clip loaded, geometry
rebuilt); `subscribeStudioBridge(listener)` → unsubscribe. React readers use
`useSyncExternalStore(subscribeStudioBridge, getStudioBridgeVersion)` (`timeline/useStudioBridgeVersion.ts`) and key their
caches on the version. Flow while playing: clock → `buildFeelTimeline(move, getStudioContacts(move), {feel, hitstop:
lab.hitstopPlayback})` → `usePlaybackFx` → viewport renders the attacker at the exact frame and victim / camera from it.

### 11.5 Contact source (why two tabs can show different numbers)

- **Studio-side numbers use the 3D hit test of the active move** when the viewport provider is registered: timeline
  playback and readout, inspector badges (`resolveContactBasis(move, getStudioContacts(move))` in
  `inspector/inspectorLogic.ts`; badge `badge-contact-source` says `3D hit test` / `predicted (3D: miss)`), the Lab
  checklist (active move only) and the combo link editor's badge (`combos/LinkFeelFields.tsx`, when the source is the active
  move). On a 3D whiff the real-time badge follows the whiff (no hitstop) while advantage / hit confirm assume the predicted
  hit. A guarding Lab dummy makes the geometric contacts `blocked`.
- **Balance Sim, the validator, the combo route panel / graph and feel recipes are geometry-free**: they analyse every move
  without a viewport and always use `predictContacts` (first frame of each hitbox).

### 11.6 Features by tab (final state)

- **Studio playback** (`features/timeline`): `usePlaybackClock` walks the feel timeline (playhead really stops / slows on
  hit, slow-mo slows everything, conditional / delayed cues fire at the contact); transport `btn-hitstop-playback` (off =
  legacy frame playback, no hitstop), state chip `playback-state` (`data-state idle|playing|hitstop|slowmo`), real-time
  readout `playback-realtime` (`data-real-ticks`, `data-stop-ticks`, `data-slow-ticks`), preview fps 60 / 30 / 20 + frame
  drop, rumble via the Gamepad API (+ visible indicator). Tracks: move / jump cancel rows with condition badges, Anim Speed,
  Hurtbox windows, markers (charge hold, tracking / warp), weapon-tip speed graph, A/B ghost outlines, on-hit / block / whiff
  cue markers drawn at the contact (drag = delay). Ripple: Alt+drag an edge, phase −/+ buttons (`phaseEdit`).
  `describeRealTime` (playbackEngine) only formats `realTimeOf` (lib/feelTimeline); the inspector `badge-real-time`
  (`computeFeelSummary`) also takes `realTicks` from `realTimeOf` — `src/test/realTime.shared.test.ts` pins that the numbers
  did not change. (The badge tooltip's "+ hitstop Nf" is `totalHitstopTicks` = ticks the attacker is held / slowed, which
  differs from `realTimeOf`'s `hitstopTicks` = extra ticks for slow-mode hitstop and under slow-mo.)
- **Viewport** (`features/viewport3d`): dummy reacts from the published tick (victim hitstop + shake, flinch / stagger /
  launch / knockdown, knockback, guard pose + blockstun with the Lab guard dummy, hit flash), attacker shake, fov kick,
  screen flash overlay; hurtboxes (toggle, low-profile windows, weak-point multiplier in the popup, gizmo editing);
  dummy placement from the Lab; targeting / warp applied and drawn; GLB persisted in IndexedDB and `clipBinding` per move;
  tick-rate HUD warning when 30 / 20 fps without sweep would miss a hit; response frame + input latency in the HUD.
- **Inspector** (`features/inspector`): Total frames field edits via `retimeFromSnapshot` (commit on blur / Enter /
  pointer-up, Esc restores, one undo step); sections Hitstop, Hit reaction, Input (buffer + charge), Targeting + warp,
  Hurtbox windows, Anim speed, Clip binding, Hurtboxes (player body / active enemy); cue editor with trigger / delay /
  hitbox filter / new kinds; window condition select; phase −/+ (Shift = ±5). Badges: `+Hit` / `+Blk` advantage, hit
  confirm, `Real` time, 30 fps risk, input buffer, contact source. **Feel recipes** (`feelRecipes.ts`: `light`, `medium`,
  `heavy`, `launcher`, `finisher`, `multi`; intensity 0.5–1.5): one `replaceMove` writes an authored hitstop, a hit reaction
  (hitstun raised until the hit is plus after its earliest cancel) and on_hit / on_block / on_whiff cues. Recipe cues get ids
  `cue_rcp_<recipeId>_…`; re-applying any recipe replaces exactly those, user cues survive (frame-triggered impact cues are
  switched to on_hit; a recipe cue is skipped when a user cue already plays its role). Frame data, damage and links are never
  touched. A first-run hint (`feel-hint`) offers a recipe or the Feel Showcase preset.
- **Combos** (`features/combos`): link editor gains condition / blend / direction; edges show the condition and the link
  class; the route panel classifies every step (TRUE / GAP nf / MOVE / UNREACH / ?) and totals real time incl. hitstop.
- **Duel** (`features/duel`): honours every v3 field (separate attacker / victim hitstop incl. slow, authored reactions with
  the armor rule, knockback / launch / knockdown, cancel conditions, move / jump cancel, per-move input buffer, charge,
  directional links, targeting + warp, hurtboxes, guard with blockstun / chip / guard break, pattern tracking / hitstop /
  player hitstun / knockback), Lab conditions (latency, fps + drops, sweep, passive enemy, infinite HP, enemy guard,
  **1–3 enemies** with an attack token, lock-on `Q`, **hot apply** of data edits without a reset), gamepad. Determinism:
  same seed + inputs = same result; legacy data = legacy results (recorded hashes).
- **Balance Sim** (`features/simulator`): `Count hitstop` adds **Real DPS / Real TTK / Hitstop cost** (`1 − RealDPS / DPS`)
  next to the legacy DPS; route classification chips (TRUE COMBO / GAP / MOVE / needs hit / whiff only), longest guaranteed
  chain, guard share, charge level, hitstop scaling chart, formulas popover (`sim-formulas`).
- **Validator** (`exporters/validator.ts`): 17 v3 codes — `FEEL_VALUE_OUT_OF_RANGE`, `FEEL_RANGE_OUT_OF_MOVE`,
  `ANIM_SPEED_OVERLAP`, `CUE_HITBOX_MISSING`, `CONDITION_NEVER_SATISFIED`, `CANCEL_BEFORE_CONTACT`,
  `CHARGE_HOLD_NOT_IN_STARTUP`, `TARGETING_ORDER`, `MINUS_ON_HIT`, `HIT_CONFIRM_TIGHT`, `ACTIVE_TOO_SHORT_30FPS`,
  `IMPACT_CUE_ON_WHIFF`, `HEAVY_NO_HITSTOP`, `GUARD_OUT_OF_RANGE`, `HURTBOX_INVALID`, `HURTBOX_SCALE_CLAMPED`,
  `PATTERN_TRACKS_DURING_HIT`. The legacy-number lints (30 fps, impact cue on whiff, heavy without hitstop) only run on moves
  that already use a v3 field, so pre-v3 projects get exactly the pre-v3 report. Each issue navigates to its field.
- **Lab** (`features/lab`, toolbar `btn-lab`, Esc closes): test conditions, Studio dummy, Duel options, display toggles,
  project `FeelOptions` sliders (undoable) with **Comfort** (shake 0.35, flash 0.25, slow-mo 0); A/B snapshots (rename,
  delete, compare + ghost, swap = one undo step, diff table); batch edit (filter, deltas or a recipe, preview, ONE undo
  step); feel checklist for the active move (13 rules: heavy without hitstop, impact cue on a frame trigger, no feedback
  cue, cancel before contact, recovery not cancellable, active too short for 30 fps, hit confirm tight, minus on hit, no
  reaction, slow startup without anticipation, light with long hitstop, flat hitstop rhythm, slow response) with
  jump-to-fix actions.
- **Presets**: `feel_showcase` ("Feel Showcase": weapon `wpn_fs_longsword`, moves `mv_fs_*`, enemies
  `enm_fs_gate_knight`, `enm_fs_brute`) is the worked example of every v3 field; the four original presets stay pre-v3.
- **Accessibility / small screens**: real `tablist` / `tab` roles on the main tabs (arrow keys / Home / End), one `h1`,
  panel headings, labelled controls, drawer focus handling, toolbar compacts below 1280 px (Tailwind `xl`), Studio side
  panels can be hidden (`btn-toggle-left-panel` / `-right-panel`), app minimum width 1024 px.

### 11.7 Hotkeys added in Phase 4
Studio: Alt+drag ripple, Shift+click on phase −/+ (±5), Enter / Esc in gesture fields, Tab + Enter on timeline blocks, Esc
closes the Lab drawer. Duel: hold `J` / `K` charge, hold `L` guard, `I` jump, `W A S D` move / direction, `Q` next target;
gamepad (standard mapping) L-stick, X/RB, Y/RT, A, B, LT, hold LB, R3. The hitstop-playback switch, preview fps and the Lab
toggle are buttons only. The full list lives in `components/ui/ShortcutHelp.tsx` (`SHORTCUT_GROUPS`).

### 11.8 Phase 4 `data-testid`s (from the code; `<x>` = id / index / key)

- **Shell**: `btn-lab` (`aria-expanded`), `btn-toggle-left-panel`, `btn-toggle-right-panel`.
- **Timeline / playback**: `timeline-feelbar`, `btn-hitstop-playback` (`aria-pressed`), `playback-realtime`,
  `playback-state` (`data-state`), `preview-fps-<fps>`, `preview-frame-drop`, `rumble-indicator`, `btn-toggle-speed-graph`,
  `timeline-track-anim_speed`, `timeline-animspeed-<id>`, `timeline-track-hurtbox_windows`, `timeline-hurtboxwindow-<id>`,
  `timeline-track-markers`, `timeline-marker-charge`, `timeline-track-speed`, `timeline-ghost-<id>`,
  `<window testid>-condition`, selection strip `phase-quick`, `phase-<p>-dec|len|inc`, `timeline-window-condition`,
  `timeline-cue-trigger`, `timeline-cue-delay`, `timeline-animspeed-start|end|rate`, `btn-delete-animspeed`,
  `timeline-hurtboxwindow-start|end|height|radius`, `btn-delete-hurtboxwindow`.
- **Viewport**: `viewport-victim-state` (`data-phase`, `data-reaction`), `viewport-screen-flash`, `viewport-hurtbox-rest`,
  `viewport-hurtbox-scale`, `viewport-response`, `viewport-tickrate`, `viewport-tickrate-missed`, `viewport-toggle-hurtboxes`,
  `hit-popup-guard`, `hit-popup-multiplier`.
- **Inspector**: badges `badge-contact-source`, `badge-adv-hit` (`data-value`), `badge-adv-block`, `badge-hit-confirm`
  (`data-verdict`), `badge-real-time` (`data-ticks`, `data-contact-source`), `badge-tick-risk`, `badge-input-buffer`;
  `input-total-frames-slider`; `phase-buttons`, `phase-len-<phase>`, `btn-phase-<phase>-dec|inc`; `window-condition-<id>`;
  recipe `inspector-recipe`, `select-recipe`, `select-recipe-intensity`, `btn-apply-recipe`, `recipe-description`,
  `recipe-preview`, `recipe-not-applicable`, `feel-hint`, `btn-feel-hint-dismiss|apply|showcase`; hitstop
  `inspector-hitstop`, `toggle-hitstop`, `hitstop-legacy-hint`, `input-hitstop-attacker|victim|slowscale|shake|attacker-shake`,
  `btn-hitstop-link`, `select-hitstop-mode`; reaction `inspector-hitreaction`, `toggle-hitreaction`, `hitreaction-legacy-hint`,
  `select-reaction-type`, `input-reaction-hitstun|blockstun|kb-meters|kb-frames|launch|guard-stamina`,
  `select-reaction-kb-easing`; input `inspector-input`, `toggle-input-buffer`, `input-input-buffer`, `toggle-charge`,
  `input-charge-hold-frame|max-hold|stamina|dmg-scale|poise-scale`; targeting `inspector-targeting`, `toggle-targeting`,
  `input-target-turnrate|track-until`, `toggle-warp`, `input-warp-max|stop`; `inspector-hurtbox-windows`,
  `btn-add-hurtbox-window`, `hurtbox-window-item-<id>`, `hurtbox-window-height|radius-<id>`, `btn-delete-hurtbox-window-<id>`;
  `inspector-anim-speed`, `btn-add-anim-speed`, `anim-speed-item-<id>`, `anim-speed-rate-<id>`, `btn-delete-anim-speed-<id>`,
  `anim-speed-issues`; `clip-binding`, `select-clip-binding`, `input-clip-start`, `btn-clear-clip-binding`; hurtboxes
  `inspector-hurtboxes`, `hurtbox-list-player|enemy`, `hurtbox-item-<id>`, `btn-duplicate|delete-hurtbox-<id>`,
  `hurtbox-editor`, `input-hurtbox-name`, `select-hurtbox-shape`, `select-hurtbox-bone`, `input-hurtbox-dmg-mult`,
  `input-hurtbox-pos|rot-<axis>`, `input-hurtbox-<axis>`; cue fields `cue-trigger|delay|hitbox|color|fov|timescale-<id>`.
- **Combos**: `edge-kind-<id>`, `edge-tags-<id>`, `route-link-class-<i>`, `route-real-time`, `route-combo-check`,
  `route-row-class-<i>`.
- **Balance Sim**: `sim-feel-controls`, `sim-count-hitstop`, `sim-guard-share`, `sim-charge-<pct>`, `sim-feel-row`,
  `sim-real-dps`, `sim-real-ttk`, `sim-hitstop-cost`, `sim-true-combo`, `sim-route-steps` (`data-true-combos`, `data-gaps`,
  `data-needs-hit`, `data-whiff-only`), `sim-route-step-<i>` (`data-kind`, `data-gap`, `data-only-on-hit`, `data-on-whiff`),
  `sim-formulas-toggle`, `sim-formulas`, `sim-formulas-close`, `sim-results`, `sim-scaling-mode`, `sim-scaling-mode-<m>`,
  `chart-hitstop-scaling`, `hitstop-scaling-metric`, `hitstop-scaling-empty`.
- **Validator**: `validator-categories`, `validator-category-<cat>`.
- **Lab**: `lab-drawer`, `btn-close-lab`, `lab-btn-wide`, `lab-tab-<section>`, `lab-checklist-count`, `lab-drawer-body`;
  `lab-section-conditions|dummy|duel|display|feel|ab|batch|checklist`; conditions `lab-reset-conditions`, `lab-frame-drop`,
  `lab-input-latency`, `lab-input-latency-ms`, `lab-sweep`, `lab-hitstop-playback`, `lab-human-reaction`,
  `lab-human-reaction-ms`, `lab-dummy-distance`, `lab-dummy-lateral`, `lab-duel-enemy-count` (+ `lab-duel-enemy-count-<n>`), `lab-duel-passive`,
  `lab-duel-infinite-hp`, `lab-duel-hot-apply`, `lab-show-hurtboxes|speed-graph|ghost`; segmented controls render
  `<prefix>-<value>` with `aria-pressed` (`lab-fps-60|30|20`, `lab-dummy-behavior-idle|guard`, `lab-duel-enemy-count-1|2|3`); feel `lab-feel-status`, `lab-feel-reset`, `lab-feel-comfort`,
  `lab-feel-<key>`; A/B `lab-ab-take`, `lab-ab-empty`, `lab-ab-list`, `lab-ab-item|label|compare|swap|delete-<id>`,
  `lab-ab-ghost`, `lab-ab-compare-off`, `lab-ab-orphans`, `lab-ab-orphan|restore-<id>`, `lab-ab-diff`, `lab-ab-diff-row`,
  `lab-ab-diff-count`, `lab-ab-diff-empty`; batch `lab-batch-weapon|motion|name|attacks-only|count`,
  `lab-batch-op|value-<key>`, `lab-batch-clear`, `lab-batch-apply`, `lab-batch-recipe-box`, `lab-batch-recipe`,
  `lab-batch-recipe-apply`, `lab-batch-preview`, `lab-batch-row`; checklist `lab-checklist`, `lab-checklist-clean`,
  `lab-check-item` (`data-rule`, `data-severity`), `lab-check-action-<rule>-<i>`.
- **Duel**: setup `duel-guard-setup`, `duel-guard-enabled`, `guard-input-stabilityPct|chipDamagePct|startupFrames`,
  `duel-enemy-count`, `duel-enemy-count-<n>`, `duel-training-simultaneous|passive|infinite-hp|enemy-guard`,
  `duel-hot-apply`, `duel-hot-applied` (`data-frame`), `duel-lab-latency|fps|drops|sweep`, `duel-legend-target`;
  HUD `duel-guard-state` (`data-state`), `duel-hit-state`, `duel-hitstop` (`data-active`), `duel-charge-bar`,
  `duel-enemy-list` (`data-count`, `data-target`), `duel-enemy-row-<n>`, `duel-enemy-hp-<n>`, `duel-enemy-poise-<n>`,
  `duel-enemy-panel`, `duel-combo`, `duel-telegraph-track`, `duel-lab-badge`, `duel-screen-flash`,
  `duel-rumble-indicator`; summary `duel-stat-blocks|combo|reactions|evades-v3|charges|fps-miss|enemies`; pattern editor
  `pattern-v3-fields`, `pattern-input-<field>`, `pattern-input-<field>-enabled`, `pattern-track-marker`.

### 11.9 Worked examples (pinned by unit tests: `lib/feelTimeline.test.ts`, `inspector/feelLogic.test.ts`, `combos/linkFeel.test.ts`, `simulator/simFeel.test.ts`)

**Example 1 — single hit, authored hitstop + flinch.** 30 frames, active 8–10, hitbox `h1` 8–10, `hitstop {attacker 6,
victim 8, freeze, shake 0.04}`, `hitReaction {flinch, hitstun 20, blockstun 10, knockback 0.35 m over 12 f ease_out}`, cues
`sfx_swing` frame 6 and `sfx_impact` on_hit. `buildFeelTimeline(move, predictContacts(move))`: tick 6 swing fires; tick 8
(T) contact on frame 8, impact fires, victim `hitstop`; ticks 9–14 attacker `hitstop.active`, frame stays 8; tick 15 shows
frame 9. Victim `hitstop` ticks 8–16 (N_v = 8), `hitstun` 17–36, **actionable at 37** (= 8+8+20+1); knockback runs 17–28.
Frame 29 is shown at tick 35 (`moveEndTick`), `totalHitstopTicks` 6, `durationTicks` 38. `computeFrameAdvantage`: attacker
ends 6 + (30 − 8) = 28, victim acts 29 → **on hit +1**; block 8 + 10 + 1 = 19 → **on block −9**.

**Example 2 — a link classified as a true combo.** Source as above plus `attack_cancel` 14–24; link `light` → target whose
first hitbox starts on frame 16. F = 8 (tick 0), c = max(14, 9) = 14 → target starts at tick 6 + (14 − 8) = 12, connects at
12 + 16 = **28**; victim first actionable tick 8 + 20 + 1 = **29**. gap = 28 − 29 + 1 = 0 → `true_combo`. Target startup 17
→ gap 1 → `GAP 1f`. Guarded: victim acts at 8 + 10 + 1 = 19.
