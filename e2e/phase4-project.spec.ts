import { expect, test, tid } from './fixtures';
import { type Json, loadPreset, loadProjectText, saveProjectText } from './phase4-c.helpers';

/*
 * Phase 4 project I/O (schema v3): the Feel Showcase preset (every v3 field authored) survives an
 * export → import round trip unchanged, a v2 file is migrated with the "v2 → v3" toast, and an
 * unreadable autosave is backed up instead of being overwritten.
 */

const STORAGE_KEY = 'combatforge3d.project.v1';
const CORRUPT_KEY = 'combatforge3d.project.v1.corrupt';

type Move = Json & { id: string; hitstop?: unknown; hitReaction?: unknown; feedbackCues?: (Json & { trigger?: string })[] };
type Project = Json & { version: number; name: string; weapons: { id: string; moves: Move[] }[]; enemies: (Json & { hurtboxes?: unknown[] })[] };

const allMoves = (p: Project) => p.weapons.flatMap((w) => w.moves);

test.describe('Phase 4 project I/O', () => {
  test('feel_showcase: export JSON → import → export is lossless and keeps every v3 field', async ({ studio: page }) => {
    await loadPreset(page, 'feel_showcase', 'Feel Showcase');
    const first = await saveProjectText(page);
    const saved = JSON.parse(first) as Project;
    expect(saved.version).toBe(3);
    // the showcase really carries v3 data (otherwise the round trip proves nothing about v3)
    const moves = allMoves(saved);
    expect(moves.some((m) => m.hitstop)).toBe(true);
    expect(moves.some((m) => m.hitReaction)).toBe(true);
    expect(moves.some((m) => (m.feedbackCues ?? []).some((c) => c.trigger && c.trigger !== 'frame'))).toBe(true);
    expect(saved.enemies.some((e) => (e.hurtboxes ?? []).length > 0)).toBe(true);

    // start from something else so the import is observable, then import the saved file
    await loadPreset(page, 'katana_only', 'Katana Only');
    await expect(tid(page, 'weapon-move-list').locator('[data-testid^="weapon-item-"]')).toHaveCount(1);
    await loadProjectText(page, 'showcase.combatforge.json', first);
    // a v3 file is not migrated, nothing is dropped
    await expect(page.locator('[data-testid="toast-info"]').filter({ hasText: '마이그레이션' })).toHaveCount(0);
    await expect(page.locator('[data-testid="toast-warning"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="toast-error"]')).toHaveCount(0);
    await expect(tid(page, 'project-name')).toHaveValue(saved.name);

    const second = await saveProjectText(page);
    expect(JSON.parse(second)).toEqual(saved);
    // byte-identical, too (serializeProject is plain JSON.stringify with no timestamps)
    expect(second).toBe(first);
  });

  test('a v2 project file is migrated to v3 with the "v2 → v3" toast and keeps its data', async ({ studio: page }) => {
    await loadPreset(page, 'feel_showcase', 'Feel Showcase');
    const v3 = JSON.parse(await saveProjectText(page)) as Project;
    // migrateProjectV2toV3 only bumps the version: a v2 file is the same document with version 2
    const v2 = { ...structuredClone(v3), version: 2, name: 'From V2' };

    await loadPreset(page, 'katana_only', 'Katana Only');
    await loadProjectText(page, 'old.combatforge.json', JSON.stringify(v2, null, 2));
    await expect(page.locator('[data-testid="toast-info"]').filter({ hasText: 'v2 → v3' }).last()).toBeVisible();
    await expect(page.locator('[data-testid="toast-error"]')).toHaveCount(0);
    await expect(tid(page, 'project-name')).toHaveValue('From V2');
    // loading is one undo step
    await expect(tid(page, 'btn-undo')).toBeEnabled();

    const resaved = JSON.parse(await saveProjectText(page)) as Project;
    expect(resaved.version).toBe(3);
    expect(resaved).toEqual({ ...v3, name: 'From V2' });
    // the autosave is written as v3 as well
    await expect
      .poll(() => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}').version, STORAGE_KEY), { timeout: 5000 })
      .toBe(3);
  });

  test('a corrupt autosave is backed up, a warning toast is shown and the sample project loads', async ({ page }) => {
    const garbage = '{"version":3,"weapons":[{"id":"broken", <<< not json';
    await page.addInitScript(
      ({ key, text }) => {
        if (sessionStorage.getItem('e2e-corrupt-injected')) return;
        sessionStorage.setItem('e2e-corrupt-injected', '1');
        localStorage.removeItem(`${key}.corrupt`);
        localStorage.setItem(key, text);
      },
      { key: STORAGE_KEY, text: garbage },
    );
    await page.goto('/');
    await expect(tid(page, 'studio-layout')).toBeVisible();

    const warning = page.locator('[data-testid="toast-warning"]').filter({ hasText: '저장된 프로젝트를 읽을 수 없습니다' });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText(CORRUPT_KEY);
    // the raw unreadable text is kept verbatim
    expect(await page.evaluate((k) => localStorage.getItem(k), CORRUPT_KEY)).toBe(garbage);
    // the default sample project is loaded (all three sample weapons) and nothing is undoable
    await expect(tid(page, 'weapon-item-wpn_greatsword')).toBeVisible();
    await expect(tid(page, 'weapon-item-wpn_katana')).toBeVisible();
    await expect(tid(page, 'weapon-item-wpn_twin_daggers')).toBeVisible();
    await expect(tid(page, 'btn-undo')).toBeDisabled();
    // the next autosave replaces the garbage with a readable project; the backup stays
    await expect
      .poll(() => page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k) ?? '').version; } catch { return 'unreadable'; } }, STORAGE_KEY), { timeout: 8000 })
      .toBe(3);
    expect(await page.evaluate((k) => localStorage.getItem(k), CORRUPT_KEY)).toBe(garbage);
  });
});
