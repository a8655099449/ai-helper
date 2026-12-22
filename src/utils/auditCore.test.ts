import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createZipArchive, crc32 } from './zipBuilder';

const EXT_DIR = path.resolve(process.cwd(), 'public/chrome-extension');

function loadBackgroundCore() {
  const code = fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf-8');
  const sandbox: Record<string, unknown> = {
    console,
    URL,
    Set,
    Map,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Promise,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.__API_AUDIT_CORE__ as {
    isDefaultLocalOrPrivateHost: (h: string) => boolean;
    isIdSegment: (s: string) => boolean;
    normalizeUrlKeys: (method: string, url: string, body?: string) => {
      method: string;
      fingerprint: string;
      pattern: string;
      normalizedPathname: string;
      normalizedQuery: string;
    };
    analyzeRouteRecords: (
      routeEntry: { route: string; firstVisitedAt: number; lastVisitedAt: number; records: unknown[] },
      cfg?: Record<string, number>
    ) => {
      totalRequests: number;
      duplicateCount: number;
      stormCount: number;
      anomalies: Array<{
        kind: string;
        isBurst?: boolean;
        isCumulative?: boolean;
        isPolling?: boolean;
        uniqueFingerprints: number;
        totalCalls: number;
        pattern: string;
      }>;
    };
  };
}

test('manifest.json strictly enforces MV3 MAIN and ISOLATED document_start layering', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf-8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.side_panel?.default_path, 'sidepanel.html');
  assert.equal(manifest.background?.service_worker, 'background.js');

  const mainScript = manifest.content_scripts.find((c: { js: string[] }) => c.js.includes('inject.js'));
  const isolatedScript = manifest.content_scripts.find((c: { js: string[] }) => c.js.includes('bridge.js'));

  assert.ok(mainScript, 'inject.js content script must exist');
  assert.equal(mainScript.world, 'MAIN');
  assert.equal(mainScript.run_at, 'document_start');

  assert.ok(isolatedScript, 'bridge.js content script must exist');
  assert.equal(isolatedScript.world, 'ISOLATED');
  assert.equal(isolatedScript.run_at, 'document_start');
});

test('inject.js never calls chrome.* APIs and posts __API_AUDIT_EXT__ messages', () => {
  const injectSource = fs.readFileSync(path.join(EXT_DIR, 'inject.js'), 'utf-8');
  assert.equal(/\bchrome\s*\./.test(injectSource), false, 'inject.js must NEVER reference chrome.*');
  assert.equal(injectSource.includes('__API_AUDIT_EXT__'), true);
  assert.equal(injectSource.includes('window.postMessage'), true);
});

test('localhost and RFC1918 private IPs default to monitored while external hosts do not', () => {
  const core = loadBackgroundCore();
  assert.equal(core.isDefaultLocalOrPrivateHost('localhost'), true);
  assert.equal(core.isDefaultLocalOrPrivateHost('127.0.0.1'), true);
  assert.equal(core.isDefaultLocalOrPrivateHost('10.12.0.5'), true);
  assert.equal(core.isDefaultLocalOrPrivateHost('172.16.10.2'), true);
  assert.equal(core.isDefaultLocalOrPrivateHost('172.31.255.9'), true);
  assert.equal(core.isDefaultLocalOrPrivateHost('192.168.1.100'), true);

  assert.equal(core.isDefaultLocalOrPrivateHost('172.32.0.1'), false);
  assert.equal(core.isDefaultLocalOrPrivateHost('8.8.8.8'), false);
  assert.equal(core.isDefaultLocalOrPrivateHost('app.production.com'), false);
});

test('normalizeUrlKeys computes exact sorted fingerprint and normalized :id pattern', () => {
  const core = loadBackgroundCore();

  const k1 = core.normalizeUrlKeys('get', 'https://example.com/api/v1/orders/10245?tab=1&id=101', '');
  const k2 = core.normalizeUrlKeys('GET', 'https://example.com/api/v1/orders/10245?id=101&tab=1', '');

  assert.equal(k1.fingerprint, k2.fingerprint);
  assert.equal(k1.pattern, 'GET /api/v1/orders/:id?id=*&tab=*');

  // UUID, 24-char hex ObjectId, mixed 16+ char ID, and long semantic route preservation
  const uuidNorm = core.normalizeUrlKeys(
    'GET',
    'https://example.com/api/user-organization-settings/550e8400-e29b-41d4-a716-446655440000/507f1f77bcf86cd799439011/ord_20261221_8a9b7c6d'
  );
  assert.equal(uuidNorm.pattern, 'GET /api/user-organization-settings/:id/:id/:id');
});

