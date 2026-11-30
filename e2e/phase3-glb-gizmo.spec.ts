import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { PerspectiveCamera, Vector3 } from 'three';
import { buildSampleGlb } from '../src/features/viewport3d/sampleRig';
import { blurActive, expect, test, tid } from './fixtures';
import { addFreshMove, numValue } from './phase3.helpers';

/*
 * GLB import (file input with the app's own sample rig, and the sample-rig button), rig mode,
 * clip selection; hitbox gizmo W/E/R modes and "one gizmo drag = one undo step".
 */

const FRONT = { position: [-3.5, 1.7, 5.5] as const, target: [0, 0.95, 0.8] as const, fov: 40 };

/** Projects a character-root-space point through the 'front' camera preset into page pixels. */
async function projectFront(page: Page, p: [number, number, number]): Promise<{ x: number; y: number }> {
  const box = (await tid(page, 'viewport3d').locator('canvas').boundingBox())!;
  const cam = new PerspectiveCamera(FRONT.fov, box.width / box.height, 0.05, 120);
  cam.position.set(...FRONT.position);
  cam.lookAt(new Vector3(...FRONT.target));
  cam.updateMatrixWorld();
  const v = new Vector3(...p).project(cam);
  return { x: box.x + ((v.x + 1) / 2) * box.width, y: box.y + ((1 - v.y) / 2) * box.height };
}

async function hitboxPos(page: Page): Promise<[number, number, number]> {
  return [await numValue(tid(page, 'input-hitbox-pos-x')), await numValue(tid(page, 'input-hitbox-pos-y')), await numValue(tid(page, 'input-hitbox-pos-z'))];
}

