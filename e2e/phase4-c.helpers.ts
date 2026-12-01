import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, tid } from './fixtures';

/** Phase 4 helpers for the project / sim-validate / duel specs. */

export type Json = Record<string, unknown>;

/** Saves the project through the toolbar (btn-save download) and returns the raw file text. */
export async function saveProjectText(page: Page): Promise<string> {
  const [download] = await Promise.all([page.waitForEvent('download'), tid(page, 'btn-save').click()]);
  return readFile((await download.path())!, 'utf8');
}

/** Loads a project file through the toolbar file picker (btn-load). */
export async function loadProjectText(page: Page, name: string, text: string): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tid(page, 'btn-load').click()]);
  await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
  await expect(page.locator('[data-testid="toast-success"]').filter({ hasText: name }).last()).toBeVisible();
}

/** Loads a preset from the toolbar select and waits for its success toast. */
export async function loadPreset(page: Page, presetId: string, presetName: string): Promise<void> {
  await tid(page, 'preset-select').selectOption(presetId);
  await expect(page.locator('[data-testid="toast-success"]').filter({ hasText: presetName }).last()).toBeVisible();
}

/** Switches the main tab by its tab button. */
export async function openTab(page: Page, tab: 'studio' | 'balance' | 'combo' | 'duel' | 'export'): Promise<void> {
  await tid(page, `tab-${tab}`).click();
  await expect(tid(page, `tab-panel-${tab}`)).toBeVisible();
}
