import { expect, test, tid } from './fixtures';
import { addCue, closeLab, findMove, openInspectorSection, openLab, playOnceRecorded, savedProject, undoFromBody } from './phase4-lab.helpers';

/*
 * Phase 4 Feel Lab drawer: Studio dummy placement / behaviour drive the real 3D contacts (whiff, guard),
 * A/B snapshots, batch edit (one undo step), the feel checklist and the comfort feel preset.
 * The app boots on the default preset with Greatsword Light 1 (mv_gs_l1: 62f, active 20–25, legacy
 * hitstop 7f, no cues, no reaction) selected. Every assertion reads DOM state / the saved project file.
 */

const L1 = 'mv_gs_l1';

test.describe('Phase 4 Lab', () => {
  test('dummy out of range: only on_whiff cues are live and playback has no hitstop; back in range on_hit is live again', async ({ studio: page }) => {
    const hitCue = await addCue(page, 'hit_flash', 'on_hit');
    const whiffCue = await addCue(page, 'screen_flash', 'on_whiff');

    // default dummy (1.6 m): the blade connects → on_hit live, on_whiff dimmed
    await expect(tid(page, `timeline-cue-${hitCue}`)).toHaveAttribute('data-live', 'true');
    await expect(tid(page, `timeline-cue-${whiffCue}`)).toHaveAttribute('data-live', 'false');

    await openLab(page, 'dummy');
    await tid(page, 'lab-dummy-distance').fill('6');
    await expect(tid(page, 'lab-dummy-distance')).toHaveValue('6');
    await closeLab(page);

    await expect(tid(page, `timeline-cue-${hitCue}`)).toHaveAttribute('data-live', 'false');
    await expect(tid(page, `timeline-cue-${whiffCue}`)).toHaveAttribute('data-live', 'true');
    await expect(tid(page, 'badge-contact-source')).toHaveAttribute('data-geometry-whiff', 'true');
    // real time = the plain move length (no contact → no hitstop)
    await expect(tid(page, 'playback-realtime')).toHaveAttribute('data-real-ticks', '62');
    await expect(tid(page, 'playback-realtime')).toHaveAttribute('data-stop-ticks', '0');

    const whiff = await playOnceRecorded(page);
    expect(whiff.states, `chip states while whiffing: ${whiff.states.join(' > ')}`).toContain('playing');
    expect(whiff.states).not.toContain('hitstop');
    expect(whiff.victims, `victim states while whiffing: ${whiff.victims.join(' > ')}`).toEqual(['idle']);

    // back in range: the hit returns with its (legacy 7f) hitstop
    await openLab(page, 'dummy');
    await tid(page, 'lab-dummy-distance').fill('1.6');
    await closeLab(page);
    await expect(tid(page, `timeline-cue-${hitCue}`)).toHaveAttribute('data-live', 'true');
    await expect(tid(page, `timeline-cue-${whiffCue}`)).toHaveAttribute('data-live', 'false');
    await expect(tid(page, 'playback-realtime')).toHaveAttribute('data-stop-ticks', '7');
    const hit = await playOnceRecorded(page);
    expect(hit.states, `chip states on a hit: ${hit.states.join(' > ')}`).toContain('hitstop');
    expect(hit.victims).toContain('hitstop');
  });

  test('guard dummy: an authored reaction becomes blockstun, the contact basis says guard, idle again = hitstun', async ({ studio: page }) => {
    // author hitstop + reaction with the default recipe ("Medium hit": flinch 17f, blockstun, on_block cue)
    await openInspectorSection(page, 'inspector-recipe');
    await tid(page, 'btn-apply-recipe').click();
    await expect(tid(page, 'toggle-hitreaction')).toHaveAttribute('aria-checked', 'true');
    const blockCue = await page
      .locator('[data-testid^="timeline-cue-"][data-trigger="on_block"]')
      .first()
      .getAttribute('data-testid');
    expect(blockCue, 'the recipe adds an on_block cue').toBeTruthy();

    await openLab(page, 'dummy');
    await tid(page, 'lab-dummy-behavior-guard').click();
    await expect(tid(page, 'lab-dummy-behavior-guard')).toHaveAttribute('aria-pressed', 'true');
    await closeLab(page);

    await expect(tid(page, 'badge-contact-source')).toHaveAttribute('data-contact-source', 'geometry');
    await expect(tid(page, 'badge-contact-source')).toContainText('(guard)');
    await expect(tid(page, blockCue!)).toHaveAttribute('data-live', 'true');
    for (const id of await page.locator('[data-testid^="timeline-cue-"][data-trigger="on_hit"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!)))
      await expect(tid(page, id), `${id} (on_hit) is not live while the dummy guards`).toHaveAttribute('data-live', 'false');

    const guarded = await playOnceRecorded(page);
    expect(guarded.victims, `victim states while guarding: ${guarded.victims.join(' > ')}`).toContain('blockstun');
    expect(guarded.victims).not.toContain('hitstun');
    expect(guarded.victims.indexOf('hitstop')).toBeLessThan(guarded.victims.indexOf('blockstun'));

    await openLab(page, 'dummy');
    await tid(page, 'lab-dummy-behavior-idle').click();
    await closeLab(page);
    await expect(tid(page, 'badge-contact-source')).not.toContainText('(guard)');
    const hit = await playOnceRecorded(page);
    expect(hit.victims, `victim states on a clean hit: ${hit.victims.join(' > ')}`).toContain('hitstun');
    expect(hit.victims).not.toContain('blockstun');
  });

  test('A/B: snapshot, edit, diff row, swap restores the snapshot, one Ctrl+Z brings the edit back', async ({ studio: page }) => {
    await expect(tid(page, 'input-base-damage')).toHaveValue('95');
    await openLab(page, 'ab');
    await expect(tid(page, 'lab-ab-empty')).toBeVisible();
    await tid(page, 'lab-ab-take').click();
    await expect(page.locator('[data-testid^="lab-ab-item-"]')).toHaveCount(1);
    await closeLab(page);

    await tid(page, 'input-base-damage').fill('99');
    await tid(page, 'input-base-damage').press('Tab');
    await expect(tid(page, 'input-base-damage')).toHaveValue('99');

    await openLab(page, 'ab');
    const compare = page.locator('[data-testid^="lab-ab-compare-"]').first();
    await compare.click();
    await expect(compare).toHaveAttribute('aria-pressed', 'true');
    await expect(tid(page, 'lab-ab-diff')).toBeVisible();
    const row = page.locator('[data-testid="lab-ab-diff-row"][data-key="s.damage"]');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('95');
    await expect(row).toContainText('99');
    // only that number changed
    await expect(page.locator('[data-testid="lab-ab-diff-row"]')).toHaveCount(1);

    await page.locator('[data-testid^="lab-ab-swap-"]').first().click();
    await expect(tid(page, 'input-base-damage')).toHaveValue('95');
    // the live version before the swap is kept as a new snapshot
    await expect(page.locator('[data-testid^="lab-ab-item-"]')).toHaveCount(2);
    expect(findMove(await savedProject(page), L1).baseDamage).toBe(95);

    await undoFromBody(page);
    await expect(tid(page, 'input-base-damage')).toHaveValue('99');
    expect(findMove(await savedProject(page), L1).baseDamage).toBe(99);
  });

  test('batch edit: filtered Greatsword "Light" moves change together and one Ctrl+Z restores all of them', async ({ studio: page }) => {
    const before = await savedProject(page);
    const gs = before.weapons.find((w: { id: string }) => w.id === 'wpn_greatsword');
    const lights = gs.moves.filter((m: { name: string }) => /light/i.test(m.name));
    expect(lights.length).toBe(3);

    await openLab(page, 'batch');
    await tid(page, 'lab-batch-weapon').selectOption('wpn_greatsword');
    await tid(page, 'lab-batch-name').fill('Light');
    await expect(tid(page, 'lab-batch-count')).toHaveAttribute('data-count', '3');
    await tid(page, 'lab-batch-value-hitstopAttacker').fill('3');
    await tid(page, 'lab-batch-value-hitstopVictim').fill('3');
    await tid(page, 'lab-batch-value-recovery').fill('-4');
    const rows = page.locator('[data-testid="lab-batch-row"]');
    await expect(rows).toHaveCount(3);
    expect((await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-move-id')))).sort()).toEqual(lights.map((m: { id: string }) => m.id).sort());
    await expect(rows.and(page.locator('[data-changed="true"]'))).toHaveCount(3);

    // (older toasts expire on their own timer, so look for this one instead of counting)
    await tid(page, 'lab-batch-apply').click();
    await expect(page.locator('[data-testid="toast-success"]').filter({ hasText: '3개 무브' }).last()).toBeVisible();

    const after = await savedProject(page);
    for (const m of lights) {
      const a = findMove(after, m.id);
      expect(a.hitstopFrames, `${m.name} hitstop +3`).toBe(m.hitstopFrames + 3);
      expect(a.totalFrames, `${m.name} recovery −4`).toBe(m.totalFrames - 4);
    }
    // moves outside the filter are untouched
    const others = gs.moves.filter((m: { name: string }) => !/light/i.test(m.name));
    for (const m of others) expect(findMove(after, m.id)).toEqual(m);

    await undoFromBody(page);
    const undone = await savedProject(page);
    for (const m of gs.moves) expect(findMove(undone, m.id), `${m.name} restored by ONE undo`).toEqual(m);
  });

  test('checklist reacts to edits: a missing-cue finding clears, a frame-triggered impact cue is flagged and fixed', async ({ studio: page }) => {
    const rules = () => page.locator('[data-testid="lab-check-item"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-rule')!));
    const count = async () => Number(await tid(page, 'lab-checklist-count').getAttribute('data-count'));

    const sorted = async () => (await rules()).sort();
    // Light 1 (contact F20, no cue, no reaction): cue-less, no reaction, and a 20f startup without any
    // anticipation cue before the contact
    await openLab(page, 'checklist');
    const r0 = await sorted();
    expect(r0).toEqual(['no_feedback_cue', 'no_reaction', 'slow_startup_no_anticipation']);
    expect(await count()).toBe(3);
    await closeLab(page);

    // a frame-triggered impact cue (added at the playhead, F0): no longer cue-less, the F0 cue counts as
    // anticipation before the contact, but it is flagged as "impact on frame trigger" (plays on a whiff)
    const cue = await addCue(page, 'sfx_impact');
    await expect(tid(page, `cue-trigger-${cue}`)).toHaveValue('frame');
    await openLab(page, 'checklist');
    await expect.poll(sorted).toEqual(['impact_on_frame_trigger', 'no_reaction']);
    expect(await count()).toBe(2);

    // the fix action switches the cue to on_hit: that finding goes, and as the cue now fires at the
    // contact the slow startup has no anticipation again
    await tid(page, 'lab-check-action-impact_on_frame_trigger-0').click();
    await expect.poll(sorted).toEqual(['no_reaction', 'slow_startup_no_anticipation']);
    expect(await count()).toBe(2);
    await closeLab(page);
    await expect(tid(page, `cue-trigger-${cue}`)).toHaveValue('on_hit');
  });

  test('comfort feel preset: one click sets reduced shake / flash and no slow-mo in the project, Ctrl+Z returns to as authored', async ({ studio: page }) => {
    await openLab(page, 'feel');
    await expect(tid(page, 'lab-feel-status')).toHaveAttribute('data-state', 'authored');
    await expect(tid(page, 'lab-feel-reset')).toBeDisabled();
    expect((await savedProject(page)).feelOptions).toBeUndefined();

    await tid(page, 'lab-feel-comfort').click();
    await expect(tid(page, 'lab-feel-status')).toHaveAttribute('data-state', 'comfort');
    await expect(tid(page, 'lab-feel-shakeScale')).toHaveValue('0.35');
    await expect(tid(page, 'lab-feel-flashScale')).toHaveValue('0.25');
    await expect(tid(page, 'lab-feel-slowMoScale')).toHaveValue('0');
    await expect(tid(page, 'lab-feel-hitstopScale')).toHaveValue('1');
    await expect(tid(page, 'lab-feel-rumbleScale')).toHaveValue('1');
    expect((await savedProject(page)).feelOptions).toMatchObject({ shakeScale: 0.35, flashScale: 0.25, slowMoScale: 0, hitstopScale: 1, rumbleScale: 1 });

    await undoFromBody(page);
    await expect(tid(page, 'lab-feel-status')).toHaveAttribute('data-state', 'authored');
    await expect(tid(page, 'lab-feel-shakeScale')).toHaveValue('1');
    expect((await savedProject(page)).feelOptions).toBeUndefined();
  });
});
