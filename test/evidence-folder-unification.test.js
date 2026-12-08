'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { validatePeriodName } = require('../app/lib/evidenceFolderPeriodicity');
const {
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
  assert.match(descriptorView, />目录</);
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
  assert.deepEqual(visibleFolderChildren(categories, 'root').map(item => item.id), [ 'virtual', 'normal-child' ]);

  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  const controller = fs.readFileSync(path.join(root, 'app/controller/evidence.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/evidence.js'), 'utf8');
  assert.match(view, /data-folder-name-field/);
  assert.doesNotMatch(view, /透明容器|隐藏名称|虚拟容器中还没有子目录/);
  assert.match(view, /category\.is_virtual \? 'is-transparent'/);
  assert.doesNotMatch(controller, /virtualContainers|透明容器/);
  assert.match(service, /internalVirtualContainerName/);
  assert.match(service, /candidate_eligible: !withinVirtualDirectory/);
  assert.match(service, /candidateEligible: category\?\.candidate_eligible !== false/);
  assert.match(fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8'),
    /material\.candidate_eligible IS DISTINCT FROM eligibility\.candidate_eligible/);
  assert.doesNotMatch(service, /虚拟目录不能直接存放文件/);
  assert.doesNotMatch(view, /canContribute && !selectedCategory\?\.is_virtual/);
  assert.doesNotMatch(view, /!category\.is_active \|\| category\.is_virtual/);
  const usableStart = view.indexOf('const categoryUsable = category =>');
  const usableEnd = view.indexOf('%>', usableStart);
  assert.ok(usableStart >= 0 && usableEnd > usableStart);
  const usableSource = view.slice(usableStart, usableEnd);
  assert.doesNotMatch(usableSource, /is_virtual/);
  assert.match(view, /const usableCategoryOptions = categoryOptions\.filter\(categoryUsable\)/);
  assert.match(view, /const categoriesById = new Map/);
  assert.match(view, /categoriesById\.get\(id\)\?\.is_active/);
  assert.match(view, /!category\.is_active/);
  const categoryOptionLabelStart = view.indexOf('const categoryOptionLabel = category =>');
  const categoryUsableEnd = view.indexOf('const usableCategoryOptions', categoryOptionLabelStart);
  assert.ok(categoryOptionLabelStart >= 0 && categoryUsableEnd > categoryOptionLabelStart);
  const optionHelperSource = view.slice(categoryOptionLabelStart, categoryUsableEnd);
  assert.doesNotMatch(optionHelperSource, /new Map\(categories\.map/);
  assert.doesNotMatch(view, /ancestry\.every\(id => categories\.find/);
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

test('branch short names are maintained and rendered in directory attributes', () => {
  const migration = fs.readFileSync(path.join(root, 'db/migrations/055_branch_short_names.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/cloudCenter.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'app/service/cloudCenter.js'), 'utf8');
  const branchView = fs.readFileSync(path.join(root, 'app/view/cloud-centers/index.ejs'), 'utf8');
  const evidenceView = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');
  assert.match(migration, /short_name/);
  assert.match(repository, /short_name/);
  assert.match(service, /shortName/);
  assert.match(branchView, /name="shortName"/);
  assert.match(evidenceView, /center\?\.short_name \|\| center\?\.name/);
  assert.match(evidenceView, /return branch === '公共' \? '<虚拟目录>' : `分支：\$\{branch\}`/);
  assert.match(evidenceView, /virtualFolderLabel/);
  assert.match(evidenceView, /text-secondary/);
});

test('keeps database structure migration separate from 1048 project data', () => {
  const migration = fs.readFileSync(path.join(root, 'db/migrations/056_evidence_subject_folders.js'), 'utf8');
  const repository = fs.readFileSync(path.join(root, 'app/repository/evidence.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'app/view/evidence/index.ejs'), 'utf8');

  assert.match(migration, /subject_id/);
  assert.match(migration, /references: 'evidence_subjects'/);
  assert.doesNotMatch(migration, /3703f947-1f3e-41fb-844f-217be9f06d44/);
  assert.doesNotMatch(migration, /SUBJ-1048|BRANCH-FZ|BRANCH-XJ|BRANCH-TY/);
  assert.doesNotMatch(migration, /防伪标签|f11fbc1b|bbd772ba/);
  assert.match(view, /selectedCategory\.reference_package_id/);
  assert.doesNotMatch(view, /const categoryHref/);
  assert.match(view, /href="<%= categoryUrl\(category\.id\) %>"/);
  assert.doesNotMatch(view, /reference_package_file_count|暂缺正式包|packageMemberCounts/);
  assert.match(view, /folderChildSummary/);
  assert.match(view, /childSummary\.virtual %> 个虚拟目录/);
  assert.match(view, /childSummary\.regular %> 个子目录/);
});

test('keeps the 1048 data operation explicit, validated, and dry-run by default', () => {
  const script = fs.readFileSync(path.join(root, 'scripts/sync-1048-subject-folder.js'), 'utf8');
  assert.match(script, /process\.argv\.includes\('--apply'\)/);
  assert.match(script, /mode: apply \? 'apply' : 'dry-run'/);
  assert.match(script, /PROJECT_NOT_FOUND/);
  assert.match(script, /SUBJECT_NOT_UNIQUE/);
  assert.match(script, /CATEGORY_09_NOT_UNIQUE/);
  assert.match(script, /BRANCHES_MISSING/);
  assert.match(script, /PACKAGE_SLOT_MISSING/);
  assert.match(script, /PACKAGE_NOT_READY/);
  assert.match(script, /MISSING_SLOT_HAS_VERSION/);
  assert.match(script, /已经存在.*不自动|应恰好存在/);
  assert.match(script, /SUBJ-1048-FZ/);
  assert.match(script, /SUBJ-1048-XJ/);
  assert.match(script, /SUBJ-1048-TY/);
  assert.match(script, /ON CONFLICT \(project_id, code\) DO UPDATE/);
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
