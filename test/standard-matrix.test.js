'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Repository = require('../app/repository/jointReview');
let ejs;
try {
  ejs = require('ejs');
} catch {
  ejs = null;
}

test('loads chapter-paged standard, answer, and active supervision plan matrix', async () => {
  const calls = [];
  const pool = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT sv.id AS standard_version_id')) return { rows: [ {
        standard_version_id: 'version-1', version: '2025', standard_code: 'STD-1',
        standard_name: '测试标准', project_id: 'project-1', project_name: '测试项目',
      } ], rowCount: 1 };
      if (statement.startsWith('SELECT DISTINCT psi.chapter_code_snapshot')) return { rows: [
        { code: '1', name: '第一章', sort_order: 1 }, { code: '2', name: '第二章', sort_order: 2 },
      ], rowCount: 2 };
      if (statement.startsWith('SELECT psi.chapter_code_snapshot AS code')) return { rows: [
        { code: '1', chapter_id: 'chapter-1', name: '第一章', sort_order: 1, item_count: 1 },
        { code: '2', chapter_id: 'chapter-2', name: '第二章', sort_order: 2, item_count: 1 },
      ], rowCount: 2 };
      if (statement.startsWith('SELECT psi.standard_item_id')) return { rows: [ {
        standard_item_id: 'item-1', chapter_id: 'chapter-2', standard_number_snapshot: 'STD-1-001', item_code_snapshot: '1.1',
        title: '检查项', explanation_snapshot: '', content_snapshot: '检查内容', chapter_code_snapshot: '2',
        heading_path_snapshot: [], is_key: true, clause_assignment: '', assignment_details: [], applicability: 'applicable',
        response_requirement: 'required', answer_status: 'satisfied', compliance_description: '', actual_evidence: '', pending_evidence: '',
        answer_id: 'answer-1', answer_notes: '', review_note: '专家意见', review_note_updated_at: null, review_note_updated_by: '专家',
        supervision_plans: [ { id: 'plan-1', planNumber: 1, objectName: '业务系统', centers: [ '统一运维中心' ], standardItemIds: [ 'item-1' ] } ],
      } ], rowCount: 1 };
      if (statement.startsWith('SELECT d.answer_id')) return { rows: [
        { answer_id: 'answer-1', evidence_count: 3 },
      ], rowCount: 1 };
      throw new Error('Unexpected query: ' + statement);
    },
  };
  const repository = new Repository(pool);
  const result = await repository.listProjectStandardMatrix({
    projectId: 'project-1', standardVersionId: 'version-1', search: '检查', chapterCode: '',
    status: 'satisfied', chapterPage: 2, chapterPageSize: '1',
  });

  assert.equal(result.chapters[0].code, '2');
  assert.equal(result.items[0].supervision_plans[0].objectName, '业务系统');
  assert.equal(result.items[0].answer_id, 'answer-1');
  assert.equal(result.items[0].evidence_browser_count, 3);
  assert.deepEqual(result.chapterOptions.map(chapter => chapter.code), [ '1', '2' ]);
  assert.deepEqual(result.pagination, {
    page: 2, pageSize: '1', pageCount: 2, totalChapters: 2, firstChapter: 2, lastChapter: 2, totalItems: 2,
  });
  const itemQuery = calls.find(call => call.statement.startsWith('SELECT psi.standard_item_id'));
  const countingQuery = calls.at(-1);
  assert.match(itemQuery.statement, /d\.status = 'active'/);
  assert.match(itemQuery.statement, /ANY\(\$5::text\[\]\)/);
  assert.match(itemQuery.statement, /psa\.id::text, ''\) AS answer_id/);
  assert.deepEqual(itemQuery.values.slice(0, 4), [ 'project-1', 'version-1', '%检查%', 'satisfied' ]);
  assert.deepEqual(itemQuery.values[4], [ '2' ]);
  assert.match(countingQuery.statement, /count\(DISTINCT d\.id\)::integer AS evidence_count/);
  assert.deepEqual(countingQuery.values, [ 'project-1', [ 'answer-1' ] ]);
});

