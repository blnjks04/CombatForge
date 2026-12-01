import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { AnimationClip, Object3D } from 'three';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { createEmptyProject } from '../../lib/factories';
import { getPhaseLength } from '../../lib/phaseEdit';
import { resetCombatStore, selectActiveEnemy, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore } from '../../store/useLabStore';
import { useModelStore } from '../viewport3d/modelStore';
import { InspectorPanel } from './InspectorPanel';
import { __resetSectionMemory } from './ui';

const st = () => useCombatStore.getState();
const active = () => selectActiveMove(st())!;
const tid = (id: string) => screen.getByTestId(id);

beforeEach(() => {
  __resetSectionMemory();
  resetLabStore();
});

describe('Quick phase buttons', () => {
  beforeEach(() => resetCombatStore(createDefaultProject()));
  afterEach(() => vi.restoreAllMocks());

  // "rapid" = within the store's wall-clock COALESCE_MS (800): pin the clock so a stall under
  // full-suite load cannot split the two clicks (first, cold render of the file: longer timeout)
  it('show each phase length and ripple ±1 (Shift ±5), rapid clicks coalesce into one undo step', { timeout: 20_000 }, () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    render(<InspectorPanel />);
    const m0 = active();
    const startup0 = getPhaseLength(m0, 'startup');
    expect(tid('phase-len-startup')).toHaveTextContent(`${startup0}f`);
    const activeStart0 = m0.windows.find((w) => w.type === 'active')!.startFrame;
    const pastBefore = st().past.length;

    fireEvent.click(tid('btn-phase-startup-inc'));
    fireEvent.click(tid('btn-phase-startup-inc'));
    expect(getPhaseLength(active(), 'startup')).toBe(startup0 + 2);
    expect(active().totalFrames).toBe(m0.totalFrames + 2);
    expect(active().windows.find((w) => w.type === 'active')!.startFrame).toBe(activeStart0 + 2);
    expect(active().hitboxes[0].startFrame).toBe(m0.hitboxes[0].startFrame + 2);
    expect(st().past.length).toBe(pastBefore + 1);
    expect(tid('phase-len-startup')).toHaveTextContent(`${startup0 + 2}f`);

    fireEvent.click(tid('btn-phase-recovery-dec'), { shiftKey: true });
    expect(getPhaseLength(active(), 'recovery')).toBe(getPhaseLength(m0, 'recovery') - 5);
    expect(active().windows).toHaveLength(m0.windows.length);

    act(() => st().undo());
    act(() => st().undo());
    expect(active()).toEqual(m0);
  });
});

describe('Hitstop section', () => {
  beforeEach(() => resetCombatStore(createDefaultProject()));

  it('is collapsed + legacy by default; enable / edit / link / clear', () => {
    render(<InspectorPanel />);
    const sec = tid('inspector-hitstop');
    expect(sec).toHaveAttribute('data-open', 'false');
    expect(tid('toggle-hitstop')).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(tid('toggle-hitstop'));
    const legacy = active().hitstopFrames;
    expect(active().hitstop).toMatchObject({ attackerFrames: legacy, victimFrames: legacy, mode: 'freeze' });
    expect(sec).toHaveAttribute('data-open', 'true');

    // linked by default: editing attacker edits both
    fireEvent.change(tid('input-hitstop-attacker'), { target: { value: '9' } });
    expect(active().hitstop).toMatchObject({ attackerFrames: 9, victimFrames: 9 });
    fireEvent.click(tid('btn-hitstop-link'));
    fireEvent.change(tid('input-hitstop-victim'), { target: { value: '14' } });
    expect(active().hitstop).toMatchObject({ attackerFrames: 9, victimFrames: 14 });
    // clamp to FEEL_LIMITS
    fireEvent.change(tid('input-hitstop-victim'), { target: { value: '999' } });
    expect(active().hitstop!.victimFrames).toBe(60);

    expect(tid('input-hitstop-slowscale')).toBeDisabled();
    fireEvent.change(tid('select-hitstop-mode'), { target: { value: 'slow' } });
    fireEvent.change(tid('input-hitstop-slowscale'), { target: { value: '0.2' } });
    fireEvent.change(tid('input-hitstop-shake'), { target: { value: '0.08' } });
    fireEvent.change(tid('input-hitstop-attacker-shake'), { target: { value: '0.01' } });
    expect(active().hitstop).toMatchObject({ mode: 'slow', slowScale: 0.2, shakeAmplitude: 0.08, attackerShakeAmplitude: 0.01 });

    fireEvent.click(tid('toggle-hitstop'));
    expect('hitstop' in active()).toBe(false);
    expect(tid('hitstop-legacy-hint')).toBeInTheDocument();
  });
});

