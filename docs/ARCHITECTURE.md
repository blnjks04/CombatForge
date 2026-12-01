# CombatForge 3D: Architecture & Contracts

> Sections 1–10 were written as the per-phase worker contracts (Phase 0–3) and are kept as history: the ownership
> tables, ports and "frozen" notes no longer apply. Data rules, store rules, test ids and helpers in them are still valid
> unless §11 (Phase 4, schema v3) or §12 (Phase 5, the AI agent pipeline: MCP server, baseline, motion intake, Unreal
> plugin, engine trace check, gate) says otherwise. §11 and §12 together are the current reference; §12's rule list
> supersedes §11's.

A local web tool for 3D action-game combat design: frame windows, hitboxes, combo graphs,
balance simulation and engine export (UE5 / Unity / Godot 4). Since Phase 5 an AI agent can drive the same code headless
through an MCP server, and a GAS-based Unreal plugin runs the exported data with the studio's timing rules (§12).

Stack: Vite 8 · React 19 · TypeScript 7 (strict, `noUnusedLocals/Parameters`) · Tailwind CSS v4 ·
Zustand 5 + immer · three / @react-three/fiber 9 / @react-three/drei 10 · Recharts 3 ·
@xyflow/react 12+ (available for the Combo Graph) · lucide-react · Vitest 5 + Testing Library · Playwright.

