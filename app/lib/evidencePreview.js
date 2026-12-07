'use strict';

const path = require('node:path');

const DIRECT_MIME_TYPES = Object.freeze({
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
});
const CONVERTIBLE_EXTENSIONS = new Set([
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.rtf',
]);
const DOWNLOAD_ONLY_EXTENSIONS = new Set([
  '.zip', '.rar', '.7z', '.chm', '.pcapng', '.jar', '.vsdx',
]);

function evidenceExtension(filename, mimeType = '') {
  const extension = path.extname(String(filename || '')).toLowerCase();
  if (extension) return extension;
  const mime = String(mimeType || '').toLowerCase();
  if (mime === 'application/pdf') return '.pdf';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'video/mp4') return '.mp4';
  if (mime.startsWith('text/')) return '.txt';
  return '';
}

function previewKind(file, maxConvertBytes) {
  const extension = evidenceExtension(file.original_filename, file.mime_type);
  if (Object.prototype.hasOwnProperty.call(DIRECT_MIME_TYPES, extension)) {
    return {
      kind: 'direct',
      extension,
      contentType: DIRECT_MIME_TYPES[extension],
    };
  }
  if (CONVERTIBLE_EXTENSIONS.has(extension)) {
    const sizeBytes = Number(file.size_bytes || 0);
    if (sizeBytes > Number(maxConvertBytes)) {
      return {
        kind: 'download_only',
        extension,
        reason: 'conversion_size_limit',
      };
    }
    return {
      kind: 'convert',
      extension,
      contentType: 'application/pdf',
    };
  }
  return {
    kind: 'download_only',
    extension,
    reason: DOWNLOAD_ONLY_EXTENSIONS.has(extension) ? 'unsupported_type' : 'unsupported_type',
  };
}

module.exports = {
  CONVERTIBLE_EXTENSIONS,
  DIRECT_MIME_TYPES,
  DOWNLOAD_ONLY_EXTENSIONS,
  evidenceExtension,
  previewKind,
};
