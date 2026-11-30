import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test, tid } from './fixtures';
import { collectPreviewText } from './phase3.helpers';

/** UE5 target: the Editor Python import script + GAS C++ (notify states, gameplay ability) file tabs. */

const fileTab = (page: Page, name: string) => page.locator(`[data-testid^="export-file-tab-"][data-filename$="${name}"]`);

test.describe('UE5 Python / GAS pipeline export', () => {
  test('UE5 target lists the pipeline files after the original four, with the expected code', async ({ studio: page }) => {
    await tid(page, 'tab-export').click();
    await expect(tid(page, 'export-tab')).toBeVisible();
    await tid(page, 'export-target-ue5').click();

    // the original four keep their indices
    await expect(tid(page, 'export-file-tab-0')).toHaveAttribute('data-filename', 'CombatMoveData.h');
    for (const i of [1, 2, 3]) await expect(tid(page, `export-file-tab-${i}`)).toBeVisible();

    const preview = tid(page, 'export-code-preview');
    const expected: [string, string[]][] = [
      ['import_combatforge.py', ['import unreal', '/Game/']],
      ['CombatNotifyStates.h', ['UAnimNotifyState_CombatWindow', 'UCLASS']],
      ['CombatNotifyStates.cpp', ['UAnimNotifyState_CombatWindow::']],
      ['GA_CombatMove.h', ['UGA_CombatMove', 'UGameplayAbility']],
      ['GA_CombatMove.cpp', ['UGA_CombatMove::']],
    ];
    for (const [name, needles] of expected) {
      const tab = fileTab(page, name);
      await expect(tab, `${name} tab`).toHaveCount(1);
      const index = Number((await tab.getAttribute('data-testid'))!.replace('export-file-tab-', ''));
      expect(index, `${name} comes after the original four files`).toBeGreaterThanOrEqual(4);
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(preview).toHaveAttribute('data-filename', new RegExp(`${name.replace('.', '\\.')}$`));
      const text = await collectPreviewText(preview);
      for (const n of needles) expect(text, `${name} should contain ${n}`).toContain(n);
    }
  });

  test('download the Editor Python script', async ({ studio: page }) => {
    await tid(page, 'tab-export').click();
    await tid(page, 'export-target-ue5').click();
    await fileTab(page, 'import_combatforge.py').click();
    const [download] = await Promise.all([page.waitForEvent('download'), tid(page, 'btn-download-export').click()]);
    expect(download.suggestedFilename()).toBe('import_combatforge.py');
    const text = await readFile((await download.path())!, 'utf8');
    expect(text).toContain('import unreal');
    // the embedded move data uses the same DataTable row names as the CSV, one montage per move
    expect(text).toContain('Greatsword_Light1');
    expect(text).toContain('/Game/');
    expect(text).toMatch(/def \w+\(/);
    await expect(page.locator('[data-testid="toast-success"]').filter({ hasText: 'import_combatforge.py' }).last()).toBeVisible();
  });
});
