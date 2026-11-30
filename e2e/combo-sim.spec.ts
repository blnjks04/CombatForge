import { expect, firstNumber, test, tid } from './fixtures';

const GREATSWORD_MOVES = ['mv_gs_l1', 'mv_gs_l2', 'mv_gs_l3', 'mv_gs_heavy', 'mv_gs_jump', 'mv_gs_roll', 'mv_gs_roll_atk'];

test.describe('combo graph', () => {
  test('renders the active weapon graph, route totals and route switching', async ({ studio: page }) => {
    await tid(page, 'tab-combo').click();
    await expect(tid(page, 'combo-graph')).toBeVisible();
    for (const id of GREATSWORD_MOVES) await expect(tid(page, `combo-node-${id}`)).toBeVisible();
    await expect(page.locator('[data-testid^="combo-node-mv_kt_"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="combo-edge-"]').first()).toBeAttached();

    await expect(tid(page, 'route-summary')).toBeVisible();
    await expect(tid(page, 'route-select')).toHaveValue('rt_gs_light');
    const dmg = async () => firstNumber(await tid(page, 'route-total-damage').textContent());
    const light = await dmg();
    expect(light).toBeGreaterThan(0);
    for (const id of ['route-total-time', 'route-total-stamina', 'route-total-poise']) {
      expect(firstNumber(await tid(page, id).textContent())).toBeGreaterThan(0);
    }
    // Light 1-2-3 stamina = 22 + 26 + 32
    expect(firstNumber(await tid(page, 'route-total-stamina').textContent())).toBe(80);
    await expect(tid(page, 'route-validity')).not.toHaveAttribute('data-valid', 'false');

    await tid(page, 'route-select').selectOption('rt_gs_heavy');
    await expect(tid(page, 'route-select')).toHaveValue('rt_gs_heavy');
    await expect.poll(dmg).not.toBe(light);
    expect(firstNumber(await tid(page, 'route-total-stamina').textContent())).toBe(22 + 26 + 42);

    // switching weapon in the list shows that weapon's graph
    await tid(page, 'tab-studio').click();
    await tid(page, 'weapon-item-wpn_katana').click();
    await tid(page, 'tab-combo').click();
    await expect(tid(page, 'combo-node-mv_kt_iaido')).toBeVisible();
    await expect(tid(page, 'route-select')).toHaveValue('rt_kt_light');
  });
});

test.describe('balance sim', () => {
  test('KPIs show numbers, enemy edits change TTK, charts render', async ({ studio: page }) => {
    await tid(page, 'tab-balance').click();
    await expect(tid(page, 'balance-sim')).toBeVisible();
    await expect(tid(page, 'enemy-panel')).toBeVisible();
    const val = async (id: string) => Number(await tid(page, id).getAttribute('data-value'));
    await expect.poll(() => val('sim-dps')).toBeGreaterThan(0);
    for (const id of ['sim-dps', 'sim-ttk', 'sim-dodge-safety']) {
      expect(firstNumber(await tid(page, `${id}-value`).textContent())).toBeGreaterThan(0);
    }
    await expect(tid(page, 'sim-stamina-out')).toBeVisible();
    await expect(tid(page, 'sim-poise-break')).toBeVisible();

    const ttk0 = await val('sim-ttk');
    expect(ttk0).toBeGreaterThan(0);
    // typing a much larger HP raises the time to kill
    await tid(page, 'enemy-maxHp').fill('2000');
    await expect.poll(() => val('sim-ttk')).toBeGreaterThan(ttk0);
    const ttk1 = await val('sim-ttk');
    // the defense slider (keyboard End = max) lowers DPS / raises TTK further
    const dps1 = await val('sim-dps');
    await tid(page, 'enemy-defense-slider').focus();
    await page.keyboard.press('End');
    await expect.poll(() => val('sim-dps')).toBeLessThan(dps1);
    // either the enemy now survives the whole sim (∞) or it takes longer to kill
    if ((await tid(page, 'sim-ttk-value').textContent()) !== '∞') expect(await val('sim-ttk')).toBeGreaterThan(ttk1);

    // charts
    const compare = tid(page, 'chart-weapon-compare');
    await expect(compare).toBeVisible();
    await expect(compare.locator('.recharts-bar-rectangle').first()).toBeVisible();
    expect(await compare.locator('.recharts-bar-rectangle').count()).toBeGreaterThanOrEqual(3);
    await expect(tid(page, 'chart-timeline').locator('svg').first()).toBeVisible();
    await expect(tid(page, 'chart-scaling').locator('svg').first()).toBeVisible();

    // enemy edits are undoable from the sim tab
    // Ctrl+Z works while the slider keeps focus (sliders have no native text undo)
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => val('sim-dps')).toBe(dps1);
  });
});
