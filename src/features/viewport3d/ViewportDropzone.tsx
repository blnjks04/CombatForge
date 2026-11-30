import { FileUp } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { importModelFile } from './modelLoader';

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

/**
 * Drag & drop handlers for the viewport (spread onto its root) plus the overlay shown while a
 * file is dragged over it. The first dropped file is imported (.glb / .gltf, others are rejected
 * with a toast by the importer).
 */
export function useModelDropzone() {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const handlers = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current += 1;
      setDragging(true);
    },
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void importModelFile(file);
    },
  };

  const overlay = dragging ? (
    <div
      className="pointer-events-none absolute inset-2 z-50 flex items-center justify-center rounded-md border-2 border-dashed border-ember-500/80 bg-forge-950/70 backdrop-blur-[1px]"
      data-testid="viewport-dropzone"
    >
      <div className="flex flex-col items-center gap-1.5 text-center">
        <FileUp size={28} className="text-ember-400" />
        <div className="text-sm font-semibold text-slate-100">GLB / GLTF 캐릭터를 놓아 불러오기</div>
        <div className="text-[11px] text-slate-400">.glb 또는 임베드된 .gltf · 애니메이션 클립이 타임라인과 동기화됩니다</div>
      </div>
    </div>
  ) : null;

  return { handlers, overlay };
}
