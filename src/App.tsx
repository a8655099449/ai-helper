/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { EXTENSION_FILES, EXTENSION_ICON_FILENAMES } from './constants/extensionFiles';
import { buildDragDropExtensionZip } from './installer/packageBuilders';
import type { ZipInputFile } from './utils/zipBuilder';
import { InstallerCenter } from './components/InstallerCenter';
import { SimulationPlayground } from './components/SimulationPlayground';
import { SourceCodeViewer } from './components/SourceCodeViewer';
import { ArchitectureGuide } from './components/ArchitectureGuide';

type WorkspaceView = 'installer' | 'playground' | 'source' | 'guide';

interface ToolbarActionState {
  isActiveIcon: boolean;
  badgeText: string;
  badgeBgColor: string;
  title: string;
}

const ROUTE_TITLES: Record<string, string> = {
  '/orders': '订单履约管理 - 核心商城后台',
  '/catalog#/sku-inventory': '商品库存中心 - 核心商城后台',
  '/workspace#/notifications': '消息通知中心 - 核心商城后台'
};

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
  const [iconBytesMap, setIconBytesMap] = useState<Record<string, Uint8Array>>({});
  const [currentRoute, setCurrentRoute] = useState<string>('/orders');
  const [currentPageTitle, setCurrentPageTitle] = useState<string>(ROUTE_TITLES['/orders']);
  const [simulatedHost, setSimulatedHost] = useState<string>('localhost');
  const [toolbarAction, setToolbarAction] = useState<ToolbarActionState>({
    isActiveIcon: true,
    badgeText: '',
    badgeBgColor: '#E11D48',
    title: '前端接口健康度巡检（监听中）'
  });

  const panelIframeRef = useRef<HTMLIFrameElement | null>(null);
  const panelReadyRef = useRef<boolean>(false);
  const injectReadyRef = useRef<boolean>(false);
  const pendingEventsRef = useRef<Array<{ eventType: string; payload: unknown }>>([]);
  const simulatedHostRef = useRef<string>('localhost');
  const domainOverridesRef = useRef<Record<string, boolean>>({});
  const seededInitialTrafficRef = useRef<boolean>(false);

  // 1. 加载全部 MV3 文本源码与高清激活/未激活 PNG 图标供检视与免解压 ZIP 打包
  useEffect(() => {
    let cancelled = false;
    async function loadExtensionAssets() {
      const [textEntries, iconEntries] = await Promise.all([
        Promise.all(
          EXTENSION_FILES.map(async (meta) => {
            try {
              const res = await window.fetch(`/chrome-extension/${meta.filename}`);
              const text = await res.text();
              return [meta.filename, text] as const;
            } catch {
              return [meta.filename, ''] as const;
            }
          })
        ),
        Promise.all(
          EXTENSION_ICON_FILENAMES.map(async (iconName) => {
            try {
              const res = await window.fetch(`/chrome-extension/${iconName}`);
              const buf = await res.arrayBuffer();
              return [iconName, new Uint8Array(buf)] as const;
            } catch {
              return [iconName, new Uint8Array(0)] as const;
            }
          })
        )
      ]);
      if (!cancelled) {
        setFilesMap(Object.fromEntries(textEntries));
        setIconBytesMap(Object.fromEntries(iconEntries));
      }
    }
    loadExtensionAssets();
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. 在当前页面挂载真实的 /chrome-extension/inject.js，并将消息桥接至右侧 Side Panel 沙箱
  useEffect(() => {
    const maybeSeedInitialTraffic = () => {
      if (panelReadyRef.current && injectReadyRef.current && !seededInitialTrafficRef.current) {
        seededInitialTrafficRef.current = true;
        runInitialDemoScenario();
      }
    };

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

      // 接收来自 background.js -> chrome.action 的工具栏图标激活态与红点角标实时同步
      if (data.source === '__SANDBOX_ACTION_UI__' && data.actionState) {
        setToolbarAction(data.actionState as ToolbarActionState);
        return;
      }

      // 来自右侧 Side Panel 沙箱就绪信号（此时 background.js 与 sidepanel.js 已完成监听注册）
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
          const queued = [...pendingEventsRef.current];
          pendingEventsRef.current = [];
          for (const item of queued) {
            forwardToSidePanel(item.eventType, item.payload);
          }
        }
        maybeSeedInitialTraffic();
        return;
      }

      // 来自 Side Panel 的域名监控白名单开关变更同步
      if (data.source === '__SANDBOX_BRIDGE_SYNC__' && data.domainOverrides) {
        domainOverridesRef.current = data.domainOverrides;
        return;
      }

      // 来自真实 inject.js 的采集事件
      if (event.source === window && data.source === '__API_AUDIT_EXT__') {
        injectReadyRef.current = true;
        if (data.type === 'ROUTE_VISIT' && data.payload?.route) {
          setCurrentRoute(String(data.payload.route));
          if (data.payload.pageTitle) {
            setCurrentPageTitle(String(data.payload.pageTitle));
          }
        }
        if (data.type === 'API_CALL' || data.type === 'ROUTE_VISIT') {
          forwardToSidePanel(data.type, data.payload);
        }
        maybeSeedInitialTraffic();
      }
    };

    window.addEventListener('message', handleWindowMessage);

    // 初始化默认业务路由 /orders 与业务页面 Title，供 inject.js 真实采集
    document.title = ROUTE_TITLES['/orders'];
    if (window.location.pathname === '/') {
      window.history.replaceState({}, '', '/orders');
      setCurrentRoute('/orders');
      setCurrentPageTitle(ROUTE_TITLES['/orders']);
    }

    const existingScript = document.getElementById('mv3-real-inject-script') as HTMLScriptElement | null;
    if (!existingScript) {
      const script = document.createElement('script');
      script.id = 'mv3-real-inject-script';
      script.src = '/chrome-extension/inject.js';
      script.onload = () => {
        injectReadyRef.current = true;
        maybeSeedInitialTraffic();
      };
      document.head.appendChild(script);
    } else {
      injectReadyRef.current = true;
      maybeSeedInitialTraffic();
    }

    return () => {
      window.removeEventListener('message', handleWindowMessage);
    };
  }, []);

  async function runInitialDemoScenario() {
    try {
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

  const handleSwitchRoute = (pathname: string, hash = '', explicitTitle?: string) => {
    const hashPart = hash.startsWith('#/') ? hash.split('?')[0] : '';
    const logicalRoute = `${pathname}${hashPart}`;
    const nextTitle = explicitTitle || ROUTE_TITLES[logicalRoute] || `${logicalRoute} - 业务控制台`;
    document.title = nextTitle;
    setCurrentPageTitle(nextTitle);

    const nextUrl = `${pathname}${hash}`;
    window.history.pushState({}, '', nextUrl);
    setCurrentRoute(logicalRoute);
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
    const textEntries: ZipInputFile[] = EXTENSION_FILES.map((f) => ({
      name: f.filename,
      content: filesMap[f.filename] || ''
    }));
    const iconEntries: ZipInputFile[] = EXTENSION_ICON_FILENAMES.filter(
      (name) => iconBytesMap[name] && iconBytesMap[name].length > 0
    ).map((name) => ({
      name,
      content: iconBytesMap[name]
    }));

    const zipBytes = buildDragDropExtensionZip([...textEntries, ...iconEntries]);
    const blob = new Blob([zipBytes], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'api-health-audit-v1.1.0.zip';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const displayProtocol = simulatedHost === 'localhost' ? 'http://' : 'https://';
  const displayPort = simulatedHost === 'localhost' ? ':3000' : '';

  return (
    <div className="min-h-screen flex flex-col bg-[#09090b] text-zinc-100">
      {/* 严格遵循三区单行顶栏契约：品牌词标 — 导航链接 — 单一主操作按钮 */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#09090b]/95 backdrop-blur-md shrink-0">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 h-14">
          <a
            href="/orders"
            onClick={(e) => {
              e.preventDefault();
              setActiveView('installer');
            }}
            className="text-[15px] font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0"
          >
            API Health Audit
          </a>

          <nav className="flex items-center gap-7 text-[13px] font-medium text-zinc-400 overflow-x-auto" aria-label="主工作区导航">
            <button
              type="button"
              onClick={() => setActiveView('installer')}
              className={`h-14 inline-flex items-center transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                activeView === 'installer'
                  ? 'border-indigo-400 text-zinc-100 font-semibold'
                  : 'border-transparent hover:text-zinc-200'
              }`}
            >
              一键安装中心
            </button>
            <button
              type="button"
              onClick={() => setActiveView('playground')}
              className={`h-14 inline-flex items-center transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                activeView === 'playground'
                  ? 'border-indigo-400 text-zinc-100 font-semibold'
                  : 'border-transparent hover:text-zinc-200'
              }`}
            >
              在线仿真靶场
            </button>
            <button
              type="button"
              onClick={() => setActiveView('source')}
              className={`h-14 inline-flex items-center transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                activeView === 'source'
                  ? 'border-indigo-400 text-zinc-100 font-semibold'
                  : 'border-transparent hover:text-zinc-200'
              }`}
            >
              扩展源码检视
            </button>
            <button
              type="button"
              onClick={() => setActiveView('guide')}
              className={`h-14 inline-flex items-center transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                activeView === 'guide'
                  ? 'border-indigo-400 text-zinc-100 font-semibold'
                  : 'border-transparent hover:text-zinc-200'
              }`}
            >
              架构说明
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>下载免解压安装包</span>
            </button>
          </div>
        </div>
      </header>

      {/* 主体双栏工作台：左侧主视图 + 右侧带真实 Chrome 工具栏角标模拟器的 Side Panel */}
      <div className="mx-auto w-full max-w-[1440px] flex-1 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_430px] gap-8 px-6 py-7 items-start">
        <main className="min-w-0">
          {activeView === 'installer' && (
            <InstallerCenter
              onDownloadDragDropZip={handleDownloadZip}
              onOpenPlayground={() => setActiveView('playground')}
            />
          )}
          {activeView === 'playground' && (
            <SimulationPlayground
              currentRoute={currentRoute}
              currentPageTitle={currentPageTitle}
              simulatedHost={simulatedHost}
              onSwitchRoute={handleSwitchRoute}
              onSwitchSimulatedHost={handleSwitchSimulatedHost}
            />
          )}
          {activeView === 'source' && (
            <SourceCodeViewer filesMap={filesMap} onDownloadZip={handleDownloadZip} />
          )}
          {activeView === 'guide' && <ArchitectureGuide />}
        </main>

        {/* 右侧固定停靠：顶部模拟真实 Chrome 工具栏图标（激活/置灰 + 红点数字角标）+ 真实 Side Panel */}
        <aside
          aria-label="Chrome 浏览器工具栏与 Side Panel 实时预览"
          className="rounded-xl border border-white/[0.1] bg-[#111114] overflow-hidden flex flex-col h-[740px] xl:h-[calc(100vh-108px)] xl:sticky xl:top-[82px]"
        >
          {/* 模拟 Chrome 浏览器地址栏与固定扩展图标（由 background.js 真实 chrome.action.* 驱动） */}
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#18181d] px-3.5 py-2 text-xs shrink-0">
            <div className="flex items-center gap-2 min-w-0 flex-1 rounded-full bg-[#09090b] border border-white/[0.07] px-3 py-1 font-mono text-[11px] text-zinc-400">
              <span className="truncate">
                {displayProtocol}
                <strong className="text-zinc-200 font-semibold">{simulatedHost}</strong>
                {displayPort}
                {currentRoute}
              </span>
            </div>

            {/* 浏览器右上角扩展程序固定图标（实时展示激活高亮/置灰未激活 + 红点异常数字） */}
            <div
              data-testid="chrome-toolbar-action-preview"
              title={toolbarAction.title}
              className="flex items-center gap-2.5 rounded-lg border border-white/[0.08] bg-[#111114] px-2.5 py-1 shrink-0"
            >
              <div className="relative flex items-center justify-center w-6 h-6">
                <img
                  src={
                    toolbarAction.isActiveIcon
                      ? '/chrome-extension/icon-32.png'
                      : '/chrome-extension/icon-inactive-32.png'
                  }
                  alt={toolbarAction.isActiveIcon ? '插件图标：监听激活态' : '插件图标：未监听置灰态'}
                  className="w-5 h-5 rounded-[4px]"
                  referrerPolicy="no-referrer"
                />
                {toolbarAction.badgeText && (
                  <span
                    data-testid="chrome-toolbar-red-badge"
                    className="absolute -top-1.5 -right-2 min-w-[16px] h-[15px] px-1 rounded-full bg-[#E11D48] text-white font-mono text-[10px] font-bold leading-none flex items-center justify-center shadow-sm tabular-nums"
                  >
                    {toolbarAction.badgeText}
                  </span>
                )}
              </div>
              <span className="text-[11px] font-medium text-zinc-300 whitespace-nowrap">
                {toolbarAction.isActiveIcon
                  ? toolbarAction.badgeText
                    ? `激活 · ${toolbarAction.badgeText} 异常`
                    : '激活 · 健康'
                  : '未监听'}
              </span>
            </div>
          </div>

          <iframe
            ref={panelIframeRef}
            src="/sandbox-sidepanel.html"
            title="前端接口健康度巡检 Chrome Side Panel"
            className="w-full flex-1 border-0 bg-[#09090b]"
          />
        </aside>
      </div>
    </div>
  );
}
