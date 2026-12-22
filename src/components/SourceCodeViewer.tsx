import React, { useState } from 'react';
import { Copy, Check, Download, FileCode2 } from 'lucide-react';
import { EXTENSION_FILES } from '../constants/extensionFiles';

interface SourceCodeViewerProps {
  filesMap: Record<string, string>;
  onDownloadZip: () => void;
}

export const SourceCodeViewer: React.FC<SourceCodeViewerProps> = ({ filesMap, onDownloadZip }) => {
  const [selectedFile, setSelectedFile] = useState<string>('manifest.json');
  const [copiedFile, setCopiedFile] = useState<string | null>(null);

  const currentMeta = EXTENSION_FILES.find((f) => f.filename === selectedFile) || EXTENSION_FILES[0];
  const currentCode = filesMap[selectedFile] || '正在加载源码...';
  const lineCount = currentCode.split('\n').length;

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(currentCode);
      setCopiedFile(selectedFile);
      setTimeout(() => setCopiedFile(null), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = currentCode;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedFile(selectedFile);
      setTimeout(() => setCopiedFile(null), 1800);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-800 bg-slate-900/70 p-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">零构建原生 Manifest V3 完整源码（共 7 个文件）</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            纯原生 HTML + CSS + ES6 JavaScript，无任何第三方构建依赖。下载解压后可直接在{' '}
            <code className="text-sky-400">chrome://extensions</code>「加载已解压的扩展程序」运行。
          </p>
        </div>
        <button
          type="button"
          onClick={onDownloadZip}
          className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          <span>一键下载完整目录 (.zip)</span>
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        {/* 左侧目录树 */}
        <div className="lg:col-span-4 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <div className="px-2 pb-2 text-xs font-semibold text-slate-400 border-b border-slate-800">
            api-health-audit-ext/
          </div>
          <div className="mt-2 space-y-1">
            {EXTENSION_FILES.map((file) => {
              const isSelected = file.filename === selectedFile;
              const sizeBytes = filesMap[file.filename]
                ? new TextEncoder().encode(filesMap[file.filename]).length
                : 0;
              return (
                <button
                  key={file.filename}
                  type="button"
                  onClick={() => setSelectedFile(file.filename)}
                  className={`w-full rounded-md px-3 py-2 text-left transition-colors ${
                    isSelected
                      ? 'bg-sky-500/15 text-sky-300 border border-sky-500/40'
                      : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold">
                      <FileCode2 className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                      {file.filename}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {(sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{file.layer}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 右侧代码检视器 */}
        <div className="lg:col-span-8 rounded-lg border border-slate-800 bg-slate-950 overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-mono font-semibold text-slate-100">{currentMeta.filename}</span>
                <span className="text-slate-600">·</span>
                <span className="font-mono text-slate-400">{lineCount} 行</span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400 truncate">{currentMeta.summary}</p>
            </div>
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedFile === selectedFile ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-300">已复制源码</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>复制当前文件</span>
                </>
              )}
            </button>
          </div>

          <pre className="max-h-[560px] overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-200">
            <code>{currentCode}</code>
          </pre>
        </div>
      </div>
    </div>
  );
};
