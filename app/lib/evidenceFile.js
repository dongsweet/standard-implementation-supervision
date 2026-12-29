'use strict';

const path = require('node:path');

const OLE2_SIGNATURE = [ 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1 ];
const ZIP_SIGNATURES = [
  [ 0x50, 0x4b, 0x03, 0x04 ],
  [ 0x50, 0x4b, 0x05, 0x06 ],
  [ 0x50, 0x4b, 0x07, 0x08 ],
];
const RAR_SIGNATURES = [
  [ 0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00 ],
  [ 0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00 ],
];
const PCAP_SIGNATURES = [
  [ 0xd4, 0xc3, 0xb2, 0xa1 ],
  [ 0xa1, 0xb2, 0xc3, 0xd4 ],
  [ 0x4d, 0x3c, 0xb2, 0xa1 ],
  [ 0xa1, 0xb2, 0x3c, 0x4d ],
];

const ZIP_PACKAGED_MIME = Object.freeze({
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.vsdx': 'application/vnd.ms-visio.drawing',
  '.ofd': 'application/ofd',
  '.xmind': 'application/vnd.xmind.workbook',
  '.emmx': 'application/octet-stream',
});

const LEGACY_OFFICE_MIME = Object.freeze({
  '.doc': 'application/msword',
  '.xls': 'application/vnd.ms-excel',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.wps': 'application/kswps',
  '.et': 'application/kset',
  '.dps': 'application/ksdps',
});

const TEXT_MIME = Object.freeze({
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.md': 'text/markdown',
  '.log': 'text/plain',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.conf': 'text/plain',
  '.cfg': 'text/plain',
  '.ini': 'text/plain',
  '.sql': 'text/plain',
  '.drawio': 'application/xml',
  '.eml': 'message/rfc822',
});

const ALLOWED_EXTENSIONS = new Set([
  // 办公与版式文档
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.rtf', '.wps', '.et', '.dps', '.ofd',
  // 拓扑、流程图与思维导图
  '.vsd', '.vsdx', '.xmind', '.emmx', '.drawio',
  // 图片（不含 SVG，避免脚本风险）
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff',
  // 压缩包与归档
  '.zip', '.rar', '.7z', '.tar', '.gz', '.tgz',
  // 文本、日志、配置与邮件
  '.txt', '.csv', '.tsv', '.md', '.log', '.json', '.xml', '.yaml', '.yml', '.conf', '.cfg', '.ini', '.sql', '.eml',
  // 音视频、抓包与帮助文档
  '.mp4', '.pcap', '.pcapng', '.chm',
]);

function normalizeOriginalFilename(filename) {
  const normalized = String(filename || '')
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  if (!normalized || normalized === '.' || normalized === '..') throw new Error('文件名无效');
  return normalized.slice(0, 500);
}

function startsWith(buffer, bytes) {
  return buffer.length >= bytes.length && bytes.every((value, index) => buffer[index] === value);
}

function isZipBuffer(buffer) {
  return ZIP_SIGNATURES.some(signature => startsWith(buffer, signature));
}

function isRtfBuffer(buffer) {
  return startsWith(buffer, [ 0x7b, 0x5c, 0x72, 0x74, 0x66 ]);
}

function isTarBuffer(buffer) {
  return buffer.length >= 262 && buffer.subarray(257, 262).toString('ascii') === 'ustar';
}

function isMp4Buffer(buffer) {
  return buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
}

function assertReadableTextBuffer(buffer) {
  if (buffer.includes(0)) throw new Error('文本证据包含二进制内容');
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return;
  } catch {
    // Fallback to GB18030 for Windows-exported Chinese TXT/CSV/LOG files.
  }
  try {
    new TextDecoder('gb18030', { fatal: true }).decode(buffer);
  } catch {
    throw new Error('文本证据编码无效，请使用 UTF-8 或 GB18030 编码');
  }
}

