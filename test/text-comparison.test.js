'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { compareText } = require('../app/lib/textComparison');

test('marks only the changed fragment between current and imported text', () => {
  const diff = compareText('制度要求每年检查一次。', '制度要求每季度检查一次。');
  assert.equal(diff.changed, true);
  assert.deepEqual(diff.beforeSegments, [
    { text: '制度要求每', changed: false },
    { text: '年', changed: true },
    { text: '检查一次。', changed: false },
  ]);
  assert.deepEqual(diff.afterSegments, [
    { text: '制度要求每', changed: false },
    { text: '季度', changed: true },
    { text: '检查一次。', changed: false },
  ]);
});

test('treats normalized whitespace as unchanged', () => {
  const diff = compareText('现行  制度', '现行 制度');
  assert.equal(diff.changed, false);
});
