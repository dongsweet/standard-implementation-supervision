'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  evidenceExtension,
  previewKind,
} = require('../app/lib/evidencePreview');

const maxConvertBytes = 50 * 1024 * 1024;
const file = (name, sizeBytes, mimeType = '') => ({
  original_filename: name, size_bytes: sizeBytes, mime_type: mimeType,
});

test('direct preview formats are not limited by conversion size', () => {
  assert.equal(previewKind(file('large.pdf', 600 * 1024 * 1024, 'application/pdf'), maxConvertBytes).kind, 'direct');
  assert.equal(previewKind(file('photo.png', 60 * 1024 * 1024, 'image/png'), maxConvertBytes).kind, 'direct');
  assert.equal(previewKind(file('video.mp4', 500 * 1024 * 1024, 'video/mp4'), maxConvertBytes).kind, 'direct');
  assert.equal(previewKind(file('notes.txt', 2 * 1024 * 1024, 'text/plain'), maxConvertBytes).kind, 'direct');
});

test('office previews are converted only under the configured limit', () => {
  assert.equal(previewKind(file('small.docx', 20 * 1024 * 1024), maxConvertBytes).kind, 'convert');
  assert.equal(previewKind(file('limit.xlsx', 50 * 1024 * 1024), maxConvertBytes).kind, 'convert');
  assert.deepEqual(previewKind(file('large.docx', 50 * 1024 * 1024 + 1), maxConvertBytes), {
    kind: 'download_only',
    extension: '.docx',
    reason: 'conversion_size_limit',
  });
});

test('archives and unknown formats remain download-only', () => {
  assert.equal(previewKind(file('report.zip', 1024, 'application/zip'), maxConvertBytes).kind, 'download_only');
  assert.equal(previewKind(file('legacy.chm', 1024, 'application/vnd.ms-htmlhelp'), maxConvertBytes).kind, 'download_only');
  assert.equal(previewKind(file('topology.vsd', 1024, 'application/vnd.visio'), maxConvertBytes).kind, 'download_only');
  assert.equal(previewKind(file('topology.vsdx', 1024, 'application/vnd.ms-visio.drawing'), maxConvertBytes).kind, 'download_only');
  assert.equal(previewKind(file('screen.gif', 1024, 'image/gif'), maxConvertBytes).kind, 'direct');
  assert.equal(previewKind(file('audit.log', 1024, 'text/plain'), maxConvertBytes).kind, 'direct');
  assert.equal(evidenceExtension('', 'application/pdf'), '.pdf');
});
