/**
 * sidepanel.js — Chrome Side Panel 交互控制器与「AI 修复诊断单」Markdown 生成器
 */
(function () {
  'use strict';

  const state = {
    activeTabId: null,
    activeHostname: '',
    activeOrigin: '',
    isMonitored: true,
    isDefaultLocal: true,
    config: {
      burstWindowMs: 2000,
      burstThreshold: 2,
      duplicateThreshold: 3,
      stormThreshold: 5
    },
    report: null,
    selectedRoute: null,
    activeDetailTab: 'anomalies', // 'anomalies' | 'patterns' | 'stream'
    expandedIds: new Set(),
    lastCopiedMarkdown: ''
  };

  // DOM 引用
  const els = {
    statusDot: document.getElementById('status-indicator'),
    hostname: document.getElementById('current-hostname'),
    modeText: document.getElementById('monitor-mode-text'),
    btnWhitelist: document.getElementById('btn-whitelist-domain'),
    toggleMonitor: document.getElementById('toggle-domain-monitor'),
    sumRequests: document.getElementById('sum-requests'),
    sumDuplicates: document.getElementById('sum-duplicates'),
    sumStorms: document.getElementById('sum-storms'),
    btnToggleConfig: document.getElementById('btn-toggle-config'),
    btnClearData: document.getElementById('btn-clear-data'),
    configPanel: document.getElementById('config-panel'),
    cfgBurstWindow: document.getElementById('cfg-burst-window'),
    cfgBurstThreshold: document.getElementById('cfg-burst-threshold'),
    cfgDupThreshold: document.getElementById('cfg-dup-threshold'),
    cfgStormThreshold: document.getElementById('cfg-storm-threshold'),
    btnResetConfig: document.getElementById('btn-reset-config'),
    btnSaveConfig: document.getElementById('btn-save-config'),
    unmonitoredBanner: document.getElementById('unmonitored-banner'),
    btnBannerEnable: document.getElementById('btn-banner-enable'),
    mainWorkspace: document.getElementById('main-workspace'),
    routesCountLabel: document.getElementById('routes-count-label'),
    routeList: document.getElementById('route-list'),
    routeDetailSection: document.getElementById('route-detail-section'),
    detailRouteTitle: document.getElementById('detail-route-title'),
    btnCopyRouteAi: document.getElementById('btn-copy-route-ai'),
    tabAnomalies: document.getElementById('tab-anomalies'),
    tabPatterns: document.getElementById('tab-patterns'),
    tabStream: document.getElementById('tab-stream'),
    tabCountAnomalies: document.getElementById('tab-count-anomalies'),
    tabCountPatterns: document.getElementById('tab-count-patterns'),
    tabCountStream: document.getElementById('tab-count-stream'),
    detailTabContent: document.getElementById('detail-tab-content'),
    toastBar: document.getElementById('toast-bar'),
    toastMessage: document.getElementById('toast-message'),
    btnToggleMdPreview: document.getElementById('btn-toggle-md-preview'),
    btnCloseToast: document.getElementById('btn-close-toast'),
    toastMdPreview: document.getElementById('toast-md-preview')
  };

  function escapeHtml(raw) {
    if (raw === null || raw === undefined) return '';
    return String(raw)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTimeClock(ts) {
    if (!ts) return '--:--:--';
    const d = new Date(ts);
    const pad = function (n) {
      return String(n).padStart(2, '0');
    };
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function parseHostFromUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return { hostname: u.hostname, origin: u.origin };
      }
      return { hostname: '', origin: '' };
    } catch (_e) {
      return { hostname: '', origin: '' };
    }
  }

  function sendBgMessage(payload) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage(payload, function (response) {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response || null);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  async function resolveActiveTab() {
    return new Promise(function (resolve) {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
          if (chrome.runtime.lastError || !tabs || tabs.length === 0) {
            resolve(null);
            return;
          }
          resolve(tabs[0]);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  async function refreshPanelData() {
    const tab = await resolveActiveTab();
    if (!tab || typeof tab.id !== 'number') {
      els.hostname.textContent = '未检测到活动网页标签';
      els.modeText.textContent = '不可用';
      return;
    }

    const parsed = parseHostFromUrl(tab.url || '');
    const tabChanged = state.activeTabId !== tab.id;
    state.activeTabId = tab.id;
    state.activeHostname = parsed.hostname;
    state.activeOrigin = parsed.origin;

    if (tabChanged) {
      state.selectedRoute = null;
      state.expandedIds.clear();
    }

    const res = await sendBgMessage({
      type: 'GET_PANEL_STATE',
      tabId: tab.id,
      hostname: parsed.hostname
    });

    if (!res || !res.ok) {
      return;
    }

    state.config = res.config || state.config;
    state.report = res.report;
    if (res.domainStatus) {
      state.isMonitored = Boolean(res.domainStatus.isMonitored);
      state.isDefaultLocal = Boolean(res.domainStatus.isDefaultLocal);
    }

    syncConfigInputs();
    ensureSelectedRoute();
    renderAll();
  }

  function syncConfigInputs() {
    els.cfgBurstWindow.value = state.config.burstWindowMs;
    els.cfgBurstThreshold.value = state.config.burstThreshold;
    els.cfgDupThreshold.value = state.config.duplicateThreshold;
    els.cfgStormThreshold.value = state.config.stormThreshold;
  }

  function ensureSelectedRoute() {
    const routes = (state.report && state.report.routes) || [];
    if (routes.length === 0) {
      state.selectedRoute = null;
      return;
    }
    const exists = routes.some(function (r) {
      return r.route === state.selectedRoute;
    });
    if (!exists) {
      state.selectedRoute = routes[0].route;
    }
  }

  // ==================== 渲染逻辑 ====================
  function renderAll() {
    renderHeaderAndBanner();
    renderRouteList();
    renderSelectedRouteDetails();
  }

  function renderHeaderAndBanner() {
    const host = state.activeHostname;
    if (!host) {
      els.hostname.textContent = '系统页面 (不支持注入)';
      els.modeText.textContent = '已跳过';
      els.statusDot.classList.remove('is-active');
      els.toggleMonitor.checked = false;
      els.toggleMonitor.disabled = true;
      els.btnWhitelist.classList.add('sp-hidden');
      els.unmonitoredBanner.classList.add('sp-hidden');
    } else {
      els.hostname.textContent = host;
      els.toggleMonitor.disabled = false;
      els.toggleMonitor.checked = state.isMonitored;

      if (state.isMonitored) {
        els.statusDot.classList.add('is-active');
        els.modeText.textContent = state.isDefaultLocal ? '本地默认开启' : '白名单监控中';
        els.btnWhitelist.classList.add('sp-hidden');
        els.unmonitoredBanner.classList.add('sp-hidden');
      } else {
        els.statusDot.classList.remove('is-active');
        els.modeText.textContent = '未开启监控';
        els.btnWhitelist.classList.remove('sp-hidden');
        els.unmonitoredBanner.classList.remove('sp-hidden');
      }
    }

    const summary = (state.report && state.report.summary) || {
      totalRequests: 0,
      totalDuplicates: 0,
      totalStorms: 0
    };
    els.sumRequests.textContent = String(summary.totalRequests);
    els.sumDuplicates.textContent = String(summary.totalDuplicates);
    els.sumStorms.textContent = String(summary.totalStorms);
  }

  function renderRouteList() {
    const routes = (state.report && state.report.routes) || [];
    els.routesCountLabel.textContent = routes.length + ' 个路由';

    if (routes.length === 0) {
      els.routeList.innerHTML =
        '<li class="sp-empty">' +
        '<p class="sp-empty-title">暂无采集到的接口记录</p>' +
        '<p>在目标页面执行交互或刷新页面后，接口统计将按路由实时归类展示。</p>' +
        '</li>';
      return;
    }

    const html = routes
      .map(function (r) {
        const isSelected = r.route === state.selectedRoute;
        const dupClass = r.duplicateCount > 0 ? 'sp-stat-alert-red' : '';
        const stormClass = r.stormCount > 0 ? 'sp-stat-alert-red' : '';
        const healthHint =
          r.duplicateCount === 0 && r.stormCount === 0
            ? '<span class="sp-stat-clean">健康</span>'
            : '';

        return (
          '<li><button type="button" class="sp-route-item ' +
          (isSelected ? 'is-selected' : '') +
          '" data-action="select-route" data-route="' +
          escapeHtml(r.route) +
          '">' +
          '<div class="sp-route-top">' +
          '<span class="sp-route-path">' +
          escapeHtml(r.route) +
          '</span>' +
          '<span class="sp-route-time">' +
          formatTimeClock(r.lastVisitedAt) +
          '</span>' +
          '</div>' +
          '<div class="sp-route-stats">' +
          '<span>总接口 <strong>' +
          r.totalRequests +
          '</strong></span>' +
          '<span class="' +
          dupClass +
          '">重复告警 <strong>' +
          r.duplicateCount +
          '</strong></span>' +
          '<span class="' +
          stormClass +
          '">N+1 风暴 <strong>' +
          r.stormCount +
          '</strong></span>' +
          healthHint +
          '</div>' +
          '</button></li>'
        );
      })
      .join('');

    els.routeList.innerHTML = html;
  }

  function getActiveRouteObject() {
    const routes = (state.report && state.report.routes) || [];
    for (let i = 0; i < routes.length; i++) {
      if (routes[i].route === state.selectedRoute) {
        return routes[i];
      }
    }
    return null;
  }

  function renderSelectedRouteDetails() {
    const routeObj = getActiveRouteObject();
    if (!routeObj) {
      els.routeDetailSection.classList.add('sp-hidden');
      return;
    }

    els.routeDetailSection.classList.remove('sp-hidden');
    els.detailRouteTitle.textContent = routeObj.route;

    els.tabCountAnomalies.textContent = String(routeObj.anomalies.length);
    els.tabCountPatterns.textContent = String(routeObj.patterns.length);
    els.tabCountStream.textContent = String(routeObj.stream.length);

    const tabs = [els.tabAnomalies, els.tabPatterns, els.tabStream];
    tabs.forEach(function (tabBtn) {
      const isMatch = tabBtn.getAttribute('data-tab') === state.activeDetailTab;
      tabBtn.classList.toggle('is-active', isMatch);
      tabBtn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });

    if (state.activeDetailTab === 'anomalies') {
      renderAnomaliesList(routeObj);
    } else if (state.activeDetailTab === 'patterns') {
      renderPatternsList(routeObj);
    } else {
      renderStreamList(routeObj);
    }
  }

  function renderAnomaliesList(routeObj) {
    if (routeObj.anomalies.length === 0) {
      els.detailTabContent.innerHTML =
        '<div class="sp-empty">' +
        '<p class="sp-empty-title">当前路由未检出接口异常</p>' +
        '<p>共采集 ' +
        routeObj.totalRequests +
        ' 条请求，未触发重复调用或 N+1 详情并发风暴阈值。</p>' +
        '</div>';
      return;
    }

    els.detailTabContent.innerHTML = routeObj.anomalies
      .map(function (item) {
        const isExpanded = state.expandedIds.has(item.id);
        const cardSeverityClass = item.severity === 'critical' ? 'is-critical' : 'is-warning';

        const badgesHtml = (item.badges || [])
          .map(function (b) {
            const cls =
              b.tone === 'critical'
                ? 'sp-tag-critical'
                : b.tone === 'polling'
                ? 'sp-tag-polling'
                : 'sp-tag-warning';
            return '<span class="sp-tag ' + cls + '">' + escapeHtml(b.label) + '</span>';
          })
          .join('');

        const samplesHtml = (item.samples || [])
          .map(function (s, idx) {
            const timingLabel =
              typeof s.deltaMs === 'number'
                ? '+' + s.deltaMs + 'ms'
                : '调用 ' + (s.callCount || 1) + ' 次';
            const statusCls = s.status >= 200 && s.status < 400 ? 'sp-status-ok' : 'sp-status-err';
            return (
              '<div class="sp-sample-item">' +
              '<div class="sp-sample-meta">' +
              '<span>样本 #' +
              (idx + 1) +
              ' · ' +
              escapeHtml(timingLabel) +
              '</span>' +
              '<span class="' +
              statusCls +
              '">HTTP ' +
              escapeHtml(s.status || 'ERR') +
              ' · ' +
              escapeHtml(s.duration) +
              'ms</span>' +
              '</div>' +
              '<div class="sp-sample-url">' +
              escapeHtml(s.method) +
              ' ' +
              escapeHtml(s.pathWithQuery) +
              '</div>' +
              (s.bodySummary
                ? '<div class="sp-sample-body">Body: ' + escapeHtml(s.bodySummary) + '</div>'
                : '') +
              '</div>'
            );
          })
          .join('');

        const stacksHtml =
          item.stacks && item.stacks.length > 0
            ? item.stacks
                .map(function (st) {
                  return '<pre class="sp-stack-box">' + escapeHtml(st.join('\n')) + '</pre>';
                })
                .join('')
            : '<div class="sp-stack-box">未捕获到业务调用栈帧</div>';

        return (
          '<article class="sp-card ' +
          cardSeverityClass +
          '">' +
          '<div class="sp-card-head">' +
          '<div class="sp-tags-row">' +
          badgesHtml +
          '</div>' +
          '<button type="button" class="sp-btn sp-btn-ai" data-action="copy-anomaly-ai" data-anomaly-id="' +
          escapeHtml(item.id) +
          '">复制给 AI</button>' +
          '</div>' +
          '<code class="sp-pattern-code">' +
          escapeHtml(item.pattern) +
          '</code>' +
          (item.kind === 'DUPLICATE' && item.displayTarget !== item.pattern
            ? '<div class="sp-card-desc">命中指纹：<code>' +
              escapeHtml(item.displayTarget) +
              '</code></div>'
            : '') +
          '<p class="sp-card-desc">' +
          escapeHtml(item.title) +
          ' — ' +
          escapeHtml(item.description) +
          '</p>' +
          '<div class="sp-metrics-row">' +
          '<span>总次数 <strong>' +
          item.totalCalls +
          '</strong></span>' +
          '<span>不同入参 <strong>' +
          item.uniqueFingerprints +
          '</strong></span>' +
          '<span>均耗时 <strong>' +
          item.avgDurationMs +
          'ms</strong></span>' +
          '<button type="button" class="sp-expand-btn" data-action="toggle-expand" data-target-id="' +
          escapeHtml(item.id) +
          '" aria-expanded="' +
          (isExpanded ? 'true' : 'false') +
          '">' +
          (isExpanded ? '收起详情' : '入参样本与调用栈') +
          '</button>' +
          '</div>' +
          (isExpanded
            ? '<div class="sp-drawer">' +
              '<div><div class="sp-sub-label">入参样本 (' +
              item.samples.length +
              ')</div><div class="sp-sample-list">' +
              samplesHtml +
              '</div></div>' +
              '<div><div class="sp-sub-label">前端业务调用栈</div>' +
              stacksHtml +
              '</div>' +
              '</div>'
            : '') +
          '</article>'
        );
      })
      .join('');
  }

  function renderPatternsList(routeObj) {
    if (routeObj.patterns.length === 0) {
      els.detailTabContent.innerHTML = '<div class="sp-empty">当前路由暂无接口模板数据</div>';
      return;
    }

    els.detailTabContent.innerHTML = routeObj.patterns
      .map(function (p) {
        const expandKey = 'pat::' + routeObj.route + '::' + p.pattern;
        const isExpanded = state.expandedIds.has(expandKey);
        const tags = [];
        if (p.hasStorm) {
          tags.push('<span class="sp-tag sp-tag-critical">N+1 风暴</span>');
        }
        if (p.duplicateCount > 0) {
          tags.push('<span class="sp-tag sp-tag-warning">重复指纹 ×' + p.duplicateCount + '</span>');
        }

        const samplesHtml = (p.samples || [])
          .map(function (s) {
            return (
              '<div class="sp-sample-item">' +
              '<div class="sp-sample-meta"><span>调用 ' +
              s.callCount +
              ' 次</span><span>HTTP ' +
              escapeHtml(s.status) +
              ' · ' +
              escapeHtml(s.duration) +
              'ms</span></div>' +
              '<div class="sp-sample-url">' +
              escapeHtml(s.method) +
              ' ' +
              escapeHtml(s.pathWithQuery) +
              '</div>' +
              (s.bodySummary
                ? '<div class="sp-sample-body">Body: ' + escapeHtml(s.bodySummary) + '</div>'
                : '') +
              '</div>'
            );
          })
          .join('');

        return (
          '<article class="sp-card">' +
          (tags.length > 0 ? '<div class="sp-tags-row">' + tags.join('') + '</div>' : '') +
          '<code class="sp-pattern-code">' +
          escapeHtml(p.pattern) +
          '</code>' +
          '<div class="sp-metrics-row">' +
          '<span>总调用 <strong>' +
          p.totalCalls +
          '</strong></span>' +
          '<span>不同入参 <strong>' +
          p.uniqueFingerprints +
          '</strong></span>' +
          '<span>均耗时 <strong>' +
          p.avgDurationMs +
          'ms</strong></span>' +
          (p.errorCount > 0
            ? '<span class="sp-status-err">异常响应 <strong>' + p.errorCount + '</strong></span>'
            : '') +
          '<button type="button" class="sp-expand-btn" data-action="toggle-expand" data-target-id="' +
          escapeHtml(expandKey) +
          '">' +
          (isExpanded ? '收起样本' : '查看样本') +
          '</button>' +
          '</div>' +
          (isExpanded
            ? '<div class="sp-drawer"><div class="sp-sample-list">' + samplesHtml + '</div></div>'
            : '') +
          '</article>'
        );
      })
      .join('');
  }

  function renderStreamList(routeObj) {
    if (routeObj.stream.length === 0) {
      els.detailTabContent.innerHTML = '<div class="sp-empty">当前路由暂无请求流水</div>';
      return;
    }

    els.detailTabContent.innerHTML = routeObj.stream
      .map(function (req) {
        const expandKey = 'req::' + req.id;
        const isExpanded = state.expandedIds.has(expandKey);
        const statusCls = req.status >= 200 && req.status < 400 ? 'sp-status-ok' : 'sp-status-err';
        const methodCls = 'sp-method-' + escapeHtml(req.method);

        return (
          '<article class="sp-card">' +
          '<div class="sp-sample-meta">' +
          '<span>' +
          formatTimeClock(req.timestamp) +
          ' · ' +
          escapeHtml(String(req.transport || 'fetch').toUpperCase()) +
          '</span>' +
          '<span class="' +
          statusCls +
          '">HTTP ' +
          escapeHtml(req.status || 'ERR') +
          ' · ' +
          escapeHtml(req.duration) +
          'ms</span>' +
          '</div>' +
          '<div class="sp-pattern-code">' +
          '<span class="sp-method ' +
          methodCls +
          '">' +
          escapeHtml(req.method) +
          '</span>' +
          escapeHtml(req.pathWithQuery) +
          '</div>' +
          '<div class="sp-metrics-row">' +
          '<span>模板: <code>' +
          escapeHtml(req.pattern) +
          '</code></span>' +
          '<button type="button" class="sp-expand-btn" data-action="toggle-expand" data-target-id="' +
          escapeHtml(expandKey) +
          '">' +
          (isExpanded ? '收起' : 'Body 与调用栈') +
          '</button>' +
          '</div>' +
          (isExpanded
            ? '<div class="sp-drawer">' +
              (req.bodySummary
                ? '<div><div class="sp-sub-label">请求体摘要</div><pre class="sp-stack-box">' +
                  escapeHtml(req.bodySummary) +
                  '</pre></div>'
                : '') +
              '<div><div class="sp-sub-label">前端调用栈</div><pre class="sp-stack-box">' +
              escapeHtml(
                req.stack && req.stack.length > 0 ? req.stack.join('\n') : '未捕获到业务调用栈帧'
              ) +
              '</pre></div>' +
              '</div>'
            : '') +
          '</article>'
        );
      })
      .join('');
  }

  // ==================== AI 修复诊断单 Markdown 生成器 ====================
  function buildOptimizationAdvice(anomaly) {
    if (anomaly.kind === 'DETAIL_STORM') {
      return [
        '1. **合并批量详情查询（消除 N+1）**：避免在列表渲染（如 `.map()` 循环或列表子组件 `useEffect` / `onMounted`）中逐条根据 ID 请求详情接口；建议推动后端提供批量接口（如 `?ids=1,2,3` 或 `POST /batch`）一次拉取。',
        '2. **列表主接口字段下沉**：核查详情接口返回的字段是否可直接由上游列表接口聚合返回，减少前端二次瀑布流请求。',
        '3. **DataLoader 微批合并兜底**：若短期无法改动后端接口，可在前端请求层引入 16ms~50ms 时间窗队列合并或并发限流缓存，避免同一路由瞬间打满浏览器并发连接池。'
      ].join('\n');
    }

    const tips = [];
    if (anomaly.isBurst) {
      tips.push(
        '1. **请求单飞去重（In-flight Deduplication）**：同一时间窗口内多个组件同时挂载并请求相同精确指纹接口，建议在基础请求封装层按 `fingerprint` 复用未决 Promise，或使用 TanStack Query / SWR 共享状态。',
        '2. **排查副作用重复触发**：检查 `useEffect` / `watch` 依赖数组引用是否不稳定（如每次渲染新建对象/函数），以及父子组件是否重复拉取同一全局用户信息或配置接口。'
      );
    }
    if (anomaly.isPolling) {
      tips.push(
        '3. **轮询策略审视（已识别疑似固定间隔轮询）**：请确认该定时请求是否为预期业务轮询；若是，请确保在组件卸载时清理定时器，并在 `document.hidden === true`（标签页切入后台）时暂停轮询或改用 SSE / WebSocket。'
      );
    } else if (anomaly.isCumulative) {
      tips.push(
        '3. **引入短周期数据缓存（Stale-While-Revalidate）**：针对同一路由内反复触发的只读查询接口，建议配置内存缓存与失效时间，避免 Tab 切换或弹窗开关反复重拉相同入参数据。'
      );
    }
    return tips.join('\n');
  }

  function formatAnomalyMarkdownBlock(anomaly, indexPrefix) {
    const headingPrefix = indexPrefix ? '### ' + indexPrefix + '. ' : '### ';
    const tagNames = (anomaly.badges || [])
      .map(function (b) {
        return '`' + b.label + '`';
      })
      .join(' ');

    const sampleLines = (anomaly.samples || []).slice(0, 5).map(function (s, idx) {
      const bodySuffix = s.bodySummary ? ' | Body: `' + s.bodySummary.replace(/`/g, "'") + '`' : '';
      const delta = typeof s.deltaMs === 'number' ? ' (+' + s.deltaMs + 'ms)' : '';
      return (
        '  ' +
        (idx + 1) +
        '. `' +
        s.method +
        ' ' +
        s.pathWithQuery +
        '`' +
        bodySuffix +
        ' — HTTP ' +
        s.status +
        ', ' +
        s.duration +
        'ms' +
        delta
      );
    });

    const stackText =
      anomaly.stacks && anomaly.stacks.length > 0
        ? anomaly.stacks[0].join('\n')
        : '（未捕获到具体业务栈帧，请按接口路径全局搜索调用点）';

    return [
      headingPrefix + tagNames + ' ' + anomaly.title,
      '- **接口归一化模板 (Pattern)**：`' + anomaly.pattern + '`',
      '- **问题描述**：' +
        anomaly.description +
        '（共调用 **' +
        anomaly.totalCalls +
        '** 次，涉及 **' +
        anomaly.uniqueFingerprints +
        '** 个不同入参，平均耗时 **' +
        anomaly.avgDurationMs +
        'ms**）。',
      '- **入参样本**：',
      sampleLines.join('\n') || '  - 无样本记录',
      '- **前端触发调用栈**：',
      '```text',
      stackText,
      '```',
      '- **优化建议方向**：',
      buildOptimizationAdvice(anomaly)
    ].join('\n');
  }

  function generateSingleAnomalyMarkdown(routeObj, anomaly) {
    return [
      '## 前端接口调用健康度 AI 修复诊断单',
      '',
      '- **站点域名**：`' + (state.activeOrigin || state.activeHostname || '当前站点') + '`',
      '- **页面路由 (Route)**：`' + routeObj.route + '`',
      '- **请帮我定位并修复以下前端接口调用健康度问题**：',
      '',
      formatAnomalyMarkdownBlock(anomaly, null)
    ].join('\n');
  }

  function generateRouteMarkdown(routeObj) {
    const header = [
      '## 前端页面接口调用健康度 AI 修复诊断单（整页汇总）',
      '',
      '- **站点域名**：`' + (state.activeOrigin || state.activeHostname || '当前站点') + '`',
      '- **页面路由 (Route)**：`' + routeObj.route + '`',
      '- **页面统计概览**：总接口请求 **' +
        routeObj.totalRequests +
        '** 次 · 重复调用告警 **' +
        routeObj.duplicateCount +
        '** 项 · N+1 详情风暴 **' +
        routeObj.stormCount +
        '** 项',
      ''
    ];

    if (routeObj.anomalies.length === 0) {
      header.push(
        '> 当前页面暂未触发异常告警。以下为调用频次最高的接口模板汇总：',
        ''
      );
      routeObj.patterns.slice(0, 5).forEach(function (p, i) {
        header.push(
          i +
            1 +
            '. `' +
            p.pattern +
            '` — 调用 ' +
            p.totalCalls +
            ' 次，不同入参 ' +
            p.uniqueFingerprints +
            ' 个，平均耗时 ' +
            p.avgDurationMs +
            'ms'
        );
      });
      return header.join('\n');
    }

    header.push('请结合以下采集到的接口模板、入参样本与前端调用栈，帮我重构优化对应组件的数据请求逻辑：', '');
    routeObj.anomalies.forEach(function (anomaly, idx) {
      header.push(formatAnomalyMarkdownBlock(anomaly, idx + 1), '');
    });

    return header.join('\n').trim();
  }

  async function copyMarkdownToClipboard(markdownText, labelText) {
    state.lastCopiedMarkdown = markdownText;
    let copied = false;

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(markdownText);
        copied = true;
      }
    } catch (_err) {
      copied = false;
    }

    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = markdownText;
        ta.setAttribute('readonly', 'readonly');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (_e) {
        copied = false;
      }
    }

    els.toastMessage.textContent = copied
      ? '已复制「' + labelText + '」到剪贴板'
      : '已生成「' + labelText + '」（点击右侧预览手动复制）';
    els.toastMdPreview.textContent = markdownText;
    els.toastBar.classList.remove('sp-hidden');
  }

  // ==================== 事件绑定 ====================
  async function setCurrentDomainMonitor(enabled) {
    if (!state.activeHostname || state.activeTabId === null) return;
    const res = await sendBgMessage({
      type: 'SET_DOMAIN_MONITOR',
      tabId: state.activeTabId,
      hostname: state.activeHostname,
      enabled: Boolean(enabled)
    });
    if (res && res.ok) {
      state.isMonitored = Boolean(res.domainStatus && res.domainStatus.isMonitored);
      state.report = res.report;
      renderAll();
    }
  }

  els.toggleMonitor.addEventListener('change', function () {
    setCurrentDomainMonitor(els.toggleMonitor.checked);
  });

  els.btnWhitelist.addEventListener('click', function () {
    setCurrentDomainMonitor(true);
  });

  els.btnBannerEnable.addEventListener('click', function () {
    setCurrentDomainMonitor(true);
  });

  els.btnToggleConfig.addEventListener('click', function () {
    const isHidden = els.configPanel.classList.toggle('sp-hidden');
    els.btnToggleConfig.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
  });

  els.btnResetConfig.addEventListener('click', async function () {
    const defaultCfg = {
      burstWindowMs: 2000,
      burstThreshold: 2,
      duplicateThreshold: 3,
      stormThreshold: 5
    };
    const res = await sendBgMessage({
      type: 'UPDATE_CONFIG',
      tabId: state.activeTabId,
      config: defaultCfg
    });
    if (res && res.ok) {
      state.config = res.config;
      state.report = res.report;
      syncConfigInputs();
      renderAll();
    }
  });

  els.btnSaveConfig.addEventListener('click', async function () {
    const nextCfg = {
      burstWindowMs: Number(els.cfgBurstWindow.value) || 2000,
      burstThreshold: Number(els.cfgBurstThreshold.value) || 2,
      duplicateThreshold: Number(els.cfgDupThreshold.value) || 3,
      stormThreshold: Number(els.cfgStormThreshold.value) || 5
    };
    const res = await sendBgMessage({
      type: 'UPDATE_CONFIG',
      tabId: state.activeTabId,
      config: nextCfg
    });
    if (res && res.ok) {
      state.config = res.config;
      state.report = res.report;
      syncConfigInputs();
      renderAll();
    }
  });

  els.btnClearData.addEventListener('click', async function () {
    if (state.activeTabId === null) return;
    const res = await sendBgMessage({
      type: 'CLEAR_TAB_DATA',
      tabId: state.activeTabId,
      hostname: state.activeHostname
    });
    if (res && res.ok) {
      state.report = res.report;
      state.selectedRoute = null;
      state.expandedIds.clear();
      renderAll();
    }
  });

  els.routeList.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-action="select-route"]');
    if (!btn) return;
    const route = btn.getAttribute('data-route');
    if (route) {
      state.selectedRoute = route;
      renderRouteList();
      renderSelectedRouteDetails();
    }
  });

  [els.tabAnomalies, els.tabPatterns, els.tabStream].forEach(function (tabBtn) {
    tabBtn.addEventListener('click', function () {
      const targetTab = tabBtn.getAttribute('data-tab');
      if (targetTab && targetTab !== state.activeDetailTab) {
        state.activeDetailTab = targetTab;
        renderSelectedRouteDetails();
      }
    });
  });

  els.btnCopyRouteAi.addEventListener('click', function () {
    const routeObj = getActiveRouteObject();
    if (!routeObj) return;
    const md = generateRouteMarkdown(routeObj);
    copyMarkdownToClipboard(md, routeObj.route + ' 页面诊断单');
  });

  els.detailTabContent.addEventListener('click', function (e) {
    const expandBtn = e.target.closest('[data-action="toggle-expand"]');
    if (expandBtn) {
      const targetId = expandBtn.getAttribute('data-target-id');
      if (targetId) {
        if (state.expandedIds.has(targetId)) {
          state.expandedIds.delete(targetId);
        } else {
          state.expandedIds.add(targetId);
        }
        renderSelectedRouteDetails();
      }
      return;
    }

    const copyBtn = e.target.closest('[data-action="copy-anomaly-ai"]');
    if (copyBtn) {
      const anomalyId = copyBtn.getAttribute('data-anomaly-id');
      const routeObj = getActiveRouteObject();
      if (!routeObj || !anomalyId) return;
      const anomaly = routeObj.anomalies.find(function (a) {
        return a.id === anomalyId;
      });
      if (anomaly) {
        const md = generateSingleAnomalyMarkdown(routeObj, anomaly);
        copyMarkdownToClipboard(md, anomaly.pattern + ' 异常诊断单');
      }
    }
  });

  els.btnToggleMdPreview.addEventListener('click', function () {
    const hidden = els.toastMdPreview.classList.toggle('sp-hidden');
    els.btnToggleMdPreview.textContent = hidden ? '预览 Markdown' : '收起预览';
  });

  els.btnCloseToast.addEventListener('click', function () {
    els.toastBar.classList.add('sp-hidden');
    els.toastMdPreview.classList.add('sp-hidden');
    els.btnToggleMdPreview.textContent = '预览 Markdown';
  });

  // 监听 Service Worker 数据更新推送以及浏览器活动 Tab 切换
  try {
    if (chrome && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener(function (msg) {
        if (msg && msg.type === 'AUDIT_TAB_UPDATED') {
          if (msg.tabId === state.activeTabId) {
            refreshPanelData();
          }
        }
      });
    }

    if (chrome && chrome.tabs) {
      if (chrome.tabs.onActivated) {
        chrome.tabs.onActivated.addListener(function () {
          refreshPanelData();
        });
      }
      if (chrome.tabs.onUpdated) {
        chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
          if (tabId === state.activeTabId && (changeInfo.url || changeInfo.status === 'complete')) {
            refreshPanelData();
          }
        });
      }
    }
  } catch (_err) {}

  refreshPanelData();
})();