test('renders the standard implementation review with inline answer, plan, and expert-note controls', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(__dirname, '../app/view/projects/standard-matrix.ejs'), {
    project: { project_id: 'project-1', project_name: '项目甲', standard_version_id: 'version-1', standard_code: 'STD-1', standard_name: '标准甲', version: '2025' },
    currentProject: { id: 'project-1' },
    filters: { search: '', chapterCode: '', status: '' },
    pagination: { page: 1, pageSize: '1', pageCount: 1, totalChapters: 1, firstChapter: 1, lastChapter: 1, totalItems: 1 },
    chapterOptions: [ { code: '1', name: '第一章' } ],
    chapters: [ { code: '1', name: '第一章', item_count: 1 } ],
    items: [ {
      standard_item_id: 'item-1', standard_number_snapshot: 'STD-1-001', item_code_snapshot: '1.1', title: '条款标题',
      explanation_snapshot: '', content_snapshot: '标准内容', chapter_code_snapshot: '1',
      response_requirement: 'required', answer_editable: true, answer_status: 'satisfied', applicability: 'applicable', assignment_details: [], is_key: true,
      answer_id: 'answer-1', evidence_browser_count: 2,
      clause_assignment: '', compliance_description: '制度已落实', actual_evidence: '', answer_notes: '',
      review_note: '请专家确认适用范围', review_note_updated_by: '核对人',
      assignment_form: { hasStructuredControls: false, controls: [] },
      supervision_plans: [ { id: 'plan-1', planNumber: 12, objectName: '业务系统', masterObjectName: '业务平台', masterCategory: '应用系统', centers: [ '云中心' ], checkLayer: '管理层面', checkMethod: '证据材料核查', frequency: '每年一次', description: '检查制度和记录', standardItemIds: [ 'item-1' ] } ],
    } ],
    canEditAnswer: true,
    canEditPlan: true,
    answerEditorProjectId: 'project-1',
    answerEditorReturnTo: '/standard-joint-check/version-1',
    answerEditorCsrf: 'test-token',
    objectOptions: [ { id: 'object-1', canonical_name: '业务系统', object_category: '应用系统', aliases: [] } ],
    checkMethodOptions: [ '证据材料核查' ],
    centerOptions: [ '云中心' ],
    checkLayerOptions: [ '管理层面' ],
    frequencyOptions: [ '每年一次' ],
    csrf: 'test-token',
  });
  assert.match(html, /章节核对/);
  assert.match(html, /业务平台/);
  assert.match(html, /证据材料核查/);
  assert.match(html, /制度已落实/);
  assert.match(html, /请专家确认适用范围/);
  assert.match(html, /编辑应答/);
  assert.match(html, /编辑检查/);
  assert.match(html, /新增检查/);
  assert.match(html, /核对备注/);
  assert.match(html, /\.matrix-table \{ min-width: 64rem;/);
  assert.match(html, /\.matrix-col-item\{width:13%\}/);
  assert.match(html, /\.matrix-col-answer\{width:28%\}/);
  assert.match(html, /\.matrix-col-plan\{width:37%\}/);
  assert.match(html, /\.matrix-col-review\{width:12%\}/);
  assert.match(html, /\.matrix-col-action\{width:10%\}/);
  assert.match(html, /\.matrix-action-stack \.btn\{padding:\.25rem \.35rem;font-size:\.8rem;white-space:nowrap\}/);
  assert.match(html, /<details class="mt-2" open><summary class="small text-secondary">规范内容<\/summary>/);
  assert.match(html, /<details class="mt-2" open><summary class="small text-secondary">应答详情<\/summary>/);
  assert.doesNotMatch(html, /所需证据|制度文件/);
  assert.match(html, /action="\/projects\/project-1\/answers\/item-1"/);
  assert.match(html, /id="answerEditorModal-item-1"/);
  assert.match(html, /data-answer-editor-form/);
  assert.doesNotMatch(html, /id="matrixAnswerModal-item-1"/);
  assert.match(html, /data-answer-evidence-open/);
  assert.match(html, /data-answer-id="answer-1"/);
  assert.match(html, /data-standard-version-id="version-1"/);
  assert.match(html, />查看证据（2）<\/button>/);
  assert.match(html, /id="answerEvidenceBrowserModal"/);
  assert.match(html, /id="matrixPlanModal"/);
  assert.match(html, /id="matrixPlanForm"/);
  assert.match(html, /id="matrixReferenceResult"/);
  assert.match(html, /id="matrixReferenceMaterials"/);
  assert.match(html, /planForm\.querySelector\('\[name="scope"\]'\)\.value = plan\?\.scope/);
  assert.match(html, /action="\/standard-joint-check\/version-1\/projects\/project-1\/standard-items\/item-1\/review-note"/);
  assert.doesNotMatch(html, /href="\/chapter-answers\/version-1\?chapterCode=1">编辑应答/);
  assert.match(html, />编辑应答<\/button>/);
});

