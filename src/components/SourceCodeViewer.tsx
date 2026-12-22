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
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <div className="text-xs font-medium text-indigo-400">零构建原生扩展源码</div>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-zinc-100">
            Manifest V3 完整源码检视（共 7 个文件）
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            纯原生 HTML + CSS + ES6 JavaScript，无任何第三方构建依赖，支持直接拖入或加载解压目录运行。
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadZip}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          <span>一键下载完整包 (.zip)</span>
        </button>
      </div>

      <div className="grid gap-5 lg:grid-cols-12 items-start">
        {/* 左侧目录树 */}
        <div className="lg:col-span-4 rounded-xl border border-white/[0.08] bg-[#111114] p-3">
          <div className="px-2.5 pb-2.5 text-xs font-mono font-semibold text-zinc-400 border-b border-white/[0.07]">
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
                  className={`w-full rounded-lg px-3 py-2.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-500/15 text-indigo-200 border border-indigo-500/35'
                      : 'text-zinc-300 hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold">
                      <FileCode2 className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                      {file.filename}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                      {(sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-500">{file.layer}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 右侧代码检视器 */}
        <div className="lg:col-span-8 rounded-xl border border-white/[0.08] bg-[#0c0c0f] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#111114] px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-mono font-semibold text-zinc-100">{currentMeta.filename}</span>
                <span className="text-zinc-600" aria-hidden="true">·</span>
                <span className="font-mono text-zinc-400 tabular-nums">{lineCount} 行</span>
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-500 truncate">{currentMeta.summary}</p>
            </div>
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedFile === selectedFile ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-300">已复制源码</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-zinc-400" />
                  <span>复制当前文件</span>
                </>
              )}
            </button>
          </div>

          <pre className="max-h-[580px] overflow-auto p-4 font-mono text-xs leading-relaxed text-zinc-200">
            <code>{currentCode}</code>
          </pre>
        </div>
      </div>
    </div>
  );
};
