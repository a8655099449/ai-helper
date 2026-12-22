/**
 * bridge.js — 隔离世界（ISOLATED World）消息桥接与域名监控白名单守卫
 * 运行时机：document_start
 * 职责：监听主世界 postMessage，校验当前站点是否开启监控后转发给 background.js
 */
(function () {
  'use strict';

  const MSG_SOURCE = '__API_AUDIT_EXT__';
  const MAX_EARLY_BUFFER = 200;
  const currentHost = (window.location && window.location.hostname) || '';
  const currentOrigin = (window.location && window.location.origin) || '';

  function isDefaultLocalOrPrivateHost(hostname) {
    if (!hostname) return false;
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') {
      return true;
    }
    if (/^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host)) {
      return true;
    }
    if (/^10\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host)) {
      return true;
    }
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) {
      return true;
    }
    if (/^172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) {
      return true;
    }
    return false;
  }

  let configReady = false;
  let monitoringEnabled = isDefaultLocalOrPrivateHost(currentHost);
  let earlyQueue = [];

  function computeMonitoringState(domainOverrides) {
    if (
      domainOverrides &&
      typeof domainOverrides === 'object' &&
      Object.prototype.hasOwnProperty.call(domainOverrides, currentHost)
    ) {
      return Boolean(domainOverrides[currentHost]);
    }
    return isDefaultLocalOrPrivateHost(currentHost);
  }

  function forwardToBackground(eventType, payload) {
    try {
      if (!chrome || !chrome.runtime || !chrome.runtime.id) {
        return;
      }
      chrome.runtime
        .sendMessage({
          type: 'AUDIT_INGEST',
          eventType: eventType,
          payload: payload,
          hostname: currentHost,
          origin: currentOrigin
        })
        .catch(function () {
          // Service Worker 唤醒或扩展重载期间忽略瞬态通道错误
        });
    } catch (_err) {}
  }

  // 初始化读取站点白名单覆盖配置，防止 document_start 阶段丢失首屏请求
  try {
    chrome.storage.local.get(['domainOverrides'], function (res) {
      if (chrome.runtime.lastError) {
        configReady = true;
      } else {
        monitoringEnabled = computeMonitoringState(res && res.domainOverrides);
        configReady = true;
      }

      if (monitoringEnabled && earlyQueue.length > 0) {
        for (let i = 0; i < earlyQueue.length; i++) {
          forwardToBackground(earlyQueue[i].type, earlyQueue[i].payload);
        }
      }
      earlyQueue = [];
    });

    chrome.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName === 'local' && changes.domainOverrides) {
        monitoringEnabled = computeMonitoringState(changes.domainOverrides.newValue);
      }
    });
  } catch (_err) {
    configReady = true;
  }

  window.addEventListener(
    'message',
    function (event) {
      try {
        if (event.source !== window) return;
        const data = event.data;
        if (!data || typeof data !== 'object' || data.source !== MSG_SOURCE) {
          return;
        }
        if (data.type !== 'API_CALL' && data.type !== 'ROUTE_VISIT') {
          return;
        }

        if (!configReady) {
          if (earlyQueue.length < MAX_EARLY_BUFFER) {
            earlyQueue.push({ type: data.type, payload: data.payload });
          }
          return;
        }

        if (!monitoringEnabled) {
          return;
        }

        forwardToBackground(data.type, data.payload);
      } catch (_err) {}
    },
    false
  );
})();
