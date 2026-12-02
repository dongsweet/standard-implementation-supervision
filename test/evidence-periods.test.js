'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeEvidencePeriod } = require('../app/lib/evidencePeriods');

test('accepts baseline, year, month, and quarter evidence periods', () => {
  assert.equal(normalizeEvidencePeriod(''), 'baseline');
  assert.equal(normalizeEvidencePeriod('baseline'), 'baseline');
  assert.equal(normalizeEvidencePeriod('2026'), '2026');
  assert.equal(normalizeEvidencePeriod('2026-06'), '2026-06');
  assert.equal(normalizeEvidencePeriod('2026-Q2'), '2026-Q2');
});

test('rejects malformed evidence periods', () => {
  assert.throws(() => normalizeEvidencePeriod('2026-13'), /证据周期必须/);
  assert.throws(() => normalizeEvidencePeriod('2026.06'), /证据周期必须/);
  assert.throws(() => normalizeEvidencePeriod('Q2'), /证据周期必须/);
});