test('analyzeRouteRecords detects burst duplicate, polling duplicate, and GET/POST N+1 storms', () => {
  const core = loadBackgroundCore();

  const makeRec = (method: string, url: string, body: string, ts: number) => {
    const norm = core.normalizeUrlKeys(method, url, body);
    return {
      id: `${ts}-${Math.random()}`,
      transport: 'fetch',
      method: norm.method,
      url,
      pathname: '/api',
      sortedFullQuery: '',
      pathWithQuery: url.replace('https://example.com', ''),
      cleanBody: body,
      fingerprint: norm.fingerprint,
      pattern: norm.pattern,
      route: '/orders',
      timestamp: ts,
      status: 200,
      duration: 25,
      stack: ['OrderPage.load (OrderPage.js:42:11)']
    };
  };

  const records = [
    // 1. Burst duplicate (2 calls within 300ms)
    makeRec('GET', 'https://example.com/api/user/profile?role=admin', '', 1000),
    makeRec('GET', 'https://example.com/api/user/profile?role=admin', '', 1300),

    // 2. Cumulative duplicate with steady ~2100ms polling cadence (±15% within >= 2s)
    makeRec('GET', 'https://example.com/api/notifications/unread', '', 10000),
    makeRec('GET', 'https://example.com/api/notifications/unread', '', 12100),
    makeRec('GET', 'https://example.com/api/notifications/unread', '', 14250),

    // 3. POST N+1 Detail Storm (5 distinct POST bodies under same pattern)
    makeRec('POST', 'https://example.com/api/sku/detail', '{"skuId":1}', 20000),
    makeRec('POST', 'https://example.com/api/sku/detail', '{"skuId":2}', 20010),
    makeRec('POST', 'https://example.com/api/sku/detail', '{"skuId":3}', 20020),
    makeRec('POST', 'https://example.com/api/sku/detail', '{"skuId":4}', 20030),
    makeRec('POST', 'https://example.com/api/sku/detail', '{"skuId":5}', 20040)
  ];

  const report = core.analyzeRouteRecords({
    route: '/orders',
    firstVisitedAt: 1000,
    lastVisitedAt: 20040,
    records
  });

  assert.equal(report.totalRequests, 10);
  assert.equal(report.duplicateCount, 2);
  assert.equal(report.stormCount, 1);

  const storm = report.anomalies.find((a) => a.kind === 'DETAIL_STORM');
  assert.ok(storm);
  assert.equal(storm.uniqueFingerprints, 5);
  assert.equal(storm.pattern, 'POST /api/sku/detail');

  const pollingDup = report.anomalies.find(
    (a) => a.kind === 'DUPLICATE' && a.pattern === 'GET /api/notifications/unread'
  );
  assert.ok(pollingDup);
  assert.equal(pollingDup.isCumulative, true);
  assert.equal(pollingDup.isPolling, true);

  // Increasing stormThreshold to 8 suppresses the 5-item N+1 storm
  const highThresholdReport = core.analyzeRouteRecords(
    {
      route: '/orders',
      firstVisitedAt: 1000,
      lastVisitedAt: 20040,
      records
    },
    { stormThreshold: 8 }
  );
  assert.equal(highThresholdReport.stormCount, 0);
});

test('createZipArchive generates valid PKZIP binary headers and CRC32 checksums', () => {
  const sample = 'hello mv3 extension';
  const archive = createZipArchive([{ name: 'manifest.json', content: sample }]);
  const view = new DataView(archive.buffer);

  assert.equal(view.getUint32(0, true), 0x04034b50, 'Local file header magic');
  assert.equal(
    view.getUint32(14, true),
    crc32(new TextEncoder().encode(sample)),
    'CRC32 matches content'
  );
  assert.equal(
    view.getUint32(archive.length - 22, true),
    0x06054b50,
    'EOCD record magic at end of archive'
  );
});
