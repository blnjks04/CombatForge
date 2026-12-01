import type { Locator, Page } from '@playwright/test';
import { blurActive, expect, test, tid } from './fixtures';

/*
 * Phase 4 Studio: authored hitstop + hit reaction through the inspector, real-time playback with
 * hitstop (state chip + victim state), hitstop playback off = legacy frame playback, feel recipes
 * (one undo step, user cues survive) and the non-destructive Total frames edit.
 *
 * The boot move is Greatsword Light 1 (62 frames, no cues, legacy hitstop). Assertions read state
 * attributes the app publishes (data-state / data-phase / data-real-ticks / data-ticks), never timing.
 */

/** Opens an inspector section (Section header `aria-expanded`) if it is collapsed. */
async function openSection(page: Page, testId: string): Promise<Locator> {
  const section = tid(page, testId);
  await section.scrollIntoViewIfNeeded();
  const header = tid(page, `${testId}-header`);
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  return section;
}

/** Sets a role=switch to the wanted state. */
async function setSwitch(sw: Locator, on: boolean): Promise<void> {
  if ((await sw.getAttribute('aria-checked')) !== String(on)) await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', String(on));
}

/** Types a value into a number input and commits it (Enter blurs). */
async function commitNumber(input: Locator, value: number): Promise<void> {
  await input.fill(String(value));
  await input.press('Enter');
  await expect(input).toHaveValue(String(value));
}

/**
 * Records every distinct value of the playback chip (`playback-state` data-state) and the viewport
 * victim state (`viewport-victim-state` data-phase, 'none' while it is not rendered = idle) on every
 * animation frame while a play-through runs, then returns the de-duplicated sequences.
 */
