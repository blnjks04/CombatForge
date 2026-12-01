import { expect, selectMove, test, tid } from './fixtures';
import { loadPreset, openTab } from './phase4-c.helpers';

/*
 * Phase 4 Balance Sim / Combo Graph / Validator on the Feel Showcase preset (authored hitstop,
 * hit reactions and conditional links): real DPS next to the legacy DPS, link classification chips
 * (TRUE COMBO, GAP, HIT ONLY, the neutral MOVE link of a dodge → attack step) and the v3 validator.
 */

const num = async (loc: ReturnType<typeof tid>) => Number(await loc.getAttribute('data-value'));

test.describe('Phase 4 Balance Sim, routes and validator', () => {
  test('Balance Sim: Real DPS (hitstop counted) sits next to the legacy DPS and is lower', async ({ studio: page }) => {
    await loadPreset(page, 'feel_showcase', 'Feel Showcase');
    await openTab(page, 'balance');
    await expect(tid(page, 'sim-weapon-select')).toHaveValue('wpn_fs_longsword');
    await tid(page, 'sim-route-select').selectOption('rt_fs_chain');
    await expect(tid(page, 'sim-count-hitstop')).toBeChecked();

    const dps = tid(page, 'sim-dps');
    const real = tid(page, 'sim-real-dps');
    await expect(dps).toBeVisible();
    await expect(real).toBeVisible();
    await expect(real).toHaveAttribute('data-value', /\d/);
    const legacy = await num(dps);
    const realDps = await num(real);
    expect(legacy).toBeGreaterThan(0);
    expect(realDps).toBeGreaterThan(0);
    // every showcase hit holds the attacker (4f … 18f): real time is longer, so real DPS is lower
    expect(realDps).toBeLessThan(legacy);
    await expect(real).toContainText(/vs [\d,.]+ without hitstop/);
    // hitstop cost = 1 − real / legacy
    const cost = await num(tid(page, 'sim-hitstop-cost'));
    expect(cost).toBeCloseTo(1 - realDps / legacy, 2);

    // not counting hitstop: the Real DPS card is the legacy number again
    await tid(page, 'sim-count-hitstop').uncheck();
    await expect(tid(page, 'sim-hitstop-cost')).toHaveAttribute('data-value', '');
    await expect.poll(() => num(real)).toBeCloseTo(legacy, 2);
    expect(await num(dps)).toBe(legacy);
  });

  test('route classification: MOVE link for dodge → attack, TRUE COMBO and GAP chips (Sim + Combo Graph)', async ({ studio: page }) => {
    await loadPreset(page, 'feel_showcase', 'Feel Showcase');

    // Balance Sim route steps: Quickstep → Lunge (movement link) → Light 2 → Light 3 (true combos) → loop
    await openTab(page, 'balance');
    await tid(page, 'sim-route-select').selectOption('rt_fs_step');
    await expect(tid(page, 'sim-route-step-0')).toHaveAttribute('data-kind', 'no_hit');
    await expect(tid(page, 'sim-route-step-0')).toContainText('MOVE');
    await expect(tid(page, 'sim-route-step-1')).toHaveAttribute('data-kind', 'true_combo');
    await expect(tid(page, 'sim-route-step-2')).toHaveAttribute('data-kind', 'true_combo');
    await expect(tid(page, 'sim-route-step-3')).toHaveAttribute('data-kind', 'loop');
    // the neutral MOVE step does not break the guaranteed chain after it
    await expect(tid(page, 'sim-route-steps')).toHaveAttribute('data-true-combos', '2');
    await expect(tid(page, 'sim-route-steps')).toHaveAttribute('data-gaps', '0');

    // Combo Graph route panel: same classification on the route steps
    await openTab(page, 'combo');
    await tid(page, 'route-select').selectOption('rt_fs_step');
    await expect(tid(page, 'route-link-class-0')).toHaveAttribute('data-kind', 'no_hit');
    await expect(tid(page, 'route-link-class-0')).toHaveText('MOVE LINK');
    await expect(tid(page, 'route-link-class-1')).toHaveAttribute('data-kind', 'true_combo');
    await expect(tid(page, 'route-link-class-1')).toContainText('TRUE COMBO');
    await expect(tid(page, 'route-row-class-0')).toHaveText('MOVE');

    // the main chain: Light 1 → 2 is an on_hit-gated true combo (needs a hit)
    await tid(page, 'route-select').selectOption('rt_fs_chain');
    await expect(tid(page, 'route-link-class-0')).toHaveAttribute('data-kind', 'true_combo');
    await expect(tid(page, 'route-link-class-0')).toContainText('HIT ONLY');
    await expect(tid(page, 'route-row-class-0')).toHaveText('TRUE · HIT');

    // build Light 1 → Heavy Cleaver through the route editor: a deliberate GAP (a read, not a combo)
    for (const i of [3, 2, 1]) await tid(page, `btn-route-remove-step-${i}`).click();
    await expect(tid(page, 'route-steps').locator('[data-testid^="route-step-"]')).toHaveCount(1);
    await tid(page, 'route-next-step').selectOption('mv_fs_heavy');
    await tid(page, 'btn-route-append').click();
    await expect(tid(page, 'route-steps').locator('[data-testid^="route-step-"]')).toHaveCount(2);
    await expect(tid(page, 'route-link-class-0')).toHaveAttribute('data-kind', 'link_gap');
    await expect(tid(page, 'route-link-class-0')).toContainText(/GAP \d+f/);
    await expect(tid(page, 'route-row-class-0')).toHaveText(/^GAP \d+f/);
  });

  test('validator: the showcase is clean; a v3 mistake is reported and its row navigates to the cue', async ({ studio: page }) => {
    await loadPreset(page, 'feel_showcase', 'Feel Showcase');
    await openTab(page, 'export');
    await expect(tid(page, 'validator-success')).toBeVisible();
    const summary = tid(page, 'validator-summary');
    await expect(summary).toHaveAttribute('data-errors', '0');
    await expect(summary).toHaveAttribute('data-warnings', '0');
    await expect(summary).toHaveAttribute('data-infos', '0');
    await expect(tid(page, 'validator-issue')).toHaveCount(0);

    // author an impact SFX cue on a frame trigger (it would also play on a whiff) on Light 1
    await openTab(page, 'studio');
    await selectMove(page, 'wpn_fs_longsword', 'mv_fs_l1', 'Light 1');
    const editor = tid(page, 'cue-editor');
    if ((await editor.getAttribute('data-open')) !== 'true') await tid(page, 'cue-editor-header').click();
    const before = await page.locator('[data-testid^="cue-item-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    await tid(page, 'select-new-cue-type').selectOption('sfx_impact');
    await tid(page, 'btn-add-cue').click();
    await expect(page.locator('[data-testid^="cue-item-"]')).toHaveCount(before.length + 1);
    const after = await page.locator('[data-testid^="cue-item-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    const cueTestId = after.find((id) => !before.includes(id))!;
    await expect(tid(page, cueTestId)).toHaveAttribute('data-trigger', 'frame');
    // leave the move so the navigation has something to do
    await selectMove(page, 'wpn_fs_longsword', 'mv_fs_l2', 'Light 2');

    await openTab(page, 'export');
    const issue = page.locator('[data-testid="validator-issue"][data-code="IMPACT_CUE_ON_WHIFF"]');
    await expect(issue).toHaveCount(1);
    await expect(issue).toHaveAttribute('data-move-id', 'mv_fs_l1');
    await expect(issue).toHaveAttribute('data-severity', 'warning');
    await expect(summary).toHaveAttribute('data-warnings', '1');
    await expect(summary).toHaveAttribute('data-errors', '0');

    await issue.click();
    await expect(tid(page, 'tab-panel-studio')).toBeVisible();
    await expect(tid(page, 'input-move-name')).toHaveValue('Light 1');
    await expect(tid(page, cueTestId)).toHaveAttribute('aria-selected', 'true');

    // fixing it (trigger → on_hit) clears the issue again
    const cueId = cueTestId.replace('cue-item-', '');
    await tid(page, `cue-trigger-${cueId}`).selectOption('on_hit');
    await expect(tid(page, cueTestId)).toHaveAttribute('data-trigger', 'on_hit');
    await openTab(page, 'export');
    await expect(tid(page, 'validator-success')).toBeVisible();
  });
});
