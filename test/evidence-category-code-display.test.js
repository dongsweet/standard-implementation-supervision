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

test('evidence rows show the full directory trail with the root chapter code', () => {
  const view = fs.readFileSync(path.join(__dirname, '../app/view/evidence/index.ejs'), 'utf8');
  const start = view.indexOf('const categoryTrailLabel = category =>');
  const end = view.indexOf('const categoryUsable = category =>', start);
  assert.ok(start >= 0 && end > start);
  const source = view.slice(start, end);
  const categoriesById = new Map([
    [ '02', { id: '02', code: '02', name: '方案、计划与架构', is_virtual: false, path_ids: [ '02' ] } ],
    [ 'topo', { id: 'topo', code: 'TOPO', name: '网络拓扑图', is_virtual: false, path_ids: [ '02', 'topo' ] } ],
    [ 'pj', { id: 'pj', code: 'TOPO-XJ', name: '新疆云计算中心', is_virtual: true, path_ids: [ '02', 'topo', 'pj' ] } ],
  ]);
  const virtualFolderLabel = category => `分支：${category.name}`;
  const categoryDisplayCode = code => (code === '02' ? code : '');
  const makeTrailLabel = new Function(
    'categoriesById', 'virtualFolderLabel', 'categoryDisplayCode',
    `${source}; return categoryTrailLabel;`
  )(categoriesById, virtualFolderLabel, categoryDisplayCode);
  assert.equal(
    makeTrailLabel(categoriesById.get('topo')),
    '证据库 / 02 · 方案、计划与架构 / 网络拓扑图'
  );
  assert.equal(
    makeTrailLabel(categoriesById.get('pj')),
    '证据库 / 02 · 方案、计划与架构 / 网络拓扑图 / 分支：新疆云计算中心'
  );
});

test('evidence library renders folder titles through the display helper', () => {
  const view = fs.readFileSync(path.join(__dirname, '../app/view/evidence/index.ejs'), 'utf8');
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/evidence.js'), 'utf8');
  assert.match(controller, /categoryDisplayCode/);
  assert.match(controller, /categoryDisplayTitle/);
  assert.match(view, /categoryDisplayTitle\(category\)/);
  assert.match(view, /categoryDisplayCode\(category\.code\)/);
  assert.match(view, /const categoryTrailLabel = category =>/);
  assert.match(view, /const segments = \[ '证据库' \]/);
  assert.match(view, /categoryDisplayCode\(node\.code\)/);
  assert.match(view, /categoryTrailLabel\(rowCategory\)/);
  assert.doesNotMatch(view, /rowCategoryCode|row\.category_code/);
  assert.doesNotMatch(view, /title="<%= category\.code %> · <%= category\.name %>"/);
  assert.doesNotMatch(view, /<%= row\.category_code %> · <%= row\.category_name %>/);
});
