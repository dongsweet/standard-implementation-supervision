'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ProjectRepository = require('../app/repository/project');

function createRepository({ projectExists = true, versionExists = true } = {}) {
  const queries = [];
  let released = false;
  const client = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      queries.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: null };
      if (statement === 'SELECT id FROM projects WHERE id = $1 FOR UPDATE') {
        return { rows: projectExists ? [ { id: 'project-1' } ] : [], rowCount: projectExists ? 1 : 0 };
      }
      if (statement.startsWith('SELECT sv.id FROM standard_versions sv')) {
        return { rows: versionExists ? [ { id: 'version-1' } ] : [], rowCount: versionExists ? 1 : 0 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {
      released = true;
    },
  };
  return {
    repository: new ProjectRepository({ connect: async () => client }),
    queries,
    isReleased: () => released,
  };
}

test('adds a standard version and snapshots all of its items in one transaction', async () => {
  const { repository, queries, isReleased } = createRepository();
  await repository.addProjectStandardVersion({ projectId: 'project-1', standardVersionId: 'version-1' });

  assert.ok(queries.some(query => query.statement === 'COMMIT'));
  const versionInsert = queries.find(query => query.statement.startsWith('INSERT INTO project_standard_versions '));
  assert.deepEqual(versionInsert.values, [ 'project-1', 'version-1' ]);
  const snapshotInsert = queries.find(query => query.statement.startsWith('INSERT INTO project_standard_items '));
  assert.match(snapshotInsert.statement, /SELECT \$1, si\.id, si\.standard_number, si\.item_code, si\.title, COALESCE\(si\.explanation, ''\), si\.content, sc\.code, si\.heading_path, si\.response_requirement, now\(\)/);
  assert.match(snapshotInsert.statement, /response_requirement_snapshot/);
  assert.match(snapshotInsert.statement, /WHERE si\.standard_version_id = \$2/);
  assert.doesNotMatch(snapshotInsert.statement, /parent\.explanation|LEFT JOIN standard_items parent/);
  assert.deepEqual(snapshotInsert.values, [ 'project-1', 'version-1' ]);
  assert.equal(isReleased(), true);
});

test('rejects a version without standard items and rolls back', async () => {
  const { repository, queries, isReleased } = createRepository({ versionExists: false });
  await assert.rejects(
    repository.addProjectStandardVersion({ projectId: 'project-1', standardVersionId: 'version-empty' }),
    error => error.code === 'INVALID_STANDARD_VERSION'
  );
  assert.ok(queries.some(query => query.statement === 'ROLLBACK'));
  assert.equal(queries.some(query => query.statement === 'COMMIT'), false);
  assert.equal(isReleased(), true);
});

test('loads project overview as summaries without querying all standard item rows', async () => {
  const queries = [];
  const repository = new ProjectRepository({
    async query(sql, values) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      queries.push(statement);
      if (statement.startsWith('SELECT p.*, source_project.name')) return { rows: [ { id: 'project-1', name: '项目A' } ], rowCount: 1 };
      if (statement.startsWith('SELECT psv.snapshot_at')) return { rows: [ {
        standard_code: '31168', item_count: 526, response_required_count: 500,
        response_not_required_count: 26, answered_count: 120,
        library_item_count: 527, stale_count: 3,
      } ], rowCount: 1 };
      throw new Error(`Unexpected query: ${statement}`);
    },
  });
  const result = await repository.getProjectDetail('project-1');
  assert.equal(result.versions[0].item_count, 526);
  assert.equal(result.versions[0].response_required_count, 500);
  assert.equal(result.versions[0].response_not_required_count, 26);
  assert.equal(result.versions[0].answered_count, 120);
  const versionQuery = queries.find(statement => statement.startsWith('SELECT psv.snapshot_at'));
  assert.match(versionQuery, /response_requirement_snapshot/);
  assert.doesNotMatch(versionQuery, /response_requirement_override/);
  assert.match(versionQuery, /response_required_count/);
  assert.equal(result.versions[0].snapshot_outdated, true);
  assert.equal(result.versions[0].snapshot_missing_count, 1);
  assert.equal(queries.length, 2);
  assert.equal(queries.some(statement => statement.includes('ORDER BY psi.chapter_code_snapshot')), false);
});

