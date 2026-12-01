'use strict';

const path = require('node:path');

const TEXT_EXTENSIONS = new Set([ '.txt', '.csv' ]);
const OFFICE_MIME = Object.freeze({
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
});
const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.docx', '.xlsx', '.pptx', '.txt', '.csv',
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

function detectEvidenceFileType(buffer, filename) {
  const extension = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) throw new Error('不支持此证据文件类型');
  let mimeType = '';
  if (startsWith(buffer, [ 0x25, 0x50, 0x44, 0x46, 0x2d ])) mimeType = 'application/pdf';
  else if (startsWith(buffer, [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ])) mimeType = 'image/png';
  else if (startsWith(buffer, [ 0xff, 0xd8, 0xff ])) mimeType = 'image/jpeg';
  else if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP') mimeType = 'image/webp';
  else if (startsWith(buffer, [ 0x50, 0x4b, 0x03, 0x04 ])) mimeType = OFFICE_MIME[extension] || '';
  else if (TEXT_EXTENSIONS.has(extension)) {
    if (buffer.includes(0)) throw new Error('文本证据包含二进制内容');
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      throw new Error('文本证据必须使用 UTF-8 编码');
    }
    mimeType = extension === '.csv' ? 'text/csv' : 'text/plain';
  }
  const compatible = mimeType && (
    (mimeType === 'application/pdf' && extension === '.pdf')
    || (mimeType === 'image/png' && extension === '.png')
    || (mimeType === 'image/jpeg' && [ '.jpg', '.jpeg' ].includes(extension))
    || (mimeType === 'image/webp' && extension === '.webp')
    || (Object.prototype.hasOwnProperty.call(OFFICE_MIME, extension) && mimeType === OFFICE_MIME[extension])
    || (mimeType === 'text/plain' && extension === '.txt')
    || (mimeType === 'text/csv' && extension === '.csv')
  );
  if (!compatible) throw new Error('文件扩展名与文件内容不匹配');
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
