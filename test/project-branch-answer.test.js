'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ProjectBranchAnswerRepository } = require('../app/repository/projectBranchAnswer');

test('loads branch answer context and excludes answer-not-required items', async () => {
  const queries = [];
  const pool = {
    async query(sql, values) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      queries.push({ statement, values });
      if (statement.startsWith('SELECT sv.id AS standard_version_id')) {
        return { rowCount: 1, rows: [ {
          standard_version_id: 'version-1', version: '2023',
          standard_code: 'STD', standard_name: '规范', project_id: 'project-1', project_name: '项目甲',
        } ] };
      }
      if (statement.startsWith('SELECT DISTINCT psi.chapter_code_snapshot')) {
        return { rows: [ { code: '1', name: '第一章', sort_order: 1 } ] };
      }
      if (statement.startsWith('SELECT psi.chapter_code_snapshot AS code')) {
        return { rows: [ { code: '1', chapter_id: 'chapter-1', name: '第一章', sort_order: 1, item_count: 1 } ] };
      }
      if (statement.startsWith('SELECT psi.standard_item_id')) {
        return { rows: [ { standard_item_id: 'item-1', chapter_code_snapshot: '1' } ] };
      }
      if (statement.startsWith('SELECT count(*)::integer AS total_count')) {
        return { rows: [ { total_count: 1, answered_count: 0, satisfied_count: 0, partially_satisfied_count: 0, not_satisfied_count: 0 } ] };
      }
      throw new Error(`Unexpected query: ${statement}`);
    },
  };
  const repository = new ProjectBranchAnswerRepository(pool);
  const result = await repository.getAnswerPage({
    projectId: 'project-1', standardVersionId: 'version-1', branchId: 'branch-1',
    chapterPageSize: '1',
  });
  assert.equal(result.items.length, 1);
  assert.equal(result.summary.total_count, 1);
  assert.ok(queries.filter(query => query.statement.includes('psa.cloud_center_id'))
    .every(query => query.values[2] === 'branch-1'));
  assert.ok(queries.some(query => query.statement.includes('psi.response_requirement_snapshot = \'required\'')));
  assert.ok(queries.filter(query => query.statement.includes('LEFT JOIN project_standard_answers psa'))
    .every(query => query.statement.includes('psa.cloud_center_id = $3')));
  assert.ok(queries.filter(query => query.statement.includes('WHERE'))
    .every(query => !query.statement.includes('WHERE psa.cloud_center_id')));
});

