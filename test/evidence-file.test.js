'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  detectEvidenceFileType,
  normalizeOriginalFilename,
  validateEvidenceFile,
} = require('../app/lib/evidenceFile');

test('accepts supported evidence signatures and reports server-detected MIME types', () => {
  assert.equal(detectEvidenceFileType(Buffer.from('%PDF-1.7\n'), 'report.pdf').mimeType, 'application/pdf');
  assert.equal(detectEvidenceFileType(
    Buffer.from([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00 ]),
    'proof.png'
  ).mimeType, 'image/png');
  assert.equal(detectEvidenceFileType(Buffer.from([ 0x50, 0x4b, 0x03, 0x04, 0x00 ]), 'list.xlsx').mimeType,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(detectEvidenceFileType(Buffer.from('制度正文'), 'policy.txt').mimeType, 'text/plain');
});

test('rejects extension spoofing and unsafe preview types', () => {
  assert.throws(
    () => detectEvidenceFileType(Buffer.from('<html><script>alert(1)</script>'), 'proof.pdf'),
    /扩展名与文件内容不匹配/
  );
  assert.throws(
    () => detectEvidenceFileType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'proof.svg'),
    /不支持/
  );
  assert.throws(
    () => detectEvidenceFileType(Buffer.from('<script>alert(1)</script>'), 'proof.html'),
    /不支持/
  );
});

test('normalizes client filenames and enforces file size limits', () => {
  assert.equal(normalizeOriginalFilename('C:\\fakepath\\证据.pdf'), '证据.pdf');
  assert.equal(normalizeOriginalFilename('../policy.txt'), 'policy.txt');
  assert.throws(() => validateEvidenceFile({
    buffer: Buffer.from('%PDF-1.7\n'),
    filename: 'large.pdf',
    maxBytes: 3,
  }), /超过大小限制/);
});
