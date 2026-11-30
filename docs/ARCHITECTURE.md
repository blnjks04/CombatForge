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
