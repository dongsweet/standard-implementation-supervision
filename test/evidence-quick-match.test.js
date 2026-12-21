'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  createCandidateProfile,
  createEvidenceMatcher,
} = require('../app/lib/evidenceQuickMatch');
const { groupChapterDescriptors } = require('../app/lib/evidenceDescriptorGroups');

const root = path.join(__dirname, '..');

test('fuzzy evidence matching recommends exact, near and fallback candidates', () => {
  const matcher = createEvidenceMatcher([
    {
      id: 'e1', name: '云计算平台规划和建设管理规范', original_filename: '云计算平台规划和建设管理规范.pdf',
      topic: '制度', category_name: '制度规范', aliases: [ '云计算平台规划和建设管理规范' ],
    },
    {
      id: 'e2', name: '云计算平台规划与建设管理规范2023', original_filename: '云计算平台规划与建设管理规范2023.pdf',
      topic: '制度', category_name: '制度规范', aliases: [],
    },
    {
      id: 'e3', name: '人员培训记录', original_filename: '人员培训记录.docx',
      topic: '培训', category_name: '人员与培训', aliases: [],
    },
  ]);
  const exact = matcher.recommend({ id: 'd1', value: '《云计算平台规划和建设管理规范》' });
  assert.equal(exact[0].id, 'e1');
  assert.equal(exact[0].score, 100);
  assert.equal(exact[0].confidence, 'high');
  const near = matcher.recommend({ id: 'd2', value: '云计算平台规划与建设管理规范' });
  assert.equal(near[0].id, 'e2');
  assert.ok(near[0].score >= 70);
  const unrelated = matcher.recommend({ id: 'd3', value: '完全无关的描述' });
  assert.ok(unrelated.length > 0);
  assert.equal(unrelated[0].confidence, 'reference');
});

