'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  categoryDescendantDepth,
  categoryDescendantIds,
  categoryMoveIsValid,
  categoryPathLabel,
  categoryTreeRows,
} = require('../app/lib/evidenceCategoryTree');

const categories = [
  { id: 'policy', parent_id: null, name: '制度规范', root_id: 'policy', path_ids: [ 'policy' ], path_names: [ '制度规范' ] },
  { id: 'ops', parent_id: 'policy', name: '运维制度', root_id: 'policy', path_ids: [ 'policy', 'ops' ], path_names: [ '制度规范', '运维制度' ] },
  { id: 'dev', parent_id: 'policy', name: '研发制度', root_id: 'policy', path_ids: [ 'policy', 'dev' ], path_names: [ '制度规范', '研发制度' ] },
  { id: 'dev-sec', parent_id: 'dev', name: '研发安全制度', root_id: 'policy', path_ids: [ 'policy', 'dev', 'dev-sec' ], path_names: [ '制度规范', '研发制度', '研发安全制度' ] },
  { id: 'scan', parent_id: null, name: '漏洞扫描与渗透测试', root_id: 'scan', path_ids: [ 'scan' ], path_names: [ '漏洞扫描与渗透测试' ] },
];

test('resolves category descendants and tree depth', () => {
  assert.deepEqual(categoryDescendantIds(categories, 'policy'), [ 'policy', 'ops', 'dev', 'dev-sec' ]);
  assert.equal(categoryDescendantDepth(categories, 'policy'), 2);
});

test('returns root categories and human-readable category paths', () => {
  assert.deepEqual(categoryTreeRows(categories).map(category => category.id), [ 'policy', 'scan' ]);
  assert.equal(categoryPathLabel(categories[3]), '制度规范 / 研发制度 / 研发安全制度');
});

test('folder editor exposes move action and handles move errors on the same page', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  assert.match(view, /移动当前目录/);
  assert.match(view, /if \(canReview && selectedCategory\?\.parent_id\)/);
  assert.match(view, /action="\/evidence\/categories\/<%= selectedCategory\.id %>\/move"/);
  assert.match(controller, /'目录移动失败：' \+ error\.message/);
  assert.match(controller, /safeReturnTo\(this\.ctx\.request\.body\?\.returnTo\)/);
});

test('prevents cycles and moving categories across root types', () => {
  assert.equal(categoryMoveIsValid(categories, 'dev', 'policy', 'policy'), true);
  assert.equal(categoryMoveIsValid(categories, 'dev', 'dev-sec', 'policy'), false);
  assert.equal(categoryMoveIsValid(categories, 'dev', 'scan', 'policy'), false);
  assert.equal(categoryMoveIsValid(categories, 'policy', 'ops', 'policy'), false);
});

test('repository allows moving to a sibling while the service-level descendant check protects cycles', async () => {
  const EvidenceRepository = require('../app/repository/evidence');
  const statements = [];
  const client = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      statements.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) return { rows: [], rowCount: 0 };
      if (statement.startsWith('SELECT id, parent_id FROM evidence_categories')) {
        return { rows: [ { id: 'dev', parent_id: 'policy' } ], rowCount: 1 };
      }
      if (statement.includes('WITH RECURSIVE subtree AS')) return { rows: [], rowCount: 0 };
      if (statement.startsWith('UPDATE evidence_categories')) {
        return { rows: [ { id: 'dev', parent_id: 'ops' } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error('Unexpected query: ' + statement);
    },
    release() {},
  };
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.moveCategory({
    projectId: 'project-1', categoryId: 'dev', parentId: 'ops', actorId: 'user-1',
  });
  assert.equal(result.parent_id, 'ops');
  assert.ok(statements.some(item => item.statement.includes('WITH RECURSIVE subtree AS')));
  assert.equal(statements.at(-1).statement, 'COMMIT');
});

test('database category query computes subtree and direct totals', async () => {
  const EvidenceRepository = require('../app/repository/evidence');
  let statement = '';
  const repository = new EvidenceRepository({
    async query(sql) {
      statement = String(sql).replace(/\s+/g, ' ');
      return { rows: [] };
    },
  });
  await repository.listCategories('project-1');
  assert.match(statement, /WITH RECURSIVE category_tree/);
  assert.match(statement, /path_ids \|\| child\.id/);
  assert.match(statement, /ARRAY\[name\]::text\[\] AS path_names/);
  assert.match(statement, /ARRAY\[sort_order\] AS path_order/);
  assert.match(statement, /ORDER BY tree\.path_order/);
  assert.match(statement, /array_to_string\(tree\.path_names, ' \/ '\) COLLATE "zh-Hans-x-icu"/);
  assert.match(statement, /JOIN direct d ON d\.category_id = descendant\.id/);
  assert.match(statement, /CROSS JOIN LATERAL unnest\(descendant\.path_ids\) ancestor_id/);
  assert.match(statement, /child_counts AS \( SELECT parent_id, count\(\*\)::integer AS child_count/);
  assert.match(statement, /LEFT JOIN child_counts cc ON cc\.parent_id = c\.id/);
  assert.match(statement, /direct_size_bytes/);
  assert.doesNotMatch(statement, /descendant\.path_ids @> ARRAY\[ancestor\.id\]/);
  assert.doesNotMatch(statement, /SELECT count\(\*\)::integer FROM category_tree child/);
  const application = fs.readFileSync(path.join(__dirname, '../app/extend/application.js'), 'utf8');
  assert.match(application, /options: '-c jit=off'/);
});
