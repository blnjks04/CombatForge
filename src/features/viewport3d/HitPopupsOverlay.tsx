import { useCallback } from 'react';
import { useFrame } from '@react-three/fiber';
import { Vector3 } from 'three';
import { DUMMY } from '../../lib/constants';
import { useLabStore } from '../../store/useLabStore';
import type { Vec3 } from '../../types/combat';
import { useDisplayFrameInt } from './displayFeel';
import { POPUP_FRAMES } from './hits';
import { dummyPositionFromLab } from './studioEnv';
import { useHitEvents } from './useViewportData';
import { useViewportUi } from './viewStore';

/*
 * Floating damage / poise popups rendered as a plain DOM overlay ABOVE the canvas.
 *
 * drei's <Html> creates one React root per popup and unmounts it synchronously when the
 * Canvas tears down (tab switch), which React 19 reports as a console error. Instead, the
 * in-canvas <PopupProjector/> projects the popup anchor through the camera every frame and
 * writes screen-space CSS variables onto this overlay; popups are positioned with calc().
 */

/** Overlay element registered by HitPopupsOverlay, written to by PopupProjector. */
const overlay: { el: HTMLDivElement | null } = { el: null };
const tmp = new Vector3();

/** Popup anchor above the head of the dummy at its Lab placement (= POPUP_ORIGIN by default). */
export function getPopupOrigin(): Vec3 {
  const p = dummyPositionFromLab(useLabStore.getState().dummy);
  return [p[0], p[1] + DUMMY.height + 0.15, p[2]];
}

/** Lives inside <Canvas>. Projects the popup origin plus 1 m up / 1 m along +X into CSS pixels. */
export function PopupProjector() {
  useFrame(({ camera, size }) => {
    const el = overlay.el;
    if (!el) return;
    const [ox, oy, oz] = getPopupOrigin();
    const project = (x: number, y: number, z: number): [number, number, number] => {
      tmp.set(x, y, z).project(camera);
      return [((tmp.x + 1) / 2) * size.width, ((1 - tmp.y) / 2) * size.height, tmp.z];
    };
    const [ax, ay, az] = project(ox, oy, oz);
    const [ux, uy] = project(ox, oy + 1, oz);
    const [rx, ry] = project(ox + 1, oy, oz);
    el.style.setProperty('--ax', ax.toFixed(2));
    el.style.setProperty('--ay', ay.toFixed(2));
    el.style.setProperty('--ux', (ux - ax).toFixed(2));
    el.style.setProperty('--uy', (uy - ay).toFixed(2));
    el.style.setProperty('--rx', (rx - ax).toFixed(2));
    el.style.setProperty('--ry', (ry - ay).toFixed(2));
    el.style.visibility = az > -1 && az < 1 ? 'visible' : 'hidden';
  });
  return null;
}

/** DOM overlay sibling of the <Canvas>; one popup per landed hit, rising and fading over POPUP_FRAMES. */
export function HitPopupsOverlay() {
  const showDummy = useViewportUi((s) => s.showDummy);
  const events = useHitEvents();
  const frame = useDisplayFrameInt();
  const register = useCallback((el: HTMLDivElement | null) => {
    overlay.el = el;
  }, []);

  if (!showDummy) return null;
  const visible = events.filter((e) => frame >= e.contactFrame && frame - e.contactFrame <= POPUP_FRAMES);

  return (
    <div ref={register} className="pointer-events-none absolute inset-0 overflow-hidden" style={{ visibility: 'hidden' }} aria-hidden="true">
      {visible.map((e, k) => {
        const age = frame - e.contactFrame;
        const t = age / POPUP_FRAMES;
        const opacity = Math.max(0, 1 - t * t);
        const pop = age < 4 ? 1.35 - age * 0.09 : 1;
        // Older popups have risen further; newer ones stack below them, alternating sides.
        const lateral = (k % 2 ? 1 : -1) * 0.22 * Math.min(1, visible.length - 1);
        const rise = t * 0.7;
        const stackPx = (visible.length - 1 - k) * 40;
        return (
          <div
            key={e.hitbox.id}
            className="absolute"
            style={{
              left: `calc(var(--ax) * 1px + var(--ux) * ${rise}px + var(--rx) * ${lateral}px)`,
              top: `calc(var(--ay) * 1px + var(--uy) * ${rise}px + var(--ry) * ${lateral}px)`,
              transform: 'translate(-50%, -50%)',
            }}
          >
            <div
              className="flex flex-col items-center leading-none whitespace-nowrap select-none"
              style={{ opacity, transform: `translateY(${-stackPx}px) scale(${pop})`, textShadow: '0 1px 3px rgba(0,0,0,.9)' }}
              data-testid="hit-popup"
            >
              {e.poiseBreak && <span className="mb-0.5 text-[11px] font-black tracking-widest text-fuchsia-300">POISE BREAK</span>}
              {e.blocked && (
                <span className="mb-0.5 text-[11px] font-black tracking-widest text-sky-300" data-testid="hit-popup-guard">
                  GUARD
                </span>
              )}
              <span className={`num text-[17px] font-extrabold ${e.blocked ? 'text-slate-300' : 'text-orange-300'}`}>{Math.round(e.damage)}</span>
              {e.hurtbox && e.hurtbox.damageMultiplier !== 1 && (
                <span
                  className={`num mt-0.5 text-[11px] font-bold ${e.hurtbox.damageMultiplier > 1 ? 'text-pink-300' : 'text-slate-400'}`}
                  data-testid="hit-popup-multiplier"
                  data-multiplier={e.hurtbox.damageMultiplier}
                >
                  ×{Number(e.hurtbox.damageMultiplier.toFixed(2))} {e.hurtbox.damageMultiplier > 1 ? 'WEAK' : 'ARMOR'} · {e.hurtbox.name}
                </span>
              )}
              <span className="num mt-0.5 text-[11px] font-semibold text-sky-300">+{Math.round(e.poise)} poise</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
