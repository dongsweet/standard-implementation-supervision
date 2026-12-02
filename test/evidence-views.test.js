'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../app/view');

test('browses project evidence in category, year, and period folders', () => {
  const view = fs.readFileSync(path.join(root, 'evidence/index.ejs'), 'utf8');
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/evidence.js'), 'utf8');
  assert.match(view, /browseMode === 'categories'/);
  assert.match(view, /browseMode === 'subcategories'/);
  assert.match(view, /直属证据/);
  assert.match(view, /categoryPath\.forEach/);
  assert.match(view, /name="year" value="<%= filters\.year %>"/);
  assert.match(view, /name="period" value="<%= filters\.period %>"/);
  assert.match(view, /browseMode === 'years' \|\| browseMode === 'periods'/);
  assert.match(view, /evidence-folder-card/);
  assert.match(view, /evidence-breadcrumb/);
  assert.match(view, /无明确周期/);
  assert.match(view, /按项目证据目录浏览/);
  assert.match(controller, /browseMode = 'categories'/);
  assert.match(controller, /else if \(childCategories\.length\) browseMode = 'subcategories'/);
  assert.match(controller, /else if \(!categoryIsPeriodic\) browseMode = 'records'/);
  assert.match(view, /按周期归档/);
  assert.match(view, /周期目录/);
  assert.match(view, /直接浏览/);
  assert.doesNotMatch(view, /id="evidenceCategoryModal"/);
});

test('exposes the evidence library without the construction placeholder', () => {
  const layout = fs.readFileSync(path.join(root, 'layout.ejs'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'evidence/index.ejs'), 'utf8');
  assert.match(layout, /href="\/evidence"[^>]*>.*?<p>证据材料<\/p>/s);
  assert.doesNotMatch(layout, /证据材料<span class="badge[^>]*>建设中/);
  assert.match(view, /id="evidenceUploadModal"/);
  assert.match(view, /相同文件内容只保存一份/);
  assert.match(view, /accept="\.pdf,\.png,\.jpg,\.jpeg,\.webp,\.docx,\.xlsx,\.pptx,\.txt,\.csv"/);
  assert.match(view, /历史导入的名称记录，尚无附件/);
  assert.match(view, /action="\/evidence\/<%= row\.id %>\/review"/);
});

test('offers answer-level evidence linking and pinned-version unlink controls', () => {
  const view = fs.readFileSync(path.join(root, 'projects/answer-standard.ejs'), 'utf8');
  const repository = fs.readFileSync(path.join(__dirname, '../app/repository/project.js'), 'utf8');
  assert.match(view, /id="evidenceLinkModal"/);
  assert.match(view, /function openEvidenceLinker\(answerId, itemCode\)/);
  assert.match(view, /\/api\/answers\/<%= item\.answer_id %>\/evidence\/<%= evidence\.id %>\/unlink/);
  assert.match(repository, /COALESCE\(psa\.id::text, ''\) AS answer_id/);
  assert.match(repository, /JOIN evidence_versions v ON v\.id = ae\.evidence_version_id/);
});

test('registers evidence pages and answer-link APIs before generic application pages', () => {
  const router = fs.readFileSync(path.join(__dirname, '../app/router.js'), 'utf8');
  assert.match(router, /router\.get\('\/evidence', controller\.evidence\.index\)/);
  assert.match(router, /router\.get\('\/evidence\/inbox', controller\.evidence\.inbox\)/);
  assert.match(router, /router\.post\('\/api\/answers\/:answerId\/evidence\/link'/);
  assert.match(router, /router\.get\('\/evidence\/:evidenceId\/download'/);
});