test('saves a branch answer in its branch-specific row', async () => {
  let query;
  const client = {
    async query(sql, values) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      if (statement.startsWith('INSERT INTO project_standard_answers')) {
        query = { sql: statement, values };
        return { rows: [ { id: 'answer-1' } ], rowCount: 1 };
      }
      if (statement.includes('FROM answer_evidence_descriptors')) return { rows: [], rowCount: 0 };
      if (statement.startsWith('INSERT INTO answer_evidence_descriptors')) {
        return { rows: [ { id: 'descriptor-1' } ], rowCount: 1 };
      }
      if (statement.startsWith('UPDATE answer_evidence_descriptors')) return { rows: [], rowCount: 1 };
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new ProjectBranchAnswerRepository({
    async connect() { return client; },
  });
  const result = await repository.saveAnswer({
    projectId: 'project-1', branchId: 'branch-1', standardItemId: 'item-1',
    complianceDescription: '措施描述', actualEvidence: '证据材料',
    applicability: 'applicable', status: 'satisfied', answerNotes: '备注', ownerUserId: 'user-1',
  });
  assert.equal(result.id, 'answer-1');
  assert.match(query.sql, /cloud_center_id/);
  assert.match(query.sql, /WHERE cloud_center_id IS NOT NULL DO UPDATE/);
  assert.deepEqual(query.values, [
    'project-1', 'item-1', 'branch-1', '措施描述', '证据材料', 'applicable', 'satisfied', '备注', 'user-1',
  ]);
});

test('branch template rows use stable PostgreSQL column aliases', async () => {
  let queryText = '';
  const repository = new ProjectBranchAnswerRepository({
    async query(sql, values) {
      queryText = String(sql);
      assert.deepEqual(values, [ 'project-1', 'branch-1', 'version-1' ]);
      return { rows: [ {
        standard_item_id: 'item-1',
        standard_number_snapshot: '31168-2023-07002',
        item_code_snapshot: '7.1.1 a)',
        response_requirement: 'required',
      } ] };
    },
  });
  const rows = await repository.listTemplateRows('project-1', 'branch-1', 'version-1');
  assert.equal(rows[0].standard_number_snapshot, '31168-2023-07002');
  assert.equal(rows[0].item_code_snapshot, '7.1.1 a)');
  assert.match(queryText, /psi\.standard_number_snapshot,/);
  assert.match(queryText, /psi\.item_code_snapshot,/);
  assert.match(queryText, /JOIN standard_chapters sc ON sc\.id = si\.chapter_id/);
  assert.match(queryText, /ORDER BY COALESCE\(sc\.sort_order, 0\), sc\.code, psi\.standard_number_snapshot/);
  assert.doesNotMatch(queryText, /ORDER BY psi\.chapter_code_snapshot/);
  assert.doesNotMatch(queryText, /AS clauseNumber|AS standardNumber/);
});

test('multi-branch workbook template rows expose snapshot identifiers', async () => {
  let queryText = '';
  const repository = new ProjectBranchAnswerRepository({
    async query(sql, values) {
      queryText = String(sql);
      assert.deepEqual(values, [ 'project-1', 'version-1' ]);
      return { rows: [ {
        standard_item_id: 'item-1',
        standard_number_snapshot: '31168-2023-07002',
        item_code_snapshot: '7.1.1 a)',
      } ] };
    },
  });
  const rows = await repository.listWorkbookTemplateRows('project-1', 'version-1');
  assert.equal(rows[0].standard_number_snapshot, '31168-2023-07002');
  assert.equal(rows[0].item_code_snapshot, '7.1.1 a)');
  assert.match(queryText, /psi\.standard_number_snapshot,/);
  assert.match(queryText, /psi\.item_code_snapshot,/);
  assert.match(queryText, /JOIN standard_chapters sc ON sc\.id = si\.chapter_id/);
  assert.match(queryText, /ORDER BY COALESCE\(sc\.sort_order, 0\), sc\.code, psi\.standard_number_snapshot/);
  assert.doesNotMatch(queryText, /ORDER BY psi\.chapter_code_snapshot/);
});

test('branch workbook templates expose only branch-supported columns', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const template = fs.readFileSync(path.join(__dirname, '../app/lib/projectAnswerTemplate.js'), 'utf8');
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/projectBranchAnswer.js'), 'utf8');
  const review = fs.readFileSync(path.join(__dirname, '../app/view/projects/data-import-review.ejs'), 'utf8');
  const detailView = fs.readFileSync(path.join(__dirname, '../app/view/projects/branch-answers.ejs'), 'utf8');
  const branchHeaders = template.match(/const BRANCH_SUMMARY_HEADERS = \[([\s\S]*?)\];/)?.[1] || '';
  assert.match(branchHeaders, /标准化编号/);
  assert.match(branchHeaders, /条款号/);
  assert.match(branchHeaders, /安全措施运行情况描述/);
  assert.match(branchHeaders, /实际证据/);
  assert.match(branchHeaders, /适用性标记/);
  assert.match(branchHeaders, /符合性标记/);
  assert.match(branchHeaders, /备注/);
  assert.doesNotMatch(branchHeaders, /重点项|应答赋值/);
  assert.match(template, /branchFormat: true/);
  assert.match(controller, /buildBranchAnswerWorkbook\(\{\s*branches: \[ branch \]/);
  assert.doesNotMatch(controller, /buildProjectAnswerWorkbook/);
  assert.match(template, /全局章节应答用于公司制度、统一规范和总体方案/);
  assert.match(template, /只读取和更新各分支机构自己的应答，不读取、不覆盖全局章节应答/);
  assert.match(review, /分支当前值/);
  assert.match(review, /不读取公司制度或全局章节应答/);
  assert.match(detailView, /公司制度与统一规范在章节应答中维护/);
});

test('branch answer overview selects a standard and branch before opening details', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const router = fs.readFileSync(path.join(__dirname, '../app/router.js'), 'utf8');
  const controller = fs.readFileSync(path.join(__dirname, '../app/controller/projectBranchAnswer.js'), 'utf8');
  const overview = fs.readFileSync(path.join(__dirname, '../app/view/projects/branch-answer-overview.ejs'), 'utf8');
  const detail = fs.readFileSync(path.join(__dirname, '../app/view/projects/branch-answers.ejs'), 'utf8');
  assert.match(router, /router\.get\('\/branch-answers', controller\.projectBranchAnswer\.index\)/);
  assert.match(router, /router\.get\('\/branch-answers\/:standardVersionId\/:branchId', controller\.projectBranchAnswer\.detail\)/);
  assert.match(router, /branch-answers\/:standardVersionId\/workbook-template/);
  assert.match(router, /branch-answers\/:standardVersionId\/:branchId\/import-template/);
  assert.match(router, /branch-answers\/:branchId\/standard-items\/:standardItemId/);
  assert.match(controller, /async detail\(\)/);
  assert.match(controller, /getAnswerPage\(/);
  assert.match(overview, /id="branchOverviewVersion"/);
  assert.match(overview, /class="card h-100 text-reset text-decoration-none branch-overview-option"/);
  assert.match(overview, /\/branch-answers\/' \+ encodeURIComponent\(selectedVersionId\)/);
  assert.match(overview, /id="branchWorkbookImportModal"/);
  assert.match(overview, /\/workbook-template/);
  assert.match(overview, /分支机构：名称（编码）/);
  assert.match(overview, /const initialVersion = <%- JSON\.stringify\(selectedVersionId\) %>/);
  assert.doesNotMatch(detail, /id="branchAnswerBranch"/);
  assert.doesNotMatch(detail, /id="branchAnswerStandardVersion"/);
  assert.match(detail, /name="branchId" value="<%= branch\.id %>"/);
  assert.match(detail, /id="branchAnswerImportModal"/);
  assert.match(detail, /\/import-template/);
  assert.match(detail, /不会修改全局章节应答/);
  assert.match(detail, /controlAction: detailPath/);
  assert.match(detail, /href="\/branch-answers">返回选择标准与分支/);
  assert.match(detail, /安全措施运行情况描述/);
  assert.match(detail, /include\('\.\/partials\/answer-editor'/);
});
