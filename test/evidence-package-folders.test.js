'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  memberMatchesPrefix,
  packageMemberContext,
} = require('../app/lib/evidencePackageFolders');
const { inheritedReferenceScope } = require('../app/lib/evidenceVirtualFolders');

const categories = [
  { id: 'subject', name: '事项', parent_id: null, path_ids: [ 'subject' ], reference_package_version_id: null },
  { id: 'branch', name: '内部容器-分支', parent_id: 'subject', path_ids: [ 'subject', 'branch' ], reference_package_version_id: 'version-1' },
  { id: 'year', name: '2026', parent_id: 'branch', path_ids: [ 'subject', 'branch', 'year' ], reference_package_version_id: null },
  { id: 'server', name: '服务器', parent_id: 'year', path_ids: [ 'subject', 'branch', 'year', 'server' ], reference_package_version_id: null },
];

test('resolves inherited package version and member prefix from virtual package folders', () => {
  assert.deepEqual(packageMemberContext(categories, 'branch'), {
    packageCategory: categories[1],
    packageVersionId: 'version-1',
    prefix: '',
  });
  assert.deepEqual(packageMemberContext(categories, 'server'), {
    packageCategory: categories[1],
    packageVersionId: 'version-1',
    prefix: '2026/服务器',
  });
  assert.equal(packageMemberContext(categories, 'subject'), null);
});

test('matches only members in the selected package folder subtree', () => {
  assert.equal(memberMatchesPrefix('2026/服务器/a.jpg', '2026/服务器'), true);
  assert.equal(memberMatchesPrefix('2026/服务器/deep/a.jpg', '2026/服务器'), true);
  assert.equal(memberMatchesPrefix('2026/安全设备/a.jpg', '2026/服务器'), false);
  assert.equal(memberMatchesPrefix('服务器/a.jpg', ''), true);
});

test('only branch slots are virtual while original package directories remain actual folders', () => {
  const script = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '../scripts/deduplicate-1048-package-layout.js'),
    'utf8'
  );
  assert.match(script, /is_active,is_periodic,content_periodicity,is_virtual,is_referenceable/);
  assert.match(script, /true,false,'none',false,false,'public'/);
  assert.match(script, /is_virtual=false,is_referenceable=false/);
});

test('package child directories inherit the branch marker from their ancestor', () => {
  const tree = [
    { id: 'subject', path_ids: [ 'subject' ], reference_visibility: 'public', reference_cloud_center_ids: [] },
    { id: 'branch', path_ids: [ 'subject', 'branch' ], reference_visibility: 'branch', reference_cloud_center_ids: [ 'center-xj' ] },
    { id: 'module', path_ids: [ 'subject', 'branch', 'module' ], reference_visibility: 'public', reference_cloud_center_ids: [] },
  ];
  assert.deepEqual(inheritedReferenceScope(tree, 'module'), {
    visibility: 'branch', cloudCenterIds: [ 'center-xj' ],
  });
});
