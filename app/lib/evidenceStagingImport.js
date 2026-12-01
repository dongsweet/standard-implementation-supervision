'use strict';

const path = require('node:path');

const MIME_TYPES = Object.freeze({
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.mp4': 'video/mp4',
  '.chm': 'application/vnd.ms-htmlhelp',
  '.rtf': 'application/rtf',
  '.vsdx': 'application/vnd.ms-visio.drawing',
  '.pcapng': 'application/vnd.tcpdump.pcap',
  '.jar': 'application/java-archive',
});

function resolveStagedPath(root, stagedPath) {
  const base = path.resolve(root);
  const portablePath = String(stagedPath || '').replace(/\\/g, '/');
  const target = path.resolve(base, portablePath);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`暂存路径越界：${stagedPath}`);
  }
  return target;
}

function mimeTypeFor(filename) {
  const mime = MIME_TYPES[path.extname(String(filename || '')).toLowerCase()];
  if (!mime) throw new Error(`不支持导入的证据文件类型：${filename}`);
  return mime;
}

function evidenceNameFor(stagedPath) {
  const portablePath = String(stagedPath || '').replace(/\\/g, '/');
  const name = portablePath.split('/').filter(Boolean).pop() || '';
  const extension = path.posix.extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;
  return (stem.trim() || '证据材料').slice(0, 500);
}

function normalizeManifestRow(row) {
  const stageId = String(row.stageId || '').trim();
  const category = String(row.category || '').trim();
  const stagedPath = String(row.stagedPath || '').trim();
  const sha256 = String(row.sha256 || '').trim().toLowerCase();
  if (!/^[A-Z0-9-]{3,40}$/i.test(stageId)) throw new Error(`无效 stageId：${stageId}`);
  if (!category) throw new Error(`缺少分类：${stageId}`);
  if (!stagedPath) throw new Error(`缺少暂存路径：${stageId}`);
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error(`无效 SHA-256：${stageId}`);
  return {
    ...row,
    stageId,
    category,
    stagedPath,
    sha256,
    sourceFiles: Number(row.sourceFiles) || 1,
    uploadState: String(row.uploadState || 'not_uploaded'),
  };
}

module.exports = {
  MIME_TYPES,
  evidenceNameFor,
  mimeTypeFor,
  normalizeManifestRow,
  resolveStagedPath,
};
