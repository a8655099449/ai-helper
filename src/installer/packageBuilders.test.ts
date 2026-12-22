import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  buildCrx3Binary,
  buildDragDropExtensionZip,
  buildUnixOneClickScript,
  buildWindowsBatInstaller
} from './packageBuilders';

const EXT_DIR = path.resolve(process.cwd(), 'public/chrome-extension');
const FILE_NAMES = [
  'manifest.json',
  'inject.js',
  'bridge.js',
  'background.js',
  'sidepanel.html',
  'sidepanel.css',
  'sidepanel.js'
];

function loadRealFiles() {
  return FILE_NAMES.map((name) => ({
    name: `nested-folder/${name}`,
    content: fs.readFileSync(path.join(EXT_DIR, name), 'utf-8')
  }));
}

test('buildDragDropExtensionZip places manifest.json directly at ZIP root for Chrome drag-and-drop install', () => {
  const zip = buildDragDropExtensionZip(loadRealFiles());
  const dv = new DataView(zip.buffer);
  assert.equal(dv.getUint32(0, true), 0x04034b50);

  const firstNameLen = dv.getUint16(26, true);
  const firstName = new TextDecoder().decode(zip.slice(30, 30 + firstNameLen));
  assert.equal(firstName, 'manifest.json', 'First entry must be root-level manifest.json without subfolder');
});

test('buildCrx3Binary generates valid Cr24 v3 header, 32-char a-p Extension ID, and embedded ZIP', () => {
  const zipBytes = buildDragDropExtensionZip(loadRealFiles());
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }));
  const sha256 = new Uint8Array(crypto.createHash('sha256').update(spki).digest());

  const { crxBytes, extensionId } = buildCrx3Binary({
    zipBytes,
    publicKeySpkiDer: spki,
    publicKeySha256: sha256,
    signRsaSha256: (data) => new Uint8Array(crypto.sign('sha256', Buffer.from(data), privateKey))
  });

  assert.match(extensionId, /^[a-p]{32}$/);
  assert.equal(new TextDecoder().decode(crxBytes.slice(0, 4)), 'Cr24');

  const dv = new DataView(crxBytes.buffer);
  assert.equal(dv.getUint32(4, true), 3, 'CRX version must be 3');
  const headerLen = dv.getUint32(8, true);
  assert.ok(headerLen > 256, 'CRX3 protobuf header should contain key + signature');

  const zipStart = 12 + headerLen;
  assert.equal(dv.getUint32(zipStart, true), 0x04034b50, 'PKZIP payload must start right after CRX3 header');
  assert.equal(crxBytes.length, zipStart + zipBytes.length);
});

test('buildUnixOneClickScript extracts all 7 extension files byte-for-byte identically when executed in bash', () => {
  const files = loadRealFiles();
  const script = buildUnixOneClickScript(files);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'api-audit-installer-test-'));
  const scriptPath = path.join(tmpRoot, 'install.sh');
  const targetDir = path.join(tmpRoot, 'extracted');

  try {
    fs.writeFileSync(scriptPath, script, { mode: 0o755 });
    execFileSync('bash', [scriptPath], {
      env: {
        ...process.env,
        API_AUDIT_INSTALL_DIR: targetDir,
        SKIP_BROWSER_OPEN: '1'
      }
    });

    for (const name of FILE_NAMES) {
      const expected = fs.readFileSync(path.join(EXT_DIR, name), 'utf-8');
      const actual = fs.readFileSync(path.join(targetDir, name), 'utf-8');
      assert.equal(actual, expected, `${name} must extract byte-for-byte identically`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('buildWindowsBatInstaller keeps cmd.exe lines well under 8191 chars and embeds valid Base64 payloads', () => {
  const files = loadRealFiles();
  const bat = buildWindowsBatInstaller(files);
  const marker = '#__PS_PAYLOAD_BEGIN__';
  const lastIdx = bat.lastIndexOf(marker);
  assert.ok(lastIdx > 0);

  const cmdSectionLines = bat.slice(0, lastIdx).split('\r\n');
  for (const line of cmdSectionLines) {
    assert.ok(line.length < 400, 'Every cmd.exe batch line must be short to avoid 8191-char truncation');
  }

  for (const name of FILE_NAMES) {
    const expected = fs.readFileSync(path.join(EXT_DIR, name), 'utf-8');
    const regex = new RegExp(`"${name.replace('.', '\\.')}"\\s*=\\s*"([A-Za-z0-9+/=]+)"`);
    const match = bat.slice(lastIdx).match(regex);
    assert.ok(match, `Base64 payload for ${name} must exist in PowerShell section`);
    const decoded = Buffer.from(match[1], 'base64').toString('utf-8');
    assert.equal(decoded, expected, `Windows Base64 payload for ${name} must match original file`);
  }
});
