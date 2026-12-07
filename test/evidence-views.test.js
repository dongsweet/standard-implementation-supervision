'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../app/view');

test('shows folder controls, child directories, and evidence list on every library page', () => {
  const view = fs.readFileSync(path.join(root, 'evidence/index.ejs'), 'utf8');
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/evidence.js'), 'utf8');
  assert.match(view, /证据目录/);
  assert.match(controller, /rootOnly: !selectedCategory/);
  assert.doesNotMatch(controller, /categoryScope|query\.scope/);
  assert.doesNotMatch(view, /uncategorizedMode/);
  assert.match(view, /<div class="card evidence-table-card" data-evidence-table-card><div class="table-responsive"><table class="table table-hover align-middle mb-0 evidence-table">/);
  assert.doesNotMatch(view, /href="\/evidence\?uncategorized=1"/);
  assert.match(view, /categoryPath\.forEach/);
  assert.match(view, /当前：/);
  assert.match(view, /const virtualFolderLabel = category =>/);
  assert.match(view, /return branch === '公共' \? '<虚拟目录>' : `分支：\$\{branch\}`/);
  assert.match(view, /category\.is_virtual[\s\S]*virtualFolderLabel\(category\)/);
  assert.match(view, /evidence-directory-properties/);
  assert.match(view, /data-evidence-preview/);
  assert.match(view, /id="evidencePreviewModal"/);
  assert.match(view, /data-preview-frame/);
  assert.match(view, /\/api\/evidence\/\$\{encodeURIComponent\(id\)\}\/preview-info/);
  assert.match(view, /conversion_size_limit/);
  assert.match(view, /预览生成失败，请下载原文件/);
  assert.match(view, /const metadataSources = Array\.isArray\(row\.import_source_paths\)/);
  assert.match(view, /原始来源<% if \(metadataSources\.length > 1\)/);
  assert.match(view, /metadataSources\.forEach\(source =>/);
  assert.match(view, /const editableDescription = sourceDescription\.startsWith\('来源：'\) \? ''/);
  assert.match(view, /个目录/);
  assert.match(view, /证据目录/);
  assert.match(view, /childCategories\.forEach/);
  assert.doesNotMatch(view, /folders\.forEach/);
  assert.match(view, /直属 <%= category\.direct_total %> 项/);
  assert.match(view, /子树共 <%= category\.total %> 项/);
  assert.match(view, /evidence-folder-card/);
  assert.match(view, /evidence-table/);
  assert.match(view, /data-sort-key/);
  assert.match(view, /const sortHeader = \(key, label\) =>/);
  assert.match(view, /const reloadEvidenceTable = async href =>/);
  assert.match(view, /history\.replaceState\(\{\}, '', href\)/);
  assert.match(view, /document\.addEventListener\('change', event =>/);
  assert.match(view, /event\.target\.closest\('\[data-evidence-select-all\]'\)/);
  assert.match(view, /syncBatchSelection\(\);/);
  assert.match(view, /data-evidence-table-card.*pagination a/s);
  assert.match(view, /\.evidence-table td:last-child \{ width:21rem; min-width:21rem; \}/);
  assert.match(view, /\.evidence-select-column \{ width:2\.5rem; min-width:2\.5rem;/);
  assert.match(view, /\.evidence-folder-card \{ min-width:0; overflow:hidden;/);
  assert.match(view, /\.evidence-folder-card \.evidence-folder-title \{ display:block; width:100%; min-width:0; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; \}/);
  assert.match(view, /\.evidence-folder-card \.evidence-folder-content \{ width:0; min-width:0; \}/);
  assert.match(view, /flex-grow-1 evidence-folder-content/);
  assert.match(view, /class="fw-semibold evidence-folder-title" title=/);
  assert.match(view, /\.evidence-actions \{ flex-direction:row; flex-wrap:nowrap;/);
  assert.match(view, /<div class="d-flex evidence-actions">/);
  assert.doesNotMatch(view, /d-flex flex-column gap-1 evidence-actions/);
  assert.doesNotMatch(view, /<% if \(inboxMode \|\| selectedCategory\) \{ %>/);
  assert.match(view, /id="evidenceFolderCreatePanel"/);
  assert.match(view, /id="evidenceFolderEditPanel"/);
  assert.doesNotMatch(view, /列表查看/);
  assert.doesNotMatch(view, /直属证据/);
  assert.doesNotMatch(view, /browseMode === 'subcategories'/);
  assert.doesNotMatch(view, /browseMode === 'years' \|\| browseMode === 'periods'/);
  assert.doesNotMatch(view, /id="evidenceCategoryModal"/);
  assert.match(controller, /const result = await this\.ctx\.service\.evidence\.list/);
  assert.match(controller, /rootOnly: !selectedCategory/);
  assert.match(controller, /fileOnly: true/);
  assert.doesNotMatch(controller, /packageMembers|packageMemberContext/);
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
  assert.match(view, /data-evidence-copy/);
  assert.match(view, /id="evidenceCopyModal"/);
  assert.match(view, /复用同一文件版本和底层存储内容/);
});

test('offers descriptor-level evidence linking and pinned-version unlink controls', () => {
  const view = fs.readFileSync(path.join(root, 'projects/answer-standard.ejs'), 'utf8');
  const descriptors = fs.readFileSync(path.join(root, 'projects/partials/evidence-descriptors.ejs'), 'utf8');
  const modal = fs.readFileSync(path.join(root, 'projects/partials/descriptor-link-modal.ejs'), 'utf8');
  const repository = fs.readFileSync(path.join(__dirname, '../app/repository/project.js'), 'utf8');
  const descriptorRepository = fs.readFileSync(path.join(__dirname, '../app/repository/answerEvidenceDescriptors.js'), 'utf8');
  assert.match(view, /partials\/evidence-descriptors/);
  assert.match(view, /partials\/descriptor-link-modal/);
  assert.match(descriptors, /evidence-lookup-button/);
  assert.match(descriptors, /\/evidence-descriptors\/<%= descriptor\.id %>\/unlink/);
  assert.match(modal, /id="descriptorLinkModal"/);
  assert.match(repository, /COALESCE\(psa\.id::text, ''\) AS answer_id/);
  assert.match(descriptorRepository, /descriptor_evidence_links/);
  assert.match(view, /本章关联工作台/);
  assert.match(modal, /curatedOnly=1/);
});

test('registers evidence pages and answer-link APIs before generic application pages', () => {
  const router = fs.readFileSync(path.join(__dirname, '../app/router.js'), 'utf8');
  assert.match(router, /router\.get\('\/evidence', controller\.evidence\.index\)/);
  assert.match(router, /router\.get\('\/evidence\/inbox', controller\.evidence\.inbox\)/);
  assert.match(router, /router\.get\('\/evidence\/duplicates', controller\.evidenceDuplicate\.index\)/);
  assert.match(router, /router\.post\('\/evidence\/:evidenceId\/copy', controller\.evidence\.copyEvidence\)/);
  assert.match(router, /router\.post\('\/api\/answers\/:answerId\/evidence\/link'/);
  assert.match(router, /router\.get\('\/evidence\/:evidenceId\/download'/);
  assert.match(router, /router\.get\('\/api\/evidence\/categories'/);
});

test('shows original evidence sources in candidate review and keeps duplicate governance review-only', () => {
  const answerView = fs.readFileSync(path.join(root, 'projects/answer-standard.ejs'), 'utf8');
  const duplicateView = fs.readFileSync(path.join(root, 'evidence/duplicates.ejs'), 'utf8');
  const duplicateController = fs.readFileSync(path.join(__dirname, '../app/controller/evidenceDuplicate.js'), 'utf8');
  assert.match(answerView, /candidate\.import_source_paths/);
  assert.match(answerView, /原始来源：/);
  assert.match(duplicateView, /SHA-256/);
  assert.match(duplicateView, /原始来源/);
  assert.match(duplicateView, /不自动改动数据/);
  assert.doesNotMatch(duplicateView, /method="post"/);
  assert.match(duplicateController, /requireProject\(this\.ctx, project\.id\)/);
});
