'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { categoryPathIsUsable } = require('../app/lib/evidenceCategoryTree');

test('rejects a category path when any ancestor category is disabled', () => {
  const categories = [
    { id: 'root', parent_id: null, is_active: false, path_ids: [ 'root' ] },
    { id: 'child', parent_id: 'root', is_active: true, path_ids: [ 'root', 'child' ] },
  ];
  assert.equal(categoryPathIsUsable(categories, 'child'), false);
});

test('accepts an active category path', () => {
  const categories = [
    { id: 'root', parent_id: null, is_active: true, path_ids: [ 'root' ] },
    { id: 'child', parent_id: 'root', is_active: true, path_ids: [ 'root', 'child' ] },
  ];
  assert.equal(categoryPathIsUsable(categories, 'child'), true);
  assert.equal(categoryPathIsUsable(categories, 'missing'), false);
});
