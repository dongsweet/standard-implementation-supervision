'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const EvidenceRepository = require('../app/repository/evidence');
const { DEFAULT_EVIDENCE_CATEGORIES } = require('../app/lib/evidenceCategories');

test('defines the agreed eleven project evidence categories in stable order', () => {
  assert.equal(DEFAULT_EVIDENCE_CATEGORIES.length, 11);
  assert.deepEqual(DEFAULT_EVIDENCE_CATEGORIES.map(category => category.name), [
    '制度规范',
    '方案、计划与架构',
    '运行维护记录',
    '配置与资产',
    '审计报告',
    '漏洞扫描与渗透测试',
    '人员与培训',
    '物理和环境安全',
    '合同、资质与供应链',
    '验收材料',
    '基础资质',
  ]);
  assert.deepEqual(DEFAULT_EVIDENCE_CATEGORIES.map(category => category.code), [
    '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11',
  ]);
  assert.deepEqual(
    DEFAULT_EVIDENCE_CATEGORIES.filter(category => category.isPeriodic).map(category => category.code),
    [ '03', '04', '05', '06', '08' ]
  );
});

test('lists every project category including categories with zero evidence', async () => {
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      assert.match(String(sql), /FROM evidence_categories c/);
      assert.match(String(sql), /FROM evidence_materials e/);
      assert.match(String(sql), /CROSS JOIN LATERAL unnest\(descendant\.path_ids\)/);
      assert.deepEqual(values, [ 'project-1' ]);
      return {
        rows: [ {
          id: 'category-1', code: '06', name: '漏洞扫描与渗透测试',
          sort_order: 60, is_active: true, total: 0, active_count: 0,
        } ],
        rowCount: 1,
      };
    },
  });
  const rows = await repository.listCategories('project-1');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].total, 0);
});

test('directory cards expose direct and subtree totals separately', async () => {
  const repository = new EvidenceRepository({
    async query() {
      return {
        rows: [ {
          direct_total: 1, direct_active_count: 0, direct_pending_count: 1,
          direct_size_bytes: 100, total: 259, active_count: 0, pending_count: 259,
          size_bytes: 1000, child_count: 1,
        } ],
      };
    },
  });
  const rows = await repository.listCategories('project-1');
  assert.equal(rows[0].direct_total, 1);
  assert.equal(rows[0].total, 259);
  assert.equal(rows[0].child_count, 1);
});

test('library root lists only evidence directly under the root, not categorized evidence', async () => {
  const calls = [];
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT count(*)')) return { rows: [ { total: 4284 } ] };
      return { rows: [] };
    },
  });
  const result = await repository.list({
    projectId: 'project-1', rootOnly: true, fileOnly: true,
  });
  assert.match(calls[0].statement, /e\.category_id IS NULL/);
  assert.match(calls[0].statement, /e\.evidence_kind = 'file'/);
  assert.doesNotMatch(calls[0].statement, /WITH RECURSIVE scoped AS/);
  assert.equal(result.total, 4284);
});

test('category listing always queries only direct category files', async () => {
  const statements = [];
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      statements.push({ statement, values });
      if (statement.startsWith('SELECT count(*)')) return { rows: [ { total: 0 } ] };
      return { rows: [] };
    },
  });
  await repository.list({ projectId: 'project-1', categoryId: 'category-parent' });
  assert.match(statements[0].statement, /e\.category_id = \$2/);
  assert.doesNotMatch(statements[0].statement, /WITH RECURSIVE scoped AS/);
  assert.deepEqual(statements[0].values, [ 'project-1', 'category-parent' ]);
});

test('sorts evidence through a backend column whitelist', async () => {
  const calls = [];
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT count(*)')) return { rows: [ { total: 0 } ] };
      return { rows: [] };
    },
  });
  await repository.list({
    projectId: 'project-1', categoryId: 'category-1',
    sortBy: 'size', sortDirection: 'asc', page: 2, pageSize: 10,
  });
  assert.match(calls[1].statement, /ORDER BY COALESCE\(b\.size_bytes, 0\) ASC NULLS LAST, e\.id ASC/);
  await repository.list({
    projectId: 'project-1', categoryId: 'category-1',
    sortBy: 'drop table evidence_materials', sortDirection: 'asc',
  });
  assert.match(calls[3].statement, /ORDER BY e\.name COLLATE "zh-Hans-x-icu" ASC NULLS LAST, e\.id ASC/);
  assert.doesNotMatch(calls[3].statement, /drop table/i);
  await repository.list({ projectId: 'project-1', categoryId: 'category-1' });
  assert.match(calls[5].statement, /ORDER BY e\.name COLLATE "zh-Hans-x-icu" ASC NULLS LAST, e\.id ASC/);
});

