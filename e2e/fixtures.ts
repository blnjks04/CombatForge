import { test as base, expect, type Locator, type Page } from '@playwright/test';

/**
 * Shared E2E fixtures.
 *
 * Every test automatically collects `pageerror` events and `console.error` messages for its whole
 * duration and fails if any were seen. Known benign GPU / WebGL driver chatter from headless Chromium
 * (SwiftShader) is ignored; those are reported as warnings by the browser anyway, the filter only
 * protects against drivers that log them at error level.
 */
const BENIGN = [
  /GPU stall due to ReadPixels/i,
  /WebGL.*(performance|warning)/i,
  /\[\.WebGL-[^\]]+\]/i,
  /Automatic fallback to software WebGL/i,
  /swiftshader/i,
  // Chromium logs a failed favicon fetch as a console error on some versions
  /favicon\.ico/i,
];

export interface ErrorLog {
  errors: string[];
}

export const test = base.extend<{ errorLog: ErrorLog; studio: Page }>({
  errorLog: [
    async ({ page }, use, testInfo) => {
      const log: ErrorLog = { errors: [] };
      page.on('pageerror', (e) => log.errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const text = m.text();
        if (BENIGN.some((re) => re.test(text))) return;
        log.errors.push(`console.error: ${text}`);
      });
      await use(log);
      if (log.errors.length) await testInfo.attach('runtime-errors', { body: log.errors.join('\n'), contentType: 'text/plain' });
      expect(log.errors, 'runtime errors (pageerror / console.error) during the test').toEqual([]);
    },
    { auto: true },
  ],
  /** The app booted on the default preset with the Studio tab ready. */
  studio: async ({ page }, use) => {
    await page.goto('/');
    await expect(page.getByTestId('studio-layout')).toBeVisible();
    await expect(page.getByTestId('timeline-panel')).toBeVisible();
    await use(page);
  },
});

export { expect };

export const tid = (page: Page, id: string): Locator => page.getByTestId(id);

/** Reads an integer data attribute. */
export async function intAttr(loc: Locator, name: string): Promise<number> {
  const v = await loc.getAttribute(name);
  return Number(v);
}

/** Current playhead frame from the transport bar. */
export const currentFrame = (page: Page) => intAttr(tid(page, 'frame-counter'), 'data-frame');

/** Selects a move (switching weapon first when needed) and waits until the timeline shows it. */
export async function selectMove(page: Page, weaponId: string, moveId: string, moveName: string): Promise<void> {
  await tid(page, `weapon-item-${weaponId}`).click();
  await tid(page, `move-item-${moveId}`).click();
  await expect(tid(page, 'input-move-name')).toHaveValue(moveName);
}

/** Moves keyboard focus away from form controls so global hotkeys apply. */
export async function blurActive(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
}

/** Parses the first number in a text (handles "1,234.5"). */
export function firstNumber(text: string | null): number {
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(text ?? '');
  return m ? Number(m[0].replace(/,/g, '')) : Number.NaN;
}
