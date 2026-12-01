import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, tid } from './fixtures';

/** Phase 4 Lab / playback E2E helpers (phase4-lab.spec.ts, phase4-a11y.spec.ts). */

export type LabSection = 'conditions' | 'dummy' | 'duel' | 'display' | 'feel' | 'ab' | 'batch' | 'checklist' | 'baseline';

/** Opens the Feel Lab drawer (if closed) on `section`. */
export async function openLab(page: Page, section: LabSection): Promise<void> {
  if (!(await tid(page, 'lab-drawer').isVisible())) await tid(page, 'btn-lab').click();
  await expect(tid(page, 'lab-drawer')).toBeVisible();
  await tid(page, `lab-tab-${section}`).click();
  await expect(tid(page, `lab-section-${section}`)).toBeVisible();
}

/** Closes the drawer (it covers the inspector). */
export async function closeLab(page: Page): Promise<void> {
  if (await tid(page, 'lab-drawer').isVisible()) await tid(page, 'btn-close-lab').click();
  await expect(tid(page, 'lab-drawer')).toHaveCount(0);
}

/** Moves keyboard focus out of form controls / buttons so the global Ctrl+Z applies to the project. */
export async function undoFromBody(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('Control+z');
}

/** Downloads the project through btn-save and returns the parsed JSON (the exact store project). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function savedProject(page: Page): Promise<any> {
  const [download] = await Promise.all([page.waitForEvent('download'), tid(page, 'btn-save').click()]);
  return JSON.parse(await readFile((await download.path())!, 'utf8'));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function findMove(project: any, moveId: string): any {
  for (const w of project.weapons) for (const m of w.moves) if (m.id === moveId) return m;
  throw new Error(`move ${moveId} not in the saved project`);
}

/** Opens an inspector section (collapsible `Section`, remembers its state) when it is closed. */
export async function openInspectorSection(page: Page, testId: string): Promise<void> {
  const sec = tid(page, testId);
  await sec.scrollIntoViewIfNeeded();
  if ((await sec.getAttribute('data-open')) !== 'true') await tid(page, `${testId}-header`).click();
  await expect(sec).toHaveAttribute('data-open', 'true');
}

/** Adds a cue of `type` through the inspector cue editor; returns its id. Optionally sets its trigger. */
export async function addCue(page: Page, type: string, trigger?: string): Promise<string> {
  await openInspectorSection(page, 'cue-editor');
  const ids = () => page.locator('[data-testid^="cue-item-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));
  const before = await ids();
  await tid(page, 'select-new-cue-type').selectOption(type);
  await tid(page, 'btn-add-cue').click();
  await expect.poll(async () => (await ids()).length).toBe(before.length + 1);
  const id = (await ids()).find((x) => !before.includes(x))!.replace('cue-item-', '');
  if (trigger) {
    await tid(page, `cue-trigger-${id}`).selectOption(trigger);
    await expect(tid(page, `cue-trigger-${id}`)).toHaveValue(trigger);
  }
  return id;
}

/**
 * Records every distinct value of the Studio playback state chip (`playback-state` data-state) and
 * of the viewport victim state (`viewport-victim-state` data-phase; absent element = 'idle') with a
 * MutationObserver, so no published state is missed regardless of timing.
 */
export async function startStateRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __p4rec?: { states: string[]; victims: string[]; obs: MutationObserver } };
    w.__p4rec?.obs.disconnect();
    const rec = { states: [] as string[], victims: [] as string[], obs: null as unknown as MutationObserver };
    const sample = () => {
      const st = document.querySelector('[data-testid="playback-state"]')?.getAttribute('data-state') ?? 'missing';
      const v = document.querySelector('[data-testid="viewport-victim-state"]')?.getAttribute('data-phase') ?? 'idle';
      if (rec.states[rec.states.length - 1] !== st) rec.states.push(st);
      if (rec.victims[rec.victims.length - 1] !== v) rec.victims.push(v);
    };
    rec.obs = new MutationObserver(sample);
    rec.obs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'data-phase'] });
    sample();
    w.__p4rec = rec;
  });
}

export async function stopStateRecorder(page: Page): Promise<{ states: string[]; victims: string[] }> {
  return page.evaluate(() => {
    const w = window as unknown as { __p4rec?: { states: string[]; victims: string[]; obs: MutationObserver } };
    const rec = w.__p4rec!;
    rec.obs.disconnect();
    delete w.__p4rec;
    return { states: rec.states, victims: rec.victims };
  });
}

/**
 * Plays the active move once from frame 0 (loop off, 0.25× so every tick is shown for ~4 rAFs) and
 * returns the recorded chip / victim sequences. Waits on the transport state, not on time.
 */
export async function playOnceRecorded(page: Page): Promise<{ states: string[]; victims: string[] }> {
  if ((await tid(page, 'btn-loop').getAttribute('aria-pressed')) === 'true') await tid(page, 'btn-loop').click();
  await expect(tid(page, 'btn-loop')).toHaveAttribute('aria-pressed', 'false');
  await tid(page, 'speed-0.25').click();
  await tid(page, 'btn-first-frame').click();
  await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '0');
  await startStateRecorder(page);
  await tid(page, 'btn-play').click();
  await expect(tid(page, 'btn-play')).toHaveAttribute('aria-pressed', 'true');
  await expect(tid(page, 'btn-play')).toHaveAttribute('aria-pressed', 'false', { timeout: 30_000 });
  return stopStateRecorder(page);
}
