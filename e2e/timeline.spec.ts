import { blurActive, currentFrame, expect, intAttr, test, tid } from './fixtures';

const ACTIVE = 'timeline-window-mv_gs_l1_win_ac'; // Greatsword Light 1, active 20–25

test.describe('timeline', () => {
  test('transport: play advances, pause stops, step buttons and , . keys, speed and loop toggles', async ({ studio: page }) => {
    const play = tid(page, 'btn-play');
    await expect(play).toHaveAttribute('aria-pressed', 'false');
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '0');

    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => currentFrame(page), { timeout: 5000 }).toBeGreaterThan(5);
    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', 'false');
    const paused = await currentFrame(page);
    await page.waitForTimeout(250); // a paused playhead must not move
    expect(await currentFrame(page)).toBe(paused);

    await tid(page, 'btn-first-frame').click();
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '0');
    await tid(page, 'btn-next-frame').click();
    await tid(page, 'btn-next-frame').click();
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '2');

    await blurActive(page);
    await page.keyboard.press('.');
    await page.keyboard.press('.');
    await page.keyboard.press('.');
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '5');
    await page.keyboard.press(',');
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '4');
    await page.keyboard.press('Shift+.');
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '14');
    await tid(page, 'btn-prev-frame').click();
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '13');

    // looping: stepping back from 0 wraps to the last frame (61 for Light 1)
    await tid(page, 'btn-first-frame').click();
    await tid(page, 'btn-prev-frame').click();
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '61');
    await tid(page, 'btn-last-frame').click();
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '61');

    // speed
    await expect(tid(page, 'speed-1')).toHaveAttribute('aria-pressed', 'true');
    await tid(page, 'speed-0.25').click();
    await expect(tid(page, 'speed-0.25')).toHaveAttribute('aria-pressed', 'true');
    await expect(tid(page, 'speed-1')).toHaveAttribute('aria-pressed', 'false');
    await tid(page, 'speed-0.5').click();
    await expect(tid(page, 'speed-0.5')).toHaveAttribute('aria-pressed', 'true');

    // loop off: stepping past the end clamps, and playing at the end restarts from 0 then stops at the end
    const loop = tid(page, 'btn-loop');
    await expect(loop).toHaveAttribute('aria-pressed', 'true');
    await loop.click();
    await expect(loop).toHaveAttribute('aria-pressed', 'false');
    await tid(page, 'btn-next-frame').click();
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '61');
    await tid(page, 'speed-1').click();
    await play.click();
    await expect.poll(() => currentFrame(page), { timeout: 5000 }).toBeLessThan(61);
    await expect(play).toHaveAttribute('aria-pressed', 'false', { timeout: 8000 }); // non-looping playback ends
    await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '61');

    // Space toggles play in the studio
    await blurActive(page);
    await page.keyboard.press('Space');
    await expect(play).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Space');
    await expect(play).toHaveAttribute('aria-pressed', 'false');
    // timeline edits so far: none (playback is not undoable)
    await expect(tid(page, 'btn-undo')).toBeDisabled();
  });

  test('drag a window body and its end handle with the mouse; undo restores', async ({ studio: page }) => {
    const block = tid(page, ACTIVE);
    await expect(block).toHaveAttribute('data-start', '20');
    await expect(block).toHaveAttribute('data-end', '25');
    const box = (await block.boundingBox())!;
    const ppf = box.width / 6;
    expect(ppf).toBeGreaterThan(2);

    // body drag: +5 frames
    const y = box.y + box.height / 2;
    const x0 = box.x + box.width / 2;
    await page.mouse.move(x0, y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(x0 + i * ppf, y);
    await page.mouse.move(x0 + 5 * ppf + ppf * 0.2, y);
    await page.mouse.up();
    await expect(block).toHaveAttribute('data-start', '25');
    await expect(block).toHaveAttribute('data-end', '30');
    await expect(block).toHaveAttribute('data-selected', 'true');

    // end handle: +4 frames
    const handle = tid(page, `${ACTIVE}-handle-end`);
    const hb = (await handle.boundingBox())!;
    const hx = hb.x + hb.width / 2;
    const hy = hb.y + hb.height / 2;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx + 2 * ppf, hy, { steps: 3 });
    await page.mouse.move(hx + 4 * ppf + ppf * 0.2, hy, { steps: 3 });
    await page.mouse.up();
    await expect(block).toHaveAttribute('data-start', '25');
    await expect(block).toHaveAttribute('data-end', '34');

    // each drag is exactly one undo step
    await tid(page, 'btn-undo').click();
    await expect(block).toHaveAttribute('data-end', '30');
    await tid(page, 'btn-undo').click();
    await expect(block).toHaveAttribute('data-start', '20');
    await expect(block).toHaveAttribute('data-end', '25');
    await expect(tid(page, 'btn-undo')).toBeDisabled();
    await tid(page, 'btn-redo').click();
    await expect(block).toHaveAttribute('data-start', '25');
  });

  test('Escape cancels a drag in progress without creating an undo step', async ({ studio: page }) => {
    const block = tid(page, ACTIVE);
    const box = (await block.boundingBox())!;
    const ppf = box.width / 6;
    const x0 = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x0, y);
    await page.mouse.down();
    await page.mouse.move(x0 + 8 * ppf, y, { steps: 4 });
    await expect.poll(() => intAttr(block, 'data-start')).toBeGreaterThan(20);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(block).toHaveAttribute('data-start', '20');
    await expect(tid(page, 'btn-undo')).toBeDisabled();
  });

  test('clicking an empty track adds a window there; Delete removes the selected one; undo', async ({ studio: page }) => {
    const track = tid(page, 'timeline-track-iframe');
    const blocks = track.locator('[data-tl-block]');
    await expect(blocks).toHaveCount(0);
    const tb = (await track.boundingBox())!;
    const ppf = (await tid(page, ACTIVE).boundingBox())!.width / 6;
    await page.mouse.click(tb.x + 30.5 * ppf, tb.y + tb.height / 2);
    await expect(blocks).toHaveCount(1);
    const start = await intAttr(blocks.first(), 'data-start');
    const end = await intAttr(blocks.first(), 'data-end');
    expect(start).toBeLessThanOrEqual(30);
    expect(end).toBeGreaterThanOrEqual(30);
    expect(end).toBeLessThanOrEqual(61);
    await expect(blocks.first()).toHaveAttribute('data-selected', 'true');
    // the inspector lists the new window too
    await expect(tid(page, 'inspector-panel').locator('[data-testid^="window-item-"]')).toHaveCount(6);

    await blurActive(page);
    await page.keyboard.press('Delete');
    await expect(blocks).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(blocks).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(blocks).toHaveCount(0);
  });
});
