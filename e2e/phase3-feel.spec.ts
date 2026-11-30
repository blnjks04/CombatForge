import { blurActive, expect, test, tid } from './fixtures';
import { addFreshMove, dragBy, pixelsPerFrame, revealTrack, testIdsWithPrefix } from './phase3.helpers';

/*
 * Root Motion & Feedback Cue tracks (timeline) + their inspector editors.
 * Works on a freshly added move (no root motion / cues), so demo data in the presets does not matter.
 */

test.describe('root motion & feedback cues', () => {
  test('root motion: click-add, drag (1 undo step), inspector edits, Delete + undo, viewport ruler', async ({ studio: page }) => {
    await addFreshMove(page);
    const ppf = await pixelsPerFrame(page);
    const track = tid(page, 'timeline-track-root_motion');
    const bars = track.locator('[data-tl-block]');
    await expect(bars).toHaveCount(0);

    // click the empty track at frame 5 -> a 12-frame segment starting there, selected in timeline + inspector
    const tb = await revealTrack(track);
    await page.mouse.click(tb.x + 5.5 * ppf, tb.y + tb.height / 2);
    await expect(bars).toHaveCount(1);
    const bar = bars.first();
    const id = (await bar.getAttribute('data-testid'))!.replace('timeline-rootmotion-', '');
    await expect(bar).toHaveAttribute('data-start', '5');
    await expect(bar).toHaveAttribute('data-end', '16');
    await expect(bar).toHaveAttribute('data-selected', 'true');
    await expect(tid(page, `rootmotion-item-${id}`)).toHaveAttribute('aria-selected', 'true');
    await expect(tid(page, 'btn-undo')).toHaveAttribute('title', /root motion/i);

    // body drag +6 frames = exactly one undo step
    await dragBy(page, bar, 6 * ppf + ppf * 0.2);
    await expect(bar).toHaveAttribute('data-start', '11');
    await expect(bar).toHaveAttribute('data-end', '22');
    await tid(page, 'btn-undo').click();
    await expect(bar).toHaveAttribute('data-start', '5'); // one undo reverts the whole drag ...
    await expect(bars).toHaveCount(1); // ... and only the drag
    await tid(page, 'btn-redo').click();
    await expect(bar).toHaveAttribute('data-start', '11');

    // end-handle resize +4 frames
    await dragBy(page, tid(page, `timeline-rootmotion-${id}-handle-end`), 4 * ppf + ppf * 0.2, { steps: 4 });
    await expect(bar).toHaveAttribute('data-start', '11');
    await expect(bar).toHaveAttribute('data-end', '26');

    // inspector editor: forward / yaw / easing / frames
    const item = tid(page, `rootmotion-item-${id}`);
    await item.scrollIntoViewIfNeeded();
    await tid(page, `rootmotion-forward-${id}`).fill('1.5');
    await expect(tid(page, 'rootmotion-total-forward')).toHaveText(/\+1\.50 m/);
    await expect(tid(page, 'timeline-rootmotion-total')).toHaveText('1.5m');
    await tid(page, `rootmotion-yaw-${id}`).fill('30');
    await expect(tid(page, 'rootmotion-total-yaw')).toHaveText(/\+30\.0°/);
    // forward + yaw in one segment is an arc: the straight-line forward total is shorter than 1.5 m
    await expect(tid(page, 'rootmotion-total-forward')).not.toHaveText(/\+1\.50 m/);
    await expect(tid(page, 'rootmotion-total-right')).toHaveText(/\+0\.\d\d m/);
    await tid(page, `rootmotion-easing-${id}`).selectOption('ease_in_out');
    await expect(tid(page, `rootmotion-easing-${id}`)).toHaveValue('ease_in_out');
    await tid(page, `rootmotion-start-${id}`).fill('8');
    await expect(bar).toHaveAttribute('data-start', '8');
    await expect(bar).toHaveAttribute('title', /ease_in_out/);

    // viewport distance ruler (Phase 3-2 wiring): reflects the segment at the playhead
    await blurActive(page);
    const ruler = tid(page, 'viewport-rootmotion-ruler');
    const toggle = tid(page, 'btn-toggle-rootmotion');
    if ((await toggle.count()) === 0) {
      test.info().annotations.push({ type: 'skip-part', description: 'btn-toggle-rootmotion / viewport-rootmotion-ruler not present in this build' });
    } else {
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await tid(page, 'btn-first-frame').click();
      await expect(ruler).toHaveAttribute('data-distance', '0.000');
      await tid(page, 'btn-last-frame').click();
      // arc chord of 1.5 m with a 30° turn: 1.5 · sin(15°) / (15° in rad) ≈ 1.483 m
      await expect.poll(async () => Number(await ruler.getAttribute('data-distance'))).toBeGreaterThan(1.45);
      expect(Number(await ruler.getAttribute('data-distance'))).toBeLessThan(1.5);
      await expect(ruler).toHaveAttribute('data-yaw', '30.0');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      await expect(ruler).toHaveCount(0);
      await toggle.click();
      await expect(ruler).toHaveCount(1);
    }

    // Delete removes the selected segment (timeline focus), undo restores it with its values
    await bar.scrollIntoViewIfNeeded();
    await bar.click();
    await blurActive(page);
    await page.keyboard.press('Delete');
    await expect(bars).toHaveCount(0);
    await expect(tid(page, `rootmotion-item-${id}`)).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(bars).toHaveCount(1);
    await expect(tid(page, `rootmotion-forward-${id}`)).toHaveValue('1.5');
    await expect(tid(page, `rootmotion-yaw-${id}`)).toHaveValue('30');

    // the inspector delete button works too
    await tid(page, `btn-delete-rootmotion-${id}`).click();
    await expect(bars).toHaveCount(0);
    await tid(page, 'btn-undo').click();
    await expect(bars).toHaveCount(1);
  });

  test('feedback cues: click-add, drag, inspector type / intensity / pitch, Delete + undo', async ({ studio: page }) => {
    await addFreshMove(page);
    const ppf = await pixelsPerFrame(page);
    const track = tid(page, 'timeline-track-cues');
    const cues = track.locator('[data-tl-block]');
    await expect(cues).toHaveCount(0);

    const tb = await revealTrack(track);
    await page.mouse.click(tb.x + 20.5 * ppf, tb.y + tb.height / 2);
    await expect(cues).toHaveCount(1);
    const cue = cues.first();
    const id = (await cue.getAttribute('data-testid'))!.replace('timeline-cue-', '');
    await expect(cue).toHaveAttribute('data-frame', '20');
    await expect(cue).toHaveAttribute('data-selected', 'true');
    await expect(tid(page, `cue-item-${id}`)).toHaveAttribute('aria-selected', 'true');

    // drag +3 frames (one undo step)
    await dragBy(page, cue, 3 * ppf + ppf * 0.2, { xOffset: 5, steps: 5 });
    await expect(cue).toHaveAttribute('data-frame', '23');
    await tid(page, 'btn-undo').click();
    await expect(cue).toHaveAttribute('data-frame', '20');
    await expect(cues).toHaveCount(1);
    await tid(page, 'btn-redo').click();
    await expect(cue).toHaveAttribute('data-frame', '23');

    // inspector edits
    await tid(page, `cue-item-${id}`).scrollIntoViewIfNeeded();
    await tid(page, `cue-type-${id}`).selectOption('sfx_impact');
    await expect(cue).toHaveAttribute('data-type', 'sfx_impact');
    await tid(page, `cue-intensity-${id}`).fill('0.9');
    await expect(cue).toHaveAttribute('title', /intensity 0\.9/);
    await tid(page, `cue-pitch-${id}`).fill('1.2');
    await expect(cue).toHaveAttribute('title', /pitch 1\.2/);
    await tid(page, `cue-frame-${id}`).fill('30');
    await expect(cue).toHaveAttribute('data-frame', '30');

    // a second cue from the inspector "Add" (camera shake), selected right away
    await tid(page, 'select-new-cue-type').selectOption('camera_shake');
    await tid(page, 'btn-add-cue').click();
    await expect(cues).toHaveCount(2);
    const shakeIds = (await testIdsWithPrefix(track, 'timeline-cue-')).filter((t) => t !== `timeline-cue-${id}`);
    expect(shakeIds).toHaveLength(1);
    await expect(tid(page, shakeIds[0])).toHaveAttribute('data-type', 'camera_shake');
    await expect(tid(page, shakeIds[0])).toHaveAttribute('data-selected', 'true');

    // Delete removes the focused cue; undo restores it with its edited values
    await cue.scrollIntoViewIfNeeded();
    await cue.click({ position: { x: 5, y: 6 } });
    await expect(cue).toHaveAttribute('data-selected', 'true');
    await blurActive(page);
    await page.keyboard.press('Delete');
    await expect(tid(page, `timeline-cue-${id}`)).toHaveCount(0);
    await expect(cues).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(tid(page, `timeline-cue-${id}`)).toHaveAttribute('data-type', 'sfx_impact');
    await expect(tid(page, `timeline-cue-${id}`)).toHaveAttribute('data-frame', '30');
    await expect(tid(page, `cue-pitch-${id}`)).toHaveValue('1.2');
  });
});
