import { createZipArchive, type ZipInputFile } from '../utils/zipBuilder.ts';

/**
 * 构建支持直接拖入 chrome://extensions 免解压安装的根目录结构 ZIP 包
 * 关键约束：manifest.json 必须位于归档根目录（不能嵌套子文件夹），Chrome 内置 ZipFileInstaller 才能直接识别安装
 */
export function buildDragDropExtensionZip(files: ZipInputFile[]): Uint8Array<ArrayBuffer> {
  const rootFiles = files.map((f) => ({
    name: f.name.replace(/^[^/]+\//, ''),
    content: f.content
  }));
  return createZipArchive(rootFiles);
}

/**
 * Protobuf Varint 编码辅助函数（用于构建标准 Chromium CRX3 文件头）
 */
function encodeVarint(value: number): Uint8Array {
  const bytes: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return new Uint8Array(bytes);
}

function encodeLengthDelimitedField(fieldNumber: number, payload: Uint8Array): Uint8Array {
  const tag = encodeVarint((fieldNumber << 3) | 2);
  const len = encodeVarint(payload.length);
  const out = new Uint8Array(tag.length + len.length + payload.length);
  out.set(tag, 0);
  out.set(len, tag.length);
  out.set(payload, tag.length + len.length);
  return out;
}

function concatBytes(arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const arr of arrays) total += arr.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

/**
 * 根据公钥 SPKI DER 的 SHA-256 前 16 字节计算标准 32 位 Chrome Extension ID (a-p 编码)
 */
export function computeChromeExtensionId(spkiSha256: Uint8Array): string {
  const alphabet = 'abcdefghijklmnop';
  let id = '';
  for (let i = 0; i < 16; i++) {
    const byte = spkiSha256[i];
    id += alphabet[(byte >> 4) & 0x0f];
    id += alphabet[byte & 0x0f];
  }
  return id;
}

/**
 * 构建符合 Chromium crx3.proto 规范的标准 CRX3 签名安装包 (.crx)
 */
export function buildCrx3Binary(params: {
  zipBytes: Uint8Array;
  publicKeySpkiDer: Uint8Array;
  publicKeySha256: Uint8Array;
  signRsaSha256: (dataToSign: Uint8Array) => Uint8Array;
}): { crxBytes: Uint8Array<ArrayBuffer>; extensionId: string } {
  const { zipBytes, publicKeySpkiDer, publicKeySha256, signRsaSha256 } = params;
  const crxIdBytes = publicKeySha256.slice(0, 16);
  const extensionId = computeChromeExtensionId(publicKeySha256);

  // SignedData { bytes crx_id = 1; }
  const signedHeaderData = encodeLengthDelimitedField(1, crxIdBytes);

  // 待签名原文: "CRX3 SignedData\x00" + uint32_le(signedHeaderData.length) + signedHeaderData + zipBytes
  const prefix = new TextEncoder().encode('CRX3 SignedData\x00');
  const signedHeaderLenBuf = new Uint8Array(4);
  new DataView(signedHeaderLenBuf.buffer).setUint32(0, signedHeaderData.length, true);

  const toSign = concatBytes([prefix, signedHeaderLenBuf, signedHeaderData, zipBytes]);
  const signature = signRsaSha256(toSign);

  // AsymmetricKeyProof { bytes public_key = 1; bytes signature = 2; }
  const proofMsg = concatBytes([
    encodeLengthDelimitedField(1, publicKeySpkiDer),
    encodeLengthDelimitedField(2, signature)
  ]);

  // CrxFileHeader { repeated AsymmetricKeyProof sha256_with_rsa = 2; bytes signed_header_data = 10000; }
  const crxFileHeader = concatBytes([
    encodeLengthDelimitedField(2, proofMsg),
    encodeLengthDelimitedField(10000, signedHeaderData)
  ]);

  // CRX3 头部: Magic "Cr24" (4B) + Version 3 (4B LE) + HeaderSize (4B LE) + CrxFileHeader + ZIP
  const preamble = new Uint8Array(12);
  preamble.set([0x43, 0x72, 0x32, 0x34], 0); // "Cr24"
  const pv = new DataView(preamble.buffer);
  pv.setUint32(4, 3, true); // CRX3 version = 3
  pv.setUint32(8, crxFileHeader.length, true);

  return {
    crxBytes: concatBytes([preamble, crxFileHeader, zipBytes]),
    extensionId
  };
}

function toBase64Utf8(content: string): string {
  const bytes = new TextEncoder().encode(content);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * 构建 macOS / Linux 单文件自释放一键安装脚本 (.command / .sh)
 * 自动释放全部 7 个扩展源码至 ~/.api-health-audit-ext，复制路径到剪贴板并打开 chrome://extensions
 */
export function buildUnixOneClickScript(files: ZipInputFile[]): string {
  const lines: string[] = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    'TARGET_DIR="${API_AUDIT_INSTALL_DIR:-$HOME/.api-health-audit-ext}"',
    'mkdir -p "$TARGET_DIR"',
    '',
    'decode_b64() {',
    '  if base64 --help 2>&1 | grep -q -- "--decode"; then',
    '    base64 --decode',
    '  else',
    '    base64 -D',
    '  fi',
    '}',
    ''
  ];

  for (const f of files) {
    const cleanName = f.name.replace(/^[^/]+\//, '');
    const b64 = toBase64Utf8(f.content);
    lines.push(`cat << 'EOF_B64' | decode_b64 > "$TARGET_DIR/${cleanName}"`);
    lines.push(b64);
    lines.push('EOF_B64');
    lines.push('');
  }

  lines.push(
    'echo "========================================================"',
    'echo " [OK] 前端接口健康度巡检插件已自动部署至固定目录："',
    'echo "      $TARGET_DIR"',
    'echo "========================================================"',
    '',
    'if [ "${SKIP_BROWSER_OPEN:-0}" = "1" ]; then',
    '  exit 0',
    'fi',
    '',
    '# 自动将安装目录路径复制到系统剪贴板',
    'if command -v pbcopy >/dev/null 2>&1; then',
    '  printf "%s" "$TARGET_DIR" | pbcopy',
    '  echo " -> 安装路径已自动复制到剪贴板 (Cmd+V 可直接粘贴)"',
    'elif command -v wl-copy >/dev/null 2>&1; then',
    '  printf "%s" "$TARGET_DIR" | wl-copy',
    'elif command -v xclip >/dev/null 2>&1; then',
    '  printf "%s" "$TARGET_DIR" | xclip -selection clipboard',
    'fi',
    '',
    'echo " -> 请在即将打开的 Chrome 扩展页点击【加载已解压的扩展程序】并粘贴/选择上述目录。"',
    'if [ "$(uname -s)" = "Darwin" ]; then',
    '  open -a "Google Chrome" "chrome://extensions/" >/dev/null 2>&1 || open "$TARGET_DIR" >/dev/null 2>&1 || true',
    '  open "$TARGET_DIR" >/dev/null 2>&1 || true',
    'elif command -v google-chrome >/dev/null 2>&1; then',
    '  google-chrome "chrome://extensions/" >/dev/null 2>&1 &',
    'elif command -v chromium >/dev/null 2>&1; then',
    '  chromium "chrome://extensions/" >/dev/null 2>&1 &',
    'fi'
  );

  return lines.join('\n') + '\n';
}

/**
 * 构建 Windows PowerShell 一键自动释放安装脚本 (.ps1)
 */
export function buildPowerShellInstaller(files: ZipInputFile[]): string {
  const entries = files.map((f) => ({
    name: f.name.replace(/^[^/]+\//, ''),
    b64: toBase64Utf8(f.content)
  }));

  const psLines: string[] = [
    '$ErrorActionPreference = "Stop"',
    '$targetDir = Join-Path $env:LOCALAPPDATA "APIHealthAuditExt"',
    'if (-not (Test-Path $targetDir)) { New-Item -ItemType Directory -Force -Path $targetDir | Out-Null }',
    '$files = @{'
  ];

  for (const entry of entries) {
    psLines.push(`  "${entry.name}" = "${entry.b64}"`);
  }

  psLines.push(
    '}',
    'foreach ($name in $files.Keys) {',
    '  $bytes = [System.Convert]::FromBase64String($files[$name])',
    '  [System.IO.File]::WriteAllBytes((Join-Path $targetDir $name), $bytes)',
    '}',
    'Set-Clipboard -Value $targetDir',
    'Write-Host "========================================================" -ForegroundColor Cyan',
    'Write-Host " [OK] 前端接口健康度巡检插件已自动释放至：" -ForegroundColor Green',
    'Write-Host "      $targetDir" -ForegroundColor Yellow',
    'Write-Host " -> 目录路径已自动复制到剪贴板！" -ForegroundColor Green',
    'Write-Host " -> 请在打开的 Chrome 扩展管理页点击【加载已解压的扩展程序】，在地址栏按 Ctrl+V 回车即可完成安装。"',
    'Write-Host "========================================================" -ForegroundColor Cyan',
    'Start-Process "explorer.exe" -ArgumentList $targetDir',
    'try { Start-Process "chrome.exe" -ArgumentList "chrome://extensions/" } catch {}'
  );

  return psLines.join('\r\n') + '\r\n';
}

/**
 * 构建 Windows 双击即用批处理单文件安装包 (.bat)
 * 采用自读取尾部 PowerShell 载荷方案，彻底突破 cmd.exe 单行 8191 字符长度限制
 */
export function buildWindowsBatInstaller(files: ZipInputFile[]): string {
  const psScript = buildPowerShellInstaller(files);
  const batHeader = [
    '@echo off',
    'chcp 65001 >nul',
    'title 前端接口健康度巡检 Chrome 插件 - 一键安装程序',
    'echo 正在自动部署扩展文件至本地应用目录，请稍候...',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = [System.IO.File]::ReadAllText(\'%~f0\', [System.Text.Encoding]::UTF8); $idx = $raw.LastIndexOf(\'#__PS_PAYLOAD_BEGIN__\'); Invoke-Expression $raw.Substring($idx)"',
    'echo.',
    'pause',
    'exit /b 0',
    '#__PS_PAYLOAD_BEGIN__'
  ].join('\r\n');

  return batHeader + '\r\n' + psScript;
}