describe('Hit reaction section + feel badges', () => {
  beforeEach(() => resetCombatStore(createDefaultProject()));

  it('badges show "—" without a reaction and numbers once one is authored', () => {
    render(<InspectorPanel />);
    expect(tid('badge-adv-hit')).toHaveTextContent('—');
    expect(tid('badge-adv-block')).toHaveTextContent('—');
    expect(tid('badge-adv-hit').getAttribute('title')).toMatch(/Hit reaction/);
    expect(tid('badge-real-time')).toHaveTextContent(/\d+f/);
    expect(tid('badge-tick-risk')).toHaveAttribute('data-risk');
    expect(tid('badge-input-buffer')).toHaveTextContent('10f');

    fireEvent.click(tid('toggle-hitreaction'));
    expect(active().hitReaction).toMatchObject({ type: 'flinch', hitstunFrames: 16 });
    fireEvent.change(tid('input-reaction-hitstun'), { target: { value: '40' } });
    fireEvent.change(tid('input-reaction-blockstun'), { target: { value: '12' } });
    fireEvent.change(tid('input-reaction-kb-meters'), { target: { value: '0.8' } });
    fireEvent.change(tid('input-reaction-kb-frames'), { target: { value: '20' } });
    fireEvent.change(tid('select-reaction-kb-easing'), { target: { value: 'linear' } });
    fireEvent.change(tid('input-reaction-guard-stamina'), { target: { value: '35' } });
    expect(screen.queryByTestId('input-reaction-launch')).toBeNull();
    fireEvent.change(tid('select-reaction-type'), { target: { value: 'launch' } });
    fireEvent.change(tid('input-reaction-launch'), { target: { value: '1.5' } });
    expect(active().hitReaction).toMatchObject({
      type: 'launch',
      hitstunFrames: 40,
      blockstunFrames: 12,
      knockbackMeters: 0.8,
      knockbackFrames: 20,
      knockbackEasing: 'linear',
      guardStaminaDamage: 35,
      launchHeightMeters: 1.5,
    });
    expect(tid('badge-adv-hit').getAttribute('data-value')).toMatch(/^-?\d+$/);
    expect(tid('badge-adv-hit')).not.toHaveTextContent('—');
    expect(tid('badge-adv-block').getAttribute('data-value')).toMatch(/^-?\d+$/);
    expect(['ok', 'tight', 'none']).toContain(tid('badge-hit-confirm').getAttribute('data-verdict'));

    fireEvent.click(tid('toggle-hitreaction'));
    expect('hitReaction' in active()).toBe(false);
    expect(tid('badge-adv-hit')).toHaveTextContent('—');
  });
});