test('hides answer editing for items marked not required in the catalog', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(__dirname, '../app/view/projects/standard-matrix.ejs'), {
    project: { project_id: 'project-1', project_name: '项目甲', standard_version_id: 'version-1', standard_code: 'STD-1', standard_name: '标准甲', version: '2025' },
    filters: { search: '', chapterCode: '', status: '' },
    pagination: { page: 1, pageSize: '1', pageCount: 1, totalChapters: 1, firstChapter: 1, lastChapter: 1, totalItems: 1 },
    chapterOptions: [], chapters: [ { code: '1', name: '第一章', item_count: 1 } ],
    items: [ {
      standard_item_id: 'item-1', standard_number_snapshot: 'STD-1-001', item_code_snapshot: '1.1',
      content_snapshot: '标准内容', chapter_code_snapshot: '1', response_requirement: 'not_required', answer_editable: true,
      answer_status: 'unassessed', applicability: 'unspecified', assignment_details: [], supervision_plans: [],
    } ],
    canEditAnswer: true, canEditPlan: true, objectOptions: [], checkMethodOptions: [],
    centerOptions: [], checkLayerOptions: [], frequencyOptions: [], csrf: 'test-token',
    answerEditorProjectId: 'project-1', answerEditorReturnTo: '/standard-joint-check/version-1', answerEditorCsrf: 'test-token',
  });
  assert.match(html, /无需应答/);
  assert.doesNotMatch(html, />编辑应答<\/button>/);
  assert.doesNotMatch(html, />新增检查<\/button>/);
  assert.match(html, />核对备注<\/button>/);
  assert.doesNotMatch(html, /id="answerEditorModal-item-1"/);
});

test('does not show edit controls to a read-only reviewer', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(__dirname, '../app/view/projects/standard-matrix.ejs'), {
    project: { project_id: 'project-1', project_name: '项目甲', standard_version_id: 'version-1', standard_code: 'STD-1', standard_name: '标准甲', version: '2025' },
    filters: { search: '', chapterCode: '', status: '' },
    pagination: { page: 1, pageSize: '1', pageCount: 1, totalChapters: 1, firstChapter: 1, lastChapter: 1, totalItems: 1 },
    chapterOptions: [], chapters: [ { code: '1', name: '第一章', item_count: 1 } ],
    items: [ {
      standard_item_id: 'item-1', standard_number_snapshot: 'STD-1-001', item_code_snapshot: '1.1',
      content_snapshot: '标准内容', chapter_code_snapshot: '1', response_requirement: 'required', answer_status: 'unassessed',
      answer_id: 'answer-readonly', evidence_browser_count: 1,
      applicability: 'unspecified', assignment_details: [], supervision_plans: [],
    } ],
    canEditAnswer: false, canEditPlan: false, objectOptions: [], checkMethodOptions: [],
    centerOptions: [], checkLayerOptions: [], frequencyOptions: [], csrf: 'test-token',
    answerEditorProjectId: 'project-1', answerEditorReturnTo: '/standard-joint-check/version-1', answerEditorCsrf: 'test-token',
  });
  assert.match(html, /章节核对/);
  assert.match(html, /data-answer-id="answer-readonly"/);
  assert.match(html, />查看证据（1）<\/button>/);
  assert.doesNotMatch(html, />编辑应答</);
  assert.doesNotMatch(html, />新增检查</);
  assert.doesNotMatch(html, />核对备注</);
});
