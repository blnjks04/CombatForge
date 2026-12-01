import type { Page } from '@playwright/test';
import { blurActive, expect, test, tid } from './fixtures';
import { loadPreset, openTab } from './phase4-c.helpers';

/*
 * Phase 4 Duel Arena: the Feel Showcase weapon (every v3 field authored) fights to the end under
 * autoplay, 1 : 3 fights driven from the Lab drawer, the player guard key, and hot apply.
 * Every wait polls a published state attribute (data-state / data-value / log entries), never a
 * fixed duration.
 */

const FIGHT_TIMEOUT = 150_000;

async function openShowcaseDuel(page: Page): Promise<void> {
  await loadPreset(page, 'feel_showcase', 'Feel Showcase');
  await openTab(page, 'duel');
  await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'idle');
  await expect(tid(page, 'duel-weapon-select')).toHaveValue('wpn_fs_longsword');
}

/** HP values of the enemy rows (1 : N HUD) in order. */
async function enemyHps(page: Page, n: number): Promise<number[]> {
  const out: number[] = [];
  for (let i = 1; i <= n; i++) out.push(Number(await tid(page, `duel-enemy-hp-${i}`).getAttribute('data-value')));
  return out;
}

test.describe('Phase 4 Duel Arena', () => {
  test('the Feel Showcase weapon fights to the end under autoplay (1 : 1)', async ({ studio: page }) => {
    test.setTimeout(FIGHT_TIMEOUT + 30_000);
    await openShowcaseDuel(page);
    await tid(page, 'duel-speed-4').click();
    await expect(tid(page, 'duel-speed-4')).toHaveAttribute('aria-pressed', 'true');
    await tid(page, 'btn-duel-autoplay').click();
    await expect(tid(page, 'btn-duel-autoplay')).toHaveAttribute('aria-pressed', 'true');
    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'running');
    // the v3 data is in play: an authored hit reaction shows up on the enemy before the end
    await expect(tid(page, 'duel-log-entry').filter({ hasText: /FLINCH|STAGGER|LAUNCH|KNOCKDOWN/ }).first()).toBeAttached({ timeout: FIGHT_TIMEOUT });

    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'ended', { timeout: FIGHT_TIMEOUT });
    await expect(tid(page, 'duel-summary')).toBeVisible();
    // the fight ended by a rule (K.O. / death / time-out), and it is logged
    const final = page.locator('[data-testid="duel-log-entry"][data-kind="ko"], [data-testid="duel-log-entry"][data-kind="death"]');
    const timeout = tid(page, 'duel-log-entry').filter({ hasText: 'TIME OUT' });
    expect((await final.count()) + (await timeout.count())).toBeGreaterThan(0);
    // telemetry is frozen with real numbers
    expect(Number(await tid(page, 'duel-stat-dealt').getAttribute('data-value'))).toBeGreaterThan(0);
    await expect(tid(page, 'duel-stat-reactions')).toBeVisible();
  });

  test('1 : 3 from the Lab: three HP bars, the fight ends only when all three are down', async ({ studio: page }) => {
    test.setTimeout(FIGHT_TIMEOUT + 30_000);
    await openShowcaseDuel(page);
    // the Lab drawer control drives the Duel enemy count
    await tid(page, 'btn-lab').click();
    await expect(tid(page, 'lab-drawer')).toBeVisible();
    await tid(page, 'lab-tab-duel').click();
    await tid(page, 'lab-duel-enemy-count-3').click();
    await expect(tid(page, 'lab-duel-enemy-count-3')).toHaveAttribute('aria-pressed', 'true');
    await expect(tid(page, 'lab-duel-passive')).toHaveAttribute('aria-checked', 'false');
    await tid(page, 'btn-close-lab').click();
    await expect(tid(page, 'lab-drawer')).toHaveCount(0);

    await expect(tid(page, 'duel-enemy-count')).toHaveAttribute('data-value', '3');
    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-enemy-count', '3');
    for (const n of [1, 2, 3]) await expect(tid(page, `duel-enemy-hp-${n}`)).toBeVisible();
    await expect(tid(page, 'duel-enemy-hp-4')).toHaveCount(0);
    const full = await enemyHps(page, 3);
    expect(full.every((hp) => hp > 0)).toBe(true);

    // 1 : 3 against the reference Grunt with a perfect bot (seed 1): a fight the bot wins. Against the
    // showcase Gate Knight the bot loses 1 : 3 (a known limitation), which says nothing about the rule.
    await tid(page, 'duel-enemy-select').selectOption('enm_grunt');
    await tid(page, 'duel-bot-accuracy').fill('100');
    await tid(page, 'duel-speed-4').click();
    await tid(page, 'btn-duel-autoplay').click();
    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'running');

    // first enemy down: the fight keeps running with two left
    const down = page.locator('[data-testid="duel-log-entry"][data-kind="ko"]').filter({ hasText: 'DOWN' });
    await expect(down.first()).toBeAttached({ timeout: FIGHT_TIMEOUT });
    await expect(down.first()).toContainText('2 left');
    expect(await tid(page, 'duel-arena').getAttribute('data-state')).not.toBe('ended');

    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'ended', { timeout: FIGHT_TIMEOUT });
    // ended by K.O. of ALL three: every HP bar at 0, two DOWN entries, then the final K.O.
    expect(await enemyHps(page, 3)).toEqual([0, 0, 0]);
    await expect(down).toHaveCount(2);
    const ko = page.locator('[data-testid="duel-log-entry"][data-kind="ko"]').filter({ hasText: 'all 3' });
    await expect(ko).toHaveCount(1);
    await expect(page.locator('[data-testid="duel-log-entry"][data-kind="death"]')).toHaveCount(0);
    await expect(tid(page, 'duel-summary')).toBeVisible();
  });

  test('holding the guard key (L) blocks an enemy strike', async ({ studio: page }) => {
    test.setTimeout(90_000);
    await openShowcaseDuel(page);
    // the showcase authors player.guard
    await expect(tid(page, 'duel-guard-enabled')).toBeChecked();
    await expect(tid(page, 'duel-guard-state')).toHaveAttribute('data-state', 'down'); // guard available, not held
    await tid(page, 'duel-speed-2').click();
    await tid(page, 'btn-duel-start').click();
    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'running');
    await blurActive(page);
    await page.keyboard.down('l');
    try {
      await expect(tid(page, 'duel-guard-state')).toHaveAttribute('data-state', /^(raised|blockstun)$/);
      // an enemy strike lands on the raised guard: the player BLOCKED entry (not "ENEMY BLOCKED")
      const blocked = page.locator('[data-testid="duel-log-entry"][data-kind="blocked"]').filter({ hasText: /^f\d+\s*BLOCKED/ });
      await expect(blocked.first()).toBeAttached({ timeout: 60_000 });
      await expect(blocked.first()).toContainText('STA');
    } finally {
      await page.keyboard.up('l');
    }
    // the guarded strike did not count as a hit on the player (only chip damage)
    await expect(page.locator('[data-testid="duel-log-entry"][data-kind="player_hurt"]')).toHaveCount(0);
    await tid(page, 'btn-duel-start').click(); // pause
    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'paused');
    // released: the guard drops
    await expect(tid(page, 'duel-guard-state')).not.toHaveAttribute('data-state', 'raised');
  });

  test('hot apply: a data edit during a running fight applies without a reset', async ({ studio: page }) => {
    await openShowcaseDuel(page);
    await tid(page, 'duel-hot-apply').check();
    await tid(page, 'btn-duel-start').click();
    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'running');
    await expect(tid(page, 'duel-hot-applied')).toHaveCount(0);

    // edit the enemy's attack pattern damage in the pattern editor while the fight runs
    const firstPattern = page.locator('[data-testid^="pattern-item-"]').first();
    await firstPattern.locator('button').first().click();
    const dmg = tid(page, 'pattern-input-damage');
    await expect(dmg).toBeVisible();
    const before = Number(await dmg.inputValue());
    await dmg.fill(String(before + 7));
    await dmg.press('Enter');

    await expect(tid(page, 'duel-hot-applied')).toBeVisible();
    await expect(tid(page, 'duel-stale')).toHaveCount(0);
    expect(Number(await tid(page, 'duel-hot-applied').getAttribute('data-frame'))).toBeGreaterThan(0);
    // the fight was not reset by the edit
    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', /^(running|paused)$/);

    // without hot apply the same kind of edit only marks the fight stale
    await tid(page, 'duel-hot-apply').uncheck();
    await dmg.fill(String(before + 9));
    await dmg.press('Enter');
    await expect(tid(page, 'duel-stale')).toBeVisible();
    await expect(tid(page, 'duel-hot-applied')).toHaveCount(0);
  });
});
