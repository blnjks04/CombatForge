import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore } from '../../store/useLabStore';
import { notifyStudioBridgeChanged, registerContactProvider, resetStudioBridge } from '../../store/studioBridge';
import type { ContactEvent } from '../../lib/feelTimeline';
import { buildFeelTimeline, predictContacts } from '../../lib/feelTimeline';
import { computeFrameAdvantage } from '../../lib/frameAdvantage';
import { SummaryBadges } from './SummaryBadges';
import { computeFeelSummary, resolveContactBasis } from './inspectorLogic';

const st = () => useCombatStore.getState();
const active = () => selectActiveMove(st())!;

function renderBadges() {
  const move = active();
  return render(<SummaryBadges move={move} player={st().project.player} />);
}

beforeEach(() => {
  resetCombatStore(); // Soulslike sample: Greatsword Light 1 (hitbox 20–25 → predicted contact F20)
  resetLabStore();
  resetStudioBridge();
  // authored reaction so the advantage badges have numbers
  st().setHitReaction(active().id, { hitstunFrames: 30 });
});
afterEach(() => resetStudioBridge());

describe('resolveContactBasis', () => {
  it('without a provider it is exactly the prediction (unchanged numbers)', () => {
    const m = active();
    const b = resolveContactBasis(m, null);
    expect(b).toMatchObject({ source: 'predicted', adviceFrame: undefined, geometryFrames: null, differs: false });
    expect(computeFeelSummary(m)).toEqual(computeFeelSummary(m, { basis: b }));
  });

  it('geometry contacts drive advantage, hit confirm and real time; differences are flagged', () => {
    const m = active();
    const geo: ContactEvent[] = [{ frame: 23, hitboxId: m.hitboxes[0].id }];
    const b = resolveContactBasis(m, geo);
    expect(b).toMatchObject({ source: 'geometry', adviceFrame: 23, frames: [23], predictedFrames: [20], differs: true });
    const f = computeFeelSummary(m, { basis: b });
    expect(f.onHit).toBe(computeFrameAdvantage(m, { contactFrame: 23 }).onHit!.advantage);
    expect(f.realTicks).toBe(buildFeelTimeline(m, geo).moveEndTick + 1);
    expect(f.startupFrames).toBe(23);
  });

  it('a 3D whiff keeps the predicted advantage but the real time of a whiff', () => {
    const m = active();
    const b = resolveContactBasis(m, []);
    expect(b).toMatchObject({ source: 'predicted', geometryWhiff: true, differs: true });
    const f = computeFeelSummary(m, { basis: b });
    expect(f.onHit).toBe(computeFrameAdvantage(m).onHit!.advantage);
    expect(f.realTicks).toBe(m.totalFrames);
    expect(f.hitstopTicks).toBe(0);
  });
});

describe('SummaryBadges contact source', () => {
  it('without a provider: predicted source, same values as before', () => {
    renderBadges();
    const src = screen.getByTestId('badge-contact-source');
    expect(src).toHaveAttribute('data-contact-source', 'predicted');
    expect(src).toHaveTextContent('contact F20 · predicted');
    const m = active();
    const tl = buildFeelTimeline(m, predictContacts(m));
    expect(screen.getByTestId('badge-real-time')).toHaveAttribute('data-ticks', String(tl.moveEndTick + 1));
    expect(screen.getByTestId('badge-adv-hit')).toHaveAttribute('data-value', String(computeFrameAdvantage(m).onHit!.advantage));
  });

  it('follows the viewport provider and re-renders on bridge changes (dummy out of range and back)', () => {
    const m = active();
    let contacts: ContactEvent[] = [{ frame: 23, hitboxId: m.hitboxes[0].id }];
    registerContactProvider(() => contacts);
    renderBadges();
    const src = () => screen.getByTestId('badge-contact-source');
    expect(src()).toHaveAttribute('data-contact-source', 'geometry');
    expect(src()).toHaveTextContent('contact F23 · 3D hit test');
    expect(src()).toHaveAttribute('data-differs', 'true');
    expect(src().getAttribute('title')).toMatch(/예측\(F20\)과 다릅니다/);
    expect(src().getAttribute('title')).toMatch(/Balance Sim/);
    expect(screen.getByTestId('badge-adv-hit')).toHaveAttribute('data-value', String(computeFrameAdvantage(m, { contactFrame: 23 }).onHit!.advantage));
    expect(screen.getByTestId('badge-adv-hit')).toHaveAttribute('data-contact-source', 'geometry');
    expect(screen.getByTestId('badge-real-time')).toHaveAttribute('data-ticks', String(buildFeelTimeline(m, contacts).moveEndTick + 1));

    // dummy moved out of range: same move, the provider now answers no contact
    contacts = [];
    act(() => notifyStudioBridgeChanged());
    expect(src()).toHaveAttribute('data-contact-source', 'predicted');
    expect(src()).toHaveAttribute('data-geometry-whiff', 'true');
    expect(src()).toHaveTextContent('3D: miss');
    expect(screen.getByTestId('badge-real-time')).toHaveAttribute('data-ticks', String(m.totalFrames));

    // and back
    contacts = [{ frame: 23, hitboxId: m.hitboxes[0].id }];
    act(() => notifyStudioBridgeChanged());
    expect(src()).toHaveAttribute('data-contact-source', 'geometry');
  });

  it('same frames as the prediction: geometry source without a difference note', () => {
    const m = active();
    registerContactProvider(() => [{ frame: 20, hitboxId: m.hitboxes[0].id }]);
    renderBadges();
    const src = screen.getByTestId('badge-contact-source');
    expect(src).toHaveAttribute('data-contact-source', 'geometry');
    expect(src).toHaveAttribute('data-differs', 'false');
    expect(src.getAttribute('title')).not.toMatch(/다릅니다/);
  });
});
