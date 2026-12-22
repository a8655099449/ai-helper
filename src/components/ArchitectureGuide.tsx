import React from 'react';

export const ArchitectureGuide: React.FC = () => {
  return (
    <div className="space-y-7">
      <div className="max-w-2xl">
        <div className="text-xs font-medium text-indigo-400">架构设计与隔离边界</div>
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-zinc-100">
          MV3 三层隔离通信与巡检算法说明
        </h1>
        <p className="mt-1.5 text-sm text-zinc-400">
          严格遵循 Chrome Manifest V3 主世界与隔离世界权限边界，零侵入宿主页面业务请求生命周期。
        </p>
      </div>

      <section className="rounded-xl border border-white/[0.08] bg-[#111114] p-6">
        <h2 className="text-base font-semibold text-zinc-100">01. MV3 严格三层隔离通信架构</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-zinc-400">
                <th className="py-2.5 pr-4 font-semibold">脚本文件</th>
                <th className="py-2.5 px-4 font-semibold">运行环境与时机</th>
                <th className="py-2.5 px-4 font-semibold">通信机制</th>
                <th className="py-2.5 pl-4 font-semibold">核心职责与安全边界</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-zinc-300">
              <tr>
                <td className="py-3.5 pr-4 font-mono text-indigo-300 font-semibold whitespace-nowrap">inject.js</td>
                <td className="py-3.5 px-4 font-mono whitespace-nowrap">MAIN · document_start</td>
                <td className="py-3.5 px-4 font-mono whitespace-nowrap">window.postMessage</td>
                <td className="py-3.5 pl-4 text-zinc-400 leading-relaxed">
                  不调用任何 <code>chrome.*</code> API；用 <code>try/catch</code> 安全包裹{' '}
                  <code>fetch</code> / <code>XHR</code> 与 History 路由，提取 Body 摘要与 4 行业务栈。
                </td>
              </tr>
              <tr>
                <td className="py-3.5 pr-4 font-mono text-indigo-300 font-semibold whitespace-nowrap">bridge.js</td>
                <td className="py-3.5 px-4 font-mono whitespace-nowrap">ISOLATED · document_start</td>
                <td className="py-3.5 px-4 font-mono whitespace-nowrap">chrome.runtime.sendMessage</td>
                <td className="py-3.5 pl-4 text-zinc-400 leading-relaxed">
                  校验 <code>source === &apos;__API_AUDIT_EXT__&apos;</code>，缓冲首屏早期消息，按本地/内网默认策略与白名单决定是否上报。
                </td>
              </tr>
              <tr>
                <td className="py-3.5 pr-4 font-mono text-indigo-300 font-semibold whitespace-nowrap">background.js</td>
                <td className="py-3.5 px-4 font-mono whitespace-nowrap">Service Worker</td>
                <td className="py-3.5 px-4 font-mono whitespace-nowrap">chrome.storage.session</td>
                <td className="py-3.5 pl-4 text-zinc-400 leading-relaxed">
                  按 <code>tabId → route</code> 聚合计算 <code>fingerprint</code> 与 <code>pattern</code>，实时判定重复调用、疑似轮询与 N+1 风暴。
                </td>
              </tr>
              <tr>
                <td className="py-3.5 pr-4 font-mono text-indigo-300 font-semibold whitespace-nowrap">sidepanel.*</td>
                <td className="py-3.5 px-4 font-mono whitespace-nowrap">Chrome Side Panel</td>
                <td className="py-3.5 px-4 font-mono whitespace-nowrap">onMessage + tabs.query</td>
                <td className="py-3.5 pl-4 text-zinc-400 leading-relaxed">
                  点击扩展图标即开；支持站点监控开关、阈值热调整、三视图切换，以及单条、单页或跨路由一键复制全部异常 Markdown 诊断单。
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-white/[0.08] bg-[#111114] p-6">
        <h2 className="text-base font-semibold text-zinc-100">02. 本地 Chrome 安装与巡检使用流程</h2>
        <ol className="mt-3.5 space-y-3 text-sm text-zinc-300 list-decimal list-inside leading-relaxed">
          <li>
            <span className="font-semibold text-zinc-100">免解压拖拽直装</span>：点击顶部「下载免解压安装包」获取{' '}
            <code>api-health-audit-v1.0.0.zip</code>，在 Chrome 打开 <code>chrome://extensions</code> 并开启右上角「开发者模式」，将{' '}
            <code>.zip</code> 直接拖入窗口即可完成安装。
          </li>
          <li>
            <span className="font-semibold text-zinc-100">开启侧边栏巡检</span>：点击浏览器工具栏上的扩展图标，右侧即刻弹出「前端接口健康度巡检」侧边栏；访问{' '}
            <code>localhost</code>、<code>127.0.0.1</code> 或内网 IP 自动开启监控，外部域名可一键加入白名单。
          </li>
          <li>
            <span className="font-semibold text-zinc-100">一键复制全部异常交给 AI 修复</span>：点击侧边栏顶部的「一键复制全部异常 (N)」，即可导出当前标签页所有访问路由下的重复请求、N+1 风暴样本、前端业务调用栈及优化建议。
          </li>
        </ol>
      </section>
    </div>
  );
};
