/*
 * Headless smoke screenshot helper.
 *
 *   node scripts/smoke.cjs <baseUrl> <outPrefix> [tabs=studio] [waitMs=1200]
 *
 * tabs: comma list of studio,balance,combo,export. For each tab it clicks
 * [data-testid="tab-<tab>"], waits, and saves <outPrefix>-<tab>.png.
 * Prints console errors/warnings and page errors as JSON. Exit code 0 always
 * unless navigation fails. Use an absolute outPrefix inside your scratchpad.
 */
const path = require('path');
const { createRequire } = require('module');
const req = createRequire(path.join(__dirname, '..', 'package.json'));
const { chromium } = req('@playwright/test');

(async () => {
  const [url, out, tabsArg = 'studio', waitArg = '1200'] = process.argv.slice(2);
  if (!url || !out) {
    console.error('usage: node scripts/smoke.cjs <baseUrl> <outPrefix> [tabs] [waitMs]');
    process.exit(2);
  }
  const wait = Number(waitArg) || 1200;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(url);
  await page.waitForTimeout(wait);
  for (const t of tabsArg.split(',')) {
    await page.click(`[data-testid="tab-${t}"]`);
    await page.waitForTimeout(wait);
    await page.screenshot({ path: `${out}-${t}.png` });
  }
  console.log(JSON.stringify({ errors }, null, 1));
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