describe('Input & charge, targeting, hurtbox windows, anim speed, clip binding', () => {
  beforeEach(() => resetCombatStore(createEmptyProject('T')));
  afterEach(() => useModelStore.getState().clear());

  it('input buffer and charge: enable / edit / clear', () => {
    render(<InspectorPanel />);
    fireEvent.click(tid('inspector-input-header'));
    expect(tid('input-input-buffer')).toBeDisabled();
    fireEvent.click(tid('toggle-input-buffer'));
    expect(active().inputBufferFrames).toBe(10);
    fireEvent.change(tid('input-input-buffer'), { target: { value: '6' } });
    expect(active().inputBufferFrames).toBe(6);
    expect(tid('badge-input-buffer')).toHaveTextContent('6f');
    fireEvent.click(tid('toggle-input-buffer'));
    expect('inputBufferFrames' in active()).toBe(false);

    fireEvent.click(tid('toggle-charge'));
    expect(active().charge).toBeDefined();
    fireEvent.change(tid('input-charge-hold-frame'), { target: { value: '5' } });
    fireEvent.change(tid('input-charge-max-hold'), { target: { value: '90' } });
    fireEvent.change(tid('input-charge-dmg-scale'), { target: { value: '2.5' } });
    fireEvent.change(tid('input-charge-poise-scale'), { target: { value: '9' } });
    fireEvent.change(tid('input-charge-stamina'), { target: { value: '12' } });
    expect(active().charge).toEqual({ holdFrame: 5, maxHoldFrames: 90, damageScaleMax: 2.5, poiseScaleMax: 5, staminaPerSec: 12 });
    fireEvent.click(tid('toggle-charge'));
    expect('charge' in active()).toBe(false);
  });

  it('targeting + motion warp: enable / edit / clear', () => {
    render(<InspectorPanel />);
    fireEvent.click(tid('toggle-targeting'));
    fireEvent.change(tid('input-target-turnrate'), { target: { value: '540' } });
    fireEvent.change(tid('input-target-track-until'), { target: { value: '14' } });
    expect(active().targeting).toMatchObject({ turnRateDegPerSec: 540, trackUntilFrame: 14 });
    fireEvent.click(tid('toggle-warp'));
    fireEvent.change(tid('input-warp-end'), { target: { value: '20' } });
    fireEvent.change(tid('input-warp-max'), { target: { value: '4' } });
    fireEvent.change(tid('input-warp-stop'), { target: { value: '1' } });
    expect(active().targeting!.warp).toEqual({ startFrame: 0, endFrame: 20, maxMeters: 4, stopDistance: 1 });
    fireEvent.click(tid('toggle-warp'));
    expect(active().targeting!.warp).toBeUndefined();
    fireEvent.click(tid('toggle-targeting'));
    expect('targeting' in active()).toBe(false);
  });

  it('hurtbox windows: add at the playhead, edit, select, delete', () => {
    render(<InspectorPanel />);
    act(() => st().setCurrentFrame(4));
    fireEvent.click(tid('btn-add-hurtbox-window'));
    const w = active().hurtboxWindows![0];
    expect(w.startFrame).toBe(4);
    expect(st().selectedHurtboxWindowId).toBe(w.id);
    fireEvent.change(tid(`hurtbox-window-end-${w.id}`), { target: { value: '9' } });
    fireEvent.change(tid(`hurtbox-window-height-${w.id}`), { target: { value: '0.4' } });
    fireEvent.change(tid(`hurtbox-window-radius-${w.id}`), { target: { value: '0.1' } });
    expect(active().hurtboxWindows![0]).toMatchObject({ startFrame: 4, endFrame: 9, heightScale: 0.4, radiusScale: 0.2 });
    fireEvent.click(tid(`btn-delete-hurtbox-window-${w.id}`));
    expect(active().hurtboxWindows).toHaveLength(0);
  });

  it('anim speed: segments never overlap; clip binding from the loaded rig', () => {
    render(<InspectorPanel />);
    act(() => st().setCurrentFrame(0));
    fireEvent.click(tid('btn-add-anim-speed'));
    const a = active().animSpeed![0];
    expect(a).toMatchObject({ startFrame: 0, endFrame: 7 });
    // a second add at the same playhead goes to the first free frame
    fireEvent.click(tid('btn-add-anim-speed'));
    const b = active().animSpeed![1];
    expect(b.startFrame).toBe(8);
    // growing A into B is clamped at B's start − 1
    fireEvent.change(tid(`anim-speed-end-${a.id}`), { target: { value: '20' } });
    expect(active().animSpeed!.find((s) => s.id === a.id)!.endFrame).toBe(7);
    fireEvent.change(tid(`anim-speed-rate-${a.id}`), { target: { value: '2' } });
    expect(active().animSpeed!.find((s) => s.id === a.id)!.rate).toBe(2);
    fireEvent.click(tid(`btn-delete-anim-speed-${b.id}`));
    expect(active().animSpeed).toHaveLength(1);

    act(() =>
      useModelStore.getState().setModel({
        id: 'm',
        fileName: 'hero.glb',
        scene: {} as Object3D,
        clips: [{ name: 'Slash', duration: 1.2 } as AnimationClip, { name: 'Idle', duration: 2 } as AnimationClip],
        bones: [],
        fitScale: 1,
      }),
    );
    const sel = tid('select-clip-binding') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(['', 'Slash', 'Idle']);
    fireEvent.change(sel, { target: { value: 'Slash' } });
    expect(active().clipBinding).toEqual({ clipName: 'Slash' });
    fireEvent.change(tid('input-clip-start'), { target: { value: '0.25' } });
    expect(active().clipBinding).toEqual({ clipName: 'Slash', startTimeSec: 0.25 });
    fireEvent.click(tid('btn-clear-clip-binding'));
    expect('clipBinding' in active()).toBe(false);
  });
});

