import { AlertTriangle, BookOpen, ChevronDown, ChevronRight, Copy, Download, FileCode2, FolderDown, PackageOpen } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useActiveWeapon, useCombatStore } from '../../store/useCombatStore';
import { copyText, downloadTextFile } from '../../lib/download';
import { notify } from '../../lib/notify';
import { EXPORT_TARGETS, generateExportWith } from './exportersCore';
import type { UEPluginFile } from './uePluginBundle';
import type { ExportFile } from './exportCommon';
import { IMPORT_GUIDES } from './importGuides';
import { CodePreview } from './CodePreview';
import { useExportUiStore } from './exportUiStore';

const LANG_BADGE: Record<ExportFile['language'], string> = {
  cpp: 'bg-sky-950 text-sky-300',
  csharp: 'bg-violet-950 text-violet-300',
  gdscript: 'bg-teal-950 text-teal-300',
  python: 'bg-yellow-950 text-yellow-300',
  json: 'bg-amber-950 text-amber-300',
  csv: 'bg-emerald-950 text-emerald-300',
  tres: 'bg-cyan-950 text-cyan-300',
  ini: 'bg-rose-950 text-rose-300',
  text: 'bg-forge-700 text-slate-300',
};

const DOWNLOAD_DELAY_MS = 250;

/** Browsers flatten folders in download names; keep the base name. */
const downloadName = (f: ExportFile) => f.filename.split('/').pop() ?? f.filename;
const folderOf = (f: ExportFile) => (f.filename.includes('/') ? f.filename.slice(0, f.filename.lastIndexOf('/') + 1) : '');
const lineCount = (text: string) => text.replace(/\r?\n$/, '').split('\n').length;

/**
 * The UE plugin source (Plugins/CombatForge/..., ~80 KB gzipped) is a separate chunk, fetched the first time the UE5
 * target is shown. Until it arrives the file list has every other file; the plugin files are appended when it loads.
 */
let pluginCache: readonly UEPluginFile[] | null = null;
function useUEPluginFiles(needed: boolean): readonly UEPluginFile[] {
  const [files, setFiles] = useState<readonly UEPluginFile[]>(pluginCache ?? []);
  useEffect(() => {
    if (!needed || pluginCache) return;
    let alive = true;
    import('./uePluginBundle')
      .then((m) => {
        pluginCache = m.UE_PLUGIN_FILES;
        if (alive) setFiles(pluginCache);
      })
      .catch((err) => notify('error', 'UE 플러그인 소스를 불러오지 못했습니다', err instanceof Error ? err.message : String(err), 5000));
    return () => {
      alive = false;
    };
  }, [needed]);
  return pluginCache ?? files;
}

