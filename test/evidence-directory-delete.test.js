'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('evidence directory deletion is exposed beside save and guarded server-side', () => {
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  const router = fs.readFileSync(path.join(root, 'app/router.js'), 'utf8');
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');

  assert.match(view, /id="deleteCategoryForm"/);
  assert.match(view, /data-confirm="确认删除当前目录/);
  assert.match(view, /删除目录<\/button>\s*<button class="btn btn-sm btn-primary" type="submit">保存目录设置/);
  assert.match(router, /categories\/:categoryId\/delete/);
  assert.match(controller, /async deleteCategory/);
  assert.match(controller, /deleted\.parent_id/);
  assert.match(controller, /evidence\?categoryId=/);
  assert.match(service, /async deleteCategory/);
  assert.match(repository, /async deleteEmptyCategory/);
  assert.match(repository, /child_count/);
  assert.match(repository, /file_count/);
  assert.match(repository, /link_count/);
  assert.match(repository, /subject_count/);
  assert.match(repository, /CATEGORY_NOT_EMPTY/);
  assert.match(repository, /delete_category/);
});
