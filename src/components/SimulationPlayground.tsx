import React, { useState } from 'react';
import { Play, Navigation, Globe, Clock, Filter } from 'lucide-react';

interface SimulationPlaygroundProps {
  currentRoute: string;
  currentPageTitle: string;
  simulatedHost: string;
  onSwitchRoute: (path: string, hash?: string, pageTitle?: string) => void;
  onSwitchSimulatedHost: (host: string) => void;
}

interface ActionLogItem {
  id: string;
  time: string;
  title: string;
  detail: string;
}

export const SimulationPlayground: React.FC<SimulationPlaygroundProps> = ({
  currentRoute,
  currentPageTitle,
  simulatedHost,
  onSwitchRoute,
  onSwitchSimulatedHost
}) => {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pollingStep, setPollingStep] = useState<number>(0);
  const [logs, setLogs] = useState<ActionLogItem[]>([
    {
      id: 'boot',
      time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      title: '首屏演示流量已就绪',
      detail: '已在「订单履约管理 (/orders)」自动触发重复调用与 N+1 风暴，请观察右上角插件红点角标与侧边栏页面标题定位。'
    }
  ]);

  const appendLog = (title: string, detail: string) => {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    setLogs((prev) => [{ id: `${Date.now()}-${Math.random()}`, time, title, detail }, ...prev.slice(0, 7)]);
  };

  async function triggerBurstDuplicateProfile() {
    setBusyAction('burst');
    try {
      await Promise.all([
        window.fetch('/api/v1/user/profile?tenant=core-mall&role=admin'),
        window.fetch('/api/v1/user/profile?role=admin&tenant=core-mall'),
        window.fetch(new Request('/api/v1/user/profile?tenant=core-mall&role=admin', { method: 'GET' }))
      ]);
      appendLog(
        '已发送 3 次突发重复请求 (window.fetch)',
        `在「${currentPageTitle}」触发 GET /api/v1/user/profile`
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function triggerGetOrderDetailStorm() {
    setBusyAction('get-storm');
    try {
      await window.fetch('/api/v1/orders?page=1&pageSize=6');
      const orderIds = [10201, 10202, 10203, 10204, 10205, 10206];

      await Promise.all(
        orderIds.map(
          (orderId) =>
            new Promise<void>((resolve) => {
              const xhr = new XMLHttpRequest();
              xhr.open('GET', `/api/v1/orders/${orderId}?include=items&tab=detail`);
              xhr.addEventListener('loadend', () => resolve(), { once: true });
              xhr.send();
            })
        )
      );

      appendLog(
        '已发送 1+6 次列表循环查详情请求 (XHR)',
        `在「${currentPageTitle}」命中 6 个不同 ID 指纹，触发 N+1 风暴告警`
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function triggerPostSkuBodyStorm() {
    setBusyAction('post-storm');
    try {
      const skus = ['SKU-9001', 'SKU-9002', 'SKU-9003', 'SKU-9004', 'SKU-9005', 'SKU-9006'];
      await Promise.all(
        skus.map((skuId) =>
          window.fetch('/api/v1/sku/detail', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ skuId, warehouse: 'CN-SHANGHAI-01' })
          })
        )
      );
      appendLog(
        '已发送 6 次不同 POST Body 详情请求',
        `在「${currentPageTitle}」触发 POST /api/v1/sku/detail N+1 风暴告警`
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function triggerSteadyPolling() {
    if (pollingStep > 0) return;
    setBusyAction('polling');
    try {
      for (let step = 1; step <= 3; step++) {
        setPollingStep(step);
        await window.fetch('/api/v1/notifications/unread?channel=bell');
        if (step < 3) {
          await new Promise((r) => setTimeout(r, 2100));
        }
      }
      appendLog(
        '已完成 3 次固定 2.1s 间隔请求',
        'GET /api/v1/notifications/unread 已标注「疑似轮询」，可在侧边栏点击「忽略」屏蔽报警'
      );
    } finally {
      setPollingStep(0);
      setBusyAction(null);
    }
  }

  async function triggerNoiseFilterCheck() {
    setBusyAction('noise');
    try {
      await Promise.all([
        window.fetch('/chrome-extension/sidepanel.css'),
        window.fetch('/api/v1/audit/item/550e8400-e29b-41d4-a716-446655440000?source=manual')
      ]);
      appendLog(
        '已验证静态资源过滤与 UUID 归一化',
        '.css 静态请求已被忽略；UUID 接口已归一化为 GET /api/v1/audit/item/:id?source=*'
      );
    } finally {
      setBusyAction(null);
    }
  }

  const routes = [
    {
      title: '订单履约管理 - 核心商城后台',
      shortTitle: '订单履约管理',
      path: '/orders',
      hash: '',
      full: '/orders'
    },
    {
      title: '商品库存中心 - 核心商城后台',
      shortTitle: '商品库存中心',
      path: '/catalog',
      hash: '#/sku-inventory',
      full: '/catalog#/sku-inventory'
    },
    {
      title: '消息通知中心 - 核心商城后台',
      shortTitle: '消息通知中心',
      path: '/workspace',
      hash: '#/notifications?tab=unread',
      full: '/workspace#/notifications'
    }
  ];

  return (
    <div className="space-y-7">
      {/* 顶部标题与当前业务页面 Title + 路由上下文 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="text-indigo-400 font-medium">真实请求链路联调</span>
            <span aria-hidden="true">·</span>
            <span>自动采集 document.title + SPA 路由</span>
          </div>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-zinc-100">
            在线 SPA 接口异常仿真靶场
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            切换下方业务页面或域名，观察右侧顶部模拟工具栏中的<strong className="font-medium text-zinc-200">插件图标激活/置灰状态</strong>、
            <strong className="font-medium text-zinc-200">异常红点数字角标</strong>，以及侧边栏内的<strong className="font-medium text-zinc-200">页面标题定位与异常忽略/取消忽略</strong>。
          </p>
        </div>

        <div className="text-right text-xs text-zinc-400">
          <div>
            页面标题 <span className="font-semibold text-zinc-100">{currentPageTitle}</span>
          </div>
          <div className="mt-0.5 font-mono">
            路由 <span className="text-indigo-300">{currentRoute}</span> · 域名 <span className="text-zinc-200">{simulatedHost}</span>
          </div>
        </div>
      </div>

      {/* 业务页面（Title + Route）切换与站点监听状态测试 */}
      <section className="rounded-xl border border-white/[0.08] bg-[#111114] p-5">
        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <Navigation className="h-3.5 w-3.5 text-indigo-400" />
              <span>切换 SPA 业务页面（同步修改 document.title 与路由）</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {routes.map((r) => {
                const active = currentRoute === r.full;
                return (
                  <button
                    key={r.full}
                    type="button"
                    onClick={() => onSwitchRoute(r.path, r.hash, r.title)}
                    className={`rounded-lg border px-3 py-1.5 text-left transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                        : 'border-white/[0.08] bg-[#09090b] text-zinc-400 hover:border-white/[0.16] hover:text-zinc-200'
                    }`}
                  >
                    <span className="text-xs font-semibold">{r.shortTitle}</span>
                    <span className="ml-1.5 font-mono text-[11px] opacity-75">{r.full}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <Globe className="h-3.5 w-3.5 text-indigo-400" />
              <span>切换当前网页域名（验证图标激活态 vs 未监听置灰态）</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onSwitchSimulatedHost('localhost')}
                className={`rounded-lg border px-3 py-1.5 font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  simulatedHost === 'localhost'
                    ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-300 font-semibold'
                    : 'border-white/[0.08] bg-[#09090b] text-zinc-400 hover:border-white/[0.16] hover:text-zinc-200'
                }`}
              >
                localhost（图标激活高亮）
              </button>
              <button
                type="button"
                onClick={() => onSwitchSimulatedHost('erp.corp-external.com')}
                className={`rounded-lg border px-3 py-1.5 font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  simulatedHost === 'erp.corp-external.com'
                    ? 'border-amber-500/50 bg-amber-500/12 text-amber-300 font-semibold'
                    : 'border-white/[0.08] bg-[#09090b] text-zinc-400 hover:border-white/[0.16] hover:text-zinc-200'
                }`}
              >
                erp.corp-external.com（默认未监听置灰）
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 异常触发测试矩阵 */}
      <section className="grid gap-4 md:grid-cols-2 items-stretch">
        <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111114] p-5">
          <div>
            <div className="text-xs font-medium text-rose-400">重复调用检测 · 2000ms 时间窗口 ≥ 2 次</div>
            <h3 className="mt-1.5 text-[15px] font-semibold text-zinc-100">突发重复调用（含乱序 Query 归一化）</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              并发触发 3 次 <code>GET /api/v1/user/profile</code>，故意打乱{' '}
              <code>?role=admin&amp;tenant=core-mall</code> 参数顺序并混用 <code>new Request()</code> 对象。
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerBurstDuplicateProfile}
            className="mt-5 inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:border-rose-500/50 hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 text-rose-400" />
            <span>触发突发重复请求 (×3)</span>
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111114] p-5">
          <div>
            <div className="text-xs font-medium text-rose-400">详情风暴检测 · 同一模板不同指纹 ≥ 5</div>
            <h3 className="mt-1.5 text-[15px] font-semibold text-zinc-100">GET 路径动态 ID 循环查详情（XHR N+1）</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              模拟先拉取订单列表，再在循环中使用 <code>XMLHttpRequest</code> 并发请求 6 个不同订单 ID{' '}
              <code>/api/v1/orders/10201..10206</code>。
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerGetOrderDetailStorm}
            className="mt-5 inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:border-rose-500/50 hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 text-rose-400" />
            <span>触发 GET N+1 详情风暴 (×6 ID)</span>
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111114] p-5">
          <div>
            <div className="text-xs font-medium text-indigo-400">POST Body 摘要指纹 · N+1 风暴</div>
            <h3 className="mt-1.5 text-[15px] font-semibold text-zinc-100">POST 相同路径 + 不同 JSON Body 风暴</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              并发请求 6 次 <code>POST /api/v1/sku/detail</code>，每次携带不同{' '}
              <code>skuId</code> JSON 请求体，验证跨页面异常聚合与红点角标累加。
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerPostSkuBodyStorm}
            className="mt-5 inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:border-indigo-500/50 hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 text-indigo-400" />
            <span>触发 POST Body N+1 风暴 (×6)</span>
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#111114] p-5">
          <div>
            <div className="text-xs font-medium text-amber-400">累计重复 ≥ 3 次 · 疑似轮询可一键忽略</div>
            <h3 className="mt-1.5 text-[15px] font-semibold text-zinc-100">均匀间隔定时请求（测试忽略不报警）</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              每隔 2.1 秒发起一次未读消息查询（共 3 次），触发「疑似轮询」后可在右侧点击「忽略」测试屏蔽告警与恢复。
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerSteadyPolling}
            className="mt-5 inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:border-amber-500/50 hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Clock className="h-3.5 w-3.5 text-amber-400" />
            <span>
              {pollingStep > 0 ? `正在轮询采样 (${pollingStep}/3)...` : '触发 2.1s 定时轮询采样 (×3)'}
            </span>
          </button>
        </div>
      </section>

      {/* 辅助验证与操作日志 */}
      <section className="rounded-xl border border-white/[0.07] bg-[#111114]/90 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3.5">
          <span className="text-xs font-semibold text-zinc-200">靶场请求触发记录</span>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerNoiseFilterCheck}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#09090b] px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-900 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Filter className="h-3 w-3 text-indigo-400" />
            <span>验证静态资源过滤与 UUID 路径归一化</span>
          </button>
        </div>

        <div className="mt-3 divide-y divide-white/[0.06] text-xs">
          {logs.map((item) => (
            <div key={item.id} className="py-2.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1">
              <div className="text-zinc-200">
                <span className="font-medium">{item.title}</span>
                <span className="mx-2 text-zinc-600" aria-hidden="true">·</span>
                <span className="text-zinc-400">{item.detail}</span>
              </div>
              <span className="font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">{item.time}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
