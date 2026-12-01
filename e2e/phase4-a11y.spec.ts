import type { Page } from '@playwright/test';
import { expect, test, tid } from './fixtures';
import { openLab, type LabSection } from './phase4-lab.helpers';

/*
 * Phase 4 accessibility smoke: one h1, keyboard navigation of the main tab list (roving tabindex,
 * manual activation), no visible unnamed button / unlabeled form control on any tab or Lab section,
 * and no horizontal page scroll at 1024×768.
 */

const TABS = ['studio', 'balance', 'combo', 'duel', 'export'] as const;
const LAB_SECTIONS: LabSection[] = ['conditions', 'dummy', 'duel', 'display', 'feel', 'ab', 'batch', 'checklist', 'baseline'];

/** Waits until the tab's panel rendered its feature root. */
async function gotoTab(page: Page, tab: (typeof TABS)[number]): Promise<void> {
  await tid(page, `tab-${tab}`).click();
  await expect(tid(page, `tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
  await expect(tid(page, `tab-panel-${tab}`)).toBeVisible();
  const root = { studio: 'studio-layout', balance: 'balance-sim', combo: 'combo-graph', duel: 'duel-arena', export: 'export-tab' }[tab];
  await expect(tid(page, root)).toBeVisible();
}

/**
 * Visible interactive controls without an accessible name (simplified accname: aria-labelledby,
 * aria-label, <label for> / wrapping <label>, text content (buttons), title, alt of a child image,
 * value of input buttons). Placeholder alone does not count.
 */
async function unnamedControls(page: Page, scope = 'body'): Promise<{ bad: string[]; total: number }> {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) return { bad: [`scope ${sel} missing`], total: 0 };
    const visible = (el: Element) => {
      if (!(el as HTMLElement).getClientRects().length) return false;
      if (el.closest('[aria-hidden="true"], [inert]')) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const nameOf = (el: Element): string => {
      const lb = el.getAttribute('aria-labelledby');
      if (lb) {
        const t = lb
          .split(/\s+/)
          .map((id) => document.getElementById(id))
          .filter(Boolean)
          .map((n) => text(n!))
          .join(' ')
          .trim();
        if (t) return t;
      }
      const al = el.getAttribute('aria-label')?.trim();
      if (al) return al;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') {
        const inp = el as HTMLInputElement;
        if (inp.labels && inp.labels.length) {
          const t = Array.from(inp.labels).map(text).join(' ').trim();
          if (t) return t;
        }
        if (tag === 'input' && ['button', 'submit', 'reset'].includes(inp.type) && inp.value) return inp.value;
      } else {
        const t = text(el);
        if (t) return t;
        const img = el.querySelector('img[alt]');
        if (img?.getAttribute('alt')) return img.getAttribute('alt')!;
      }
      return el.getAttribute('title')?.trim() ?? '';
    };
    const describe = (el: Element) => {
      const id = el.getAttribute('data-testid');
      const cls = (el.getAttribute('class') ?? '').split(/\s+/).slice(0, 3).join('.');
      let parent = el.parentElement;
      while (parent && !parent.getAttribute('data-testid')) parent = parent.parentElement;
      return `<${el.tagName.toLowerCase()}${id ? ` data-testid=${id}` : ''}${cls ? ` .${cls}` : ''}${(el as HTMLInputElement).type ? ` type=${(el as HTMLInputElement).type}` : ''}> in ${parent?.getAttribute('data-testid') ?? 'body'}`;
    };
    const sel2 = 'button, [role="button"], [role="switch"], [role="tab"], [role="checkbox"], [role="slider"], a[href], input:not([type="hidden"]), select, textarea';
    const all = Array.from(root.querySelectorAll(sel2)).filter(visible);
    return { bad: all.filter((el) => !nameOf(el)).map(describe), total: all.length };
  }, scope);
}

async function hasHorizontalScroll(page: Page): Promise<{ scrollWidth: number; clientWidth: number }> {
  return page.evaluate(() => {
    const s = document.scrollingElement as HTMLElement;
    return { scrollWidth: s.scrollWidth, clientWidth: s.clientWidth };
  });
}

test.describe('Phase 4 accessibility smoke', () => {
  test('exactly one h1 on every tab', async ({ studio: page }) => {
    for (const tab of TABS) {
      await gotoTab(page, tab);
      await expect(page.locator('h1'), `h1 count on ${tab}`).toHaveCount(1);
    }
  });

  test('main tab list: arrow keys / Home / End move focus (roving tabindex), Enter / Space activate', async ({ studio: page }) => {
    const tablist = page.getByRole('tablist', { name: 'Main tabs' });
    await expect(tablist).toBeVisible();
    await expect(tablist.getByRole('tab')).toHaveCount(TABS.length);
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
    const tabStops = () => tablist.getByRole('tab').evaluateAll((els) => els.filter((e) => e.getAttribute('tabindex') === '0').map((e) => e.getAttribute('data-testid')));

    // only the selected tab is in the Tab order
    expect(await tabStops()).toEqual(['tab-studio']);
    await tid(page, 'tab-studio').focus();
    await expect(tid(page, 'tab-studio')).toHaveAttribute('aria-selected', 'true');
    await expect(tid(page, 'tab-studio')).toHaveAttribute('aria-controls', 'main-tabpanel-studio');
    await expect(page.locator('#main-tabpanel-studio')).toHaveAttribute('role', 'tabpanel');
    await expect(page.locator('#main-tabpanel-studio')).toHaveAttribute('aria-labelledby', 'main-tab-studio');

    // arrows move focus only (manual activation)
    await page.keyboard.press('ArrowRight');
    expect(await focused()).toBe('tab-balance');
    expect(await tabStops()).toEqual(['tab-balance']);
    await expect(tid(page, 'tab-studio')).toHaveAttribute('aria-selected', 'true');
    await expect(tid(page, 'tab-panel-studio')).toBeVisible();
    // Enter activates
    await page.keyboard.press('Enter');
    await expect(tid(page, 'tab-balance')).toHaveAttribute('aria-selected', 'true');
    await expect(tid(page, 'tab-panel-balance')).toBeVisible();
    await expect(tid(page, 'balance-sim')).toBeVisible();
    await expect(tid(page, 'tab-studio')).toHaveAttribute('aria-selected', 'false');

    // End / Home / wrap-around
    await tid(page, 'tab-balance').focus();
    await page.keyboard.press('End');
    expect(await focused()).toBe('tab-export');
    await page.keyboard.press('ArrowRight');
    expect(await focused()).toBe('tab-studio');
    await page.keyboard.press('ArrowLeft');
    expect(await focused()).toBe('tab-export');
    await page.keyboard.press('Home');
    expect(await focused()).toBe('tab-studio');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect(await focused()).toBe('tab-combo');
    // Space activates too
    await page.keyboard.press(' ');
    await expect(tid(page, 'tab-combo')).toHaveAttribute('aria-selected', 'true');
    await expect(tid(page, 'combo-graph')).toBeVisible();
    await expect(tid(page, 'tab-balance')).toHaveAttribute('aria-selected', 'false');
    // leaving the list restores the roving stop to the selected tab
    await page.keyboard.press('ArrowRight');
    expect(await focused()).toBe('tab-duel');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect.poll(tabStops).toEqual(['tab-combo']);
  });

  test('no visible unnamed buttons or unlabeled form controls on any tab or Lab section', async ({ studio: page }) => {
    for (const tab of TABS) {
      await gotoTab(page, tab);
      const { bad, total } = await unnamedControls(page);
      expect(total, `controls scanned on the ${tab} tab`).toBeGreaterThan(15);
      expect(bad, `unnamed controls on the ${tab} tab:\n${bad.join('\n')}`).toEqual([]);
    }
    await gotoTab(page, 'studio');
    for (const section of LAB_SECTIONS) {
      await openLab(page, section);
      const { bad, total } = await unnamedControls(page, '[data-testid="lab-drawer"]');
      expect(total, `controls scanned in the Lab "${section}" section`).toBeGreaterThan(9);
      expect(bad, `unnamed controls in the Lab "${section}" section:\n${bad.join('\n')}`).toEqual([]);
    }
  });

  test('no horizontal page scroll at 1024×768 on any tab (and with the Lab open)', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/');
    await expect(tid(page, 'studio-layout')).toBeVisible();
    for (const tab of TABS) {
      await gotoTab(page, tab);
      const m = await hasHorizontalScroll(page);
      expect(m.scrollWidth, `${tab}: page scrollWidth ${m.scrollWidth} > clientWidth ${m.clientWidth}`).toBeLessThanOrEqual(m.clientWidth);
    }
    await gotoTab(page, 'studio');
    await openLab(page, 'checklist');
    const m = await hasHorizontalScroll(page);
    expect(m.scrollWidth, `Lab open: page scrollWidth ${m.scrollWidth} > clientWidth ${m.clientWidth}`).toBeLessThanOrEqual(m.clientWidth);
  });
});
