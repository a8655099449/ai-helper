/**
 * background.js — Manifest V3 Service Worker 核心聚合、图标激活态/红点角标与异常忽略管理引擎
 * 职责：
 * 1. 配置点击扩展图标直接打开 Side Panel，动态切换图标【激活态 / 未激活态】与【异常红点数字角标】
 * 2. 接收 bridge.js 上报的请求、路由与页面标题 (document.title)，按 tabId -> route 聚合
 * 3. 计算精确指纹 (fingerprint) 与归一化模板 (pattern)
 * 4. 判定【突发重复 / 累计重复（含疑似轮询识别）】与【N+1 详情风暴】，支持按项【忽略 / 取消忽略】
 * 5. 将会话数据持久化至 chrome.storage.session，配置与忽略规则持久化至 chrome.storage.local
 */
(function () {
  'use strict';

  const SESSION_STORAGE_KEY = 'auditTabsSessionV1';
  const CONFIG_STORAGE_KEY = 'auditConfig';
  const OVERRIDES_STORAGE_KEY = 'domainOverrides';
  const IGNORED_STORAGE_KEY = 'ignoredAnomaliesV1';
  const MAX_RECORDS_PER_ROUTE = 500;
  const MAX_ROUTES_PER_TAB = 40;

  const ACTIVE_ICON_PATHS = {
    16: 'icon-16.png',
    32: 'icon-32.png',
    48: 'icon-48.png',
    128: 'icon-128.png'
  };

  const INACTIVE_ICON_PATHS = {
    16: 'icon-inactive-16.png',
    32: 'icon-inactive-32.png',
    48: 'icon-inactive-48.png',
    128: 'icon-inactive-128.png'
  };

  const BADGE_BG_COLOR = '#E11D48';
  const BADGE_TEXT_COLOR = '#FFFFFF';

  const DEFAULT_CONFIG = {
    burstWindowMs: 2000,
    burstThreshold: 2,
    duplicateThreshold: 3,
    stormThreshold: 5
  };

  // 配置点击插件图标直接打开侧边栏
  function configureSidePanelBehavior() {
    try {
      if (typeof chrome !== 'undefined' && chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
        chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(function () {});
      }
    } catch (_err) {}
  }

  configureSidePanelBehavior();

  // 判断是否为默认自动开启监控的本地或内网域名
  function isDefaultLocalOrPrivateHost(hostname) {
    if (!hostname) return false;
    const host = String(hostname).toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') {
      return true;
    }
    if (/^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host)) return true;
    if (/^10\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    return false;
  }

  function isHostMonitored(hostname, domainOverrides) {
    if (!hostname) return false;
    if (
      domainOverrides &&
      typeof domainOverrides === 'object' &&
      Object.prototype.hasOwnProperty.call(domainOverrides, hostname)
    ) {
      return Boolean(domainOverrides[hostname]);
    }
    return isDefaultLocalOrPrivateHost(hostname);
  }

  function extractHostnameFromUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.hostname || '';
      }
      return '';
    } catch (_err) {
      return '';
    }
  }

  // 识别路径中的动态 ID 段：纯数字、UUID、长度 >= 16 的十六进制串或含数字混合 ID 段
  function isIdSegment(rawSeg) {
    if (!rawSeg) return false;
    let seg = rawSeg;
    try {
      seg = decodeURIComponent(rawSeg);
    } catch (_err) {}

    if (/^\d+$/.test(seg)) return true;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return true;
    if (/^[0-9a-f]{16,}$/i.test(seg)) return true;
    if (seg.length >= 16 && /^[a-zA-Z0-9_-]+$/.test(seg) && /\d/.test(seg)) return true;
    return false;
  }

  // 计算精确指纹 fingerprint 与归一化模板 pattern
  function normalizeUrlKeys(method, fullUrl, bodySummary) {
    const upperMethod = String(method || 'GET').toUpperCase();
    const cleanBody = bodySummary ? String(bodySummary).trim().slice(0, 500) : '';

    let pathname = '/';
    let sortedFullQuery = '';
    let normalizedQuery = '';
    let pathWithOriginalQuery = '/';

    try {
      const parsed = new URL(fullUrl);
      pathname = parsed.pathname || '/';
      pathWithOriginalQuery = pathname + (parsed.search || '');

      const entries = Array.from(parsed.searchParams.entries());
      if (entries.length > 0) {
        entries.sort(function (a, b) {
          const keyCmp = a[0].localeCompare(b[0]);
          return keyCmp !== 0 ? keyCmp : a[1].localeCompare(b[1]);
        });
        sortedFullQuery =
          '?' +
          entries
            .map(function (pair) {
              return pair[0] + '=' + pair[1];
            })
            .join('&');

        const uniqueSortedKeys = Array.from(
          new Set(
            entries.map(function (pair) {
              return pair[0];
            })
          )
        ).sort(function (a, b) {
          return a.localeCompare(b);
        });

        normalizedQuery =
          '?' +
          uniqueSortedKeys
            .map(function (k) {
              return k + '=*';
            })
            .join('&');
      }
    } catch (_err) {
      pathname = String(fullUrl || '/');
      pathWithOriginalQuery = pathname;
    }

    const normalizedSegments = pathname.split('/').map(function (seg) {
      if (!seg) return '';
      return isIdSegment(seg) ? ':id' : seg;
    });
    const normalizedPathname = normalizedSegments.join('/') || '/';

    const fingerprint =
      upperMethod +
      ' ' +
      pathname +
      sortedFullQuery +
      (cleanBody ? ' ' + cleanBody : '');

    const pattern = upperMethod + ' ' + normalizedPathname + normalizedQuery;

    return {
      method: upperMethod,
      pathname: pathname,
      normalizedPathname: normalizedPathname,
      sortedFullQuery: sortedFullQuery,
      normalizedQuery: normalizedQuery,
      pathWithQuery: pathWithOriginalQuery,
      cleanBody: cleanBody,
      fingerprint: fingerprint,
      pattern: pattern
    };
  }

  function sanitizeConfig(raw) {
    const cfg = Object.assign({}, DEFAULT_CONFIG);
    if (raw && typeof raw === 'object') {
      const bw = Number(raw.burstWindowMs);
      const bt = Number(raw.burstThreshold);
      const dt = Number(raw.duplicateThreshold);
      const st = Number(raw.stormThreshold);
      if (Number.isFinite(bw) && bw >= 100 && bw <= 60000) cfg.burstWindowMs = Math.round(bw);
      if (Number.isFinite(bt) && bt >= 2 && bt <= 50) cfg.burstThreshold = Math.round(bt);
      if (Number.isFinite(dt) && dt >= 2 && dt <= 100) cfg.duplicateThreshold = Math.round(dt);
      if (Number.isFinite(st) && st >= 2 && st <= 200) cfg.stormThreshold = Math.round(st);
    }
    return cfg;
  }

  function computeBurstMetrics(sortedTimestamps, burstWindowMs) {
    if (!sortedTimestamps || sortedTimestamps.length === 0) {
      return { maxWindowCount: 0, minIntervalMs: null };
    }
    let left = 0;
    let maxWindowCount = 1;
    let minIntervalMs = null;

    for (let right = 0; right < sortedTimestamps.length; right++) {
      if (right > 0) {
        const gap = Math.max(0, sortedTimestamps[right] - sortedTimestamps[right - 1]);
        if (minIntervalMs === null || gap < minIntervalMs) {
          minIntervalMs = gap;
        }
      }
      while (sortedTimestamps[right] - sortedTimestamps[left] > burstWindowMs) {
        left++;
      }
      const windowCount = right - left + 1;
      if (windowCount > maxWindowCount) {
        maxWindowCount = windowCount;
      }
    }

    return { maxWindowCount: maxWindowCount, minIntervalMs: minIntervalMs };
  }

  function detectPollingCadence(sortedTimestamps) {
    if (!sortedTimestamps || sortedTimestamps.length < 3) {
      return { isPolling: false, intervalMs: null };
    }
    const intervals = [];
    for (let i = 1; i < sortedTimestamps.length; i++) {
      intervals.push(sortedTimestamps[i] - sortedTimestamps[i - 1]);
    }
    const sum = intervals.reduce(function (acc, val) {
      return acc + val;
    }, 0);
    const mean = sum / intervals.length;

    if (mean < 1950) {
      return { isPolling: false, intervalMs: null };
    }

    const maxAllowedDeviation = mean * 0.15;
    for (let i = 0; i < intervals.length; i++) {
      if (Math.abs(intervals[i] - mean) > maxAllowedDeviation) {
        return { isPolling: false, intervalMs: null };
      }
    }

    return {
      isPolling: true,
      intervalMs: Math.round(mean)
    };
  }

  function mergeUniqueStacks(records, limit) {
    const maxStacks = limit || 3;
    const seen = new Set();
    const result = [];
    for (let i = 0; i < records.length; i++) {
      const stack = records[i].stack;
      if (Array.isArray(stack) && stack.length > 0) {
        const key = stack.join('\n');
        if (!seen.has(key)) {
          seen.add(key);
          result.push(stack);
          if (result.length >= maxStacks) break;
        }
      }
    }
    return result;
  }

  function buildAnomalyIgnoreKey(kind, route, targetKey) {
    return String(kind) + '::' + String(route || '/') + '::' + String(targetKey || '');
  }

  // 对单个页面路由（route）下的请求记录执行完整健康度检测，并过滤已忽略异常项
  function analyzeRouteRecords(routeEntry, rawConfig, ignoredRulesMap) {
    const config = sanitizeConfig(rawConfig);
    const records = Array.isArray(routeEntry.records) ? routeEntry.records : [];
    const pageTitle = routeEntry.pageTitle ? String(routeEntry.pageTitle).trim() : '';
    const ignoredLookup = ignoredRulesMap && typeof ignoredRulesMap === 'object' ? ignoredRulesMap : {};

    const fingerprintMap = new Map();
    const patternMap = new Map();

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];

      let fpGroup = fingerprintMap.get(rec.fingerprint);
      if (!fpGroup) {
        fpGroup = {
          fingerprint: rec.fingerprint,
          pattern: rec.pattern,
          method: rec.method,
          pathname: rec.pathname,
          sortedFullQuery: rec.sortedFullQuery,
          cleanBody: rec.cleanBody,
          records: []
        };
        fingerprintMap.set(rec.fingerprint, fpGroup);
      }
      fpGroup.records.push(rec);

      let patGroup = patternMap.get(rec.pattern);
      if (!patGroup) {
        patGroup = {
          pattern: rec.pattern,
          method: rec.method,
          records: [],
          fingerprints: new Map()
        };
        patternMap.set(rec.pattern, patGroup);
      }
      patGroup.records.push(rec);
      if (!patGroup.fingerprints.has(rec.fingerprint)) {
        patGroup.fingerprints.set(rec.fingerprint, []);
      }
      patGroup.fingerprints.get(rec.fingerprint).push(rec);
    }

    const activeAnomalies = [];
    const ignoredAnomalies = [];
    let duplicateCount = 0;
    let stormCount = 0;
    const activeStormPatterns = new Set();
    const ignoredStormPatterns = new Set();
    const activeDuplicateFpByPattern = new Map();

    // 1. 检测大量详情接口 / N+1 并发风暴
    patternMap.forEach(function (patGroup) {
      const uniqueFpCount = patGroup.fingerprints.size;
      if (uniqueFpCount >= config.stormThreshold) {
        const ignoreKey = buildAnomalyIgnoreKey('DETAIL_STORM', routeEntry.route, patGroup.pattern);
        const isIgnored = Object.prototype.hasOwnProperty.call(ignoredLookup, ignoreKey);

        const totalCalls = patGroup.records.length;
        const totalDuration = patGroup.records.reduce(function (acc, r) {
          return acc + (Number(r.duration) || 0);
        }, 0);
        const avgDurationMs = totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0;

        const samples = [];
        patGroup.fingerprints.forEach(function (fpRecs) {
          if (samples.length < 8 && fpRecs.length > 0) {
            const first = fpRecs[0];
            samples.push({
              method: first.method,
              url: first.url,
              pathWithQuery: first.pathWithQuery,
              bodySummary: first.cleanBody || '',
              status: first.status,
              duration: first.duration,
              timestamp: first.timestamp,
              callCount: fpRecs.length
            });
          }
        });

        const item = {
          id: 'storm::' + routeEntry.route + '::' + patGroup.pattern,
          ignoreKey: ignoreKey,
          isIgnored: isIgnored,
          kind: 'DETAIL_STORM',
          severity: 'critical',
          priority: 1,
          route: routeEntry.route,
          pageTitle: pageTitle,
          method: patGroup.method,
          pattern: patGroup.pattern,
          displayTarget: patGroup.pattern,
          title: '疑似循环调用详情接口（N+1）',
          description:
            '同一页面命中 ' +
            uniqueFpCount +
            ' 个不同入参样本，共发起 ' +
            totalCalls +
            ' 次请求（阈值 ≥ ' +
            config.stormThreshold +
            '）',
          badges: [{ label: 'N+1 详情风暴', tone: 'critical' }],
          totalCalls: totalCalls,
          uniqueFingerprints: uniqueFpCount,
          avgDurationMs: avgDurationMs,
          samples: samples,
          stacks: mergeUniqueStacks(patGroup.records, 3)
        };

        if (isIgnored) {
          ignoredStormPatterns.add(patGroup.pattern);
          ignoredAnomalies.push(item);
        } else {
          stormCount++;
          activeStormPatterns.add(patGroup.pattern);
          activeAnomalies.push(item);
        }
      }
    });

    // 2. 检测重复接口调用（突发重复 & 累计重复 + 疑似轮询识别）
    fingerprintMap.forEach(function (fpGroup) {
      const sortedRecs = fpGroup.records.slice().sort(function (a, b) {
        return a.timestamp - b.timestamp;
      });
      const timestamps = sortedRecs.map(function (r) {
        return r.timestamp;
      });

      const burstInfo = computeBurstMetrics(timestamps, config.burstWindowMs);
      const isBurst = burstInfo.maxWindowCount >= config.burstThreshold;
      const isCumulative = sortedRecs.length >= config.duplicateThreshold;

      if (!isBurst && !isCumulative) {
        return;
      }

      const ignoreKey = buildAnomalyIgnoreKey('DUPLICATE', routeEntry.route, fpGroup.fingerprint);
      const isIgnored = Object.prototype.hasOwnProperty.call(ignoredLookup, ignoreKey);

      const pollingInfo = isCumulative
        ? detectPollingCadence(timestamps)
        : { isPolling: false, intervalMs: null };

      const badges = [];
      if (isBurst) {
        badges.push({ label: '突发重复', tone: 'critical' });
      }
      if (isCumulative) {
        badges.push({ label: '累计重复', tone: 'warning' });
      }
      if (pollingInfo.isPolling) {
        const sec = (pollingInfo.intervalMs / 1000).toFixed(1);
        badges.push({ label: '疑似轮询 (~' + sec + 's)', tone: 'polling' });
      }

      const totalCalls = sortedRecs.length;
      const totalDuration = sortedRecs.reduce(function (acc, r) {
        return acc + (Number(r.duration) || 0);
      }, 0);
      const avgDurationMs = totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0;

      const baseTime = sortedRecs[0] ? sortedRecs[0].timestamp : 0;
      const samples = sortedRecs.slice(0, 6).map(function (r) {
        return {
          method: r.method,
          url: r.url,
          pathWithQuery: r.pathWithQuery,
          bodySummary: r.cleanBody || '',
          status: r.status,
          duration: r.duration,
          timestamp: r.timestamp,
          deltaMs: Math.max(0, r.timestamp - baseTime),
          callCount: 1
        };
      });

      const descParts = [];
      if (isBurst) {
        descParts.push(
          config.burstWindowMs +
            'ms 窗口内突发调用 ' +
            burstInfo.maxWindowCount +
            ' 次' +
            (burstInfo.minIntervalMs !== null ? '（最小间隔 ' + burstInfo.minIntervalMs + 'ms）' : '')
        );
      }
      if (isCumulative) {
        descParts.push('当前页面累计相同入参调用 ' + totalCalls + ' 次');
      }
      if (pollingInfo.isPolling) {
        descParts.push('连续调用间隔稳定在 ~' + pollingInfo.intervalMs + 'ms（误差 ±15% 内）');
      }

      const item = {
        id: 'dup::' + routeEntry.route + '::' + fpGroup.fingerprint,
        ignoreKey: ignoreKey,
        isIgnored: isIgnored,
        kind: 'DUPLICATE',
        severity: isBurst ? 'critical' : 'warning',
        priority: isBurst ? 2 : 3,
        isBurst: isBurst,
        isCumulative: isCumulative,
        isPolling: pollingInfo.isPolling,
        pollingIntervalMs: pollingInfo.intervalMs,
        maxBurstCount: burstInfo.maxWindowCount,
        minIntervalMs: burstInfo.minIntervalMs,
        route: routeEntry.route,
        pageTitle: pageTitle,
        method: fpGroup.method,
        pattern: fpGroup.pattern,
        fingerprint: fpGroup.fingerprint,
        displayTarget:
          fpGroup.method + ' ' + fpGroup.pathname + (fpGroup.sortedFullQuery || ''),
        title: isBurst ? '短时间窗口突发重复调用' : '同一页面累计重复调用',
        description: descParts.join('；'),
        badges: badges,
        totalCalls: totalCalls,
        uniqueFingerprints: 1,
        avgDurationMs: avgDurationMs,
        samples: samples,
        stacks: mergeUniqueStacks(sortedRecs, 3)
      };

      if (isIgnored) {
        ignoredAnomalies.push(item);
      } else {
        duplicateCount++;
        activeDuplicateFpByPattern.set(
          fpGroup.pattern,
          (activeDuplicateFpByPattern.get(fpGroup.pattern) || 0) + 1
        );
        activeAnomalies.push(item);
      }
    });

    const sortFn = function (a, b) {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.totalCalls - a.totalCalls;
    };
    activeAnomalies.sort(sortFn);
    ignoredAnomalies.sort(sortFn);

    // 3. 按接口模板汇总列表
    const patternSummaries = [];
    patternMap.forEach(function (patGroup) {
      const totalCalls = patGroup.records.length;
      const uniqueFpCount = patGroup.fingerprints.size;
      let totalDuration = 0;
      let errorCount = 0;
      for (let i = 0; i < patGroup.records.length; i++) {
        const r = patGroup.records[i];
        totalDuration += Number(r.duration) || 0;
        if (!r.status || r.status >= 400) {
          errorCount++;
        }
      }

      const samples = [];
      patGroup.fingerprints.forEach(function (fpRecs) {
        if (samples.length < 5 && fpRecs.length > 0) {
          const first = fpRecs[0];
          samples.push({
            method: first.method,
            pathWithQuery: first.pathWithQuery,
            bodySummary: first.cleanBody || '',
            status: first.status,
            duration: first.duration,
            callCount: fpRecs.length
          });
        }
      });

      patternSummaries.push({
        route: routeEntry.route,
        pageTitle: pageTitle,
        pattern: patGroup.pattern,
        method: patGroup.method,
        totalCalls: totalCalls,
        uniqueFingerprints: uniqueFpCount,
        avgDurationMs: totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0,
        errorCount: errorCount,
        hasStorm: activeStormPatterns.has(patGroup.pattern),
        hasIgnoredStorm: ignoredStormPatterns.has(patGroup.pattern),
        duplicateCount: activeDuplicateFpByPattern.get(patGroup.pattern) || 0,
        samples: samples,
        stacks: mergeUniqueStacks(patGroup.records, 2)
      });
    });

    patternSummaries.sort(function (a, b) {
      return b.totalCalls - a.totalCalls;
    });

    // 4. 完整请求流水（按发起时间倒序）
    const stream = records
      .slice()
      .sort(function (a, b) {
        return b.timestamp - a.timestamp;
      })
      .map(function (r) {
        return {
          id: r.id,
          route: routeEntry.route,
          pageTitle: r.pageTitle || pageTitle,
          transport: r.transport,
          method: r.method,
          url: r.url,
          pathWithQuery: r.pathWithQuery,
          bodySummary: r.cleanBody || '',
          pattern: r.pattern,
          status: r.status,
          duration: r.duration,
          timestamp: r.timestamp,
          stack: r.stack || []
        };
      });

    return {
      route: routeEntry.route,
      pageTitle: pageTitle,
      firstVisitedAt: routeEntry.firstVisitedAt,
      lastVisitedAt: routeEntry.lastVisitedAt,
      totalRequests: records.length,
      duplicateCount: duplicateCount,
      stormCount: stormCount,
      activeAnomalyCount: activeAnomalies.length,
      ignoredCount: ignoredAnomalies.length,
      anomalies: activeAnomalies,
      ignoredAnomalies: ignoredAnomalies,
      patterns: patternSummaries,
      stream: stream
    };
  }

  function buildTabReport(tabSession, config, ignoredRulesMap) {
    const cleanConfig = sanitizeConfig(config);
    const ignoredLookup = ignoredRulesMap && typeof ignoredRulesMap === 'object' ? ignoredRulesMap : {};

    if (!tabSession || !tabSession.routes) {
      return {
        tabId: tabSession ? tabSession.tabId : null,
        hostname: tabSession ? tabSession.hostname : '',
        origin: tabSession ? tabSession.origin : '',
        summary: {
          totalRoutes: 0,
          totalRequests: 0,
          totalDuplicates: 0,
          totalStorms: 0,
          totalActiveAnomalies: 0,
          totalIgnoredAnomalies: Object.keys(ignoredLookup).length
        },
        routes: [],
        savedIgnoredRules: Object.values(ignoredLookup)
      };
    }

    const routeValues = Object.values(tabSession.routes);
    routeValues.sort(function (a, b) {
      return (b.lastVisitedAt || 0) - (a.lastVisitedAt || 0);
    });

    let totalRequests = 0;
    let totalDuplicates = 0;
    let totalStorms = 0;
    let totalActiveAnomalies = 0;
    const matchedIgnoreKeys = new Set();

    const analyzedRoutes = routeValues.map(function (routeEntry) {
      const report = analyzeRouteRecords(routeEntry, cleanConfig, ignoredLookup);
      totalRequests += report.totalRequests;
      totalDuplicates += report.duplicateCount;
      totalStorms += report.stormCount;
      totalActiveAnomalies += report.activeAnomalyCount;
      report.ignoredAnomalies.forEach(function (ig) {
        matchedIgnoreKeys.add(ig.ignoreKey);
      });
      return report;
    });

    const savedRulesList = Object.values(ignoredLookup);
    const totalIgnoredCount = Math.max(matchedIgnoreKeys.size, savedRulesList.length);

    return {
      tabId: tabSession.tabId,
      hostname: tabSession.hostname || '',
      origin: tabSession.origin || '',
      summary: {
        totalRoutes: analyzedRoutes.length,
        totalRequests: totalRequests,
        totalDuplicates: totalDuplicates,
        totalStorms: totalStorms,
        totalActiveAnomalies: totalActiveAnomalies,
        totalIgnoredAnomalies: totalIgnoredCount
      },
      routes: analyzedRoutes,
      savedIgnoredRules: savedRulesList
    };
  }

  // ==================== 状态缓存与持久化 ====================
  let tabsSessionCache = {};
  let configCache = Object.assign({}, DEFAULT_CONFIG);
  let domainOverridesCache = {};
  let ignoredByHostCache = {};
  let hydrationPromise = null;
  let persistTimer = null;
  const pendingNotifyTabs = new Set();

  function getHostIgnoredMap(hostname) {
    const key = hostname || '__default__';
    return ignoredByHostCache[key] || {};
  }

  function persistIgnoredCache() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const saveObj = {};
        saveObj[IGNORED_STORAGE_KEY] = ignoredByHostCache;
        chrome.storage.local.set(saveObj, function () {});
      }
    } catch (_err) {}
  }

  function ensureHydrated() {
    if (hydrationPromise) {
      return hydrationPromise;
    }
    hydrationPromise = new Promise(function (resolve) {
      if (typeof chrome === 'undefined' || !chrome.storage) {
        resolve();
        return;
      }

      let pending = 2;
      const done = function () {
        pending--;
        if (pending <= 0) resolve();
      };

      try {
        chrome.storage.session.get([SESSION_STORAGE_KEY], function (sessionRes) {
          if (!chrome.runtime.lastError && sessionRes && sessionRes[SESSION_STORAGE_KEY]) {
            tabsSessionCache = sessionRes[SESSION_STORAGE_KEY];
          }
          done();
        });
      } catch (_e) {
        done();
      }

      try {
        chrome.storage.local.get(
          [CONFIG_STORAGE_KEY, OVERRIDES_STORAGE_KEY, IGNORED_STORAGE_KEY],
          function (localRes) {
            if (!chrome.runtime.lastError && localRes) {
              if (localRes[CONFIG_STORAGE_KEY]) {
                configCache = sanitizeConfig(localRes[CONFIG_STORAGE_KEY]);
              }
              if (
                localRes[OVERRIDES_STORAGE_KEY] &&
                typeof localRes[OVERRIDES_STORAGE_KEY] === 'object'
              ) {
                domainOverridesCache = localRes[OVERRIDES_STORAGE_KEY];
              }
              if (
                localRes[IGNORED_STORAGE_KEY] &&
                typeof localRes[IGNORED_STORAGE_KEY] === 'object'
              ) {
                ignoredByHostCache = localRes[IGNORED_STORAGE_KEY];
              }
            }
            done();
          }
        );
      } catch (_e) {
        done();
      }
    });
    return hydrationPromise;
  }

  // ==================== 动态更新浏览器工具栏图标激活态与异常红点数字 ====================
  function syncTabActionUi(tabId, explicitHostname) {
    try {
      if (
        typeof tabId !== 'number' ||
        tabId < 0 ||
        typeof chrome === 'undefined' ||
        !chrome.action
      ) {
        return;
      }

      const applyWithHost = function (hostname) {
        try {
          const monitored = isHostMonitored(hostname, domainOverridesCache);
          if (!monitored) {
            if (chrome.action.setIcon) {
              chrome.action.setIcon({ tabId: tabId, path: INACTIVE_ICON_PATHS }, function () {
                if (chrome.runtime) void chrome.runtime.lastError;
              });
            }
            if (chrome.action.setBadgeText) {
              chrome.action.setBadgeText({ tabId: tabId, text: '' }, function () {
                if (chrome.runtime) void chrome.runtime.lastError;
              });
            }
            if (chrome.action.setTitle) {
              chrome.action.setTitle({
                tabId: tabId,
                title: hostname
                  ? '前端接口巡检（未监听 ' + hostname + '）— 点击打开侧边栏开启'
                  : '前端接口健康度巡检（当前页面不支持注入）'
              });
            }
            return;
          }

          // 当前网页处于被监听状态 -> 展示激活态高亮图标
          if (chrome.action.setIcon) {
            chrome.action.setIcon({ tabId: tabId, path: ACTIVE_ICON_PATHS }, function () {
              if (chrome.runtime) void chrome.runtime.lastError;
            });
          }

          const tabSession = tabsSessionCache[String(tabId)] || null;
          const report = buildTabReport(tabSession, configCache, getHostIgnoredMap(hostname));
          const activeCount = (report.summary && report.summary.totalActiveAnomalies) || 0;
          const badgeText = activeCount > 0 ? (activeCount > 99 ? '99+' : String(activeCount)) : '';

          if (chrome.action.setBadgeBackgroundColor) {
            chrome.action.setBadgeBackgroundColor({ tabId: tabId, color: BADGE_BG_COLOR }, function () {
              if (chrome.runtime) void chrome.runtime.lastError;
            });
          }
          if (chrome.action.setBadgeTextColor) {
            chrome.action.setBadgeTextColor({ tabId: tabId, color: BADGE_TEXT_COLOR }, function () {
              if (chrome.runtime) void chrome.runtime.lastError;
            });
          }
          if (chrome.action.setBadgeText) {
            chrome.action.setBadgeText({ tabId: tabId, text: badgeText }, function () {
              if (chrome.runtime) void chrome.runtime.lastError;
            });
          }
          if (chrome.action.setTitle) {
            chrome.action.setTitle({
              tabId: tabId,
              title:
                activeCount > 0
                  ? '前端接口巡检（监听中）：发现 ' + activeCount + ' 项待处理异常'
                  : '前端接口巡检（监听中 · ' + hostname + '）：接口运行正常'
            });
          }
        } catch (_innerErr) {}
      };

      const cachedSession = tabsSessionCache[String(tabId)];
      const knownHost =
        explicitHostname || (cachedSession && cachedSession.hostname) || '';

      if (knownHost) {
        applyWithHost(knownHost);
      } else if (chrome.tabs && chrome.tabs.get) {
        chrome.tabs.get(tabId, function (tab) {
          if (chrome.runtime && chrome.runtime.lastError) return;
          const parsedHost = tab && tab.url ? extractHostnameFromUrl(tab.url) : '';
          applyWithHost(parsedHost);
        });
      } else {
        applyWithHost('');
      }
    } catch (_err) {}
  }

  function refreshAllOpenTabsActionUi() {
    try {
      if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.tabs.query) return;
      chrome.tabs.query({}, function (tabs) {
        if (chrome.runtime && chrome.runtime.lastError) return;
        if (!Array.isArray(tabs)) return;
        for (let i = 0; i < tabs.length; i++) {
          const t = tabs[i];
          if (t && typeof t.id === 'number') {
            syncTabActionUi(t.id, extractHostnameFromUrl(t.url || ''));
          }
        }
      });
    } catch (_err) {}
  }

  if (typeof chrome !== 'undefined' && chrome.runtime) {
    if (chrome.runtime.onInstalled) {
      chrome.runtime.onInstalled.addListener(function () {
        configureSidePanelBehavior();
        ensureHydrated().then(refreshAllOpenTabsActionUi);
      });
    }
    if (chrome.runtime.onStartup) {
      chrome.runtime.onStartup.addListener(function () {
        configureSidePanelBehavior();
        ensureHydrated().then(refreshAllOpenTabsActionUi);
      });
    }
  }

  if (typeof chrome !== 'undefined' && chrome.tabs) {
    if (chrome.tabs.onUpdated) {
      chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
        if (changeInfo.status === 'loading' || changeInfo.status === 'complete' || changeInfo.url) {
          ensureHydrated().then(function () {
            const url = changeInfo.url || (tab && tab.url) || '';
            const host = extractHostnameFromUrl(url);
            if (changeInfo.url && tabsSessionCache[String(tabId)] && host) {
              tabsSessionCache[String(tabId)].hostname = host;
            }
            syncTabActionUi(tabId, host);
          });
        }
      });
    }
    if (chrome.tabs.onActivated) {
      chrome.tabs.onActivated.addListener(function (activeInfo) {
        if (activeInfo && typeof activeInfo.tabId === 'number') {
          ensureHydrated().then(function () {
            syncTabActionUi(activeInfo.tabId, '');
          });
        }
      });
    }
    if (chrome.tabs.onRemoved) {
      chrome.tabs.onRemoved.addListener(function (tabId) {
        ensureHydrated().then(function () {
          const key = String(tabId);
          if (tabsSessionCache[key]) {
            delete tabsSessionCache[key];
            scheduleSessionPersistAndNotify(tabId);
          }
        });
      });
    }
  }

  function notifyTabUpdatedImmediate(tabId) {
    syncTabActionUi(tabId, '');
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime
        .sendMessage({
          type: 'AUDIT_TAB_UPDATED',
          tabId: tabId
        })
        .catch(function () {});
    }
  }

  function scheduleSessionPersistAndNotify(tabId) {
    if (typeof tabId === 'number') {
      pendingNotifyTabs.add(tabId);
      syncTabActionUi(tabId, '');
    }
    if (persistTimer) {
      return;
    }
    persistTimer = setTimeout(function () {
      persistTimer = null;
      try {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session) {
          const payload = {};
          payload[SESSION_STORAGE_KEY] = tabsSessionCache;
          chrome.storage.session.set(payload, function () {});
        }
      } catch (_err) {}

      const tabsToNotify = Array.from(pendingNotifyTabs);
      pendingNotifyTabs.clear();

      for (let i = 0; i < tabsToNotify.length; i++) {
        syncTabActionUi(tabsToNotify[i], '');
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime
            .sendMessage({
              type: 'AUDIT_TAB_UPDATED',
              tabId: tabsToNotify[i]
            })
            .catch(function () {});
        }
      }
    }, 80);
  }

  function ensureTabRouteBucket(tabId, hostname, origin, routeName, timestamp, pageTitle) {
    const key = String(tabId);
    if (!tabsSessionCache[key]) {
      tabsSessionCache[key] = {
        tabId: tabId,
        hostname: hostname || '',
        origin: origin || '',
        routes: {}
      };
    }
    const tabBucket = tabsSessionCache[key];
    if (hostname) tabBucket.hostname = hostname;
    if (origin) tabBucket.origin = origin;

    const safeRoute = routeName || '/';
    const now = timestamp || Date.now();
    const cleanTitle = pageTitle ? String(pageTitle).trim().slice(0, 120) : '';

    if (!tabBucket.routes[safeRoute]) {
      const existingRoutes = Object.keys(tabBucket.routes);
      if (existingRoutes.length >= MAX_ROUTES_PER_TAB) {
        existingRoutes.sort(function (ra, rb) {
          return (tabBucket.routes[ra].lastVisitedAt || 0) - (tabBucket.routes[rb].lastVisitedAt || 0);
        });
        delete tabBucket.routes[existingRoutes[0]];
      }
      tabBucket.routes[safeRoute] = {
        route: safeRoute,
        pageTitle: cleanTitle,
        firstVisitedAt: now,
        lastVisitedAt: now,
        records: []
      };
    } else {
      if (now >= tabBucket.routes[safeRoute].lastVisitedAt) {
        tabBucket.routes[safeRoute].lastVisitedAt = now;
      }
      if (cleanTitle) {
        tabBucket.routes[safeRoute].pageTitle = cleanTitle;
      }
    }

    return tabBucket.routes[safeRoute];
  }

  let recordSeq = 0;

  function ingestEventForTab(tabId, hostname, origin, eventType, payload) {
    if (typeof tabId !== 'number' || tabId < 0 || !payload) return;

    if (eventType === 'ROUTE_VISIT') {
      ensureTabRouteBucket(
        tabId,
        hostname,
        origin,
        payload.route || '/',
        payload.timestamp || Date.now(),
        payload.pageTitle || ''
      );
      scheduleSessionPersistAndNotify(tabId);
      return;
    }

    if (eventType === 'API_CALL') {
      const ts = Number(payload.timestamp) || Date.now();
      const cleanTitle = payload.pageTitle ? String(payload.pageTitle).trim().slice(0, 120) : '';
      const routeBucket = ensureTabRouteBucket(
        tabId,
        hostname,
        origin,
        payload.route || '/',
        ts,
        cleanTitle
      );
      const norm = normalizeUrlKeys(payload.method, payload.url, payload.bodySummary);

      recordSeq = (recordSeq + 1) % 1000000;
      const record = {
        id: ts + '-' + recordSeq,
        transport: payload.transport || 'fetch',
        method: norm.method,
        url: payload.url,
        pathname: norm.pathname,
        sortedFullQuery: norm.sortedFullQuery,
        pathWithQuery: norm.pathWithQuery,
        cleanBody: norm.cleanBody,
        fingerprint: norm.fingerprint,
        pattern: norm.pattern,
        route: routeBucket.route,
        pageTitle: cleanTitle || routeBucket.pageTitle || '',
        timestamp: ts,
        status: typeof payload.status === 'number' ? payload.status : 0,
        duration: Math.max(0, Number(payload.duration) || 0),
        stack: Array.isArray(payload.stack) ? payload.stack.slice(0, 4) : []
      };

      routeBucket.records.push(record);
      if (routeBucket.records.length > MAX_RECORDS_PER_ROUTE) {
        routeBucket.records.splice(0, routeBucket.records.length - MAX_RECORDS_PER_ROUTE);
      }

      scheduleSessionPersistAndNotify(tabId);
    }
  }

  // 统一处理来自 bridge.js 与 sidepanel.js 的消息请求
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
      if (!message || typeof message !== 'object') {
        return false;
      }

      if (message.type === 'AUDIT_INGEST') {
        const tabId = sender && sender.tab ? sender.tab.id : message.tabId;
        ensureHydrated().then(function () {
          const host = message.hostname || '';
          if (!isHostMonitored(host, domainOverridesCache)) {
            syncTabActionUi(tabId, host);
            sendResponse({ ok: false, reason: 'unmonitored' });
            return;
          }
          ingestEventForTab(tabId, host, message.origin || '', message.eventType, message.payload);
          sendResponse({ ok: true });
        });
        return true;
      }

      if (message.type === 'GET_PANEL_STATE') {
        ensureHydrated().then(function () {
          const tabId = Number(message.tabId);
          const tabSession = tabsSessionCache[String(tabId)] || null;
          const host = message.hostname || (tabSession && tabSession.hostname) || '';
          const report = buildTabReport(tabSession, configCache, getHostIgnoredMap(host));
          syncTabActionUi(tabId, host);

          sendResponse({
            ok: true,
            config: configCache,
            domainStatus: {
              hostname: host,
              isDefaultLocal: isDefaultLocalOrPrivateHost(host),
              isMonitored: isHostMonitored(host, domainOverridesCache),
              hasExplicitOverride: Object.prototype.hasOwnProperty.call(domainOverridesCache, host)
            },
            report: report
          });
        });
        return true;
      }

      if (message.type === 'SET_DOMAIN_MONITOR') {
        ensureHydrated().then(function () {
          const host = String(message.hostname || '').trim();
          const enabled = Boolean(message.enabled);
          if (host) {
            domainOverridesCache[host] = enabled;
            const saveObj = {};
            saveObj[OVERRIDES_STORAGE_KEY] = domainOverridesCache;
            chrome.storage.local.set(saveObj, function () {});
          }
          const tabId = Number(message.tabId);
          const tabSession = tabsSessionCache[String(tabId)] || null;
          syncTabActionUi(tabId, host);
          refreshAllOpenTabsActionUi();

          sendResponse({
            ok: true,
            domainStatus: {
              hostname: host,
              isDefaultLocal: isDefaultLocalOrPrivateHost(host),
              isMonitored: isHostMonitored(host, domainOverridesCache),
              hasExplicitOverride: Object.prototype.hasOwnProperty.call(domainOverridesCache, host)
            },
            report: buildTabReport(tabSession, configCache, getHostIgnoredMap(host))
          });
        });
        return true;
      }

      if (message.type === 'IGNORE_ANOMALY') {
        ensureHydrated().then(function () {
          const tabId = Number(message.tabId);
          const tabSession = tabsSessionCache[String(tabId)] || null;
          const host = String(message.hostname || (tabSession && tabSession.hostname) || '__default__');
          const ignoreKey = String(message.ignoreKey || '');
          if (ignoreKey) {
            if (!ignoredByHostCache[host]) {
              ignoredByHostCache[host] = {};
            }
            ignoredByHostCache[host][ignoreKey] = Object.assign(
              {
                ignoreKey: ignoreKey,
                ignoredAt: Date.now()
              },
              message.meta || {}
            );
            persistIgnoredCache();
          }

          notifyTabUpdatedImmediate(tabId);
          sendResponse({
            ok: true,
            report: buildTabReport(tabSession, configCache, getHostIgnoredMap(host))
          });
        });
        return true;
      }

      if (message.type === 'UNIGNORE_ANOMALY') {
        ensureHydrated().then(function () {
          const tabId = Number(message.tabId);
          const tabSession = tabsSessionCache[String(tabId)] || null;
          const host = String(message.hostname || (tabSession && tabSession.hostname) || '__default__');
          if (ignoredByHostCache[host]) {
            if (message.unignoreAll) {
              if (message.route) {
                Object.keys(ignoredByHostCache[host]).forEach(function (k) {
                  const rule = ignoredByHostCache[host][k];
                  if (rule && rule.route === message.route) {
                    delete ignoredByHostCache[host][k];
                  }
                });
              } else {
                ignoredByHostCache[host] = {};
              }
            } else if (message.ignoreKey) {
              delete ignoredByHostCache[host][String(message.ignoreKey)];
            }
            persistIgnoredCache();
          }

          notifyTabUpdatedImmediate(tabId);
          sendResponse({
            ok: true,
            report: buildTabReport(tabSession, configCache, getHostIgnoredMap(host))
          });
        });
        return true;
      }

      if (message.type === 'UPDATE_CONFIG') {
        ensureHydrated().then(function () {
          configCache = sanitizeConfig(message.config);
          const saveObj = {};
          saveObj[CONFIG_STORAGE_KEY] = configCache;
          chrome.storage.local.set(saveObj, function () {});

          const tabId = Number(message.tabId);
          const tabSession = tabsSessionCache[String(tabId)] || null;
          const host = (tabSession && tabSession.hostname) || message.hostname || '';
          syncTabActionUi(tabId, host);
          refreshAllOpenTabsActionUi();

          sendResponse({
            ok: true,
            config: configCache,
            report: buildTabReport(tabSession, configCache, getHostIgnoredMap(host))
          });
        });
        return true;
      }

      if (message.type === 'CLEAR_TAB_DATA') {
        ensureHydrated().then(function () {
          const tabId = Number(message.tabId);
          const key = String(tabId);
          const prevHost = tabsSessionCache[key] ? tabsSessionCache[key].hostname : message.hostname || '';
          const prevOrigin = tabsSessionCache[key] ? tabsSessionCache[key].origin : '';
          tabsSessionCache[key] = {
            tabId: tabId,
            hostname: prevHost,
            origin: prevOrigin,
            routes: {}
          };
          scheduleSessionPersistAndNotify(tabId);
          sendResponse({
            ok: true,
            report: buildTabReport(tabsSessionCache[key], configCache, getHostIgnoredMap(prevHost))
          });
        });
        return true;
      }

      return false;
    });
  }

  // 暴露纯计算内核以便自动化测试直接校验
  globalThis.__API_AUDIT_CORE__ = {
    DEFAULT_CONFIG: DEFAULT_CONFIG,
    ACTIVE_ICON_PATHS: ACTIVE_ICON_PATHS,
    INACTIVE_ICON_PATHS: INACTIVE_ICON_PATHS,
    isDefaultLocalOrPrivateHost: isDefaultLocalOrPrivateHost,
    isHostMonitored: isHostMonitored,
    isIdSegment: isIdSegment,
    normalizeUrlKeys: normalizeUrlKeys,
    computeBurstMetrics: computeBurstMetrics,
    detectPollingCadence: detectPollingCadence,
    buildAnomalyIgnoreKey: buildAnomalyIgnoreKey,
    analyzeRouteRecords: analyzeRouteRecords,
    buildTabReport: buildTabReport
  };
})();
