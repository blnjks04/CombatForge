import { blurActive, expect, firstNumber, selectMove, test, tid } from './fixtures';

test.describe('inspector & viewport', () => {
  test('editing base damage updates the summary badges and the move list; undo restores', async ({ studio: page }) => {
    const badges = tid(page, 'summary-badges');
    await expect(tid(page, 'input-base-damage')).toHaveValue('95');
    // Light 1 vs Hollow Grunt (DEF 10): 95 × 100/110 = 86.4
    await expect(badges).toContainText('86.4');
    await tid(page, 'input-base-damage').fill('220');
    await blurActive(page);
    // 220 × 100/110 = 200
    await expect(badges).not.toContainText('86.4');
    await expect(badges).toContainText('200');
    await expect(tid(page, 'move-item-mv_gs_l1')).toContainText('200');

    await expect(tid(page, 'badge-total-time')).toContainText('62f');
    await tid(page, 'input-total-frames').fill('90');
    await blurActive(page);
    await expect(tid(page, 'badge-total-time')).toContainText('90f');
    await expect(tid(page, 'badge-total-time')).toContainText('1.50s');

    await tid(page, 'btn-undo').click();
    await expect(tid(page, 'badge-total-time')).toContainText('62f');
    await tid(page, 'btn-undo').click();
    await expect(tid(page, 'input-base-damage')).toHaveValue('95');
    await expect(badges).toContainText('86.4');
  });

  test('add and delete a hitbox through the inspector', async ({ studio: page }) => {
    const items = tid(page, 'inspector-panel').locator('[data-testid^="hitbox-item-"]');
    await expect(items).toHaveCount(1);
    await tid(page, 'btn-add-hitbox').click();
    await expect(items).toHaveCount(2);
    await expect(tid(page, 'hitbox-editor')).toBeVisible();
    // the new hitbox also gets a timeline lane
    const testId = (await items.nth(1).getAttribute('data-testid'))!;
    const id = testId.replace('hitbox-item-', '');
    await expect(tid(page, `timeline-hitbox-${id}`)).toBeVisible();
    await expect(tid(page, `timeline-hitbox-${id}`)).toHaveAttribute('data-start', '20');
    await tid(page, 'select-hitbox-shape').selectOption('box');
    await expect(tid(page, 'select-hitbox-shape')).toHaveValue('box');
    await tid(page, `btn-delete-hitbox-${id}`).click();
    await expect(items).toHaveCount(1);
    await tid(page, 'btn-undo').click();
    await expect(items).toHaveCount(2);
  });

  test('viewport HUD reports a hit once the active frames of a connecting move are reached', async ({ studio: page }) => {
    const hud = tid(page, 'viewport-hud');
    await expect(hud).toHaveAttribute('data-frame', '0');
    await expect(hud).toHaveAttribute('data-phase', 'startup');
    await expect(hud).toHaveAttribute('data-hit', 'false');
    await blurActive(page);
    // Greatsword Light 1: active 20–25, the blade reaches the dummy
    await page.keyboard.press('Shift+.');
    await page.keyboard.press('Shift+.');
    await expect(hud).toHaveAttribute('data-frame', '20');
    await expect(hud).toHaveAttribute('data-phase', 'active');
    for (let i = 0; i < 5; i++) await page.keyboard.press('.');
    await expect(hud).toHaveAttribute('data-frame', '25');
    await expect(hud).toHaveAttribute('data-hit', 'true');
    await tid(page, 'btn-last-frame').click();
    await expect(hud).toHaveAttribute('data-phase', 'recovery');
    await expect(hud).toHaveAttribute('data-hit', 'true');
    await tid(page, 'btn-first-frame').click();
    await expect(hud).toHaveAttribute('data-hit', 'false');

    // a move without hitboxes never hits
    await selectMove(page, 'wpn_greatsword', 'mv_gs_roll', 'Roll');
    await tid(page, 'btn-last-frame').click();
    await expect(hud).toHaveAttribute('data-frame', '39');
    await expect(hud).toHaveAttribute('data-hit', 'false');

    // camera presets keep the HUD in sync
    for (const cam of ['front', 'side', 'top', 'iso']) await tid(page, `camera-preset-${cam}`).click();
    await expect(hud).toHaveAttribute('data-frame', '39');
    expect(firstNumber(await hud.getAttribute('data-hit-count'))).toBe(0);
  });
});
