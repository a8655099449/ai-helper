/**
 * inject.js — 页面主世界（MAIN World）无侵入请求采集、SPA 路由与页面标题感知脚本
 * 运行时机：document_start
 * 安全约束：严禁访问任何扩展特权 API，仅通过 window.postMessage 发送带专属标识的数据。
 */
(function () {
  'use strict';

  try {
    if (window.__API_AUDIT_MAIN_HOOKED__) {
      return;
    }
    Object.defineProperty(window, '__API_AUDIT_MAIN_HOOKED__', {
      value: true,
      writable: false,
      enumerable: false,
      configurable: false
    });
  } catch (_err) {
    return;
  }

  const MSG_SOURCE = '__API_AUDIT_EXT__';
  const BODY_MAX_LENGTH = 500;
  const TITLE_MAX_LENGTH = 120;
  const STATIC_EXT_REGEX = /\.(?:js|mjs|cjs|css|png|jpg|jpeg|gif|webp|avif|svg|woff|woff2|ttf|otf|ico|map)$/i;
  const DEV_NOISE_TOKENS = [
    '/@vite',
    'sockjs-node',
    'hot-update',
    '__vite_ping',
    '/@react-refresh',
    '/chrome-extension/'
  ];
  const XHR_META_KEY = Symbol('__api_audit_xhr_meta__');

  function getLogicalRoute() {
    try {
      const pathname = window.location.pathname || '/';
      const rawHash = window.location.hash || '';
      const hashRoute = rawHash.startsWith('#/') ? rawHash.split('?')[0] : '';
      return pathname + hashRoute;
    } catch (_err) {
      return '/';
    }
  }

  function getPageTitle() {
    try {
      const raw = document && typeof document.title === 'string' ? document.title.trim() : '';
      return raw ? raw.slice(0, TITLE_MAX_LENGTH) : '';
    } catch (_err) {
      return '';
    }
  }

  function emitToIsolatedWorld(type, payload) {
    try {
      window.postMessage(
        {
          source: MSG_SOURCE,
          type: type,
          payload: payload
        },
        '*'
      );
    } catch (_err) {
      // 忽略任何跨域或序列化异常，绝不干扰宿主页面
    }
  }

  let lastKnownRoute = getLogicalRoute();
  let lastKnownTitle = getPageTitle();
  let titleSyncTimer = null;

  function notifyRouteVisit(force) {
    try {
      const currentRoute = getLogicalRoute();
      const currentTitle = getPageTitle();
      if (!force && currentRoute === lastKnownRoute && currentTitle === lastKnownTitle) {
        return;
      }
      lastKnownRoute = currentRoute;
      if (currentTitle) {
        lastKnownTitle = currentTitle;
      }
      emitToIsolatedWorld('ROUTE_VISIT', {
        route: currentRoute,
        pageTitle: currentTitle,
        href: window.location.href,
        timestamp: Date.now()
      });
    } catch (_err) {}
  }

  function scheduleAsyncTitleCheck() {
    try {
      if (titleSyncTimer) {
        clearTimeout(titleSyncTimer);
      }
      titleSyncTimer = setTimeout(function () {
        titleSyncTimer = null;
        notifyRouteVisit(false);
      }, 100);
    } catch (_err) {}
  }

  // 1. SPA 路由与页面 Title 动态变更感知（pushState / replaceState / popstate / hashchange / MutationObserver）
  try {
    const origPushState = window.history.pushState;
    const origReplaceState = window.history.replaceState;

    if (typeof origPushState === 'function') {
      window.history.pushState = function () {
        const result = origPushState.apply(this, arguments);
        try {
          notifyRouteVisit(false);
          scheduleAsyncTitleCheck();
        } catch (_err) {}
        return result;
      };
    }

    if (typeof origReplaceState === 'function') {
      window.history.replaceState = function () {
        const result = origReplaceState.apply(this, arguments);
        try {
          notifyRouteVisit(false);
          scheduleAsyncTitleCheck();
        } catch (_err) {}
        return result;
      };
    }

    window.addEventListener(
      'popstate',
      function () {
        notifyRouteVisit(false);
        scheduleAsyncTitleCheck();
      },
      true
    );

    window.addEventListener(
      'hashchange',
      function () {
        notifyRouteVisit(false);
        scheduleAsyncTitleCheck();
      },
      true
    );

    const observeDocumentTitle = function () {
      try {
        notifyRouteVisit(false);
        if (typeof MutationObserver === 'undefined' || !document.head) return;
        const observer = new MutationObserver(function () {
          scheduleAsyncTitleCheck();
        });
        observer.observe(document.head, {
          subtree: true,
          childList: true,
          characterData: true
        });
      } catch (_err) {}
    };

    if (document.readyState === 'loading') {
      window.addEventListener('DOMContentLoaded', observeDocumentTitle, { once: true });
    } else {
      observeDocumentTitle();
    }
    window.addEventListener('load', function () {
      notifyRouteVisit(false);
    }, { once: true });

    notifyRouteVisit(true);
  } catch (_err) {}

  // 2. URL 解析与静态资源 / 开发噪音过滤
  function resolveFullUrl(rawInput) {
    try {
      if (!rawInput) return '';
      if (typeof rawInput === 'string') {
        return new URL(rawInput, window.location.href).href;
      }
      if (typeof URL !== 'undefined' && rawInput instanceof URL) {
        return rawInput.href;
      }
      if (typeof Request !== 'undefined' && rawInput instanceof Request) {
        return new URL(rawInput.url, window.location.href).href;
      }
      if (typeof rawInput === 'object' && typeof rawInput.url === 'string') {
        return new URL(rawInput.url, window.location.href).href;
      }
      return new URL(String(rawInput), window.location.href).href;
    } catch (_err) {
      return '';
    }
  }

  function shouldIgnoreRequest(fullUrl) {
    try {
      if (!fullUrl) return true;
      const parsed = new URL(fullUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return true;
      }
      const lowerHref = fullUrl.toLowerCase();
      for (let i = 0; i < DEV_NOISE_TOKENS.length; i++) {
        if (lowerHref.includes(DEV_NOISE_TOKENS[i])) {
          return true;
        }
      }
      const pathname = parsed.pathname || '';
      if (STATIC_EXT_REGEX.test(pathname)) {
        return true;
      }
      return false;
    } catch (_err) {
      return true;
    }
  }

  // 3. 非阻塞请求体摘要序列化
  function truncateText(str) {
    if (!str) return '';
    return str.length > BODY_MAX_LENGTH ? str.slice(0, BODY_MAX_LENGTH) : str;
  }

  function summarizeBodySync(body) {
    try {
      if (body === undefined || body === null) {
        return '';
      }
      if (typeof body === 'string') {
        return truncateText(body);
      }
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        return '[FormData]';
      }
      if (typeof File !== 'undefined' && body instanceof File) {
        return '[File]';
      }
      if (typeof Blob !== 'undefined' && body instanceof Blob) {
        return '[Blob]';
      }
      if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
        return truncateText(body.toString());
      }
      if (
        typeof ArrayBuffer !== 'undefined' &&
        (body instanceof ArrayBuffer || ArrayBuffer.isView(body))
      ) {
        return '[ArrayBuffer]';
      }
      if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
        return '[ReadableStream]';
      }
      if (typeof body === 'object') {
        return truncateText(JSON.stringify(body));
      }
      return truncateText(String(body));
    } catch (_err) {
      return '[UnserializableBody]';
    }
  }

  // 4. 轻量业务调用栈提取（剔除 Hook 自身帧，保留前 4 行）
  function captureBusinessStack() {
    try {
      const err = new Error();
      if (!err.stack || typeof err.stack !== 'string') {
        return [];
      }
      const lines = err.stack.split('\n');
      const frames = [];
      for (let i = 1; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (!trimmed) continue;
        if (
          trimmed.includes('inject.js') ||
          trimmed.includes('captureBusinessStack') ||
          trimmed.includes('__apiAudit')
        ) {
          continue;
        }
        frames.push(trimmed.replace(/^at\s+/, ''));
        if (frames.length >= 4) {
          break;
        }
      }
      return frames;
    } catch (_err) {
      return [];
    }
  }

  // 5. 无侵入劫持 window.fetch
  try {
    const originalFetch = window.fetch;
    if (typeof originalFetch === 'function') {
      window.fetch = function __apiAuditFetch(input, init) {
        let meta = null;
        let asyncCloneBodyPromise = null;

        try {
          const fullUrl = resolveFullUrl(input);
          if (fullUrl && !shouldIgnoreRequest(fullUrl)) {
            let method = 'GET';
            if (init && init.method) {
              method = String(init.method).toUpperCase();
            } else if (typeof Request !== 'undefined' && input instanceof Request && input.method) {
              method = String(input.method).toUpperCase();
            }

            let bodySummary = '';
            if (init && init.body !== undefined) {
              bodySummary = summarizeBodySync(init.body);
            } else if (
              typeof Request !== 'undefined' &&
              input instanceof Request &&
              method !== 'GET' &&
              method !== 'HEAD' &&
              !input.bodyUsed
            ) {
              try {
                const contentType = (input.headers && input.headers.get('content-type')) || '';
                if (contentType.includes('multipart/form-data')) {
                  bodySummary = '[FormData]';
                } else if (contentType.includes('octet-stream')) {
                  bodySummary = '[Blob]';
                } else {
                  const clonedReq = input.clone();
                  asyncCloneBodyPromise = clonedReq
                    .text()
                    .then(function (txt) {
                      return truncateText(txt);
                    })
                    .catch(function () {
                      return '';
                    });
                }
              } catch (_cloneErr) {
                bodySummary = '';
              }
            }

            meta = {
              transport: 'fetch',
              method: method,
              url: fullUrl,
              bodySummary: bodySummary,
              route: getLogicalRoute(),
              pageTitle: getPageTitle(),
              timestamp: Date.now(),
              perfStart: typeof performance !== 'undefined' ? performance.now() : Date.now(),
              stack: captureBusinessStack()
            };
          }
        } catch (_preErr) {
          meta = null;
        }

        // 立即执行原生 fetch，绝不阻塞或包裹篡改返回 Promise 引用
        const responsePromise = originalFetch.apply(this, arguments);

        if (meta && responsePromise && typeof responsePromise.then === 'function') {
          try {
            const finalizeRecord = function (statusCode) {
              try {
                const endPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
                const duration = Math.max(0, Math.round(endPerf - meta.perfStart));
                const latestTitle = meta.pageTitle || getPageTitle();
                const sendPayload = function (finalBody) {
                  emitToIsolatedWorld('API_CALL', {
                    transport: meta.transport,
                    method: meta.method,
                    url: meta.url,
                    bodySummary: finalBody,
                    route: meta.route,
                    pageTitle: latestTitle,
                    timestamp: meta.timestamp,
                    status: statusCode,
                    duration: duration,
                    stack: meta.stack
                  });
                };

                if (asyncCloneBodyPromise) {
                  let settled = false;
                  const timer = setTimeout(function () {
                    if (!settled) {
                      settled = true;
                      sendPayload(meta.bodySummary);
                    }
                  }, 60);
                  asyncCloneBodyPromise.then(function (clonedText) {
                    if (!settled) {
                      settled = true;
                      clearTimeout(timer);
                      sendPayload(clonedText || meta.bodySummary);
                    }
                  });
                } else {
                  sendPayload(meta.bodySummary);
                }
              } catch (_finErr) {}
            };

            responsePromise.then(
              function (response) {
                finalizeRecord(response && typeof response.status === 'number' ? response.status : 200);
              },
              function () {
                finalizeRecord(0);
              }
            );
          } catch (_attachErr) {}
        }

        return responsePromise;
      };
    }
  } catch (_err) {}

  // 6. 无侵入劫持 XMLHttpRequest.prototype.open & send
  try {
    const XHRProto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
    if (XHRProto) {
      const originalOpen = XHRProto.open;
      const originalSend = XHRProto.send;

      if (typeof originalOpen === 'function' && typeof originalSend === 'function') {
        XHRProto.open = function __apiAuditXhrOpen(method, url) {
          try {
            this[XHR_META_KEY] = {
              method: String(method || 'GET').toUpperCase(),
              rawUrl: url
            };
          } catch (_err) {}
          return originalOpen.apply(this, arguments);
        };

        XHRProto.send = function __apiAuditXhrSend(body) {
          try {
            const openMeta = this[XHR_META_KEY];
            if (openMeta) {
              const fullUrl = resolveFullUrl(openMeta.rawUrl);
              if (fullUrl && !shouldIgnoreRequest(fullUrl)) {
                const startTimestamp = Date.now();
                const perfStart = typeof performance !== 'undefined' ? performance.now() : startTimestamp;
                const routeAtSend = getLogicalRoute();
                const titleAtSend = getPageTitle();
                const bodySummary = summarizeBodySync(body);
                const stack = captureBusinessStack();
                const xhrInstance = this;

                xhrInstance.addEventListener(
                  'loadend',
                  function () {
                    try {
                      const endPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
                      const duration = Math.max(0, Math.round(endPerf - perfStart));
                      let status = 0;
                      try {
                        status = typeof xhrInstance.status === 'number' ? xhrInstance.status : 0;
                      } catch (_sErr) {
                        status = 0;
                      }

                      emitToIsolatedWorld('API_CALL', {
                        transport: 'xhr',
                        method: openMeta.method,
                        url: fullUrl,
                        bodySummary: bodySummary,
                        route: routeAtSend,
                        pageTitle: titleAtSend || getPageTitle(),
                        timestamp: startTimestamp,
                        status: status,
                        duration: duration,
                        stack: stack
                      });
                    } catch (_endErr) {}
                  },
                  { once: true }
                );
              }
            }
          } catch (_err) {}
          return originalSend.apply(this, arguments);
        };
      }
    }
  } catch (_err) {}
})();
