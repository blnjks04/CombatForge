import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { notifyStudioBridgeChanged, registerContactProvider, registerTipSpeedProvider, resetStudioBridge } from '../../store/studioBridge';
import type { ContactEvent } from '../../lib/feelTimeline';
import { TimelinePanel } from './TimelinePanel';

/*
 * Phase 4-2: timeline readers of the Studio bridge refresh when a provider's ANSWER changes even
 * though the move did not (bridge version + useSyncExternalStore).
 */

const st = () => useCombatStore.getState();
const move = () => selectActiveMove(st())!;

beforeEach(() => {
  resetCombatStore();
  resetLabStore();
  resetStudioBridge();
});

describe('bridge version refresh', () => {
  it('cue markers, real-time readout and speed lane follow provider answers without a move edit', () => {
    let contacts: ContactEvent[] = [{ frame: 23, hitboxId: move().hitboxes[0].id }];
    let peak = 10;
    registerContactProvider(() => contacts);
    registerTipSpeedProvider((m) => Array.from({ length: m.totalFrames }, (_, i) => (i === 30 ? peak : 1)));
    const m = move();
    const hitCue = st().addFeedbackCue(m.id, { type: 'hit_flash', trigger: 'on_hit', frame: 0 })!;
    const whiffCue = st().addFeedbackCue(m.id, { type: 'screen_flash', trigger: 'on_whiff', frame: 0 })!;
    useLabStore.getState().setDisplay({ showSpeedGraph: true });
    render(<TimelinePanel />);

    const hit = () => screen.getByTestId(`timeline-cue-${hitCue}`);
    const whiff = () => screen.getByTestId(`timeline-cue-${whiffCue}`);
    expect(hit().getAttribute('data-draw-frame')).toBe('23');
    expect(hit().getAttribute('data-live')).toBe('true');
    expect(whiff().getAttribute('data-live')).toBe('false');
    const realBefore = screen.getByTestId('playback-realtime').getAttribute('data-stop-ticks');
    expect(Number(realBefore)).toBeGreaterThan(0);
    expect(screen.getByTestId('timeline-track-speed').getAttribute('data-peak')).toBe('10.00');

    // the provider now answers differently (e.g. the Lab dummy moved out of range), the move is the same
    contacts = [];
    peak = 25;
    act(() => notifyStudioBridgeChanged());
    expect(hit().getAttribute('data-live')).toBe('false');
    expect(whiff().getAttribute('data-live')).toBe('true');
    expect(screen.getByTestId('playback-realtime').getAttribute('data-stop-ticks')).toBe('0');
    expect(screen.getByTestId('timeline-track-speed').getAttribute('data-peak')).toBe('25.00');

    // and back to a (later) contact
    contacts = [{ frame: 25, hitboxId: m.hitboxes[0].id }];
    act(() => notifyStudioBridgeChanged());
    expect(hit().getAttribute('data-draw-frame')).toBe('25');
    expect(hit().getAttribute('data-live')).toBe('true');
  });

  it('unregistering the provider refreshes to the geometry-free prediction', () => {
    const off = registerContactProvider(() => []);
    const m = move();
    const hitCue = st().addFeedbackCue(m.id, { type: 'hit_flash', trigger: 'on_hit', frame: 0 })!;
    render(<TimelinePanel />);
    const hit = () => screen.getByTestId(`timeline-cue-${hitCue}`);
    expect(hit().getAttribute('data-live')).toBe('false');
    act(() => off());
    expect(hit().getAttribute('data-live')).toBe('true');
    expect(hit().getAttribute('data-draw-frame')).toBe(String(m.hitboxes[0].startFrame));
  });
});