```
npm run dev          # vite dev server (5173)
npx tsc --noEmit     # type check (whole project, single tsconfig.json)
npm run build        # tsc + vite build
npm test             # vitest run  (src/**/*.test.ts(x), jsdom)
npm run test:e2e     # playwright (e2e/), builds + previews on :4173
npm run mcp:build    # MCP server bundle → dist-mcp/server.mjs (§12.12)
npm run mcp          # run it on stdio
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
*feel* the result in the tool. *Superseded by Phase 5 (§12.5, §12.6):* the UE5 export now also carries every v3 field,
compiled into `CombatForgeData.cfue` (`combatforge.ue.v1`) for the CombatForge Unreal plugin; the pre-v3 UE5 files, and
the Unity / Godot exports, are unchanged and still ignore v3 fields. Nothing is imported back from an engine except
engine traces (§12.8).

**Rules that still apply to every change** (Phase 4 list; §12 restates and extends it)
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

## 12. Phase 5: AI agent pipeline — reference

Goal (`docs/intent/ai-agent-pipeline.md`): an AI agent with no screen takes a short brief ("greatsword, heavy, 3 hits, last
one knocks down") and optionally a motion (GLB), drives the studio through an MCP server, and repeats on its own until
(1) the result sits inside the **baseline** target ranges of its weapon class, (2) the **validator** and the **Lab feel
checklist** report nothing, and (3) the **engine traces** recorded by the CombatForge Unreal plugin equal the studio's
prediction, both in timing and in where the hits land. Only then does a person play it; their feedback in words becomes intensity / tempo changes. The web UI stays
the person's view of the same numbers. Out of scope: making motions, VFX / sound assets (only paths and timing),
multiplayer, any runtime other than GAS.

The agent's step-by-step walk-through is `docs/AI_PIPELINE.md` (not repeated here). The working contract the phase was
built from, `docs/phase5-contract.md`, is history; where it and this section differ, this section is right. Its
geometry conventions (§4.2, G1–G13) are restated in §12.7 as the definition.

**Guaranteed vs implemented.** A statement in this section followed by a test name is pinned by that test; everything
else describes the code as it is and may change without a test failing.

**Rules that still apply to every change** (§11's list, updated)
1. **An absent field = the previous behaviour, bit-identical.** Phase 5 adds only optional project data
   (`CombatProject.baseline`, `ClipBinding.rootMotionBone`, §12.10); `PROJECT_SCHEMA_VERSION` stays 3. Pinned by
   `lib/baseline/persistence.test.ts`, `lib/motion/clipBindingIO.test.ts`, `viewport3d/motionIntake.crosscheck.test.ts`,
   `src/test/ue5Data.test.ts` (pre-v3 UE5 files unchanged; an export without `rootMotionBone` keeps its `exportId`) and
   every Phase 4 legacy test.
2. Every existing `data-testid` stays (§11.8, §12.11).
3. **No new npm dependencies, with two exceptions added for the MCP server: `@modelcontextprotocol/sdk` (^1.32) and
   `zod` (^4).** No dummy controls; feature components take no props.
4. UI language: English labels, Korean help text / tooltips / toasts.
5. **Same numbers everywhere.** An MCP tool calls the shared lib or feature engine the UI calls (§11.3); it never
   re-implements a rule. If the function is tangled with React / the store, extract the pure part and make both sides
   call it (`botSeedFor` in `duel/duelBot.ts` and `hitstopCost` in `simulator/simFeel.ts` were extracted this way). The
   gate (`runGate`) is called by both `pipeline_gate` and the Lab Baseline tab. MCP edits reproduce store edits
   (`src/mcp/editRules.test.ts` runs both and compares).
6. **Headless code loads in Node without a DOM.** `src/mcp/**`, `src/lib/{baseline,motion,engineTrace,pipeline}` and
   whatever they import must not touch `window` / `document` at import time; their tests start with
   `// @vitest-environment node` (`src/test/setup.ts` guards its `window` use; `src/test/nodeEnv.test.ts`).
7. **Plugin source and its copy move together.** After any change under `unreal/CombatForge`, run
   `node unreal/tools/sync-plugin-bundle.mjs` (`src/test/ue5PluginBundle.test.ts` fails until you do). After changing
   the Feel Showcase preset, the compiler (`ueData.ts`) or the plugin clock, regenerate the golden traces (§12.12).
8. **Engine comparisons are exact.** Engine vs studio tolerance is 0 ticks unless a caller asks otherwise, and contact
   frames must be equal (G9 accepts one frame only on a hitbox within 1 mm of the other outcome). A timing or placement
   mismatch is a plugin / export / convention defect, never a reason to edit the move data. Only a hit that both sides
   agree does not land (`misses`) is a data problem.

### 12.1 Pieces and where they live

| Piece | Where | What |
|---|---|---|
| MCP server | `src/mcp/server.ts`, `session.ts`, `instructions.ts`, `toolkit.ts`, `tools/*.ts`; helpers `analysis.ts`, `editRules.ts`, `moveEdit.ts`, `sanitize.ts`, `lookup.ts`, `fieldDocs.ts` | stdio MCP server over one in-memory project; 46 tools (§12.2). Built to `dist-mcp/server.mjs` by `vite.mcp.config.ts`; registered in `.mcp.json` as `combatforge`. |
| Baseline | `src/lib/baseline/` (`defaultTable`, `adjust`, `roles`, `profiles`, `evaluate`, `plan`, `reference`, `sanitize`, `edit`); tools `tools/baseline.ts`; UI `features/lab/BaselineSection.tsx` | Target ranges per weight class and role, evaluation, plan, reference import (§12.3). |
| Motion intake | `src/lib/motion/` (`gltfLoader`, `rig`, `restPose`, `motionAsset`, `inPlace`, `rootMotionFit`, `tipPath`, `swing`, `applyClip`); tools `tools/motion.ts`; UI `features/inspector/ExtractRootMotion.tsx` | Read a GLB headless, extract root motion, propose phase windows, fit a move to a clip (§12.4). |
| Compiled UE data | `src/features/exporters/ueData.ts`, `exportUE5Compiled.ts`, `exportersCore.ts`, `uePluginBundle.ts` (generated), `ueDamage.ts` / `ueGeometry.ts` (writers of the damage and geometry test fixtures); tools `tools/unreal.ts` | `combatforge.ue.v1` + `exportId`, scenario files, the plugin source inside the UE5 export (§12.5). |
| Unreal plugin | `unreal/CombatForge/` (+ `unreal/README.md`), `unreal/HostProject/`, `unreal/Fixtures/`, `unreal/tools/sync-plugin-bundle.mjs` | GAS-based runtime that runs the compiled data on a 60 Hz clock and records traces (§12.6). |
| Engine trace check | `src/lib/engineTrace/` (`schema`, `parse`, `predict`, `scenario`, `geometry`, `compare`, + `README.md`, `fixtures/`); tools `tools/trace.ts`; UI `features/enginecheck/EngineCheckPanel.tsx` (Export tab) | Trace / scenario formats, predicted trace, geometric contact prediction (G1–G13), comparator (§12.7, §12.8). |
| Gate | `src/lib/pipeline/` (`gate`, `actions`, `engine`, `types`); tools `tools/pipeline.ts`; UI `features/lab/GateSection.tsx` | One "is it done?" verdict and the next actions (§12.9). |
| Live end-to-end run | `scripts/pipeline-e2e.mjs` | The whole pipeline over MCP, as an agent plays it, with or without Unreal (§12.12). |

### 12.2 MCP server, tool contract, session

**Server** (`server.ts`). `main()` redirects `console.log / info / debug` to stderr (stdout carries only the protocol),
creates a session from the `blank_project` preset and serves every tool of `collectTools()` over stdio
(`SERVER_NAME = 'combatforge'`, `SERVER_VERSION = '1.0.0'`, `instructions` = `SERVER_INSTRUCTIONS`, the agent's short
manual). A result goes out as compact JSON text plus `structuredContent` (a non-object result is wrapped as
`{result}`; non-finite numbers become `null`). A `ToolError(code, message, details?)` becomes an MCP tool error
`{error: {code, message, details?}}`; anything else thrown is `internal` and logged to stderr. Codes in use:
`not_found`, `invalid_argument`, `out_of_range`, `conflict`, `no_project`, `no_path`, `io_error`, `internal`.
Relative paths resolve against the server's working directory (`ctx.resolvePath`). `readOnly` becomes the MCP
`readOnlyHint`.

**Tool contract** (`toolkit.ts`). A module exports `tools: ToolModule` built with `defineTool({name, title, description,
input, readOnly?, handler})`; `input` is a zod raw shape with `.describe()` on every field; the handler returns plain
JSON. Tool modules import `defineTool`, `ToolError`, zod and shared libs only — never the MCP SDK, the server, React or
anything needing a DOM at import time (Node APIs inside handlers are fine). `tools/index.ts` `TOOL_MODULES` lists the
modules; `collectTools()` refuses to start on a duplicate name (naming both modules) or a name that does not match
`^[a-z][a-z0-9]*(_[a-z0-9]+)+$`. Conventions: frames / ticks are 60 Hz integers unless a field name says otherwise
(`...Sec`, `...Meters`, `...Deg`, `...Pct`); results lead with the numbers an agent decides on and avoid per-tick arrays
unless `verbose`; mutating tools return `revision`, created ids and `adjustments` (what the sanitizer clamped, dropped or
renamed). Whatever a tool writes survives `normalizeProject` unchanged (`sanitize.ts` diffs request vs stored value).
Contacts are predicted (`predictContacts`: the first frame of each hitbox; no hitbox → the first active frame) in every
tool except `duel_run` (3D hit tests), `geometry` scenarios (`trace_*` and the placement part of `pipeline_gate` use the
geometric prediction of §12.7) and the engine itself (`ue_run_scenario`).

**Session** (`session.ts`, `McpStudioSession implements StudioSession`). One `CombatProject` in memory, deep-frozen;
it is not `useCombatStore` (the store is a browser singleton with autosave, toasts and wall-clock coalescing).
`mutate(label, recipe)` = one immer edit = one undo step; a recipe that changes nothing records no step and keeps the
revision; a recipe that throws leaves the project untouched. `load(project, path)` replaces the project and clears the
history. `undo` / `redo` move whole tool calls. `revision` increases on every change (mutate, load, undo, redo);
`dirty` = changed since load / save; history depth `HISTORY_LIMIT` (200). `serialize()` is byte-for-byte the web app's
Save; `McpStudioSession.parse(text)` is `parseProjectJSON` (v1 / v2 → v3 migration) and refuses a project with no
weapon. The store's editing rules (id creation, cleaning links / routes on delete, refusing to delete the last weapon /
enemy) are mirrored in `editRules.ts`, pinned by `editRules.test.ts`.

**Tools** (from `src/mcp/tools/*.ts`; RO = `readOnly`):

| Tool | Module | What it does |
|---|---|---|
| `project_new` | project | Replace the session with a preset (`preset`, default `blank_project`); clears history. Returns the summary. |
| `project_open` | project | Load a `.combatforge.json` (`path`), migrating v1 / v2; returns `migratedFrom`, warnings, summary. |
| `project_save` | project | Write the project exactly as the web Save does (`path`, default the opened / last saved path). |
| `project_summary` (RO) | project | Ids and one digest row per move (startup, phases, hitstop, reaction, advantage, hit confirm, real ticks, links), routes, enemies. |
| `project_get` (RO) | project | Stored JSON of one move / weapon / enemy / settings. |
| `project_history` | project | Undo / redo whole tool calls, or list the step labels. |
| `weapon_edit` | edit | Create / update / duplicate / delete a weapon (`emptyMoves` on create). |
| `move_create` | edit | Add a move with any fields (template = the UI's "add move"), or duplicate one; sanitized; returns `moveId`, `digest`. |
| `move_update` | edit | Patch a move (v3 objects merge, `null` removes), `items` add / update / remove list entries by id. |
| `move_delete` | edit | Delete a move; links to it and route entries are removed. |
| `move_link` | edit | Add / update / remove a combo link; returns its classification (`true_combo`, `link_gap`, ...). |
| `route_edit` | edit | Create / update / delete a combo route; returns the route analysis. |
| `enemy_edit` | edit | Create / update / duplicate / delete an enemy, `patternOps` on its attack patterns. |
| `project_update` | edit | Player stats + guard, `feelOptions`, `playerHurtboxes`. |
| `move_retime` | frames | Frame-safe ripple edits: `resize_phase`, `set_phase_length`, `insert_frames`, `remove_frames`, `set_total_frames`. |
| `move_batch` | frames | Lab batch edit (`lib/batchEdit`) over a filter, one undo step, `dryRun`. |
| `move_recipe` | frames | Apply a feel recipe (`moveIds`, `recipe`, `intensity` 0.5–1.5) as one undo step, `dryRun`. |
| `analyze_move` (RO) | analyze | Every inspector / timeline number of a move (phases, damage, hitstop, advantage, hit confirm, real time, tick-rate risk, contacts, cue firings). |
| `analyze_link` (RO) | analyze | `classifyLink` of one link (ticks, gap, kind). |
| `analyze_route` (RO) | analyze | The combo route panel for a route or an ad-hoc chain. |
| `sim_run` (RO) | sim | Balance Sim: legacy and real DPS / TTK, `hitstopCost`, dodge safety, route feel, optional per-move efficiency. |
| `duel_run` (RO) | duel | N seeded Duel fights (1 : 1–3) with the autoplay bot; aggregates, `perFight` with `verbose`. |
| `validate_project` (RO) | validate | The Export tab validator, filterable, counts always complete. |
| `validate_checklist` (RO) | validate | The Lab feel checklist for a move / weapon / everything; `fixes` as data. |
| `baseline_list_profiles` (RO) | baseline | Built-in and stored profiles, per-weapon assignment, adjustments, roles. |
| `baseline_get_targets` (RO) | baseline | Effective target ranges of a weapon / profile after inheritance and the knobs. |
| `baseline_plan` (RO) | baseline | Target sheet per hit for `{hits, ending}`: roles, recipe + intensity, ranges, suggested values, link tick budgets. |
| `baseline_evaluate_move` (RO) | baseline | One move against its role: verdict, failing metrics with `delta` / `fix` / `fields`, missing, passed. |
| `baseline_evaluate_route` (RO) | baseline | Route metrics plus every step against its role. |
| `baseline_evaluate_weapon` (RO) | baseline | Scorecard of every move and route of a weapon. |
| `baseline_assign` | baseline | Store a weapon's profile / intensity / tempo (`adjustments`: ids, words or a person's phrase such as "더 묵직하게") and explicit move roles. |
| `baseline_import_reference` | baseline | Build a `reference` profile from measured values (`path` or `data`), optionally assign it. |
| `baseline_remove_profile` | baseline | Delete a stored profile; assigned weapons fall back to their class default. |
| `ue_export_files` | unreal | Write the export of one engine (`ue5` / `unity` / `godot`) into a folder; returns `exportId` for ue5. |
| `ue_write_data` | unreal | Write `CombatForgeData.cfue` (to the file a running editor watches); returns `exportId`, `unchanged`. |
| `ue_install_plugin` | unreal | Copy / update the plugin source into `<project>/Plugins/CombatForge`, enable it, write the data, set Data File Path. |
| `ue_run_scenario` | unreal | Run a scenario (`scenarioPath`, `scenario`, or `routeId` = forced contacts, hit dummy) through `UnrealEditor-Cmd -run=CombatForgeScenario` headless on the session data compiled now, and compare the trace; a geometry run whose link needed a hit that did not land returns `chainBroken: true` with the partial trace. |
| `trace_compare` (RO) | trace | Compare a `.cftrace.jsonl` with the studio: rules verdict, contacts verdict (geometry scenarios: against the geometric prediction, with distances), findings, failed checks. |
| `trace_predict` | trace | Write / return the trace the studio predicts for a scenario (geometry scenarios: under the geometric contacts, with `geometry`). |
| `trace_scenario_from_route` | trace | Build a scenario from a route or move list (`victim`, `contacts`, `distanceMeters`, `lateralMeters`, `enemyId`, `outPath`), validate it, show the predicted steps and, for `geometry`, where each hitbox lands. |
| `trace_validate_scenario` (RO) | trace | Check a scenario against the format and the project. |
| `motion_inspect` (RO) | motion | Skeleton and clips of a GLB (`frames` at 60 Hz, `fitScale`, `tipBone`). |
| `motion_analyze_clip` (RO) | motion | Root motion fit + swing proposals with evidence for one clip. |
| `motion_apply_clip` | motion | Fit a move to a clip in one undo step (length, `clipBinding`, root motion, optionally the swing's windows). |
| `pipeline_gate` (RO) | pipeline | The three criteria (engine: timing and placement per unit, `requirePlacement`), `done` / `readyForPerson`, next actions (§12.9). |
| `pipeline_apply_plan` | pipeline | Write `baseline_plan`'s values (`parts`: `weight`, `timing`) onto a route's attacks, one undo step. |

### 12.3 Baseline (`src/lib/baseline`)

**Classes and profiles.** Weight classes `light | medium | heavy`; built-in profiles `default_light`, `default_medium`,
`default_heavy` (`DEFAULT_PROFILE_IDS`), never stored. Default class by category (`CATEGORY_CLASS`): `twin_daggers` →
light; `katana`, `straight_sword`, `spear`, `custom` → medium; `greatsword` → heavy. The table and the reasoning behind
every range are in `defaultTable.ts` (60 Hz frames, meters, authored cue intensity). Stored profiles
(`project.baseline.profiles`) are `custom` or `reference`; a stored profile that `inherits` a class takes every metric it
does not define from that class, per role and metric; without `inherits` an undefined metric is not checked.
`resolveBaseline(project, weapon, override?)` → the profile actually used (an unknown id falls back to the class
default and reports `fallbackFrom`), its tuning, and the inherited + tuned ranges.

**Roles** (`BASELINE_ROLES`): `opener`, `followup`, `heavy`, `launcher`, `finisher`, `multi`. `inferMoveRole` takes the
first rule that applies: explicit (`project.baseline.moveRoles`) → movement (cannot hit: no role) → name (launch /
rising / uppercut / 띄우… → launcher; finish / ender / breaker / 마무리… → finisher; the checklist's heavy words → heavy)
→ ≥ 2 predicted contacts → multi → position among the attacks of the weapon's routes with ≥ 2 attacks (first opener,
middle followup, last finisher; most votes wins) → damage vs the weapon's median (≥ 1.4× heavy, ≤ 0.8× opener, else
followup). Recipe per role (`ROLE_RECIPE`): opener light, followup medium, heavy, launcher, finisher, multi; recipe
intensity per class (`CLASS_RECIPE_INTENSITY`): light 0.75, medium 1, heavy 1.25.

**Metrics** (`evaluate.ts`; values from the shared libs with predicted contacts, i.e. the inspector / route panel /
validator numbers). Per move: `startup` (first predicted contact frame), `active` (phase length; max × contacts),
`recovery`, `total`, `hitstopAttacker` / `hitstopVictim` (`resolveHitstop` incl. `hitstopScale`), `hitstopSplit`
(victim − attacker), `hitstun` / `blockstun` (`resolveHitReaction`), `advantageOnHit` (after the earliest cancel;
outright for launcher / finisher), `advantageOnBlock` (end of move), `hitConfirm` (`hitOnlyWindowTicks`; n/a without an
on_hit follow-up), `knockback`, `reactionType`, `realTicks` (`computeRealTime`), `hitShake`, `cueSwing`, `cueImpact`,
`cueShake`, `cueAccent`. Per route: `links` (every attack → attack link a TRUE COMBO), `hitstopRise`, `hitstopPeak`,
`damageRise`, `reactionPeak`, `ticksPerAttack`. Status per metric: `pass`, `fail` (with `delta` = what to add, `fix`,
`fields`), `missing` (the v3 data the metric needs is not authored — advantage is never invented), `n/a`. Verdict:
`fail` if any metric fails, else `incomplete` if any is missing, else `pass`; a move that cannot hit is `n/a`. A route's
`overall` = route metrics AND steps; `verdict` = route metrics only.

**Intensity / tempo** (`adjust.ts`, both 0.5..1.5, 1 = as tabled). Intensity multiplies the hitstop (attacker, victim,
split max), hit shake, knockback and camera-shake ranges; light-string roles (opener, followup, multi) keep hitstop ≤
`LIGHT_STRING_HITSTOP_CAP` (12). Tempo divides startup, recovery, total, hitstun, blockstun; real-time ranges follow
both. Active, advantage and hit confirm do not move. Bounds round outward. Named adjustments (`BASELINE_ADJUSTMENTS`,
English and Korean words): `heavier` (+0.25 / −0.1), `lighter` (−0.25 / +0.1), `snappier` (0 / +0.2), `slower`
(0 / −0.2), `more_impact` (+0.25 / 0), `less_impact` (−0.25 / 0), applied in order and clamped; unknown words are an
error. `findAdjustment` matches an id or a word case-insensitively, and failing that, strips what a person wraps around
the word: leading degree words (더, 좀, 조금, 약간, 훨씬, 많이, 살짝, a bit, a little, a lot, slightly, much, even, way,
somewhat), a request ending (해줘, 해 주세요, 해 주라, 하게 해줘, please, plz) and punctuation. "더 묵직하게" is still one
`heavier` step; "more" is not stripped (`more impact` is a word of its own).

**Plan** (`plan.ts`, `planBaseline`). Roles for n hits: 1 hit → heavy (launch → launcher, flinch → opener); n ≥ 2 →
opener, followup…, then launcher (launch) / followup (flinch) / finisher (otherwise, default knockdown). Suggested
values: frame data mid-range; hit feel from the role's recipe × class recipe intensity × profile intensity, clamped into
range; hitstop made to escalate along the string; hitstun is the recipe's table value.

**Reference import** (`reference.ts`, format `combatforge.baseline.reference.v1`): `{name, game?, unit: frames | seconds,
fps?, inherits?, toleranceFrames? (2), tolerancePct? (15), moves: [{role, startup?, active?, recovery?, total?, hitstop? |
hitstopAttacker? / hitstopVictim?, hitstun?, blockstun?, advantageOnHit?, advantageOnBlock?, realDuration?,
knockbackMeters?, reaction?}]}`. Times → 60 Hz frames (seconds × 60; frames × 60 / fps). Range per role and metric =
[min − tol, max + tol] over that role's moves, tol = max(toleranceFrames, |v| × pct). No game's data ships with the repo.

**Storage.** `project.baseline?: {profiles?, weapons?: Record<weaponId, {profileId?, intensity?, tempo?}>, moveRoles?:
Record<moveId, role>}`, sanitized by `normBaseline` (called from `lib/projectIO`). Edits (`edit.ts`: `setWeaponBaseline`,
`setMoveRole`, `upsertProfile`, `removeProfile`, `pruneBaseline`) prune what they leave empty, so "nothing assigned" is
the absent field. Store actions (undoable): `setBaselineWeapon`, `setBaselineMoveRole`, `upsertBaselineProfile`,
`removeBaselineProfile`, `clearBaseline`. Pinned: `baseline.test.ts` (each recipe at its class intensity lands inside
its role's ranges; the Feel Showcase passes the medium table), `persistence.test.ts`, `reference.test.ts`.

### 12.4 Motion intake (`src/lib/motion`)

- `gltfLoader.ts` configures the one GLTFLoader used by the viewport and by Node. Headless mode never decodes textures
  and gives Draco-compressed primitives an empty geometry (`dracoSkipped`); skeleton and clips do not depend on mesh
  data. EXT_meshopt_compression is decoded in both modes.
- `rig.ts` `buildRig` (shared with `viewport3d/modelLoader`): fit to ~1.8 m, feet on y = 0, bone scan and name
  de-duplication, clip names. Every meter in `motion_*` results is in this fitted space, as in the viewport.
- `inPlace.ts`: the one definition of a bone's horizontal root delta (offset + yaw about +Y) used by extraction, by
  the viewport's in-place playback, by the collision sampler and by the tip-speed probe.
- `rootMotionFit.ts` `fitRootMotion`: greedy piecewise fit of studio `RootMotionSegment[]` to the sampled root path
  within a position / yaw tolerance; every segment lands exactly on its sampled end point; `fitError` is measured on
  the rounded result.
- `motionAsset.ts`: `readMotionAsset(bytes)`, `describeMotionAsset`, `extractClipRootMotion` (root bone, else hips when
  the root is static; `inPlace` with a reason when the clip does not travel), `analyzeClip` (extraction + tip path +
  swing), `fitMoveToClip`.
- `tipPath.ts`: weapon-tip path and speed on the 60 Hz grid; the same function behind the timeline's tip-speed graph
  (`viewport3d/motionProbes`).
- `swing.ts` `analyzeSwing`: per swing a **proposal** with evidence (peak frame / speed, threshold, wind-up end, cutting
  frames ≥ `cutFraction` × peak, startup / recovery windows, arc, reach, direction shares, suggested `motionType`).
- `applyClip.ts` `applyClipToMove` (pure): `totalFrames` = frames that play the clip once from
  `clipBinding.startTimeSec` with the move's anim speed (via `retimeFromSnapshot`); `clipBinding = {clipName,
  startTimeSec?, rootMotionBone?}`; optionally the extracted root motion (replaces `move.rootMotion` and sets
  `rootMotionBone`; an in-place clip keeps authored root motion and clears it) and the swing's startup / active /
  recovery windows (hitboxes mapped linearly from the old active span). Damage, links, cues and other windows are not
  touched beyond clamping.
- **`ClipBinding.rootMotionBone`**: when set, the viewport plays the clip in place along that bone, so the travel is
  shown once (by `move.rootMotion`); in Unreal the montage becomes a root-motion montage that plays in place. Absent =
  the clip plays as authored, bit-identical (`motionIntake.crosscheck.test.ts`, which also pins that the browser loader
  and the headless reader see the same rig and tip speeds).
- Inspector: the Root Motion section's **extract from clip** button (`btn-extract-rootmotion`,
  `extractRootMotionFromLoadedClip`) extracts the root motion of the move's clip of the loaded GLB (the binding's clip,
  else the toolbar clip, which then becomes the binding) without changing the move's length; one undo step; an
  in-place clip writes nothing and toasts. The fit error shows in `rootmotion-extract-fit`.

### 12.5 Compiled UE data (`combatforge.ue.v1`) and `exportId`

`ueData.ts` `compileUEData(project, opts?)` builds ONE JSON document in which every number the plugin needs has already
been resolved by the studio's resolvers (`resolveHitstop`, `resolveHitReaction`, `getLinkWindow`, `resolveInputBuffer`,
`predictContacts`, `getWhiffFrame`, `getCueDelay`, ...). The plugin never re-derives a default: an absent v3 field
reaches Unreal as the legacy value its resolver returns (pinned by `ue5Data.test.ts`, "legacy presets"). Units:
60 Hz integer frames / ticks; UE centimeters in the character's root space (X forward, Y right, Z up; field names end
in `Cm`); FRotator degrees; `...Sec`, `...Deg`, `...Pct`.

Top level: `format`, `exportId`, `generator`, `projectName`, `tickRate` (60), `units`, `feel` (scales + `authored`),
`duelKnockdownGetupFrames` (`DUEL_KNOCKDOWN_GETUP_FRAMES` = 24), `player` (stats, guard, hurtboxes), `weapons` (`moveIds`,
`rootMoveIds`, `routes`), `moves`, `enemies`. Per move (`UEMove`): ids / row / tag / montage path, `totalFrames`,
`windows` (with `condition`), `hitboxes` (UE volume + `damage` / `poise` before the victim's defense, for display: the plugin applies the studio's damage itself, §12.6), `contacts`
(= `predictContacts`, sorted by frame), `whiffFrame`, `hitstop` (base and scaled `attackerTicks` / `victimTicks`, mode,
`slowScale`, shakes in cm), `reaction` (or null), `cues` (in `buildFeelTimeline` order, with `trigger`, `frame`,
`delayFrames`, `hitboxId`, `canFire`, `durationTicks`, `effectiveTimeScale`, `feelScale`), `links` (with `windows` per hit
state = `getLinkWindow` result or `{blocked}`), `inputBufferFrames`, `charge`, `targeting`, `hurtboxWindows` +
`hurtboxScaleByFrame`, `rootMotion` + `rootMotionByFrame`, `animSpeed` + `montageTimeByFrame`, `clipBinding` (with
`rootMotionBone` only when set), `frameData` (`contactFrame`, `onHit`, `onBlock`). Field meanings: the types in
`ueData.ts`.

**`exportId`** = `cf1-` + 16 hex digits: 64-bit FNV-1a (`fnv1a64`) over the canonical JSON of the document without
the `exportId` field. `computeExportId(project, opts?)` equals `compileUEData(...).exportId`; equal projects give equal
ids, any compiled number changes it, a weapon-scoped export (`weaponIds`) has its own id (`ue5Data.test.ts`). The data
file carries it, the plugin copies it into every trace header, the comparator and the gate use it to detect stale data.
`generateUEDataFile` writes the file text (`UE_DATA_FILENAME` = `CombatForgeData.cfue`).

**UE5 export** (`generateExport('ue5', ...)`): the pre-v3 files (`exportUE5`, unchanged, same order), then
`exportUE5Compiled`: `CombatForgeData.cfue`, `Scenarios/<route>.cfscenario.json` (one per combo route the studio can
play: forced contacts, hit dummy, so they check the timing only; a placement run needs a `geometry` scenario from
`trace_scenario_from_route`; unplayable routes left out) and `Plugins/CombatForge/**` (the plugin source from
`uePluginBundle.ts`, generated by `unreal/tools/sync-plugin-bundle.mjs`). The Export tab calls `generateExportWith`
(`exportersCore.ts`) and loads the plugin bundle as a separate chunk only when the UE5 target is shown; `generateExport`
and the MCP tools pass `UE_PLUGIN_FILES` synchronously. The UE5 import guide (`importGuides.ts`) gained the plugin steps.
Unity and Godot exports are unchanged (pre-v3).

### 12.6 The Unreal plugin (`unreal/CombatForge`)

Runtime module `CombatForge` + editor module `CombatForgeEditor`; depends on GameplayAbilities. Static and
project-agnostic (no generated C++). Targets UE 5.3+; built and run only on 5.7 (§12.13). Class table, presentation
switches, build and run commands: `unreal/README.md`.

- **Data.** Project Settings › Plugins › CombatForge (`UCombatForgeSettings`): `DataFilePath` (relative to the
  project; wins when the file exists), else `DataAsset` (a `.cfue` imported as `UCombatForgeDataAsset` by
  `UCombatForgeDataFactory`, with reimport). `bHotReload` (default true, polled every `HotReloadPollSeconds` 0.5) reloads
  a changed file **between moves, never under a running execution**; console `CombatForge.Reload` forces it. A
  `tickRate` other than 60 is refused.
- **Clock.** `FCFCombatSim` (plain C++, deterministic) implements §11.2 and the hand-over rules of §12.7: contact tick,
  freeze / slow hitstop, multi-hit max, victim stop / stun / actionable, conditions and hit state, cue triggers and
  delays, slow-mo, link hand-over with carried stops. `UCombatForgeSubsystem` (world subsystem) steps it at a fixed
  60 Hz from real time (accumulator, at most `MaxStepsPerFrame` = 4 per engine frame; the rest of a long hitch is
  dropped), mirrors slow-mo into global time dilation (`bApplySlowMoToWorld`), hot-reloads, records traces and owns the
  console commands. **The montage follows the clock**: `UCombatForgeComponent` pauses the montage and sets its position
  from the clock every tick (`montageTimeByFrame`).
- **GAS layer.** `UCFGameplayAbility_Move` is activated by the gameplay event `Combat.Event.StartMove` (payload
  `UCFMoveRequest`) or with a `MoveId`, pays stamina through a SetByCaller GE and ends with the chain.
  `UCFAttributeSet`: Health, Poise, Stamina (+ Max), `AttackPower` (percent, default 100) and `Defense`, filled from the
  data (enemy `defense`, `player.attackPower`). `UCFGameplayEffect_Hit` / `UCFGameplayEffect_Stamina` are instant, with
  positive SetByCaller magnitudes `Combat.Data.Damage`, `Combat.Data.Poise`, `Combat.Data.StaminaCost`,
  `Combat.Data.GuardStamina`. The component sets loose tags (`Combat.State.*`, `Combat.HitState.*`, `Combat.Window.*`
  while the window's condition holds), applies the hit GE on contact, executes `GameplayCue.CombatForge.*` for cues,
  takes input through `PressInput` (input buffer) and `SetGuarding` / `SetChargeHeld`. `ACFTrainingFighter` = a
  character with ASC + attributes + component (`FighterId`, `Kind`, `EnemyId`; `TriggerMove(moveId)`).
  `CombatForgeTags` = native tags with the pre-v3 export's names.
- **Damage = the studio's numbers** (`computeHitDamage` / `computeHitPoise` with the Duel's rules). SetByCaller
  `Combat.Data.Damage` = the move's base damage × the hitbox's damage multiplier × charge × weak point (the data's hitbox
  `damage` already includes the player's attack power and is for display); the hit GE's execution `UCFDamageExecution`
  then does Health −= damage × source `AttackPower` / 100 × 100 / (100 + target `Defense`) (SetByCaller
  `Combat.Data.AttackPower` stands in for a source without the attribute set) and Poise −= poise (hitbox poise × charge,
  no attack power / defense). Weak point: with geometry contacts the overlapped hurtbox with the highest
  `damageMultiplier` multiplies the damage, not the poise. Poise 0 = poise break: tag `Combat.State.PoiseBroken`,
  `OnPoiseBroken`, no poise damage for 100 ticks, then a refill and `OnPoiseRecovered` (the stagger itself is left to
  the game: no enemy AI). Regeneration: enemy `poiseRegenPerSec` from 60 ticks after the last poise damage, not while
  broken; player `staminaRegenPerSec` from round(`staminaRegenDelaySec` × 60) ticks after the last spend (move cost,
  guard, charge). A held charge drains `charge.staminaPerSec` and is released on empty stamina. Chip = the studio damage
  × `chipDamagePct`; guard stamina × (1 − stability) through `GuardStaminaEffectClass`. A guarding Enemy / Dummy gets
  the Duel's training guard (no health damage, the hit's poise damage). Switches / replacements on the component:
  `HitEffectClass`, `GuardStaminaEffectClass`, `bApplyWeakPoints`, `bApplyPoiseBreak`, `bApplyRegeneration`,
  `bApplyChargeStamina`; Settings › Duel Guard. Pinned by the commandlet's `-DamageTest` (against
  `unreal/Fixtures/feel_showcase/damage.cfdamage.json`, format `combatforge.damage.v1`, written by `ueDamage.ts` from the
  studio's functions and kept equal to them by `src/test/ue5Data.test.ts`).
- **Presentation defaults** (each switchable on the component — `bApplyKnockback`, `bApplyHitShake`, `bApplyHitFlash`,
  `bApplyLinkBlend`, `bApplyTargeting`, `bApplyChargeScale`, `bApplyRootMotion`, `bApplyHitEffects` — or in the
  settings — `CameraModifierClass`, `bApplyRumble`, `bDuelGuard`): knockback / launch, hit shake, hit flash (material
  parameters `CF_HitFlash` / `CF_HitFlashColor` plus an engine overlay material), reaction tags `Combat.Reaction.*` +
  `Combat.Event.Reaction` + `OnReactionStarted`, camera shake / FOV kick / screen flash (`UCFCameraModifier`), rumble,
  link blend over `blendFrames`, charge scaling, targeting / warp toward the nearest opponent at the move start (a
  linked move starts where the previous one stood on the frame before the link and keeps its facing; `bLockOnAtLink`,
  default off, turns a linked move without targeting to the opponent, as the geometry runner does), Duel-style guard
  (front 100°, `startupFrames`, stability, guard break = 60-tick stagger). The per-tick presentation equals `buildFeelTimeline` (`src/test/ue5Presentation.test.ts` against
  `unreal/Fixtures/feel_showcase/presentation.cfpresent.jsonl`).
- **Montage step** (editor, optional). `Content/Python/combatforge_montages.py`: `combatforge_montages.run(<.cfue>)`
  stamps display-only notifies (`UCFAnimNotifyState_Window`, `UCFAnimNotifyState_Hitbox`, `UCFAnimNotify_Cue`) on
  `CF3_*` tracks at montage time (anim speed included), extra lanes for same-time notifies; only `CF3_*` tracks are
  replaced (pre-v3 `CF_*` and user tracks stay). A move with `clipBinding.rootMotionBone` gets a root-motion montage
  (`UCombatForgeEditorLibrary.set_montage_root_motion`). Gameplay never depends on the notifies.
- **Traces.** `FCFTraceWriter` writes `combatforge.trace.v1`; in game `CombatForge.Trace.Start [name]` /
  `CombatForge.Trace.Stop [path]` (or `bRecordTraceOnBeginPlay`); `CombatForge.Step [n|auto]` steps manually.
- **Geometry contacts** follow G1–G13 (§12.7) in the headless runner (`FCFScenarioRunner`) and the game path alike:
  one shared `FCFTargetedRootMotion` (`CombatForgeTargeting`, a port of `lib/targeting.ts`: 16 substeps per frame,
  tracking, warp, segment easing), `BestHurtbox` (G8; a contact event carries `hurtboxId`, `__default_body` for the
  default capsule), and in the game the contact / facing queries read `GetClockRootTransform(Frame)` /
  `GetClockVictimRootTransform()` for the tick being stepped. The transient world of `-InWorld` turns body collision off
  for geometry runs and turns `bLockOnAtLink` on. A link that needs a hit that did not land ends the run: the trace up
  to there is written and the result is `CF_RESULT {"ok":false,"error":"chain_broken",...}`.
- **Commandlet** `UCombatForgeScenarioCommandlet` (`UnrealEditor-Cmd <uproject> -run=CombatForgeScenario ...`):
  `-Data=<.cfue> -Scenario=<.cfscenario.json> [-Out=<trace>] [-Verbose] [-InWorld]` runs a scenario headless
  (`FCFScenarioRunner`, forced or geometry contacts; `-Verbose` adds `frame` events; `-InWorld` replays it through the
  game path — transient world, `ACFTrainingFighter`, the GAS ability, the subsystem — and reports whether the events
  match); `-Poses=<file>` (with a geometry scenario) writes the runner's attacker / victim roots per tick;
  `-SelfTest` runs the clock's self tests (§11.9 examples, hand-over rules, slow-stop numerics); `-Present=<file>`
  writes the per-tick presentation of every move, hit and guarded; `-DamageTest=<file>` checks damage, poise,
  regeneration and charge stamina against `damage.cfdamage.json`; `-GeometryTest=<file>` checks G1–G13 against
  `geometry.cfgeomtest.json` (every contact, both roots on the listed ticks within 0.01 cm / 0.01°, the unattached list,
  then the same cases in a transient world); `-MontageTest` checks the montage path on engine content without saving.
  The three tests write nothing. Run with `-unattended -nullrhi -nosplash -nopause -nosound -stdout`. The last line is
  `CF_RESULT {json}` (`ok`, `trace`, `exportId`, `ticks`, `executions`, `contacts`, `cues`, `events`, `inWorld`; for a
  geometry scenario also `contactMode`, `hurtboxes` (`default` or the enemy id) and `unattached` [{moveId, hitboxId,
  bone}]; `error` when `ok` is false, e.g. `chain_broken`); the default trace path is
  `<Project>/Saved/CombatForge/Traces/<scenario>_<time>.cftrace.jsonl`.
- **MCP side** (`tools/unreal.ts`): `ue_install_plugin` copies only differing files, deletes plugin source files that
  no longer exist (Binaries / Intermediate untouched), adds `CombatForge` + `GameplayAbilities` to the `.uproject`,
  writes `<project>/CombatForge/CombatForgeData.cfue` and sets `DataFilePath` in `Config/DefaultGame.ini`; the project
  must then be rebuilt (C++ toolchain; a data change needs no rebuild). `ue_run_scenario` compiles the session data
  now into a temp `.cfue` (unless `dataPath`), builds the scenario from `scenarioPath` / `scenario` / `routeId`
  (`routeId` = forced contacts, hit dummy: timing only), refuses a scenario that does not validate against the session,
  runs the commandlet with `timeoutSec` (default 300), and returns `{ok: true, trace, dataPath, exportId, seconds,
  result (the CF_RESULT), comparison: {ok, rulesOk, contactsOk, checks, failedChecks, exportId, worst, text}, revision}`
  (the comparison expects `computeExportId` of the session project) or `{ok: false, error, exitCode, timedOut, seconds,
  command, logTail}`, plus `chainBroken: true` and `trace` (the events up to the break) for a chain-broken geometry run.
  Engine folder: `engineRoot`, else env `CF_UE_ROOT`, else `DEFAULT_UE_ROOT` (`C:/Program Files/Epic Games/UE_5.7`).

### 12.7 Trace and scenario formats; the hand-over rules and geometry conventions (the definition)

Types: `src/lib/engineTrace/schema.ts` (additive optional fields only; readers ignore unknown fields). Expected tick of
every event, with worked numbers: `src/lib/engineTrace/README.md`.

**Trace** `combatforge.trace.v1`, JSON Lines, extension `.cftrace.jsonl`. Line 1 = header `{type: 'header', format,
engine, tickRate: 60, exportId?, scenario?, startedAt?}`; every other line one event in tick order, each with `tick`
(integer, 60 Hz combat-clock steps from the trace start, not render frames), `t` (seconds, diagnostics only), `actor`,
`exec` (per-actor execution counter). Events: `move_start {moveId, from?: {exec, moveId, linkId, frame}}`, `contact
{moveId, frame, hitboxId, victim, blocked, hurtboxId?}` (`hurtboxId`: geometry runs only, the hurtbox hit, G8),
`hitstop_end {side: attacker | victim, subject, contactTick, startTick?,
heldTicks, mode}`, `victim_actionable {victim, contactTick, reaction}` (`none | flinch | stagger | launch | knockdown |
blockstun`), `cue {moveId, cueId, cueType, trigger}`, `move_end {moveId, frame, reason: finished | cancelled |
interrupted}`, optional `frame {frame, timeScale?}`. The studio's predicted trace has header `engine` =
`'CombatForge studio prediction'` (that is how the gate recognises a stand-in).

**Scenario** `combatforge.scenario.v1`, extension `.cfscenario.json`: `{format, name, exportId?, victim: {mode: hit |
block | absent, distanceMeters? (1.6), lateralMeters? (0), enemyId?}, contacts: forced | geometry, steps: [{moveId,
linkId?}]}`. `enemyId` (geometry only) tests against that enemy's authored hurtboxes instead of the default body (G2);
an id the project does not have is a scenario error (`unknown_enemy`).
Actors are `player` (`SCENARIO_ACTOR`) and `dummy` (`SCENARIO_VICTIM`). `steps[0]` starts on tick 0; each later step is
entered from the previous one through `linkId` at the earliest tick the link can be taken; `exec` = step index.
`forced` injects contacts at `predictContacts` frames (isolates the timing rules); `geometry` lets overlap tests decide,
under the conventions G1–G13 below, on both sides. The run ends when every pending cue fired and the victim is
actionable again.

Every event's tick follows §11.2. On top of it, these fourteen rules define what happens around a link and at the end
of a run; the plugin's clock (`FCFCombatSim`) and the studio's predicted trace (`predict.ts`) both implement exactly
these (pinned by `engineTrace/predict.test.ts`, the plugin's `-SelfTest`, and `src/test/ue5Golden.test.ts`, which
compares real UE recordings event for event). T = contact tick, F = contact frame, c = transition frame, N_a / N_v =
attacker / victim hitstop after `hitstopScale`, S = hitstun or blockstun.

1. **Transition tick.** The link is taken on the first tick whose source move clock reaches a new integer frame c for
   which `canTakeLinkAt(source, link, c, hitState)` holds; on that tick the target's frame 0 is shown instead of source
   frame c (source frames 0..c−1 were shown). An always-link whose window opens before the first contact transitions
   at the window start (the source never hits); an on_hit link transitions at max(link start, F + 1), on tick
   T + `attackerTickAt(c − F)`. A link whose condition can never hold in the scenario is a scenario error, not a skip.
2. **Events at the hand-over**, all on that tick, in this order: `move_end` of the source (reason `cancelled`, frame
   c − 1), then `move_start` of the target with `from = {exec, moveId, linkId, frame: c}`.
3. **Pending source cues are dropped** at the hand-over: frame cues at frames ≥ c, queued on_hit / on_block cues with
   contact frame + delay ≥ c, on_whiff cues with whiff frame + delay ≥ c (the Duel engine's behaviour). §11.2's "the
   clock runs on virtually until every pending cue fired" applies only to an execution that ends `finished`.
4. **Slow-mo ends at the hand-over**: the target starts at time scale 1. Flash / fov / rumble / shake lengths are
   presentation only and not traced.
5. A **freeze** attacker hitstop cannot coincide with a hand-over (the clock does not reach a new integer frame while
   frozen); under a slow stop the clock keeps advancing and rule 1 applies as written.
6. **The victim's stop and stun from source contacts run on** across the hand-over; their `hitstop_end` (victim) and
   `victim_actionable` are still written with the source's actor / exec. A contact of the target execution restarts
   the reaction (§11.2 `interruptedReaction`): the earlier contact's `victim_actionable` is then never written, and its
   victim `hitstop_end` only if that stop had already finished.
7. **Hit state is per execution**: the target's conditions start from `none`.
8. **Extended stop.** When a later contact of the same execution extends a running stop (slow-mode multi-hit, or
   several contacts on one tick), one `hitstop_end` is written for the whole stop: `heldTicks = tick − startTick − 1`,
   `startTick` = tick of the contact that started it, `contactTick` = the last contact that extended it. A reader
   treats a missing `startTick` as `contactTick`.
9. **Slow attacker stop running at a hand-over is carried**, not cut: the target's move clock advances `slowScale` per
   tick for the remaining ticks, then 1 — exactly what `classifyLink` / `attackerTickAt` compute (target frame 0 on
   T + `attackerTickAt(c − F)`, target contact G on T + `attackerTickAt(c − F + G)`). The attacker `hitstop_end` is
   written on the first tick no longer stopped with the SOURCE execution's actor / exec and contact tick, `heldTicks` =
   the whole stop. Slow-stop ticks are computed to equal `attackerTickAt` exactly (tested with slowScale 0.1 and 0.3).
   Rule 4 still holds for a source slow_mo cue.
10. **Contact on the victim's first actionable tick A.** `victim_actionable` IS written on A, before that tick's
    contact; it is omitted only when the next contact lands before A. (gap = contactTick − A + 1, so a contact on A is
    gap 1.) Invariant: a follow-up is a true combo iff no `victim_actionable` lies between the two contacts. **Order of
    events within one tick:** `hitstop_end`, `victim_actionable`, `move_end`, `move_start`, `frame`, `contact`, `cue`.
11. **No get-up for the scenario dummy**: actionable = T + N_v + S + 1 for every reaction type. (The Duel and the
    plugin's game path add `duelKnockdownGetupFrames` for real fighters; the scenario victim uses 0.)
12. **No authored hit reaction**: S = 0; reaction `none` on hit, `blockstun` on block; actionable = T + N_v + 1. An
    authored reaction of type `none` keeps its stun numbers. No `hitstop_end` is written for a side whose N is 0.
13. **End of the last step**: `move_end` reason `finished`, frame = total − 1, tick = `FeelTimeline.moveEndTick`;
    pending cues then fire on the virtual clock and are written after `move_end`. Worked number: a 30-frame move with a
    hitbox on frame 29 only, freeze N_a = 6 → contact on tick 29, attacker held 30..35, `move_end` on 35 (frame 29), the
    attacker `hitstop_end` on 36 — one tick after `move_end`.
14. **End-of-move link** (link start = `totalFrames`) is a hand-over like any other: c = total, target frame 0 on
    `moveEndTick + 1`, source `move_end` reason `cancelled` with frame = total − 1 on that tick, pending source cues
    dropped (rule 3).

**Geometry conventions G1–G13 (the definition).** A `geometry` scenario decides each contact by overlap. The studio's
prediction (`predictScenarioGeometry`, `src/lib/engineTrace/geometry.ts`, using the Studio viewport's / Duel's hit test
`createStudioHitTest` and `testHitboxAgainstHurtboxes`) and the plugin's runner (`FCFScenarioRunner` with
`FCFTargetedRootMotion`, and the game path, §12.6) both implement exactly these. Studio space: meters, origin = the
attacker's root at tick 0, +Z its facing, +Y up, its right = −X (UE: centimeters, X = studio z, Y = −studio x). The
rules 1–14 above still decide every tick; G1–G13 decide only where things are and which frames overlap.

- **G1 Placement at tick 0.** The attacker's root at the origin, facing forward. The victim's root on the ground
  `distanceMeters` ahead and `lateralMeters` to the attacker's right (default 1.6 / 0), facing the attacker's tick-0
  root (yaw = the bearing to it; 180° straight ahead).
- **G2 Victim hurtboxes.** The default body capsule (radius 0.35 m, height 1.8 m, feet on the ground; the plugin names
  it `__default_body`), or the authored hurtboxes of `victim.enemyId`. Hurtbox windows do not apply (the dummy performs
  no move).
- **G3 Attacker within a step.** Hitboxes follow the step's root transform: the authored root motion plus targeting
  (tracking turn up to `trackUntilFrame` at `turnRateDegPerSec`, warp along the current heading) exactly as
  `lib/targeting.ts` computes it (`getRootSampler`; the same substeps). One implementation per side.
- **G4 The victim moves.** On every tick the victim's root is its tick-0 placement plus the hit-reaction displacement
  the feel timeline defines for that tick: knockback along the attacker's facing at the contact, starting when the
  victim hitstop ends, eased over `knockbackFrames`; the launch height. It is one victim state for the whole scenario:
  it keeps moving through hand-overs (advancing by the time scale of the execution running on the tick), and a new
  contact restarts the displacement from the victim's current position and height.
- **G5 When a hitbox is tested.** Move frame f of a hitbox window is tested on the tick that first shows f (the move
  clock of §11.2: frozen frames are not tested again, a slow stop shows each integer frame once), against the victim
  on that tick (G4, G13). Discrete per shown frame, no sweep. A hitbox lands at most once per execution, on its first
  overlapping frame. So the prediction is a forward simulation: a contact changes the hitstop, which changes which tick
  shows the later frames and where the victim is when they are tested.
- **G6 Chain carry.** Step n+1 starts where step n's root stood on its last shown frame (c − 1, the `move_end`
  frame). Facing at its start: G11.
- **G7 Bone / socket hitboxes.** No skeleton headless: a hitbox with an `attachBone` / socket other than root is tested
  in root space on both sides and flagged — the studio marks it `predictable: false`, the runner lists it in
  `CF_RESULT.unattached` — so its placement is never reported as checked.
- **G8 Weak point.** When several hurtboxes overlap on the contact frame, the one with the highest `damageMultiplier`
  wins (then, in the plugin, the smaller separation, then the earlier one). The contact event may carry it as
  `hurtboxId`; the comparator checks it when present.
- **G9 Tolerance.** Contact frames must be equal. A hitbox within 1 mm (`MARGINAL_METERS` = 0.001) of touching or
  missing on its deciding frame is `marginal` (warning `marginal_contact`), and a one-frame difference on it is
  `marginal_placement` (a warning). Any other difference is a placement mismatch: the two implementations disagree, a
  bug to report, never a data fix.
- **G10 Targeting point.** The victim's root on the tick that shows the step's frame 0 (its `move_start` tick), fixed
  for the whole step; tracking and warp are computed against it as `lib/targeting.ts` does. It is not re-read per tick.
- **G11 Facing at a step's start.** Step 0 never turns at tick 0: it faces forward as placed (G1), lateral offset or
  not, then tracks by its turn rate if it has targeting. A later step without targeting turns to face the G10 point at
  its `move_start` tick (the Duel's auto lock-on); a later step with targeting keeps the carried facing and tracks.
- **G12 Victim facing.** The victim's yaw keeps its G1 value for the whole scenario; G4 moves only its position.
- **G13 Which victim position a tick uses.** A hitbox frame shown on tick t is tested against the victim's
  displacement for tick t as the feel timeline reports it (`FeelTick.victim.offset` at t, after that tick's victim
  state has advanced): what the per-tick presentation shows on the same tick.

A link whose condition needs a hit that does not land under these contacts is never taken: the studio reports
`geometry_link_not_taken`, the runner stops there (`chain_broken`, the trace up to that step). `GEOMETRY_CONVENTIONS`
lists G1–G13 one line each (returned in the `geometry` field of the `trace_*` tools). Pinned by `src/lib/engineTrace/geometry.test.ts`, by the five
UE 5.7 geometry goldens in `src/test/ue5Golden.test.ts` (`light12_geometry`, `chain_geometry`, `whirl_geometry`,
`launch_geometry`, `step_geometry`, compared event for event with the same hurtbox on every contact), and by the
plugin's `-GeometryTest` against `unreal/Fixtures/feel_showcase/geometry.cfgeomtest.json` (format
`combatforge.geometrytest.v1`, written by `src/features/exporters/ueGeometry.ts` from `lib/targeting`,
`lib/feelTimeline` and `lib/hurtbox`, pinned by `src/test/ue5Geometry.test.ts`): chain carry with lock-on onto a
sliding victim, carry with tracking, tracking + warp with a lateral victim, an enemy's weak point and a bone hitbox.

### 12.8 The comparator (`compareEngineTrace`, `src/lib/engineTrace/compare.ts`)

`compareEngineTrace(project, trace, {expectedExportId?, toleranceTicks? (0), scenario?, expectedContacts?, lines?,
parseProblems?})` → `TraceReport {ok, summary, executions, contactPrediction, findings, text}`. Two separate questions:

- **Rule conformance** (`summary.rulesOk`): the ENGINE's contacts are the input of the studio's rules
  (`buildFeelTimeline`, `canTakeLinkAt`, `attackerTickAt`), each execution anchored at its own `move_start`. Checks per
  execution: `contact_tick`; `attacker_hitstop_end_tick`, `attacker_held_ticks`, `attacker_hitstop_contact_tick`,
  `attacker_hitstop_start_tick`, `attacker_hitstop_mode` and the same five for `victim_`; `victim_actionable_tick`,
  `victim_actionable_contact_tick`, `victim_reaction`; `cue_tick`, `cue_trigger`, `cue_type`; `move_end_tick`,
  `move_end_frame`, `move_end_reason`; `transition_frame`, `target_start_tick` (links); `move_clock` (only with `frame`
  samples, 1e-3). A missing or unpredicted event is a failed check. Tolerance applies to tick metrics only.
- **Contact prediction** (`summary.contactsOk`; `contactPrediction.source` = `scenario_forced`, `scenario_geometry`,
  `caller` or `predict_contacts`): differences `missing` / `extra` / `frame` / `blocked` / `hurtbox`. Against a forced
  scenario: its injected contacts (errors). Against a geometry scenario: the geometric prediction (`scenarioGeometry`,
  G1–G13), errors, each `missing` / `frame` / `extra` with `geometry` = `{studioFrame, engineFrame, framesLate,
  distanceAtStudioFrame, distanceAtEngineFrame, closest, predictable, dummyAt, marginal?}` (separations in m, the dummy
  where it stood in the step's space); a bone-attached hitbox (`predictable: false`) and a G9 `marginal_placement`
  (`marginal: true`) are warnings; `hurtbox` = the engine names another `hurtboxId` than the studio's weak point on the
  same frame (an error; a warning on a box vs box tie of equal multipliers). `contactPrediction` then also carries
  `geometry` (the whole prediction) and `conventions`. Against the caller's `expectedContacts`: errors. Without any of
  these: `predictContacts` (warnings, `blocked` not compared). A contact difference is a placement finding, never a
  timing failure (`rulesOk` can hold while `contactsOk` does not).
- **Findings**: `stale_export` (header `exportId` ≠ expected), `export_id_missing`, `unknown_move`, `unknown_link`,
  `link_target_mismatch`, `unknown_hitbox`, `no_move_end`, `trace_ends_early`, `contact_not_allowed`,
  `cancel_without_link`, `interrupted` (info), `multiple_victims`, `scenario_mismatch`, `scenario_name`, `not_modelled`,
  `parse_*`; geometry scenarios add `geometry_unpredicted` (error: the scenario does not resolve against the project),
  `unknown_enemy` (error), `geometry_link_not_taken` (error; info when the engine broke at the same step),
  `chain_broken` (info: the engine stopped after the step whose link the studio says is never taken — an agreement,
  not a `scenario_mismatch`), `marginal_contact` and `hurtbox_tie_not_judged` (warnings).
- **`ok`** = no failed rule check, no error finding, no error contact difference.

`parseEngineTrace(text)` → `{ok, trace, problems [{line, severity, code, message}], lines}`; `serializeEngineTrace` is
the stable writer used for golden files. `predictScenarioTrace(project, scenario, {frames, exportId})` builds the
complete predicted trace (geometry scenarios: under the geometric contacts, with `geometry`; a chain the studio says
breaks returns `ok: false`); `scenarioFromRoute(project, {routeId | moveIds, victim, contacts, distanceMeters,
lateralMeters, enemyId, ...})` builds a scenario; `validateScenario` / `parseScenarioText` check one;
`scenarioGeometry(project, scenario)` is the geometric prediction alone; `scenarioReachFix(project, scenario, step,
moveId, hitboxId)` is the smallest forward shift of a hitbox (0.01 m steps up to 2 m, the whole chain replayed) that
lands it in that step (`forwardReachFix` is the still-dummy version of one move). Hand-written fixtures of §11.9
examples 1 and 2: `src/lib/engineTrace/fixtures/example{1,2}.cftrace.jsonl`. The person's view is the Export tab's
**Engine check** panel (`EngineCheckPanel`): load a trace; the expected exportId is pre-filled with the current
project's `computeExportId` and follows the project until the person types another one (empty = not checked);
tolerance; PASS / FAIL headline, findings, contact differences and the check table — the `trace_compare` report. It
takes no scenario.

### 12.9 The gate (`runGate`, `src/lib/pipeline/gate.ts`)

`runGate(project, {weaponId, routeIds?, threshold? ('info'), humanReactionFrames? (13), brief?: {hits?, ending?},
engine?: {expectedExportId?, traces?, allowStandIn?, toleranceTicks?, requirePlacement? (true)}})` → `GateResult`. Pure and deterministic.
**Scope**: the given routes (default every route of the weapon); the scope's moves are those routes' moves when
`routeIds` is given, else every move of the weapon; attack moves = moves that can hit.

**Criterion 1 — baseline** (`criteria.baseline.pass`) holds when all of:
- no blocker: the scope has an attack move; every route of the scope has an attack; a brief with `hits` > 1 on a scope
  with more than one attack has a route;
- the brief, when given, matches every route of the scope: exactly `hits` attacks, and the last attack's
  `hitReaction.type` = `ending`; a brief with no route in scope is a problem;
- every attack move evaluates `pass` in its inferred role against the weapon's resolved profile (`incomplete` is not
  a pass);
- every route evaluates `pass` or `n/a` (`overall` = route metrics AND steps).

**Criterion 2 — rules** (`criteria.rules.pass`) holds when there is no violation. A violation is a `validateProject`
issue in scope (on a scope move, on the weapon, or project-level; enemy issues are counted as `outOfScope` and never
fail) or a Lab checklist finding of a scope move, at or above `threshold` (default `info` = everything either tool
says; deliberately stricter than the Export tab, which blocks only on errors). `slow_response` needs the viewport's rig
and is reported in `rulesNotRun` (`HEADLESS_SKIPPED_RULES`), never run.

**Criterion 3 — engine** (`criteria.engine.pass`, `evaluateEngine` in `engine.ts`). Units = every route of the scope
plus every attack move no route of the scope contains. Each trace given is compared (`compareEngineTrace` with the
expected exportId and its scenario). A trace **covers** a unit when its main actor (`player`, else the first actor)
plays exactly the unit's moves in order and its victim takes the hits (scenario mode `hit`, or without a scenario all
contacts unblocked); a chain-broken geometry run (finding `chain_broken`) covers the moves of its scenario. Each unit
gets two statuses, each the best over its covering traces:

- **Timing** (`unit.timing`, any covering run except a chain-broken one): `not_verified` (no expected exportId, or a
  header without one), `stale` (another exportId), `mismatch` (a failed rule check, an error finding other than the
  `geometry_*` findings of a geometry run, or — in a non-geometry run — an error contact difference, i.e. a forced run
  that did not show exactly the injected contacts), `stand_in` (the studio's predicted trace without `allowStandIn`),
  else `verified`; `not_run` when nothing covers the unit. Rank: verified > stand_in > mismatch > stale > not_verified >
  not_run.
- **Placement** (`unit.placement`, covering `geometry` runs given with their scenario): `not_verified` / `stale` as
  above; `differs` (no geometric prediction for the run, an error contact difference against it, or a chain the studio
  says breaks while the engine did not stop there); `not_predictable` (a bone / socket hitbox, G7); `misses` (the two
  agree, but a hit the forced prediction of the same scenario schedules does not land: `misses[]` with `closest` and
  `forwardFixMeters` from `scenarioReachFix`); `stand_in`; else `verified` (marginal notes, G9, kept in
  `placementDetail`); `not_run` when no geometry run covers the unit. Rank: verified > stand_in > misses >
  not_predictable > differs > stale > not_verified > not_run.
- **Status** (`unit.status`): the timing status while timing is not `verified`, or when `requirePlacement` is false;
  otherwise from the placement: `verified` → `verified`, `not_run` → `timing_only`, `differs` → `placement_mismatch`,
  `misses` → `misses`, `not_predictable` → `not_predictable`, and `stale` / `stand_in` / `not_verified` as they are.
- **The studio's own placement** (no engine needed): while a unit's placement is not `verified`, the gate also builds a
  geometry scenario of its moves (hit dummy, 1.6 m, default body) and sets `studioPlacement` = `lands` / `misses` /
  `not_predictable`, with `studioMisses[]` (same shape as `misses`).

`pass` = at least one unit and every unit `verified`. Without an expected exportId nothing verifies. `requirePlacement`
(default true) = a unit needs both checks; `false` restores the timing-only verdict (a forced run verifies; placement
is still reported). `standIn` = a verified unit relied on a stand-in trace (for timing, or for placement when it is
required). The criterion also returns `requirePlacement`, `notJudged` (below), per unit `trace` / `placementTrace` (the
deciding trace labels), `failedChecks` and `worst` (mismatch), `placementDetail`, `misses`, `studioPlacement`,
`studioMisses`, `note`, and per trace `{label, moveIds, victim, contacts, ok, rulesOk, contactsOk, stale, standIn,
exportId, failedChecks, distanceMeters?, lateralMeters?}`.

**What a verified placement does not cover** (`criteria.engine.notJudged`, `PLACEMENT_NOT_JUDGED`): (1) other spacings
and victims than the scenario's (`distanceMeters` / `lateralMeters`, default 1.6 m ahead; the default body or
`victim.enemyId`); (2) body-to-body blocking (geometry runs disable actor collision on both sides; capsules that block
in a game can place fighters differently); (3) lock-on at links in a game (G6 / G11: only with the component's
`bLockOnAtLink`, default off); (4) bone / socket hitboxes (root space on both sides; the unit says `not_predictable`);
(5) which hurtbox is hit when equal `damageMultiplier`s tie on a box vs box pair (warning `hurtbox_tie_not_judged`);
(6) a hitbox within 1 mm of the other outcome (G9 marginal: a one-frame engine difference there is accepted).

**`done`** = criteria 1, 2 and 3 pass. **`readyForPerson`** = `done` and `!criteria.engine.standIn`. `basis`
(`GATE_BASIS`) states that criteria 1 and 2 use predicted contacts, and that criterion 3 has two parts: timing (the
engine's own contacts fed into the studio's rules) and placement (a geometry run against the geometric prediction),
both required by default.

**Next actions** (`actions.ts` `planActions`). Stages, applied in this order (`STAGES`): `structure`, `frames`,
`hitstop`, `windows`, `reaction`, `route`, `cues`, `engine`. `nextStage` = the first stage with an action; apply every
action of it, then run the gate again (later stages are recomputed). Each `NextAction` = `{step, stage, key, moveId?,
routeId?, field, current, target, change, because[], hint, unmet?, apply}`, one per field (`key` = `<moveId>:<field>`);
`apply` is a ready `{tool, args}` call of `move_update`, `move_retime`, `move_link` or `move_recipe`, or `null` when it
needs judgement. **Engine actions** (`gate.ts`) come after every other stage's, one per unit that is not verified,
`apply: null` with a hint (run the forced / geometry scenario, re-run on the current data, or — for `mismatch` /
`placement_mismatch` — investigate, never tune), **except reach fixes**: when a unit's status is `misses`, or its
`studioMisses` is non-empty while it is `timing_only` / `not_run` / `not_verified` / `stand_in`, there is one action per
hit that does not land, `key` = `engine:<unitId>:<moveId>:<hitboxId>`, `field` = `hitboxes[<id>].position[2]`,
`target` = z + `forwardFixMeters`, and `apply` = a `move_update` of that hitbox's position (`null` when no forward
shift up to 2 m lands it). The value chosen honours every constraint on the field (its range,
derived advantage / TRUE COMBO / hit-confirm limits, checklist limits, route escalation); constraints that cannot hold
together go to `unmet`; things with no lever go to `stuck`. `remaining` = `{baseline, rules, engineUnits}`.

`pipeline_gate` adds: the default expected exportId = `computeExportId` of the session project (loaded lazily from
`ueData.ts`), trace files read from `traces[{tracePath, scenarioPath? | routeId?}]` (`scenarioPath` is read and
validated; `routeId` rebuilds the forced / hit scenario that `ue_run_scenario {routeId}` ran; a geometry run counts for
placement only with its `scenarioPath`), `requirePlacement`, `allowStandIn`, `allStages`, `maxActions` (30), `stages`
(`STAGE_DOC`) and `traceErrors` (traces that did not parse). The Lab **Baseline** tab's Gate part (`GateSection`) calls
`runGate` for the active weapon with every route, threshold `info`, the Lab's human reaction frames and the current
exportId, and no traces — so its engine units are never verified there (they show timing, placement and the studio's
reach fixes; a "Not judged" line lists `notJudged`). Pinned by `lib/pipeline/gate.test.ts` (a forced run is
`timing_only` and the next action names the geometry run; a hit that misses on both sides gives `misses` with the fix,
contacts that differ give `placement_mismatch`; the forced UE 5.7 recordings of the four Feel Showcase routes verify
the timing — `timing_only`, `verified` with `requirePlacement: false`; one changed number makes them `stale`),
`src/test/pipeline.tools.test.ts` (the UE 5.7 geometry goldens of the same four routes verify timing and placement),
`src/lib/engineTrace/geometry.test.ts` (chain_broken gives `misses`), `src/test/pipeline.acceptance.test.ts` (a
scripted agent reaches criteria 1 and 2 on several briefs and on random perturbations; `PIPELINE_SEEDS`, default 25)
and `lab/GateSection.test.tsx`. `scripts/pipeline-e2e.mjs` runs the whole loop live (§12.12).

### 12.10 Project data, store and Lab additions

| Field (optional) | Absent = | Read by |
|---|---|---|
| `CombatProject.baseline: {profiles?, weapons?, moveRoles?}` | the default table, inferred roles, nothing else changes (no key is written) | `lib/baseline`, gate, Lab Baseline tab; sanitized by `normBaseline` |
| `ClipBinding.rootMotionBone: string` (trimmed, ≤ 128 chars) | the clip plays as authored | viewport clip player, tip-speed / collision sampling, `ueData` (`clipBinding.rootMotionBone`), the montage step |

`useCombatStore` gained `setBaselineWeapon`, `setBaselineMoveRole`, `upsertBaselineProfile`, `removeBaselineProfile`,
`clearBaseline` (all undoable). `useLabStore` `LAB_SECTIONS` gained `baseline` (drawer tab "Baseline":
`BaselineSection` — active move and selected route against the weapon's profile, with profile / intensity / tempo / role
pickers, each change one undo step — then `GateSection`). The Export tab mounts `EngineCheckPanel` under the exporter.
The UE5 import guide lists the plugin steps.

### 12.11 Phase 5 `data-testid`s (from the code)

- **Inspector**: `btn-extract-rootmotion`, `rootmotion-extract-fit`.
- **Lab Baseline**: `lab-tab-baseline`, `lab-section-baseline`, `lab-baseline-profile`, `lab-baseline-intensity`,
  `lab-baseline-tempo`, `lab-baseline-move`, `lab-baseline-verdict` (`data-verdict`), `lab-baseline-role`,
  `lab-baseline-counts`, `lab-baseline-table`, `lab-baseline-row` (`data-status`), `lab-baseline-route`,
  `lab-baseline-route-verdict` (`data-verdict`), `lab-baseline-route-table`.
- **Lab Gate**: `lab-gate` (`data-done`, `data-ready`), `lab-gate-done`, `lab-gate-criteria`, `lab-gate-criterion`
  (`data-criterion` `baseline|rules|engine`, `data-pass`), `lab-gate-baseline` / `lab-gate-rules` / `lab-gate-engine`
  (pass chips, `data-pass`), `lab-gate-baseline-counts`, `lab-gate-rules-counts`, `lab-gate-unit` (`data-unit`,
  `data-status`, `data-timing`, `data-placement`), `lab-gate-not-judged`, `lab-gate-export-id`, `lab-gate-next`
  (`data-stage`, `data-total`), `lab-gate-actions`, `lab-gate-action` (`data-key`, `data-tool`), `lab-gate-stuck`.
- **Engine check** (Export tab): `enginecheck-panel`, `enginecheck-file`, `enginecheck-export-id`,
  `enginecheck-tolerance`, `enginecheck-empty`, `enginecheck-headline` (`data-ok`), `enginecheck-summary`,
  `enginecheck-parse-errors`, `enginecheck-parse-error` (`data-line`), `enginecheck-finding` (`data-code`,
  `data-severity`), `enginecheck-contact-diff` (`data-kind`, `data-severity`), `enginecheck-table`, `enginecheck-row`
  (`data-ok`, `data-metric`, `data-exec`), `enginecheck-no-failures`, `enginecheck-show-all`.

### 12.12 Commands

```
npm run mcp:build                      # bundle src/mcp/server.ts → dist-mcp/server.mjs (self-contained, Node 20+)
npm run mcp                            # node dist-mcp/server.mjs (stdio); .mcp.json registers it as "combatforge"
node scripts/mcp-smoke.mjs             # after mcp:build: asserts the tool count (46), drives one session (edit, analyze, validate, duel, save, reopen)
node scripts/pipeline-e2e.mjs [--project <.uproject or folder>] [--out <dir>] [--engine <UE folder>]
                                       # after mcp:build: the whole pipeline over MCP (brief, GLB motion, gate loop, reach fixes, forced run =
                                       # timing_only, geometry run = done, a deliberate miss, "더 묵직하게", re-export, stale old trace, save);
                                       # env CF_UE_PROJECT / CF_PIPELINE_OUT / CF_UE_ROOT; without a project: a stand-in dry run of criterion 3
npx vitest run src/mcp src/lib/baseline src/lib/motion src/lib/engineTrace src/lib/pipeline   # Phase 5 libs + tools (all part of npm test)
npx vitest run src/test/ue5 src/test/pipeline                                             # compiled data, goldens, plugin bundle, gate acceptance

node unreal/tools/sync-plugin-bundle.mjs           # after a plugin change: rewrite src/features/exporters/uePluginBundle.ts
node unreal/tools/sync-plugin-bundle.mjs --check   # exit 1 when the bundle is out of date

# build the plugin (copy outside the repo so build products stay out of it)
mkdir -p "$WORK/HostProject/Plugins"; cp -r unreal/HostProject/* "$WORK/HostProject/"; cp -r unreal/CombatForge "$WORK/HostProject/Plugins/CombatForge"
"C:/Program Files/Epic Games/UE_5.7/Engine/Build/BatchFiles/Build.bat" HostProjectEditor Win64 Development \
  "-Project=$WORK/HostProject/HostProject.uproject" -WaitMutex -NoHotReload

# run one scenario headless (MCP: ue_run_scenario does this and compares); -Poses=<file> with a geometry scenario
UnrealEditor-Cmd.exe <uproject> -run=CombatForgeScenario -Data=<.cfue> -Scenario=<.cfscenario.json> [-Out=<trace>] [-InWorld] [-Verbose] \
  -unattended -nullrhi -nosplash -nopause -nosound -stdout
# engine self checks (write nothing): -SelfTest | -Data=<.cfue> -DamageTest=<damage.cfdamage.json> |
#   -GeometryTest=<geometry.cfgeomtest.json> | -Data=<.cfue> -MontageTest   (unreal/README.md, "Run headless")

# regenerate the golden traces (unreal/Fixtures/README.md)
CF_UE_FIXTURE_DIR=unreal/Fixtures/feel_showcase npx vitest run src/test/ue5Golden.test.ts   # 1. data + scenarios
bash unreal/Fixtures/run-golden.sh "C:/Program Files/Epic Games/UE_5.7" "<copy>/HostProject/HostProject.uproject"   # 2. record 13 scenarios (8 forced, 5 geometry; + -InWorld), presentation, damage / geometry / montage tests
npx vitest run src/test/ue5Golden.test.ts src/test/ue5Presentation.test.ts src/test/ue5Geometry.test.ts src/test/ue5Data.test.ts   # 3. check

CF_UE_PROJECT=<built .uproject> [CF_UE_ROOT=<UE folder>] npx vitest run src/test/ue5Mcp.test.ts   # opt-in real Unreal run of ue_run_scenario
```

### 12.13 Known limits

- **Headless analysis predicts contacts without geometry.** Every MCP analysis tool, the baseline, the validator,
  the checklist and gate criteria 1 and 2 assume each hitbox connects on its first frame. Whether the blade reaches is
  judged by criterion 3's placement check (an engine geometry run against the studio's geometric prediction, G1–G13),
  by the gate's `studioPlacement`, by `duel_run` and by the Studio viewport.
- **A verified placement holds for the scenario model only** (`criteria.engine.notJudged`, §12.9): other spacings and
  victims than the scenario's; body-to-body blocking; lock-on at links in a game (`bLockOnAtLink` off by default); bone /
  socket hitboxes; the hurtbox chosen on a box vs box tie of equal multipliers; a hitbox within 1 mm of the other
  outcome. A chain-broken geometry run gives the placement (`misses`) only, never the timing.
- **`slow_response` never runs headless** (needs the viewport's rig); the gate lists it in `rulesNotRun`.
- **Advantage and TRUE COMBO numbers are unknown for a move without an authored hit reaction** (never guessed); the
  baseline reports them `missing` and the gate cannot pass such a move.
- **Exported to Unreal but not acted on by the plugin**: enemy attack patterns (`patterns`), `attackCadenceSec`,
  `attackDamage`, `tier` (no enemy AI in the plugin); `legacyKnockbackCmPerSec`, `frameData`, `motionType`;
  `clipBinding.clipName` / `startTimeSec` (informational: the plugin plays the move's montage). They are parsed into the
  data structs and otherwise unused. Acted on since the damage work (§12.6): enemy `defense`, `maxPoise` (poise break),
  `poiseRegenPerSec`, hurtbox `damageMultiplier` (weak points), `player.attackPower`, `staminaRegenPerSec` /
  `staminaRegenDelaySec`, `charge.staminaPerSec`.
- **Damage in Unreal follows the Duel.** Counter-hit poise (×1.5) is not applied (it needs enemy AI); the poise-break
  stagger is a tag and an event only, nothing is driven into the clock; the Balance Sim's poise model differs from the
  Duel's, and the plugin follows the Duel. Regeneration and charge drain are on by default.
- **Unreal versions**: the plugin targets UE 5.3+ but has been built and run only on UE 5.7 (fixtures recorded on
  5.7.4). Nothing has compiled it against 5.3–5.6.
- **The montage step needs Python** (PythonScriptPlugin, EditorScriptingUtilities) and montage assets at the data's
  paths; without them the clock, presentation and GAS still run, the montages just show nothing.
- **Hot reload is between moves only**; a file changed during an execution is applied when it ends.
- **The web views do not take traces into the gate.** The Lab Baseline tab's gate never verifies engine units; the
  Export tab's Engine check compares one trace at a time (expected exportId pre-filled with the current project's) and
  takes no scenario, so its contact differences are always `predictContacts` warnings and it never judges placement.
- **Comparator gaps** (`not_modelled` warnings, `src/lib/engineTrace/README.md`): a target contact inside a slow stop
  carried from the previous move; a target's own slow stop after a carried slow stop that left a fractional clock; a
  slow_mo cue that fired more than once and outlasts a hand-over; slow-mo during a slow stop running at a hand-over;
  more than one victim per execution (only the first is checked).
- **Motion intake**: headless reading skips textures and gives Draco meshes no geometry (skeleton and clips are read);
  swing windows are proposals from weapon-tip speed and need the agent's (or person's) decision.
- **Unity / Godot exports are unchanged** (pre-v3 data only). Nothing is imported back from an engine except traces.
- **Baseline ranges are this project's own table** (`defaultTable.ts`, derived from the feel recipes, the checklist and
  the presets); no reference game's measurements ship with the repo.
