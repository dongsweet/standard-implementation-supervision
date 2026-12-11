'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  categoryCodeIsInternal,
  categoryDisplayCode,
  categoryDisplayTitle,
} = require('../app/lib/evidenceCategoryTree');

test('keeps meaningful chapter numbers as visible category codes', () => {
  for (const code of [ '01', '02', '11' ]) {
    assert.equal(categoryCodeIsInternal(code), false);
    assert.equal(categoryDisplayCode(code), code);
  }
  assert.equal(categoryDisplayTitle({ code: '01', name: '制度规范' }), '01 · 制度规范');
});

test('hides generated internal category identifiers', () => {
  const internal = [
    'CUSTOM-MX6XASG6',
    'CUSTOM-MX7CJ44C',
    'BRANCH-DIR-XJ-MX8OGFCL-1',
    'SCAN-FZ-3',
    'PHYS-BRANCH-FZ-162',
    'TRAINING-1',
    'EDU-P-12',
    'DEPARTURE-P-4',
    'EXT-DEVICE-SW-1',
    'UNSORTED-EVIDENCE',
    'ORIGINAL-SOURCE-EVIDENCE-TREE',
  ];
  for (const code of internal) {
    assert.equal(categoryCodeIsInternal(code), true, code);
    assert.equal(categoryDisplayCode(code), '', code);
  }
  assert.equal(categoryDisplayTitle({ code: 'CUSTOM-MX6XASG6', name: '曙光政务云制度体系' }), '曙光政务云制度体系');
});

test('treats missing codes as hidden instead of printing undefined', () => {
  assert.equal(categoryCodeIsInternal(''), true);
  assert.equal(categoryCodeIsInternal(null), true);
  assert.equal(categoryCodeIsInternal(undefined), true);
  assert.equal(categoryDisplayCode('   '), '');
  assert.equal(categoryDisplayTitle({ code: null, name: '未梳理证据' }), '未梳理证据');
  assert.equal(categoryDisplayTitle(null), '');
});

test('evidence library renders folder titles through the display helper', () => {
  const view = fs.readFileSync(path.join(__dirname, '../app/view/evidence/index.ejs'), 'utf8');
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/evidence.js'), 'utf8');
  assert.match(controller, /categoryDisplayCode/);
  assert.match(controller, /categoryDisplayTitle/);
  assert.match(view, /categoryDisplayTitle\(category\)/);
  assert.match(view, /categoryDisplayCode\(category\.code\)/);
  assert.match(view, /categoryDisplayCode\(row\.category_code\)/);
  assert.doesNotMatch(view, /title="<%= category\.code %> · <%= category\.name %>"/);
  assert.doesNotMatch(view, /<%= row\.category_code %> · <%= row\.category_name %>/);
});
