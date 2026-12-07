'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseByteRange } = require('../app/lib/httpRange');

test('parses bounded, open-ended, and suffix byte ranges', () => {
  assert.deepEqual(parseByteRange('bytes=0-99', 1000), { start: 0, end: 99, size: 1000, length: 100 });
  assert.deepEqual(parseByteRange('bytes=900-', 1000), { start: 900, end: 999, size: 1000, length: 100 });
  assert.deepEqual(parseByteRange('bytes=-100', 1000), { start: 900, end: 999, size: 1000, length: 100 });
  assert.deepEqual(parseByteRange('bytes=0-99999', 1000), { start: 0, end: 999, size: 1000, length: 1000 });
});

test('rejects malformed and unsatisfiable ranges', () => {
  assert.equal(parseByteRange('bytes=1000-', 1000), null);
  assert.equal(parseByteRange('bytes=10-5', 1000), null);
  assert.equal(parseByteRange('items=0-1', 1000), null);
  assert.equal(parseByteRange('bytes=0-1', 0), null);
});
