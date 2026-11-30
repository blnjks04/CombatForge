import { useLayoutEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import { Object3D } from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { HitboxVolume } from '../../../types/combat';
import { findMove, getAttachBone } from '../../../lib/combatMath';
import { useActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { type GizmoMode, type GizmoSpace, type ProxyTransform, gizmoPatch, hitboxToProxy, patchChangesHitbox } from '../gizmoMath';
import { gizmoDrag, useViewportUi } from '../viewStore';
import { AttachFrame } from './AttachFrame';

const GIZMO_SIZE = 1;
const MODE_LABEL: Record<GizmoMode, string> = { translate: 'move', rotate: 'rotate', scale: 'scale' };

function findHitbox(moveId: string, hitboxId: string): HitboxVolume | undefined {
  return findMove(useCombatStore.getState().project, moveId)?.move.hitboxes.find((h) => h.id === hitboxId);
}

function applyProxy(proxy: Object3D, hb: HitboxVolume): void {
  const p = hitboxToProxy(hb);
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

interface DragState {
  start: HitboxVolume;
  mode: GizmoMode;
  moveId: string;
  hitboxId: string;
}

interface OrbitLike {
  enabled: boolean;
}

function GizmoForHitbox({ moveId, hb, mode, space }: { moveId: string; hb: HitboxVolume; mode: GizmoMode; space: GizmoSpace }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const connected = useThree((s) => s.events.connected) as HTMLElement | undefined;
  const get = useThree((s) => s.get);
  const proxy = useMemo(() => {
    const o = new Object3D();
    o.name = 'hitbox-gizmo-proxy';
    return o;
  }, []);
  const ctrl = useRef<TransformControls | null>(null);
  const drag = useRef<DragState | null>(null);
  const latest = useRef({ moveId, hitboxId: hb.id, mode, space });

  useLayoutEffect(() => {
    latest.current = { moveId, hitboxId: hb.id, mode, space };
  });

  // Proxy mirrors the data while idle (during a drag the data is derived from the proxy).
  useLayoutEffect(() => {
    if (!drag.current) applyProxy(proxy, hb);
  }, [proxy, hb]);

  useLayoutEffect(() => {
    const c = new TransformControls(camera, connected ?? gl.domElement);
    c.setSize(GIZMO_SIZE);
    c.setMode(latest.current.mode);
    c.setSpace(latest.current.space);
    const helper = c.getHelper();
    helper.name = 'hitbox-gizmo';
    scene.add(helper);
    c.attach(proxy);
    ctrl.current = c;

    const setOrbitEnabled = (enabled: boolean) => {
      const oc = get().controls as unknown as OrbitLike | null;
      if (oc && typeof oc.enabled === 'boolean') oc.enabled = enabled;
    };
    const resync = () => {
      const now = findHitbox(latest.current.moveId, latest.current.hitboxId);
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
      const cur = findHitbox(d.moveId, d.hitboxId);
      if (commit && cur && patchChangesHitbox(d.start, cur)) s.endBatch();
      else s.cancelBatch();
      resync();
    };

    const onDragging = (e: { value: unknown }) => setOrbitEnabled(!e.value);
    const onMouseDown = () => {
      const { moveId: mid, hitboxId, mode: m } = latest.current;
      const s = useCombatStore.getState();
      const start = findHitbox(mid, hitboxId);
      if (!start || drag.current) return;
      if (s.isPlaying) s.pause();
      s.beginBatch(`Gizmo ${MODE_LABEL[m]} hitbox`);
      drag.current = { start, mode: m, moveId: mid, hitboxId };
      gizmoDrag.active = true;
      gizmoDrag.cancel = () => finish(false);
    };
    const onObjectChange = () => {
      const d = drag.current;
      if (!d) return;
      const patch = gizmoPatch(d.mode, d.start, readProxy(proxy));
      const cur = findHitbox(d.moveId, d.hitboxId);
      if (cur && patchChangesHitbox(cur, patch)) useCombatStore.getState().updateHitbox(d.moveId, d.hitboxId, patch);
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

  return (
    <AttachFrame bone={getAttachBone(hb)} name="hitbox-gizmo-frame">
      <primitive object={proxy} dispose={null} />
    </AttachFrame>
  );
}

/**
 * 3D transform gizmo (three.js TransformControls) on the selected hitbox. The handle drives an
 * invisible proxy in the hitbox's own space (character root or its bone/socket frame); the
 * helper itself is added at the scene root (it positions itself in world space). One undo step
 * per drag: beginBatch on press, live updateHitbox while dragging, endBatch / cancelBatch on
 * release. OrbitControls is disabled for the duration of the drag.
 */
export function HitboxGizmo() {
  const move = useActiveMove();
  const selectedId = useCombatStore((s) => s.selectedHitboxId);
  const mode = useViewportUi((s) => s.gizmoMode);
  const space = useViewportUi((s) => s.gizmoSpace);
  const showHitboxes = useViewportUi((s) => s.showHitboxes);
  const hb = move?.hitboxes.find((h) => h.id === selectedId);
  if (!move || !hb || mode === 'off' || !showHitboxes) return null;
  return <GizmoForHitbox key={`${move.id}:${hb.id}`} moveId={move.id} hb={hb} mode={mode} space={space} />;
}
