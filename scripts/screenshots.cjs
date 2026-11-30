/*
 * README screenshot generator (Phase 3).
 *
 *   node scripts/screenshots.cjs <baseUrl> [outDir=docs/screenshots] [only=comma list]
 *
 * Run it against a production preview on a free port, e.g.
 *   npm run build
 *   npx vite preview --port 5306 --strictPort --bypass-lock
 *   node scripts/screenshots.cjs http://localhost:5306
 * (--bypass-lock: Vite 8 allows one preview per project otherwise, which would block Playwright's :4173.)
 *
 * Shots (1600x960, default preset, fresh browser context each):
 *   studio             Studio with the Root Motion / Feedback Cues tracks visible, mid-move
 *   studio-glb         sample GLB rig loaded, hitbox selected with the translate gizmo
 *   balance, combo, export
 *   export-ue5-python  Export tab, UE5 target, import_combatforge.py preview
 *   duel               Duel Arena mid-fight (autoplay, enemy attack telegraphed)
 *   duel-summary       Duel Arena after a 4x autoplay fight (final telemetry)
 *   shortcuts          the keyboard shortcut dialog (?)
 * Prints console errors / page errors per shot as JSON; exit code 1 when a shot fails.
 */
const path = require('path');
const { createRequire } = require('module');
const req = createRequire(path.join(__dirname, '..', 'package.json'));
const { chromium } = req('@playwright/test');

const VIEWPORT = { width: 1600, height: 960 };
const tid = (page, id) => page.locator(`[data-testid="${id}"]`);

async function boot(page, base, name) {
  if (name.startsWith('studio')) {
    // a taller timeline so the window tracks and the Motion & Feel rows fit on screen
    await page.addInitScript(() => localStorage.setItem('combatforge3d.studioLayout.v1', JSON.stringify({ left: 264, right: 344, timeline: 420 })));
  }
  await page.goto(base);
  await tid(page, 'studio-layout').waitFor();
  await page.waitForTimeout(1200);
}

async function blur(page) {
  await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
}

async function setFrame(page, frame) {
  await tid(page, 'btn-first-frame').click();
  await blur(page);
  for (let i = 0; i < frame; i++) await page.keyboard.press('Period');
}

const SHOTS = {
  async studio(page) {
    // Katana "Dash Slash": forward lunge root motion + feedback cues (added here if the preset has none)
    await tid(page, 'weapon-item-wpn_katana').click();
    await tid(page, 'move-item-mv_kt_dash').click();
    await page.waitForTimeout(300);
    const rm = tid(page, 'timeline-track-root_motion');
    if ((await rm.locator('[data-tl-block]').count()) === 0) {
      await tid(page, 'btn-add-rootmotion').click();
    }
    const ac = await tid(page, 'timeline-track-active').locator('[data-tl-block]').first();
    const s = Number(await ac.getAttribute('data-start'));
    const e = Number(await ac.getAttribute('data-end'));
    const ppf = (await ac.boundingBox()).width / (e - s + 1);
    const cues = tid(page, 'timeline-track-cues');
    await cues.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'start' }));
    await page.evaluate(() => document.querySelectorAll('*').forEach((el) => el.scrollLeft && (el.scrollLeft = 0)));
    if ((await cues.locator('[data-tl-block]').count()) === 0) {
      const tb = await cues.boundingBox();
      await page.mouse.click(tb.x + (s - 4 + 0.5) * ppf, tb.y + tb.height / 2);
      await tid(page, 'select-new-cue-type').selectOption('camera_shake');
      await page.mouse.click(tb.x + (s + 1 + 0.5) * ppf, tb.y + tb.height / 2);
    }
    await tid(page, 'camera-preset-side').click();
    await setFrame(page, s + 2);
    await page.waitForTimeout(1200);
  },

  async 'studio-glb'(page) {
    await tid(page, 'btn-load-sample-rig').click();
    await page.waitForSelector('[data-testid="viewport-model-status"][data-status="ready"]', { timeout: 15000 });
    await tid(page, 'viewport-clip-select').selectOption('Slash');
    const item = page.locator('[data-testid^="hitbox-item-"]').first();
    await item.click();
    await blur(page);
    await page.keyboard.press('w');
    await tid(page, 'camera-preset-front').click();
    await setFrame(page, 22);
    await page.waitForTimeout(1500);
  },

  async balance(page) {
    await tid(page, 'tab-balance').click();
    await page.waitForTimeout(1500);
  },

  async combo(page) {
    await tid(page, 'tab-combo').click();
    await page.waitForTimeout(1500);
  },

  async export(page) {
    await tid(page, 'tab-export').click();
    await tid(page, 'export-target-ue5').click();
    await tid(page, 'export-file-tab-0').click();
    await page.waitForTimeout(800);
  },

  async 'export-ue5-python'(page) {
    await tid(page, 'tab-export').click();
    await tid(page, 'export-target-ue5').click();
    await page.click('[data-testid^="export-file-tab-"][data-filename$="import_combatforge.py"]');
    await page.waitForTimeout(800);
  },

  async duel(page) {
    await tid(page, 'tab-duel').click();
    await tid(page, 'duel-enemy-select').selectOption('enm_world_boss');
    await tid(page, 'duel-weapon-select').selectOption('wpn_greatsword');
    await tid(page, 'btn-duel-autoplay').click();
    // let the fight develop, then catch an attack while it is telegraphed
    await page.waitForTimeout(6000);
    const t0 = Date.now();
    while (Date.now() - t0 < 20000) {
      const phase = await tid(page, 'duel-telegraph').getAttribute('data-phase');
      if (phase === 'telegraph') break;
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(150);
  },

  async 'duel-summary'(page) {
    await tid(page, 'tab-duel').click();
    await tid(page, 'duel-enemy-select').selectOption('enm_shield_knight');
    await tid(page, 'duel-weapon-select').selectOption('wpn_katana');
    await tid(page, 'duel-speed-4').click();
    await tid(page, 'btn-duel-autoplay').click();
    await page.waitForSelector('[data-testid="duel-arena"][data-state="ended"]', { timeout: 180000 });
    await page.waitForTimeout(800);
  },

  async shortcuts(page) {
    await blur(page);
    await page.keyboard.press('Shift+Slash');
    await tid(page, 'shortcut-help').waitFor();
    await page.waitForTimeout(400);
  },
};

(async () => {
  const [base, outArg, onlyArg] = process.argv.slice(2);
  if (!base) {
    console.error('usage: node scripts/screenshots.cjs <baseUrl> [outDir=docs/screenshots] [only=comma list]');
    process.exit(2);
  }
  const outDir = path.resolve(outArg || path.join(__dirname, '..', 'docs', 'screenshots'));
  const only = onlyArg ? onlyArg.split(',') : Object.keys(SHOTS);
  const browser = await chromium.launch();
  const report = {};
  let failed = false;
  for (const name of only) {
    const shot = SHOTS[name];
    if (!shot) {
      console.error(`unknown shot: ${name}`);
      failed = true;
      continue;
    }
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(`console.error: ${m.text()}`));
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    try {
      await boot(page, base, name);
      await shot(page);
      const file = path.join(outDir, `${name}.png`);
      await page.screenshot({ path: file });
      report[name] = { file, errors };
    } catch (e) {
      failed = true;
      report[name] = { error: String(e && e.message ? e.message : e), errors };
    }
    await context.close();
  }
  await browser.close();
  console.log(JSON.stringify(report, null, 1));
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