test.describe('GLB rig import & hitbox gizmo', () => {
  test('a GLB file upload switches to the custom rig with its clips; unload / sample-rig button', async ({ studio: page }) => {
    const glbPath = test.info().outputPath('sample_rig.glb');
    await writeFile(glbPath, Buffer.from(buildSampleGlb()));

    await expect(tid(page, 'viewport-rig-mode')).toHaveAttribute('data-mode', 'procedural');
    await expect(tid(page, 'viewport-rig-mode')).toBeDisabled();
    await tid(page, 'viewport-model-input').setInputFiles(glbPath);
    await expect(tid(page, 'viewport-model-status')).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
    await expect(tid(page, 'viewport-model-status')).toContainText('sample_rig.glb');
    await expect(page.locator('[data-testid="toast-success"]').filter({ hasText: 'sample_rig.glb' }).last()).toBeVisible();
    await expect(tid(page, 'viewport-rig-mode')).toHaveAttribute('data-mode', 'custom');

    // clips: bind pose + Slash + Idle; selecting one syncs it, and the move can be fitted to it (1 undo step)
    const clipSelect = tid(page, 'viewport-clip-select');
    const options = await clipSelect.locator('option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
    expect(options).toEqual(expect.arrayContaining(['', 'Slash', 'Idle']));
    await clipSelect.selectOption('Idle');
    await expect(clipSelect).toHaveValue('Idle');
    await expect(tid(page, 'btn-fit-move-to-clip')).toBeEnabled();
    await tid(page, 'btn-fit-move-to-clip').click();
    await expect(tid(page, 'input-total-frames')).toHaveValue('120'); // 2.0 s at 60 fps
    await expect(tid(page, 'btn-fit-move-to-clip')).toBeDisabled();
    await tid(page, 'btn-undo').click();
    await expect(tid(page, 'input-total-frames')).not.toHaveValue('120');

    // the bones of the rig are offered as attach targets
    await page.locator('[data-testid^="hitbox-item-"]').first().click();
    const bones = await tid(page, 'select-attach-bone').locator('option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
    expect(bones).toEqual(expect.arrayContaining(['root', 'hand_r']));

    // rig mode toggles back to the mannequin while keeping the model
    await tid(page, 'viewport-rig-mode').click();
    await expect(tid(page, 'viewport-rig-mode')).toHaveAttribute('data-mode', 'procedural');
    await expect(tid(page, 'viewport-model-status')).toContainText('(hidden)');
    await tid(page, 'viewport-rig-mode').click();
    await expect(tid(page, 'viewport-rig-mode')).toHaveAttribute('data-mode', 'custom');

    // unload, then the built-in sample rig through the same pipeline
    await tid(page, 'btn-unload-model').click();
    await expect(tid(page, 'viewport-rig-mode')).toHaveAttribute('data-mode', 'procedural');
    await expect(tid(page, 'viewport-clip-select')).toHaveCount(0);
    await tid(page, 'btn-load-sample-rig').click();
    await expect(tid(page, 'viewport-model-status')).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
    await expect(tid(page, 'viewport-rig-mode')).toHaveAttribute('data-mode', 'custom');
    await expect(tid(page, 'viewport3d').locator('canvas')).toBeVisible();
  });

  test('hitbox gizmo: W / E / R switch modes, one translate drag is exactly one undo step', async ({ studio: page }) => {
    await tid(page, 'btn-load-sample-rig').click();
    await expect(tid(page, 'viewport-model-status')).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
    await expect(tid(page, 'viewport-rig-mode')).toHaveAttribute('data-mode', 'custom');

    // a fresh move: its single hitbox is root-attached and the move has no root motion
    await addFreshMove(page);
    const item = page.locator('[data-testid^="hitbox-item-"]').first();
    await item.click();
    await expect(tid(page, 'select-attach-bone')).toHaveValue('root');
    await blurActive(page);

    // W / E / R hotkeys (studio only) drive the toolbar mode buttons
    await page.keyboard.press('e');
    await expect(tid(page, 'gizmo-mode-rotate')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('r');
    await expect(tid(page, 'gizmo-mode-scale')).toHaveAttribute('aria-pressed', 'true');
    await expect(tid(page, 'gizmo-space')).toBeDisabled();
    await page.keyboard.press('w');
    await expect(tid(page, 'gizmo-mode-translate')).toHaveAttribute('aria-pressed', 'true');
    await expect(tid(page, 'gizmo-mode-rotate')).toHaveAttribute('aria-pressed', 'false');
    // with a modifier the letters are not gizmo hotkeys
    await page.keyboard.press('Alt+e');
    await expect(tid(page, 'gizmo-mode-translate')).toHaveAttribute('aria-pressed', 'true');
    await blurActive(page);

    // frame the character with the front camera (animated ~0.65 s)
    await tid(page, 'camera-preset-front').click();
    await page.waitForTimeout(2500);
    const before = await hitboxPos(page);
    const undoTitleBefore = await tid(page, 'btn-undo').getAttribute('title');
    const center = await projectFront(page, before);

    // drag the free-move handle at the gizmo centre
    await page.mouse.move(center.x, center.y);
    await page.waitForTimeout(100);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(center.x + 9 * i, center.y - 4 * i);
      await page.waitForTimeout(20);
    }
    await page.mouse.up();
    await expect.poll(async () => (await hitboxPos(page)).some((v, i) => v !== before[i]), { message: 'the gizmo drag moved the hitbox' }).toBe(true);
    const after = await hitboxPos(page);
    await expect(tid(page, 'btn-undo')).toHaveAttribute('title', /Gizmo move hitbox/);

    // exactly one undo step: one undo restores the pre-drag transform, and the previous history entry is back on top
    await tid(page, 'btn-undo').click();
    await expect.poll(() => hitboxPos(page)).toEqual(before);
    await expect(tid(page, 'btn-undo')).toHaveAttribute('title', undoTitleBefore!);
    await expect(tid(page, 'btn-undo')).not.toHaveAttribute('title', /Gizmo/);
    await tid(page, 'btn-redo').click();
    await expect.poll(() => hitboxPos(page)).toEqual(after);

    // Escape detaches the gizmo (deselects the hitbox): the same drag now edits nothing
    await blurActive(page);
    await page.keyboard.press('Escape');
    const c2 = await projectFront(page, after);
    await page.mouse.move(c2.x, c2.y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(c2.x + 9 * i, c2.y - 4 * i);
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(await hitboxPos(page)).toEqual(after);
    await expect(tid(page, 'btn-undo')).toHaveAttribute('title', /Gizmo move hitbox/);
  });
});
