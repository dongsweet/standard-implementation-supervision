'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('metadata edit merges name and source paths without clearing untouched fields', async () => {
  const { mergeEditableEvidenceFields, normalizeSourcePathsInput } = require('../app/lib/evidenceMetadataEdit');
  const current = {
    id: 'evidence-1', name: '原证据', code: 'STAGE-E0001', category_id: 'category-1',
    cloud_center_id: null, topic: '公共', evidence_period: '2026-01',
    description: '说明', confidentiality: 'internal',
    effective_from: new Date(2025, 0, 2), effective_to: null,
    candidate_eligible: true, import_source_paths: [ '原来源\\文件.pdf' ],
  };
  const merged = mergeEditableEvidenceFields(current, {
    name: '新名称',
    sourcePaths: '新来源\\甲.pdf\n新来源\\甲.pdf\n 新来源\\乙.pdf ',
    description: '新说明',
  });
  assert.equal(merged.name, '新名称');
  assert.equal(merged.code, 'STAGE-E0001');
  assert.equal(merged.categoryId, 'category-1');
  assert.equal(merged.topic, '公共');
  assert.equal(merged.period, '2026-01');
  assert.equal(merged.confidentiality, 'internal');
  assert.equal(merged.effectiveFrom, '2025-01-02');
  assert.equal(merged.effectiveTo, '');
  assert.equal(merged.description, '新说明');
  assert.deepEqual(normalizeSourcePathsInput('新来源\\甲.pdf\n新来源\\甲.pdf\n 新来源\\乙.pdf '), [ '新来源\\甲.pdf', '新来源\\乙.pdf' ]);
  assert.deepEqual(normalizeSourcePathsInput(''), []);
  assert.equal(normalizeSourcePathsInput(undefined), undefined);
});

test('metadata edit keeps generated source description when the form did not change it', () => {
  const { mergeEditableEvidenceFields } = require('../app/lib/evidenceMetadataEdit');
  const current = {
    name: '原证据', code: null, category_id: 'category-1', cloud_center_id: null,
    topic: '公共', evidence_period: 'baseline',
    description: '来源：15 组织与人员安全\\文件.pdf',
    confidentiality: 'internal', effective_from: null, effective_to: null,
  };
  const kept = mergeEditableEvidenceFields(current, { name: '新名称', description: '' });
  assert.equal(kept.description, current.description);
  const manual = mergeEditableEvidenceFields({ ...current, description: '手写说明' }, { description: '' });
  assert.equal(manual.description, '');
});

test('evidence edit form carries name and editable source paths', () => {
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(view, /<h2 class="modal-title fs-5">编辑证据信息<\/h2>/);
  assert.match(view, /name="name" maxlength="500" required value="<%= row\.name %>"/);
  assert.match(view, /name="sourcePaths" rows="4" maxlength="10000" placeholder="每行一条原始来源路径，可直接修改"><%= metadataSources\.join\('\\n'\) %>/);
  assert.match(view, /每行一条，最多 50 处/);
  assert.doesNotMatch(view, /<label class="form-label">目录<\/label><select class="form-select" name="categoryId" required>/);
  assert.doesNotMatch(view, /<label class="form-label">业务主题<\/label>/);
  assert.doesNotMatch(view, /<label class="form-label">证据周期<\/label>/);
  assert.doesNotMatch(view, /<label class="form-label">敏感级别<\/label>/);
  assert.doesNotMatch(view, /<label class="form-label">生效日期<\/label>/);
  assert.doesNotMatch(view, /<label class="form-label">失效日期<\/label>/);
  assert.doesNotMatch(view, /id="evidenceRenameModal"/);
  assert.match(view, /data-evidence-copy[\s\S]*?>创建快捷方式<\/button>/);
  assert.match(view, /data-evidence-move-row[\s\S]*?>移动<\/button>/);
  assert.match(view, /async function openEvidenceMoveModal/);
  assert.match(view, /moveForm\.action = '\/evidence\/' \+ encodeURIComponent\(sourceId\) \+ '\/copy'/);
  assert.match(view, /moveTitle\) moveTitle\.textContent = '创建快捷方式'/);
  assert.match(view, /moveTitle\) moveTitle\.textContent = single \? '移动证据' : '批量移动证据'/);
  assert.match(view, /moveSubmit\) moveSubmit\.textContent = '创建快捷方式'/);
  assert.doesNotMatch(view, /evidenceCopyModal/);
  assert.doesNotMatch(view, /添加到其他目录/);
});

test('metadata update persists the edited name and edited source paths', () => {
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');
  assert.match(repository, /import_source_paths = COALESCE\(\$12::jsonb, import_source_paths\)/);
  assert.match(repository, /name = COALESCE\(\$13, name\)/);
  assert.match(repository, /name \|\| null,/);
});

test('archive and reject remain available independently for pending review evidence', () => {
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(view, /row\.status === 'pending_review'[\s\S]*?status" value="rejected"[\s\S]*?驳回/);
  assert.match(view, /isFile && row\.status !== 'archived'[\s\S]*?action="\/evidence\/<%= row\.id %>\/archive"[\s\S]*?归档/);
});
