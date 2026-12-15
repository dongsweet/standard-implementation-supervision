'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EvidenceRepository = require('../app/repository/evidence');
const {
  branchCategoryIdsForCenter,
  referenceTreeCategoryIds,
} = require('../app/lib/evidenceCategoryTree');

function recordingRepository() {
  const calls = [];
  const repository = new EvidenceRepository({
    async query(sql, values = []) {
      const statement = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT count(*)')) return { rows: [ { total: 0 } ] };
      return { rows: [] };
    },
  });
  return { repository, calls };
}

const CENTER = '11111111-1111-4111-8111-111111111111';
const CATEGORY_A = '22222222-2222-4222-8222-222222222222';
const CATEGORY_B = '33333333-3333-4333-8333-333333333333';

test('global scope ignores the current folder and excludes the reference tree', async () => {
  const { repository, calls } = recordingRepository();
  await repository.list({
    projectId: 'project-1', scope: 'all',
    excludeCategoryIds: [ CATEGORY_B ], fileOnly: true,
  });
  assert.match(calls[0].statement, /NOT \(e\.category_id = ANY\(\$2::uuid\[\]\)\)/);
  assert.match(calls[0].statement, /e\.category_id IS NULL OR NOT/);
  assert.doesNotMatch(calls[0].statement, /AND e\.category_id IS NULL AND/);
  assert.deepEqual(calls[0].values, [ 'project-1', [ CATEGORY_B ] ]);
});

test('global scope keeps uncategorized evidence when excluding the reference tree', async () => {
  const { repository, calls } = recordingRepository();
  await repository.list({
    projectId: 'project-1', scope: 'all', excludeCategoryIds: [ CATEGORY_B ],
  });
  assert.match(calls[0].statement, /e\.category_id IS NULL OR NOT/);
});

test('current scope still restricts to the selected folder', async () => {
  const { repository, calls } = recordingRepository();
  await repository.list({ projectId: 'project-1', categoryId: CATEGORY_A });
  assert.match(calls[0].statement, /e\.category_id = \$2/);
  assert.deepEqual(calls[0].values, [ 'project-1', CATEGORY_A ]);
});

test('branch filter matches either branch folders or a direct cloud center', async () => {
  const { repository, calls } = recordingRepository();
  await repository.list({
    projectId: 'project-1', scope: 'all',
    branchCategoryIds: [ CATEGORY_A ], branchCenterId: CENTER,
  });
  assert.match(calls[0].statement, /\(e\.category_id = ANY\(\$2::uuid\[\]\) OR e\.cloud_center_id = \$3\)/);
  assert.deepEqual(calls[0].values, [ 'project-1', [ CATEGORY_A ], CENTER ]);
});

test('branch filter with no folder match still searches the cloud center column', async () => {
  const { repository, calls } = recordingRepository();
  await repository.list({
    projectId: 'project-1', scope: 'all',
    branchCategoryIds: [], branchCenterId: CENTER,
  });
  assert.match(calls[0].statement, /\(e\.cloud_center_id = \$2\)/);
  assert.deepEqual(calls[0].values, [ 'project-1', CENTER ]);
});

test('directory subtree filter replaces the folder scope and supports empty results', async () => {
  const { repository, calls } = recordingRepository();
  await repository.list({
    projectId: 'project-1', scope: 'all',
    categorySubtreeIds: [ CATEGORY_A, CATEGORY_B ], rootOnly: false,
  });
  assert.match(calls[0].statement, /e\.category_id = ANY\(\$2::uuid\[\]\)/);

  const empty = recordingRepository();
  await empty.repository.list({ projectId: 'project-1', scope: 'all', categorySubtreeIds: [] });
  assert.match(empty.calls[0].statement, /false/);
});

test('advanced filters add confidentiality, eligibility, updated range and period range', async () => {
  const { repository, calls } = recordingRepository();
  await repository.list({
    projectId: 'project-1', scope: 'all',
    confidentiality: 'internal', candidateEligible: false,
    updatedFrom: '2026-01-01', updatedTo: '2026-01-31',
    periodFrom: '2025', periodTo: '2026', periodExact: '2025-06',
  });
  const statement = calls[0].statement;
  assert.match(statement, /e\.confidentiality = \$2/);
  assert.match(statement, /e\.candidate_eligible = \$3/);
  assert.match(statement, /e\.updated_at >= \$4::date/);
  assert.match(statement, /e\.updated_at < \(\$5::date \+ interval '1 day'\)/);
  assert.match(statement, /COALESCE\(e\.evidence_period, 'baseline'\) = \$6/);
  assert.match(statement, /e\.evidence_period >= \$7/);
  assert.match(statement, /e\.evidence_period <= \$8/);
  assert.deepEqual(calls[0].values, [
    'project-1', 'internal', false, '2026-01-01', '2026-01-31', '2025-06', '2025', '2026',
  ]);
});

test('search matches source paths in addition to names, codes and topics', async () => {
  const { repository, calls } = recordingRepository();
  await repository.list({ projectId: 'project-1', search: '风险评估' });
  assert.match(calls[0].statement, /e\.import_source_paths::text/);
});

test('branch folder helper includes folders marked branch but not public siblings', () => {
  const categories = [
    { id: 'root', parent_id: null, path_ids: [ 'root' ], reference_visibility: 'public' },
    { id: 'branch', parent_id: 'root', path_ids: [ 'root', 'branch' ], is_virtual: true, reference_visibility: 'branch', reference_cloud_center_ids: [ CENTER ] },
    { id: 'child', parent_id: 'branch', path_ids: [ 'root', 'branch', 'child' ], reference_visibility: 'public' },
    { id: 'other', parent_id: 'root', path_ids: [ 'root', 'branch', 'other' ], reference_visibility: 'branch', reference_cloud_center_ids: [ '99999999-9999-4999-8999-999999999999' ] },
  ];
  const ids = branchCategoryIdsForCenter(categories, CENTER);
  assert.deepEqual(ids.sort(), [ 'branch', 'child' ]);
});

test('reference tree helper returns all descendants of the reference tree root', () => {
  const categories = [
    { id: 'ref', parent_id: null, path_ids: [ 'ref' ], name: '原始来源证据树（临时参照）' },
    { id: 'ref-child', parent_id: 'ref', path_ids: [ 'ref', 'ref-child' ], name: '子目录' },
    { id: 'normal', parent_id: null, path_ids: [ 'normal' ], name: '制度规范' },
  ];
  assert.deepEqual(referenceTreeCategoryIds(categories).sort(), [ 'ref', 'ref-child' ]);
});
