'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BRANCH_TYPES, branchTypeLabel, normalizeBranchType } = require('../app/lib/branchTypes');

test('keeps branch types in one reusable dictionary', () => {
  assert.deepEqual(BRANCH_TYPES.map(type => type.value), [
    'branch', 'regional_branch', 'subsidiary', 'functional_department', 'project_office', 'other',
  ]);
  assert.equal(branchTypeLabel('regional_branch'), '区域分支');
  assert.equal(normalizeBranchType('subsidiary'), 'subsidiary');
  assert.equal(normalizeBranchType('unlisted'), null);
  assert.equal(normalizeBranchType(''), null);
});
