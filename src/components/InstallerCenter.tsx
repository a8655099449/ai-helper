import React, { useEffect, useState } from 'react';
import { Download, Copy, Check, Terminal, PackageCheck, Shield } from 'lucide-react';

interface InstallerMeta {
  version: string;
  extensionId: string;
  fileCount: number;
  zipSizeBytes: number;
  crxSizeBytes: number;
  batSizeBytes: number;
  commandSizeBytes: number;
}

interface InstallerCenterProps {
  onDownloadDragDropZip: () => void;
}

export const InstallerCenter: React.FC<InstallerCenterProps> = ({ onDownloadDragDropZip }) => {
  const [meta, setMeta] = useState<InstallerMeta | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const macOneLiner = `curl -fsSL "${origin}/api/installer/sh" | bash`;
  const winOneLiner = `irm "${origin}/api/installer/ps1" | iex`;

  useEffect(() => {
    let cancelled = false;
    window
      .fetch('/api/installer/meta')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setMeta(data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const formatKb = (bytes?: number) => {
    if (!bytes) return '-- KB';
    return `${(bytes / 1024).toFixed(1)} KB`;
  };

  return (
    <div className="space-y-6">
      {/* 方案一：推荐主路径 —— 免解压直接拖入 Chrome 一键安装 */}
      <section className="rounded-lg border border-slate-800 bg-slate-900/80 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="text-xs font-semibold text-sky-400">
              01. 推荐方式 · 全平台通用 · 免解压拖拽直装
            </div>
            <h2 className="mt-1 text-lg font-bold text-slate-100">
              免解压拖拽安装包（直接拖入 chrome://extensions 即刻生效）
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
              安装包已按 Chromium 内置 <code className="text-slate-200">ZipFileInstaller</code> 规范将{' '}
              <code className="text-sky-400">manifest.json</code> 置于归档根目录。下载后
              <strong className="text-slate-200">无需解压</strong>，直接将 <code>.zip</code> 文件拖入开启了开发者模式的{' '}
              <code>chrome://extensions</code> 页面松手即可完成一键安装。
            </p>
          </div>
          <div className="text-right font-mono text-xs text-slate-400 shrink-0">
            <div>版本 v{meta?.version || '1.0.0'} · {meta?.fileCount || 7} 个原生文件</div>
            <div className="mt-0.5">包体积 {formatKb(meta?.zipSizeBytes)}</div>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onDownloadDragDropZip}
            className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" />
            <span>下载免解压拖拽安装包 (.zip)</span>
          </button>

          <button
            type="button"
            onClick={() => copyText('ext-url', 'chrome://extensions')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            {copiedKey === 'ext-url' ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-emerald-300">已复制 chrome://extensions</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-400" />
                <span>复制 chrome://extensions 地址</span>
              </>
            )}
          </button>
        </div>

        <div className="mt-5 grid gap-3 border-t border-slate-800 pt-4 text-xs text-slate-300 sm:grid-cols-3">
          <div>
            <span className="font-mono font-semibold text-sky-400">步骤 1</span>
            <span className="mx-1.5 text-slate-600">·</span>
            <span>点击上方按钮下载安装包到本地</span>
          </div>
          <div>
            <span className="font-mono font-semibold text-sky-400">步骤 2</span>
            <span className="mx-1.5 text-slate-600">·</span>
            <span>打开 chrome://extensions 并开启右上角「开发者模式」</span>
          </div>
          <div>
            <span className="font-mono font-semibold text-sky-400">步骤 3</span>
            <span className="mx-1.5 text-slate-600">·</span>
            <span>直接将 .zip 文件拖入扩展页窗口即可完成安装</span>
          </div>
        </div>
      </section>

      {/* 方案二：Windows / macOS 单文件自释放自动部署程序 */}
      <section className="grid gap-4 md:grid-cols-2">
        {/* Windows 一键自释放安装包 */}
        <div className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-900/60 p-5">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-semibold text-slate-200">02A. Windows 单文件自动部署器</span>
              <span className="font-mono">{formatKb(meta?.batSizeBytes)}</span>
            </div>
            <h3 className="mt-1.5 text-sm font-semibold text-slate-100">
              双击自释放批处理包 (install-api-health-audit.bat)
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              内嵌全部 7 个扩展文件，双击后自动部署至系统持久目录{' '}
              <code className="text-slate-300">%LOCALAPPDATA%\APIHealthAuditExt</code>（防止清理下载目录导致插件失效），自动复制路径并唤起 Chrome 扩展页。
            </p>

            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Terminal className="h-3 w-3 text-sky-400" />
                  <span>或使用 PowerShell 一行命令自动部署：</span>
                </span>
                <button
                  type="button"
                  onClick={() => copyText('win-cmd', winOneLiner)}
                  className="text-sky-400 hover:underline whitespace-nowrap"
                >
                  {copiedKey === 'win-cmd' ? '已复制命令' : '复制命令'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-300">
                <code>{winOneLiner}</code>
              </pre>
            </div>
          </div>

          <a
            href="/api/installer/win-bat"
            download="install-api-health-audit.bat"
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-800/90 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:border-sky-500/60 hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <PackageCheck className="h-3.5 w-3.5 text-sky-400" />
            <span>下载 Windows 一键部署包 (.bat)</span>
          </a>
        </div>

        {/* macOS / Linux 一键自释放安装包 */}
        <div className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-900/60 p-5">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-semibold text-slate-200">02B. macOS / Linux 自动部署脚本</span>
              <span className="font-mono">{formatKb(meta?.commandSizeBytes)}</span>
            </div>
            <h3 className="mt-1.5 text-sm font-semibold text-slate-100">
              终端极速安装或单文件脚本 (install-api-health-audit.command)
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              自动将全部扩展源码释放至 <code className="text-slate-300">~/.api-health-audit-ext</code>，自动通过{' '}
              <code>pbcopy</code> 将安装目录写入剪贴板并直接打开 Google Chrome 扩展管理页。
            </p>

            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Terminal className="h-3 w-3 text-sky-400" />
                  <span>推荐：终端一行命令免权限拦截部署：</span>
                </span>
                <button
                  type="button"
                  onClick={() => copyText('mac-cmd', macOneLiner)}
                  className="text-sky-400 hover:underline whitespace-nowrap"
                >
                  {copiedKey === 'mac-cmd' ? '已复制命令' : '复制命令'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-300">
                <code>{macOneLiner}</code>
              </pre>
            </div>
          </div>

          <a
            href="/api/installer/mac-command"
            download="install-api-health-audit.command"
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-800/90 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:border-sky-500/60 hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <PackageCheck className="h-3.5 w-3.5 text-sky-400" />
            <span>下载 macOS / Linux 部署脚本 (.command)</span>
          </a>
        </div>
      </section>

      {/* 方案三：标准 CRX3 RSA-2048 签名离线包 */}
      <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Shield className="h-3.5 w-3.5 text-emerald-400" />
              <span className="font-semibold text-slate-200">03. 标准 CRX3 签名离线包 (.crx)</span>
              <span>·</span>
              <span className="font-mono">{formatKb(meta?.crxSizeBytes)}</span>
              {meta?.extensionId && (
                <>
                  <span>·</span>
                  <span className="font-mono text-slate-400">
                    ID: <code className="text-slate-200">{meta.extensionId}</code>
                  </span>
                </>
              )}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              由服务端 RSA-2048 密钥实时签名的标准 Chromium CRX3 二进制包，适用于 Chromium、Linux 版浏览器、内网企业策略（
              <code>ExtensionInstallForcelist</code>）分发。注：Windows / macOS 正式版 Chrome 对未上架 Web Store 的{' '}
              <code>.crx</code> 会提示 <code>CRX_REQUIRED_PROOF_MISSING</code>，日常开发请直接使用上方「01. 免解压 .zip 拖拽安装包」。
            </p>
          </div>

          <a
            href="/api/installer/crx"
            download="api-health-audit-v1.0.0.crx"
            className="inline-flex items-center gap-2 rounded-md border border-slate-700 bg-slate-800/90 px-4 py-2 text-xs font-semibold text-slate-100 hover:border-slate-600 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5 text-emerald-400" />
            <span>下载 CRX3 签名包 (.crx)</span>
          </a>
        </div>
      </section>
    </div>
  );
};
