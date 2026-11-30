import type { Locator, Page } from '@playwright/test';
import { expect, tid } from './fixtures';

/** Phase 3 E2E helpers (shared by the phase3-*.spec.ts files). */

/** Adds a fresh move ("New Attack N", 40 frames, no root motion / cues) to the active weapon and waits for it. */
export async function addFreshMove(page: Page): Promise<string> {
  const before = await page.locator('[data-testid^="move-item-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  await tid(page, 'btn-add-move').click();
  await expect(tid(page, 'input-move-name')).toHaveValue(/^New Attack \d+$/);
  const after = await page.locator('[data-testid^="move-item-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  const added = after.find((id) => !before.includes(id));
  expect(added, 'a new move item appears in the list').toBeTruthy();
  return added!.replace('move-item-', '');
}

/** Pixels per frame of the timeline, measured from a block of known length in the given track. */
export async function pixelsPerFrame(page: Page, windowType = 'active'): Promise<number> {
  const block = tid(page, `timeline-track-${windowType}`).locator('[data-tl-block]').first();
  const start = Number(await block.getAttribute('data-start'));
  const end = Number(await block.getAttribute('data-end'));
  const box = (await block.boundingBox())!;
  const ppf = box.width / (end - start + 1);
  expect(ppf).toBeGreaterThan(2);
  return ppf;
}

/**
 * Scrolls a timeline track row into view vertically and resets the timeline's horizontal scroll
 * (a plain scrollIntoView of a wide track also scrolls sideways, hiding the first frames under the
 * sticky gutter). Returns the track's bounding box afterwards.
 */
export async function revealTrack(track: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  await track.evaluate((el) => {
    el.scrollIntoView({ block: 'center', inline: 'start' });
    for (let p: HTMLElement | null = el.parentElement; p; p = p.parentElement) if (p.scrollLeft) p.scrollLeft = 0;
  });
  return (await track.boundingBox())!;
}

/** Test ids of all elements whose test id starts with `prefix` (direct children of `scope` or the page). */
export async function testIdsWithPrefix(scope: Page | Locator, prefix: string): Promise<string[]> {
  return scope.locator(`[data-testid^="${prefix}"]`).evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));
}

/** Press + small move + release (a horizontal drag of `dx` pixels) starting at the element's centre (or `xOffset` from its left). */
export async function dragBy(page: Page, target: Locator, dx: number, opts: { xOffset?: number; steps?: number } = {}): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const x0 = box.x + (opts.xOffset ?? box.width / 2);
  const y = box.y + box.height / 2;
  await page.mouse.move(x0, y);
  await page.mouse.down();
  const steps = opts.steps ?? 6;
  for (let i = 1; i <= steps; i++) await page.mouse.move(x0 + (dx * i) / steps, y);
  await page.mouse.up();
}

/** The code preview is virtualized: scroll through it and collect the rendered text. */
export async function collectPreviewText(preview: Locator): Promise<string> {
  await expect(preview).toBeVisible();
  return preview.evaluate(async (el) => {
    let text = '';
    const step = Math.max(200, el.clientHeight - 40);
    for (let top = 0; ; top += step) {
      el.scrollTop = top;
      el.dispatchEvent(new Event('scroll'));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      text += (el as HTMLElement).innerText;
      if (top >= el.scrollHeight) break;
    }
    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll'));
    return text;
  });
}

/** Reads a numeric input value. */
export async function numValue(loc: Locator): Promise<number> {
  return Number(await loc.inputValue());
}
