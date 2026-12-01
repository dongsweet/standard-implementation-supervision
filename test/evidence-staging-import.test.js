'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  evidenceNameFor,
  mimeTypeFor,
  normalizeManifestRow,
  resolveStagedPath,
} = require('../app/lib/evidenceStagingImport');

test('normalizes a staged evidence manifest row and validates its content hash', () => {
  const row = normalizeManifestRow({
    stageId: 'E0001',
    category: '基础资质',
    stagedPath: '证据文件\\11-基础资质\\baseline\\营业执照.pdf',
    sha256: 'a'.repeat(64),
    sourceFiles: '1',
  });
  assert.equal(row.stageId, 'E0001');
  assert.equal(row.sourceFiles, 1);
  assert.throws(() => normalizeManifestRow({ ...row, sha256: 'bad' }), /SHA-256/);
});

test('prevents staged import path traversal and chooses MIME types', () => {
  const path = require('node:path');
  const root = 'F:\\temp\\cloud-evidence-staging-20261202';
  assert.equal(
    resolveStagedPath(root, '证据文件\\01-制度规范\\baseline\\制度.pdf').startsWith(path.resolve(root)),
    true
  );
  assert.throws(() => resolveStagedPath(root, '..\\outside.pdf'), /越界/);
  assert.equal(mimeTypeFor('proof.pdf'), 'application/pdf');
  assert.equal(mimeTypeFor('scan-report.zip'), 'application/zip');
  assert.throws(() => mimeTypeFor('run.exe'), /不支持/);
});

test('derives a readable evidence name from the staged filename', () => {
  assert.equal(evidenceNameFor('证据文件\\05-审计报告\\2026\\2026-Q1\\第一季度审计报告.pdf'), '第一季度审计报告');
  assert.equal(evidenceNameFor('HTML报告包\\06-漏洞扫描与渗透测试\\baseline\\漏扫报告.zip'), '漏扫报告');
});