function detectEvidenceFileType(buffer, filename) {
  const extension = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) throw new Error('不支持此证据文件类型');

  let mimeType = '';
  if (extension === '.pdf') {
    if (startsWith(buffer, [ 0x25, 0x50, 0x44, 0x46, 0x2d ])) mimeType = 'application/pdf';
  } else if (extension === '.png') {
    if (startsWith(buffer, [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ])) mimeType = 'image/png';
  } else if (extension === '.jpg' || extension === '.jpeg') {
    if (startsWith(buffer, [ 0xff, 0xd8, 0xff ])) mimeType = 'image/jpeg';
  } else if (extension === '.webp') {
    if (buffer.length >= 12
      && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
      && buffer.subarray(8, 12).toString('ascii') === 'WEBP') mimeType = 'image/webp';
  } else if (extension === '.gif') {
    if (startsWith(buffer, [ 0x47, 0x49, 0x46, 0x38, 0x37, 0x61 ])
      || startsWith(buffer, [ 0x47, 0x49, 0x46, 0x38, 0x39, 0x61 ])) mimeType = 'image/gif';
  } else if (extension === '.bmp') {
    if (startsWith(buffer, [ 0x42, 0x4d ])) mimeType = 'image/bmp';
  } else if (extension === '.tif' || extension === '.tiff') {
    if (startsWith(buffer, [ 0x49, 0x49, 0x2a, 0x00 ])
      || startsWith(buffer, [ 0x4d, 0x4d, 0x00, 0x2a ])) mimeType = 'image/tiff';
  } else if (Object.prototype.hasOwnProperty.call(ZIP_PACKAGED_MIME, extension)) {
    if (startsWith(buffer, [ 0x50, 0x4b, 0x03, 0x04 ])) mimeType = ZIP_PACKAGED_MIME[extension];
  } else if (Object.prototype.hasOwnProperty.call(LEGACY_OFFICE_MIME, extension)) {
    if (startsWith(buffer, OLE2_SIGNATURE)
      || startsWith(buffer, [ 0x50, 0x4b, 0x03, 0x04 ])
      || (extension === '.doc' && isRtfBuffer(buffer))) {
      mimeType = LEGACY_OFFICE_MIME[extension];
    }
  } else if (extension === '.rtf') {
    if (isRtfBuffer(buffer)) mimeType = 'application/rtf';
  } else if (extension === '.vsd') {
    if (startsWith(buffer, OLE2_SIGNATURE)) mimeType = 'application/vnd.visio';
  } else if (extension === '.zip') {
    if (isZipBuffer(buffer)) mimeType = 'application/zip';
  } else if (extension === '.rar') {
    if (RAR_SIGNATURES.some(signature => startsWith(buffer, signature))) mimeType = 'application/vnd.rar';
  } else if (extension === '.7z') {
    if (startsWith(buffer, [ 0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c ])) mimeType = 'application/x-7z-compressed';
  } else if (extension === '.gz' || extension === '.tgz') {
    if (startsWith(buffer, [ 0x1f, 0x8b ])) mimeType = 'application/gzip';
  } else if (extension === '.tar') {
    if (isTarBuffer(buffer)) mimeType = 'application/x-tar';
  } else if (extension === '.mp4') {
    if (isMp4Buffer(buffer)) mimeType = 'video/mp4';
  } else if (extension === '.pcapng') {
    if (startsWith(buffer, [ 0x0a, 0x0d, 0x0d, 0x0a ])) mimeType = 'application/vnd.tcpdump.pcap';
  } else if (extension === '.pcap') {
    if (PCAP_SIGNATURES.some(signature => startsWith(buffer, signature))) mimeType = 'application/vnd.tcpdump.pcap';
  } else if (extension === '.chm') {
    if (startsWith(buffer, [ 0x49, 0x54, 0x53, 0x46 ])) mimeType = 'application/vnd.ms-htmlhelp';
  } else if (Object.prototype.hasOwnProperty.call(TEXT_MIME, extension)) {
    assertReadableTextBuffer(buffer);
    mimeType = TEXT_MIME[extension];
  }

  if (!mimeType) throw new Error('文件扩展名与文件内容不匹配');
  return { extension, mimeType };
}

function validateEvidenceFile({ buffer, filename, maxBytes }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('证据文件为空');
  if (Number.isFinite(maxBytes) && buffer.length > maxBytes) throw new Error('证据文件超过大小限制');
  const safeFilename = normalizeOriginalFilename(filename);
  const detected = detectEvidenceFileType(buffer, safeFilename);
  return { ...detected, originalFilename: safeFilename, sizeBytes: buffer.length };
}

module.exports = {
  ALLOWED_EXTENSIONS,
  detectEvidenceFileType,
  normalizeOriginalFilename,
  validateEvidenceFile,
};