test('filters evidence by category, year, and exact evidence period', async () => {
  const calls = [];
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT count(*)')) return { rows: [ { total: 0 } ] };
      return { rows: [] };
    },
  });
  await repository.list({
    projectId: 'project-1', categoryId: 'category-1', year: '2026', period: '2026-06',
  });
  assert.match(calls[0].statement, /e\.evidence_period LIKE \$3/);
  assert.match(calls[0].statement, /e\.evidence_period = \$4/);
  assert.deepEqual(calls[0].values, [ 'project-1', 'category-1', '2026', '2026-06' ]);
});

test('filters evidence by project category id instead of free-text category', async () => {
  const calls = [];
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT count(*)')) return { rows: [ { total: 0 } ] };
      return { rows: [] };
    },
  });
  await repository.list({
    projectId: 'project-1', categoryId: 'category-6',
    page: 1, pageSize: 20,
  });
  assert.match(calls[0].statement, /e\.category_id = \$2/);
  assert.deepEqual(calls[0].values, [ 'project-1', 'category-6' ]);
  assert.match(calls[1].statement, /LEFT JOIN evidence_categories ec/);
});

test('new file evidence metadata requires a project category in the backend', () => {
  const service = fs.readFileSync(path.join(__dirname, '../app/service/evidence.js'), 'utf8');
  assert.match(service, /if \(!metadata\.categoryId\) this\.ctx\.throw\(400, '请选择证据目录'\)/);
  assert.match(service, /const category = await this\.requireCategory\(projectId, metadata\.categoryId\)/);
});

test('category maintenance records audit entries in transaction', async () => {
  const statements = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      statements.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('INSERT INTO evidence_categories')) {
        return { rows: [ { id: 'category-1', name: values[2] } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error('Unexpected query: ' + statement);
    },
    release() {},
  };
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.createCategory({
    projectId: 'project-1', code: '12', name: '自定义分类',
    description: null, sortOrder: 120, actorId: 'user-1',
  });
  assert.equal(result.id, 'category-1');
  assert.ok(statements.some(item => item.statement.startsWith('INSERT INTO audit_logs')));
  assert.equal(statements.at(-1).statement, 'COMMIT');
});

test('migration creates project categories, migrates legacy text, and stores category ids', () => {
  const migration = fs.readFileSync(
    path.join(__dirname, '../db/migrations/041_project_evidence_categories.js'),
    'utf8'
  );
  assert.match(migration, /createTable\('evidence_categories'/);
  assert.match(migration, /unique: \[ 'project_id', 'code' \]/);
  assert.match(migration, /unique: \[ 'project_id', 'name' \]/);
  assert.match(migration, /addColumns\('evidence_materials', \{[\s\S]*?category_id:/);
  assert.match(migration, /ON CONFLICT \(project_id, code\) DO NOTHING/);
  assert.match(migration, /'LEGACY-'/);
  assert.match(migration, /SET category_id = category\.id/);
});

test('project creation seeds all default evidence categories', () => {
  const repository = fs.readFileSync(path.join(__dirname, '../app/repository/project.js'), 'utf8');
  assert.match(repository, /ensureDefaultEvidenceCategories\(client, project\.id\)/);
  assert.match(repository, /INSERT INTO evidence_categories/);
  assert.match(repository, /DEFAULT_EVIDENCE_CATEGORIES/);
});

test('creates and edits project folders directly in the current directory', () => {
  const view = fs.readFileSync(path.join(__dirname, '../app/view/evidence/index.ejs'), 'utf8');
  const router = fs.readFileSync(path.join(__dirname, '../app/router.js'), 'utf8');
  assert.match(view, /name="categoryId"/);
  assert.doesNotMatch(view, /id="evidenceCategoryModal"/);
  assert.doesNotMatch(view, /证据分类管理/);
  assert.doesNotMatch(view, /<label class="form-label small mb-1">上级分类<\/label>/);
  assert.match(view, /id="evidenceFolderCreatePanel"/);
  assert.match(view, /id="evidenceFolderEditPanel"/);
  assert.match(view, /data-bs-target="#evidenceFolderCreatePanel"/);
  assert.match(view, /data-bs-target="#evidenceFolderEditPanel"/);
  assert.match(view, /新建子目录/);
  assert.match(view, /编辑当前目录/);
  assert.doesNotMatch(view, /列表查看/);
  assert.doesNotMatch(view, /<label class="form-label small mb-1">目录<\/label><select/);
  assert.match(view, /<input type="hidden" name="parentId" value="<%= selectedCategory\?\.id \|\| '' %>">/);
  assert.match(view, /action="\/evidence\/categories"/);
  assert.match(view, /action="\/evidence\/categories\/<%= selectedCategory\.id %>"/);
  assert.match(router, /router\.post\('\/evidence\/categories'/);
  assert.match(router, /router\.post\('\/evidence\/categories\/:categoryId'/);
});
