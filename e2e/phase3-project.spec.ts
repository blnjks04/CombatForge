import { readFile } from 'node:fs/promises';
import { expect, test, tid } from './fixtures';

/*
 * Loading a schema-v1 project file (no version / v2 fields) through the toolbar "불러오기"
 * (btn-load) file picker: it is migrated (v1 → v2 defaults, then to the current schema v3), the user is
 * told so, and every value is kept. Phase 4 bumped PROJECT_SCHEMA_VERSION to 3: the app saves v3 and the
 * toast reads "v1 → v3" (v1 files go v1 → v2 → v3 in one step; the v2 defaults below are still injected).
 */

/** Builds a v1 project file from the app's own (v3) save (download of btn-save), stripping the v2 fields. */
type Json = Record<string, unknown>;
function toV1(project: Json, dropVersion: boolean): string {
  const p = structuredClone(project) as { version?: number; weapons: { moves: (Json & { hitboxes: Json[] })[] }[]; enemies: Json[] };
  if (dropVersion) delete p.version;
  else p.version = 1;
  for (const w of p.weapons) {
    for (const m of w.moves) {
      delete m.rootMotion;
      delete m.feedbackCues;
      delete m.ueMontagePath;
      for (const h of m.hitboxes) delete h.attachBone;
    }
  }
  for (const e of p.enemies) delete e.patterns;
  return JSON.stringify(p, null, 2);
}

test.describe('v1 project migration', () => {
  for (const dropVersion of [false, true]) {
    test(`a v1 project file${dropVersion ? ' without a version field' : ''} loads through btn-load, is migrated and keeps its data`, async ({ studio: page }) => {
      // start from the app's own save so the file is realistic, then make it distinctive and v1
      const [download] = await Promise.all([page.waitForEvent('download'), tid(page, 'btn-save').click()]);
      const saved = JSON.parse(await readFile((await download.path())!, 'utf8'));
      expect(saved.version).toBe(3);
      saved.name = 'Legacy V1 Project';
      const kt = saved.weapons.find((w: { id: string }) => w.id === 'wpn_katana');
      const move = kt.moves.find((m: { id: string }) => m.id === 'mv_kt_l2');
      move.name = 'Legacy Slash';
      move.baseDamage = 123;
      saved.activeWeaponId = 'wpn_katana';
      saved.activeMoveId = 'mv_kt_l2';
      const v1 = toV1(saved, dropVersion);
      expect(v1).not.toContain('"rootMotion"');
      expect(v1).not.toContain('"patterns"');

      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tid(page, 'btn-load').click()]);
      await chooser.setFiles({ name: 'legacy.combatforge.json', mimeType: 'application/json', buffer: Buffer.from(v1, 'utf8') });

      await expect(page.locator('[data-testid="toast-success"]').filter({ hasText: 'legacy.combatforge.json' }).last()).toBeVisible();
      await expect(page.locator('[data-testid="toast-info"]').filter({ hasText: 'v1 → v3' }).last()).toBeVisible();
      await expect(page.locator('[data-testid="toast-error"]')).toHaveCount(0);

      // data intact: name, selection, edited values, all weapons
      await expect(tid(page, 'project-name')).toHaveValue('Legacy V1 Project');
      await expect(tid(page, 'input-move-name')).toHaveValue('Legacy Slash');
      await expect(tid(page, 'input-base-damage')).toHaveValue('123');
      await expect(tid(page, 'weapon-move-list').locator('[data-testid^="weapon-item-"]')).toHaveCount(saved.weapons.length);
      // migrated v2 defaults are usable right away: empty root motion / cue editors, root-attached hitboxes
      await expect(tid(page, 'timeline-track-root_motion').locator('[data-tl-block]')).toHaveCount(0);
      await expect(tid(page, 'timeline-track-cues').locator('[data-tl-block]')).toHaveCount(0);
      await page.locator('[data-testid^="hitbox-item-"]').first().click();
      await expect(tid(page, 'select-attach-bone')).toHaveValue('root');

      // loading is one undo step
      await expect(tid(page, 'btn-undo')).toBeEnabled();

      // the migrated project autosaves and saves back as v3 with every v2 field present
      await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('combatforge3d.project.v1') ?? '{}').name), { timeout: 5000 })
        .toBe('Legacy V1 Project');
      const [again] = await Promise.all([page.waitForEvent('download'), tid(page, 'btn-save').click()]);
      const resaved = JSON.parse(await readFile((await again.path())!, 'utf8'));
      expect(resaved.version).toBe(3);
      const m2 = resaved.weapons.find((w: { id: string }) => w.id === 'wpn_katana').moves.find((m: { id: string }) => m.id === 'mv_kt_l2');
      expect(m2).toMatchObject({ name: 'Legacy Slash', baseDamage: 123, rootMotion: [], feedbackCues: [] });
      expect(m2.windows).toEqual(move.windows);
      expect(m2.hitboxes.every((h: { attachBone?: string }) => h.attachBone === 'root')).toBe(true);
      expect(resaved.enemies.every((e: { patterns?: unknown[] }) => Array.isArray(e.patterns) && e.patterns.length === 0)).toBe(true);
    });
  }

  test('a v1 project in localStorage is migrated on boot', async ({ page }) => {
    await page.goto('/');
    await expect(tid(page, 'studio-layout')).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), tid(page, 'btn-save').click()]);
    const saved = JSON.parse(await readFile((await download.path())!, 'utf8'));
    saved.name = 'Boot V1 Project';
    const v1 = toV1(saved, false);
    // inject before any app script runs on the next load (the running app autosaves on its own timer and on unload)
    await page.addInitScript((text) => {
      if (sessionStorage.getItem('e2e-v1-injected')) return;
      sessionStorage.setItem('e2e-v1-injected', '1');
      localStorage.setItem('combatforge3d.project.v1', text);
    }, v1);
    await page.reload();
    await expect(tid(page, 'studio-layout')).toBeVisible();
    await expect(tid(page, 'project-name')).toHaveValue('Boot V1 Project');
    await expect(tid(page, 'btn-undo')).toBeDisabled();
    await expect
      .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('combatforge3d.project.v1') ?? '{}').version), { timeout: 5000 })
      .toBe(3);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('combatforge3d.project.v1') ?? '{}'));
    expect(stored.name).toBe('Boot V1 Project');
    expect(stored.enemies.every((e: { patterns?: unknown[] }) => Array.isArray(e.patterns))).toBe(true);
  });
});
