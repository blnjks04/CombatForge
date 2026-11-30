import type { Page } from '@playwright/test';
import { blurActive, expect, firstNumber, test, tid } from './fixtures';
import { testIdsWithPrefix } from './phase3.helpers';

/*
 * Duel Arena: pattern editor (undoable), start / pause / reset, manual J / K / Space / F input,
 * and a 4× autoplay fight to the end with the telemetry summary.
 */

async function openDuel(page: Page, enemyId = 'enm_grunt', weaponId = 'wpn_katana'): Promise<void> {
  await tid(page, 'tab-duel').click();
  await expect(tid(page, 'duel-arena')).toBeVisible();
  await tid(page, 'duel-enemy-select').selectOption(enemyId);
  await tid(page, 'duel-weapon-select').selectOption(weaponId);
  await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'idle');
  await blurActive(page);
}

const state = (page: Page) => tid(page, 'duel-arena').getAttribute('data-state');

/** Text shown for a move set entry ("Light (J)" -> move name) in the setup panel. */
async function moveSetName(page: Page, label: string): Promise<string> {
  const dd = tid(page, 'duel-weapon-info').locator('dt', { hasText: label }).locator('xpath=following-sibling::dd[1]');
  return ((await dd.textContent()) ?? '').replace('· built-in', '').trim();
}

