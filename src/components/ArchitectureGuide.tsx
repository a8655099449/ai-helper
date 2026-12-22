import React from 'react';

export const ArchitectureGuide: React.FC = () => {
  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="text-base font-semibold text-slate-100">01. MV3 严格三层隔离通信架构</h2>
        <p className="mt-1 text-sm text-slate-400">
          严格遵循 Chrome Manifest V3 主世界与隔离世界权限边界，零侵入宿主页面请求生命周期。
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 pr-4 font-semibold">脚本文件</th>
                <th className="py-2.5 px-4 font-semibold">运行环境与时机</th>
                <th className="py-2.5 px-4 font-semibold">通信机制</th>
                <th className="py-2.5 pl-4 font-semibold">核心职责与安全边界</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 text-slate-300">
              <tr>
                <td className="py-3 pr-4 font-mono text-sky-400 font-semibold">inject.js</td>
                <td className="py-3 px-4 font-mono">MAIN · document_start</td>
                <td className="py-3 px-4 font-mono">window.postMessage</td>
                <td className="py-3 pl-4 text-slate-400">
                  不调用任何 <code>chrome.*</code> API；用 <code>try/catch</code> 安全包裹{' '}
                  <code>fetch</code> / <code>XHR</code> 与 History 路由，提取 Body 摘要与 4 行业务栈。
                </td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-mono text-sky-400 font-semibold">bridge.js</td>
                <td className="py-3 px-4 font-mono">ISOLATED · document_start</td>
                <td className="py-3 px-4 font-mono">chrome.runtime.sendMessage</td>
                <td className="py-3 pl-4 text-slate-400">
                  校验 <code>source === &apos;__API_AUDIT_EXT__&apos;</code>，缓冲首屏早期消息，按本地/内网默认策略与白名单决定是否上报。
                </td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-mono text-sky-400 font-semibold">background.js</td>
                <td className="py-3 px-4 font-mono">Service Worker</td>
                <td className="py-3 px-4 font-mono">chrome.storage.session</td>
                <td className="py-3 pl-4 text-slate-400">
                  按 <code>tabId → route</code> 聚合计算 <code>fingerprint</code> 与 <code>pattern</code>，实时判定重复调用、疑似轮询与 N+1 风暴。
                </td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-mono text-sky-400 font-semibold">sidepanel.*</td>
                <td className="py-3 px-4 font-mono">Chrome Side Panel</td>
                <td className="py-3 px-4 font-mono">onMessage + tabs.query</td>
                <td className="py-3 pl-4 text-slate-400">
                  点击扩展图标即开；支持站点监控开关、阈值热调整、三视图切换与一键复制 Markdown AI 修复诊断单。
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="text-base font-semibold text-slate-100">02. 本地 Chrome 浏览器安装与验证步骤</h2>
        <ol className="mt-3 space-y-3 text-sm text-slate-300 list-decimal list-inside">
          <li>
            <span className="font-semibold text-slate-100">获取扩展目录</span>：点击右上角「下载扩展 ZIP 包」并解压到本地文件夹（如{' '}
            <code className="text-sky-400">api-health-audit-ext/</code>），确认目录内包含{' '}
            <code>manifest.json</code>、<code>inject.js</code>、<code>bridge.js</code>、<code>background.js</code>、
            <code>sidepanel.html</code>、<code>sidepanel.css</code>、<code>sidepanel.js</code> 共 7 个文件。
          </li>
          <li>
            <span className="font-semibold text-slate-100">加载未打包扩展</span>：在 Chrome 地址栏打开{' '}
            <code className="text-sky-400">chrome://extensions</code>，开启右上角「开发者模式（Developer mode）」，点击左上角「加载已解压的扩展程序（Load unpacked）」并选择该文件夹。
          </li>
          <li>
            <span className="font-semibold text-slate-100">打开侧边栏实测</span>：点击浏览器工具栏上的插件图标，右侧将直接弹出「前端接口健康度巡检」侧边栏。访问任意本地开发站点（<code>localhost</code> / <code>127.0.0.1</code> 自动监控）或外部站点（一键点击「监控当前域名」后刷新/交互），即可查看重复请求、N+1 风暴及一键复制 AI 修复诊断单。
          </li>
        </ol>
      </section>
    </div>
  );
};
