import { readFile } from 'node:fs/promises';
import { blurActive, expect, test, tid } from './fixtures';

test.describe('project save / load', () => {
  test('btn-save downloads a .combatforge.json that parses back to the project', async ({ studio: page }) => {
    await tid(page, 'project-name').fill('My Combat Set');
    const [download] = await Promise.all([page.waitForEvent('download'), tid(page, 'btn-save').click()]);
    expect(download.suggestedFilename()).toBe('My_Combat_Set.combatforge.json');
    const json = JSON.parse(await readFile((await download.path())!, 'utf8'));
    expect(json.name).toBe('My Combat Set');
    expect(json.weapons.map((w: { id: string }) => w.id)).toEqual(['wpn_greatsword', 'wpn_katana', 'wpn_twin_daggers']);
    await expect(page.locator('[data-testid="toast-success"]').filter({ hasText: 'combatforge.json' }).last()).toBeVisible();

    // Ctrl+S saves too, even while typing in a field
    await tid(page, 'project-name').focus();
    const [again] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('ControlOrMeta+s')]);
    expect(again.suggestedFilename()).toBe('My_Combat_Set.combatforge.json');
  });

  test('edits survive a reload through the localStorage autosave', async ({ studio: page }) => {
    await tid(page, 'project-name').fill('Autosaved Project');
    await tid(page, 'weapon-item-wpn_twin_daggers').click();
    await tid(page, 'move-item-mv_td_l3').click();
    await tid(page, 'input-base-damage').fill('77');
    await blurActive(page);
    await expect(tid(page, 'input-base-damage')).toHaveValue('77');
    await expect
      .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('combatforge3d.project.v1') ?? '{}').name), { timeout: 5000 })
      .toBe('Autosaved Project');
    await expect(tid(page, 'autosave-status')).toContainText('자동 저장');

    await page.reload();
    await expect(tid(page, 'studio-layout')).toBeVisible();
    await expect(tid(page, 'project-name')).toHaveValue('Autosaved Project');
    await expect(tid(page, 'input-move-name')).toHaveValue('Flurry 3');
    await expect(tid(page, 'input-base-damage')).toHaveValue('77');
    // history does not survive a reload
    await expect(tid(page, 'btn-undo')).toBeDisabled();
  });
});
