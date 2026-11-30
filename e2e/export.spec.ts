import type { Locator } from '@playwright/test';
import { expect, selectMove, test, tid } from './fixtures';

/** The code preview is virtualized: scroll through it and collect the rendered text. */
async function expectPreviewToContain(preview: Locator, needles: string[]): Promise<void> {
  await expect(preview).toBeVisible();
  const seen = await preview.evaluate(async (el) => {
    let text = '';
    const step = Math.max(200, el.clientHeight - 40);
    for (let top = 0; ; top += step) {
      el.scrollTop = top;
      el.dispatchEvent(new Event('scroll'));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      text += (el as HTMLElement).innerText;
      if (top >= el.scrollHeight) break;
    }
    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll'));
    return text;
  });
  for (const n of needles) expect(seen, `preview should contain ${n}`).toContain(n);
}

test.describe('export & validate', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('validator is clean for the sample and each engine target previews the right code', async ({ studio: page }) => {
    await tid(page, 'tab-export').click();
    await expect(tid(page, 'export-tab')).toBeVisible();
    await expect(tid(page, 'validator-summary')).toHaveAttribute('data-errors', '0');
    await expect(page.locator('[data-testid="validator-issue"][data-severity="error"]')).toHaveCount(0);

    const preview = tid(page, 'export-code-preview');
    await tid(page, 'export-target-ue5').click();
    await tid(page, 'export-file-tab-0').click();
    await expect(preview).toHaveAttribute('data-filename', 'CombatMoveData.h');
    await expectPreviewToContain(preview, ['USTRUCT', 'FTableRowBase', 'FGameplayTag']);
    await page.locator('[data-testid^="export-file-tab-"][data-filename$=".csv"]').click();
    await expect(preview).toHaveAttribute('data-filename', 'DT_CombatMoves.csv');
    await expect(preview).toContainText('---');
    await expect(preview).toContainText('Greatsword_Light1');

    await tid(page, 'export-target-unity').click();
    await page.locator('[data-testid^="export-file-tab-"][data-filename="CombatMoveData.cs"]').click();
    await expectPreviewToContain(preview, ['ScriptableObject']);

    await tid(page, 'export-target-godot').click();
    await page.locator('[data-testid^="export-file-tab-"][data-filename$=".tres"]').first().click();
    await expect(preview).toHaveAttribute('data-filename', /\.tres$/);
    await expectPreviewToContain(preview, ['[gd_resource']);
  });

  test('download and copy the current export file', async ({ studio: page }) => {
    await tid(page, 'tab-export').click();
    await tid(page, 'export-target-ue5').click();
    await tid(page, 'export-file-tab-0').click();

    const [download] = await Promise.all([page.waitForEvent('download'), tid(page, 'btn-download-export').click()]);
    expect(download.suggestedFilename()).toBe('CombatMoveData.h');
    const path = await download.path();
    expect(path).toBeTruthy();

    await tid(page, 'btn-copy-export').click();
    await expect(page.locator('[data-testid="toast-success"]').filter({ hasText: 'CombatMoveData.h' }).last()).toBeVisible();
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toContain('FTableRowBase');

    await tid(page, 'export-target-godot').click();
    await page.locator('[data-testid^="export-file-tab-"][data-filename$="twin_daggers_flurry_1.tres"]').click();
    const [tres] = await Promise.all([page.waitForEvent('download'), tid(page, 'btn-download-export').click()]);
    expect(tres.suggestedFilename()).toBe('twin_daggers_flurry_1.tres');
  });

  test('broken data shows a validator issue that navigates back to the move in the studio', async ({ studio: page }) => {
    // remove the only Active window of Greatsword Light 1 -> NO_ACTIVE_WINDOW error
    await tid(page, 'btn-delete-window-mv_gs_l1_win_ac').click();
    await expect(tid(page, 'timeline-window-mv_gs_l1_win_ac')).toHaveCount(0);
    await selectMove(page, 'wpn_katana', 'mv_kt_l2', 'Light 2');

    await tid(page, 'tab-export').click();
    await expect(tid(page, 'validator-summary')).not.toHaveAttribute('data-errors', '0');
    const issue = page.locator('[data-testid="validator-issue"][data-code="NO_ACTIVE_WINDOW"][data-move-id="mv_gs_l1"]');
    await expect(issue).toHaveCount(1);
    await expect(issue).toHaveAttribute('data-severity', 'error');
    await expect(tid(page, 'btn-download-export')).toBeEnabled();
    await issue.click();

    await expect(tid(page, 'tab-studio')).toHaveAttribute('aria-selected', 'true');
    await expect(tid(page, 'studio-layout')).toBeVisible();
    await expect(tid(page, 'input-move-name')).toHaveValue('Light 1');
    await expect(tid(page, 'weapon-name')).toHaveValue('Greatsword');

    // fixing it (undo) makes the validator clean again
    await tid(page, 'btn-undo').click();
    await expect(tid(page, 'timeline-window-mv_gs_l1_win_ac')).toBeVisible();
    await tid(page, 'tab-export').click();
    await expect(tid(page, 'validator-summary')).toHaveAttribute('data-errors', '0');
  });

  test('an out-of-range window in a loaded project is reported and selected on click', async ({ page }) => {
    // a project saved by an older tool version: Light 1 recovery ends past the last frame (61)
    await page.goto('/');
    await expect(tid(page, 'studio-layout')).toBeVisible();
    // wait for the autosave of the default sample, then corrupt it and reload
    await expect.poll(() => page.evaluate(() => !!localStorage.getItem('combatforge3d.project.v1'))).toBe(true);
    const raw = await page.evaluate(() => localStorage.getItem('combatforge3d.project.v1'));
    const p = JSON.parse(raw!);
    p.weapons[0].moves[0].windows.find((w: { id: string }) => w.id === 'mv_gs_l1_win_rc').endFrame = 70;
    p.activeMoveId = 'mv_gs_l2';
    // the app flushes its autosave on unload, so the broken file is written by an init script of the next document
    await page.addInitScript((text) => {
      if (sessionStorage.getItem('cf-e2e-seeded')) return;
      sessionStorage.setItem('cf-e2e-seeded', '1');
      localStorage.setItem('combatforge3d.project.v1', text);
    }, JSON.stringify(p));
    await page.reload();
    await expect(tid(page, 'input-move-name')).toHaveValue('Light 2');

    await tid(page, 'tab-export').click();
    const issue = page.locator('[data-testid="validator-issue"][data-code="FRAME_OUT_OF_RANGE"]');
    await expect(issue).toHaveCount(1);
    await expect(issue).toHaveAttribute('data-move-id', 'mv_gs_l1');
    await issue.click();
    await expect(tid(page, 'input-move-name')).toHaveValue('Light 1');
    await expect(tid(page, 'timeline-window-mv_gs_l1_win_rc')).toHaveAttribute('data-selected', 'true');
    await expect(tid(page, 'timeline-window-mv_gs_l1_win_rc')).toHaveAttribute('data-end', '70');
  });
});
