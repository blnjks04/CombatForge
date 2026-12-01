import { useLayoutEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import { Object3D } from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { useCombatStore } from '../../../store/useCombatStore';
import { type GizmoMode, type GizmoSpace, type GizmoVolume, type HitboxTransformPatch, type ProxyTransform, gizmoPatch, hitboxToProxy, patchChangesHitbox } from '../gizmoMath';
import { gizmoDrag } from '../viewStore';

const GIZMO_SIZE = 1;
const MODE_LABEL: Record<GizmoMode, string> = { translate: 'move', rotate: 'rotate', scale: 'scale' };

function applyProxy(proxy: Object3D, v: GizmoVolume): void {
  const p = hitboxToProxy(v);
  proxy.position.set(p.position[0], p.position[1], p.position[2]);
  proxy.quaternion.set(p.quaternion[0], p.quaternion[1], p.quaternion[2], p.quaternion[3]);
  proxy.scale.set(1, 1, 1);
  proxy.updateMatrixWorld();
}

function readProxy(proxy: Object3D): ProxyTransform {
  const q = proxy.quaternion;
  return {
    position: [proxy.position.x, proxy.position.y, proxy.position.z],
    quaternion: [q.x, q.y, q.z, q.w],
    scale: [proxy.scale.x, proxy.scale.y, proxy.scale.z],
  };
}

interface OrbitLike {
  enabled: boolean;
}

export interface GizmoTarget {
  /** Stable identity of the edited volume (remounts the gizmo when it changes). */
  key: string;
  /** "hitbox" / "hurtbox": used in the undo label. */
  kind: string;
  /** Current data of the volume from the store (undefined when it no longer exists). */
  read: () => GizmoVolume | undefined;
  /** Writes a transform patch through the store (called inside beginBatch / endBatch). */
  write: (patch: HitboxTransformPatch) => void;
}

/**
 * 3D transform gizmo (three.js TransformControls) on one volume (hitbox or hurtbox). The handle
 * drives an invisible proxy in the volume's own space (the parent group: character root, bone
 * frame or the dummy's placement); the helper itself is added at the scene root. One undo step per
 * drag: beginBatch on press, live writes while dragging, endBatch / cancelBatch on release; Escape
 * (useGizmoHotkeys → gizmoDrag.cancel) reverts the drag. OrbitControls is disabled while dragging.
 */
export function TransformGizmo({ target, volume, mode, space }: { target: GizmoTarget; volume: GizmoVolume; mode: GizmoMode; space: GizmoSpace }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const connected = useThree((s) => s.events.connected) as HTMLElement | undefined;
  const get = useThree((s) => s.get);
  const proxy = useMemo(() => {
    const o = new Object3D();
    o.name = `${target.kind}-gizmo-proxy`;
    return o;
  }, [target.kind]);
  const ctrl = useRef<TransformControls | null>(null);
  const drag = useRef<{ start: GizmoVolume; mode: GizmoMode } | null>(null);
  const latest = useRef({ target, mode, space });

  useLayoutEffect(() => {
    latest.current = { target, mode, space };
  });

  // Proxy mirrors the data while idle (during a drag the data is derived from the proxy).
  useLayoutEffect(() => {
    if (!drag.current) applyProxy(proxy, volume);
  }, [proxy, volume]);

  useLayoutEffect(() => {
    const c = new TransformControls(camera, connected ?? gl.domElement);
    c.setSize(GIZMO_SIZE);
    c.setMode(latest.current.mode);
    c.setSpace(latest.current.space);
    const helper = c.getHelper();
    helper.name = `${latest.current.target.kind}-gizmo`;
    scene.add(helper);
    c.attach(proxy);
    ctrl.current = c;

    const setOrbitEnabled = (enabled: boolean) => {
      const oc = get().controls as unknown as OrbitLike | null;
      if (oc && typeof oc.enabled === 'boolean') oc.enabled = enabled;
    };
    const resync = () => {
      const now = latest.current.target.read();
      if (now) applyProxy(proxy, now);
    };
    /** Ends the drag: one undo step when something changed, otherwise no history entry. */
    const finish = (commit: boolean) => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      gizmoDrag.active = false;
      gizmoDrag.endedAt = performance.now();
      gizmoDrag.cancel = null;
      const s = useCombatStore.getState();
      const cur = latest.current.target.read();
      if (commit && cur && patchChangesHitbox(d.start, cur)) s.endBatch();
      else s.cancelBatch();
      resync();
    };

    const onDragging = (e: { value: unknown }) => setOrbitEnabled(!e.value);
    const onMouseDown = () => {
      const { target: t, mode: m } = latest.current;
      const s = useCombatStore.getState();
      const start = t.read();
      if (!start || drag.current) return;
      if (s.isPlaying) s.pause();
      s.beginBatch(`Gizmo ${MODE_LABEL[m]} ${t.kind}`);
      drag.current = { start, mode: m };
      gizmoDrag.active = true;
      gizmoDrag.cancel = () => finish(false);
    };
    const onObjectChange = () => {
      const d = drag.current;
      if (!d) return;
      const patch = gizmoPatch(d.mode, d.start, readProxy(proxy));
      const cur = latest.current.target.read();
      if (cur && patchChangesHitbox(cur, patch)) latest.current.target.write(patch);
    };
    const onMouseUp = () => {
      if (drag.current) finish(true);
      else resync(); // a cancelled (Escape) drag: snap the handle back to the data
    };

    c.addEventListener('dragging-changed', onDragging);
    c.addEventListener('mouseDown', onMouseDown);
    c.addEventListener('objectChange', onObjectChange);
    c.addEventListener('mouseUp', onMouseUp);
    return () => {
      finish(true);
      if (c.dragging) setOrbitEnabled(true);
      c.removeEventListener('dragging-changed', onDragging);
      c.removeEventListener('mouseDown', onMouseDown);
      c.removeEventListener('objectChange', onObjectChange);
      c.removeEventListener('mouseUp', onMouseUp);
      c.detach();
      scene.remove(helper);
      c.dispose();
      ctrl.current = null;
    };
  }, [camera, gl, connected, scene, proxy, get]);

  useLayoutEffect(() => {
    const c = ctrl.current;
    if (!c || c.dragging) return;
    c.setMode(mode);
    c.setSpace(space);
  }, [mode, space]);

  return <primitive object={proxy} dispose={null} />;
}
