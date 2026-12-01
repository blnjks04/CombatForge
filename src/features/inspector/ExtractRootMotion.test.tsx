import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createEmptyProject } from '../../lib/factories';
import { extractClipRootMotion, readMotionAsset } from '../../lib/motion/motionAsset';
import { buildFixtureGlb } from '../../lib/motion/testGlb';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { buildLoadedModel, parseGltf } from '../viewport3d/modelLoader';
import { useModelStore } from '../viewport3d/modelStore';
import { ExtractRootMotionButton } from './ExtractRootMotion';

const st = () => useCombatStore.getState();
const active = () => selectActiveMove(st())!;

async function loadFixture() {
  const model = buildLoadedModel(await parseGltf(buildFixtureGlb({ texture: false })), 'fixture.glb');
  useModelStore.getState().setModel(model);
  return model;
}

function Harness() {
  const move = useCombatStore((s) => selectActiveMove(s))!;
  return <ExtractRootMotionButton move={move} />;
}

describe('Inspector: extract root motion from clip', () => {
  beforeEach(() => resetCombatStore(createEmptyProject('Test')));
  afterEach(() => useModelStore.getState().clear());

  it('is disabled without a loaded model', () => {
    render(<Harness />);
    expect(screen.getByTestId('btn-extract-rootmotion')).toBeDisabled();
  });

  it('writes the clip root motion in one undo step and shows the fit error', async () => {
    await loadFixture();
    const id = active().id;
    st().setClipBinding(id, { clipName: 'StepTurn' });
    st().updateMove(id, { totalFrames: 60 });
    render(<Harness />);
    const before = st().past.length;
    fireEvent.click(screen.getByTestId('btn-extract-rootmotion'));
    const m = active();
    expect(st().past.length).toBe(before + 1);
    expect(m.totalFrames).toBe(60);
    expect(m.clipBinding).toEqual({ clipName: 'StepTurn', rootMotionBone: 'root' });
    // same numbers as the headless reader (the MCP tools) on the same bytes and grid
    const headless = extractClipRootMotion(await readMotionAsset(buildFixtureGlb({ texture: false })), 'StepTurn', {
      move: { totalFrames: 60, clipBinding: { clipName: 'StepTurn' }, animSpeed: undefined },
    });
    expect(m.rootMotion!.map(({ id: _i, ...s }) => s)).toEqual(headless.segments.map(({ id: _i, ...s }) => s));
    expect(screen.getByTestId('rootmotion-extract-fit').textContent).toMatch(/±\d+\.\d cm · \d+\.\d°/);
    st().undo();
    expect(active().rootMotion ?? []).toEqual([]);
    expect(active().clipBinding).toEqual({ clipName: 'StepTurn' });
  });

  it('an in-place clip changes nothing', async () => {
    await loadFixture();
    const id = active().id;
    st().setClipBinding(id, { clipName: 'Idle' });
    render(<Harness />);
    const before = st().past.length;
    const snapshot = JSON.stringify(active());
    fireEvent.click(screen.getByTestId('btn-extract-rootmotion'));
    expect(st().past.length).toBe(before);
    expect(JSON.stringify(active())).toBe(snapshot);
    expect(screen.getByTestId('rootmotion-extract-fit')).toHaveTextContent('제자리');
  });
});
