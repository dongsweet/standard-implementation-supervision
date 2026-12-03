'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('source occurrence counts must come from a full source scan, not stored path array length', () => {
  const standard = fs.readFileSync(
    path.join(root, 'docs/evidence-source-collection-standard.md'), 'utf8');
  const report = fs.readFileSync(
    path.join(root, 'docs/evidence-source-full-reconciliation-20261203.md'), 'utf8');

  assert.match(standard, /不能把数据库中 `import_source_paths` 的长度等同于“单来源”事实/);
  assert.match(standard, /同一 SHA-256 在源根目录中的每一个文件路径/);
  assert.match(standard, /数据库仅有一个路径，不代表源目录中只有一个副本/);
  assert.match(report, /物理文件路径：47,917/);
  assert.match(report, /按全源实际有多个路径的数据库内容 \| 5,311/);
  assert.match(report, /漏记的物理路径 \| 16,526/);
  assert.match(report, /严格结果只有 2 组、16 个文件/);
  assert.match(report, /不能使用数据库 `import_source_paths` 的数组长度/);
  assert.match(report, /563 个包外未入库内容/);
  assert.doesNotMatch(report, /将 2,185 个未入库内容/);
});
