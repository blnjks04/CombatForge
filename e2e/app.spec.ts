import { blurActive, expect, selectMove, test, tid } from './fixtures';

test.describe('boot & navigation', () => {
  test('app boots with toolbar, tabs and the full studio layout, without runtime errors', async ({ page }) => {
    await page.goto('/');
    await expect(tid(page, 'toolbar')).toBeVisible();
    for (const tab of ['studio', 'balance', 'combo', 'export']) await expect(tid(page, `tab-${tab}`)).toBeVisible();
    await expect(tid(page, 'tab-panel-studio')).toBeVisible();
    await expect(tid(page, 'studio-layout')).toBeVisible();
    await expect(tid(page, 'weapon-move-list')).toBeVisible();
    await expect(tid(page, 'viewport3d')).toBeVisible();
    await expect(tid(page, 'viewport3d').locator('canvas')).toBeVisible();
    await expect(tid(page, 'viewport-hud')).toBeVisible();
    await expect(tid(page, 'timeline-panel')).toBeVisible();
    await expect(tid(page, 'inspector-panel')).toBeVisible();
    await expect(tid(page, 'project-name')).toHaveValue('Soulslike Sample');
    // default preset: 3 weapons, first move of the greatsword selected
    await expect(tid(page, 'weapon-move-list').locator('[data-testid^="weapon-item-"]')).toHaveCount(3);
    await expect(tid(page, 'input-move-name')).toHaveValue('Light 1');
    await expect(tid(page, 'btn-undo')).toBeDisabled();
    await expect(tid(page, 'autosave-status')).toContainText('자동 저장');

    // visit every tab once (each must mount cleanly), then come back
    await tid(page, 'tab-balance').click();
    await expect(tid(page, 'balance-sim')).toBeVisible();
    await tid(page, 'tab-combo').click();
    await expect(tid(page, 'combo-graph')).toBeVisible();
    await tid(page, 'tab-export').click();
    await expect(tid(page, 'export-tab')).toBeVisible();
    await tid(page, 'tab-studio').click();
    await expect(tid(page, 'studio-layout')).toBeVisible();
    await expect(tid(page, 'viewport3d').locator('canvas')).toBeVisible();
    await expect(tid(page, 'tab-studio')).toHaveAttribute('aria-selected', 'true');
  });

  test('preset switching is undoable (button and Ctrl+Z) and twin-dagger moves are selectable', async ({ studio: page }) => {
    const weaponItems = tid(page, 'weapon-move-list').locator('[data-testid^="weapon-item-"]');
    await tid(page, 'preset-select').selectOption('katana_only');
    await expect(weaponItems).toHaveCount(1);
    await expect(tid(page, 'weapon-item-wpn_katana')).toBeVisible();
    await expect(tid(page, 'project-name')).toHaveValue('Katana Study');
    await expect(page.locator('[data-testid^="toast-"]').filter({ hasText: 'Katana Only' })).toBeVisible();
    await expect(tid(page, 'preset-select')).toHaveValue('');

    await tid(page, 'btn-undo').click();
    await expect(weaponItems).toHaveCount(3);
    await expect(tid(page, 'project-name')).toHaveValue('Soulslike Sample');

    // keyboard path: load again, then Ctrl+Z right away (focus is still on the select)
    await tid(page, 'preset-select').selectOption('katana_only');
    await expect(weaponItems).toHaveCount(1);
    await tid(page, 'preset-select').focus(); // a real user's click leaves focus on the select
    await page.keyboard.press('ControlOrMeta+z');
    await expect(weaponItems).toHaveCount(3);
    await blurActive(page);
    await page.keyboard.press('ControlOrMeta+y');
    await expect(weaponItems).toHaveCount(1);
    await tid(page, 'preset-select').focus(); // a real user's click leaves focus on the select
    await page.keyboard.press('ControlOrMeta+z');
    await expect(weaponItems).toHaveCount(3);

    await selectMove(page, 'wpn_twin_daggers', 'mv_td_l2', 'Flurry 2');
    await expect(tid(page, 'timeline-move-name')).toContainText('Flurry 2');
    await expect(tid(page, 'weapon-name')).toHaveValue('Twin Daggers');
    // two active windows on Flurry 2
    await expect(tid(page, 'timeline-track-active').locator('[data-testid^="timeline-window-"][data-tl-block]')).toHaveCount(2);
  });
});