test('loads project management data with version ordering from standard_versions', async () => {
  const queries = [];
  const repository = new ProjectRepository({
    async query(sql) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      queries.push(statement);
      if (statement.startsWith('SELECT p.*, source_project.name')) return { rows: [ { id: 'project-1', name: '项目A' } ], rowCount: 1 };
      if (statement.startsWith('SELECT psv.snapshot_at')) return { rows: [ { id: 'version-1', item_count: 1, stale_count: 0, library_item_count: 1 } ], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  });
  const result = await repository.getProjectManageDetail('project-1');
  assert.equal(result.project.name, '项目A');
  const availableVersionsQuery = queries.find(statement => statement.startsWith('SELECT sv.id, sv.version'));
  assert.match(availableVersionsQuery, /ORDER BY s\.code, sv\.version/);
  assert.doesNotMatch(availableVersionsQuery, /ORDER BY s\.code, s\.version/);
});

test('syncs a project standard snapshot atomically while preserving project answers', async () => {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('SELECT psv.project_id, psv.standard_version_id')) {
        return { rows: [ { project_id: 'project-1', standard_version_id: 'version-1', standard_code: '31168', version: '2023' } ], rowCount: 1 };
      }
      if (statement.startsWith('SELECT count(si.id)::integer AS total_count')) {
        return { rows: [ { total_count: 10, added_count: 2, updated_count: 3 } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO project_standard_items')) return { rows: [], rowCount: 5 };
      if (statement.startsWith('UPDATE project_standard_versions')) return { rows: [], rowCount: 1 };
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new ProjectRepository({ connect: async () => client });
  const result = await repository.syncProjectStandardVersion({ projectId: 'project-1', standardVersionId: 'version-1', actorId: 'user-1' });
  assert.deepEqual(result, { totalCount: 10, addedCount: 2, updatedCount: 3, unchangedCount: 5 });
  const syncWrite = calls.find(call => call.statement.startsWith('INSERT INTO project_standard_items'));
  assert.match(syncWrite.statement, /ON CONFLICT \(project_id, standard_item_id\) DO UPDATE/);
  assert.doesNotMatch(syncWrite.statement, /parent\.explanation|LEFT JOIN standard_items parent|regexp_replace/);
  assert.deepEqual(syncWrite.values, [ 'project-1', 'version-1' ]);
  assert.match(syncWrite.statement, /title_snapshot = EXCLUDED\.title_snapshot/);
  assert.match(syncWrite.statement, /explanation_snapshot = EXCLUDED\.explanation_snapshot/);
  assert.match(syncWrite.statement, /content_snapshot = EXCLUDED\.content_snapshot/);
  assert.match(syncWrite.statement, /response_requirement_snapshot = EXCLUDED\.response_requirement_snapshot/);
  assert.match(syncWrite.statement, /si\.response_requirement/);
  assert.ok(calls.some(call => call.statement.startsWith('UPDATE project_standard_versions SET snapshot_at')));
  assert.ok(calls.some(call => call.statement.startsWith('INSERT INTO audit_logs')));
  assert.ok(calls.some(call => call.statement === 'COMMIT'));
});

test('previews changed snapshot fields without writes or deletions', async () => {
  const queries = [];
  const pool = {
    async query(sql) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      queries.push(statement);
      if (statement.startsWith('SELECT psv.project_id, psv.standard_version_id, psv.snapshot_at')) {
        return { rowCount: 1, rows: [ { project_id: 'project-1', standard_version_id: 'version-1', standard_code: '31168', version: '2023' } ] };
      }
      if (statement.startsWith('SELECT si.id AS standard_item_id')) {
        return {
          rowCount: 2,
          rows: [
            {
              standard_item_id: 'item-1', is_added: false, has_answer: true,
              snapshot_standard_number: '8.1.1', latest_standard_number: '8.1.1',
              snapshot_item_code: '8.1.1', latest_item_code: '8.1.1',
              snapshot_title: '旧标题', latest_title: '新标题',
              snapshot_explanation: '旧说明', latest_explanation: '新说明',
              snapshot_content: '相同正文', latest_content: '相同正文',
              snapshot_chapter_code: '8', latest_chapter_code: '8',
              snapshot_heading_path: [ '旧路径' ], latest_heading_path: [ '旧路径' ],
              snapshot_response_requirement: 'required', latest_response_requirement: 'required',
            },
            {
              standard_item_id: 'item-2', is_added: true, has_answer: false,
              snapshot_standard_number: '', latest_standard_number: '8.1.2',
              snapshot_item_code: '', latest_item_code: '8.1.2',
              snapshot_title: '', latest_title: '新增项',
              snapshot_explanation: '', latest_explanation: '',
              snapshot_content: '', latest_content: '新增正文',
              snapshot_chapter_code: '', latest_chapter_code: '8',
              snapshot_heading_path: [], latest_heading_path: [],
              snapshot_response_requirement: 'required', latest_response_requirement: 'required',
            },
          ],
        };
      }
      if (statement.startsWith('SELECT count(*)::integer AS count')) return { rowCount: 1, rows: [ { count: 5 } ] };
      throw new Error(`Unexpected query: ${statement}`);
    },
  };
  const preview = await new ProjectRepository(pool).previewProjectStandardVersionChanges('project-1', 'version-1');
  const previewQuery = queries.find(statement => statement.startsWith('SELECT si.id AS standard_item_id'));
  assert.doesNotMatch(previewQuery, /parent\.explanation|LEFT JOIN standard_items parent|regexp_replace/);
  assert.equal(preview.summary.totalCount, 5);
  assert.equal(preview.summary.changedCount, 2);
  assert.equal(preview.summary.addedCount, 1);
  assert.equal(preview.summary.updatedCount, 1);
  assert.equal(preview.summary.answeredChangeCount, 1);
  assert.deepEqual(preview.items[0].changes.map(change => change.label), [ '标题', '条款说明' ]);
  assert.equal(preview.items[1].is_added, true);
  assert.ok(queries.every(statement => !/^\s*(INSERT|UPDATE|DELETE)/i.test(statement)));
});

test('rejects snapshot sync if the standard version is not part of the project', async () => {
  let released = false;
  const client = {
    async query(sql) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      if ([ 'BEGIN', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('SELECT psv.project_id, psv.standard_version_id')) return { rows: [], rowCount: 0 };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() { released = true; },
  };
  const repository = new ProjectRepository({ connect: async () => client });
  await assert.rejects(
    repository.syncProjectStandardVersion({ projectId: 'project-1', standardVersionId: 'version-other' }),
    error => error.code === 'PROJECT_STANDARD_VERSION_NOT_FOUND',
  );
  assert.equal(released, true);
});

test('lists project baseline standards for the chapter answer overview', async () => {
  const queries = [];
  const repository = new ProjectRepository({
    async query(sql, values) {
      queries.push({ sql: sql.replace(/\s+/g, ' ').trim(), values });
      if (queries.length === 1) return { rowCount: 1, rows: [ { id: 'project-1', name: '多云统管' } ] };
      return { rowCount: 1, rows: [ { standard_version_id: 'version-1', item_count: 526, answered_count: 12 } ] };
    },
  });
  const result = await repository.getProjectAnswerOverview('project-1');
  assert.equal(result.project.name, '多云统管');
  assert.equal(result.standards[0].standard_version_id, 'version-1');
  assert.ok(queries.some(query => /LEFT JOIN project_standard_answers/.test(query.sql)));
  assert.deepEqual(queries[0].values, [ 'project-1' ]);
});

test('filters, sorts, and paginates project standard answers', async () => {
  const queries = [];
  const repository = new ProjectRepository({
    async query(sql, values) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      queries.push({ statement, values });
      if (statement.includes('FROM project_standard_versions psv')) return { rowCount: 1, rows: [ { standard_version_id: 'version-1', project_name: '多云统管' } ] };
      if (statement.startsWith('SELECT DISTINCT psi.chapter_code_snapshot')) return { rowCount: 1, rows: [ { code: '6', name: '系统开发与供应链' } ] };
      if (statement.startsWith('SELECT psi.chapter_code_snapshot AS code')) return { rowCount: 3, rows: [
        { code: '6', name: '系统开发与供应链', item_count: 40 },
        { code: '7', name: '访问控制', item_count: 40 },
        { code: '8', name: '鉴别', item_count: 41 },
      ] };
      return { rowCount: 1, rows: [ { standard_item_id: 'item-1' } ] };
    },
  });
  const result = await repository.getProjectStandardAnswers({
    projectId: 'project-1', standardVersionId: 'version-1', search: '账号', chapterCode: '',
    status: 'not_satisfied', applicability: 'not_applicable',
    sortBy: 'status', sortDirection: 'desc', chapterPage: 2, chapterPageSize: '1',
  });
  assert.equal(result.pagination.totalChapters, 3);
  assert.equal(result.pagination.page, 2);
  assert.equal(result.pagination.pageCount, 3);
  assert.equal(result.items.length, 1);
  assert.equal(result.chapters[0].code, '7');
  const dataQuery = queries[3];
  assert.match(dataQuery.statement, /ORDER BY COALESCE\(sc\.sort_order, 0\)/);
  assert.match(dataQuery.statement, /COALESCE\(psa\.status, 'unassessed'\) = \$4/);
  assert.match(dataQuery.statement, /COALESCE\(psa\.applicability, 'unspecified'\) = \$5/);
  assert.match(dataQuery.statement, /ANY\(\$6::text\[\]\)/);
  assert.equal(result.filters.applicability, 'not_applicable');
});

test('answer template rows exclude not-required items and follow chapter sort order', async () => {
  let query = null;
  const repository = new ProjectRepository({
    async query(sql, values) {
      query = { sql: sql.replace(/\s+/g, ' ').trim(), values };
      return { rowCount: 1, rows: [ { standard_number_snapshot: 'STD-1-001' } ] };
    },
  });
  const rows = await repository.listAnswerTemplateRows('project-1');
  assert.equal(rows.length, 1);
  assert.match(query.sql, /psi\.response_requirement_snapshot = 'required'/);
  assert.match(query.sql, /ORDER BY s\.name, s\.code, sv\.version, COALESCE\(sc\.sort_order, 0\), sc\.code, psi\.standard_number_snapshot/);
  assert.doesNotMatch(query.sql, /chapter_code_snapshot, psi\.standard_number_snapshot/);
  assert.deepEqual(query.values, [ 'project-1' ]);
});