describe('Hurtboxes (player body + active enemy)', () => {
  beforeEach(() => resetCombatStore(createDefaultProject()));

  it('add / select / edit / duplicate / delete on both lists', () => {
    render(<InspectorPanel />);
    fireEvent.click(tid('inspector-hurtboxes-header'));
    fireEvent.click(tid('btn-add-player-hurtbox'));
    const p = st().project.playerHurtboxes![0];
    expect(st().selectedHurtboxId).toBe(p.id);
    expect(tid('hurtbox-editor')).toBeInTheDocument();
    fireEvent.change(tid('input-hurtbox-name'), { target: { value: 'Torso' } });
    fireEvent.change(tid('input-hurtbox-pos-y'), { target: { value: '1.2' } });
    fireEvent.change(tid('input-hurtbox-dmg-mult'), { target: { value: '0.8' } });
    fireEvent.change(tid('select-hurtbox-shape'), { target: { value: 'box' } });
    expect(st().project.playerHurtboxes![0]).toMatchObject({ name: 'Torso', shape: 'box', damageMultiplier: 0.8 });
    expect(st().project.playerHurtboxes![0].position[1]).toBe(1.2);

    const enemyId = selectActiveEnemy(st())!.id;
    fireEvent.click(tid('btn-add-enemy-hurtbox'));
    fireEvent.click(tid('btn-add-enemy-hurtbox'));
    const list = () => selectActiveEnemy(st())!.hurtboxes!;
    expect(list()).toHaveLength(2);
    expect(list()[1]).toMatchObject({ name: 'Weak Point 1', damageMultiplier: 1.5 });
    const weak = list()[1];
    fireEvent.click(tid(`hurtbox-item-${weak.id}`));
    expect(st().selectedHurtboxId).toBe(weak.id);
    fireEvent.change(tid('input-hurtbox-dmg-mult'), { target: { value: '2' } });
    expect(list()[1].damageMultiplier).toBe(2);
    fireEvent.click(tid(`btn-duplicate-hurtbox-${weak.id}`));
    expect(list()).toHaveLength(3);
    expect(list()[2]).toMatchObject({ name: 'Weak Point 1 copy', damageMultiplier: 2 });
    expect(list()[2].id).not.toBe(weak.id);
    fireEvent.click(tid(`btn-delete-hurtbox-${weak.id}`));
    expect(list().map((h) => h.id)).not.toContain(weak.id);
    expect(st().project.enemies.find((e) => e.id === enemyId)!.hurtboxes).toHaveLength(2);
    fireEvent.click(tid(`btn-delete-hurtbox-${p.id}`));
    expect(st().project.playerHurtboxes).toHaveLength(0);
  });
});