export function ExporterPanel({ errorCount }: { errorCount: number }) {
  const project = useCombatStore((s) => s.project);
  const activeWeapon = useActiveWeapon();
  const { target, scope, fileIndex, guideOpen, setTarget, setScope, setFileIndex, setGuideOpen } = useExportUiStore();
  const [downloading, setDownloading] = useState(false);

  const uePluginFiles = useUEPluginFiles(target === 'ue5');
  const files = useMemo(
    () =>
      generateExportWith(target, project, scope === 'active' && activeWeapon ? { weaponIds: [activeWeapon.id] } : undefined, uePluginFiles),
    [target, project, scope, activeWeapon, uePluginFiles],
  );
  const index = Math.min(fileIndex, Math.max(0, files.length - 1));
  const file = files[index];
  const guide = IMPORT_GUIDES[target];
  const targetMeta = EXPORT_TARGETS.find((t) => t.id === target)!;

  const onCopy = async () => {
    if (!file) return;
    const ok = await copyText(file.content);
    if (ok) notify('success', '클립보드에 복사됨', `${file.filename} (${lineCount(file.content)}줄)`);
    else notify('error', '복사 실패', '브라우저가 클립보드 접근을 허용하지 않습니다.');
  };

  const onDownload = () => {
    if (!file) return;
    downloadTextFile(downloadName(file), file.content, file.mime);
    notify('success', '다운로드', downloadName(file));
  };

  const onDownloadAll = async () => {
    if (downloading || files.length === 0) return;
    setDownloading(true);
    notify('info', `${targetMeta.label} 파일 ${files.length}개 다운로드 시작`, '브라우저가 여러 파일 다운로드 허용을 물을 수 있습니다.');
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        downloadTextFile(downloadName(f), f.content, f.mime);
        if (i < files.length - 1) await new Promise((r) => setTimeout(r, DOWNLOAD_DELAY_MS));
      }
      notify('success', '전체 다운로드 완료', `${targetMeta.label}: ${files.length}개 파일`);
    } catch (err) {
      notify('error', '전체 다운로드 실패', err instanceof Error ? err.message : String(err), 5000);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section className="panel h-full" data-testid="exporter-panel" aria-labelledby="exporter-title">
      {/* wraps onto a second row instead of overflowing below ~1100px */}
      <div className="panel-header h-auto min-h-9 flex-wrap gap-y-1 py-1">
        <PackageOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <h3 id="exporter-title" className="sr-only whitespace-nowrap xl:not-sr-only">
          Engine Export
        </h3>
        <div className="ml-1 flex shrink-0 items-center gap-0.5 rounded-md border border-forge-700 bg-forge-950 p-0.5 normal-case tracking-normal xl:ml-3">
          {EXPORT_TARGETS.map((t) => (
            <button
              key={t.id}
              className={`h-6 rounded px-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                target === t.id ? 'seg-active' : 'text-slate-300 hover:bg-forge-800 hover:text-slate-100'
              }`}
              aria-pressed={target === t.id}
              onClick={() => setTarget(t.id)}
              data-testid={`export-target-${t.id}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <label className="ml-2 flex shrink-0 items-center gap-1.5 font-normal tracking-normal normal-case xl:ml-3">
          <span className="whitespace-nowrap text-forge-300">범위</span>
          <select
            className="input h-6 w-36 xl:w-44"
            value={scope}
            onChange={(e) => setScope(e.target.value as 'all' | 'active')}
            data-testid="export-scope"
            aria-label="Export scope"
          >
            <option value="all">전체 무기 ({project.weapons.length})</option>
            <option value="active" disabled={!activeWeapon}>
              활성 무기: {activeWeapon?.name ?? '-'}
            </option>
          </select>
        </label>
        <div className="ml-auto flex shrink-0 items-center gap-1 normal-case tracking-normal">
          <button className="btn" onClick={() => void onCopy()} disabled={!file} title="현재 파일을 클립보드에 복사" data-testid="btn-copy-export">
            <Copy className="h-3.5 w-3.5" /> 복사
          </button>
          <button className="btn" onClick={onDownload} disabled={!file} title="현재 파일 다운로드" data-testid="btn-download-export">
            <Download className="h-3.5 w-3.5" /> 다운로드
          </button>
          <button
            className="btn btn-primary"
            onClick={() => void onDownloadAll()}
            disabled={downloading || files.length === 0}
            title={`${targetMeta.label} 파일 ${files.length}개 모두 다운로드`}
            data-testid="btn-download-all"
          >
            <FolderDown className="h-3.5 w-3.5" /> {downloading ? '다운로드 중…' : `전체 다운로드 (${files.length})`}
          </button>
        </div>
      </div>

      {errorCount > 0 && (
        <div
          className="flex shrink-0 items-center gap-2 border-b border-red-900/70 bg-red-950/40 px-3 py-1.5 text-xs text-red-200"
          data-testid="export-error-banner"
          role="alert"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
          검증 오류 {errorCount}개가 있습니다. 내보내기는 가능하지만 엔진에서 잘못 동작할 수 있으니 왼쪽 목록에서 먼저 수정하세요.
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* file list + guide */}
        <div className="flex w-72 shrink-0 flex-col border-r border-forge-700">
          <div className="flex items-center justify-between px-3 pt-2 pb-1">
            <h4 className="section-title">Files</h4>
            <span className="text-[11px] text-forge-300">{files.length}</span>
          </div>
          <ul className="min-h-0 flex-1 overflow-auto px-1.5 pb-2" role="tablist" aria-label="Export files">
            {files.map((f, i) => (
              <li key={f.filename}>
                <button
                  role="tab"
                  aria-selected={i === index}
                  className={`flex w-full flex-col gap-0.5 rounded px-2 py-1.5 text-left transition-colors ${
                    i === index ? 'bg-forge-700 text-slate-100' : 'text-slate-300 hover:bg-forge-800'
                  }`}
                  onClick={() => setFileIndex(i)}
                  title={f.description}
                  data-testid={`export-file-tab-${i}`}
                  data-filename={f.filename}
                >
                  <span className="flex w-full items-center gap-1.5">
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-forge-300" />
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={f.filename}>
                      {downloadName(f)}
                    </span>
                    <span className={`rounded px-1 py-px font-mono text-[11px] font-semibold uppercase ${LANG_BADGE[f.language]}`}>{f.language}</span>
                  </span>
                  <span className="line-clamp-2 pl-5 text-[11px] leading-tight text-forge-300">
                    {folderOf(f) && <span className="font-mono text-forge-400">{folderOf(f)} · </span>}
                    {f.description}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="shrink-0 border-t border-forge-700" data-testid="import-guide">
            <button
              className="flex w-full items-center gap-1.5 px-3 py-2 text-left"
              onClick={() => setGuideOpen(!guideOpen)}
              aria-expanded={guideOpen}
            >
              {guideOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <BookOpen className="h-3.5 w-3.5 text-ember-400" />
              <span className="section-title">Import Guide</span>
            </button>
            {guideOpen && (
              <div className="max-h-72 overflow-auto px-3 pb-3 text-[11px] leading-snug [overflow-wrap:anywhere] text-slate-300">
                <div className="font-semibold text-slate-100">{guide.title}</div>
                <div className="mt-0.5 font-mono text-[11px] text-forge-300">{guide.axes}</div>
                <ol className="mt-1.5 list-decimal space-y-1 pl-4">
                  {guide.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </div>

        {/* preview */}
        <div className="flex min-w-0 flex-1 flex-col">
          {file ? (
            <>
              <div className="flex h-8 shrink-0 items-center gap-2 border-b border-forge-700 px-3 text-xs">
                <span className="font-mono font-semibold text-slate-100">{file.filename}</span>
                <span className={`rounded px-1.5 py-px font-mono text-[11px] font-semibold uppercase ${LANG_BADGE[file.language]}`}>{file.language}</span>
                <span className="min-w-0 flex-1 truncate text-forge-300">{file.description}</span>
                <span className="num shrink-0 text-[11px] text-forge-400">
                  {lineCount(file.content)}줄 · {(new Blob([file.content]).size / 1024).toFixed(1)} KB
                </span>
              </div>
              <CodePreview file={file} />
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-forge-300">내보낼 무기가 없습니다.</div>
          )}
        </div>
      </div>
    </section>
  );
}
