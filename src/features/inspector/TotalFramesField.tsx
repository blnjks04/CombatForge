import { useEffect, useId, useRef, useState } from 'react';
import { findMove } from '../../lib/combatMath';
import { MAX_TOTAL_FRAMES, MIN_TOTAL_FRAMES } from '../../lib/frames';
import { retimeFromSnapshot } from '../../lib/phaseEdit';
import { useCombatStore } from '../../store/useCombatStore';
import type { MoveData } from '../../types/combat';
import { useEditGesture } from './gesture';

const st = () => useCombatStore.getState();

/**
 * Total frames (number + slider) without data loss.
 *
 * The old field committed every keystroke through `applyTotalFrames`, so typing 80 over 62 first
 * committed 8 and permanently dropped every window after frame 7. Here a gesture (focus → blur /
 * Enter for typing, pointer-down → pointer-up for the slider) snapshots the move once and every
 * intermediate value is `retimeFromSnapshot(snapshot, n)`: 62 → 8 → 80 ends with all windows and
 * hitbox ranges intact. The gesture is ONE undo step (store batch); Esc restores the original.
 */
export function TotalFramesField({ move }: { move: MoveData }) {
  const id = useId();
  const [text, setText] = useState(String(move.totalFrames));
  const [focused, setFocused] = useState(false);
  const pointerDown = useRef(false);
  const moveId = move.id;
  const gesture = useEditGesture<MoveData>('Edit total frames', () => findMove(st().project, moveId)?.move ?? move);

  useEffect(() => {
    if (!focused) setText(String(move.totalFrames));
  }, [move.totalFrames, focused]);

  /** True while the element still owns the gesture (focused, or the slider is being dragged). */
  const live = (el: HTMLElement) => pointerDown.current || (typeof document !== 'undefined' && document.activeElement === el);

  const apply = (raw: number, el: HTMLElement) => {
    if (!Number.isFinite(raw)) return;
    const snap = gesture.ensure();
    const n = Math.round(Math.min(MAX_TOTAL_FRAMES, Math.max(MIN_TOTAL_FRAMES, raw)));
    const cur = findMove(st().project, moveId)?.move;
    if (!cur) return;
    if (cur.totalFrames !== n || n === snap.totalFrames) {
      const next = retimeFromSnapshot(snap, n);
      st().replaceMove(moveId, next, 'Edit total frames'); // inside the gesture's batch: one undo step
    }
    if (!live(el)) gesture.end();
  };

  const cancel = () => {
    gesture.cancel();
    const cur = findMove(st().project, moveId)?.move;
    setText(String(cur?.totalFrames ?? move.totalFrames));
  };

  const seconds = (move.totalFrames / (move.fps || 60)).toFixed(2);

  return (
    <div
      className="flex flex-col gap-1"
      title="타이핑·드래그 중에는 편집 시작 시점의 데이터 기준으로 재계산됩니다 (중간 값이 윈도우를 지우지 않음). 포커스 해제/Enter로 확정 = 실행 취소 1단계, Esc = 원래 값 복원."
    >
      <label htmlFor={id} className="label flex items-center justify-between">
        <span>Total frames</span>
        <span className="text-forge-400">{`f · ${seconds}s`}</span>
      </label>
      <div className="flex items-center gap-2">
        <input
          type="range"
          className="range flex-1"
          min={MIN_TOTAL_FRAMES}
          max={MAX_TOTAL_FRAMES}
          step={1}
          value={move.totalFrames}
          aria-label="Total frames slider"
          data-testid="input-total-frames-slider"
          onPointerDown={() => {
            pointerDown.current = true;
            gesture.ensure();
          }}
          onPointerUp={() => {
            pointerDown.current = false;
            gesture.end();
          }}
          onPointerCancel={() => {
            pointerDown.current = false;
            gesture.end();
          }}
          onKeyUp={(e) => {
            if (!pointerDown.current && e.key !== 'Escape') gesture.end();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && gesture.isActive()) {
              e.preventDefault();
              e.stopPropagation();
              pointerDown.current = false;
              cancel();
            }
          }}
          onBlur={() => {
            if (!pointerDown.current) gesture.end();
          }}
          onChange={(e) => apply(Number(e.target.value), e.target)}
        />
        <input
          id={id}
          type="number"
          className="input num w-20 flex-none"
          value={text}
          min={MIN_TOTAL_FRAMES}
          max={MAX_TOTAL_FRAMES}
          step={1}
          data-testid="input-total-frames"
          data-editing={focused || undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            gesture.end();
            const cur = findMove(st().project, moveId)?.move;
            setText(String(cur?.totalFrames ?? move.totalFrames));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              cancel();
              (e.target as HTMLInputElement).blur();
            }
          }}
          onChange={(e) => {
            setText(e.target.value);
            const t = e.target.value.trim();
            if (t === '') return;
            apply(Number(t), e.target);
          }}
        />
      </div>
    </div>
  );
}
