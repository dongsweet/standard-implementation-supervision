'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const authenticateMiddleware = require('../app/middleware/auth')();
const ProjectRepository = require('../app/repository/project');
let ejs;
try {
  ejs = require('ejs');
} catch {
  ejs = null;
}
const viewRoot = path.join(__dirname, '../app/view');

function layoutLocals(capabilities) {
  return {
    title: '测试',
    user: { display_name: '测试用户' },
    csrf: 'test-token',
    projects: [ { id: 'project-1', name: '项目甲' } ],
    currentProject: { id: 'project-1', name: '项目甲' },
    capabilities,
    bodyContent: '<div>content</div>',
    currentPath: '/',
  };
}

test('computes route and project capabilities from the signed-in roles', async () => {
  let queryIndex = 0;
  const ctx = {
    path: '/',
    session: { userId: 'user-1' },
    state: {},
    app: {
      db: {
        async query() {
          queryIndex += 1;
          if (queryIndex === 1) {
            return { rows: [ {
              id: 'user-1', username: 'operator', display_name: '操作员',
              last_project_id: 'project-1',
              roles: [ { code: 'operator', scope: 'project', projectId: 'project-1' } ],
            } ] };
          }
          if (queryIndex === 2) return { rows: [ { id: 'project-1', name: '项目甲' } ] };
          if (queryIndex === 3) return { rows: [ { chapter_id: 'chapter-1' } ] };
          throw new Error('Unexpected query');
        },
      },
    },
    throw(status, message) { throw Object.assign(new Error(message), { status }); },
    redirect() {},
  };
  await authenticateMiddleware(ctx, async () => {});
  assert.equal(ctx.state.capabilities.globalRead, false);
  assert.equal(ctx.state.capabilities.currentProjectAdmin, false);
  assert.equal(ctx.state.capabilities.currentProjectMember, true);
  assert.equal(ctx.state.capabilities.canReadCurrentProject, true);
  assert.equal(ctx.state.capabilities.canWriteCurrentProject, false);
  assert.equal(ctx.state.capabilities.hasChapterResponsibilities, true);
  assert.deepEqual(ctx.state.responsibleChapterIds, [ 'chapter-1' ]);
});

test('operator menu hides global and project-admin-only destinations', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(viewRoot, 'layout.ejs'), layoutLocals({
    globalRead: false, globalWrite: false, systemAdmin: false, auditRead: false,
    anyProjectAdmin: false, currentProjectMember: true, canReadCurrentProject: true,
  }));
  assert.match(html, /href="\/chapter-answers"/);
  assert.match(html, /href="\/standard-joint-check"/);
  assert.match(html, /href="\/branch-answers"/);
  assert.match(html, /分支机构安全措施/);
  assert.match(html, /href="\/supervision-executions"/);
  assert.match(html, /href="\/joint-reviews\?projectId=project-1"/);
  assert.match(html, /href="\/supervision-definitions"/);
  assert.match(html, /href="\/supervision-center-objects"/);
  assert.doesNotMatch(html, /href="\/standards"/);
  assert.doesNotMatch(html, /href="\/users"/);
  assert.doesNotMatch(html, /href="\/settings"/);
});

test('project administrator menu keeps project management but not global administration', { skip: !ejs }, async () => {
  const html = await ejs.renderFile(path.join(viewRoot, 'layout.ejs'), layoutLocals({
    globalRead: false, globalWrite: false, systemAdmin: false, auditRead: false,
    anyProjectAdmin: true, currentProjectAdmin: true,
    currentProjectMember: true, canReadCurrentProject: true, canWriteCurrentProject: true,
  }));
  assert.match(html, /href="\/projects"/);
  assert.match(html, /href="\/chapter-answers"/);
  assert.match(html, /href="\/branch-answers"/);
  assert.doesNotMatch(html, /href="\/standards"/);
  assert.doesNotMatch(html, /href="\/users"/);
});

test('chapter owner answer page exposes editing only for assigned chapters', { skip: !ejs }, async () => {
  const baseItem = {
    item_code_snapshot: '8.1', explanation_snapshot: '', content_snapshot: '内容',
    heading_path_snapshot: [], title_snapshot: '条款', is_key: false,
    clause_assignment: '', assignment_details: [], compliance_description: '',
    pending_evidence: '', responsible_text: '',
    applicability: 'applicable', answer_status: 'unassessed', actual_evidence: '', answer_notes: '',
    assignment_form: { hasStructuredControls: false, controls: [] },
  };
  const html = await ejs.renderFile(path.join(viewRoot, 'projects/answer-standard.ejs'), {
    project: { project_id: 'project-1', standard_version_id: 'version-1', standard_code: 'STD', standard_name: '标准', version: 'v1' },
    currentProject: { id: 'project-1', name: '项目甲' },
    filters: { search: '', chapterCode: '', status: '', sortBy: 'standardNumber', sortDirection: 'asc' },
    pagination: { page: 1, pageSize: 'all', pageCount: 1, firstChapter: 1, lastChapter: 2, totalChapters: 2, totalItems: 2 },
    chapterOptions: [ { code: '8', name: '负责章节' }, { code: '9', name: '其他章节' } ],
    chapters: [ { code: '8', name: '负责章节', item_count: 1 }, { code: '9', name: '其他章节', item_count: 1 } ],
    items: [
      { ...baseItem, standard_item_id: 'item-owned', standard_number_snapshot: 'STD-001', chapter_code_snapshot: '8', chapter_id: 'chapter-1' },
      { ...baseItem, standard_item_id: 'item-other', standard_number_snapshot: 'STD-002', chapter_code_snapshot: '9', chapter_id: 'chapter-2' },
    ],
    canImport: false,
    canEditAllAnswers: false,
    editableChapterIds: [ 'chapter-1' ],
    csrf: 'test-token',
  });
  assert.match(html, /id="answerModal-item-owned"/);
  assert.doesNotMatch(html, /id="answerModal-item-other"/);
  assert.equal((html.match(/>编辑<\/button>/g) || []).length, 1);
  assert.match(html, />只读<\/span>/);
});

test('repository verifies chapter ownership for a standard item', async () => {
  const repository = new ProjectRepository({
    async query(sql, values) {
      assert.match(String(sql), /chapter_responsibilities/);
      assert.deepEqual(values, [ 'project-1', 'item-1', 'user-1' ]);
      return { rowCount: 1, rows: [ { '?column?': 1 } ] };
    },
  });
  assert.equal(await repository.isUserResponsibleForStandardItem({
    projectId: 'project-1', standardItemId: 'item-1', userId: 'user-1',
  }), true);
});

test('answer writes use chapter ownership instead of requiring project administration', () => {
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/project.js'), 'utf8');
  assert.match(controller, /async requireStandardItemWrite\(projectId, standardItemId\)/);
  assert.match(controller, /canUserEditStandardItem/);
  assert.match(controller, /async saveAnswer\(\) \{\s*await this\.requireStandardItemWrite/);
  assert.match(controller, /async saveStandardItemReviewNote\(\) \{[\s\S]*requireStandardItemWrite/);
});