test('quick match modal is shared by chapter and branch answer pages', () => {
  const chapterView = fs.readFileSync(path.join(root, 'app/view/projects/answer-standard.ejs'), 'utf8');
  const branchView = fs.readFileSync(path.join(root, 'app/view/projects/branch-answers.ejs'), 'utf8');
  const modal = fs.readFileSync(path.join(root, 'app/view/projects/partials/evidence-quick-match-modal.ejs'), 'utf8');
  assert.match(chapterView, /partials\/evidence-quick-match-modal/);
  assert.match(branchView, /partials\/evidence-quick-match-modal/);
  assert.match(chapterView, /快速匹配证据/);
  assert.match(branchView, /快速匹配证据/);
  assert.match(chapterView, /data-branch-id=""/);
  assert.match(branchView, /data-branch-id="<%= branch\.id %>"/);
  assert.match(modal, /evidence-quick-match-layout/);
  assert.match(modal, /width:min\(96vw, 82rem\)/);
  assert.match(modal, /height:min\(86vh, 50rem\)/);
  assert.doesNotMatch(modal, /modal-dialog-centered/);
  assert.match(modal, /data-quick-match-list/);
  assert.match(modal, /data-quick-match-detail/);
  assert.match(modal, /\/api\/chapter-answers\//);
  assert.match(modal, /\/api\/evidence-descriptors\/\$\{encodeURIComponent\(group\.descriptorId\)\}\/suggestions/);
  assert.match(modal, /payload\.data\?\.groups/);
  assert.match(modal, /data-quick-match-link/);
  assert.match(modal, /data-quick-match-unlink/);
  assert.match(modal, /data-quick-match-pick/);
  assert.match(modal, /evidence-descriptors\/\$\{encodeURIComponent\(group\.descriptorId\)\}\/link/);
  assert.match(modal, /evidence-descriptors\/\$\{encodeURIComponent\(group\.descriptorId\)\}\/unlink/);
  assert.match(modal, /descriptorIds: group\.descriptorIds/);
  assert.ok(modal.includes("[ '公共/项目级', '公共' ].includes(topic)"));
  assert.ok(modal.includes("replace(/^证据库\\s*\\/\\s*/, '')"));
  assert.ok(modal.includes('split(/[\\\\/]/).pop()'));
  assert.ok(modal.includes('originalStem !== normalizedName'));
  const picker = fs.readFileSync(path.join(root, 'app/view/projects/partials/descriptor-link-modal.ejs'), 'utf8');
  assert.match(modal, /dataset\.stackedPicker = 'true'/);
  assert.doesNotMatch(modal, /openingPicker|getModal\(\)\.hide\(\)/);
  assert.match(modal, /evidence-descriptor-linked/);
  assert.match(modal, /load\(\{ preserveSelection: true \}\)/);
  assert.match(picker, /stackedPicker = trigger\?\.dataset\.stackedPicker === 'true'/);
  assert.match(picker, /dispatchEvent\(new CustomEvent\('evidence-descriptor-linked'/);
  assert.match(picker, /body: JSON\.stringify\(\{ evidenceId: selectedInput\.value, descriptorIds \}\)/);
  assert.match(picker, /if \(!stackedPicker\) return;/);
  assert.match(modal, /trigger\.dataset\.descriptorIds/);
  assert.match(picker, /descriptorLinkDescriptorIds/);
  assert.match(picker, /trigger\?\.dataset\.descriptorIds/);
  assert.match(picker, /loadInitialSuggestions/);
  assert.match(picker, /evidence-descriptors\/' \+ encodeURIComponent\(descriptorId\) \+ '\/suggestions/);
  assert.ok(picker.includes("replace(/^证据库\\s*\\/\\s*/, '')"));
});

test('chapter descriptor groups dedupe repeated values and keep their standard items', () => {
  const groups = groupChapterDescriptors([
    {
      id: 'descriptor-1', answer_id: 'answer-1', chapter_id: 'chapter-1', cloud_center_id: null,
      value: '《云计算平台规划和建设管理规范》', normalized_value: '云计算平台规划和建设管理规范',
      standard_number_snapshot: '6.1', item_code_snapshot: '6.1.1',
    },
    {
      id: 'descriptor-2', answer_id: 'answer-2', chapter_id: 'chapter-1', cloud_center_id: null,
      value: '云计算平台规划和建设管理规范', normalized_value: '云计算平台规划和建设管理规范',
      standard_number_snapshot: '6.2', item_code_snapshot: '6.2.1',
      evidence_id: 'evidence-1', evidence_name: '云计算平台规划和建设管理规范',
    },
    {
      id: 'descriptor-3', answer_id: 'answer-3', chapter_id: 'chapter-1', cloud_center_id: null,
      value: '人员培训记录', normalized_value: '人员培训记录',
      standard_number_snapshot: '7.1', item_code_snapshot: '7.1.1',
    },
  ]);
  assert.equal(groups.length, 2);
  const grouping = groups.find(group => group.descriptorId === 'descriptor-1');
  assert.equal(grouping.count, 2);
  assert.deepEqual(grouping.descriptorIds, [ 'descriptor-1', 'descriptor-2' ]);
  assert.equal(grouping.standardItemCount, 2);
  assert.equal(grouping.linkedCount, 1);
  assert.equal(grouping.linked, true);
  assert.equal(grouping.fullyLinked, false);
  assert.equal(grouping.link.evidence_id, 'evidence-1');
  assert.equal(grouping.link.descriptorId, 'descriptor-2');
});

test('quick match modal defers bootstrap lookup until after the page scripts load', () => {
  const modal = fs.readFileSync(path.join(root, 'app/view/projects/partials/evidence-quick-match-modal.ejs'), 'utf8');
  assert.doesNotMatch(modal, /\n\s*const modal = bootstrap\.Modal/);
  assert.doesNotMatch(modal, /bootstrap\.Modal\.getOrCreateInstance\(modalElement\)/);
  assert.match(modal, /bootstrap\.Modal\.getOrCreateInstance\(pickerElement\)/);
  const script = modal.match(/<script>([\s\S]*?)<\/script>/)?.[1] || '';
  assert.doesNotThrow(() => new Function(script));
});

test('candidate profile includes source directory names for fuzzy matching', () => {
  const profile = createCandidateProfile({
    id: 'e1',
    name: '某文件',
    original_filename: '某文件.pdf',
    import_source_paths: [ '6 系统开发与供应链安全/供应链/新疆中心/某文件.pdf' ],
  });
  assert.ok(profile.fields.some(field => field.label === '来源目录' && field.text.includes('新疆中心')));
});
