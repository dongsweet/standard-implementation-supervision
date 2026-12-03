'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('chapter 7 audit records folder structure, missing standards, and answer-code mismatch', () => {
  const report = fs.readFileSync(
    path.join(root, 'docs/chapter-7-evidence-classification-audit-20261203.md'), 'utf8');
  assert.match(report, /原始文件 \| 680/);
  assert.match(report, /标准号目录文件 \| 575/);
  assert.match(report, /第 7 章标准项 \| 79/);
  assert.match(report, /无来源目录的标准项 \| 13/);
  assert.match(report, /7067–7079/);
  assert.match(report, /216 条带显式编码的应答中，没有任何一条/);
  assert.match(report, /161 组全部需要移动/);
  assert.match(report, /103 组完全没有显式编码/);
  assert.match(report, /7008\\统一运维中心不涉及/);
  assert.match(report, /7041/);
  assert.match(report, /7064/);
});
