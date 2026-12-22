/**
 * sidepanel.js — Chrome Side Panel 交互控制器
 * 核心升级：
 * 1. 支持「全部页面汇总」与「按单个页面（页面标题 Title + 路由 Route）」无缝筛选，告别上下割裂操作
 * 2. 每条异常卡片直出业务页面 Title 与 Route，一眼定位故障页面
 * 3. 支持按条【忽略】异常（忽略后立即停止报警、消除红点角标、移入「已忽略」页签），并支持随时【取消忽略】
 * 4. 顶部联动插件激活态/未激活态图标，支持一键复制全站未忽略异常 AI 修复诊断单
 */
(function () {
  'use strict';

  const ALL_PAGES_KEY = '__ALL_PAGES__';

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
    selectedRoute: ALL_PAGES_KEY, // '__ALL_PAGES__' 或具体 route
    pagesCollapsed: false,
    activeDetailTab: 'anomalies', // 'anomalies' | 'ignored' | 'patterns' | 'stream'
    expandedIds: new Set(),
    lastCopiedMarkdown: ''
  };

  const els = {
    brandStatusIcon: document.getElementById('brand-status-icon'),
    hostname: document.getElementById('current-hostname'),
    modeText: document.getElementById('monitor-mode-text'),
    btnWhitelist: document.getElementById('btn-whitelist-domain'),
    toggleMonitor: document.getElementById('toggle-domain-monitor'),
    btnToggleConfig: document.getElementById('btn-toggle-config'),
    btnClearData: document.getElementById('btn-clear-data'),
    healthBanner: document.getElementById('health-banner'),
    healthBadgePill: document.getElementById('health-badge-pill'),
    healthHeadline: document.getElementById('health-headline'),
    healthSubline: document.getElementById('health-subline'),
    btnCopyAllAnomalies: document.getElementById('btn-copy-all-anomalies'),
    copyAllBtnText: document.getElementById('copy-all-btn-text'),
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
    btnCopyRouteAi: document.getElementById('btn-copy-route-ai'),
    btnTogglePagesCollapse: document.getElementById('btn-toggle-pages-collapse'),
    routeList: document.getElementById('route-list'),
    routeDetailSection: document.getElementById('route-detail-section'),
    tabAnomalies: document.getElementById('tab-anomalies'),
    tabIgnored: document.getElementById('tab-ignored'),
    tabPatterns: document.getElementById('tab-patterns'),
    tabStream: document.getElementById('tab-stream'),
    tabCountAnomalies: document.getElementById('tab-count-anomalies'),
    tabCountIgnored: document.getElementById('tab-count-ignored'),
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

  function formatPageTitle(pageTitle, route) {
    const clean = pageTitle ? String(pageTitle).trim() : '';
    if (clean) return clean;
    if (!route || route === '/') return '首页 (/)';
    return route;
  }

  function resolveIconUrl(filename) {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
        return chrome.runtime.getURL(filename);
      }
    } catch (_e) {}
    return filename;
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
      els.hostname.textContent = '未检测到网页标签';
      els.modeText.textContent = '不可用';
      return;
    }

    const parsed = parseHostFromUrl(tab.url || '');
    const tabChanged = state.activeTabId !== tab.id;
    state.activeTabId = tab.id;
    state.activeHostname = parsed.hostname;
    state.activeOrigin = parsed.origin;

    if (tabChanged) {
      state.selectedRoute = ALL_PAGES_KEY;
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
    ensureSelectedRouteValid();
    renderAll();
  }

  function syncConfigInputs() {
    els.cfgBurstWindow.value = state.config.burstWindowMs;
    els.cfgBurstThreshold.value = state.config.burstThreshold;
    els.cfgDupThreshold.value = state.config.duplicateThreshold;
    els.cfgStormThreshold.value = state.config.stormThreshold;
  }

  function ensureSelectedRouteValid() {
    if (state.selectedRoute === ALL_PAGES_KEY) return;
    const routes = (state.report && state.report.routes) || [];
    const exists = routes.some(function (r) {
      return r.route === state.selectedRoute;
    });
    if (!exists) {
      state.selectedRoute = ALL_PAGES_KEY;
    }
  }

  function getFilteredData() {
    const routes = (state.report && state.report.routes) || [];
    const savedIgnoredRules = (state.report && state.report.savedIgnoredRules) || [];

    if (state.selectedRoute !== ALL_PAGES_KEY) {
      const target = routes.find(function (r) {
        return r.route === state.selectedRoute;
      });
      if (!target) {
        return {
          isAllPages: false,
          routeObj: null,
          anomalies: [],
          ignoredAnomalies: [],
          patterns: [],
          stream: []
        };
      }
      // 合并当前路由实时命中的已忽略异常 + 已持久化但本次尚未重复触发的同路由忽略规则
      const liveIgnored = (target.ignoredAnomalies || []).slice();
      const liveKeys = new Set(
        liveIgnored.map(function (x) {
          return x.ignoreKey;
        })
      );
      savedIgnoredRules.forEach(function (rule) {
        if (rule && rule.route === target.route && !liveKeys.has(rule.ignoreKey)) {
          liveIgnored.push(rule);
        }
      });

      return {
        isAllPages: false,
        routeObj: target,
        anomalies: target.anomalies || [],
        ignoredAnomalies: liveIgnored,
        patterns: target.patterns || [],
        stream: target.stream || []
      };
    }

    // 全部页面聚合视图
    const allAnomalies = [];
    const allIgnored = [];
    const seenIgnoreKeys = new Set();
    const allPatterns = [];
    const allStream = [];

    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      (r.anomalies || []).forEach(function (a) {
        allAnomalies.push(a);
      });
      (r.ignoredAnomalies || []).forEach(function (ig) {
        seenIgnoreKeys.add(ig.ignoreKey);
        allIgnored.push(ig);
      });
      (r.patterns || []).forEach(function (p) {
        allPatterns.push(p);
      });
      (r.stream || []).forEach(function (s) {
        allStream.push(s);
      });
    }

    savedIgnoredRules.forEach(function (rule) {
      if (rule && rule.ignoreKey && !seenIgnoreKeys.has(rule.ignoreKey)) {
        allIgnored.push(rule);
      }
    });

    allPatterns.sort(function (a, b) {
      return b.totalCalls - a.totalCalls;
    });
    allStream.sort(function (a, b) {
      return b.timestamp - a.timestamp;
    });

    return {
      isAllPages: true,
      routeObj: null,
      anomalies: allAnomalies,
      ignoredAnomalies: allIgnored,
      patterns: allPatterns,
      stream: allStream
    };
  }

  function findAnomalyById(anomalyId) {
    const routes = (state.report && state.report.routes) || [];
    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      const list = r.anomalies || [];
      for (let j = 0; j < list.length; j++) {
        if (list[j].id === anomalyId) {
          return { routeObj: r, anomaly: list[j] };
        }
      }
    }
    return null;
  }

  // ==================== 渲染逻辑 ====================
  function renderAll() {
    renderHeaderAndHealthBanner();
    renderPageFilterList();
    renderWorkspaceTabsAndContent();
  }

  function renderHeaderAndHealthBanner() {
    const host = state.activeHostname;
    const isActiveVisual = Boolean(host && state.isMonitored);

    if (els.brandStatusIcon) {
      els.brandStatusIcon.src = resolveIconUrl(
        isActiveVisual ? 'icon-32.png' : 'icon-inactive-32.png'
      );
    }

    if (!host) {
      els.hostname.textContent = '系统页面 (不注入)';
      els.modeText.textContent = '未激活';
      els.modeText.classList.remove('is-active');
      els.toggleMonitor.checked = false;
      els.toggleMonitor.disabled = true;
      els.btnWhitelist.classList.add('sp-hidden');
      els.unmonitoredBanner.classList.add('sp-hidden');
      els.mainWorkspace.classList.remove('sp-hidden');
    } else {
      els.hostname.textContent = host;
      els.toggleMonitor.disabled = false;
      els.toggleMonitor.checked = state.isMonitored;

      if (state.isMonitored) {
        els.modeText.textContent = state.isDefaultLocal ? '本地自动监听' : '白名单监听中';
        els.modeText.classList.add('is-active');
        els.btnWhitelist.classList.add('sp-hidden');
        els.unmonitoredBanner.classList.add('sp-hidden');
        els.mainWorkspace.classList.remove('sp-hidden');
      } else {
        els.modeText.textContent = '未监听';
        els.modeText.classList.remove('is-active');
        els.btnWhitelist.classList.remove('sp-hidden');
        els.unmonitoredBanner.classList.remove('sp-hidden');
        els.mainWorkspace.classList.add('sp-hidden');
      }
    }

    const summary = (state.report && state.report.summary) || {
      totalRoutes: 0,
      totalRequests: 0,
      totalDuplicates: 0,
      totalStorms: 0,
      totalActiveAnomalies: 0,
      totalIgnoredAnomalies: 0
    };

    const activeCount = summary.totalActiveAnomalies || 0;
    const ignoredCount = summary.totalIgnoredAnomalies || 0;

    els.healthBadgePill.textContent = String(activeCount);
    if (activeCount > 0) {
      els.healthBanner.classList.add('has-alerts');
      els.healthBanner.classList.remove('is-healthy');
      els.healthHeadline.textContent = '检出 ' + activeCount + ' 项待处理接口异常';
      els.healthSubline.textContent =
        '重复调用 ' +
        summary.totalDuplicates +
        ' · N+1 风暴 ' +
        summary.totalStorms +
        (ignoredCount > 0 ? ' · 已忽略 ' + ignoredCount : '');
      els.btnCopyAllAnomalies.disabled = false;
      els.copyAllBtnText.textContent = '一键复制全部 (' + activeCount + ')';
    } else {
      els.healthBanner.classList.remove('has-alerts');
      els.healthBanner.classList.add('is-healthy');
      els.healthHeadline.textContent = state.isMonitored ? '当前接口调用健康' : '当前站点暂停监听';
      els.healthSubline.textContent =
        '累计 ' +
        summary.totalRequests +
        ' 次请求' +
        (ignoredCount > 0 ? ' · 已忽略 ' + ignoredCount + ' 项异常' : '');
      els.btnCopyAllAnomalies.disabled = true;
      els.copyAllBtnText.textContent = '暂无待处理异常';
    }
  }

  function renderPageFilterList() {
    const routes = (state.report && state.report.routes) || [];
    const summary = (state.report && state.report.summary) || {
      totalRequests: 0,
      totalActiveAnomalies: 0,
      totalIgnoredAnomalies: 0
    };

    els.routesCountLabel.textContent = routes.length + ' 个页面';

    if (state.selectedRoute !== ALL_PAGES_KEY && routes.length > 0) {
      els.btnCopyRouteAi.classList.remove('sp-hidden');
    } else {
      els.btnCopyRouteAi.classList.add('sp-hidden');
    }

    if (routes.length > 2) {
      els.btnTogglePagesCollapse.classList.remove('sp-hidden');
      els.btnTogglePagesCollapse.textContent = state.pagesCollapsed
        ? '展开页面 (' + routes.length + ')'
        : '收起页面列表';
      els.btnTogglePagesCollapse.setAttribute(
        'aria-expanded',
        state.pagesCollapsed ? 'false' : 'true'
      );
    } else {
      els.btnTogglePagesCollapse.classList.add('sp-hidden');
      state.pagesCollapsed = false;
    }

    if (routes.length === 0) {
      els.routeList.innerHTML =
        '<li class="sp-empty">' +
        '<p class="sp-empty-title">等待捕获页面请求</p>' +
        '<p>在网页中执行点击或切换菜单后，这里将按「页面标题 + 路由」实时归类接口健康度。</p>' +
        '</li>';
      return;
    }

    const itemsHtml = [];

    // 第一项：「全部页面汇总」（默认选中，直接看全站所有页面的错误）
    const isAllSelected = state.selectedRoute === ALL_PAGES_KEY;
    const allRightBadge =
      summary.totalActiveAnomalies > 0
        ? '<span class="sp-pill-alert">' + summary.totalActiveAnomalies + ' 异常</span>'
        : summary.totalIgnoredAnomalies > 0
          ? '<span class="sp-pill-muted">已忽略 ' + summary.totalIgnoredAnomalies + '</span>'
          : '<span class="sp-pill-ok">健康</span>';

    itemsHtml.push(
      '<li>' +
        '<button type="button" class="sp-page-item ' +
        (isAllSelected ? 'is-selected' : '') +
        '" data-route="' +
        ALL_PAGES_KEY +
        '">' +
        '<div class="sp-page-main">' +
        '<div class="sp-page-title-row">' +
        '<span class="sp-page-title">全部已访问页面汇总</span>' +
        '</div>' +
        '<div class="sp-page-route-sub">跨 ' +
        routes.length +
        ' 个页面 · 共 ' +
        summary.totalRequests +
        ' 次接口请求</div>' +
        '</div>' +
        '<div class="sp-page-right">' +
        allRightBadge +
        '</div>' +
        '</button>' +
        '</li>'
    );

    // 若用户手动收起页面列表，仅展示「全部页面」与当前选中的单页
    const visibleRoutes = state.pagesCollapsed
      ? routes.filter(function (r) {
          return r.route === state.selectedRoute;
        })
      : routes;

    visibleRoutes.forEach(function (r, idx) {
      const isSelected = r.route === state.selectedRoute;
      const isLatestPage = idx === 0 && !state.pagesCollapsed;
      const readableTitle = formatPageTitle(r.pageTitle, r.route);
      const activeErrs = r.activeAnomalyCount || 0;
      const ignoredErrs = r.ignoredCount || 0;

      let rightBadge = '<span class="sp-pill-ok">正常</span>';
      if (activeErrs > 0) {
        rightBadge = '<span class="sp-pill-alert">' + activeErrs + ' 异常</span>';
      } else if (ignoredErrs > 0) {
        rightBadge = '<span class="sp-pill-muted">已忽略 ' + ignoredErrs + '</span>';
      }

      itemsHtml.push(
        '<li>' +
          '<button type="button" class="sp-page-item ' +
          (isSelected ? 'is-selected' : '') +
          '" data-route="' +
          escapeHtml(r.route) +
          '">' +
          '<div class="sp-page-main">' +
          '<div class="sp-page-title-row">' +
          '<span class="sp-page-title" title="' +
          escapeHtml(readableTitle) +
          '">' +
          escapeHtml(readableTitle) +
          '</span>' +
          (isLatestPage ? '<span class="sp-page-current-flag">当前页</span>' : '') +
          '</div>' +
          '<div class="sp-page-route-sub">' +
          escapeHtml(r.route) +
          ' · ' +
          r.totalRequests +
          ' 请求 · ' +
          formatTimeClock(r.lastVisitedAt) +
          '</div>' +
          '</div>' +
          '<div class="sp-page-right">' +
          rightBadge +
          '</div>' +
          '</button>' +
          '</li>'
      );
    });

    els.routeList.innerHTML = itemsHtml.join('');
  }

  function renderWorkspaceTabsAndContent() {
    const data = getFilteredData();

    els.tabCountAnomalies.textContent = String(data.anomalies.length);
    if (data.anomalies.length > 0) {
      els.tabCountAnomalies.classList.add('has-red');
    } else {
      els.tabCountAnomalies.classList.remove('has-red');
    }
    els.tabCountIgnored.textContent = String(data.ignoredAnomalies.length);
    els.tabCountPatterns.textContent = String(data.patterns.length);
    els.tabCountStream.textContent = String(data.stream.length);

    const tabs = [
      { el: els.tabAnomalies, key: 'anomalies' },
      { el: els.tabIgnored, key: 'ignored' },
      { el: els.tabPatterns, key: 'patterns' },
      { el: els.tabStream, key: 'stream' }
    ];
    tabs.forEach(function (t) {
      const active = state.activeDetailTab === t.key;
      t.el.classList.toggle('is-active', active);
      t.el.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    if (state.activeDetailTab === 'anomalies') {
      renderActiveAnomaliesTab(data);
    } else if (state.activeDetailTab === 'ignored') {
      renderIgnoredAnomaliesTab(data);
    } else if (state.activeDetailTab === 'patterns') {
      renderPatternsTab(data);
    } else {
      renderStreamTab(data);
    }
  }

  function buildPageBreadcrumbHtml(pageTitle, route) {
    const displayTitle = formatPageTitle(pageTitle, route);
    const showSeparateRoute = displayTitle !== route;
    return (
      '<div class="sp-card-page-ctx">' +
      '<div class="sp-card-page-left">' +
      '<span class="sp-ctx-title" title="页面标题: ' +
      escapeHtml(displayTitle) +
      '">' +
      escapeHtml(displayTitle) +
      '</span>' +
      (showSeparateRoute
        ? '<span class="sp-ctx-route" title="页面路由: ' +
          escapeHtml(route) +
          '">' +
          escapeHtml(route) +
          '</span>'
        : '') +
      '</div>' +
      '</div>'
    );
  }

  function formatEndpointWithMethod(method, displayTarget) {
    const m = String(method || 'GET').toUpperCase();
    let rest = String(displayTarget || '');
    if (rest.toUpperCase().startsWith(m + ' ')) {
      rest = rest.slice(m.length + 1);
    }
    return (
      '<span class="sp-method sp-method-' +
      escapeHtml(m) +
      '">' +
      escapeHtml(m) +
      '</span>' +
      escapeHtml(rest)
    );
  }

  function renderActiveAnomaliesTab(data) {
    const list = data.anomalies;
    const ignoredCount = data.ignoredAnomalies.length;
    const htmlBlocks = [];

    if (list.length === 0) {
      htmlBlocks.push(
        '<div class="sp-empty">' +
          '<p class="sp-empty-title">当前范围内无待处理异常</p>' +
          '<p>未检出突发重复请求、累计重复请求或详情接口 N+1 并发风暴。</p>' +
          '</div>'
      );
    } else {
      list.forEach(function (item) {
        const isExpanded = state.expandedIds.has(item.id);
        const cardTone = item.severity === 'critical' ? 'is-critical' : 'is-warning';

        const badgesHtml = (item.badges || [])
          .map(function (b) {
            return '<span class="sp-tag sp-tag-' + escapeHtml(b.tone) + '">' + escapeHtml(b.label) + '</span>';
          })
          .join('');

        const samplesHtml = (item.samples || [])
          .map(function (s, idx) {
            const metaRight =
              item.kind === 'DETAIL_STORM'
                ? 'HTTP ' + escapeHtml(s.status) + ' · ' + escapeHtml(s.duration) + 'ms · ' + s.callCount + '次'
                : '+' + escapeHtml(s.deltaMs) + 'ms · HTTP ' + escapeHtml(s.status) + ' · ' + escapeHtml(s.duration) + 'ms';
            return (
              '<div class="sp-sample-item">' +
              '<div class="sp-sample-meta"><span>样本 #' +
              (idx + 1) +
              '</span><span>' +
              metaRight +
              '</span></div>' +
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

        htmlBlocks.push(
          '<article class="sp-card ' +
            cardTone +
            '">' +
            buildPageBreadcrumbHtml(item.pageTitle, item.route) +
            '<div class="sp-card-top">' +
            '<div class="sp-tags-row">' +
            badgesHtml +
            '<span class="sp-anomaly-title">' +
            escapeHtml(item.title) +
            '</span>' +
            '</div>' +
            '</div>' +
            '<div class="sp-endpoint-box">' +
            formatEndpointWithMethod(item.method, item.displayTarget) +
            '</div>' +
            '<p class="sp-desc">' +
            escapeHtml(item.description) +
            '</p>' +
            '<div class="sp-card-footer">' +
            '<div class="sp-metrics-inline">' +
            '<span>调用 <strong>' +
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
            (isExpanded ? '收起样本 ▴' : '样本与调用栈 (' + item.samples.length + ') ▾') +
            '</button>' +
            '</div>' +
            '<div class="sp-card-actions">' +
            '<button type="button" class="sp-action-chip" data-action="ignore-anomaly" data-anomaly-id="' +
            escapeHtml(item.id) +
            '" title="忽略该异常项，不再触发红点报警（可随时在已忽略页签恢复）">忽略</button>' +
            '<button type="button" class="sp-action-chip sp-action-chip-accent" data-action="copy-single-ai" data-anomaly-id="' +
            escapeHtml(item.id) +
            '">复制诊断</button>' +
            '</div>' +
            '</div>' +
            (isExpanded
              ? '<div class="sp-drawer">' +
                '<div><div class="sp-sub-label">触发入参样本 (' +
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
      });
    }

    if (ignoredCount > 0) {
      htmlBlocks.push(
        '<div class="sp-ignored-hint">' +
          '<span>已忽略 <strong>' +
          ignoredCount +
          '</strong> 项异常（不再报警与计入红点）</span>' +
          '<button type="button" class="sp-link-btn" data-action="switch-to-ignored">查看 / 取消忽略</button>' +
          '</div>'
      );
    }

    els.detailTabContent.innerHTML = htmlBlocks.join('');
  }

  function renderIgnoredAnomaliesTab(data) {
    const ignoredList = data.ignoredAnomalies;
    if (ignoredList.length === 0) {
      els.detailTabContent.innerHTML =
        '<div class="sp-empty">' +
        '<p class="sp-empty-title">暂无已忽略的异常项</p>' +
        '<p>在「异常告警」列表中对已知的合理轮询或白名单接口点击「忽略」后，将在此处集中管理并支持随时恢复。</p>' +
        '</div>';
      return;
    }

    const headerBar =
      '<div class="sp-ignored-toolbar">' +
      '<span>共已忽略 <strong>' +
      ignoredList.length +
      '</strong> 项异常，已停止红点提醒</span>' +
      '<button type="button" class="sp-link-btn" data-action="unignore-all">全部取消忽略</button>' +
      '</div>';

    const cardsHtml = ignoredList
      .map(function (item) {
        const kindLabel = item.kind === 'DETAIL_STORM' ? 'N+1 详情风暴' : '重复接口调用';
        return (
          '<article class="sp-card is-ignored">' +
          buildPageBreadcrumbHtml(item.pageTitle, item.route) +
          '<div class="sp-card-top">' +
          '<div class="sp-tags-row">' +
          '<span class="sp-tag sp-tag-ignored">已忽略 · ' +
          escapeHtml(kindLabel) +
          '</span>' +
          '<span class="sp-anomaly-title">' +
          escapeHtml(item.title || kindLabel) +
          '</span>' +
          '</div>' +
          '<button type="button" class="sp-action-chip sp-action-chip-accent" data-action="unignore-anomaly" data-ignore-key="' +
          escapeHtml(item.ignoreKey) +
          '">取消忽略</button>' +
          '</div>' +
          '<div class="sp-endpoint-box">' +
          formatEndpointWithMethod(item.method || 'GET', item.displayTarget || item.pattern || '') +
          '</div>' +
          (item.description
            ? '<p class="sp-desc">' + escapeHtml(item.description) + '</p>'
            : '') +
          '</article>'
        );
      })
      .join('');

    els.detailTabContent.innerHTML = headerBar + cardsHtml;
  }

  function renderPatternsTab(data) {
    const patterns = data.patterns;
    if (patterns.length === 0) {
      els.detailTabContent.innerHTML = '<div class="sp-empty">当前范围内暂无接口模板数据</div>';
      return;
    }

    els.detailTabContent.innerHTML = patterns
      .map(function (p) {
        const expandKey = 'pat::' + p.route + '::' + p.pattern;
        const isExpanded = state.expandedIds.has(expandKey);
        const tags = [];
        if (p.hasStorm) {
          tags.push('<span class="sp-tag sp-tag-critical">N+1 风暴</span>');
        } else if (p.hasIgnoredStorm) {
          tags.push('<span class="sp-tag sp-tag-ignored">风暴已忽略</span>');
        }
        if (p.duplicateCount > 0) {
          tags.push('<span class="sp-tag sp-tag-warning">重复 ×' + p.duplicateCount + '</span>');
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
          buildPageBreadcrumbHtml(p.pageTitle, p.route) +
          (tags.length > 0 ? '<div class="sp-tags-row">' + tags.join('') + '</div>' : '') +
          '<div class="sp-endpoint-box">' +
          formatEndpointWithMethod(p.method, p.pattern) +
          '</div>' +
          '<div class="sp-card-footer">' +
          '<div class="sp-metrics-inline">' +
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
            ? '<span class="sp-status-err">失败 <strong>' + p.errorCount + '</strong></span>'
            : '') +
          '</div>' +
          '<button type="button" class="sp-expand-btn" data-action="toggle-expand" data-target-id="' +
          escapeHtml(expandKey) +
          '">' +
          (isExpanded ? '收起样本 ▴' : '查看样本 ▾') +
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

  function renderStreamTab(data) {
    const stream = data.stream;
    if (stream.length === 0) {
      els.detailTabContent.innerHTML = '<div class="sp-empty">当前范围内暂无请求流水</div>';
      return;
    }

    els.detailTabContent.innerHTML = stream
      .map(function (req) {
        const expandKey = 'req::' + req.id;
        const isExpanded = state.expandedIds.has(expandKey);
        const statusCls = req.status >= 200 && req.status < 400 ? 'sp-status-ok' : 'sp-status-err';

        return (
          '<article class="sp-card">' +
          buildPageBreadcrumbHtml(req.pageTitle, req.route) +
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
          '<div class="sp-endpoint-box">' +
          formatEndpointWithMethod(req.method, req.method + ' ' + req.pathWithQuery) +
          '</div>' +
          '<div class="sp-card-footer">' +
          '<span class="sp-metrics-inline">模板: <code>' +
          escapeHtml(req.pattern) +
          '</code></span>' +
          '<button type="button" class="sp-expand-btn" data-action="toggle-expand" data-target-id="' +
          escapeHtml(expandKey) +
          '">' +
          (isExpanded ? '收起 ▴' : 'Body 与调用栈 ▾') +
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

  // ==================== AI 修复诊断单 Markdown 生成器（附带页面标题 Title + 路由 Route） ====================
  function buildOptimizationAdvice(anomaly) {
    if (anomaly.kind === 'DETAIL_STORM') {
      return [
        '1. **合并批量详情查询（消除 N+1）**：避免在列表渲染或子组件挂载生命周期中逐条按 ID 请求详情接口；建议改为批量查询接口（如 `?ids=1,2,3` 或 `POST /batch`）一次拉取。',
        '2. **列表主接口字段下沉**：核查详情字段是否可直接由列表主接口返回，消除二次瀑布流请求。',
        '3. **请求层微批队列兜底**：若短期无法改造后端接口，可在前端引入 20ms~50ms DataLoader 合并窗口与结果缓存。'
      ].join('\n');
    }

    const tips = [];
    if (anomaly.isBurst) {
      tips.push(
        '1. **在飞请求复用（In-flight Promise Deduplication）**：对相同 `fingerprint` 的并发请求复用同一个未决 Promise，防止父子/兄弟组件同时挂载重复拉取。'
      );
      tips.push(
        '2. **状态共享提升**：将该接口响应提升至页面级 Store 或采用 SWR / React Query / Pinia 请求缓存策略。'
      );
    }
    if (anomaly.isPolling) {
      tips.push(
        '3. **轮询策略核查**：检测到固定间隔定时请求，请确认业务是否必须轮询；若是，建议在 `document.hidden`（切出标签页）时暂停轮询，或改用 SSE / WebSocket 推送。'
      );
    } else if (anomaly.isCumulative) {
      tips.push(
        '3. **排查组件无效重渲染或依赖抖动**：检查 `useEffect` / `watch` 依赖项是否传入了每次渲染新建的对象引用导致重复触发请求。'
      );
    }
    return tips.join('\n');
  }

  function formatAnomalyMarkdownBlock(anomaly, indexNum, headingLevel) {
    const tagNames = (anomaly.badges || [])
      .map(function (b) {
        return '【' + b.label + '】';
      })
      .join('');
    const prefix = headingLevel || '###';
    const headingPrefix = indexNum ? prefix + ' ' + indexNum + '. ' : prefix + ' ';
    const pageTitle = formatPageTitle(anomaly.pageTitle, anomaly.route);

    const sampleLines = (anomaly.samples || []).slice(0, 5).map(function (s, idx) {
      const bodySuffix = s.bodySummary ? ' | Body: `' + s.bodySummary.replace(/`/g, "'") + '`' : '';
      const delta =
        anomaly.kind === 'DUPLICATE' && typeof s.deltaMs === 'number'
          ? ' (距首次 +' + s.deltaMs + 'ms)'
          : '';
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
      '- **所属页面标题**：' + pageTitle,
      '- **页面路由 (Route)**：`' + anomaly.route + '`',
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
    const pageTitle = formatPageTitle(anomaly.pageTitle || routeObj.pageTitle, routeObj.route);
    return [
      '## 前端接口调用健康度 AI 修复诊断单',
      '',
      '- **站点域名**：`' + (state.activeOrigin || state.activeHostname || '当前站点') + '`',
      '- **页面标题**：' + pageTitle,
      '- **页面路由 (Route)**：`' + routeObj.route + '`',
      '- **请帮我定位并修复以下前端接口调用健康度问题**：',
      '',
      formatAnomalyMarkdownBlock(anomaly, null, '###')
    ].join('\n');
  }

  function generateRouteMarkdown(routeObj) {
    const pageTitle = formatPageTitle(routeObj.pageTitle, routeObj.route);
    const header = [
      '## 前端页面接口调用健康度 AI 修复诊断单（单页汇总）',
      '',
      '- **站点域名**：`' + (state.activeOrigin || state.activeHostname || '当前站点') + '`',
      '- **页面标题**：' + pageTitle,
      '- **页面路由 (Route)**：`' + routeObj.route + '`',
      '- **页面统计概览**：总请求 **' +
        routeObj.totalRequests +
        '** 次 · 待处理重复告警 **' +
        routeObj.duplicateCount +
        '** 项 · 待处理 N+1 风暴 **' +
        routeObj.stormCount +
        '** 项',
      ''
    ];

    if (routeObj.anomalies.length === 0) {
      header.push('> 当前页面无待处理异常告警。');
      return header.join('\n');
    }

    header.push('请结合以下接口模板、入参样本与前端调用栈，帮我优化对应页面的数据请求逻辑：', '');
    routeObj.anomalies.forEach(function (anomaly, idx) {
      header.push(formatAnomalyMarkdownBlock(anomaly, idx + 1, '###'), '');
    });

    return header.join('\n').trim();
  }

  function generateAllAnomaliesMarkdown() {
    const routes = (state.report && state.report.routes) || [];
    const affectedRoutes = routes.filter(function (r) {
      return r.anomalies && r.anomalies.length > 0;
    });
    const summary = (state.report && state.report.summary) || {
      totalRequests: 0,
      totalDuplicates: 0,
      totalStorms: 0,
      totalActiveAnomalies: 0,
      totalIgnoredAnomalies: 0
    };

    const lines = [
      '# 前端接口调用健康度巡检 — 全站未忽略异常 AI 修复诊断单',
      '',
      '- **站点域名**：`' + (state.activeOrigin || state.activeHostname || '当前站点') + '`',
      '- **巡检阈值配置**：突发窗口 `' +
        state.config.burstWindowMs +
        'ms`（≥ `' +
        state.config.burstThreshold +
        '` 次） · 累计重复 ≥ `' +
        state.config.duplicateThreshold +
        '` 次 · N+1 风暴不同入参 ≥ `' +
        state.config.stormThreshold +
        '` 个',
      '- **全局异常汇总**：涉及 **' +
        affectedRoutes.length +
        '** 个业务页面 · 共检出 **' +
        summary.totalActiveAnomalies +
        '** 项待处理接口异常（重复调用 **' +
        summary.totalDuplicates +
        '** 项，N+1 详情风暴 **' +
        summary.totalStorms +
        '** 项' +
        (summary.totalIgnoredAnomalies > 0
          ? '；另有 ' + summary.totalIgnoredAnomalies + ' 项已手动忽略未列入'
          : '') +
        '）',
      '',
      '请结合以下按「页面标题 + 路由」归类的异常接口模板、入参样本与前端业务调用栈，逐项排查并优化前端请求代码：',
      ''
    ];

    affectedRoutes.forEach(function (routeObj, rIdx) {
      const pageTitle = formatPageTitle(routeObj.pageTitle, routeObj.route);
      lines.push(
        '---',
        '',
        '## 页面 ' +
          (rIdx + 1) +
          '：' +
          pageTitle +
          '（路由 `' +
          routeObj.route +
          '` · 待处理异常 ' +
          routeObj.anomalies.length +
          ' 项）',
        ''
      );
      routeObj.anomalies.forEach(function (anomaly, aIdx) {
        lines.push(formatAnomalyMarkdownBlock(anomaly, rIdx + 1 + '.' + (aIdx + 1), '###'), '');
      });
    });

    return lines.join('\n').trim();
  }

  function showToastFeedback(messageText, markdownPreviewText) {
    els.toastMessage.textContent = messageText;
    if (markdownPreviewText) {
      state.lastCopiedMarkdown = markdownPreviewText;
      els.toastMdPreview.textContent = markdownPreviewText;
      els.btnToggleMdPreview.classList.remove('sp-hidden');
    } else {
      els.toastMdPreview.classList.add('sp-hidden');
      els.btnToggleMdPreview.classList.add('sp-hidden');
      els.btnToggleMdPreview.textContent = '预览 Markdown';
    }
    els.toastBar.classList.remove('sp-hidden');
  }

  async function copyMarkdownToClipboard(markdownText, labelText) {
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

    showToastFeedback(
      copied
        ? '已复制「' + labelText + '」到剪贴板'
        : '已生成「' + labelText + '」（点击预览手动复制）',
      markdownText
    );
  }

  // ==================== 事件交互绑定 ====================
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

  els.btnCopyAllAnomalies.addEventListener('click', function () {
    const summary = (state.report && state.report.summary) || {};
    const count = summary.totalActiveAnomalies || 0;
    if (count === 0) return;
    const md = generateAllAnomaliesMarkdown();
    copyMarkdownToClipboard(md, '全站 ' + count + ' 项异常诊断单');
  });

  els.btnToggleConfig.addEventListener('click', function () {
    const isHidden = els.configPanel.classList.toggle('sp-hidden');
    els.btnToggleConfig.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
  });

  els.btnSaveConfig.addEventListener('click', async function () {
    const nextConfig = {
      burstWindowMs: Number(els.cfgBurstWindow.value) || 2000,
      burstThreshold: Number(els.cfgBurstThreshold.value) || 2,
      duplicateThreshold: Number(els.cfgDupThreshold.value) || 3,
      stormThreshold: Number(els.cfgStormThreshold.value) || 5
    };
    const res = await sendBgMessage({
      type: 'UPDATE_CONFIG',
      tabId: state.activeTabId,
      hostname: state.activeHostname,
      config: nextConfig
    });
    if (res && res.ok) {
      state.config = res.config;
      state.report = res.report;
      syncConfigInputs();
      els.configPanel.classList.add('sp-hidden');
      els.btnToggleConfig.setAttribute('aria-expanded', 'false');
      renderAll();
    }
  });

  els.btnResetConfig.addEventListener('click', async function () {
    const defaults = {
      burstWindowMs: 2000,
      burstThreshold: 2,
      duplicateThreshold: 3,
      stormThreshold: 5
    };
    const res = await sendBgMessage({
      type: 'UPDATE_CONFIG',
      tabId: state.activeTabId,
      hostname: state.activeHostname,
      config: defaults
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
      state.selectedRoute = ALL_PAGES_KEY;
      state.expandedIds.clear();
      renderAll();
    }
  });

  els.btnTogglePagesCollapse.addEventListener('click', function () {
    state.pagesCollapsed = !state.pagesCollapsed;
    renderPageFilterList();
  });

  els.routeList.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-route]');
    if (!btn) return;
    const route = btn.getAttribute('data-route');
    if (route) {
      state.selectedRoute = route;
      renderAll();
    }
  });

  [els.tabAnomalies, els.tabIgnored, els.tabPatterns, els.tabStream].forEach(function (tabBtn) {
    tabBtn.addEventListener('click', function () {
      const nextTab = tabBtn.getAttribute('data-tab');
      if (nextTab) {
        state.activeDetailTab = nextTab;
        renderWorkspaceTabsAndContent();
      }
    });
  });

  els.btnCopyRouteAi.addEventListener('click', function () {
    const data = getFilteredData();
    if (!data.routeObj) return;
    const md = generateRouteMarkdown(data.routeObj);
    copyMarkdownToClipboard(
      md,
      formatPageTitle(data.routeObj.pageTitle, data.routeObj.route) + ' 单页诊断单'
    );
  });

  els.detailTabContent.addEventListener('click', async function (e) {
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.getAttribute('data-action');

    if (action === 'toggle-expand') {
      const targetId = actionEl.getAttribute('data-target-id');
      if (!targetId) return;
      if (state.expandedIds.has(targetId)) {
        state.expandedIds.delete(targetId);
      } else {
        state.expandedIds.add(targetId);
      }
      renderWorkspaceTabsAndContent();
      return;
    }

    if (action === 'copy-single-ai') {
      const anomalyId = actionEl.getAttribute('data-anomaly-id');
      const hit = findAnomalyById(anomalyId);
      if (!hit) return;
      const md = generateSingleAnomalyMarkdown(hit.routeObj, hit.anomaly);
      copyMarkdownToClipboard(md, hit.anomaly.pattern);
      return;
    }

    if (action === 'ignore-anomaly') {
      const anomalyId = actionEl.getAttribute('data-anomaly-id');
      const hit = findAnomalyById(anomalyId);
      if (!hit || state.activeTabId === null) return;
      const a = hit.anomaly;
      const res = await sendBgMessage({
        type: 'IGNORE_ANOMALY',
        tabId: state.activeTabId,
        hostname: state.activeHostname,
        ignoreKey: a.ignoreKey,
        meta: {
          kind: a.kind,
          route: a.route,
          pageTitle: a.pageTitle || hit.routeObj.pageTitle || '',
          method: a.method,
          pattern: a.pattern,
          displayTarget: a.displayTarget,
          title: a.title,
          description: a.description
        }
      });
      if (res && res.ok) {
        state.report = res.report;
        renderAll();
        showToastFeedback('已忽略该异常项，不再触发红点报警（可在「已忽略」中取消）', '');
      }
      return;
    }

    if (action === 'unignore-anomaly') {
      const ignoreKey = actionEl.getAttribute('data-ignore-key');
      if (!ignoreKey || state.activeTabId === null) return;
      const res = await sendBgMessage({
        type: 'UNIGNORE_ANOMALY',
        tabId: state.activeTabId,
        hostname: state.activeHostname,
        ignoreKey: ignoreKey
      });
      if (res && res.ok) {
        state.report = res.report;
        renderAll();
        showToastFeedback('已取消忽略，该异常项已恢复正常巡检报警', '');
      }
      return;
    }

    if (action === 'unignore-all') {
      if (state.activeTabId === null) return;
      const routeScope = state.selectedRoute !== ALL_PAGES_KEY ? state.selectedRoute : '';
      const res = await sendBgMessage({
        type: 'UNIGNORE_ANOMALY',
        tabId: state.activeTabId,
        hostname: state.activeHostname,
        unignoreAll: true,
        route: routeScope
      });
      if (res && res.ok) {
        state.report = res.report;
        state.activeDetailTab = 'anomalies';
        renderAll();
        showToastFeedback('已恢复全部被忽略的异常项', '');
      }
      return;
    }

    if (action === 'switch-to-ignored') {
      state.activeDetailTab = 'ignored';
      renderWorkspaceTabsAndContent();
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

  // 监听后台实时变更与标签页切换
  try {
    chrome.runtime.onMessage.addListener(function (msg) {
      if (msg && msg.type === 'AUDIT_TAB_UPDATED' && msg.tabId === state.activeTabId) {
        refreshPanelData();
      }
    });

    if (chrome.tabs) {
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
