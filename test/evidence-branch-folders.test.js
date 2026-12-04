'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const EvidenceRepository = require('../app/repository/evidence');

const root = path.join(__dirname, '..');

test('creates missing branch virtual directories and skips existing branches', async () => {
  const statements = [];
  let inserted = 0;
  const client = {
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      statements.push({ statement, values });
      if ([ 'BEGIN', 'COMMIT', 'ROLLBACK' ].includes(statement)) {
        return { rows: [], rowCount: 0 };
      }
      if (statement.startsWith('SELECT id, is_periodic FROM evidence_categories')) {
        return { rows: [ { id: 'parent-1', is_periodic: false } ], rowCount: 1 };
      }
      if (statement.startsWith('SELECT cc.id, cc.code, cc.name, cc.short_name')) {
        return {
          rows: [
            { id: 'center-fz', code: 'BRANCH-FZ', name: '抚州云中心', short_name: '抚州' },
            { id: 'center-xj', code: 'BRANCH-XJ', name: '新疆云中心', short_name: '新疆' },
            { id: 'center-ty', code: 'BRANCH-TY', name: '统一运维中心', short_name: '统一运维' },
          ],
          rowCount: 3,
        };
      }
      if (statement.startsWith('SELECT id, name, reference_cloud_center_ids')) {
        return {
          rows: [ { id: 'folder-fz', name: '内部容器-FZ', reference_cloud_center_ids: [ 'center-fz' ] } ],
          rowCount: 1,
        };
      }
      if (statement.startsWith('SELECT COALESCE(max(sort_order), 0)')) {
        return { rows: [ { max_sort: 30 } ], rowCount: 1 };
      }
      if (statement.startsWith('INSERT INTO evidence_categories')) {
        inserted += 1;
        return {
          rows: [ {
            id: `created-${inserted}`,
            project_id: 'project-1',
            parent_id: values[1],
            code: values[2],
            name: values[3],
            reference_cloud_center_id: values[7],
            reference_cloud_center_ids: JSON.parse(values[8]),
            is_virtual: true,
            reference_visibility: 'branch',
          } ],
          rowCount: 1,
        };
      }
      if (statement.startsWith('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 };
      throw new Error(`Unexpected query: ${statement}`);
    },
    release() {},
  };
  const repository = new EvidenceRepository({ async connect() { return client; } });
  const result = await repository.createBranchVirtualCategories({
    projectId: 'project-1',
    parentId: 'parent-1',
    actorId: 'user-1',
    namesByCenterId: {
      'center-fz': '内部容器-FZ',
      'center-xj': '内部容器-XJ',
      'center-ty': '内部容器-TY',
    },
    description: '自动分支目录',
  });

  assert.equal(result.totalBranches, 3);
  assert.equal(result.created.length, 2);
  assert.deepEqual(result.created.map(item => item.center.id), [ 'center-xj', 'center-ty' ]);
  assert.deepEqual(result.skipped.map(item => item.id), [ 'center-fz' ]);
  assert.equal(inserted, 2);
  const categoryInserts = statements.filter(call => call.statement.startsWith('INSERT INTO evidence_categories'));
  assert.deepEqual(categoryInserts.map(call => call.values[6]), [ false, false ]);
  assert.deepEqual(categoryInserts.map(call => call.values[7]), [ 'center-xj', 'center-ty' ]);
  assert.deepEqual(categoryInserts.map(call => JSON.parse(call.values[8])), [
    [ 'center-xj' ], [ 'center-ty' ],
  ]);
  const audit = statements.find(call => call.statement.startsWith('INSERT INTO audit_logs'));
  assert.match(audit.statement, /evidence_batch_create_branch_categories/);
  assert.equal(audit.values[1], 'parent-1');
  const metadata = JSON.parse(audit.values[2]);
  assert.equal(metadata.created.length, 2);
  assert.equal(metadata.skipped.length, 1);
  assert.equal(statements.at(-1).statement, 'COMMIT');
});

test('exposes one-click branch directory creation in a public parent folder', () => {
  const router = fs.readFileSync(path.join(root, 'app/router.js'), 'utf8');
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');

  assert.match(router, /router\.post\('\/evidence\/categories\/branches'/);
  assert.match(controller, /async createBranchCategories/);
  assert.match(controller, /createBranchVirtualCategories/);
  assert.match(service, /async createBranchVirtualCategories/);
  assert.match(service, /inheritedReferenceScope\(categories, normalizedParentId\)\.visibility === 'branch'/);
  assert.match(repository, /async createBranchVirtualCategories/);
  assert.match(repository, /existingCenterIds/);
  assert.match(repository, /evidence_batch_create_branch_categories/);
  assert.match(view, /action="\/evidence\/categories\/branches"/);
  assert.match(view, /parentReferenceScope\.visibility !== 'branch' && evidenceCenters\.length/);
  assert.match(view, /创建全部分支目录/);
});