describe('v3 fields on existing editors', () => {
  beforeEach(() => resetCombatStore(createDefaultProject()));

  it('cancel windows get a condition select (absent = always)', () => {
    const m = active();
    const id = st().addWindow(m.id, 'move_cancel', 40, 61)!;
    render(<InspectorPanel />);
    const sel = tid(`window-condition-${id}`) as HTMLSelectElement;
    expect(sel.value).toBe('always');
    fireEvent.change(sel, { target: { value: 'on_hit' } });
    expect(active().windows.find((w) => w.id === id)!.condition).toBe('on_hit');
    fireEvent.change(sel, { target: { value: 'always' } });
    expect('condition' in active().windows.find((w) => w.id === id)!).toBe(false);
    // non-cancel windows have none
    const activeWin = active().windows.find((w) => w.type === 'active')!;
    expect(screen.queryByTestId(`window-condition-${activeWin.id}`)).toBeNull();
  });

  it('cue editor: trigger / delay / hitbox filter and the new kinds with their params; preview works for all', () => {
    render(<InspectorPanel />);
    const m = active();
    fireEvent.change(tid('select-new-cue-type'), { target: { value: 'sfx_impact' } });
    fireEvent.click(tid('btn-add-cue'));
    const cue = active().feedbackCues!.at(-1)!;
    expect(tid(`cue-hitbox-${cue.id}`)).toBeDisabled();
    fireEvent.change(tid(`cue-trigger-${cue.id}`), { target: { value: 'on_hit' } });
    fireEvent.change(tid(`cue-delay-${cue.id}`), { target: { value: '3' } });
    fireEvent.change(tid(`cue-hitbox-${cue.id}`), { target: { value: m.hitboxes[0].id } });
    expect(active().feedbackCues!.find((c) => c.id === cue.id)).toMatchObject({ trigger: 'on_hit', delayFrames: 3, hitboxId: m.hitboxes[0].id });
    fireEvent.change(tid(`cue-trigger-${cue.id}`), { target: { value: 'frame' } });
    const back = active().feedbackCues!.find((c) => c.id === cue.id)!;
    expect('trigger' in back).toBe(false);
    expect('hitboxId' in back).toBe(false);
    fireEvent.change(tid(`cue-delay-${cue.id}`), { target: { value: '' } });
    expect('delayFrames' in active().feedbackCues!.find((c) => c.id === cue.id)!).toBe(false);

    const kinds = ['rumble', 'hit_flash', 'screen_flash', 'fov_kick', 'slow_mo'] as const;
    for (const k of kinds) {
      fireEvent.change(tid('select-new-cue-type'), { target: { value: k } });
      fireEvent.click(tid('btn-add-cue'));
    }
    const byType = (t: string) => active().feedbackCues!.find((c) => c.type === t)!;
    fireEvent.change(tid(`cue-color-${byType('hit_flash').id}`), { target: { value: '#ff0000' } });
    fireEvent.change(tid(`cue-color-${byType('screen_flash').id}`), { target: { value: '#00ff00' } });
    fireEvent.change(tid(`cue-fov-${byType('fov_kick').id}`), { target: { value: '-8' } });
    fireEvent.change(tid(`cue-timescale-${byType('slow_mo').id}`), { target: { value: '0.25' } });
    fireEvent.change(tid(`cue-duration-${byType('rumble').id}`), { target: { value: '20' } });
    expect(byType('hit_flash').color).toBe('#ff0000');
    expect(byType('screen_flash').color).toBe('#00ff00');
    expect(byType('fov_kick').fovDeg).toBe(-8);
    expect(byType('slow_mo').timeScale).toBe(0.25);
    expect(byType('rumble').durationFrames).toBe(20);
    for (const k of kinds) {
      const id = byType(k).id;
      expect(() => fireEvent.click(tid(`btn-preview-cue-${id}`))).not.toThrow();
      expect(tid(`cue-preview-flash-${id}`)).toBeInTheDocument();
    }
  });

  it('combo links: condition / blend / direction and a classification', () => {
    const m = active();
    const link = m.nextCombos[0];
    expect(link).toBeDefined();
    render(<InspectorPanel />);
    const links = tid('inspector-links');
    fireEvent.change(within(links).getByTestId(`link-condition-${link.id}`), { target: { value: 'on_hit' } });
    fireEvent.change(within(links).getByTestId(`input-link-blend-${link.id}`), { target: { value: '6' } });
    fireEvent.change(within(links).getByTestId(`link-direction-${link.id}`), { target: { value: 'forward' } });
    expect(active().nextCombos[0]).toMatchObject({ condition: 'on_hit', blendFrames: 6, direction: 'forward' });
    // no reaction on the source yet → unknown
    expect(tid(`link-class-${link.id}`)).toHaveAttribute('data-kind', 'unknown');
    act(() => st().setHitReaction(m.id, { hitstunFrames: 60 }));
    expect(['true_combo', 'link_gap', 'unreachable']).toContain(tid(`link-class-${link.id}`).getAttribute('data-kind'));
    fireEvent.change(within(links).getByTestId(`link-direction-${link.id}`), { target: { value: 'any' } });
    fireEvent.change(within(links).getByTestId(`link-condition-${link.id}`), { target: { value: 'always' } });
    fireEvent.change(within(links).getByTestId(`input-link-blend-${link.id}`), { target: { value: '' } });
    const l = active().nextCombos[0];
    expect('direction' in l || 'condition' in l || 'blendFrames' in l).toBe(false);
  });
});
