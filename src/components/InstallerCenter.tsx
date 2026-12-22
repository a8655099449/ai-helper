import React, { useEffect, useState } from 'react';
import { Download, Copy, Check, Terminal, PackageCheck, ArrowRight } from 'lucide-react';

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
  onOpenPlayground?: () => void;
}

export const InstallerCenter: React.FC<InstallerCenterProps> = ({
  onDownloadDragDropZip,
  onOpenPlayground
}) => {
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
    <div className="space-y-7">
      {/* 顶部页面标题、全新设计图标状态展示与导语 */}
      <div className="flex flex-wrap items-end justify-between gap-5 pb-1">
        <div className="flex items-start gap-4 max-w-2xl">
          <img
            src="/chrome-extension/icon-128.png"
            alt="API Health Audit 全新插件图标"
            className="w-14 h-14 rounded-2xl shrink-0 mt-0.5 shadow-lg"
            referrerPolicy="no-referrer"
          />
          <div>
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <span className="text-indigo-400 font-medium">Chrome Manifest V3 扩展</span>
              <span aria-hidden="true">·</span>
              <span>零构建原生 ES6</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">v{meta?.version || '1.1.0'}</span>
            </div>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-zinc-100 [text-wrap:balance]">
              前端接口调用健康度巡检插件
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
              自动采集业务页面 <strong className="font-medium text-zinc-200">标题 (Title) + 路由</strong>，实时检出重复调用与 N+1 详情风暴；支持工具栏激活态图标、异常红点角标提醒、单条异常忽略与恢复，以及一键复制全站 AI 修复诊断单。
            </p>
          </div>
        </div>

        {onOpenPlayground && (
          <button
            type="button"
            onClick={onOpenPlayground}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400 hover:text-indigo-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>前往仿真靶场体验红点与忽略交互</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* 工具栏图标三态设计视觉预览条（直观展示重绘图标、激活态与红点提醒） */}
      <section className="rounded-xl border border-white/[0.08] bg-[#111114] px-5 py-4">
        <div className="grid gap-4 sm:grid-cols-3 sm:divide-x sm:divide-white/[0.07]">
          <div className="flex items-center gap-3.5 sm:pr-4">
            <img
              src="/chrome-extension/icon-48.png"
              alt="监听激活态图标"
              className="w-9 h-9 rounded-lg shrink-0"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-100">监听中（激活高亮态）</div>
              <div className="mt-0.5 text-[11px] text-zinc-400">受监控网页工具栏图标自动点亮</div>
            </div>
          </div>

          <div className="flex items-center gap-3.5 sm:px-5">
            <div className="relative shrink-0">
              <img
                src="/chrome-extension/icon-48.png"
                alt="异常红点角标提醒态"
                className="w-9 h-9 rounded-lg"
                referrerPolicy="no-referrer"
              />
              <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#E11D48] text-white font-mono text-[11px] font-bold flex items-center justify-center shadow tabular-nums">
                2
              </span>
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-100">检出异常（红点数字角标）</div>
              <div className="mt-0.5 text-[11px] text-zinc-400">实时展示未忽略异常数，忽略后即消除</div>
            </div>
          </div>

          <div className="flex items-center gap-3.5 sm:pl-5">
            <img
              src="/chrome-extension/icon-inactive-48.png"
              alt="未监听置灰态图标"
              className="w-9 h-9 rounded-lg shrink-0"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-300">未监听（静默置灰态）</div>
              <div className="mt-0.5 text-[11px] text-zinc-500">外部非白名单网页零打扰、无角标</div>
            </div>
          </div>
        </div>
      </section>

      {/* 方案一：推荐主路径 —— 免解压直接拖入 Chrome 一键安装 */}
      <section className="rounded-xl border border-white/[0.09] bg-[#111114] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="text-xs font-medium text-indigo-400">
              01. 推荐安装方式 · 全平台通用免解压直装
            </div>
            <h2 className="mt-1.5 text-lg font-semibold text-zinc-100">
              免解压拖拽安装包（拖入 chrome://extensions 即刻安装）
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              已内置全新高清图标组与全部源码（共 {meta?.fileCount || 15} 个文件），按 Chromium{' '}
              <code>ZipFileInstaller</code> 规范将 <code>manifest.json</code> 置于根目录。下载后无需解压，直接拖入开启开发者模式的{' '}
              <code>chrome://extensions</code> 页面松手即可完成安装。
            </p>
          </div>

          <div className="text-right font-mono text-xs text-zinc-500 tabular-nums shrink-0">
            <div className="text-zinc-300">{meta?.fileCount || 15} 个扩展文件</div>
            <div className="mt-0.5">体积 {formatKb(meta?.zipSizeBytes)}</div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onDownloadDragDropZip}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            <span>下载免解压拖拽安装包 (.zip)</span>
          </button>

          <button
            type="button"
            onClick={() => copyText('ext-url', 'chrome://extensions')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-zinc-900 px-4 py-2.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 hover:border-white/[0.16] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedKey === 'ext-url' ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-emerald-300">已复制 chrome://extensions</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-zinc-400" />
                <span>复制 chrome://extensions 地址</span>
              </>
            )}
          </button>
        </div>

        <div className="mt-6 grid gap-4 border-t border-white/[0.07] pt-5 text-xs sm:grid-cols-3 sm:divide-x sm:divide-white/[0.07]">
          <div className="sm:pr-4">
            <div className="font-mono text-[11px] font-semibold text-indigo-400">步骤 01</div>
            <div className="mt-1 font-medium text-zinc-200">下载免解压 .zip 包</div>
            <p className="mt-0.5 text-zinc-500">点击上方按钮保存安装包到本地任意位置，无需手动解压。</p>
          </div>
          <div className="sm:px-5">
            <div className="font-mono text-[11px] font-semibold text-indigo-400">步骤 02</div>
            <div className="mt-1 font-medium text-zinc-200">开启扩展页开发者模式</div>
            <p className="mt-0.5 text-zinc-500">在地址栏粘贴访问 chrome://extensions，打开右上角开关。</p>
          </div>
          <div className="sm:pl-5">
            <div className="font-mono text-[11px] font-semibold text-indigo-400">步骤 03</div>
            <div className="mt-1 font-medium text-zinc-200">直接拖入窗口完成安装</div>
            <p className="mt-0.5 text-zinc-500">将 .zip 拖入页面松手即装好，固定到工具栏即可实时看红点提醒。</p>
          </div>
        </div>
      </section>

      {/* 方案二：Windows / macOS 单文件自动部署器 */}
      <section className="grid gap-5 md:grid-cols-2 items-stretch">
        <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111114] p-5">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span className="font-medium text-zinc-300">02. Windows 自动部署</span>
              <span className="font-mono tabular-nums">{formatKb(meta?.batSizeBytes)}</span>
            </div>
            <h3 className="mt-1.5 text-[15px] font-semibold text-zinc-100">
              双击自释放批处理包 (.bat)
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              自动释放全部源码与多尺寸高清 PNG 图标至持久目录 <code>%LOCALAPPDATA%\APIHealthAuditExt</code>，自动复制路径并唤起扩展页。
            </p>

            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="h-3 w-3 text-indigo-400" />
                  <span>PowerShell 一行命令自动部署</span>
                </span>
                <button
                  type="button"
                  onClick={() => copyText('win-cmd', winOneLiner)}
                  className="font-medium text-indigo-400 hover:text-indigo-300 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'win-cmd' ? '已复制命令' : '复制命令'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-white/[0.07] bg-[#09090b] px-3 py-2.5 font-mono text-[10.5px] text-zinc-300">
                <code>{winOneLiner}</code>
              </pre>
            </div>
          </div>

          <a
            href="/api/installer/win-bat"
            download="install-api-health-audit.bat"
            className="mt-5 inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-zinc-100 hover:border-indigo-500/50 hover:bg-zinc-800/90 transition-colors whitespace-nowrap"
          >
            <PackageCheck className="h-3.5 w-3.5 text-indigo-400" />
            <span>下载 Windows 一键部署包 (.bat)</span>
          </a>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111114] p-5">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span className="font-medium text-zinc-300">03. macOS / Linux 自动部署</span>
              <span className="font-mono tabular-nums">{formatKb(meta?.commandSizeBytes)}</span>
            </div>
            <h3 className="mt-1.5 text-[15px] font-semibold text-zinc-100">
              终端极速部署与单文件脚本 (.command)
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              自动将全部源码与图标释放至 <code>~/.api-health-audit-ext</code>，通过 <code>pbcopy</code> 将安装路径写入剪贴板并直接打开扩展管理页。
            </p>

            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="h-3 w-3 text-indigo-400" />
                  <span>终端一行命令免拦截部署</span>
                </span>
                <button
                  type="button"
                  onClick={() => copyText('mac-cmd', macOneLiner)}
                  className="font-medium text-indigo-400 hover:text-indigo-300 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'mac-cmd' ? '已复制命令' : '复制命令'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-white/[0.07] bg-[#09090b] px-3 py-2.5 font-mono text-[10.5px] text-zinc-300">
                <code>{macOneLiner}</code>
              </pre>
            </div>
          </div>

          <a
            href="/api/installer/mac-command"
            download="install-api-health-audit.command"
            className="mt-5 inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-zinc-100 hover:border-indigo-500/50 hover:bg-zinc-800/90 transition-colors whitespace-nowrap"
          >
            <PackageCheck className="h-3.5 w-3.5 text-indigo-400" />
            <span>下载 macOS / Linux 部署脚本 (.command)</span>
          </a>
        </div>
      </section>

      {/* 方案三：标准 CRX3 RSA-2048 签名离线包 */}
      <section className="rounded-xl border border-white/[0.07] bg-[#111114]/80 px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span className="font-semibold text-zinc-200">04. 标准 CRX3 签名离线包 (.crx)</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatKb(meta?.crxSizeBytes)}</span>
              {meta?.extensionId && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-zinc-500">
                    Extension ID: <code>{meta.extensionId}</code>
                  </span>
                </>
              )}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">
              由服务端 RSA-2048 密钥实时签名的 Chromium CRX3 二进制包，适用于 Chromium、Linux 浏览器及内网企业策略分发。日常本地开发请优先使用上方免解压 <code>.zip</code> 拖拽安装。
            </p>
          </div>

          <a
            href="/api/installer/crx"
            download="api-health-audit-v1.1.0.crx"
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 hover:border-white/[0.16] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5 text-zinc-400" />
            <span>下载 CRX3 签名包 (.crx)</span>
          </a>
        </div>
      </section>
    </div>
  );
};
