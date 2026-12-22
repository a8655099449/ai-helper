import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildCrx3Binary,
  buildDragDropExtensionZip,
  buildPowerShellInstaller,
  buildUnixOneClickScript,
  buildWindowsBatInstaller
} from './src/installer/packageBuilders.ts';
import type { ZipInputFile } from './src/utils/zipBuilder.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const EXT_TEXT_FILENAMES = [
  'manifest.json',
  'inject.js',
  'bridge.js',
  'background.js',
  'sidepanel.html',
  'sidepanel.css',
  'sidepanel.js'
];

const EXT_BINARY_ICON_FILENAMES = [
  'icon-16.png',
  'icon-32.png',
  'icon-48.png',
  'icon-128.png',
  'icon-inactive-16.png',
  'icon-inactive-32.png',
  'icon-inactive-48.png',
  'icon-inactive-128.png'
];

// 生成服务端持久 RSA-2048 密钥对，用于实时构建标准签名 CRX3 安装包与固定 Extension ID
const crxKeyPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicKeySpkiDer = new Uint8Array(
  crxKeyPair.publicKey.export({ type: 'spki', format: 'der' })
);
const publicKeySha256 = new Uint8Array(
  crypto.createHash('sha256').update(publicKeySpkiDer).digest()
);

function loadExtensionBundleArtifacts() {
  const extDir = path.join(__dirname, 'public', 'chrome-extension');
  const textFiles: ZipInputFile[] = EXT_TEXT_FILENAMES.map((name) => ({
    name,
    content: fs.readFileSync(path.join(extDir, name), 'utf-8')
  }));
  const iconFiles: ZipInputFile[] = EXT_BINARY_ICON_FILENAMES.map((name) => ({
    name,
    content: new Uint8Array(fs.readFileSync(path.join(extDir, name)))
  }));
  const files: ZipInputFile[] = [...textFiles, ...iconFiles];

  const zipBytes = buildDragDropExtensionZip(files);
  const { crxBytes, extensionId } = buildCrx3Binary({
    zipBytes,
    publicKeySpkiDer,
    publicKeySha256,
    signRsaSha256: (dataToSign) =>
      new Uint8Array(crypto.sign('sha256', Buffer.from(dataToSign), crxKeyPair.privateKey))
  });
  const unixScript = buildUnixOneClickScript(files);
  const psScript = buildPowerShellInstaller(files);
  const winBat = buildWindowsBatInstaller(files);

  return { files, zipBytes, crxBytes, extensionId, unixScript, psScript, winBat };
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));

  // ==================== 一键安装包与自动化脚本分发接口 ====================
  app.get('/api/installer/meta', (_req, res) => {
    const bundle = loadExtensionBundleArtifacts();
    res.json({
      version: '1.1.0',
      extensionId: bundle.extensionId,
      fileCount: bundle.files.length,
      zipSizeBytes: bundle.zipBytes.byteLength,
      crxSizeBytes: bundle.crxBytes.byteLength,
      batSizeBytes: Buffer.byteLength(bundle.winBat, 'utf-8'),
      commandSizeBytes: Buffer.byteLength(bundle.unixScript, 'utf-8')
    });
  });

  app.get('/api/installer/zip', (_req, res) => {
    const { zipBytes } = loadExtensionBundleArtifacts();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="api-health-audit-v1.1.0.zip"');
    res.send(Buffer.from(zipBytes));
  });

  app.get('/api/installer/crx', (_req, res) => {
    const { crxBytes } = loadExtensionBundleArtifacts();
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="api-health-audit-v1.1.0.crx"');
    res.send(Buffer.from(crxBytes));
  });

  app.get('/api/installer/win-bat', (_req, res) => {
    const { winBat } = loadExtensionBundleArtifacts();
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="install-api-health-audit.bat"');
    res.send(Buffer.from(winBat, 'utf-8'));
  });

  app.get('/api/installer/mac-command', (_req, res) => {
    const { unixScript } = loadExtensionBundleArtifacts();
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="install-api-health-audit.command"');
    res.send(Buffer.from(unixScript, 'utf-8'));
  });

  app.get('/api/installer/sh', (_req, res) => {
    const { unixScript } = loadExtensionBundleArtifacts();
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(unixScript);
  });

  app.get('/api/installer/ps1', (_req, res) => {
    const { psScript } = loadExtensionBundleArtifacts();
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(psScript);
  });

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  app.get('/api/v1/user/profile', async (req, res) => {
    await sleep(22);
    res.json({
      code: 0,
      data: {
        uid: 'u_90812',
        name: 'Linus Chen',
        role: String(req.query.role || 'developer'),
        tenant: String(req.query.tenant || 'core-platform')
      }
    });
  });

  app.get('/api/v1/orders', async (_req, res) => {
    await sleep(28);
    res.json({
      code: 0,
      data: {
        total: 6,
        list: [10201, 10202, 10203, 10204, 10205, 10206]
      }
    });
  });

  app.get('/api/v1/orders/:orderId', async (req, res) => {
    await sleep(18 + (Number(req.params.orderId) % 25));
    res.json({
      code: 0,
      data: {
        orderId: req.params.orderId,
        include: req.query.include || 'summary',
        amount: 29900,
        status: 'PAID'
      }
    });
  });

  app.post('/api/v1/sku/detail', async (req, res) => {
    await sleep(24);
    res.json({
      code: 0,
      data: {
        skuId: req.body?.skuId || 'SKU-UNKNOWN',
        warehouse: req.body?.warehouse || 'CN-EAST-1',
        stock: 142
      }
    });
  });

  app.get('/api/v1/notifications/unread', async (_req, res) => {
    await sleep(16);
    res.json({
      code: 0,
      data: {
        unreadCount: 3,
        checkedAt: Date.now()
      }
    });
  });

  app.get('/api/v1/audit/item/:uuid', async (req, res) => {
    await sleep(20);
    res.json({
      code: 0,
      data: {
        uuid: req.params.uuid,
        verified: true
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
