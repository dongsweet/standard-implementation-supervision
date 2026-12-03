'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { validatePeriodName } = require('../app/lib/evidenceFolderPeriodicity');
const {
  directVirtualContainers,
  inheritedReferenceScope,
  internalVirtualContainerName,
  visibleFolderChildren,
} = require('../app/lib/evidenceVirtualFolders');

test('unified evidence folders persist referenceability and branch/public markers', () => {
  const migration = fs.readFileSync(path.join(root, 'db/migrations/051_unified_evidence_folders.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(migration, /is_referenceable/);
  assert.match(migration, /reference_visibility/);
  assert.match(migration, /reference_cloud_center_id/);
  assert.match(fs.readFileSync(path.join(root, 'db/migrations/054_virtual_evidence_folders.js'), 'utf8'), /is_virtual/);
  assert.match(migration, /evidence_category_id/);
  assert.match(repository, /reference_package_version_id/);
  assert.match(repository, /target_type, target\.package_version_id/);
  assert.match(view, /可作为最终证据/);
  assert.match(view, /指定分支/);
  assert.match(view, /公共/);
});

test('folder targets are available to descriptor matching and hide their member files', () => {
  const descriptorRepository = fs.readFileSync(path.join(root, 'app/repository/answerEvidenceDescriptors.js'), 'utf8');
  const matchRepository = fs.readFileSync(path.join(root, 'app/repository/evidenceMatch.js'), 'utf8');
  const descriptorView = fs.readFileSync(path.join(root, 'app/view/projects/partials/evidence-descriptors.ejs'), 'utf8');
  assert.match(descriptorRepository, /folderSuggestions/);
  assert.match(descriptorRepository, /evidence_category_id/);
  assert.match(descriptorRepository, /category_path/);
  assert.match(matchRepository, /folder_category_id/);
  assert.match(matchRepository, /category_path/);
  assert.match(descriptorView, /证据文件夹/);
  assert.match(fs.readFileSync(path.join(root, 'app/lib/evidenceVirtualFolders.js'), 'utf8'), /visibleFolderChildren/);
});

test('virtual containers have internal names and remain manageable without a technical label', () => {
  const first = internalVirtualContainerName();
  const second = internalVirtualContainerName();
  assert.match(first, /^内部容器-/);
  assert.notEqual(first, second);

  const categories = [
    { id: 'root', parent_id: null, is_virtual: false },
    { id: 'virtual', parent_id: 'root', is_virtual: true },
    { id: 'visible-child', parent_id: 'virtual', is_virtual: false },
    { id: 'normal-child', parent_id: 'root', is_virtual: false },
  ];
  assert.deepEqual(directVirtualContainers(categories, 'root').map(item => item.id), [ 'virtual' ]);
  assert.deepEqual(visibleFolderChildren(categories, 'root').map(item => item.id), [ 'visible-child', 'normal-child' ]);

  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  assert.match(view, /data-folder-name-field/);
  assert.match(view, /透明容器/);
  assert.match(view, /隐藏名称/);
  assert.match(controller, /virtualContainers/);
  assert.match(controller, /category\.is_virtual/);
  assert.match(controller, /evidence\?categoryId=/);
  assert.match(view, /透明容器中还没有子目录/);
  assert.match(service, /internalVirtualContainerName/);
  assert.match(service, /虚拟容器不能直接存放文件/);
});

test('virtual container branch scope remains editable and is inherited by descendants', () => {
  const categories = [
    {
      id: 'root', parent_id: null, path_ids: [ 'root' ], is_virtual: false,
      reference_visibility: 'public', reference_cloud_center_ids: [],
    },
    {
      id: 'virtual', parent_id: 'root', path_ids: [ 'root', 'virtual' ], is_virtual: true,
      reference_visibility: 'branch', reference_cloud_center_ids: [ 'center-xj', 'center-fz' ],
    },
    {
      id: 'child', parent_id: 'virtual', path_ids: [ 'root', 'virtual', 'child' ], is_virtual: false,
      reference_visibility: 'public', reference_cloud_center_ids: [],
    },
  ];
  assert.deepEqual(inheritedReferenceScope(categories, 'child'), {
    visibility: 'branch',
    cloudCenterIds: [ 'center-xj', 'center-fz' ],
  });
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');
  assert.match(view, /适用范围/);
  assert.match(view, /分支归属/);
  assert.match(view, /data-folder-reference-settings/);
  assert.match(view, /action="\/evidence\/categories\/<%= selectedCategory\.id %>"[\s\S]*?name="parentId" value="<%= selectedCategory\.parent_id \|\| '' %>"/);
  assert.doesNotMatch(view, /referenceSettings\.hidden = isVirtual/);
  assert.match(service, /parentScope\.visibility === 'branch'/);
  assert.match(service, /referenceVisibility: category\.referenceVisibility/);
  assert.match(repository, /propagateReferenceScope/);
  assert.match(repository, /reference_cloud_center_ids = \$5::jsonb/);
});

test('validates periodic folder member names at the configured granularity', () => {
  assert.equal(validatePeriodName('202601.pdf', 'monthly', '文件'), '202601');
  assert.equal(validatePeriodName('20260131.docx', 'monthly', '文件'), '20260131');
  assert.equal(validatePeriodName('202604', 'quarterly', '文件夹'), '202604');
  assert.equal(validatePeriodName('20260731', 'half_yearly', '文件'), '20260731');
  assert.equal(validatePeriodName('202601', 'yearly', '文件夹'), '202601');
  assert.throws(() => validatePeriodName('202602', 'quarterly', '文件夹'), /周期/);
  assert.throws(() => validatePeriodName('20260231.pdf', 'monthly', '文件'), /有效日期/);
});
