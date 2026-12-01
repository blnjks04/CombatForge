import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildFixtureGlb } from '../src/lib/motion/testGlb';
import { expect, test, tid } from './fixtures';
import { addFreshMove } from './phase3.helpers';
import { loadPreset, openTab } from './phase4-c.helpers';
import { openLab } from './phase4-lab.helpers';

/*
 * Phase 5 screens a person uses to see the numbers the AI agent saw over MCP: the Feel Lab's Baseline tab with the
 * pipeline gate, the Export tab's Engine check panel (a real UE 5.7 recording from unreal/Fixtures), and the root
 * motion editor's "From clip" extraction from a loaded GLB.
 */

const FIXTURE_TRACE = path.resolve('unreal/Fixtures/feel_showcase/chain_hit.cftrace.jsonl');

test.describe('Phase 5 pipeline screens', () => {
  test('Lab Baseline tab: verdict, metric table and the gate with numbers; an intensity edit re-evaluates, undo restores', async ({ studio: page }) => {
    await loadPreset(page, 'feel_showcase', 'Feel Showcase');
    await openLab(page, 'baseline');

    await expect(tid(page, 'lab-baseline-verdict')).toHaveAttribute('data-verdict', /^(pass|fail|incomplete|n\/a|na)$/);
    const counts = tid(page, 'lab-baseline-counts');
    await expect(counts).toHaveText(/pass \d+ · fail \d+ · missing \d+ · n\/a \d+ — default_medium ×1 \/ tempo ×1/);
    expect(await tid(page, 'lab-baseline-row').count()).toBeGreaterThan(5);

    // the gate: three criteria with counts, the current exportId, one engine unit per route (never verified here)
    const gate = tid(page, 'lab-gate');
    await expect(gate).toBeVisible();
    await expect(tid(page, 'lab-gate-criterion')).toHaveCount(3);
    await expect(tid(page, 'lab-gate-baseline-counts')).toHaveText(/moves \d+\/\d+ · routes \d+\/\d+ · fail \d+ · missing \d+/);
    await expect(tid(page, 'lab-gate-rules-counts')).toHaveText(/validator \d+\/\d+\/\d+ · checklist \d+\/\d+\/\d+ · violations \d+/);
    await expect(tid(page, 'lab-gate-export-id')).toHaveText(/exportId cf1-[0-9a-f]{16}/);
    expect(await tid(page, 'lab-gate-unit').count()).toBeGreaterThan(0);
    for (const u of await tid(page, 'lab-gate-unit').all()) await expect(u).toHaveAttribute('data-status', 'not_run');
    await expect(gate).toHaveAttribute('data-done', 'false');

    // one edit: intensity ×1.5 re-evaluates the move and the gate; one undo restores
    await tid(page, 'lab-baseline-intensity').selectOption('1.5');
    await expect(counts).toHaveText(/×1\.5 \/ tempo ×1/);
    await expect(tid(page, 'lab-gate-baseline-counts')).toContainText('×1.5');
    await tid(page, 'btn-undo').click();
    await expect(counts).toHaveText(/default_medium ×1 \/ tempo ×1/);
  });

  test('Engine check: expects the project exportId; a real UE 5.7 recording passes; another expected exportId reports stale data', async ({ studio: page }) => {
    await loadPreset(page, 'feel_showcase', 'Feel Showcase');
    await openTab(page, 'export');
    await expect(tid(page, 'enginecheck-empty')).toBeVisible();

    // the expected exportId is the current project's (what pipeline_gate expects) = the recording's header
    const header = JSON.parse((await readFile(FIXTURE_TRACE, 'utf8')).split('\n')[0]);
    await expect(tid(page, 'enginecheck-export-id')).toHaveValue(header.exportId);
    await tid(page, 'enginecheck-file').setInputFiles(FIXTURE_TRACE);
    const headline = tid(page, 'enginecheck-headline');
    await expect(headline).toHaveAttribute('data-ok', 'true');
    await expect(headline).toContainText('PASS');
    const summary = tid(page, 'enginecheck-summary');
    await expect(summary).toHaveText(/\d+ executions · rules \d+\/\d+ · contacts 0 diff · 0 errors/);
    const m = /rules (\d+)\/(\d+)/.exec((await summary.textContent()) ?? '');
    expect(m && Number(m[1])).toBe(m && Number(m[2]));
    expect(Number(m![2])).toBeGreaterThan(10);

    // one edit: expecting another export id = the engine ran other data
    await tid(page, 'enginecheck-export-id').fill('cf1-0000000000000000');
    await expect(headline).toHaveAttribute('data-ok', 'false');
    await expect(page.locator('[data-testid="enginecheck-finding"][data-code="stale_export"]')).toBeVisible();
    await tid(page, 'enginecheck-export-id').fill(header.exportId);
    await expect(headline).toHaveAttribute('data-ok', 'true');
  });

  test('root motion "From clip": a loaded GLB clip is extracted into segments with a fit error; one undo removes them', async ({ studio: page }) => {
    await addFreshMove(page);
    const items = page.locator('[data-testid^="rootmotion-item-"]');
    await expect(items).toHaveCount(0);
    await expect(tid(page, 'btn-extract-rootmotion')).toBeDisabled();

    const glbPath = test.info().outputPath('motion_fixture.glb');
    await writeFile(glbPath, Buffer.from(buildFixtureGlb({ texture: false })));
    await tid(page, 'viewport-model-input').setInputFiles(glbPath);
    await expect(tid(page, 'viewport-model-status')).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
    await tid(page, 'viewport-clip-select').selectOption('StepTurn');
    // the extraction keeps the move's length: 60 frames cover the whole clip (the template move has 40)
    await tid(page, 'input-total-frames').fill('60');
    await tid(page, 'input-total-frames').press('Enter');
    await expect(tid(page, 'input-total-frames')).toHaveValue('60');

    const btn = tid(page, 'btn-extract-rootmotion');
    await btn.scrollIntoViewIfNeeded();
    await expect(btn).toBeEnabled();
    await btn.click();
    await expect(tid(page, 'rootmotion-extract-fit')).toHaveText(/±\d+\.\d cm · \d+\.\d°/);
    expect(await items.count()).toBeGreaterThanOrEqual(2);
    // StepTurn turns 90° to the right in total (STEP_TURN_TRUTH)
    await expect(tid(page, 'rootmotion-total-yaw')).toHaveText(/\+(89|90|91)\.\d°/);

    await tid(page, 'btn-undo').click();
    await expect(items).toHaveCount(0);
  });
});
