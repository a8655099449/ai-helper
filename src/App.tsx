/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { EXTENSION_FILES } from './constants/extensionFiles';
import { buildDragDropExtensionZip } from './installer/packageBuilders';
import { InstallerCenter } from './components/InstallerCenter';
import { SimulationPlayground } from './components/SimulationPlayground';
import { SourceCodeViewer } from './components/SourceCodeViewer';
import { ArchitectureGuide } from './components/ArchitectureGuide';

type WorkspaceView = 'installer' | 'playground' | 'source' | 'guide';

function isDefaultLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
  );
}

export default function App() {
  const [activeView, setActiveView] = useState<WorkspaceView>('installer');
  const [filesMap, setFilesMap] = useState<Record<string, string>>({});
  const [currentRoute, setCurrentRoute] = useState<string>('/orders');
  const [simulatedHost, setSimulatedHost] = useState<string>('localhost');

  const panelIframeRef = useRef<HTMLIFrameElement | null>(null);
  const panelReadyRef = useRef<boolean>(false);
  const pendingEventsRef = useRef<Array<{ eventType: string; payload: unknown }>>([]);
  const simulatedHostRef = useRef<string>('localhost');
  const domainOverridesRef = useRef<Record<string, boolean>>({});
  const seededInitialTrafficRef = useRef<boolean>(false);

  // 1. 加载全部 7 个零构建 MV3 源码文件供检视与 ZIP 打包下载
  useEffect(() => {
    let cancelled = false;
    async function loadExtensionSources() {
      const entries = await Promise.all(
        EXTENSION_FILES.map(async (meta) => {
          try {
            const res = await window.fetch(`/chrome-extension/${meta.filename}`);
            const text = await res.text();
            return [meta.filename, text] as const;
          } catch {
            return [meta.filename, ''] as const;
          }
        })
      );
      if (!cancelled) {
        setFilesMap(Object.fromEntries(entries));
      }
    }
    loadExtensionSources();
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. 在当前页面挂载真实的 /chrome-extension/inject.js，并像 bridge.js 一样将消息桥接给右侧 Side Panel 沙箱
  useEffect(() => {
    const forwardToSidePanel = (eventType: string, payload: unknown) => {
      if (
        eventType === 'API_CALL' &&
        payload &&
        typeof payload === 'object' &&
        'url' in payload &&
        String((payload as { url: unknown }).url).includes('/api/installer/')
      ) {
        return;
      }
      const host = simulatedHostRef.current;
      const overrides = domainOverridesRef.current;
      const isAllowed = Object.prototype.hasOwnProperty.call(overrides, host)
        ? Boolean(overrides[host])
        : isDefaultLocalHost(host);

      if (!isAllowed) {
        return;
      }

      const win = panelIframeRef.current?.contentWindow;
      if (!panelReadyRef.current || !win) {
        pendingEventsRef.current.push({ eventType, payload });
        return;
      }

      win.postMessage(
        {
          source: '__SANDBOX_HOST_TO_PANEL__',
          action: 'BRIDGE_FORWARD',
          hostname: host,
          origin: `http://${host}:3000`,
          eventType,
          payload
        },
        '*'
      );
    };

    const handleWindowMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      // 来自右侧 Side Panel 沙箱就绪信号
      if (data.source === '__SANDBOX_PANEL_READY__') {
        panelReadyRef.current = true;
        const win = panelIframeRef.current?.contentWindow;
        if (win) {
          win.postMessage(
            {
              source: '__SANDBOX_HOST_TO_PANEL__',
              action: 'SET_SIMULATED_URL',
              url: `http://${simulatedHostRef.current}:3000${window.location.pathname}${window.location.hash}`
            },
            '*'
          );
          for (const item of pendingEventsRef.current) {
            forwardToSidePanel(item.eventType, item.payload);
          }
          pendingEventsRef.current = [];
        }

        // 首屏自动触发一组真实的业务请求样本，确保用户打开即直观看到重复调用与 N+1 告警效果
        if (!seededInitialTrafficRef.current) {
          seededInitialTrafficRef.current = true;
          runInitialDemoScenario();
        }
        return;
      }

      // 来自 Side Panel 的域名监控白名单开关变更同步
      if (data.source === '__SANDBOX_BRIDGE_SYNC__' && data.domainOverrides) {
        domainOverridesRef.current = data.domainOverrides;
        return;
      }

      // 来自真实 inject.js 的采集事件
      if (event.source === window && data.source === '__API_AUDIT_EXT__') {
        if (data.type === 'ROUTE_VISIT' && data.payload?.route) {
          setCurrentRoute(String(data.payload.route));
        }
        if (data.type === 'API_CALL' || data.type === 'ROUTE_VISIT') {
          forwardToSidePanel(data.type, data.payload);
        }
      }
    };

    window.addEventListener('message', handleWindowMessage);

    // 初始化默认逻辑路由为 /orders 并动态注入真实 inject.js
    if (window.location.pathname === '/') {
      window.history.replaceState({}, '', '/orders');
      setCurrentRoute('/orders');
    }

    const existingScript = document.getElementById('mv3-real-inject-script');
    if (!existingScript) {
      const script = document.createElement('script');
      script.id = 'mv3-real-inject-script';
      script.src = '/chrome-extension/inject.js';
      document.head.appendChild(script);
    }

    return () => {
      window.removeEventListener('message', handleWindowMessage);
    };
  }, []);

  async function runInitialDemoScenario() {
    try {
      // 等待 inject.js 完成挂载
      await new Promise((r) => setTimeout(r, 120));

      // 1) 突发重复请求：同一页面头部组件与权限组件重复拉取用户信息
      await Promise.all([
        window.fetch('/api/v1/user/profile?role=admin&tenant=core-mall'),
        window.fetch('/api/v1/user/profile?tenant=core-mall&role=admin'),
        window.fetch('/api/v1/user/profile?role=admin&tenant=core-mall')
      ]);

      // 2) N+1 详情风暴：拉取订单列表后循环请求 6 条订单详情
      await window.fetch('/api/v1/orders?page=1');
      const ids = [10201, 10202, 10203, 10204, 10205, 10206];
      await Promise.all(
        ids.map((id) => window.fetch(`/api/v1/orders/${id}?include=items&tab=detail`))
      );
    } catch {
      // 忽略网络瞬态异常
    }
  }

  const handleSwitchRoute = (pathname: string, hash = '') => {
    const nextUrl = `${pathname}${hash}`;
    window.history.pushState({}, '', nextUrl);
    const hashPart = hash.startsWith('#/') ? hash.split('?')[0] : '';
    setCurrentRoute(`${pathname}${hashPart}`);
  };

  const handleSwitchSimulatedHost = (host: string) => {
    simulatedHostRef.current = host;
    setSimulatedHost(host);
    const win = panelIframeRef.current?.contentWindow;
    if (win) {
      const protocol = host === 'localhost' ? 'http' : 'https';
      win.postMessage(
        {
          source: '__SANDBOX_HOST_TO_PANEL__',
          action: 'SET_SIMULATED_URL',
          url: `${protocol}://${host}${window.location.pathname}${window.location.hash}`
        },
        '*'
      );
    }
  };

  const handleDownloadZip = () => {
    const filesToPack = EXTENSION_FILES.map((f) => ({
      name: f.filename,
      content: filesMap[f.filename] || ''
    }));
    const zipBytes = buildDragDropExtensionZip(filesToPack);
    const blob = new Blob([zipBytes], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'api-health-audit-v1.0.0.zip';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      {/* 严格遵循三区单行顶栏规范：品牌词标 — 导航链接 — 单一主操作按钮 */}
      <header className="flex items-center justify-between gap-8 border-b border-slate-800 bg-slate-950 px-6 py-3.5 shrink-0">
        <a
          href="/orders"
          onClick={(e) => {
            e.preventDefault();
            setActiveView('playground');
          }}
          className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          API Health Audit
        </a>

        <nav className="flex items-center gap-6 text-sm font-medium text-slate-400" aria-label="主工作区导航">
          <button
            type="button"
            onClick={() => setActiveView('installer')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeView === 'installer'
                ? 'border-sky-400 text-slate-100'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            一键安装中心
          </button>
          <button
            type="button"
            onClick={() => setActiveView('playground')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeView === 'playground'
                ? 'border-sky-400 text-slate-100'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            在线仿真靶场
          </button>
          <button
            type="button"
            onClick={() => setActiveView('source')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeView === 'source'
                ? 'border-sky-400 text-slate-100'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            扩展源码检视
          </button>
          <button
            type="button"
            onClick={() => setActiveView('guide')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeView === 'guide'
                ? 'border-sky-400 text-slate-100'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            架构说明
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleDownloadZip}
            className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>下载免解压安装包</span>
          </button>
        </div>
      </header>

      {/* 主体双栏工作台：左侧安装中心/业务靶场/源码检视 + 右侧真实运行的 Chrome Side Panel */}
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-[1fr_420px] min-h-0">
        <main className="overflow-y-auto p-6">
          <div className="mx-auto max-w-5xl">
            {activeView === 'installer' && (
              <InstallerCenter onDownloadDragDropZip={handleDownloadZip} />
            )}
            {activeView === 'playground' && (
              <SimulationPlayground
                currentRoute={currentRoute}
                simulatedHost={simulatedHost}
                onSwitchRoute={handleSwitchRoute}
                onSwitchSimulatedHost={handleSwitchSimulatedHost}
              />
            )}
            {activeView === 'source' && (
              <SourceCodeViewer filesMap={filesMap} onDownloadZip={handleDownloadZip} />
            )}
            {activeView === 'guide' && <ArchitectureGuide />}
          </div>
        </main>

        {/* 右侧固定停靠：真实加载 sidepanel.css + background.js + sidepanel.js 的 Chrome Side Panel */}
        <aside
          aria-label="Chrome Side Panel 实时侧边栏预览"
          className="border-t xl:border-t-0 xl:border-l border-slate-800 bg-slate-900 flex flex-col h-[680px] xl:h-[calc(100vh-57px)] xl:sticky xl:top-[57px]"
        >
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3.5 py-2 text-xs text-slate-400 shrink-0">
            <span className="font-medium text-slate-200">Chrome Side Panel 实时侧边栏</span>
            <span className="font-mono text-[11px] text-slate-500">sidepanel.html</span>
          </div>
          <iframe
            ref={panelIframeRef}
            src="/sandbox-sidepanel.html"
            title="前端接口健康度巡检 Chrome Side Panel"
            className="w-full flex-1 border-0 bg-[#0b0f17]"
          />
        </aside>
      </div>
    </div>
  );
}
