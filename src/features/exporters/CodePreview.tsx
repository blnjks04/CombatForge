import { useEffect, useMemo, useRef, useState } from 'react';
import type { ExportFile } from './exportCommon';
import { TOKEN_CLASS, tokenizeLines } from './syntaxHighlight';

const LINE_H = 18;
const OVERSCAN = 30;

/** Virtualized, syntax-highlighted read-only code view with line numbers. */
export function CodePreview({ file }: { file: ExportFile }) {
  const lines = useMemo(() => tokenizeLines(file.content, file.language), [file.content, file.language]);
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(800);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setHeight(el.clientHeight || 800);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
    setScrollTop(0);
  }, [file.filename]);

  const start = Math.max(0, Math.floor(scrollTop / LINE_H) - OVERSCAN);
  const end = Math.min(lines.length, Math.ceil((scrollTop + height) / LINE_H) + OVERSCAN);
  const gutter = Math.max(3, String(lines.length).length);

  return (
    <div
      ref={ref}
      className="min-h-0 flex-1 overflow-auto bg-forge-950 font-mono text-[12px]"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      data-testid="export-code-preview"
      data-filename={file.filename}
      data-line-count={lines.length}
      role="region"
      aria-label={`${file.filename} preview`}
      tabIndex={0}
    >
      <div className="relative min-w-max" style={{ height: lines.length * LINE_H + 16 }}>
        <div className="absolute inset-x-0" style={{ top: start * LINE_H + 8 }}>
          {lines.slice(start, end).map((tokens, i) => {
            const n = start + i + 1;
            return (
              <div key={n} className="flex whitespace-pre" style={{ height: LINE_H, lineHeight: `${LINE_H}px` }}>
                <span
                  className="sticky left-0 z-10 shrink-0 border-r border-forge-700 bg-forge-950 pr-3 pl-2 text-right text-forge-400 select-none"
                  style={{ width: `${gutter + 2.5}ch` }}
                >
                  {n}
                </span>
                <span className="pr-6 pl-3">
                  {tokens.map((t, j) => (
                    <span key={j} className={TOKEN_CLASS[t.kind]}>
                      {t.text}
                    </span>
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
