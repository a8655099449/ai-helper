import React, { useState } from 'react';
import { Play, Navigation, ShieldCheck, Globe, Clock, Filter } from 'lucide-react';

interface SimulationPlaygroundProps {
  currentRoute: string;
  simulatedHost: string;
  onSwitchRoute: (path: string, hash?: string) => void;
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
      detail: '已在 /orders 路由自动触发 1 组突发重复请求与 1 组订单详情 N+1 并发风暴，请查看右侧侧边栏。'
    }
  ]);

  const appendLog = (title: string, detail: string) => {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    setLogs((prev) => [{ id: `${Date.now()}-${Math.random()}`, time, title, detail }, ...prev.slice(0, 7)]);
  };

  // 场景 1：突发重复调用（同时验证 Query 参数不同顺序自动按字母归一化为同一 fingerprint）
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
        'GET /api/v1/user/profile（含乱序 Query 与 Request 实例入参，均归一化为相同 fingerprint）'
      );
    } finally {
      setBusyAction(null);
    }
  }

  // 场景 2：GET 路径 ID 循环详情调用（XMLHttpRequest 触发 N+1 风暴）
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
        'GET /api/v1/orders/:id?include=*&tab=* 共命中 6 个不同 ID 指纹，触发 N+1 详情风暴告警'
      );
    } finally {
      setBusyAction(null);
    }
  }

  // 场景 3：POST 不同 JSON Body 触发 N+1 详情风暴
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
        'POST /api/v1/sku/detail 相同接口模板携带 6 组不同 JSON 入参，触发 POST N+1 风暴告警'
      );
    } finally {
      setBusyAction(null);
    }
  }

  // 场景 4：固定 ~2.1s 间隔触发 3 次调用，验证「累计重复 + 疑似轮询」防误报标注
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
        'GET /api/v1/notifications/unread 连续间隔误差 < 15% 且 ≥ 2s，侧边栏已自动标注「疑似轮询」'
      );
    } finally {
      setPollingStep(0);
      setBusyAction(null);
    }
  }

  // 场景 5：UUID 路径归一化与静态资源过滤验证
  async function triggerNoiseFilterCheck() {
    setBusyAction('noise');
    try {
      await Promise.all([
        window.fetch('/chrome-extension/sidepanel.css'),
        window.fetch('/api/v1/audit/item/550e8400-e29b-41d4-a716-446655440000?source=manual')
      ]);
      appendLog(
        '已验证静态资源过滤与 UUID 归一化',
        '.css 静态请求已被 inject.js 忽略；UUID 接口已归一化为 GET /api/v1/audit/item/:id?source=*'
      );
    } finally {
      setBusyAction(null);
    }
  }

  const routes = [
    { label: '订单管理页', path: '/orders', hash: '', full: '/orders' },
    { label: '商品库存 Hash 路由', path: '/catalog', hash: '#/sku-inventory', full: '/catalog#/sku-inventory' },
    { label: '消息中心 Hash 路由', path: '/workspace', hash: '#/notifications?tab=unread', full: '/workspace#/notifications' }
  ];

  return (
    <div className="space-y-6">
      {/* 顶部路由与域名环境状态条 */}
      <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              在线 SPA 业务请求靶场（真实运行 inject.js → background.js → sidepanel.js）
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              当前页面已直接挂载原生 <code className="text-sky-400">inject.js</code>，所有按钮均发起真实 HTTP{' '}
              <code className="text-slate-300">fetch</code> 或 <code className="text-slate-300">XMLHttpRequest</code>{' '}
              并实时同步至右侧 Chrome Side Panel。
            </p>
          </div>
          <div className="text-right font-mono text-xs text-slate-400">
            <div>
              当前逻辑路由：<span className="font-semibold text-sky-400">{currentRoute}</span>
            </div>
            <div className="mt-0.5">
              模拟站点域名：<span className="text-slate-200">{simulatedHost}</span>
            </div>
          </div>
        </div>

        {/* SPA 路由切换与站点白名单策略切换 */}
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-400">
              <Navigation className="h-3.5 w-3.5 text-sky-400" />
              <span>切换 SPA 逻辑路由（测试 pushState / hashchange 路由分组）</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {routes.map((r) => {
                const active = currentRoute === r.full;
                return (
                  <button
                    key={r.full}
                    type="button"
                    onClick={() => onSwitchRoute(r.path, r.hash)}
                    className={`rounded-md border px-3 py-1.5 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-sky-500 bg-sky-500/15 text-sky-300 font-semibold'
                        : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600 hover:bg-slate-800'
                    }`}
                  >
                    {r.full}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-400">
              <Globe className="h-3.5 w-3.5 text-sky-400" />
              <span>切换当前标签页域名（测试本地默认开启 vs 外部域名白名单）</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onSwitchSimulatedHost('localhost')}
                className={`rounded-md border px-3 py-1.5 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                  simulatedHost === 'localhost'
                    ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300 font-semibold'
                    : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                }`}
              >
                localhost（默认自动监控）
              </button>
              <button
                type="button"
                onClick={() => onSwitchSimulatedHost('erp.corp-external.com')}
                className={`rounded-md border px-3 py-1.5 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                  simulatedHost === 'erp.corp-external.com'
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-300 font-semibold'
                    : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                }`}
              >
                erp.corp-external.com（需点白名单开启）
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 异常触发测试矩阵 */}
      <section className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-900/60 p-4">
          <div>
            <div className="text-xs text-rose-400 font-semibold">重复调用检测 · 2000ms 时间窗口 ≥ 2 次</div>
            <h3 className="mt-1 text-sm font-semibold text-slate-100">突发重复调用（含乱序 Query 归一化）</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              并发触发 3 次 <code className="text-slate-300">GET /api/v1/user/profile</code>，故意打乱{' '}
              <code>?role=admin&amp;tenant=core-mall</code> 参数顺序并混用 <code>new Request()</code> 对象。
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerBurstDuplicateProfile}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-800/90 px-3.5 py-2 text-xs font-semibold text-slate-100 transition-colors hover:border-rose-500/60 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 text-rose-400" />
            <span>触发突发重复请求 (×3)</span>
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-900/60 p-4">
          <div>
            <div className="text-xs text-rose-400 font-semibold">详情风暴检测 · 同一 Pattern 不同指纹 ≥ 5</div>
            <h3 className="mt-1 text-sm font-semibold text-slate-100">GET 路径动态 ID 循环查详情（XHR N+1）</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              模拟先拉取订单列表，再在循环中使用 <code>XMLHttpRequest</code> 并发请求 6 个不同订单 ID{' '}
              <code className="text-slate-300">/api/v1/orders/10201..10206</code>。
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerGetOrderDetailStorm}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-800/90 px-3.5 py-2 text-xs font-semibold text-slate-100 transition-colors hover:border-rose-500/60 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 text-rose-400" />
            <span>触发 GET N+1 详情风暴 (×6 ID)</span>
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-900/60 p-4">
          <div>
            <div className="text-xs text-sky-400 font-semibold">POST Body 摘要指纹 · N+1 风暴</div>
            <h3 className="mt-1 text-sm font-semibold text-slate-100">POST 相同路径 + 不同 JSON Body 并发风暴</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              并发请求 6 次 <code className="text-slate-300">POST /api/v1/sku/detail</code>，每次携带不同{' '}
              <code>skuId</code> JSON 请求体，验证 Body 指纹采集与聚合。
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerPostSkuBodyStorm}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-800/90 px-3.5 py-2 text-xs font-semibold text-slate-100 transition-colors hover:border-sky-500/60 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 text-sky-400" />
            <span>触发 POST Body N+1 风暴 (×6)</span>
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-lg border border-slate-800 bg-slate-900/60 p-4">
          <div>
            <div className="text-xs text-amber-400 font-semibold">累计重复 ≥ 3 次 · 间隔误差 ±15% 内且 ≥ 2s</div>
            <h3 className="mt-1 text-sm font-semibold text-slate-100">均匀间隔定时请求（疑似轮询识别）</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              每隔 2.1 秒发起一次未读消息查询（共 3 次，耗时约 4.2 秒），验证累计重复告警自动附加「疑似轮询」标记。
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerSteadyPolling}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-800/90 px-3.5 py-2 text-xs font-semibold text-slate-100 transition-colors hover:border-amber-500/60 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Clock className="h-3.5 w-3.5 text-amber-400" />
            <span>
              {pollingStep > 0 ? `正在轮询采样 (${pollingStep}/3)...` : '触发 2.1s 定时轮询采样 (×3)'}
            </span>
          </button>
        </div>
      </section>

      {/* 辅助验证与操作日志 */}
      <section className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span>靶场请求触发记录</span>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={triggerNoiseFilterCheck}
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Filter className="h-3 w-3 text-sky-400" />
            <span>验证静态资源过滤 &amp; UUID 路径归一化</span>
          </button>
        </div>

        <div className="mt-3 divide-y divide-slate-800/80 text-xs">
          {logs.map((item) => (
            <div key={item.id} className="py-2 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1">
              <div className="text-slate-200">
                <span className="font-semibold">{item.title}</span>
                <span className="mx-2 text-slate-600">·</span>
                <span className="text-slate-400">{item.detail}</span>
              </div>
              <span className="font-mono text-[11px] text-slate-500 shrink-0">{item.time}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