test.describe('duel arena', () => {
  test('pattern editor: add, rename, edit a frame, unguardable, delete and undo', async ({ studio: page }) => {
    await openDuel(page);
    const editor = tid(page, 'pattern-editor');
    const before = await testIdsWithPrefix(editor, 'pattern-item-');
    expect(before.length).toBeGreaterThan(0);

    await tid(page, 'btn-add-pattern').click();
    await expect(editor.locator('[data-testid^="pattern-item-"]')).toHaveCount(before.length + 1);
    const added = (await testIdsWithPrefix(editor, 'pattern-item-')).find((t) => !before.includes(t))!;
    const pid = added.replace('pattern-item-', '');
    const item = tid(page, added);
    await expect(item).toHaveAttribute('aria-selected', 'true');
    await expect(tid(page, 'pattern-detail')).toHaveAttribute('data-pattern-id', pid);

    // rename (coalesced typing)
    await tid(page, 'pattern-input-name').fill('E2E Slam');
    await expect(item).toContainText('E2E Slam');

    // frame field commits on Enter; the list summary follows
    const activeStart = Number(await tid(page, 'pattern-input-activeStart').inputValue());
    const activeEnd = Number(await tid(page, 'pattern-input-activeEnd').inputValue());
    const next = Math.min(activeEnd, activeStart + 2);
    await tid(page, 'pattern-input-activeStart').fill(String(next));
    await tid(page, 'pattern-input-activeStart').press('Enter');
    await expect(tid(page, 'pattern-input-activeStart')).toHaveValue(String(next));
    await expect(item).toContainText(`active ${next}–${activeEnd}`);

    // unguardable toggle shows the badge
    await tid(page, 'pattern-input-unguardable').check();
    await expect(item).toContainText('Unguardable');

    // delete + undo restores the pattern with every edit
    await tid(page, `btn-delete-pattern-${pid}`).click();
    await expect(tid(page, added)).toHaveCount(0);
    await expect(editor.locator('[data-testid^="pattern-item-"]')).toHaveCount(before.length);
    await tid(page, 'btn-undo').click();
    await expect(tid(page, added)).toContainText('E2E Slam');
    await expect(tid(page, added)).toContainText('Unguardable');
    await expect(tid(page, added)).toContainText(`active ${next}–${activeEnd}`);
    // undo again reverts the unguardable toggle only
    await tid(page, 'btn-undo').click();
    await expect(tid(page, added)).not.toContainText('Unguardable');
    await expect(tid(page, added)).toContainText('E2E Slam');
    // the edited pattern data is used by the (idle) duel: still idle, not stale
    await expect(tid(page, 'duel-arena')).toHaveAttribute('data-state', 'idle');
    await expect(tid(page, 'duel-stale')).toHaveCount(0);
  });

  test('start / pause / resume / reset and manual J, K, Space, F inputs', async ({ studio: page }) => {
    await openDuel(page);
    const names = {
      light: await moveSetName(page, 'Light (J)'),
      heavy: await moveSetName(page, 'Heavy (K)'),
      dodge: await moveSetName(page, 'Dodge (Space)'),
      parry: await moveSetName(page, 'Parry (F)'),
    };
    for (const n of Object.values(names)) expect(n.length).toBeGreaterThan(0);

    await tid(page, 'btn-duel-start').click();
    await expect.poll(() => state(page)).toBe('running');
    await tid(page, 'btn-duel-start').click();
    await expect.poll(() => state(page)).toBe('paused');
    await expect(tid(page, 'duel-status-overlay')).toHaveAttribute('data-state', 'paused');
    // single-frame step while paused advances the simulation by exactly one frame
    const simFrames = async () => Number(/(\d+) frames/.exec((await tid(page, 'duel-stat-length').textContent()) ?? '')?.[1] ?? NaN);
    const framesBefore = await simFrames();
    expect(framesBefore).toBeGreaterThanOrEqual(0);
    await tid(page, 'btn-duel-step').click();
    await expect.poll(simFrames).toBe(framesBefore + 1);
    await expect.poll(() => state(page)).toBe('paused');
    await tid(page, 'btn-duel-reset').click();
    await expect.poll(() => state(page)).toBe('idle');
    await expect(tid(page, 'duel-log').locator('[data-testid="duel-log-entry"]')).toHaveCount(0);

    // slow motion so every press can be observed before the enemy interferes
    await tid(page, 'duel-speed-0.25').click();
    await tid(page, 'btn-duel-start').click();
    await expect.poll(() => state(page)).toBe('running');
    await blurActive(page);

    const moveLabel = tid(page, 'duel-player-move');
    const buffer = tid(page, 'duel-input-buffer');
    const keys: [string, keyof typeof names][] = [
      ['KeyJ', 'light'],
      ['Space', 'dodge'],
      ['KeyF', 'parry'],
      ['KeyK', 'heavy'],
    ];
    for (const [key, action] of keys) {
      // wait until the player can act again (idle, not in hit stun)
      await expect.poll(async () => `${await moveLabel.getAttribute('data-phase')}|${await moveLabel.textContent()}`, { timeout: 20_000 }).toMatch(/^idle\|Ready/);
      await page.keyboard.press(key);
      // the press reaches the engine: it is buffered and/or starts the mapped move
      await expect
        .poll(
          async () => {
            const buffered = (await buffer.getAttribute('data-action')) === action;
            const started = ((await moveLabel.textContent()) ?? '').includes(names[action]);
            return buffered || started;
          },
          { intervals: [25], timeout: 4000, message: `${key} -> ${action}` },
        )
        .toBe(true);
    }

    // manual parries against the enemy's attacks are judged in the log
    await tid(page, 'duel-speed-1').click();
    await blurActive(page);
    const judged = page.locator('[data-testid="duel-log-entry"][data-kind^="parry"], [data-testid="duel-log-entry"][data-kind="perfect_parry"]');
    const deadline = Date.now() + 40_000;
    while ((await judged.count()) === 0 && Date.now() < deadline && (await state(page)) === 'running') {
      const phase = await tid(page, 'duel-telegraph').getAttribute('data-phase');
      const idle = (await moveLabel.getAttribute('data-phase')) === 'idle';
      if (idle && (phase === 'windup' || phase === 'telegraph' || phase === 'active')) await page.keyboard.press('KeyF');
      await page.waitForTimeout(60);
    }
    await expect(judged.first()).toBeVisible();
    const entry = judged.first();
    expect(await entry.getAttribute('data-frame')).toMatch(/^\d+$/);
    await expect(entry).toContainText('PARRY');

    // R resets the fight
    await page.keyboard.press('KeyR');
    await expect.poll(() => state(page)).toBe('idle');
    await expect(tid(page, 'duel-log').locator('[data-testid="duel-log-entry"]')).toHaveCount(0);
  });

  test('autoplay at 4× fights to the end and shows the final telemetry', async ({ studio: page }) => {
    test.setTimeout(180_000);
    await openDuel(page);
    await tid(page, 'duel-speed-4').click();
    await expect(tid(page, 'duel-speed-4')).toHaveAttribute('aria-pressed', 'true');
    await tid(page, 'btn-duel-autoplay').click();
    await expect(tid(page, 'btn-duel-autoplay')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => state(page)).toBe('running');
    await expect.poll(() => state(page), { timeout: 150_000, intervals: [250] }).toBe('ended');
    const summary = tid(page, 'duel-summary');
    await expect(summary).toHaveAttribute('data-final', 'true');
    const result = await summary.getAttribute('data-result');
    expect(['ko', 'death', 'timeout']).toContain(result);
    await expect(tid(page, 'duel-status-overlay')).toHaveAttribute('data-state', 'ended');

    const length = await tid(page, 'duel-stat-length').getAttribute('data-value');
    expect(length).toMatch(/^\d+\.\d+s$/);
    expect(firstNumber(length)).toBeGreaterThan(1);
    expect(firstNumber(await tid(page, 'duel-stat-dealt').getAttribute('data-value'))).toBeGreaterThan(0);
    expect(Number.isFinite(firstNumber(await tid(page, 'duel-stat-taken').getAttribute('data-value')))).toBe(true);
    // the log holds the bot's landed hits and the final K.O. / death / time-out line
    const kinds = await page.locator('[data-testid="duel-log-entry"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-kind')));
    expect(kinds.length).toBeGreaterThan(1);
    expect(kinds[0]).toBe(result === 'ko' ? 'ko' : result === 'death' ? 'death' : 'info'); // newest first
    expect(kinds.some((k) => k === 'hit' || k === 'counter_hit' || k === 'punish')).toBe(true);
    if (result === 'ko') expect(firstNumber(await tid(page, 'duel-enemy-hp').getAttribute('data-value'))).toBe(0);

    // Reset goes back to an idle fight (the final report of the ended fight stays on screen)
    await tid(page, 'btn-duel-autoplay').click(); // autoplay off
    await expect(tid(page, 'btn-duel-autoplay')).toHaveAttribute('aria-pressed', 'false');
    await tid(page, 'btn-duel-reset').click();
    await expect.poll(() => state(page)).toBe('idle');
    await expect(tid(page, 'duel-log').locator('[data-testid="duel-log-entry"]')).toHaveCount(0);
    await expect(summary).toHaveAttribute('data-result', result!);
  });
});
