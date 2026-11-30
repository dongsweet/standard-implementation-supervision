'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('places fixed roles and account list side by side without the removed page explanations', () => {
  const view = fs.readFileSync(path.join(__dirname, '../app/view/users/index.ejs'), 'utf8');
  assert.doesNotMatch(view, /用户账号由系统统一维护/);
  assert.doesNotMatch(view, /固定角色决定全局能力/);
  assert.doesNotMatch(view, /权限边界/);
  assert.match(view, /<div class="row g-3 align-items-start">/);
  assert.match(view, /<div class="col-12 col-xl-4">[\s\S]*固定角色[\s\S]*<div class="col-12 col-xl-8">[\s\S]*账号列表/);
  assert.match(view, /账号列表<\/h3>[\s\S]*新建用户/);
  assert.equal((view.match(/data-bs-target="#createUserModal"/g) || []).length, 1);
  assert.match(view, /\.users-compact-table td, \.users-compact-table th \{ height: 3\.75rem; vertical-align: middle; \}/);
  assert.match(view, /\.users-compact-table \.btn-group \.btn \{ height: 2rem; padding: \.12rem \.55rem;/);
  assert.match(view, /\.users-card-header \{ display: flex; align-items: center; gap: \.5rem; min-height: 3\.75rem; padding-top: \.5rem; padding-bottom: \.5rem; \}/);
  assert.match(view, /\.users-card-header \.card-title \{ position: static; margin: 0; \}/);
  assert.match(view, /\.users-card-header \.users-create-button \{ margin-left: auto; white-space: nowrap; \}/);
  assert.match(view, /\.users-compact-table thead th \{ height: 3\.75rem;/);
  assert.match(view, /账号列表<\/h3><span class="badge text-bg-secondary"><%= users\.length %> 个账号<\/span><button class="btn btn-sm btn-primary users-create-button"/);
  assert.equal((view.match(/class="table [^"]*users-compact-table/g) || []).length, 2);
});