async function recordPlayThrough(page: Page): Promise<{ chip: string[]; victim: string[]; maxFrame: number }> {
  await page.evaluate(() => {
    const w = window as unknown as { __e2eRec: { chip: string[]; victim: string[]; maxFrame: number; on: boolean } };
    const rec = { chip: [] as string[], victim: [] as string[], maxFrame: 0, on: true };
    w.__e2eRec = rec;
    const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const push = (arr: string[], v: string) => {
      if (arr[arr.length - 1] !== v) arr.push(v);
    };
    const loop = () => {
      if (!rec.on) return;
      push(rec.chip, q('playback-state')?.dataset.state ?? 'none');
      push(rec.victim, q('viewport-victim-state')?.dataset.phase ?? 'none');
      rec.maxFrame = Math.max(rec.maxFrame, Number(q('frame-counter')?.dataset.frame ?? 0));
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await tid(page, 'btn-play').click();
  await expect(tid(page, 'btn-play')).toHaveAttribute('aria-pressed', 'true');
  // loop is off: the clock stops by itself at the end of the play-through
  await expect(tid(page, 'btn-play')).toHaveAttribute('aria-pressed', 'false', { timeout: 30_000 });
  return page.evaluate(() => {
    const w = window as unknown as { __e2eRec: { chip: string[]; victim: string[]; maxFrame: number; on: boolean } };
    w.__e2eRec.on = false;
    const { chip, victim, maxFrame } = w.__e2eRec;
    return { chip, victim, maxFrame };
  });
}

/** Loop off, slowest speed (every tick lasts several animation frames), playhead at frame 0. */
async function preparePlayback(page: Page): Promise<void> {
  const loop = tid(page, 'btn-loop');
  if ((await loop.getAttribute('aria-pressed')) === 'true') await loop.click();
  await expect(loop).toHaveAttribute('aria-pressed', 'false');
  await tid(page, 'speed-0.25').click();
  await tid(page, 'btn-first-frame').click();
  await expect(tid(page, 'frame-counter')).toHaveAttribute('data-frame', '0');
}

const realTicks = async (page: Page) => Number(await tid(page, 'playback-realtime').getAttribute('data-real-ticks'));

test.describe('Phase 4 Studio playback', () => {
  test('authored hitstop + stagger: playback holds on hit, the victim goes hitstop → hitstun, real time = inspector badge; hitstop playback off = frame playback', async ({ studio: page }) => {
    await expect(tid(page, 'input-move-name')).toHaveValue('Light 1');
    await expect(tid(page, 'input-total-frames')).toHaveValue('62');
    const contacts = (await tid(page, 'badge-contact-source').getAttribute('data-contact-frames')) ?? '';
    const contactCount = contacts.split(',').filter(Boolean).length;
    expect(contactCount, `Light 1 lands on the default dummy (contact frames "${contacts}")`).toBeGreaterThan(0);

    // ---- author the hitstop: attacker 8, victim 14 (unlinked), freeze
    const hitstop = await openSection(page, 'inspector-hitstop');
    await setSwitch(tid(page, 'toggle-hitstop'), true);
    await expect(hitstop.getByTestId('input-hitstop-attacker')).toBeVisible();
    await commitNumber(tid(page, 'input-hitstop-attacker'), 8);
    const link = tid(page, 'btn-hitstop-link');
    if ((await link.getAttribute('aria-pressed')) === 'true') await link.click();
    await expect(link).toHaveAttribute('aria-pressed', 'false');
    await commitNumber(tid(page, 'input-hitstop-victim'), 14);
    await expect(tid(page, 'input-hitstop-attacker')).toHaveValue('8');
    await expect(tid(page, 'select-hitstop-mode')).toHaveValue('freeze');

    // ---- author the reaction: stagger, 30f hitstun
    await openSection(page, 'inspector-hitreaction');
    await setSwitch(tid(page, 'toggle-hitreaction'), true);
    await tid(page, 'select-reaction-type').selectOption('stagger');
    await commitNumber(tid(page, 'input-reaction-hitstun'), 30);
    await expect(tid(page, 'select-reaction-type')).toHaveValue('stagger');

    // ---- real time: transport readout == inspector badge == 62 frames + 8 attacker ticks per contact
    const rt = tid(page, 'playback-realtime');
    await expect(rt).toHaveAttribute('data-stop-ticks', String(8 * contactCount));
    await expect(rt).toHaveAttribute('data-real-ticks', String(62 + 8 * contactCount));
    await expect(rt).toHaveAttribute('data-slow-ticks', '0');
    await expect(tid(page, 'badge-real-time')).toHaveAttribute('data-ticks', String(await realTicks(page)));
    // the frame-advantage badge now has numbers (an authored reaction)
    await expect(tid(page, 'badge-adv-hit')).not.toHaveAttribute('data-value', '');

    // ---- play once with hitstop playback on (default)
    await expect(tid(page, 'btn-hitstop-playback')).toHaveAttribute('aria-pressed', 'true');
    await preparePlayback(page);
    await blurActive(page);
    const on = await recordPlayThrough(page);
    expect(on.chip, `chip states ${on.chip.join(' > ')}`).toContain('hitstop');
    expect(on.chip[on.chip.length - 1]).toBe('idle');
    const vHit = on.victim.indexOf('hitstop');
    const vStun = on.victim.indexOf('hitstun');
    expect(vHit, `victim states ${on.victim.join(' > ')}`).toBeGreaterThanOrEqual(0);
    expect(vStun, `victim states ${on.victim.join(' > ')}`).toBeGreaterThan(vHit);
    expect(on.victim[0]).toBe('none'); // idle before the contact
    expect(on.maxFrame).toBe(61);

    // ---- hitstop playback off = pure frame-data review: no hold, real time = total frames
    await tid(page, 'btn-hitstop-playback').click();
    await expect(tid(page, 'btn-hitstop-playback')).toHaveAttribute('aria-pressed', 'false');
    await expect(rt).toHaveAttribute('data-real-ticks', '62');
    await expect(rt).toHaveAttribute('data-stop-ticks', '0');
    await tid(page, 'btn-first-frame').click();
    await blurActive(page);
    const off = await recordPlayThrough(page);
    expect(off.chip, `chip states with hitstop playback off: ${off.chip.join(' > ')}`).not.toContain('hitstop');
    expect(off.chip).not.toContain('slowmo');
    expect(off.maxFrame).toBe(61);
    // the inspector badge keeps describing the game (hitstop on) — only the Studio review changed
    await expect(tid(page, 'badge-real-time')).toHaveAttribute('data-ticks', String(62 + 8 * contactCount));
  });

  test('legacy move (no v3 data) with hitstop playback on holds for its legacy hitstopFrames only', async ({ studio: page }) => {
    // Light 1 keeps its legacy Core-stat hitstop (freeze on both sides) until a v3 field is authored
    await openSection(page, 'inspector-hitstop');
    await expect(tid(page, 'toggle-hitstop')).toHaveAttribute('aria-checked', 'false');
    const legacyHitstop = Number(await tid(page, 'input-hitstop').inputValue());
    const contacts = ((await tid(page, 'badge-contact-source').getAttribute('data-contact-frames')) ?? '').split(',').filter(Boolean).length;
    await expect(tid(page, 'playback-realtime')).toHaveAttribute('data-stop-ticks', String(legacyHitstop * contacts));
    await expect(tid(page, 'badge-real-time')).toHaveAttribute('data-ticks', String(62 + legacyHitstop * contacts));
    // no authored reaction → the victim never enters hitstun
    await preparePlayback(page);
    await blurActive(page);
    const rec = await recordPlayThrough(page);
    expect(rec.victim).not.toContain('hitstun');
    if (legacyHitstop > 0) expect(rec.chip).toContain('hitstop');
  });
});

test.describe('Phase 4 feel recipes', () => {
  test('a recipe adds tagged cues to the timeline, one Ctrl+Z restores the move, user cues survive re-applying another recipe', async ({ studio: page }) => {
    await expect(tid(page, 'input-move-name')).toHaveValue('Light 1');
    const cueMarkers = () =>
      tid(page, 'timeline-track-cues')
        .locator('[data-testid^="timeline-cue-"][data-tl-block]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));
    expect(await cueMarkers()).toEqual([]);
    await expect(tid(page, 'toggle-hitstop')).toHaveCount(1);
    await openSection(page, 'inspector-hitstop');
    await expect(tid(page, 'toggle-hitstop')).toHaveAttribute('aria-checked', 'false');

    // ---- apply "heavy"
    await openSection(page, 'inspector-recipe');
    await tid(page, 'select-recipe').selectOption('heavy');
    const added = Number(await tid(page, 'recipe-preview').getAttribute('data-added'));
    expect(added).toBeGreaterThan(0);
    await tid(page, 'btn-apply-recipe').click();
    await expect(page.locator('[data-testid="toast-success"]').filter({ hasText: '레시피 적용' }).last()).toBeVisible();
    await expect.poll(async () => (await cueMarkers()).length).toBe(added);
    const heavyCues = await cueMarkers();
    expect(heavyCues.every((id) => id.startsWith('timeline-cue-cue_rcp_heavy_')), heavyCues.join(', ')).toBe(true);
    await expect(tid(page, 'toggle-hitstop')).toHaveAttribute('aria-checked', 'true');
    await expect(tid(page, 'toggle-hitreaction')).toHaveAttribute('aria-checked', 'true');

    // ---- one Ctrl+Z restores the whole move (cues, hitstop, reaction)
    await blurActive(page);
    await page.keyboard.press('Control+z');
    await expect.poll(cueMarkers).toEqual([]);
    await expect(tid(page, 'toggle-hitstop')).toHaveAttribute('aria-checked', 'false');
    await expect(tid(page, 'toggle-hitreaction')).toHaveAttribute('aria-checked', 'false');
    await expect(tid(page, 'btn-undo')).toBeDisabled(); // it was the only step

    // ---- a user cue survives: add a camera shake, apply light, then medium
    const cueEditor = tid(page, 'cue-editor');
    await cueEditor.scrollIntoViewIfNeeded();
    await tid(page, 'select-new-cue-type').selectOption('camera_shake');
    await tid(page, 'btn-add-cue').click();
    await expect.poll(async () => (await cueMarkers()).length).toBe(1);
    const [userMarker] = await cueMarkers();
    expect(userMarker.startsWith('timeline-cue-cue_rcp_')).toBe(false);

    await openSection(page, 'inspector-recipe');
    await tid(page, 'select-recipe').selectOption('light');
    await tid(page, 'btn-apply-recipe').click();
    await expect.poll(async () => (await cueMarkers()).some((id) => id.startsWith('timeline-cue-cue_rcp_light_'))).toBe(true);
    expect(await cueMarkers()).toContain(userMarker);

    await tid(page, 'select-recipe').selectOption('medium');
    await tid(page, 'btn-apply-recipe').click();
    await expect.poll(async () => (await cueMarkers()).some((id) => id.startsWith('timeline-cue-cue_rcp_medium_'))).toBe(true);
    const after = await cueMarkers();
    expect(after, 're-applying replaces the previous recipe cues').not.toContainEqual(expect.stringMatching(/^timeline-cue-cue_rcp_light_/));
    expect(after, 'the user cue survives both recipes').toContain(userMarker);
    await expect(tid(page, userMarker.replace('timeline-cue-', 'cue-item-'))).toBeVisible();
  });
});

test.describe('Phase 4 Total frames edit', () => {
  test('typing 62 → 8 → 80 in one gesture keeps every window / hitbox range; the commit (Enter) is one undo step back to 62', async ({ studio: page }) => {
    await expect(tid(page, 'input-total-frames')).toHaveValue('62');
    const blocks = () =>
      page.locator('[data-testid^="timeline-window-"][data-tl-block], [data-testid^="timeline-hitbox-"][data-tl-block]').evaluateAll((els) =>
        els.map((e) => `${e.getAttribute('data-testid')}:${e.getAttribute('data-start')}-${e.getAttribute('data-end')}`).sort(),
      );
    const before = await blocks();
    expect(before.length).toBeGreaterThanOrEqual(5);
    await expect(tid(page, 'btn-undo')).toBeDisabled();

    const input = tid(page, 'input-total-frames');
    await input.click();
    await input.press('Control+a');
    await page.keyboard.type('8'); // intermediate value: the move really is 8 frames for a moment
    await expect(tid(page, 'timeline-ruler')).toBeVisible();
    await page.keyboard.type('0'); // → "80"
    await expect(input).toHaveValue('80');
    await input.press('Enter'); // commit (blur)

    // all windows still there; the ones that ended on the old last frame (61) follow the new end (79)
    await expect.poll(blocks).toEqual(before.map((b) => b.replace(/-61$/, '-79')).sort());
    await expect(tid(page, 'frame-counter')).toBeVisible();
    // one undo step restores 62 and the original ranges
    await expect(tid(page, 'btn-undo')).toBeEnabled();
    await blurActive(page);
    await page.keyboard.press('Control+z');
    await expect(input).toHaveValue('62');
    await expect.poll(blocks).toEqual(before);
    await expect(tid(page, 'btn-undo')).toBeDisabled();
  });
});
